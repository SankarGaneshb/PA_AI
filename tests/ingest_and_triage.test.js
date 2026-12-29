const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const XLSX = require('xlsx');

const { getDb } = require('../src/core/db');
const { ingestExcel } = require('../src/pipeline/ingest');
const { ingestUniversities } = require('../src/pipeline/ingest_universities');
const { importNaac, parseNaacWorkbook, ingestNaacRows } = require('../src/pipeline/import_naac');
const { runTriage, haversineKm } = require('../src/pipeline/triage');
const { exportMyMaps } = require('../src/pipeline/export_mymaps');

function setupTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-ai-pipe-'));
  const dbPath = path.join(dir, 'test.db');
  const prev = process.env.PA_AI_DB_PATH;
  process.env.PA_AI_DB_PATH = dbPath;
  return {
    dir,
    dbPath,
    cleanup() {
      if (prev === undefined) delete process.env.PA_AI_DB_PATH;
      else process.env.PA_AI_DB_PATH = prev;
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
      const expDir = path.join(__dirname, '..', 'exports', 'testlandia');
      try { if (fs.existsSync(expDir)) fs.rmSync(expDir, { recursive: true, force: true }); } catch {}
    },
  };
}

function writeCollegesXlsx(filePath, rows) {
  const aoa = [
    ['Title'],
    ['Subtitle'],
    ['Aishe Code', 'Name', 'State', 'District', 'Website', 'Year Of Establishment', 'Location', 'College Type', 'Manegement', 'University Aishe Code', 'University Name', 'University Type'],
    ...rows,
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  XLSX.utils.book_append_sheet(wb, ws, 'Colleges');
  XLSX.writeFile(wb, filePath);
}

test('ingestExcel, detectDuplicates, importNaac, ingestUniversities, runTriage, and exportMyMaps end-to-end', () => {
  const env = setupTempEnv();
  try {
    // 1. Ingest affiliated colleges from Excel (including a duplicate and a different-website same-name guard)
    const xlsxPath = path.join(env.dir, 'colleges.xlsx');
    writeCollegesXlsx(xlsxPath, [
      ['C-1001', 'Alpha Engineering College, Panaji', 'Testlandia', 'North District', 'https://alpha.edu.in', '1999', 'Urban', 'Affiliated College', 'Private Unaided', 'U-0001', 'Testlandia University', 'State Public University'],
      ['C-1002', 'Alpha Engineering College, Panaji', 'Testlandia', 'North District', '', '1999', 'Urban', 'Affiliated College', 'Private Unaided', 'U-0001', 'Testlandia University', 'State Public University'],
      ['C-1003', 'Beta Arts & Science College, Mapusa', 'Testlandia', 'North District', 'https://beta.edu.in', '2005', 'Rural', 'Affiliated College', 'Government', 'U-0001', 'Testlandia University', 'State Public University'],
      ['C-1004', 'Gamma Law College, Margao', 'Testlandia', 'South District', 'https://gamma.edu.in', '2010', 'Urban', 'Affiliated College', 'Private Aided', 'U-0002', 'South University', 'Private University'],
      ['C-9999', 'Ignored Other State College', 'OtherState', 'OtherDist', '', '2012', 'Urban', 'Affiliated College', 'Government', '', '', ''],
    ]);

    const ingRes = ingestExcel(xlsxPath, { stateFilter: 'Testlandia' });
    assert.equal(ingRes.inserted, 4);
    assert.equal(ingRes.dupCount, 1);

    const db = getDb();
    const dupRow = db.prepare(`SELECT is_duplicate, duplicate_of FROM colleges WHERE aishe_code = 'C-1002'`).get();
    assert.equal(dupRow.is_duplicate, 1);
    assert.equal(dupRow.duplicate_of, 'C-1001');

    // 2. Import NAAC workbook (with XLSTAT_* ignored sheet + Colleges sheet)
    const naacPath = path.join(env.dir, 'naac.xlsx');
    const naacWb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(naacWb, XLSX.utils.json_to_sheet([{ ignore: 1 }]), 'XLSTAT_Meta');
    XLSX.utils.book_append_sheet(
      naacWb,
      XLSX.utils.json_to_sheet([
        { 'Aishe-Id': 'C-1001', 'HEI Name': 'Alpha Engineering College', State: 'Testlandia', District: 'North District', 'Current Grade': 'A+', 'Current CGPA': 3.45, 'Current Cycle Number': '2', 'Valid Up To': '2028-12-31' },
        { 'Aishe-Id': '', 'HEI Name': 'Beta Arts & Science College', Address: 'Mapusa, Testlandia, 403507', 'Current Grade': 'A', 'Current CGPA': 3.1 },
        { 'Aishe-Id': 'U-0001', 'HEI Name': 'Testlandia University', State: 'Testlandia', District: 'North District', 'Current Grade': 'A++', 'Current CGPA': 3.7 },
      ]),
      'Colleges'
    );
    XLSX.writeFile(naacWb, naacPath);

    const naacRes = importNaac(naacPath, { stateFilter: 'Testlandia' });
    assert.equal(naacRes.imported, 3);
    assert.equal(naacRes.matched, 2);

    const parsedNaac = parseNaacWorkbook(naacWb);
    assert.equal(parsedNaac.length, 3);
    const fullNaacRes = ingestNaacRows(db, parsedNaac);
    assert.equal(fullNaacRes.imported, 3);

    // 3. Ingest Universities (synthesizes U-0001, U-0002 from colleges & NAAC + optional University.xlsx)
    const univXlsx = path.join(env.dir, 'univ.xlsx');
    writeCollegesXlsx(univXlsx, [
      ['I-0001', 'National Institute of Testlandia', 'Testlandia', 'North District', 'https://nit.edu.in', '2000', 'Urban', 'INI', 'Government', 'I-0001', 'National Institute of Testlandia', 'INI'],
    ]);
    const univRes = ingestUniversities({ file: univXlsx });
    assert.ok(univRes.upserted >= 3); // I-0001, U-0001, U-0002

    // 4. Seed coordinates/centroids to exercise all triage buckets + exportMyMaps
    db.prepare(`INSERT INTO district_centroids (state, district, lat, lng) VALUES ('Testlandia', 'North District', 15.5, 73.8)`).run();
    db.prepare(`UPDATE colleges SET lat = 15.55, lng = 73.85, geocode_source = 'google', confidence = 0.95, status = 'approved', formatted_address = 'Panaji, Testlandia' WHERE aishe_code = 'C-1001'`).run();
    db.prepare(`UPDATE colleges SET lat = 15.5, lng = 73.8, geocode_source = 'district_centroid', confidence = 0.35, status = 'needs_review' WHERE aishe_code = 'C-1003'`).run();
    db.prepare(`UPDATE colleges SET lat = 15.27, lng = 73.95, geocode_source = 'nominatim', confidence = 0.65, status = 'needs_review', formatted_address = 'Margao, Testlandia' WHERE aishe_code = 'C-1004'`).run();

    const triage = runTriage({ state: 'Testlandia', exportCsv: false });
    assert.ok(triage.total >= 5);
    assert.equal(triage.counts.DUPLICATE_CANDIDATE, 1);
    assert.equal(triage.counts.VERIFIED, 1);
    assert.equal(triage.counts.DISTRICT_CENTROID_RETRY, 1);
    assert.equal(triage.counts.LOW_CONFIDENCE_MEDIUM, 1);
    assert.ok(triage.counts.PENDING_GEOCODE >= 1);

    assert.equal(haversineKm(15.5, 73.8, 15.5, 73.8), 0);
    assert.equal(haversineKm(null, 73.8, 15.5, 73.8), null);

    // 5. Export My Maps CSV + KML
    const expRes = exportMyMaps({ state: 'Testlandia', includeNeedsReview: true });
    assert.ok(expRes.files.length >= 2);
    const kmlFile = expRes.files.find((f) => f.endsWith('.kml'));
    assert.ok(kmlFile && fs.existsSync(kmlFile));
    const kmlText = fs.readFileSync(kmlFile, 'utf8');
    assert.ok(kmlText.includes('<Placemark>'));
    assert.ok(kmlText.includes('Alpha Engineering College'));

    const emptyExp = exportMyMaps({ state: 'NoSuchState' });
    assert.deepEqual(emptyExp.files, []);

    db.close();
  } finally {
    env.cleanup();
  }
});
