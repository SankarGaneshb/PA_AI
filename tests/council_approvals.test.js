const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const XLSX = require('xlsx');

const { getDb } = require('../src/core/db');
const { startServer } = require('../src/server/server');
const {
  ingestCouncilRows,
  normalizeApprovalStatus,
} = require('../src/pipeline/import_council_approvals');

test('council_approvals ingestion, matching, and HTTP endpoints work end-to-end', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-ai-council-'));
  const dbPath = path.join(dir, 'test.db');
  const prevDb = process.env.PA_AI_DB_PATH;
  process.env.PA_AI_DB_PATH = dbPath;

  const db = getDb();
  db.prepare(`
    INSERT INTO colleges (aishe_code, raw_name, clean_name, normalized_key, state, district, status, lat, lng, is_duplicate)
    VALUES
      ('C-501', 'Goa College of Pharmacy', 'Goa College of Pharmacy', 'goa college of pharmacy', 'Goa', 'North Goa', 'approved', 15.49, 73.82, 0),
      ('C-502', 'V.M. Salgaocar College of Law', 'V.M. Salgaocar College of Law', 'vm salgaocar college of law', 'Goa', 'North Goa', 'approved', 15.48, 73.81, 0)
  `).run();

  // 1. Test status normalization
  assert.equal(normalizeApprovalStatus('Active / Approved'), 'Approved');
  assert.equal(normalizeApprovalStatus('Withdrawn due to non-compliance'), 'Withdrawn');
  assert.equal(normalizeApprovalStatus('Applied for Approval'), 'Under Process (Unapproved)');

  // 2. Test ingestCouncilRows (exact AISHE + fuzzy name/district match)
  const res = ingestCouncilRows(
    db,
    [
      {
        'AISHE Code': 'C-501',
        'Institution Name': 'Goa College of Pharmacy',
        Course: 'B.Pharm',
        'Academic Year': '2026-27',
        Status: 'Approved',
        Intake: 60,
        State: 'Goa',
        District: 'North Goa',
      },
      {
        'Institution Name': 'V M Salgaocar College of Law',
        Course: '5-Year LL.B.',
        'Academic Year': '2026-27',
        Status: 'Withdrawn',
        State: 'Goa',
        District: 'North Goa',
      },
    ],
    { councilCode: 'PCI', academicYear: '2026-27' }
  );
  assert.equal(res.imported, 2);
  assert.equal(res.matched, 2);
  db.close();

  // 3. Test HTTP endpoints
  const server = startServer(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const verifyRes = await (
      await fetch(`${baseUrl}/api/councils/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aishe_code: 'C-501',
          council_code: 'PCI',
          course_name: 'Pharm.D',
          academic_year: '2026-27',
          approval_status: 'Under Process',
          intake: 30,
        }),
      })
    ).json();
    assert.equal(verifyRes.ok, true);
    assert.equal(verifyRes.approval.approval_status, 'Under Process (Unapproved)');
    assert.equal(verifyRes.approval.source_type, 'HIL_VERIFIED');

    const cols = await (await fetch(`${baseUrl}/api/colleges?state=Goa&q=Pharmacy`)).json();
    assert.equal(cols.rows.length, 1);
    assert.ok(cols.rows[0].council_approvals.length >= 2);

    const gov = await (await fetch(`${baseUrl}/api/governance/C-501`)).json();
    assert.ok(gov.council_approvals.length >= 2);

    // 4. Test workbook upload endpoint
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet([
      {
        'Institution Name': 'V.M. Salgaocar College of Law',
        Course: '3-Year LL.B.',
        'Academic Year': '2026-27',
        Status: 'Approved',
        State: 'Goa',
        District: 'North Goa',
      },
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'BCI');
    const base64 = XLSX.write(wb, { type: 'base64', bookType: 'xlsx' });

    const upRes = await (
      await fetch(`${baseUrl}/api/councils/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ council_code: 'BCI', academic_year: '2026-27', base64 }),
      })
    ).json();
    assert.equal(upRes.ok, true);
    assert.equal(upRes.imported, 1);
    assert.equal(upRes.matched, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (prevDb === undefined) delete process.env.PA_AI_DB_PATH;
    else process.env.PA_AI_DB_PATH = prevDb;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});
