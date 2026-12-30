const { getDb } = require('../core/db');
const {
  extractHtmlTables,
  fetchWithRetry,
  normalizeStateName,
  replaceLiveSyncApprovals,
} = require('./portal_sync_utils');

const NMC_ENDPOINTS = [
  { course: 'MBBS', url: 'https://nmc.org.in/page/information-desk-for-students-to-study-in-india-list-of-college-teaching-mbbs' },
  { course: 'PG (MD/MS)', url: 'https://nmc.org.in/page/information-desk-for-students-to-study-in-india-list-of-college-teaching-pg-courses' },
];

function parseNmcData(payload, defaultCourse = 'MBBS', sourceUrl = NMC_ENDPOINTS[0].url) {
  const rows = [];
  if (typeof payload === 'string' && payload.trim().startsWith('[')) {
    try {
      payload = JSON.parse(payload);
    } catch {
      // fall through to HTML parsing
    }
  }

  if (Array.isArray(payload)) {
    for (const r of payload) {
      const name = String(r.college_name || r.collegeName || r.name || r.CollegeName || '').trim();
      if (!name) continue;
      const state = normalizeStateName(r.state || r.State || r.state_name || '');
      const course = String(r.course || r.Course || defaultCourse).trim();
      const status = String(r.status || r.recognition_status || r.Status || 'Permitted/Recognized').trim();
      const intakeRaw = r.seats || r.intake || r.annual_intake || r.Intake;
      const intake = intakeRaw && /^\d+$/.test(String(intakeRaw).trim()) ? Number(intakeRaw) : null;
      rows.push({
        institution_name: name,
        course_name: course,
        academic_year: r.year ? String(r.year) : null,
        approval_status: status,
        intake,
        state,
        district: r.district ? String(r.district).trim() : null,
        source_url: sourceUrl,
      });
    }
    return rows;
  }

  const tables = extractHtmlTables(String(payload || ''));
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
        else if (/course|degree/i.test(k) && v) course = v;
        else if (/status|recogni|permi/i.test(k) && v) status = v;
        else if (/seat|intake/i.test(k)) {
          const m = String(v).match(/\d+/);
          if (m) intake = Number(m[0]);
        }
      }

      if (!name && cells.length >= 2) {
        const startIdx = /^\d+\.?$/.test(cells[0]) ? 1 : 0;
        state = cells[startIdx] || '';
        name = cells[startIdx + 1] || '';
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

async function syncNmc({
  db = getDb(),
  scope = 'SOUTH',
  dryRun = false,
  fetchFn = fetchWithRetry,
} = {}) {
  const allRows = [];
  const errors = [];

  for (const ep of NMC_ENDPOINTS) {
    try {
      const res = await fetchFn(ep.url);
      if (!res.ok) {
        errors.push(`${ep.course}: HTTP ${res.status}`);
        continue;
      }
      const text = await res.text();
      allRows.push(...parseNmcData(text, ep.course, ep.url));
    } catch (err) {
      errors.push(`${ep.course}: ${err.message}`);
    }
  }

  if (allRows.length === 0 && errors.length > 0) {
    throw new Error(`NMC sync failed: ${errors.join('; ')}`);
  }

  const result = replaceLiveSyncApprovals(db, 'NMC', allRows, {
    sourceUrl: NMC_ENDPOINTS[0].url,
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
  syncNmc({ scope, dryRun })
    .then((r) => console.log('NMC sync:', r))
    .catch((err) => {
      console.error('NMC sync failed:', err.message);
      process.exitCode = 1;
    });
}

module.exports = {
  NMC_ENDPOINTS,
  parseNmcData,
  syncNmc,
};
