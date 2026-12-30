const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { getDb } = require('../src/core/db');
const {
  normalizeEntityName,
  parseMandatoryDisclosureText,
  parseNaacSsrSection6,
  parseStateActSponsoringBody,
  upsertInstitutionGovernance,
} = require('../src/core/governance_parser');
const { seedGovernanceFromPrefixes } = require('../src/pipeline/seed_governance');
const { syncAicteDisclosure } = require('../src/pipeline/sync_aicte_disclosure');
const { syncPrivateUniversities } = require('../src/pipeline/sync_private_universities');
const { syncNaacSsr } = require('../src/pipeline/sync_naac_ssr');
const { startServer } = require('../src/server/server');

function withTempDb(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-ai-gov-'));
  const dbPath = path.join(dir, 'test.db');
  const prev = process.env.PA_AI_DB_PATH;
  process.env.PA_AI_DB_PATH = dbPath;
  return Promise.resolve()
    .then(() => fn(dbPath))
    .finally(() => {
      if (prev === undefined) delete process.env.PA_AI_DB_PATH;
      else process.env.PA_AI_DB_PATH = prev;
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch (_) {}
    });
}

test('governance_parser extracts Mandatory Disclosure, NAAC Section 6, and State Act fields', () => {
  assert.equal(normalizeEntityName("Shri. ABC's Education Trust"), 'abc education trust');

  const mdText = `
    MANDATORY DISCLOSURE
    Name of the Trust / Society / Company: Vidya Vikas Charitable Trust
    Registration No: E-12345/Pune
    Date of Registration: 14/08/2005
    List of Trustees / Governing Council Members:
    1. Dr. Ramesh Kulkarni Chairman Ph.D.
    2. Smt. Asha Deshmukh Managing Trustee MBA
    3. Prof. Vivek Joshi Member M.Tech
  `;
  const md = parseMandatoryDisclosureText(mdText);
  assert.equal(md.entityName, 'Vidya Vikas Charitable Trust');
  assert.equal(md.entityType, 'Trust');
  assert.equal(md.registrationNumber, 'E-12345/Pune');
  assert.equal(md.registrationDate, '14/08/2005');
  assert.equal(md.trustees.length, 3);
  assert.equal(md.trustees[0].role, 'Chairman');
  assert.ok(md.confidence >= 0.9);

  const ssrText = `
    Criterion V: Student Support
    Criterion VI: Governance, Leadership and Management
    The institution has a decentralized governance structure led by the Governing Body, IQAC, and Academic Council with participative management across departments.
    Criterion VII: Institutional Values
  `;
  const sec6 = parseNaacSsrSection6(ssrText);
  assert.equal(sec6.found, true);
  assert.match(sec6.summary, /decentralized governance structure/i);

  const actText = `The Pragya Global University Act, 2026 (Act No. 4 of 2026) established by Sponsoring Body: Pragya Education Foundation.`;
  const act = parseStateActSponsoringBody(actText);
  assert.equal(act.stateActYear, 2026);
  assert.match(act.stateActName, /Pragya Global University Act, 2026/);
  assert.equal(act.sponsoringBody, 'Pragya Education Foundation');
});

