# Walkthrough — Thiruvananthapuram Pilot & Free-Tier Quota Guard (`PA_AI`)

## Changes Made
1. **Cached AI Insights Table** ([db.js](file:///c:/Users/bsank/PA_AI/src/core/db.js)):
   - Added `college_insights` (`aishe_code`, `summary_text`, `maps_links_json`, `model`, `updated_at`) so AI review summaries are fetched at most once per college.
2. **1-Call-Per-College Geocode Cap** ([geocode.js](file:///c:/Users/bsank/PA_AI/src/pipeline/geocode.js)):
   - Limited geocoding queries to at most 1 primary + 1 fallback query per college so API usage stays near `1.0x`.
3. **Gemini Maps Grounding Service** ([insights_gemini.js](file:///c:/Users/bsank/PA_AI/src/pipeline/insights_gemini.js)):
   - Uses `GEMINI_MODEL` (default `gemini-2.5-flash`) with `tools: [{ googleMaps: {} }]` and `latLng` bias, capped by `MAX_FREE_GEMINI_MAPS_CALLS` (default `35` for the pilot).
4. **Quota API & Popup UI** ([server.js](file:///c:/Users/bsank/PA_AI/src/server/server.js), [index.html](file:///c:/Users/bsank/PA_AI/public/index.html)):
   - Added `GET /api/quota` and `POST /api/insights/fetch`.
   - Added a **Free Quota** pill in the header and **✨ AI Review Summary** button inside every college popup.

## Verification & Results
- **`npm test`**: **5/5 passed** (`tests/parser.test.js`).
- **Syntax Checks**: `db.js`, `geocode.js`, `insights_gemini.js`, `server.js`, and UI `<script>` all passed.
- **Server & `/api/quota`**: Live at `http://127.0.0.1:3456`.


---

## Pan-India Universities, NIRF+NAAC Geocoding & Launch Polish (`2026-12-29`)

### Changes Made
1. **Universities / INIs / Standalone Ingestion** ([ingest_universities.js](file:///c:/Users/bsank/PA_AI/src/pipeline/ingest_universities.js), [sync_nirf.js](file:///c:/Users/bsank/PA_AI/src/pipeline/sync_nirf.js)):
   - Upserted **866** `U-*`, `I-*`, and `S-*` institutions into `colleges` and expanded NIRF ID matching to `[CUIS]-\d+`.
   - NIRF matches rose from `365` → **1,666 / 1,871**; NAAC matches rose by `+334` → **7,956 / 8,063**.
2. **Geocoder Query Sanitization & State/120 km Validation** ([geocode.js](file:///c:/Users/bsank/PA_AI/src/pipeline/geocode.js), [recheck_review.js](file:///c:/Users/bsank/PA_AI/src/pipeline/recheck_review.js)):
   - Sanitized smart-apostrophe/non-ASCII characters before calling Google Geocoding API and validated `google_places` matches by State + 120 km centroid proximity (`promoted=817` via `--rescore-existing` at 0 API calls).
3. **Google Maps JS API, "Near Me" Radius & Multi-Color District Borders** ([server.js](file:///c:/Users/bsank/PA_AI/src/server/server.js), [index.html](file:///c:/Users/bsank/PA_AI/public/index.html)):
   - Added `/api/config`, `/api/boundaries`, and `lat`/`lng`/`radiusKm` filtering on `/api/colleges`.
   - Switched the UI basemap to **Google Maps JS API** (with Leaflet fallback), added **📍 Near Me** (`10–100 km`), instant dropdown/live search filtering, and 12-color district boundaries.
4. **GitHub Push**:
   - Committed and pushed (`1f50f15` -> `origin/main` at `https://github.com/SankarGaneshb/PA_AI`).

### Validation Results
- **Pan-India NIRF + NAAC**: **7,778 / 7,835** mapped (`99.3%`), `57` `needs_review`, `0` `not_found`, `0` `pending`.
- **Google Geocoding Quota (`2026-12`)**: **8,265 / 9,500** (`1,735` free calls still remaining below Google's `10,000/month` free cap; **₹0**).
- **`npm test`**: **5/5** passed (`tests/parser.test.js`).


---

## NIRF Rank-Band Support & UI Cluster Polish (`2026-12-29`)

### Changes Made
1. **NIRF Rank-Band Schema & Scraper** ([db.js](file:///c:/Users/bsank/PA_AI/src/core/db.js), [sync_nirf.js](file:///c:/Users/bsank/PA_AI/src/pipeline/sync_nirf.js)):
   - Added `rank_band` column and safe migration to `nirf_rankings`.
   - Added `discoverBandLinks` and `parseNirfBandTable` in `sync_nirf.js` to fetch and store NIRF rank-band tables (e.g., `101-150`, `151-200`).
2. **API Ordering & UI Updates** ([server.js](file:///c:/Users/bsank/PA_AI/src/server/server.js), [index.html](file:///c:/Users/bsank/PA_AI/public/index.html)):
   - Ordered `/api/colleges` results by NIRF-ranked first, then NAAC-accredited, then `aishe_code`, and exposed `rank_band` in `nirf_entries`.
   - Updated UI popups/charts to render `rank_band`, added dominant-color cluster markers on Google Maps, and raised the UI query limit to `50000`.
