const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { getDb } = require('../src/core/db');
const { buildCollegeParentReport } = require('../src/core/council_verification');
const {
  normalizeStateName,
  isStateInScope,
  extractHtmlTables,
  replaceLiveSyncApprovals,
} = require('../src/pipeline/portal_sync_utils');
const { syncUgcFakeUniversities } = require('../src/pipeline/sync_ugc_fake_universities');
const { syncPci } = require('../src/pipeline/sync_pci');
const { syncNmc } = require('../src/pipeline/sync_nmc');
const { syncCoa } = require('../src/pipeline/sync_coa');
const { syncDci } = require('../src/pipeline/sync_dci');
const { syncUgcDeb } = require('../src/pipeline/sync_ugc_deb');
const { syncUgcGeneral } = require('../src/pipeline/sync_ugc_general');
const { syncInc } = require('../src/pipeline/sync_inc');
const { syncBci } = require('../src/pipeline/sync_bci');
const { syncNcte } = require('../src/pipeline/sync_ncte');
const { syncIcar } = require('../src/pipeline/sync_icar');
const { syncAllPortals } = require('../src/pipeline/sync_all_portals');

function makeTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-ai-portal-'));
  const dbPath = path.join(dir, 'test.db');
  const prevDb = process.env.PA_AI_DB_PATH;
  process.env.PA_AI_DB_PATH = dbPath;
  const db = getDb();
  const ins = db.prepare(`
    INSERT INTO colleges (aishe_code, raw_name, clean_name, normalized_key, state, district, university_name, status, is_duplicate)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'approved', 0)
  `);
  const add = (code, name, state, dist, univ) =>
    ins.run(code, name, name, `${name.toLowerCase()}|${state.toLowerCase()}`, state, dist, univ);
  add('C-501', 'Madras College of Pharmacy', 'Tamil Nadu', 'Chennai', 'The Tamil Nadu Dr. M.G.R. Medical University');
  add('C-502', 'Bangalore Medical College', 'Karnataka', 'Bengaluru Urban', 'Rajiv Gandhi University of Health Sciences');
  add('C-503', 'Kerala School of Architecture', 'Kerala', 'Thiruvananthapuram', 'APJ Abdul Kalam Technological University');
  add('C-504', 'Government Dental College Hyderabad', 'Telangana', 'Hyderabad', 'Kaloji Narayana Rao University of Health Sciences');
  add('U-505', 'Andhra University', 'Andhra Pradesh', 'Visakhapatnam', 'Andhra University');
  add('C-506', 'Delhi College of Pharmacy', 'Delhi', 'New Delhi', 'University of Delhi');
  add('C-507', 'Affiliated College of Bogus Univ', 'Tamil Nadu', 'Salem', 'Fake Tech Vishwavidyalaya');
  return { db, dbPath, dir, prevDb };
}

