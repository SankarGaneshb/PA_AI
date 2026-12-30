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
├── .gitignore                 # Excludes node_modules, SQLite DBs, .env, coverage
├── .github/workflows/ci.yml   # CI workflow (tests & coverage gate)
├── codecov.yml                # Codecov configuration
├── package.json               # npm scripts & dependencies (xlsx, pdf-parse + built-in node:sqlite)
├── README.md                  # Project documentation
├── data/
│   ├── College-Affiliated College.xlsx
│   ├── NAAC_14082025.xlsx     # NAAC accreditation spreadsheet
│   ├── india_states.geojson   # State & district boundary polygons for map overlay
│   └── colleges.db            # SQLite DB (colleges, geocode_cache, quota_guard, duplicate_audit, nirf_rankings, naac_accreditations, district_centroids, college_insights, council_approvals, governance_documents, community_verifications)
├── docs/
│   ├── DATA_SOURCES_GUIDE.md  # Guide to the 22 official accreditation, council & governance data sources
│   └── conversation_archive/  # Archived implementation plans & walkthroughs
├── exports/                   # Google My Maps CSV layers (<=10 layers, <=2000 rows) & KMLs per state + triage CSVs
├── public/
│   └── index.html             # Interactive Google Maps JS / Leaflet Atlas, Near Me, HIL Review, Stakeholder Lenses & AI Summaries UI
├── src/
│   ├── core/
│   │   ├── council_verification.js  # Statutory council detection & 5-step parent verification report builder
│   │   ├── db.js                    # SQLite schema, migrations & connection helper
│   │   ├── governance_parser.js     # Mandatory Disclosure, NAAC Section 6 & State Act parser
│   │   ├── parser.js                # Name/address parser, trust prefix extractor, tokenSimilarity, district/city matcher
│   │   └── stakeholder_ecosystem.js # Stakeholder persona definitions & aggregated verification reports
│   ├── pipeline/
│   │   ├── export_mymaps.js         # Google My Maps CSV & KML exporter (includes NIRF/NAAC columns)
│   │   ├── geocode.js               # Resumable geocoder (Google/Nominatim/district centroids, --rescore-existing)
│   │   ├── import_council_approvals.js # Statutory council approvals importer & matcher
│   │   ├── import_naac.js           # NAAC .xlsx/.csv importer & matcher
│   │   ├── ingest.js                # Affiliated colleges Excel -> SQLite + duplicate detection
│   │   ├── ingest_universities.js   # Pan-India Universities (U-*), INIs (I-*) & Standalones (S-*) ingestion
│   │   ├── insights_gemini.js       # Gemini Maps Grounding AI review summary service (cached & quota-guarded)
│   │   ├── portal_sync_utils.js     # Shared helpers for live statutory/governance portal sync scripts
│   │   ├── recheck_review.js        # Batch re-checker for needs_review (Google, Mappls)
│   │   ├── seed_governance.js       # Seeds governance records from Trust/Society prefixes
│   │   ├── sync_aicte_disclosure.js # AICTE Mandatory Disclosure scraper & parser
│   │   ├── sync_all_portals.js      # Orchestrator for all statutory council & UGC portal syncs
│   │   ├── sync_bci.js              # Bar Council of India (BCI) portal sync
│   │   ├── sync_coa.js              # Council of Architecture (COA) portal sync
│   │   ├── sync_dci.js              # Dental Council of India (DCI) portal sync
│   │   ├── sync_icar.js             # ICAR Agricultural Accreditation sync
│   │   ├── sync_inc.js              # Indian Nursing Council (INC) portal sync
│   │   ├── sync_naac_ssr.js         # NAAC Self-Study Report (SSR) governance sync
│   │   ├── sync_ncte.js             # National Council for Teacher Education (NCTE) portal sync
│   │   ├── sync_nirf.js             # Official nirfindia.org scraper (ranks, rank-bands, PDFs) & matcher
│   │   ├── sync_nmc.js              # National Medical Commission (NMC) portal sync
│   │   ├── sync_pci.js              # Pharmacy Council of India (PCI) portal sync
│   │   ├── sync_private_universities.js # State Private Universities Act sync
│   │   ├── sync_ugc_deb.js          # UGC Distance Education Bureau (DEB) sync
│   │   ├── sync_ugc_fake_universities.js # UGC Fake Universities alert list sync
│   │   ├── sync_ugc_general.js      # UGC 2(f)/12(B) colleges sync
│   │   └── triage.js                # Confidence/centroid triage & CSV queue exporter (exports/triage/)
│   └── server/
│       └── server.js                # HTTP API + static UI server (port 3456)
└── tests/
    ├── community_verification.test.js # Community contribution, evidence upload & HIL approval tests
    ├── council_approvals.test.js    # Council approvals ingestion & API tests
    ├── council_verification.test.js # Statutory council detection & 5-step report tests
    ├── db.test.js                   # SQLite schema & migration tests
    ├── governance.test.js           # Governance parser, sync & endpoint tests
    ├── ingest_and_triage.test.js    # Ingestion, duplicate detection, triage & My Maps export tests
    ├── nirf_geocode_insights.test.js # NIRF sync, geocoding, recheck & Gemini insights tests
    ├── parser.test.js               # Parser, trust extraction & district validation tests
    ├── portal_sync.test.js          # Statutory & UGC portal sync connector tests
    ├── server.test.js               # HTTP API server endpoint tests
    └── stakeholder_ecosystem.test.js # Stakeholder personas & ecosystem report tests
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
