const { getDb } = require('../core/db');
const {
  extractHtmlTables,
  fetchWithRetry,
  normalizeStateName,
  isStateInScope,
  replaceLiveSyncApprovals,
} = require('./portal_sync_utils');

const NCTE_SRC_URL = 'https://web.ncte.gov.in/page-regional-committee/src';

function extractNcteStateUrls(html, baseUrl = NCTE_SRC_URL) {
  const links = [...String(html || '').matchAll(/href=["']([^"']*page-regional-committee-institution-lists[^"']+)["']/gi)].map((m) => {
    try {
      return new URL(m[1], baseUrl).href;
    } catch {
      return m[1];
    }
  });
  return [...new Set(links)];
}

function inferStateFromNcteUrl(url) {
  const slug = String(url || '').split('/').pop() || '';
  return normalizeStateName(slug.replace(/-/g, ' '));
}

function parseNcteStateHtml(html, stateName = '', sourceUrl = NCTE_SRC_URL) {
  const tables = extractHtmlTables(html);
  const rows = [];
  for (const tbl of tables) {
    for (const r of tbl.rows) {
      const obj = r.obj || {};
      const cells = r.cells || [];
      let name = '';
      let course = 'B.Ed';
      let intake = null;
      let session = '';
      let orderType = 'Approved';
      let affiliating = '';

      for (const [k, v] of Object.entries(obj)) {
        if (/institution\s+name/i.test(k)) name = v;
        else if (/affiliating\s+body/i.test(k)) affiliating = v;
        else if (/course\s+name/i.test(k) && v) course = v;
        else if (/intake/i.test(k)) {
          const m = String(v).match(/\d+/);
          if (m) intake = Number(m[0]);
        } else if (/session/i.test(k)) session = v;
        else if (/order\s+type/i.test(k) && v) orderType = v;
      }

      if (!name && cells.length >= 2) {
        const startIdx = /^\d+\.?$/.test(cells[0]) ? 1 : 0;
        name = cells[startIdx] || '';
      }

      if (!name || /institution\s+name|file\s+no/i.test(name)) continue;
      rows.push({
        institution_name: name.trim(),
        course_name: course,
        academic_year: session || null,
        approval_status: /withdraw|cancel|abeyance/i.test(orderType) ? 'Withdrawn' : 'Approved',
        intake,
        state: normalizeStateName(stateName),
        notes: affiliating ? `Affiliating Body: ${affiliating}` : null,
        source_url: sourceUrl,
      });
    }
  }
  return rows;
}

async function syncNcte({
  db = getDb(),
  scope = 'SOUTH',
  dryRun = false,
  fetchFn = fetchWithRetry,
} = {}) {
  const hubRes = await fetchFn(NCTE_SRC_URL);
  if (!hubRes.ok) throw new Error(`NCTE SRC HTTP ${hubRes.status}`);
  const hubHtml = await hubRes.text();
  const stateUrls = extractNcteStateUrls(hubHtml, NCTE_SRC_URL);

  const allRows = [];
  const errors = [];

  for (const url of stateUrls) {
    const state = inferStateFromNcteUrl(url);
    if (state && !isStateInScope(state, scope)) continue;
    try {
      const res = await fetchFn(url);
      if (!res.ok) {
        errors.push(`${state || url}: HTTP ${res.status}`);
        continue;
      }
      const html = await res.text();
      allRows.push(...parseNcteStateHtml(html, state, url));
    } catch (err) {
      errors.push(`${state || url}: ${err.message}`);
    }
  }

  if (allRows.length === 0 && errors.length > 0) {
    throw new Error(`NCTE sync failed: ${errors.join('; ')}`);
  }

  const result = replaceLiveSyncApprovals(db, 'NCTE', allRows, {
    sourceUrl: NCTE_SRC_URL,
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
  syncNcte({ scope, dryRun })
    .then((r) => console.log('NCTE sync:', r))
    .catch((err) => {
      console.error('NCTE sync failed:', err.message);
      process.exitCode = 1;
    });
}

module.exports = {
  NCTE_SRC_URL,
  extractNcteStateUrls,
  parseNcteStateHtml,
  syncNcte,
};