test('seedGovernanceFromPrefixes, syncAicteDisclosure, syncPrivateUniversities, and syncNaacSsr end-to-end', async () => {
  await withTempDb(async () => {
    const db = getDb();
    db.prepare(`
      INSERT INTO colleges (aishe_code, raw_name, clean_name, normalized_key, state, district, website, management, year_of_establishment, lat, lng, status)
      VALUES
        ('C-9001', 'ABC Trust Engineering College', 'ABC Trust Engineering College', 'abc trust engineering college', 'Goa', 'North Goa', 'https://abc.edu.in', 'Private Un-Aided', '2026', 15.49, 73.82, 'geocoded'),
        ('C-9002', 'Accredited Science College', 'Accredited Science College', 'accredited science college', 'Goa', 'South Goa', 'https://acc.edu.in', 'Private Aided', '2010', 15.27, 73.96, 'geocoded'),
        ('U-9001', 'Goa Tech Private University', 'Goa Tech Private University', 'goa tech private university', 'Goa', 'North Goa', '', 'Private Un-Aided', '2025', 15.50, 73.83, 'geocoded')
    `).run();

    db.prepare(`
      INSERT INTO naac_accreditations (aishe_code, institution_name, state, district, grade, matched_aishe_code, match_confidence)
      VALUES ('C-9002', 'Accredited Science College', 'Goa', 'South Goa', 'A+', 'C-9002', 1.0)
    `).run();

    const seeded = seedGovernanceFromPrefixes({ state: 'Goa' });
    assert.equal(seeded.seeded, 1);

    const mockFetch = async (url) => {
      if (url === 'https://abc.edu.in') {
        return new Response('<a href="/mandatory-disclosure.html">Mandatory Disclosure</a>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      if (url === 'https://abc.edu.in/mandatory-disclosure.html') {
        return new Response(
          'Name of the Trust: ABC Education Trust\nRegistration No: GOA-9988\nRegistration Date: 01/02/2025\nList of Trustees:\n1. Suresh Naik President\n',
          { status: 200, headers: { 'content-type': 'text/plain' } }
        );
      }
      if (url === 'https://acc.edu.in') {
        return new Response('<a href="/naac-ssr.html">NAAC SSR Report</a>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      if (url === 'https://acc.edu.in/naac-ssr.html') {
        return new Response(
          'Criterion 6: Governance, Leadership and Management\nThe Governing Council meets quarterly to review academic quality, faculty welfare, and transparent financial audits across all departments.',
          { status: 200, headers: { 'content-type': 'text/plain' } }
        );
      }
      if (url.includes('ugc.gov.in')) {
        return new Response(`
          <table>
            <tr><td>1</td><td>Goa Tech Private University</td><td>Goa</td><td>Goa Tech University Act, 2025</td><td>Sponsoring Body: Goa Tech Foundation</td></tr>
            <tr><td>2</td><td>New Horizon University</td><td>Goa</td><td>New Horizon University Act, 2026</td><td>Sponsoring Body: Horizon Charitable Trust</td></tr>
          </table>
        `, { status: 200, headers: { 'content-type': 'text/html' } });
      }
      return new Response('Not found', { status: 404 });
    };

    // By default, syncAicteDisclosure skips NAAC-accredited C-9002 and prioritizes 2026 C-9001
    const aicteRes = await syncAicteDisclosure({ state: 'Goa', limit: 10, aicteOnly: true, fetchFn: mockFetch });
    assert.equal(aicteRes.scanned, 1);
    assert.equal(aicteRes.parsed, 1);

    // Second run skips already-attempted C-9001 unless retryAttempted is true
    const secondRun = await syncAicteDisclosure({ state: 'Goa', limit: 10, aicteOnly: true, fetchFn: mockFetch });
    assert.equal(secondRun.scanned, 0);

    const gov9001 = db.prepare(`
      SELECT ig.*, ge.entity_name, ge.registration_number
      FROM institution_governance ig JOIN governance_entities ge ON ge.id = ig.entity_id
      WHERE ig.aishe_code = 'C-9001'
    `).get();
    assert.equal(gov9001.entity_name, 'ABC Education Trust');
    assert.equal(gov9001.registration_number, 'GOA-9988');

    const ugcRes = await syncPrivateUniversities({ state: 'Goa', insertMissing: true, fetchFn: mockFetch });
    assert.equal(ugcRes.matched, 2);
    assert.equal(ugcRes.inserted, 1);

    const newUniv = db.prepare(`SELECT * FROM colleges WHERE clean_name = 'New Horizon University'`).get();
    assert.equal(newUniv.year_of_establishment, '2026');

    const ssrRes = await syncNaacSsr({ state: 'Goa', limit: 5, fetchFn: mockFetch });
    assert.equal(ssrRes.parsed, 1);
  });
});

test('Governance HTTP endpoints (/api/colleges?year=2026, /api/governance/:id, /api/governance/verify)', async () => {
  await withTempDb(async () => {
    const db = getDb();
    db.prepare(`
      INSERT INTO colleges (aishe_code, raw_name, clean_name, normalized_key, state, district, year_of_establishment, lat, lng, status)
      VALUES ('C-2026', '2026 Model Institute', '2026 Model Institute', '2026 model institute', 'Goa', 'North Goa', '2026', 15.49, 73.82, 'geocoded')
    `).run();

    upsertInstitutionGovernance(db, {
      aisheCode: 'C-2026',
      entityName: 'Model Educational Society',
      entityType: 'Society',
      registrationNumber: 'SOC-2026-01',
      state: 'Goa',
      sourceType: 'AICTE_MD',
    });

    const server = startServer(0);
    await new Promise((resolve) => (server.listening ? resolve() : server.once('listening', resolve)));
    try {
      const port = server.address().port;
      const base = `http://127.0.0.1:${port}`;

      const listRes = await fetch(`${base}/api/colleges?year=2026`).then((r) => r.json());
      assert.equal(listRes.count, 1);
      assert.equal(listRes.rows[0].trust_name, 'Model Educational Society');

      const govRes = await fetch(`${base}/api/governance/C-2026`).then((r) => r.json());
      assert.equal(govRes.governance.entity_name, 'Model Educational Society');

      const verRes = await fetch(`${base}/api/governance/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aishe_code: 'C-2026',
          entity_name: 'Model Educational Society',
          tax_exempt_12a: 'Active',
          tax_exempt_80g: 'Active',
          darpan_id: 'GA/2026/0001234',
        }),
      }).then((r) => r.json());
      assert.equal(verRes.ok, true);

      const updated = await fetch(`${base}/api/governance/C-2026`).then((r) => r.json());
      assert.equal(updated.governance.tax_exempt_12a, 'Active');
      assert.equal(updated.governance.darpan_id, 'GA/2026/0001234');
      assert.equal(updated.governance.verified_status, 'hil_verified');
    } finally {
      server.close();
    }
  });
});
