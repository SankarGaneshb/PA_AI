# Thiruvananthapuram Pilot Plan — Zero-Cost Google Geocoding & Gemini Maps Grounding

## Goal Description
Run a strictly capped, zero-cost pilot on **Thiruvananthapuram (Kerala's capital)** before scaling to the state level.

### Verified Dataset Counts (`colleges.db`)
- **Thiruvananthapuram Colleges**: **`164`**
- **Thiruvananthapuram NIRF/NAAC Colleges**: **`35`**

### Exact Free-Tier Caps for This Pilot (\$0 Out-of-Pocket)
- **Google Geocoding API (`google_places`)**:
  - **Hard Cap**: **`MAX_FREE_GOOGLE_CALLS=170`** (1.7% of Google's **10,000/month** free Geocoding SKU cap).
  - **Target**: `--state "Kerala" --district "Thiruvananthapuram" --limit 164`.
- **Gemini Maps Grounding (`gemini_maps`)**:
  - **Hard Cap**: **`MAX_FREE_GEMINI_MAPS_CALLS=35`** (0.7% of Gemini's **5,000/month** free Maps Grounding allowance).
  - **Target**: Up to **35** NIRF/NAAC colleges in Thiruvananthapuram (or on-demand via popup button).

---

## Proposed Changes

### 1. Database Table for Cached AI Insights
#### [MODIFY] [db.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/PA_AI/src/core/db.js)
- Add `college_insights` table (`aishe_code TEXT PRIMARY KEY`, `summary_text TEXT`, `maps_links_json TEXT`, `model TEXT`, `updated_at TEXT`).

---

### 2. 1-Call-Per-College Google Geocoding Optimization
#### [MODIFY] [geocode.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/PA_AI/src/pipeline/geocode.js)
- When `GOOGLE_MAPS_API_KEY` is used, stop immediately once a valid Google match is returned (and limit fallback queries to at most 1 secondary query if `ZERO_RESULTS`) so total calls stay near `1.0x` (`<= 170` for `164` colleges).

---

### 3. Gemini Maps Grounding Service
#### [NEW] [insights_gemini.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/PA_AI/src/pipeline/insights_gemini.js)
- Checks `college_insights` cache first (zero API calls if already cached).
- Enforces `quota_guard` (`provider = 'gemini_maps'`, `max_calls = MAX_FREE_GEMINI_MAPS_CALLS`, default `35`).
- Calls Gemini REST API (`GEMINI_MODEL`, default `gemini-3-flash-preview` or `gemini-2.5-flash`) with `tools: [{ googleMaps: {} }]` + `latLng` retrieval bias, requesting **Rating + 3 Positives + 2 Improvements**.
- Saves `summary_text` and `groundingChunks` (`maps.uri`, `maps.title`) into `college_insights`.

---

### 4. API & Popup UI
#### [MODIFY] [server.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/PA_AI/src/server/server.js)
- Add `GET /api/quota` (returns current monthly `calls_used / max_calls` for `google_places` and `gemini_maps`).
- Add `POST /api/insights/fetch` (returns cached or live Gemini Maps Grounding summary for `aishe_code`).

#### [MODIFY] [index.html](file:///C:/Users/bsank/.gemini/antigravity/scratch/PA_AI/public/index.html)
- Add a **"✨ AI Review Summary"** button inside each college popup to fetch/display the cached summary + grounded Google Maps links.
- Add a compact **Quota** pill in the header (`Google: X/170 · Gemini: Y/35`).

---

## Verification Plan

### Automated Tests
1. Run `npm test` and `node -c` syntax checks on `db.js`, `geocode.js`, `insights_gemini.js`, `server.js`, and `index.html`.
2. Restart `npm run serve` and probe `GET /api/quota`.

### Manual Verification (Once Keys Are Set)
1. Run Thiruvananthapuram Geocoding pilot:
   ```powershell
   $env:GOOGLE_MAPS_API_KEY="YOUR_MAPS_KEY"
   $env:MAX_FREE_GOOGLE_CALLS="170"
   node src/pipeline/geocode.js --state "Kerala" --district "Thiruvananthapuram" --limit 164
   ```
2. Check `GET /api/quota` for exact `calls_used` before scaling to state level.
3. Click **✨ AI Review Summary** on a Thiruvananthapuram NIRF/NAAC college popup in **http://127.0.0.1:3456**.
