const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

// Load .env from project root if present (without overriding existing env vars)
const ENV_PATH = path.join(__dirname, '..', '..', '.env');
if (fs.existsSync(ENV_PATH)) {
  for (const line of fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
}

const DB_PATH = path.join(__dirname, '..', '..', 'data', 'colleges.db');

function getDb() {
  const dbPath = process.env.PA_AI_DB_PATH || DB_PATH;
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS colleges (
      aishe_code TEXT PRIMARY KEY,
      raw_name TEXT NOT NULL,
      clean_name TEXT NOT NULL,
      normalized_key TEXT NOT NULL,
      extracted_address TEXT,
      pincode TEXT,
      state TEXT NOT NULL,
      district TEXT NOT NULL,
      website TEXT,
      year_of_establishment TEXT,
      location_type TEXT,
      college_type TEXT,
      management TEXT,
      university_aishe_code TEXT,
      university_name TEXT,
      university_type TEXT,
      lat REAL,
      lng REAL,
      formatted_address TEXT,
      place_id TEXT,
      geocode_source TEXT,
      confidence REAL DEFAULT 0,
      status TEXT DEFAULT 'pending',
      is_duplicate INTEGER DEFAULT 0,
      duplicate_of TEXT,
      duplicate_reason TEXT,
      review_notes TEXT,
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_colleges_state ON colleges(state);
    CREATE INDEX IF NOT EXISTS idx_colleges_status ON colleges(status);
    CREATE INDEX IF NOT EXISTS idx_colleges_dup ON colleges(is_duplicate);
    CREATE INDEX IF NOT EXISTS idx_colleges_norm ON colleges(state, district, normalized_key);

    CREATE TABLE IF NOT EXISTS geocode_cache (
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

    CREATE TABLE IF NOT EXISTS quota_guard (
      provider TEXT NOT NULL,
      period_key TEXT NOT NULL,
      calls_used INTEGER DEFAULT 0,
      max_calls INTEGER DEFAULT 0,
      PRIMARY KEY (provider, period_key)
    );

    CREATE TABLE IF NOT EXISTS duplicate_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      aishe_code TEXT NOT NULL,
      raw_name TEXT NOT NULL,
      clean_name TEXT,
      state TEXT,
      district TEXT,
      university_name TEXT,
      management TEXT,
      website TEXT,
      duplicate_of TEXT,
      canonical_name TEXT,
      duplicate_reason TEXT,
      removed_action TEXT DEFAULT 'purge',
      raw_json TEXT,
      removed_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_dup_audit_state ON duplicate_audit(state);
    CREATE INDEX IF NOT EXISTS idx_dup_audit_aishe ON duplicate_audit(aishe_code);

    CREATE TABLE IF NOT EXISTS nirf_rankings (
      nirf_id TEXT NOT NULL,
      year INTEGER NOT NULL,
      category TEXT NOT NULL,
      rank INTEGER,
      rank_band TEXT,
      score REAL,
      name TEXT NOT NULL,
      city TEXT,
      state TEXT,
      matched_aishe_code TEXT,
      match_confidence REAL DEFAULT 0,
      pdf_url TEXT,
      updated_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (nirf_id, year, category)
    );
    CREATE INDEX IF NOT EXISTS idx_nirf_aishe ON nirf_rankings(matched_aishe_code);
    CREATE INDEX IF NOT EXISTS idx_nirf_state ON nirf_rankings(state);

    CREATE TABLE IF NOT EXISTS naac_accreditations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      aishe_code TEXT,
      institution_name TEXT NOT NULL,
      state TEXT,
      district TEXT,
      grade TEXT,
      cgpa REAL,
      cycle TEXT,
      valid_upto TEXT,
      matched_aishe_code TEXT,
      match_confidence REAL DEFAULT 0,
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_naac_aishe ON naac_accreditations(matched_aishe_code);
    CREATE INDEX IF NOT EXISTS idx_naac_state ON naac_accreditations(state);
  `);

  // Safe migration for existing nirf_rankings tables without pdf_url / rank_band
  const nirfCols = db.prepare(`PRAGMA table_info(nirf_rankings)`).all().map((c) => c.name);
  if (!nirfCols.includes('pdf_url')) {
    db.exec(`ALTER TABLE nirf_rankings ADD COLUMN pdf_url TEXT;`);
  }
  if (!nirfCols.includes('rank_band')) {
    db.exec(`ALTER TABLE nirf_rankings ADD COLUMN rank_band TEXT;`);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS district_centroids (
      state TEXT NOT NULL,
      district TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      PRIMARY KEY (state, district)
    );

    CREATE TABLE IF NOT EXISTS college_insights (
      aishe_code TEXT PRIMARY KEY,
      summary_text TEXT,
      maps_links_json TEXT,
      model TEXT,
      updated_at TEXT DEFAULT (datetime('now'))
    );
  `);

  // Seed district_centroids from any cached district:* rows in geocode_cache
  const cachedDists = db.prepare(`SELECT query_key, lat, lng FROM geocode_cache WHERE query_key LIKE 'district:%' AND lat IS NOT NULL AND lng IS NOT NULL`).all();
  if (cachedDists.length > 0) {
    const insDist = db.prepare(`INSERT OR IGNORE INTO district_centroids (state, district, lat, lng) VALUES (?, ?, ?, ?)`);
    for (const d of cachedDists) {
      const parts = d.query_key.replace(/^district:/, '').split(',');
      if (parts.length >= 2) {
        const dist = parts[0].trim();
        const st = parts[1].trim();
        if (dist && st) insDist.run(st, dist, d.lat, d.lng);
      }
    }
  }

  return db;
}

module.exports = { getDb, DB_PATH };
