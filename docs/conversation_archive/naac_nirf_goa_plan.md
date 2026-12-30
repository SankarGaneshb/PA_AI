# NAAC & NIRF Integration Plan (Goa Pilot → All India)

## Goal Description
Add **NIRF Ranking** and **NAAC Accreditation** data into `india-college-atlas` so users can see accreditation grades (`A++`, `A+`, `A`, `B++`, etc.) and NIRF ranks/categories directly on the interactive map, in the HIL Review Queue, and in Google My Maps CSV/KML exports—starting with **Goa** (`68` colleges).

---

## Proposed Changes

### 1. Database Schema (`nirf_rankings` & `naac_accreditations`)
#### [MODIFY] [db.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/src/db.js)
- Add `nirf_rankings` table:
  - `nirf_id TEXT`, `year INTEGER`, `category TEXT`, `rank INTEGER`, `score REAL`, `name TEXT`, `city TEXT`, `state TEXT`, `matched_aishe_code TEXT`, `match_confidence REAL`, `PRIMARY KEY (nirf_id, year, category)`
- Add `naac_accreditations` table:
  - `id INTEGER PRIMARY KEY AUTOINCREMENT`, `aishe_code TEXT`, `institution_name TEXT`, `state TEXT`, `district TEXT`, `grade TEXT`, `cgpa REAL`, `cycle TEXT`, `valid_upto TEXT`, `matched_aishe_code TEXT`, `match_confidence REAL`

---

### 2. Automated NIRF Sync (`src/sync_nirf.js`)
#### [NEW] [sync_nirf.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/src/sync_nirf.js)
- Sequentially fetches `https://www.nirfindia.org/Rankings/2025/*.html` (`CollegeRanking.html`, `EngineeringRanking.html`, `ManagementRanking.html`, `PharmacyRanking.html`, `LawRanking.html`, `MedicalRanking.html`, `OverallRanking.html`) with a full browser `User-Agent` and 1s pacing (avoiding WAF 403s).
- Parses the HTML ranking tables (`Institute ID`, `Name`, `City`, `State`, `Score`, `Rank`), stores rows in `nirf_rankings`, and matches them against `colleges` (filtered by `--state "Goa"` or all states) using `extractTrustPrefix()` + `tokenSimilarity >= 0.70` + `matchesDistrictOrCity()`.

---

### 3. NAAC Importer (`src/import_naac.js`)
#### [NEW] [import_naac.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/src/import_naac.js)
- Reads any NAAC `.xlsx` or `.csv` export (e.g. `node src/import_naac.js --file data/naac.xlsx --state "Goa"`), normalizes column names (`AISHE Code`, `Institution Name`, `State`, `Grade`, `CGPA`, `Cycle`, `Valid Up To`), and links to `colleges` by `aishe_code` (exact) or `(state, campusName)` (`tokenSimilarity >= 0.70`).
- Also supports a `--seed-goa-sample` or CSV template for quick Goa testing if no NAAC Excel file is staged yet.

---

### 4. API, Interactive Map UI & My Maps Export
#### [MODIFY] [server.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/src/server.js)
- Left-join `nirf_rankings` (best rank) and `naac_accreditations` (latest grade/CGPA) in `GET /api/colleges` and `GET /api/review-queue`.
- Add `GET /api/stats/accreditation` for summary counts.

#### [MODIFY] [index.html](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/public/index.html)
- Add **Color by: NAAC Grade** and **Color by: NIRF Ranked** to the map controls and **Legend** (`A++`, `A+`, `A`, `B++`, `B+`, `B`, `Not Listed`).
- Show **NIRF Rank / Category / Score** and **NAAC Grade / CGPA** in map popups, plus 1-click **NIRF / NAAC** lookup links.

#### [MODIFY] [export_mymaps.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/src/export_mymaps.js)
- Include `NIRF Rank`, `NIRF Category`, `NAAC Grade`, and `NAAC CGPA` columns in exported My Maps CSVs and KML descriptions.

---

## Verification Plan

### Automated Tests
1. Run `node src/sync_nirf.js --state "Goa"` and verify fetched row counts and Goa matches in `nirf_rankings`.
2. Run `node -c` syntax checks on all modified/new JS files and UI `<script>`.
3. Re-run `node src/export_mymaps.js --state "Goa"` and verify the new NIRF/NAAC columns in `exports/goa/*.csv`.

### Manual Verification
1. Refresh **http://127.0.0.1:3456**, select **Goa**, and switch **Color by** to **NAAC Grade** and **NIRF Ranked** to verify pins, popups, and Legend.
