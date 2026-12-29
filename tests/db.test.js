const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const { getDb } = require('../src/core/db');

function withTempDb(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-ai-db-'));
  const dbPath = path.join(dir, 'test.db');
  const prev = process.env.PA_AI_DB_PATH;
  process.env.PA_AI_DB_PATH = dbPath;
  try {
    return fn(dbPath);
  } finally {
    if (prev === undefined) delete process.env.PA_AI_DB_PATH;
    else process.env.PA_AI_DB_PATH = prev;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

test('getDb creates all expected tables and indexes', () => {
  withTempDb(() => {
    const db = getDb();
    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`)
      .all()
      .map((r) => r.name);

    for (const expected of [
      'colleges',
      'geocode_cache',
      'quota_guard',
      'duplicate_audit',
      'nirf_rankings',
      'naac_accreditations',
      'district_centroids',
      'college_insights',
    ]) {
      assert.ok(tables.includes(expected), `Missing table ${expected}`);
    }
    db.close();
  });
});

test('getDb migrates legacy nirf_rankings and seeds district_centroids from geocode_cache', () => {
  withTempDb((dbPath) => {
    // Create a legacy nirf_rankings without pdf_url/rank_band and a geocode_cache with district:*
    const rawDb = new DatabaseSync(dbPath);
    rawDb.exec(`
      CREATE TABLE nirf_rankings (
        nirf_id TEXT NOT NULL,
        year INTEGER NOT NULL,
        category TEXT NOT NULL,
        rank INTEGER,
        score REAL,
        name TEXT NOT NULL,
        city TEXT,
        state TEXT,
        matched_aishe_code TEXT,
        match_confidence REAL DEFAULT 0,
        updated_at TEXT,
        PRIMARY KEY (nirf_id, year, category)
      );
      CREATE TABLE geocode_cache (
        query_key TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        lat REAL,
        lng REAL,
        formatted_address TEXT,
        place_id TEXT,
        raw_name_match TEXT,
        confidence REAL DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now'))
      );
      INSERT INTO geocode_cache (query_key, source, lat, lng)
      VALUES ('district:North Goa, Goa, India', 'nominatim', 15.54, 73.82);
    `);
    rawDb.close();

    const db = getDb();
    const cols = db.prepare(`PRAGMA table_info(nirf_rankings)`).all().map((c) => c.name);
    assert.ok(cols.includes('pdf_url'));
    assert.ok(cols.includes('rank_band'));

    const centroid = db
      .prepare(`SELECT lat, lng FROM district_centroids WHERE state = 'Goa' AND district = 'North Goa'`)
      .get();
    assert.equal(centroid.lat, 15.54);
    assert.equal(centroid.lng, 73.82);
    db.close();
  });
});
