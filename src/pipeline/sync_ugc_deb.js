const { getDb } = require('../core/db');
const {
  extractHtmlTables,
  fetchWithRetry,
  normalizeStateName,
  replaceLiveSyncApprovals,
} = require('./portal_sync_utils');

const UGC_DEB_ENDPOINTS = [
  { mode: 'ODL/Online', url: 'https://deb.ugc.ac.in/Home/HEI_Prog_List' },
];

function parseUgcDebHtml(html, defaultMode = 'ODL', sourceUrl = UGC_DEB_ENDPOINTS[0].url) {
  const tables = extractHtmlTables(html);
  const rows = [];
  for (const tbl of tables) {
    for (const r of tbl.rows) {
      const obj = r.obj || {};
      const cells = r.cells || [];
      let name = '';
      let state = '';
      let course = `${defaultMode} Programmes`;
      let status = 'Approved';
      let academicYear = '';

      for (const [k, v] of Object.entries(obj)) {
        if (/university|hei|institution|name/i.test(k)) name = v;
        else if (/state/i.test(k)) state = v;
        else if (/program|course/i.test(k) && v) course = `${defaultMode}: ${v}`;
        else if (/session|year/i.test(k) && v) academicYear = v;
        else if (/status|approv|recogni/i.test(k) && v) status = v;
      }

      if (!name && cells.length >= 2) {
        const startIdx = /^\d+\.?$/.test(cells[0]) ? 1 : 0;
        state = cells[startIdx] || '';
        name = cells[startIdx + 1] || '';
      }

      if (!name || /name\s+of\s+(the\s+)?hei|university\s+name|s\.?\s*no/i.test(name)) continue;
      rows.push({
        institution_name: name.trim(),
        course_name: course,
        academic_year: academicYear || null,
        approval_status: status,
        state: normalizeStateName(state),
        source_url: sourceUrl,
      });
    }
  }
  return rows;
}

async function syncUgcDeb({
  db = getDb(),
  scope = 'SOUTH',
  dryRun = false,
  fetchFn = fetchWithRetry,
} = {}) {
  const allRows = [];
  const errors = [];

  for (const ep of UGC_DEB_ENDPOINTS) {
    try {
      const res = await fetchFn(ep.url);
      if (!res.ok) {
        errors.push(`${ep.mode}: HTTP ${res.status}`);
        continue;
      }
      const html = await res.text();
      allRows.push(...parseUgcDebHtml(html, ep.mode, ep.url));
    } catch (err) {
      errors.push(`${ep.mode}: ${err.message}`);
    }
  }

  if (allRows.length === 0 && errors.length > 0) {
    throw new Error(`UGC-DEB sync failed: ${errors.join('; ')}`);
  }

  const result = replaceLiveSyncApprovals(db, 'UGC_DEB', allRows, {
    sourceUrl: UGC_DEB_ENDPOINTS[0].url,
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
  syncUgcDeb({ scope, dryRun })
    .then((r) => console.log('UGC-DEB sync:', r))
    .catch((err) => {
      console.error('UGC-DEB sync failed:', err.message);
      process.exitCode = 1;
    });
}

module.exports = {
  UGC_DEB_ENDPOINTS,
  parseUgcDebHtml,
  syncUgcDeb,
};
