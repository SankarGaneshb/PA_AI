# Geocoding Accuracy & HIL Provenance Plan

## Goal Description
Improve geocoding match rates and confidence scores on Indian AISHE college names while making the **Human-in-the-Loop (HIL) Review Queue** completely transparent about where each college name, address, and coordinate originated.

From inspecting `needs_review` rows in `data/colleges.db`, four specific patterns are lowering confidence or causing false matches:
1. **Unexpanded abbreviations & spaced initials**: `Mgmt.` → `Management`, `Inst.` → `Institute`, `Engg.` → `Engineering`, `Tech.` → `Technology`, `Edn.`/`Edu.` → `Education`, `A M C` → `AMC`, `S.J.M.` → `SJM`.
2. **Generic-word inflation in `tokenSimilarity`**: Shared generic words (`College`, `Institute`, `Arts`, `Science`, `Commerce`, `Education`, `Technology`) currently allow wrong-college matches like `ANGADI COLLEGE OF COMMERCE` → `Gogte College of Commerce` (`0.625`) even when the distinctive proper noun (`ANGADI`) is missing.
3. **City/District aliases**: `BELGAUM` / `Belagavi`, `BANGALORE` / `Bengaluru`, `BELLARY` / `Ballari`, `MYSORE` / `Mysuru` are treated as mismatches or missed queries.
4. **Missing provenance in HIL UI**: The HIL Review Queue currently shows `clean_name` and `formatted_address`, without showing the original Excel `raw_name`, `extracted_address`, `website`, `university_name`, or `geocode_source` details—making it unclear where the name came from.

---

## Proposed Changes

### 1. Name Normalization & Distinctive-Token Confidence Scoring
#### [MODIFY] [parser.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/src/parser.js)
- Collapse spaced single-letter initials (`A M C` → `AMC`, `S. J. M.` → `SJM`).
- Expand common Indian college abbreviations (`Mgmt.` → `Management`, `Engg.` → `Engineering`, `Inst.` → `Institute`, `Institution` ↔ `Institute`, `Edn.`/`Edu.` → `Education`, `Sci.` → `Science`, `Comm.` → `Commerce`, `Tech.` → `Technology`, `GFGC` → `Government First Grade College`).
- Add city/district alias normalization (`Belgaum` ↔ `Belagavi`, `Bangalore` ↔ `Bengaluru`, `Bellary` ↔ `Ballari`, `Mysore` ↔ `Mysuru`).
- Update `tokenSimilarity(a, b)` to down-weight generic academic words (`college`, `institute`, `institution`, `school`, `academy`, `arts`, `science`, `commerce`, `management`, `engineering`, `technology`, `education`) and require overlap on **distinctive proper nouns** before scoring ≥ 0.65.

---

### 2. Query Enrichment & Confidence Re-Scoring
#### [MODIFY] [geocode.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/src/geocode.js)
#### [MODIFY] [recheck_review.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/src/recheck_review.js)
- Use the new `expandCollegeName()` and `normalizeCityAlias()` helpers when building queries (`Bengaluru` in addition to `Bangalore`, etc.).
- Store `raw_name_match` (already in `geocode_cache`) on the `colleges` table or return it in `/api/review-queue` so the HIL UI can show what the geocoder matched against.
- Add a `--rescore-existing` flag (zero API calls) to re-evaluate existing `photon`/`nominatim` matches using the improved `tokenSimilarity` so false positives like `Gogte College of Commerce` drop cleanly into `needs_review` and genuine matches like `Angadi Institution of Technology And Management` promote to `geocoded`.

---

### 3. Full Provenance in the HIL Review Queue UI
#### [MODIFY] [server.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/src/server.js)
#### [MODIFY] [index.html](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/public/index.html)
- In the **HIL Review Queue** table, display clear provenance for every row:
  - **Excel Source (`raw_name`)**: Original AISHE name verbatim from `College-Affiliated College.xlsx`.
  - **Parsed Name & Address**: `clean_name`, `extracted_address`, `pincode`, `university_name`.
  - **College Website**: Clickable link (when present, excluding `-`) for quick verification.
  - **Geocoder Match**: `formatted_address`, `geocode_source`, and `confidence` badge.
  - **Editable Coordinates + Notes**: `Lat`, `Lng`, optional `Review Notes`, and **Approve** button.

---

## Verification Plan

### Automated Tests
1. Run a unit check on `parser.js` against real `needs_review` cases (`C-1423` Angadi, `C-10109` Angadi vs Gogte, `C-1231` A M C Engineering College) to verify:
   - `C-1423` promotes to `>= 0.75`
   - `C-10109` vs `Gogte College of Commerce` scores `< 0.50` (preventing false positive)
   - `C-1231` normalizes `A M C` → `AMC` and `BANGALORE` → `Bengaluru`
2. Run `node -e` JS syntax check on `public/index.html`.

### Manual Verification
1. Restart `npm run serve` and open **http://127.0.0.1:3456** → **HIL Review Queue**.
2. Confirm each row clearly shows **Excel Raw Name**, **Parsed Name / Address**, **Website**, **University**, and **Geocoder Match**.
