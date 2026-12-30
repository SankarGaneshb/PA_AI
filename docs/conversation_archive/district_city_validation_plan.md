# District & City/Town Validation Plan

## Verification Findings (Confirmed from `colleges.db`)
1. **Universities vs. College Districts**: State-wide universities (e.g., *Rajiv Gandhi University of Health Sciences*, *VTU*) affiliate colleges across all 31 districts of Karnataka, and the Excel `District` column accurately reflects each college's own district (e.g., `Udupi`, `Mandya`, `Chitradurga`, `Bagalkote`).
2. **Why `503` of `1,626` `geocoded` Karnataka rows were > 75 km from their district**:
   - `geocode.js` currently awards `+0.25` for matching the **State** (`Karnataka`), with **no check on District or City/Town**.
   - As a result, colleges in `Chitradurga` (`C-64500`), `Udupi` (`C-69068`), `Mandya` (`C-40560`), and `Chikkamagaluru` (`C-17809`) matched same-named campuses in **Bengaluru** and were marked `geocoded` even though they are in the wrong district.
3. **Why City/Town + District matching beats a fixed 75 km rule**:
   - Large districts (e.g., Belagavi, Uttara Kannada, Kalaburagi) can span > 75 km from their centroid, while newly split districts (`Bengaluru South` / `Ramanagara`, `Vijayanagara` / `Ballari`) share regional names.
   - Checking **District + City/Town** match directly against the returned address (with regional aliases and a wider `120 km` fallback only when district text is missing) avoids false rejections in large districts while catching wrong-city (Bengaluru) matches.

---

## Proposed Changes

### 1. District & City/Town Matcher
#### [MODIFY] [parser.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/src/parser.js)
- Add `matchesDistrictOrCity(formattedAddress, district, extractedAddress)`:
  - Builds a set of accepted district/city tokens from `district` and `extractedAddress`, including aliases:
    - `Bengaluru Urban` / `Bengaluru Rural` / `Bengaluru South` → `bengaluru`, `bangalore`, `ramanagara`, `chikkaballapura` (where applicable)
    - `Belagavi` ↔ `belgaum`
    - `Ballari` ↔ `bellary`, `vijayanagara` ↔ `hospet` / `hosapete`
    - `Kalaburagi` ↔ `gulbarga`, `Mysuru` ↔ `mysore`, `Mangaluru` ↔ `mangalore`, `Hubballi` ↔ `hubli`, `Shivamogga` ↔ `shimoga`, `Tumakuru` ↔ `tumkur`, `Bagalkote` ↔ `bagalkot`.
  - Returns `true` if `formattedAddress` contains the expected district or extracted city/town token.

---

### 2. Geocoder & Rescore Confidence Adjustment
#### [MODIFY] [geocode.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/src/geocode.js)
- Replace the State-only `+0.25` bonus with:
  - **District / City match**: `+0.25` when `matchesDistrictOrCity()` is `true`
  - **District / City mismatch**: If `formattedAddress` explicitly names a *different* major city/district (e.g., `Bengaluru` when `district` is `Udupi`), cap `confidence` at `0.45` and route to `needs_review` instead of `geocoded`.
- Update `--rescore-existing` to apply this same District/City validation so the `~503` wrong-city Bengaluru matches in Karnataka are cleanly flagged as `needs_review`.

---

### 3. Recheck Validation Update
#### [MODIFY] [recheck_review.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/src/recheck_review.js)
- Require **both**:
  1. `matchesDistrictOrCity(formatted_address, district, extracted_address)` (or within `120 km` of district centroid if address lacks district text), **AND**
  2. `tokenSimilarity >= 0.50` (prevents town-only matches from being auto-approved).

---

## Verification Plan

### Automated Tests
1. Unit-test `matchesDistrictOrCity()` on `C-64500` (`Chitradurga` vs `Bengaluru` → `false`), `C-1423` (`Belagavi` vs `Belagavi` → `true`), `C-10007` (`Bagalkote` vs `Bagalkot` → `true`), and `C-1231` (`Bengaluru Urban` vs `Bangalore` → `true`).
2. Run `node src/geocode.js --state "Karnataka" --rescore-existing` (zero API calls) and verify that wrong-city Bengaluru matches in other districts move to `needs_review`.
3. Run a 20-row `recheck_review.js --state "Karnataka" --limit 20` dry run to confirm town-only matches are rejected and genuine matches pass.
