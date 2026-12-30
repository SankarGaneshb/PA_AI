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

    CREATE TABLE IF NOT EXISTS governance_entities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_name TEXT NOT NULL,
      normalized_name TEXT NOT NULL,
      entity_type TEXT DEFAULT 'Other',
      registration_number TEXT,
      registration_date TEXT,
      registration_act TEXT,
      pan TEXT,
      darpan_id TEXT,
      tax_exempt_12a TEXT DEFAULT 'Unknown',
      tax_exempt_10_23c TEXT DEFAULT 'Unknown',
      tax_exempt_80g TEXT DEFAULT 'Unknown',
      tax_verified_source TEXT,
      tax_verified_at TEXT,
      state TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_gov_ent_norm ON governance_entities(normalized_name);
    CREATE INDEX IF NOT EXISTS idx_gov_ent_state ON governance_entities(state);

    CREATE TABLE IF NOT EXISTS institution_governance (
      aishe_code TEXT PRIMARY KEY,
      entity_id INTEGER REFERENCES governance_entities(id),
      source_type TEXT NOT NULL,
      source_url TEXT,
      state_act_name TEXT,
      state_act_year INTEGER,
      trustees_json TEXT,
      governance_summary TEXT,
      extraction_confidence REAL DEFAULT 0,
      verified_status TEXT DEFAULT 'unverified',
      raw_excerpt TEXT,
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_inst_gov_entity ON institution_governance(entity_id);
    CREATE INDEX IF NOT EXISTS idx_inst_gov_status ON institution_governance(verified_status);

    CREATE TABLE IF NOT EXISTS governance_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      aishe_code TEXT NOT NULL,
      doc_type TEXT NOT NULL,
      doc_url TEXT,
      fetch_status TEXT DEFAULT 'discovered',
      http_status INTEGER,
      error_message TEXT,
      fetched_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_gov_docs_aishe ON governance_documents(aishe_code);

    CREATE TABLE IF NOT EXISTS council_approvals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      council_code TEXT NOT NULL,
      institution_name TEXT NOT NULL,
      course_name TEXT,
      academic_year TEXT,
      approval_status TEXT DEFAULT 'Unknown',
      intake INTEGER,
      state TEXT,
      district TEXT,
      matched_aishe_code TEXT,
      match_confidence REAL DEFAULT 0,
      source_url TEXT,
      source_type TEXT DEFAULT 'IMPORT',
      verified_at TEXT DEFAULT (datetime('now')),
      notes TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_council_aishe ON council_approvals(matched_aishe_code);
    CREATE INDEX IF NOT EXISTS idx_council_code_state ON council_approvals(council_code, state);

    CREATE TABLE IF NOT EXISTS ugc_fake_universities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      institution_name TEXT NOT NULL,
      state TEXT,
      address TEXT,
      matched_aishe_code TEXT,
      match_confidence REAL DEFAULT 0,
      source_url TEXT,
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_fake_univ_aishe ON ugc_fake_universities(matched_aishe_code);
    CREATE INDEX IF NOT EXISTS idx_fake_univ_state ON ugc_fake_universities(state);

    CREATE TABLE IF NOT EXISTS portal_sync_log (
      portal_code TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      scope TEXT,
      fetched_count INTEGER DEFAULT 0,
      matched_count INTEGER DEFAULT 0,
      error_message TEXT,
      last_synced_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS community_verifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      aishe_code TEXT NOT NULL,
      source_code TEXT NOT NULL,
      contributor_role TEXT NOT NULL,
      contributor_name TEXT,
      submitted_value TEXT NOT NULL,
      source_url TEXT NOT NULL,
      evidence_filename TEXT,
      evidence_mime TEXT,
      evidence_path TEXT,
      notes TEXT,
      status TEXT DEFAULT 'pending',
      review_notes TEXT,
      submitted_at TEXT DEFAULT (datetime('now')),
      reviewed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_comm_ver_aishe ON community_verifications(aishe_code);
    CREATE INDEX IF NOT EXISTS idx_comm_ver_status ON community_verifications(status);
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
