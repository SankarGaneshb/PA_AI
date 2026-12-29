# Pragya Amudham AI (PA AI) — Higher Education Atlas

Resumable geocoding, duplicate audit, triage & Human-in-the-Loop (HIL) review, NIRF rankings (ranks, rank-bands & PDFs), NAAC accreditation, Gemini Maps AI review summaries, interactive Google Maps JS / Leaflet Atlas (with "Near Me" radius & district borders), and Google My Maps CSV/KML exporter for Pan-India higher education institutions (**49,230+** affiliated colleges plus **Universities, INIs & Standalone Institutions**).

## Setup

1. Install dependencies:
   ```powershell
   npm install
   ```
2. Copy `.env.example` to `.env` (already gitignored) and configure optional API keys and free-tier caps:
   ```dotenv
   GOOGLE_MAPS_API_KEY=
   MAX_FREE_GOOGLE_CALLS=170
   GEMINI_API_KEY=
   MAX_FREE_GEMINI_MAPS_CALLS=35
   GEMINI_MODEL=gemini-2.5-flash
   ```

## Folder Structure

```text
PA_AI/
├── .env.example               # Template for Google Maps & Gemini API keys / quota caps
├── .gitignore                 # Excludes node_modules, SQLite DBs, .env
├── package.json               # npm scripts & dependencies (xlsx + built-in node:sqlite)
├── README.md                  # Project documentation
├── data/
│   ├── College-Affiliated College.xlsx
│   ├── NAAC_14082025.xlsx     # NAAC accreditation spreadsheet
│   ├── india_states.geojson   # State & district boundary polygons for map overlay
│   └── colleges.db            # SQLite DB (colleges, geocode_cache, quota_guard, duplicate_audit, nirf_rankings, naac_accreditations, district_centroids, college_insights)
├── docs/
│   └── conversation_archive/  # Archived implementation plans & walkthroughs
├── exports/                   # Google My Maps CSV layers (<=10 layers, <=2000 rows) & KMLs per state + triage CSVs
├── public/
│   └── index.html             # Interactive Google Maps JS / Leaflet Atlas, Near Me, HIL Review & AI Summaries UI
├── src/
│   ├── core/
│   │   ├── db.js              # SQLite schema, migrations & connection helper
│   │   └── parser.js          # Name/address parser, trust prefix extractor, tokenSimilarity, district/city matcher
│   ├── pipeline/
│   │   ├── ingest.js          # Affiliated colleges Excel -> SQLite + duplicate detection
│   │   ├── ingest_universities.js # Pan-India Universities (U-*), INIs (I-*) & Standalones (S-*) ingestion
│   │   ├── geocode.js         # Resumable geocoder (Google/Nominatim/district centroids, --rescore-existing)
│   │   ├── recheck_review.js  # Batch re-checker for needs_review (Google, Mappls)
│   │   ├── triage.js          # Confidence/centroid triage & CSV queue exporter (exports/triage/)
│   │   ├── sync_nirf.js       # Official nirfindia.org scraper (ranks, rank-bands, PDFs) & matcher
│   │   ├── import_naac.js     # NAAC .xlsx/.csv importer & matcher
│   │   ├── insights_gemini.js # Gemini Maps Grounding AI review summary service (cached & quota-guarded)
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

# Ingest affiliated colleges Excel dataset
npm run ingest

# Ingest Universities / INIs / Standalone Institutions
npm run ingest-universities

# Geocode a state (optional free-tier Google / Mappls)
npm run geocode -- --state "Goa" --limit 100

# Batch re-check needs_review records
npm run recheck -- --state "Goa"

# Run triage & export review queues
npm run triage

# Sync NIRF rankings, rank-bands & PDFs
npm run sync-nirf

# Import NAAC accreditation spreadsheet
npm run import-naac -- --file data/NAAC_14082025.xlsx

# Export Google My Maps CSV/KML layers
npm run export -- --state "Goa"

# Launch Interactive Map, HIL Review & AI Insights UI (http://127.0.0.1:3456)
npm run serve
```