test('portal_sync_utils normalizes South Indian states and isolates LIVE_SYNC rows', () => {
  assert.equal(normalizeStateName('Pondicherry'), 'Puducherry');
  assert.equal(normalizeStateName('TN'), 'Tamil Nadu');
  assert.equal(isStateInScope('Karnataka', 'SOUTH'), true);
  assert.equal(isStateInScope('Pondicherry', 'SOUTH'), true);
  assert.equal(isStateInScope('Delhi', 'SOUTH'), false);
  assert.equal(isStateInScope('Delhi', 'ALL'), true);

  const tables = extractHtmlTables(`
    <table>
      <tr><th>Institution Name</th><th>State</th><th>Status</th></tr>
      <tr><td>Madras College of Pharmacy</td><td>Tamil Nadu</td><td>Approved 2026-27</td></tr>
    </table>
  `);
  assert.equal(tables.length, 1);
  assert.equal(tables[0].rows[0].obj['Institution Name'], 'Madras College of Pharmacy');

  const { db, dir, prevDb } = makeTempDb();
  try {
    // Seed an existing HIL row that must NOT be deleted by LIVE_SYNC
    db.prepare(`
      INSERT INTO council_approvals (council_code, institution_name, course_name, approval_status, state, matched_aishe_code, source_type)
      VALUES ('PCI', 'Manual HIL Entry', 'D.Pharm', 'Approved', 'Tamil Nadu', 'C-501', 'HIL')
    `).run();

    const res = replaceLiveSyncApprovals(
      db,
      'PCI',
      [
        { institution_name: 'Madras College of Pharmacy', state: 'Tamil Nadu', course_name: 'B.Pharm', approval_status: 'Approved' },
        { institution_name: 'Delhi College of Pharmacy', state: 'Delhi', course_name: 'B.Pharm', approval_status: 'Approved' },
      ],
      { scope: 'SOUTH' }
    );
    assert.equal(res.fetched, 1);
    assert.equal(res.matched, 1);

    const allPci = db.prepare(`SELECT source_type, matched_aishe_code FROM council_approvals WHERE council_code = 'PCI'`).all();
    assert.equal(allPci.length, 2);
    assert.ok(allPci.some((r) => r.source_type === 'HIL'));
    assert.ok(allPci.some((r) => r.source_type === 'LIVE_SYNC' && r.matched_aishe_code === 'C-501'));
  } finally {
    db.close();
    if (prevDb === undefined) delete process.env.PA_AI_DB_PATH;
    else process.env.PA_AI_DB_PATH = prevDb;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Phase 1 connectors parse mocked portals for South Indian states and flag UGC Fake Universities', async () => {
  const { db, dir, prevDb } = makeTempDb();
  try {
    const mockFetch = async (url) => {
      if (url.includes('Fakeuniversity')) {
        return {
          ok: true,
          status: 200,
          text: async () => `
            <table>
              <tr><th>S.No</th><th>State</th><th>Name of University</th><th>Address</th></tr>
              <tr><td>1</td><td>Tamil Nadu</td><td>Fake Tech Vishwavidyalaya</td><td>Salem</td></tr>
              <tr><td>2</td><td>Delhi</td><td>North Fake University</td><td>Delhi</td></tr>
            </table>`,
        };
      }
      if (url.includes('pci.nic.in')) {
        return {
          ok: true,
          status: 200,
          text: async () => `
            <table>
              <tr><th>Institution Name</th><th>State</th><th>Approval Status</th><th>Intake</th></tr>
              <tr><td>Madras College of Pharmacy</td><td>Tamil Nadu</td><td>Approved 2026-27</td><td>100</td></tr>
            </table>`,
        };
      }
      if (url.includes('nmc.org.in')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify([
            { college_name: 'Bangalore Medical College', state: 'Karnataka', course: 'MBBS', status: 'Recognized', seats: 250 },
            { college_name: 'AIIMS Delhi', state: 'Delhi', course: 'MBBS', status: 'Recognized', seats: 100 },
          ]),
        };
      }
      if (url.includes('ecoa.in') || url.includes('coa.gov.in')) {
        return {
          ok: true,
          status: 200,
          text: async () => `
            <table>
              <tr><th>Institution Name</th><th>State</th><th>Course</th><th>Intake</th></tr>
              <tr><td>Kerala School of Architecture</td><td>Kerala</td><td>B.Arch</td><td>40</td></tr>
            </table>`,
        };
      }
      if (url.includes('dciindia.gov.in')) {
        return {
          ok: true,
          status: 200,
          text: async () => `
            <table>
              <tr><th>College Name</th><th>State</th><th>Status</th><th>Seats</th></tr>
              <tr><td>Government Dental College Hyderabad</td><td>Telangana</td><td>Approved</td><td>100</td></tr>
            </table>`,
        };
      }
      if (url.includes('deb.ugc.ac.in')) {
        return {
          ok: true,
          status: 200,
          text: async () => `
            <table>
              <tr><th>HEI Name</th><th>State</th><th>Programmes</th><th>Session</th></tr>
              <tr><td>Andhra University</td><td>Andhra Pradesh</td><td>BA, BCom</td><td>2026-27</td></tr>
            </table>`,
        };
      }
      return { ok: false, status: 404, text: async () => '' };
    };

    const summary = await syncAllPortals({
      db,
      only: ['ugc_fake', 'pci', 'nmc', 'coa', 'dci', 'ugc_deb'],
      scope: 'SOUTH',
      fetchFn: mockFetch,
    });
    assert.equal(summary.length, 6);
    for (const s of summary) {
      assert.equal(s.status, 'ok', `Expected ok for ${s.portal}, got ${s.error}`);
      assert.ok(s.matched >= 1, `Expected >=1 match for ${s.portal}`);
    }

    const fakeRow = db.prepare(`SELECT * FROM ugc_fake_universities WHERE matched_aishe_code = 'C-507'`).get();
    assert.ok(fakeRow);
    const col507 = db.prepare(`SELECT * FROM colleges WHERE aishe_code = 'C-507'`).get();
    const report = buildCollegeParentReport(col507, { fakeUniversityMatch: fakeRow });
    assert.equal(report.automated_steps[0].status, 'WARNING');
    assert.ok(report.automated_steps[0].findings[0].includes('UGC Fake Universities'));

    // Verify error isolation when one portal fails
    const partialSummary = await syncAllPortals({
      db,
      only: ['pci', 'coa'],
      scope: 'SOUTH',
      fetchFn: async (url) => ((url.includes('ecoa') || url.includes('coa')) ? { ok: false, status: 503, text: async () => '' } : mockFetch(url)),
    });
    assert.equal(partialSummary.find((s) => s.portal === 'PCI').status, 'ok');
    assert.equal(partialSummary.find((s) => s.portal === 'COA').status, 'error');
  } finally {
    db.close();
    if (prevDb === undefined) delete process.env.PA_AI_DB_PATH;
    else process.env.PA_AI_DB_PATH = prevDb;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Phase 2 No-CAPTCHA connectors parse UGC_GENERAL, INC, BCI, NCTE, and ICAR for South India', async () => {
  const { db, dir, prevDb } = makeTempDb();
  try {
    db.prepare(`
      INSERT INTO colleges (aishe_code, raw_name, clean_name, normalized_key, state, district, university_name, status, is_duplicate)
      VALUES
        ('C-601', 'Loyola College', 'Loyola College', 'loyola college|tamil nadu', 'Tamil Nadu', 'Chennai', 'University of Madras', 'approved', 0),
        ('C-602', 'Government College of Nursing Bangalore', 'Government College of Nursing Bangalore', 'government college of nursing bangalore|karnataka', 'Karnataka', 'Bengaluru', 'RGUHS', 'approved', 0),
        ('C-603', 'Kerala Law Academy Law College', 'Kerala Law Academy Law College', 'kerala law academy law college|kerala', 'Kerala', 'Thiruvananthapuram', 'University of Kerala', 'approved', 0),
        ('C-604', 'St. Joseph College of Education', 'St. Joseph College of Education', 'st joseph college of education|tamil nadu', 'Tamil Nadu', 'Chennai', 'TNTEU', 'approved', 0),
        ('C-605', 'Tamil Nadu Agricultural University', 'Tamil Nadu Agricultural University', 'tamil nadu agricultural university|tamil nadu', 'Tamil Nadu', 'Coimbatore', 'TNAU', 'approved', 0)
    `).run();

    const mockFetch = async (url) => {
      if (url.includes('ugc.gov.in/colleges')) {
        return {
          ok: true,
          status: 200,
          text: async () => `
            <table>
              <tr><th>Sr No</th><th>Name of the college</th><th>Affiliated To University</th><th>College address</th><th>District</th><th>State</th><th>Status</th></tr>
              <tr><td>1</td><td>Loyola College</td><td>University of Madras</td><td>Chennai</td><td>Chennai</td><td>Tamil Nadu</td><td>2(f) & 12B</td></tr>
            </table>`,
        };
      }
      if (url.includes('nursing-institute-for-the-year')) {
        return {
          ok: true,
          status: 200,
          text: async () => `
            <a href="https://indiannursingcouncil.org/uploads/pdf/ListOfNursingReport_test.pdf">Suitable</a>
            <a href="https://indiannursingcouncil.org/uploads/pdf/Withdrawal_List_test.pdf">Withdrawal</a>`,
        };
      }
      if (url.includes('ListOfNursingReport_test.pdf')) {
        return {
          ok: true,
          status: 200,
          text: async () => `Karnataka\n1  Government College of Nursing Bangalore  B.Sc(N)  60`,
        };
      }
      if (url.includes('Withdrawal_List_test.pdf')) {
        return {
          ok: true,
          status: 200,
          text: async () => `Tamil Nadu\n1  Withdrawn Nursing Institute  GNM  40`,
        };
      }
      if (url.includes('recognised-universities-colleges')) {
        return {
          ok: true,
          status: 200,
          text: async () => `<a href="https://www.barcouncilofindia.org/uploads/cle_list.pdf">CLE List</a>`,
        };
      }
      if (url.includes('cle_list.pdf')) {
        return {
          ok: true,
          status: 200,
          text: async () => `Kerala\nUniversity of Kerala  Kerala Law Academy Law College  5 Years BA LL.B.  2026-27`,
        };
      }
      if (url.includes('page-regional-committee/src')) {
        return {
          ok: true,
          status: 200,
          text: async () => `<a href="/page-regional-committee-institution-lists/18/tamil-nadu">Tamil Nadu</a>`,
        };
      }
      if (url.includes('tamil-nadu')) {
        return {
          ok: true,
          status: 200,
          text: async () => `
            <table>
              <tr><th>#</th><th>Institution Name</th><th>Affiliating Body</th><th>Course Name</th><th>Intake</th><th>Session</th><th>Order Type</th></tr>
              <tr><td>1</td><td>St. Joseph College of Education</td><td>TNTEU</td><td>B.Ed</td><td>100</td><td>2026-27</td><td>Recognized</td></tr>
            </table>`,
        };
      }
      if (url.includes('List_1A.pdf')) {
        return {
          ok: true,
          status: 200,
          text: async () => `Tamil Nadu\n1  Tamil Nadu Agricultural University  2025-2029`,
        };
      }
      if (url.includes('icar.org.in')) {
        return {
          ok: true,
          status: 200,
          text: async () => `<a href="https://icar.org.in/sites/default/files/List_1A.pdf">List 1A</a>`,
        };
      }
      return { ok: false, status: 404, text: async () => '' };
    };

    const summary = await syncAllPortals({
      db,
      only: ['ugc_general', 'inc', 'bci', 'ncte', 'icar'],
      scope: 'SOUTH',
      fetchFn: mockFetch,
    });
    assert.equal(summary.length, 5);
    for (const s of summary) {
      assert.equal(s.status, 'ok', `Expected ok for ${s.portal}, got ${s.error}`);
      assert.ok(s.matched >= 1, `Expected >=1 match for ${s.portal}`);
    }
  } finally {
    db.close();
    if (prevDb === undefined) delete process.env.PA_AI_DB_PATH;
    else process.env.PA_AI_DB_PATH = prevDb;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
