const { getDb } = require('../core/db');
const {
  extractHtmlTables,
  fetchWithRetry,
  normalizeStateName,
  replaceLiveSyncApprovals,
} = require('./portal_sync_utils');

const PCI_ENDPOINTS = [
  { course: 'B.Pharm', url: 'https://pci.nic.in/approved_degree_institutes_us__12.html' },
  { course: 'D.Pharm', url: 'https://pci.nic.in/approved_colleges_diplom_us_12.html' },
  { course: 'Pharm.D', url: 'https://pci.nic.in/ApprovedInstitutionsForConductofPharmD.html' },
  { course: 'M.Pharm', url: 'https://pci.nic.in/approved_institutes_mpharm.html' },
];

function parsePciHtml(html, defaultCourse = 'B.Pharm', sourceUrl = PCI_ENDPOINTS[0].url) {
  const tables = extractHtmlTables(html);
  const rows = [];
  for (const tbl of tables) {
    for (const r of tbl.rows) {
      const obj = r.obj || {};
      const cells = r.cells || [];
      let name = '';
      let state = '';
      let district = '';
      let status = 'Approved';
      let academicYear = '';
      let intake = null;

      for (const [k, v] of Object.entries(obj)) {
        if (/name|institution|college/i.test(k)) name = v;
        else if (/state/i.test(k)) state = v;
        else if (/district|city/i.test(k)) district = v;
        else if (/approval|status|upto|valid/i.test(k)) {
          status = v || status;
          const yr = String(v).match(/20\d{2}(?:\s*[-–]\s*\d{2,4})?/);
          if (yr) academicYear = yr[0];
        } else if (/intake|seats/i.test(k)) {
          const m = String(v).match(/\d+/);
          if (m) intake = Number(m[0]);
        }
      }

      if (!name && cells.length >= 2) {
        const startIdx = /^\d+\.?$/.test(cells[0]) ? 1 : 0;
        name = cells[startIdx] || '';
        state = cells[startIdx + 1] || '';
        if (cells[startIdx + 2] && /20\d{2}|approv|withdraw/i.test(cells[startIdx + 2])) {
          status = cells[startIdx + 2];
        }
      }

      if (!name || /name\s+of\s+(the\s+)?institution|s\.?\s*no/i.test(name)) continue;
      rows.push({
        institution_name: name.trim(),
        course_name: defaultCourse,
        academic_year: academicYear || null,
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

async function syncPci({
  db = getDb(),
  scope = 'SOUTH',
  dryRun = false,
  fetchFn = fetchWithRetry,
} = {}) {
  const allRows = [];
  const errors = [];

  for (const ep of PCI_ENDPOINTS) {
    try {
      const res = await fetchFn(ep.url);
      if (!res.ok) {
        errors.push(`${ep.course}: HTTP ${res.status}`);
        continue;
      }
      const html = await res.text();
      allRows.push(...parsePciHtml(html, ep.course, ep.url));
    } catch (err) {
      errors.push(`${ep.course}: ${err.message}`);
    }
  }

  if (allRows.length === 0 && errors.length > 0) {
    throw new Error(`PCI sync failed: ${errors.join('; ')}`);
  }

  const result = replaceLiveSyncApprovals(db, 'PCI', allRows, {
    sourceUrl: PCI_ENDPOINTS[0].url,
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
  syncPci({ scope, dryRun })
    .then((r) => console.log('PCI sync:', r))
    .catch((err) => {
      console.error('PCI sync failed:', err.message);
      process.exitCode = 1;
    });
}

module.exports = {
  PCI_ENDPOINTS,
  parsePciHtml,
  syncPci,
};
