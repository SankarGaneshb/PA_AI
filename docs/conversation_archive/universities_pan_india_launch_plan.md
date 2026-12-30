# Implementation Plan: Universities Ingestion, Pan-India NIRF+NAAC Geocoding, Google Maps JS + Near Me, & GitHub Push

## Goal Description
Complete Pan-India coverage of all **NIRF-ranked** and **NAAC-accredited** higher education institutions (including Universities, IITs, NITs, IIMs, and Standalone Institutions with `U-*`, `I-*`, `S-*` AISHE codes) at **₹0 out-of-pocket**, then upgrade the `PA_AI` UI to **Google Maps JS API** with a **"Near Me" radius filter** for ToS-compliant public/EdTech launch, and push all updates to GitHub.

---

## User Review Required

> [!IMPORTANT]
> **1. Google Maps Geocoding Quota (`2026-12`)**:
> - Currently used: **2,720 / 10,000** free monthly calls (`7,280` remaining).
> - `.env` currently has `MAX_FREE_GOOGLE_CALLS=3500`. We will raise this local guard to **`9500`** (keeping a 500-call safety buffer below Google's 10,000/month free limit).
> - Estimated calls needed: **~4,736** (Rest-of-India NIRF+NAAC colleges) + **~500–600** (unique NIRF/NAAC `U-*/I-*/S-*` universities) ≈ **~5,300 calls** (fits within the `6,780` calls available under `9,500`, still **₹0**).

> [!WARNING]
> **2. Google Maps JS API Key Security (Phase 2)**:
> - Switching the browser map from Leaflet/OSM to **Google Maps JS API** exposes the browser API key in the frontend.
> - Before deploying publicly, restrict `GOOGLE_MAPS_API_KEY` in Google Cloud Console (`pragyaamudhamai`) to **HTTP referrers** (e.g., `http://127.0.0.1:3456/*` and your production domain) and enable **Maps JavaScript API** (10,000 free map loads/month).

---

## Open Questions

1. **AISHE Universities Source**: Do you have (or want to download) the official AISHE `University.xlsx` into `data/`, or should we immediately ingest all `U-*` / `I-*` / `S-*` institutions directly from `nirf_rankings`, `naac_accreditations`, and `colleges.university_aishe_code` (and support `University.xlsx` whenever added)?
2. **Basemap Switch**: Confirm you want to replace the Leaflet/OSM basemap with **Google Maps JS API** (keeping multi-color district borders and clustering) in Phase 2.

---

## Proposed Changes

### Phase 1: Universities Ingestion & Pan-India NIRF+NAAC Geocoding

#### [NEW] [ingest_universities.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/PA_AI/src/pipeline/ingest_universities.js)
- Ingests `U-*`, `I-*`, and `S-*` institutions into `colleges` (keyed by `aishe_code`):
  1. **Official Excel mode** (`--file data/University.xlsx` if present): parses AISHE University Excel headers and upserts all universities.
  2. **Database synthesis mode** (works immediately with existing data): extracts distinct `U-*/I-*/S-*` codes from `nirf_rankings` (`nirf_id` suffix e.g. `IR-E-U-0456` → `U-0456`), `naac_accreditations` (`U-*`, `S-*`), and `colleges.university_aishe_code`, preserving `clean_name`, `state`, `district`/`city`, and `university_type`.
- Re-links `nirf_rankings.matched_aishe_code` and `naac_accreditations.matched_aishe_code` directly by exact `aishe_code` match so IITs, NITs, IIMs, and Central/State/Deemed Universities appear on the map.

#### [MODIFY] [geocode.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/PA_AI/src/pipeline/geocode.js) & [recheck_review.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/PA_AI/src/pipeline/recheck_review.js)
- Add ASCII/UTF-8 query sanitization (`.replace(/[\u2018\u2019\uFFFD\x91\x92]/g, "'").replace(/[^\x20-\x7E]/g, ' ')`) before calling Google Geocoding API so smart-apostrophe AISHE names never trigger `INVALID_REQUEST` (`HTTP 400`).
- Run Google Geocoding (`--provider google`) for:
  1. Newly ingested NIRF+NAAC universities (`U-*`, `I-*`, `S-*`).
  2. Remaining **4,736** Rest-of-India NIRF+NAAC `pending` colleges.

#### [MODIFY] [.env](file:///C:/Users/bsank/.gemini/antigravity/scratch/PA_AI/.env) & [package.json](file:///C:/Users/bsank/.gemini/antigravity/scratch/PA_AI/package.json)
- Raise `MAX_FREE_GOOGLE_CALLS=9500` in `.env` (strictly below Google's 10,000/month free allowance).
- Add `"ingest-universities": "node src/pipeline/ingest_universities.js"` script to `package.json`.

---

### Phase 2: Google Maps JS API, "Near Me" Filter, & GitHub Push

#### [MODIFY] [server.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/PA_AI/src/server/server.js)
- Add `GET /api/config` returning `{ googleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY || '' }` (or fallback indicator if unset).
- Optionally support `lat`, `lng`, `radiusKm` query params on `GET /api/colleges` (or compute Haversine client-side on loaded markers).

#### [MODIFY] [index.html](file:///C:/Users/bsank/.gemini/antigravity/scratch/PA_AI/public/index.html)
- Replace Leaflet map initialization with **Google Maps JavaScript API** (`google.maps.Map` + `@googlemaps/markerclusterer` or custom canvas/SVG markers) when `googleMapsApiKey` is configured, including native Street View Pegman and dark/light map styles.
- Render `/api/boundaries` multi-color district polygons via `map.data.addGeoJson(geo)` and `map.data.setStyle(...)`.
- Add **"📍 Near Me"** button (`navigator.geolocation.getCurrentPosition`) + **Radius** selector (`All Distances`, `10 km`, `25 km`, `50 km`, `100 km`) that draws a radius circle and filters visible campuses by distance.

#### GitHub Sync
- Verify `.gitignore` keeps `.env`, `data/*.db*`, `data/*.xlsx`, and `node_modules/` untracked.
- Commit and push all pipeline, server, and UI updates to `https://github.com/SankarGaneshb/PA_AI`.

---

## Verification Plan

### Automated Tests
```powershell
Set-Location "C:\Users\bsank\.gemini\antigravity\scratch\PA_AI"
npm test
```
- Verify `tests/parser.test.js` (`5/5` passing).
- Verify SQLite counts after Phase 1:
  - `nirf_rankings` matched count increases from `365` (`1871 - 1506`) toward `~1,800+`.
  - `naac_accreditations` matched count increases from `7,622` toward `~8,000+`.
  - Pan-India NIRF+NAAC `pending` drops to `0` while `quota_guard.calls_used <= 9500`.

### Manual Verification
1. Open http://127.0.0.1:3456 and confirm IIT Madras, NIT Trichy, Anna University, IISc Bengaluru, and IIMs appear on the map with NIRF trends and 3D Street View links.
2. In Phase 2, test **State → District** multi-color boundaries on Google Maps JS API, click **📍 Near Me** with `25 km` radius, and confirm nearby campuses + popup details work cleanly.
