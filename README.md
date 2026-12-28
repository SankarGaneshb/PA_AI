# Pragya Amudham AI (PA AI) — Higher Education Atlas

Resumable geocoding, duplicate audit, Human-in-the-Loop (HIL) review, NIRF 2025 & NAAC integration, interactive map UI, and Google My Maps CSV/KML exporter for all **49,230** affiliated colleges in India.

## Folder Structure

```text
PA_AI/
├── .gitignore                 # Excludes node_modules, SQLite DBs, .env
├── package.json               # npm scripts & dependencies (xlsx + built-in node:sqlite)
├── README.md                  # Project documentation
├── data/
│   ├── College-Affiliated College.xlsx
│   └── colleges.db            # SQLite DB (colleges, geocode_cache, quota_guard, duplicate_audit, nirf_rankings, naac_accreditations)
├── exports/                   # Google My Maps CSV layers (<=10 layers, <=2000 rows) & KMLs per state
├── public/
│   └── index.html             # Interactive Leaflet Map, HIL Review Queue & Duplicate Audit UI
├── src/
│   ├── core/
│   │   ├── db.js              # SQLite schema, migrations & connection helper
│   │   └── parser.js          # Name/address parser, trust prefix extractor, tokenSimilarity, district/city matcher
│   ├── pipeline/
│   │   ├── ingest.js          # Excel -> SQLite + duplicate detection
│   │   ├── geocode.js         # Resumable geocoder (optional Google free tier, --rescore-existing)
│   │   ├── recheck_review.js  # Batch re-checker for needs_review (Google, Mappls)
│   │   ├── sync_nirf.js       # Official nirfindia.org 2025 scraper, PDF URL extractor & matcher
│   │   ├── import_naac.js     # NAAC .xlsx/.csv importer & matcher
│   │   └── export_mymaps.js   # Google My Maps CSV & KML exporter (includes NIRF/NAAC columns)
│   └── server/
│       └── server.js          # HTTP API + static UI server (port 3456)
└── tests/
    └── parser.test.js         # Automated unit tests for parser, trust extraction & district validation
```

## Commands
```powershell
# Run unit tests
npm test

# Ingest Excel dataset
npm run ingest

# Geocode a state (optional free-tier Google / Mappls)
node src/pipeline/geocode.js --state "Goa" --limit 100

# Sync NIRF 2025 rankings & PDFs
npm run sync-nirf

# Import NAAC accreditation spreadsheet
node src/pipeline/import_naac.js --file data/naac.xlsx --state "Goa"

# Export Google My Maps CSV/KML layers
node src/pipeline/export_mymaps.js --state "Goa"

# Launch Interactive Map + HIL Review UI (http://127.0.0.1:3456)
npm run serve
```
