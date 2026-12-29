const fs = require('node:fs');
const path = require('node:path');
const XLSX = require('xlsx');
const { getDb } = require('../core/db');
const { parseCollegeName } = require('../core/parser');
const { rematchExistingNirf } = require('./sync_nirf');

const DEFAULT_UNIV_XLSX = path.join(__dirname, '..', '..', 'data', 'University.xlsx');

function inferType(aisheCode) {
  if (aisheCode.startsWith('I-')) return 'Institute of National Importance';
  if (aisheCode.startsWith('S-')) return 'Standalone Institution';
  return 'University';
}

function ingestUniversities({ file = null } = {}) {
  const db = getDb();
  const records = new Map();

  const addRecord = (codeRaw, { name, state, district = '', website = '', management = '', universityType = '' }) => {
    const code = String(codeRaw || '').trim().toUpperCase();
    if (!/^[UIS]-\d+$/.test(code)) return;
    const rawName = String(name || '').trim();
    const st = String(state || '').trim();
    if (!rawName || !st) return;

    const existing = records.get(code);
    if (!existing) {
      records.set(code, {
        aishe_code: code,
        raw_name: rawName,
        state: st,
        district: String(district || '').trim(),
        website: String(website || '').trim(),
        management: String(management || '').trim(),
        university_type: String(universityType || inferType(code)).trim(),
      });
    } else {
      if (!existing.district && district) existing.district = String(district).trim();
      if (!existing.website && website) existing.website = String(website).trim();
      if (!existing.management && management) existing.management = String(management).trim();
      if (!existing.university_type && universityType) existing.university_type = String(universityType).trim();
    }
  };

  // 1. Optional official AISHE University.xlsx
  const xlsxPath = file ? path.resolve(file) : DEFAULT_UNIV_XLSX;
  if (fs.existsSync(xlsxPath)) {
    console.log(`Reading ${xlsxPath}...`);
    const wb = XLSX.readFile(xlsxPath);
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(ws, { range: 2, defval: '' });
    for (const r of rows) {
      addRecord(r['Aishe Code'] || r['AISHE Code'], {
        name: r['Name'] || r['University Name'],
        state: r['State'],
        district: r['District'] || r['City'] || '',
        website: r['Website'] || '',
        management: r['Management'] || r['Manegement'] || '',
        universityType: r['University Type'] || r['Type'] || 'University',
      });
    }
  }

  // 2. Synthesize from NIRF rankings (U-*, I-*, S-*)
  const nirfRows = db.prepare(`
    SELECT nirf_id, name, city, state
    FROM nirf_rankings
    ORDER BY year DESC
  `).all();
  for (const r of nirfRows) {
    const m = String(r.nirf_id || '').match(/\b([UIS]-\d+)\b/i);
    if (m) {
      addRecord(m[1], { name: r.name, state: r.state, district: r.city || '' });
    }
  }

  // 3. Synthesize from NAAC accreditations (U-*, I-*, S-*)
  const naacRows = db.prepare(`
    SELECT aishe_code, institution_name, state, district
    FROM naac_accreditations
    WHERE aishe_code IS NOT NULL AND aishe_code != ''
  `).all();
  for (const r of naacRows) {
    addRecord(r.aishe_code, { name: r.institution_name, state: r.state, district: r.district || '' });
  }

  // 4. Synthesize from colleges.university_aishe_code (U-*)
  const univFromColleges = db.prepare(`
    SELECT university_aishe_code, university_name, university_type, state
    FROM colleges
    WHERE university_aishe_code LIKE 'U-%' AND university_name != ''
    GROUP BY university_aishe_code
  `).all();
  for (const r of univFromColleges) {
    addRecord(r.university_aishe_code, {
      name: r.university_name,
      state: r.state,
      universityType: r.university_type || 'University',
    });
  }

  const upsert = db.prepare(`
    INSERT INTO colleges (
      aishe_code, raw_name, clean_name, normalized_key, extracted_address, pincode,
      state, district, website, college_type, management, university_aishe_code, university_name, university_type
    ) VALUES (
      @aishe_code, @raw_name, @clean_name, @normalized_key, @extracted_address, @pincode,
      @state, @district, @website, @college_type, @management, @aishe_code, @raw_name, @university_type
    )
    ON CONFLICT(aishe_code) DO UPDATE SET
      raw_name = excluded.raw_name,
      clean_name = excluded.clean_name,
      normalized_key = excluded.normalized_key,
      district = COALESCE(NULLIF(colleges.district, ''), excluded.district),
      website = COALESCE(NULLIF(colleges.website, ''), excluded.website),
      university_type = COALESCE(NULLIF(colleges.university_type, ''), excluded.university_type),
      updated_at = datetime('now')
  `);

  let upserted = 0;
  db.exec('BEGIN');
  try {
    for (const rec of records.values()) {
      const parsed = parseCollegeName(rec.raw_name, rec.district, rec.state);
      upsert.run({
        aishe_code: rec.aishe_code,
        raw_name: rec.raw_name,
        clean_name: parsed.cleanName,
        normalized_key: parsed.normalizedKey,
        extracted_address: parsed.extractedAddress,
        pincode: parsed.pincode,
        state: rec.state,
        district: rec.district,
        website: rec.website,
        college_type: inferType(rec.aishe_code),
        management: rec.management,
        university_type: rec.university_type,
      });
      upserted++;
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  console.log(`Upserted ${upserted} universities/INIs/standalone institutions into colleges.`);

  // Re-link NIRF and NAAC
  const nirfRes = rematchExistingNirf();
  const naacUpd = db.prepare(`
    UPDATE naac_accreditations
    SET matched_aishe_code = UPPER(TRIM(aishe_code)),
        match_confidence = 1.0,
        updated_at = datetime('now')
    WHERE matched_aishe_code IS NULL
      AND UPPER(TRIM(COALESCE(aishe_code, ''))) IN (SELECT UPPER(aishe_code) FROM colleges WHERE is_duplicate = 0)
  `).run();
  console.log(`Rematched NAAC by exact AISHE code: +${naacUpd.changes}`);

  return { upserted, nirfMatched: nirfRes.matched, naacAdded: naacUpd.changes };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const idx = args.indexOf('--file');
  const file = idx !== -1 ? args[idx + 1] : null;
  ingestUniversities({ file });
}

module.exports = { ingestUniversities };
