const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { getDb } = require('../src/core/db');
const { startServer } = require('../src/server/server');

test('Community verification contribution, evidence upload, Admin PIN & HIL approval end-to-end', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-ai-comm-'));
  const dbPath = path.join(dir, 'test.db');
  const prevDb = process.env.PA_AI_DB_PATH;
  const prevPin = process.env.PA_AI_ADMIN_PIN;
  process.env.PA_AI_DB_PATH = dbPath;
  process.env.PA_AI_ADMIN_PIN = 'secret-123';

  const db = getDb();
  db.prepare(`
    INSERT INTO colleges (aishe_code, raw_name, clean_name, normalized_key, state, district, university_name, status, lat, lng, is_duplicate)
    VALUES ('C-701', 'Test Engineering College', 'Test Engineering College', 'test engineering college|tamil nadu', 'Tamil Nadu', 'Chennai', 'Anna University', 'approved', 13.08, 80.27, 0)
  `).run();

  const server = startServer(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  let evidenceId = null;

  try {
    // 1. Reject unsupported MIME type
    const badMime = await fetch(`${baseUrl}/api/verifications/contribute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        aishe_code: 'C-701',
        source_code: 'AICTE',
        contributor_role: 'Student',
        submitted_value: 'EoA 2026-27 Approved',
        source_url: 'https://facilities.aicte-india.org/dashboard/pages/angulardashboard.php#!/approved',
        file_name: 'evil.exe',
        file_mime: 'application/x-msdownload',
        file_base64: Buffer.from('MZ').toString('base64'),
      }),
    });
    assert.equal(badMime.status, 400);

    // 2. Submit valid PNG screenshot proof -> status=pending
    const pngBytes = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const contribRes = await (await fetch(`${baseUrl}/api/verifications/contribute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        aishe_code: 'C-701',
        source_code: 'AICTE',
        contributor_role: 'Admin / Registrar',
        contributor_name: 'Registrar Office',
        submitted_value: 'AICTE EoA 2026-27 Approved (B.Tech CSE 120)',
        source_url: 'https://facilities.aicte-india.org/dashboard/pages/angulardashboard.php#!/approved',
        file_name: 'eoa_proof.png',
        file_mime: 'image/png',
        file_base64: pngBytes.toString('base64'),
      }),
    })).json();
    assert.equal(contribRes.ok, true);
    assert.equal(contribRes.status, 'pending');
    evidenceId = contribRes.id;

    // 3. While pending, AICTE is NOT yet VERIFIED in Role Lenses
    const beforeApproval = await (await fetch(`${baseUrl}/api/stakeholders/C-701`)).json();
    const regBefore = beforeApproval.personas.find((p) => p.id === 'registrar_coe_admin');
    const aicteBefore = regBefore.insights.source_checks.find((c) => c.source.includes('AICTE'));
    assert.notEqual(aicteBefore.status, 'VERIFIED');
    assert.equal(aicteBefore.pending_review, true);

    // 4. Queue lists pending item and notes Admin PIN is required
    const queue = await (await fetch(`${baseUrl}/api/verifications/queue?status=pending`)).json();
    assert.equal(queue.admin_pin_required, true);
    assert.equal(queue.rows.length, 1);

    // 5. Reject review without valid Admin PIN
    const unauthReview = await fetch(`${baseUrl}/api/verifications/${evidenceId}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'approve' }),
    });
    assert.equal(unauthReview.status, 401);

    // 6. Approve with valid Admin PIN -> promotes to VERIFIED & syncs council_approvals
    const approveRes = await (await fetch(`${baseUrl}/api/verifications/${evidenceId}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-pin': 'secret-123' },
      body: JSON.stringify({ action: 'approve' }),
    })).json();
    assert.equal(approveRes.ok, true);
    assert.equal(approveRes.status, 'approved');

    const afterApproval = await (await fetch(`${baseUrl}/api/stakeholders/C-701`)).json();
    const regAfter = afterApproval.personas.find((p) => p.id === 'registrar_coe_admin');
    const aicteAfter = regAfter.insights.source_checks.find((c) => c.source.includes('AICTE'));
    assert.equal(aicteAfter.status, 'VERIFIED');
    assert.equal(aicteAfter.proof.pdf_url, `/api/evidence/${evidenceId}`);
    assert.ok(aicteAfter.proof.verified_at);

    // 7. Evidence endpoint serves uploaded PNG safely
    const evRes = await fetch(`${baseUrl}/api/evidence/${evidenceId}`);
    assert.equal(evRes.status, 200);
    assert.equal(evRes.headers.get('content-type'), 'image/png');
    assert.equal(evRes.headers.get('x-content-type-options'), 'nosniff');

    // 8. Synced into council_approvals as HIL
    const councilRow = db.prepare(`SELECT * FROM council_approvals WHERE matched_aishe_code = 'C-701' AND council_code = 'AICTE'`).get();
    assert.ok(councilRow);
    assert.equal(councilRow.source_type, 'HIL');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    try { db.close(); } catch {}
    const evDir = path.join(__dirname, '..', 'data', 'evidence', 'C-701');
    try { if (fs.existsSync(evDir)) fs.rmSync(evDir, { recursive: true, force: true }); } catch {}
    if (prevDb === undefined) delete process.env.PA_AI_DB_PATH;
    else process.env.PA_AI_DB_PATH = prevDb;
    if (prevPin === undefined) delete process.env.PA_AI_ADMIN_PIN;
    else process.env.PA_AI_ADMIN_PIN = prevPin;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});
