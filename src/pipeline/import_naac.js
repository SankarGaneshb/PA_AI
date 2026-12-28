const path = require('node:path');
const XLSX = require('xlsx');
const { getDb } = require('../core/db');
const { tokenSimilarity, extractTrustPrefix, matchesDistrictOrCity } = require('../core/parser');

function parseNaacWorkbook(wb) {
  const targetSheets = wb.SheetNames.filter((n) => !/^XLSTAT_/i.test(n));
  const preferred = targetSheets.filter((n) => /^(Colleges|Universities)$/i.test(n));
  const sheetsToRead = preferred.length > 0 ? preferred : targetSheets;
  const allRows = [];
  for (const name of sheetsToRead) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: '' });
    for (const r of rows) {
      allRows.push({ ...r, __sheet: name });
    }
  }
  return allRows;
}

function extractStateFromAddress(addr) {
  const parts = String(addr || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const last = parts[parts.length - 1];
    if (/^\d{6}$/.test(last) && parts.length >= 2) return parts[parts.length - 2];
    return last;
  }
  return '';
}

function ingestNaacRows(db, rows, { stateFilter = null } = {}) {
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

  // Clear previous NAAC records when doing a full import without stateFilter
  if (!stateFilter) {
    db.exec(`DELETE FROM naac_accreditations;`);
  }

  const insert = db.prepare(`
    INSERT INTO naac_accreditations (
      aishe_code, institution_name, state, district, grade, cgpa, cycle, valid_upto,
      matched_aishe_code, match_confidence
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  let imported = 0;
  let matched = 0;

  db.exec('BEGIN');
  try {
    for (const r of rows) {
      const aishe = String(r['Aishe-Id'] || r['AISHE Code'] || r['Aishe Code'] || r['aishe_code'] || '').trim().toUpperCase();
      const name = String(r['HEI Name'] || r['Institution Name'] || r['Name'] || r['College Name'] || r['institution_name'] || '').trim();
      const address = String(r['Address'] || '').trim();
      const state = String(r['State'] || r['state'] || extractStateFromAddress(address) || '').trim();
      const district = String(r['District'] || r['district'] || '').trim();
      const grade = String(r['Current Grade'] || r['Grade'] || r['NAAC Grade'] || r['grade'] || '').trim();
      const cgpa = Number(r['Current CGPA'] || r['CGPA'] || r['cgpa'] || '') || null;
      const cycle = String(r['Current Cycle Number'] || r['Cycle'] || r['cycle'] || '').trim();
      const validUpto = String(r['Valid Up To'] || r['Valid Upto'] || r['Date Of Declaration'] || r['valid_upto'] || '').trim();

      if (!name || !grade) continue;
      if (stateFilter && state.toLowerCase() !== stateFilter.toLowerCase()) continue;

      let matchedCode = null;
      let matchConf = 0;

      if (aishe && byAishe.has(aishe)) {
        matchedCode = byAishe.get(aishe).aishe_code;
        matchConf = 1.0;
      } else {
        const candidates = byState.get(state.toLowerCase()) || [];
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

      insert.run(aishe || null, name, state, district, grade, cgpa, cycle, validUpto, matchedCode, matchConf);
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

function importNaac(filePath, { stateFilter = null } = {}) {
  const db = getDb();
  const wb = XLSX.readFile(path.resolve(filePath));
  const rows = parseNaacWorkbook(wb);
  const res = ingestNaacRows(db, rows, { stateFilter });
  console.log(`NAAC import complete: imported=${res.imported}, matched_to_colleges=${res.matched}`);
  return res;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const getArg = (f, d = null) => {
    const idx = args.indexOf(f);
    return idx !== -1 ? args[idx + 1] : d;
  };
  const file = getArg('--file');
  if (!file) {
    console.error('Usage: node src/pipeline/import_naac.js --file <path-to-naac.xlsx|csv> [--state "Goa"]');
    process.exit(1);
  }
  importNaac(file, { stateFilter: getArg('--state', null) });
}

module.exports = { importNaac, parseNaacWorkbook, ingestNaacRows };
