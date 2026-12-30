const { getDb } = require('../core/db');
const {
  extractHtmlTables,
  fetchWithRetry,
  normalizeStateName,
  replaceLiveSyncApprovals,
} = require('./portal_sync_utils');

const UGC_COLLEGES_URL = 'https://www.ugc.gov.in/colleges';

function parseUgcCollegesHtml(html, sourceUrl = UGC_COLLEGES_URL) {
  const tables = extractHtmlTables(html);
  const rows = [];
  for (const tbl of tables) {
    for (const r of tbl.rows) {
      const obj = r.obj || {};
      const cells = r.cells || [];
      let name = '';
      let state = '';
      let district = '';
      let university = '';
      let status = 'Approved';
      let teachingUpto = '';

      for (const [k, v] of Object.entries(obj)) {
        if (/name\s+of\s+the\s+college|college\s+name/i.test(k)) name = v;
        else if (/^state$/i.test(k.trim())) state = v;
        else if (/district/i.test(k)) district = v;
        else if (/affiliated/i.test(k)) university = v;
        else if (/status/i.test(k) && v) status = `UGC ${v}`;
        else if (/teaching\s+upto/i.test(k) && v) teachingUpto = v;
      }

      if (!name && cells.length >= 6) {
        const startIdx = /^\d+\.?$/.test(cells[0]) ? 1 : 0;
        name = cells[startIdx] || '';
        university = cells[startIdx + 1] || '';
        district = cells[startIdx + 3] || '';
        state = cells[startIdx + 4] || '';
        status = cells[startIdx + 5] ? `UGC ${cells[startIdx + 5]}` : status;
      }

      if (!name || /name\s+of\s+the\s+college|sr\.?\s*no/i.test(name)) continue;
      rows.push({
        institution_name: name.trim(),
        course_name: teachingUpto ? `General Degree (${teachingUpto})` : 'General Degree (2(f)/12B)',
        approval_status: status,
        state: normalizeStateName(state),
        district: district.trim() || null,
        notes: university ? `Affiliated to: ${university}` : null,
        source_url: sourceUrl,
      });
    }
  }
  return rows;
}

async function syncUgcGeneral({
  db = getDb(),
  scope = 'SOUTH',
  dryRun = false,
  fetchFn = fetchWithRetry,
} = {}) {
  const res = await fetchFn(UGC_COLLEGES_URL);
  if (!res.ok) throw new Error(`UGC Colleges HTTP ${res.status}`);
  const html = await res.text();
  const rows = parseUgcCollegesHtml(html, UGC_COLLEGES_URL);
  return replaceLiveSyncApprovals(db, 'UGC_GENERAL', rows, {
    sourceUrl: UGC_COLLEGES_URL,
    scope,
    dryRun,
  });
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const all = args.includes('--all');
  const stateArg = args.find((a) => a.startsWith('--state='));
  const scope = all ? 'ALL' : stateArg ? stateArg.split('=')[1] : 'SOUTH';
  syncUgcGeneral({ scope, dryRun })
    .then((r) => console.log('UGC General sync:', r))
    .catch((err) => {
      console.error('UGC General sync failed:', err.message);
      process.exitCode = 1;
    });
}

module.exports = {
  UGC_COLLEGES_URL,
  parseUgcCollegesHtml,
  syncUgcGeneral,
};
