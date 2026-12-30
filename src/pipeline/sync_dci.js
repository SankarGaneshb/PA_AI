const { getDb } = require('../core/db');
const {
  extractHtmlTables,
  fetchWithRetry,
  normalizeStateName,
  replaceLiveSyncApprovals,
} = require('./portal_sync_utils');

const DCI_ENDPOINTS = [
  { course: 'BDS', url: 'https://dciindia.gov.in/CollegeList.aspx?Course=BDS' },
  { course: 'MDS', url: 'https://dciindia.gov.in/CollegeList.aspx?Course=MDS' },
];

function parseDciHtml(html, defaultCourse = 'BDS', sourceUrl = DCI_ENDPOINTS[0].url) {
  const tables = extractHtmlTables(html);
  const rows = [];
  for (const tbl of tables) {
    for (const r of tbl.rows) {
      const obj = r.obj || {};
      const cells = r.cells || [];
      let name = '';
      let state = '';
      let course = defaultCourse;
      let status = 'Approved';
      let intake = null;

      for (const [k, v] of Object.entries(obj)) {
        if (/college|institution|name/i.test(k)) name = v;
        else if (/state/i.test(k)) state = v;
        else if (/course/i.test(k) && v) course = v;
        else if (/status|recogni/i.test(k) && v) status = v;
        else if (/seat|intake/i.test(k)) {
          const m = String(v).match(/\d+/);
          if (m) intake = Number(m[0]);
        }
      }

      if (!name && cells.length >= 2) {
        const startIdx = /^\d+\.?$/.test(cells[0]) ? 1 : 0;
        name = cells[startIdx] || '';
        state = cells[startIdx + 1] || '';
      }

      if (!name || /name\s+of\s+(the\s+)?college|s\.?\s*no/i.test(name)) continue;
      rows.push({
        institution_name: name.trim(),
        course_name: course,
        approval_status: status,
        intake,
        state: normalizeStateName(state),
        source_url: sourceUrl,
      });
    }
  }
  return rows;
}

async function syncDci({
  db = getDb(),
  scope = 'SOUTH',
  dryRun = false,
  fetchFn = fetchWithRetry,
} = {}) {
  const allRows = [];
  const errors = [];

  for (const ep of DCI_ENDPOINTS) {
    try {
      const res = await fetchFn(ep.url);
      if (!res.ok) {
        errors.push(`${ep.course}: HTTP ${res.status}`);
        continue;
      }
      const html = await res.text();
      allRows.push(...parseDciHtml(html, ep.course, ep.url));
    } catch (err) {
      errors.push(`${ep.course}: ${err.message}`);
    }
  }

  if (allRows.length === 0 && errors.length > 0) {
    throw new Error(`DCI sync failed: ${errors.join('; ')}`);
  }

  const result = replaceLiveSyncApprovals(db, 'DCI', allRows, {
    sourceUrl: DCI_ENDPOINTS[0].url,
    scope,
    dryRun,
  });
  return { ...result, errors };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const all = args.includes('--all');
  const stateArg = args.find((a) => a.startsWith('--state='));
  const scope = all ? 'ALL' : stateArg ? stateArg.split('=')[1] : 'SOUTH';
  syncDci({ scope, dryRun })
    .then((r) => console.log('DCI sync:', r))
    .catch((err) => {
      console.error('DCI sync failed:', err.message);
      process.exitCode = 1;
    });
}

module.exports = {
  DCI_ENDPOINTS,
  parseDciHtml,
  syncDci,
};
