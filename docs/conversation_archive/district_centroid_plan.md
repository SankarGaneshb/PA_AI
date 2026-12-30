# District Centroid & OSM-Free `lat, lng` Pipeline Plan

## Goal Description
`College-Affiliated College.xlsx` has **no `lat` or `lng` columns**. Previously, `geocode.js` obtained `lat, lng` from OpenStreetMap (Photon / Nominatim) and, when a college wasn't found, queried `"{district}, {state}, India"` once per district and cached that single center coordinate as `district_centroid` in `geocode_cache` (for example, `district:north goa,goa,india` → `15.6038925, 73.9967006`).

Now that OSM and Docker are excluded, this plan replaces all OSM/Photon/Nominatim dependencies with:
1. A **local offline District Centroid table** in SQLite (seeded from `geocode_cache` + a static India districts/PIN JSON), and
2. **Google Geocoding API** / **Mappls OAuth2** (free tiers, strictly capped by `quota_guard`) + **HIL manual approval** for exact campus coordinates.

---

## Proposed Changes

### 1. Local Offline District Centroids (`src/core/db.js` & `data/india_districts.json`)
#### [MODIFY] [db.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/PA_AI/src/core/db.js)
- Add `district_centroids (state TEXT, district TEXT, lat REAL, lng REAL, PRIMARY KEY (state, district))` and seed it from any existing `district:*` rows already in `geocode_cache`.

---

### 2. Remove OSM/Photon/Nominatim from Geocoding Pipeline
#### [MODIFY] [geocode.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/PA_AI/src/pipeline/geocode.js)
- Remove `queryPhoton`, `queryNominatim`, and `PHOTON_URL` / `SKIP_PUBLIC_NOMINATIM`.
- Lookup order for each `pending` college:
  1. `geocode_cache` (reuses previously cached exact coordinates).
  2. **Google Geocoding API** (if `GOOGLE_MAPS_API_KEY` + `MAX_FREE_GOOGLE_CALLS > 0` are set, guarded by `quota_guard`).
  3. **Mappls OAuth2** (if `MAPPLS_CLIENT_ID` + `MAPPLS_CLIENT_SECRET` + `MAX_FREE_MAPPLS_CALLS > 0` are set, guarded by `quota_guard`).
  4. **Local `district_centroids` fallback** (offline, $0, routes to `needs_review` with `confidence = 0.35`).

#### [MODIFY] [recheck_review.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/PA_AI/src/pipeline/recheck_review.js)
- Remove `geocodePhoton` and `geocodeNominatim`; keep `--provider google` and `--provider mappls` (plus `district_centroids` fallback for distance sanity checks).

---

## Verification Plan

### Automated Tests
1. Run `npm test` (`tests/parser.test.js`).
2. Run `node -c src/core/db.js`, `node -c src/pipeline/geocode.js`, `node -c src/pipeline/recheck_review.js`.
3. Verify `district_centroids` table is populated from existing `geocode_cache` entries (`SELECT COUNT(*) FROM district_centroids`).
