# Pragya Amudham AI (`PA_AI`) — Project Folder Structure Plan

## Goal Description
Rename the project to **Pragya Amudham AI (PA AI)** in folder `C:\Users\bsank\.gemini\antigravity\scratch\PA_AI` and organize it into a clean, modular folder structure (`src/core/`, `src/pipeline/`, `src/server/`, `tests/`, `public/`, `data/`, `exports/`), add a `.gitignore` and unit test suite (`tests/parser.test.js`), clean up stale partial exports in `exports/karnataka/`, and document every code file in `README.md`.

---

## Proposed Target Structure

```text
PA_AI/
├── .gitignore                 # [NEW] Ignore node_modules, data/*.db*, .env
├── docker-compose.yml         # Local Docker Photon (India OSM index, port 2322)
├── package.json               # name: "pragya-amudham-ai", updated scripts + npm test
├── README.md                  # Full project map & CLI reference for Pragya Amudham AI
├── data/
│   ├── College-Affiliated College.xlsx
│   └── colleges.db            # SQLite DB (colleges, geocode_cache, quota_guard, duplicate_audit, nirf_rankings, naac_accreditations)
├── exports/
│   ├── goa/                   # Clean Goa My Maps CSV layers + goa_mymaps.kml
│   └── karnataka/             # Clean Karnataka My Maps CSV layers + karnataka_mymaps.kml
├── public/
│   └── index.html             # Pragya Amudham AI (PA AI) — Interactive Map, HIL Review & Accreditation UI
├── src/
│   ├── core/
│   │   ├── db.js              # SQLite schema & connection helper
│   │   └── parser.js          # Name/address parser, trust extractor, tokenSimilarity, district/city matcher
│   ├── pipeline/
│   │   ├── ingest.js          # Excel -> SQLite + duplicate detection
│   │   ├── geocode.js         # Resumable geocoder (local/public Photon, Nominatim, Google, --rescore-existing)
│   │   ├── recheck_review.js  # Batch re-checker for needs_review (Photon, Nominatim, Google, Mappls)
│   │   ├── sync_nirf.js       # Official nirfindia.org 2025 scraper & matcher
│   │   ├── import_naac.js     # NAAC .xlsx/.csv importer & matcher
│   │   └── export_mymaps.js   # Google My Maps CSV (<=10 layers, <=2000 rows) & KML exporter
│   └── server/
│       └── server.js          # HTTP API + static UI server (port 3456)
└── tests/
    └── parser.test.js         # [NEW] Automated unit tests for parser, trust extraction & district validation
```

---

## Proposed Changes

### 1. Reorganize `src/` Modules
- Move `db.js` and `parser.js` → `src/core/`
- Move `ingest.js`, `geocode.js`, `recheck_review.js`, `sync_nirf.js`, `import_naac.js`, `export_mymaps.js` → `src/pipeline/`
- Move `server.js` → `src/server/`
- Update relative `require(...)` paths (`../core/db`, `../core/parser`, `../pipeline/export_mymaps`, `../../data/...`, `../../public`, `../../exports`).

---

### 2. Config, Tests & Clean Exports
#### [NEW] [.gitignore](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/.gitignore)
- Exclude `node_modules/`, `data/*.db*`, `.env`.

#### [NEW] [parser.test.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/tests/parser.test.js)
- Consolidate all assertions (`expandCollegeName`, `tokenSimilarity`, `extractTrustPrefix`, `matchesDistrictOrCity`) using `node:test` and `node:assert/strict`.

#### [MODIFY] [package.json](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/package.json) & [README.md](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/README.md)
- Update npm scripts (`ingest`, `geocode`, `recheck`, `sync-nirf`, `import-naac`, `export`, `serve`, `test`).
- Document the complete folder structure and every code file in `README.md`.

---

## Verification Plan

### Automated Tests
1. Run `npm test` (`node --test tests/parser.test.js`).
2. Run `node -c` syntax checks on every `.js` file under `src/`.
3. Run `node src/pipeline/export_mymaps.js --state "Goa"` and `--state "Karnataka"` (after cleaning stale files in `exports/karnataka/`) to verify `../../data` and `../../exports` paths.
4. Restart `npm run serve` and probe `http://127.0.0.1:3456/api/stats` and `http://127.0.0.1:3456/`.
