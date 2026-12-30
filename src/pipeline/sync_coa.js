const { getDb } = require('../core/db');
const {
  SOUTH_INDIA_STATES,
  extractHtmlTables,
  fetchWithRetry,
  normalizeStateName,
  replaceLiveSyncApprovals,
} = require('./portal_sync_utils');

const COA_URL = 'https://ecoa.in/academic/public/Approved-Institution-UG-2026';
const STATE_REGEX = new RegExp(`\\b(${SOUTH_INDIA_STATES.join('|')})\\b`, 'i');

function parseCoaHtml(html, sourceUrl = COA_URL) {
  const tables = extractHtmlTables(html);
  const rows = [];
  for (const tbl of tables) {
    for (const r of tbl.rows) {
      const obj = r.obj || {};
      const cells = r.cells || [];
      let name = '';
      let state = '';
      let district = '';
      let course = 'B.Arch';
      let intake = null;
      let status = 'Approved';

      for (const [k, v] of Object.entries(obj)) {
        if (/name|institution|college/i.test(k) && !/course/i.test(k)) name = v;
        else if (/state/i.test(k)) state = v;
        else if (/city|district/i.test(k)) district = v;
        else if (/course/i.test(k) && !/commencement/i.test(k) && v) course = v;
        else if (/intake|seat/i.test(k)) {
          const m = String(v).match(/\d+/);
          if (m) intake = Number(m[0]);
        } else if (/status|valid|approv/i.test(k) && v) status = v;
      }

      if (!name && cells.length >= 2) {
        const startIdx = /^\d+\.?$/.test(cells[0]) ? 1 : 0;
        name = cells[startIdx] || '';
        state = cells[startIdx + 1] || '';
      }

      if (!state && name) {
        const stMatch = name.match(STATE_REGEX);
        if (stMatch) state = stMatch[1];
      }
      // Clean trailing address / Inst. Code from "Name & Address with Inst. Code."
      if (name.includes(',')) {
        name = name.split(',')[0].trim();
      }

      if (!name || /name\s+of\s+(the\s+)?institution|name\s*&\s*address|s\.?\s*no/i.test(name)) continue;
      rows.push({
        institution_name: name.trim(),
        course_name: course,
        approval_status: status,
        intake,
        state: normalizeStateName(state),
        district: district.trim() || null,
        source_url: sourceUrl,
      });
    }
  }
  return rows;
}

async function syncCoa({
  db = getDb(),
  scope = 'SOUTH',
  dryRun = false,
  fetchFn = fetchWithRetry,
} = {}) {
  const res = await fetchFn(COA_URL);
  if (!res.ok) throw new Error(`COA HTTP ${res.status}`);
  const html = await res.text();
  const rows = parseCoaHtml(html, COA_URL);
  return replaceLiveSyncApprovals(db, 'COA', rows, { sourceUrl: COA_URL, scope, dryRun });
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const all = args.includes('--all');
  const stateArg = args.find((a) => a.startsWith('--state='));
  const scope = all ? 'ALL' : stateArg ? stateArg.split('=')[1] : 'SOUTH';
  syncCoa({ scope, dryRun })
    .then((r) => console.log('COA sync:', r))
    .catch((err) => {
      console.error('COA sync failed:', err.message);
      process.exitCode = 1;
    });
}

module.exports = {
  COA_URL,
  parseCoaHtml,
  syncCoa,
};
