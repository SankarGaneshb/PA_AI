const path = require('node:path');
const XLSX = require('xlsx');
const { getDb } = require('../core/db');
const { parseCollegeName } = require('../core/parser');

const DEFAULT_XLSX = path.join(__dirname, '..', '..', 'data', 'College-Affiliated College.xlsx');

function ingestExcel(xlsxPath = DEFAULT_XLSX, { stateFilter = null } = {}) {
  const db = getDb();
  console.log(`Reading ${xlsxPath}...`);
  const wb = XLSX.readFile(xlsxPath);
  const ws = wb.Sheets[wb.SheetNames[0]];
  // Row 3 (0-indexed 2) is the header row
  const rows = XLSX.utils.sheet_to_json(ws, { range: 2, defval: '' });
  console.log(`Loaded ${rows.length} rows from Excel.`);

  const upsert = db.prepare(`
    INSERT INTO colleges (
      aishe_code, raw_name, clean_name, normalized_key, extracted_address, pincode,
      state, district, website, year_of_establishment, location_type, college_type,
      management, university_aishe_code, university_name, university_type
    ) VALUES (
      @aishe_code, @raw_name, @clean_name, @normalized_key, @extracted_address, @pincode,
      @state, @district, @website, @year_of_establishment, @location_type, @college_type,
      @management, @university_aishe_code, @university_name, @university_type
    )
    ON CONFLICT(aishe_code) DO UPDATE SET
      raw_name = excluded.raw_name,
      clean_name = excluded.clean_name,
      normalized_key = excluded.normalized_key,
      extracted_address = COALESCE(NULLIF(colleges.extracted_address, ''), excluded.extracted_address),
      pincode = COALESCE(colleges.pincode, excluded.pincode),
      state = excluded.state,
      district = excluded.district,
      website = excluded.website,
      year_of_establishment = excluded.year_of_establishment,
      location_type = excluded.location_type,
      college_type = excluded.college_type,
      management = excluded.management,
      university_aishe_code = excluded.university_aishe_code,
      university_name = excluded.university_name,
      university_type = excluded.university_type,
      updated_at = datetime('now')
  `);

  let inserted = 0;
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      const aishe = String(r['Aishe Code'] || '').trim();
      const rawName = String(r['Name'] || '').trim();
      const state = String(r['State'] || '').trim();
      const district = String(r['District'] || '').trim();
      if (!aishe || !rawName) continue;
      if (stateFilter && state.toLowerCase() !== stateFilter.toLowerCase()) continue;

      const parsed = parseCollegeName(rawName, district, state);
      upsert.run({
        aishe_code: aishe,
        raw_name: rawName,
        clean_name: parsed.cleanName,
        normalized_key: parsed.normalizedKey,
        extracted_address: parsed.extractedAddress,
        pincode: parsed.pincode,
        state,
        district,
        website: String(r['Website'] || '').trim(),
        year_of_establishment: String(r['Year Of Establishment'] || '').trim(),
        location_type: String(r['Location'] || '').trim(),
        college_type: String(r['College Type'] || '').trim(),
        management: String(r['Manegement'] || r['Management'] || '').trim(),
        university_aishe_code: String(r['University Aishe Code'] || '').trim(),
        university_name: String(r['University Name'] || '').trim(),
        university_type: String(r['University Type'] || '').trim(),
      });
      inserted++;
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  console.log(`Upserted ${inserted} colleges into SQLite.`);
  const dupCount = detectDuplicates(db, stateFilter);
  console.log(`Flagged ${dupCount} potential duplicate rows for HIL review.`);
  return { inserted, dupCount };
}

/**
 * Flags duplicates by (state, district, normalized_key) while keeping the earliest/most complete record as canonical.
 */
function detectDuplicates(db, stateFilter = null) {
  const where = stateFilter ? `WHERE LOWER(state) = LOWER(?)` : '';
  const params = stateFilter ? [stateFilter] : [];

  // Reset auto-detected duplicates first (preserve manually reviewed/approved ones if needed)
  db.prepare(`UPDATE colleges SET is_duplicate = 0, duplicate_of = NULL, duplicate_reason = NULL ${where}`).run(...params);

  const dupGroups = db.prepare(`
    SELECT state, district, normalized_key, COUNT(*) as cnt
    FROM colleges
    ${where}
    GROUP BY state, district, normalized_key
    HAVING cnt > 1 AND normalized_key != ''
  `).all(...params);

  const selectGroup = db.prepare(`
    SELECT aishe_code, extracted_address, website, year_of_establishment
    FROM colleges
    WHERE state = ? AND district = ? AND normalized_key = ?
    ORDER BY (CASE WHEN website != '' THEN 0 ELSE 1 END), aishe_code ASC
  `);

  const markDup = db.prepare(`
    UPDATE colleges
    SET is_duplicate = 1, duplicate_of = ?, duplicate_reason = ?
    WHERE aishe_code = ?
  `);

  let flagged = 0;
  db.exec('BEGIN');
  try {
    for (const g of dupGroups) {
      const members = selectGroup.all(g.state, g.district, g.normalized_key);
      const canonicals = [];
      for (const m of members) {
        const addrA = (m.extracted_address || '').toLowerCase().trim();
        const siteA = (m.website || '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/.*$/, '').trim();
        const match = canonicals.find((c) => {
          if (addrA && c.addr && addrA !== c.addr && !addrA.includes(c.addr) && !c.addr.includes(addrA)) return false;
          if (siteA && c.site && siteA !== '-' && c.site !== '-' && siteA !== c.site) return false;
          return true;
        });
        if (match) {
          markDup.run(
            match.aishe_code,
            `Same normalized name in ${g.district}, ${g.state} (double-confirmed)`,
            m.aishe_code
          );
          flagged++;
        } else {
          canonicals.push({ aishe_code: m.aishe_code, addr: addrA, site: siteA });
        }
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return flagged;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const stateIdx = args.indexOf('--state');
  const stateFilter = stateIdx !== -1 ? args[stateIdx + 1] : null;
  ingestExcel(DEFAULT_XLSX, { stateFilter });
}

module.exports = { ingestExcel, detectDuplicates };
