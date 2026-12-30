const path = require('node:path');
const XLSX = require('xlsx');
const { getDb } = require('../core/db');
const { tokenSimilarity, extractTrustPrefix, matchesDistrictOrCity } = require('../core/parser');

const VALID_COUNCILS = new Set([
  'UGC_GENERAL', 'AICTE', 'NMC', 'DCI', 'AYUSH', 'INC',
  'BCI', 'PCI', 'COA', 'NCTE', 'ICAR', 'UGC_DEB',
]);

function parseCouncilWorkbook(wb) {
  const targetSheets = wb.SheetNames.filter((n) => !/^XLSTAT_/i.test(n));
  const allRows = [];
  for (const name of targetSheets) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: '' });
    for (const r of rows) {
      allRows.push({ ...r, __sheet: name });
    }
  }
  return allRows;
}

function pickField(row, keys) {
  for (const k of keys) {
    if (row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== '') {
      return String(row[k]).trim();
    }
  }
  const lowerMap = new Map(Object.keys(row).map((k) => [k.toLowerCase().trim(), row[k]]));
  for (const k of keys) {
    const v = lowerMap.get(k.toLowerCase());
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      return String(v).trim();
    }
  }
  return '';
}

function normalizeApprovalStatus(rawStatus) {
  const s = String(rawStatus || '').trim();
  if (!s) return 'Approved';
  if (/withdraw|cancel|disapprove|debar|reject|not\s+approved/i.test(s)) return 'Withdrawn';
  if (/under\s*process|applied|pending/i.test(s)) return 'Under Process (Unapproved)';
  if (/conditional|provisional/i.test(s)) return 'Conditional';
  if (/active|approved|valid|recogni[sz]ed|permitted/i.test(s)) return 'Approved';
  return s;
}

function ingestCouncilRows(
  db,
  rows,
  { councilCode, academicYear = '', stateFilter = null, replaceExisting = false, sourceUrl = null } = {}
) {
  const code = String(councilCode || '').trim().toUpperCase();
  if (!VALID_COUNCILS.has(code)) {
    throw new Error(`Invalid council_code "${councilCode}". Must be one of: ${[...VALID_COUNCILS].join(', ')}`);
  }

  const colleges = db
    .prepare(`SELECT aishe_code, clean_name, state, district, extracted_address FROM colleges WHERE is_duplicate = 0`)
    .all();

  const byAishe = new Map(colleges.map((c) => [c.aishe_code.toUpperCase(), c]));
  const byState = new Map();
  for (const c of colleges) {
    const k = (c.state || '').toLowerCase();
    if (!byState.has(k)) byState.set(k, []);
    byState.get(k).push(c);
  }

  if (replaceExisting && !stateFilter) {
    db.prepare(`DELETE FROM council_approvals WHERE council_code = ? AND source_type = 'IMPORT'`).run(code);
  }

  const insert = db.prepare(`
    INSERT INTO council_approvals (
      council_code, institution_name, course_name, academic_year, approval_status,
      intake, state, district, matched_aishe_code, match_confidence, source_url, source_type, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'IMPORT', ?)
  `);

  let imported = 0;
  let matched = 0;

  db.exec('BEGIN');
  try {
    for (const r of rows) {
      const aishe = pickField(r, ['Aishe-Id', 'AISHE Code', 'Aishe Code', 'aishe_code']).toUpperCase();
      const name = pickField(r, [
        'Institution Name', 'College Name', 'Name of College', 'Name of Institution',
        'Name', 'institution_name', 'college_name',
      ]);
      if (!name) continue;

      const state = pickField(r, ['State', 'state', 'State/UT']);
      if (stateFilter && state && state.toLowerCase() !== stateFilter.toLowerCase()) continue;
      if (stateFilter && !state) continue;

      const district = pickField(r, ['District', 'district', 'City']);
      const course = pickField(r, ['Course', 'Course Name', 'Programme', 'Stream', 'course_name']);
      const rowYear = pickField(r, ['Academic Year', 'Session', 'Year', 'academic_year']) || academicYear;
      const rawStatus = pickField(r, ['Approval Status', 'Status', 'approval_status', 'status']);
      const status = normalizeApprovalStatus(rawStatus);
      const intakeRaw = pickField(r, ['Intake', 'Seats', 'Sanctioned Intake', 'intake']);
      const intake = intakeRaw && /^\d+$/.test(intakeRaw) ? Number(intakeRaw) : null;
      const rowSourceUrl = pickField(r, ['Source URL', 'source_url', 'URL']) || sourceUrl || null;
      const notes = pickField(r, ['Notes', 'Remarks', 'notes']);

      let matchedCode = null;
      let matchConf = 0;

      if (aishe && byAishe.has(aishe)) {
        matchedCode = byAishe.get(aishe).aishe_code;
        matchConf = 1.0;
      } else {
        const candidates = state ? (byState.get(state.toLowerCase()) || []) : colleges;
        for (const c of candidates) {
          const { campusName } = extractTrustPrefix(c.clean_name);
          const sim = Math.max(tokenSimilarity(c.clean_name, name), tokenSimilarity(campusName, name));
          if (sim < 0.7) continue;
          const distOk = !district || matchesDistrictOrCity(`${district}, ${state}`, c.district, c.extracted_address);
          const conf = Number((sim * (distOk ? 1 : 0.85)).toFixed(3));
          if (conf >= 0.7 && conf > matchConf) {
            matchedCode = c.aishe_code;
            matchConf = conf;
          }
        }
      }

      insert.run(
        code,
        name,
        course || null,
        rowYear || null,
        status,
        intake,
        state || null,
        district || null,
        matchedCode,
        matchConf,
        rowSourceUrl,
        notes || null
      );
      imported++;
      if (matchedCode) matched++;
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { imported, matched };
}

function importCouncilFile(filePath, opts = {}) {
  const db = getDb();
  const wb = XLSX.readFile(path.resolve(filePath));
  const rows = parseCouncilWorkbook(wb);
  const res = ingestCouncilRows(db, rows, opts);
  console.log(
    `Council (${opts.councilCode}) import complete: imported=${res.imported}, matched_to_colleges=${res.matched}`
  );
  return res;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const getArg = (f, d = null) => {
    const idx = args.indexOf(f);
    return idx !== -1 && args[idx + 1] ? args[idx + 1] : d;
  };
  const councilCode = getArg('--council');
  const file = getArg('--file');
  if (!councilCode || !file) {
    console.error(
      'Usage: node src/pipeline/import_council_approvals.js --council <NMC|BCI|PCI|COA|NCTE> --file <path.xlsx|csv> [--year 2026-27] [--state "Goa"] [--replace]'
    );
    process.exit(1);
  }
  importCouncilFile(file, {
    councilCode,
    academicYear: getArg('--year', ''),
    stateFilter: getArg('--state', null),
    replaceExisting: args.includes('--replace'),
    sourceUrl: getArg('--source-url', null),
  });
}

module.exports = {
  VALID_COUNCILS,
  parseCouncilWorkbook,
  normalizeApprovalStatus,
  ingestCouncilRows,
  importCouncilFile,
};
