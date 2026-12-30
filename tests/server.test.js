const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { getDb } = require('../src/core/db');
const { startServer } = require('../src/server/server');

test('HTTP server API endpoints respond accurately', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-ai-srv-'));
  const dbPath = path.join(dir, 'test.db');
  const prevDb = process.env.PA_AI_DB_PATH;
  process.env.PA_AI_DB_PATH = dbPath;

  const db = getDb();
  db.prepare(`
    INSERT INTO colleges (aishe_code, raw_name, clean_name, normalized_key, state, district, university_name, status, lat, lng, confidence, is_duplicate)
    VALUES
      ('C-101', 'Alpha College', 'Alpha College', 'alpha', 'Goa', 'North Goa', 'Goa University', 'approved', 15.5, 73.8, 0.95, 0),
      ('C-102', 'Beta College', 'Beta College', 'beta', 'Goa', 'North Goa', 'Goa University', 'needs_review', 15.51, 73.81, 0.45, 0),
      ('C-103', 'Alpha College', 'Alpha College', 'alpha', 'Goa', 'North Goa', 'Goa University', 'pending', NULL, NULL, 0, 1)
  `).run();
  db.prepare(`UPDATE colleges SET duplicate_of = 'C-101', duplicate_reason = 'Same name' WHERE aishe_code = 'C-103'`).run();
  db.close();

  const server = startServer(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. HTML index
    const idxRes = await fetch(`${baseUrl}/`);
    assert.equal(idxRes.status, 200);
    assert.ok((await idxRes.text()).includes('<!DOCTYPE html>'));

    // 2. Stats & Filters & Config & Verification Rule
    const stats = await (await fetch(`${baseUrl}/api/stats`)).json();
    assert.equal(stats.summary.total, 3);
    assert.equal(stats.summary.approved, 1);

    const verifyRule = await (await fetch(`${baseUrl}/api/councils/verification-rule`)).json();
    assert.equal(verifyRule.rule.title, 'Quick Verification Rule for Parents');
    assert.equal(verifyRule.councils.length, 5);
    assert.ok(Array.isArray(verifyRule.universal_steps) && verifyRule.universal_steps.length >= 5);
    assert.ok(Array.isArray(verifyRule.course_guides) && verifyRule.course_guides.length >= 10);

    const filters = await (await fetch(`${baseUrl}/api/filters?state=Goa`)).json();
    assert.equal(filters.states.length, 1);
    assert.equal(filters.districts.length, 1);

    const cfg = await (await fetch(`${baseUrl}/api/config`)).json();
    assert.equal(typeof cfg.googleMapsApiKey, 'string');

    // 3. Colleges search & filters & boundaries & accreditation & triage & review-queue & quota
    const cols = await (await fetch(`${baseUrl}/api/colleges?state=Goa&q=Alpha&status=approved&lat=15.5&lng=73.8&radiusKm=50&limit=10`)).json();
    assert.ok(cols.rows.length >= 1);
    assert.ok(Array.isArray(cols.rows[0].matched_councils));

    const bounds = await (await fetch(`${baseUrl}/api/boundaries?state=Goa`)).json();
    assert.ok(bounds && typeof bounds === 'object');

    const acc = await (await fetch(`${baseUrl}/api/stats/accreditation`)).json();
    assert.ok('nirf' in acc && 'naac' in acc);

    const triage = await (await fetch(`${baseUrl}/api/triage?state=Goa`)).json();
    assert.equal(triage.state, 'Goa');

    const rq = await (await fetch(`${baseUrl}/api/review-queue?state=Goa`)).json();
    assert.equal(rq.rows.length, 1);
    assert.equal(rq.rows[0].aishe_code, 'C-102');

    const quota = await (await fetch(`${baseUrl}/api/quota`)).json();
    assert.ok('google_places' in quota && 'gemini_maps' in quota);

    // 4. Approve/update a college via POST /api/colleges/:code/approve
    const updRes = await fetch(`${baseUrl}/api/colleges/C-102/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: 15.52, lng: 73.82, review_notes: 'Verified in test' }),
    });
    assert.equal(updRes.status, 200);

    // 5. Update NAAC via POST /api/naac/update
    const naacUpd = await fetch(`${baseUrl}/api/naac/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aishe_code: 'C-101', grade: 'A+', cgpa: 3.5, cycle: '2', valid_upto: '2029' }),
    });
    assert.equal(naacUpd.status, 200);

    // 6. Export MyMaps via POST /api/export (for a non-existent state so no files written)
    const expRes = await fetch(`${baseUrl}/api/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: 'NoSuchState' }),
    });
    assert.equal(expRes.status, 200);

    // 7. Purge duplicates & check audit log
    const purgeRes = await (await fetch(`${baseUrl}/api/duplicates/purge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aishe_codes: ['C-103'] }),
    })).json();
    assert.equal(purgeRes.purged, 1);

    const audit = await (await fetch(`${baseUrl}/api/duplicates/audit?state=Goa`)).json();
    assert.equal(audit.rows.length, 1);

    // 8. Automated Parent Check for a pinned college
    const parentCheck = await (await fetch(`${baseUrl}/api/parent-check/C-101`)).json();
    assert.equal(parentCheck.college.aishe_code, 'C-101');
    assert.equal(parentCheck.automated_steps.length, 5);
    assert.ok(Array.isArray(parentCheck.detected_authorities) && parentCheck.detected_authorities.length >= 1);

    // 9. Stakeholder Ecosystem playbook & per-college report
    const playbook = await (await fetch(`${baseUrl}/api/stakeholders/playbook`)).json();
    assert.equal(playbook.personas.length, 5);
    assert.equal(playbook.data_sources.length, 22);
    const stakeholder = await (await fetch(`${baseUrl}/api/stakeholders/C-101`)).json();
    assert.equal(stakeholder.college.aishe_code, 'C-101');
    assert.equal(stakeholder.personas.length, 5);
    assert.equal(audit.rows[0].aishe_code, 'C-103');

    // 8. 404 fallback
    const notFound = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(notFound.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (prevDb === undefined) delete process.env.PA_AI_DB_PATH;
    else process.env.PA_AI_DB_PATH = prevDb;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});
