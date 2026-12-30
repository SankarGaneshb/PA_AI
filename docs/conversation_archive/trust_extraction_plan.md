# Trust / Society Prefix Extraction Plan

## Goal Description
Many Indian AISHE college names begin with a parent **Trust, Society, Mandal, Sanstha, Samiti, Association, Foundation, or Sanchalit** prefix before the actual campus name (for example, `Dempo Charities Trust Dhempe College of Arts & Science Miramar` or `Devi Sharvani Education Societys V.M. Salgaocar College of Law Miramar Panaji`).

Google Maps and OpenStreetMap usually index only the **campus name** (`Dhempe College of Arts & Science`, `V.M. Salgaocar College of Law`), causing full-string geocoding queries to miss or score low confidence. Extracting the trust prefix into a separate `trust_name` field while keeping a safe `campus_name` for geocoding and scoring will substantially improve match rates and confidence without losing provenance.

---

## Proposed Changes

### 1. Trust / Society Prefix Extractor
#### [MODIFY] [parser.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/src/parser.js)
- Add `extractTrustPrefix(cleanName)`:
  - Matches a leading prefix ending with (including optional `'s` / `’s` / `s` / `ss` suffixes):
    `Trust`, `Charities`, `Education Societ(y|ies)`, `Salesian Societ(y|ies)`, `Societ(y|ies)`, `Shikshan(a)? Mandal(i|s|ss)?`, `Mandal(i|s|ss)?`, `Sansth(a|e|an)`, `Samsth(a|e)`, `Samit(i|hi)`, `Sangh(a)?`, `Pratishthan(a)?`, `Prabodhini`, `Parishad`, `Association(s)?`, `Foundation(s)?`, or `Sanchalit`.
  - **Safety guard**: Only promotes the remainder to `campusName` if the remainder contains **at least 1 distinctive (non-generic) token** (so `C L E SOCIETYS COLLEGE OF EDUCATION` is *not* reduced to just `COLLEGE OF EDUCATION`, whereas `Dempo Charities Trust Dhempe College of Arts & Science Miramar` safely extracts `trustName = "Dempo Charities Trust"` and `campusName = "Dhempe College of Arts & Science Miramar"`).
  - Export `extractTrustPrefix`.

---

### 2. Dual-Query Geocoding & Scoring
#### [MODIFY] [geocode.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/src/geocode.js)
#### [MODIFY] [recheck_review.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/src/recheck_review.js)
- When `extractTrustPrefix(clean_name)` yields a distinct `campusName`:
  - Add `campusName + district + state + India` as a priority query alongside the full name.
  - Score `tokenSimilarity` using `Math.max(tokenSimilarity(cleanExpanded, match), tokenSimilarity(campusExpanded, match))` so matches on the campus name aren't penalized for omitting the parent trust name.
- Update `--rescore-existing` in `geocode.js` to also use `campusName` when re-scoring existing matches.

---

### 3. HIL Provenance Display
#### [MODIFY] [index.html](file:///C:/Users/bsank/.gemini/antigravity/scratch/india-college-atlas/public/index.html)
- In the **HIL Review Queue**, if a Trust/Society prefix is detected, display it clearly as `Trust/Society: ...` and use the stripped `Campus Name` for the **Google Maps ↗** lookup link so manual verification is one click.

---

## Verification Plan

### Automated Tests
1. Unit-test `extractTrustPrefix()` on real rows from `colleges.db`:
   - `C-30842`: `Dempo Charities Trust Dhempe College of Arts & Science Miramar` → `trustName = "Dempo Charities Trust"`, `campusName = "Dhempe College of Arts & Science Miramar"`
   - `C-30825`: `Devi Sharvani Education Societys V.M. Salgaocar College of Law Miramar Panaji` → `trustName = "Devi Sharvani Education Societys"`, `campusName = "V.M. Salgaocar College of Law Miramar Panaji"`
   - `C-30865`: `Dnyan Prabodhini Mandal’s SHREE MALLIKARJUN & Shri. Chetan Manju Desai College` → `trustName = "Dnyan Prabodhini Mandal’s"`, `campusName = "SHREE MALLIKARJUN & Shri. Chetan Manju Desai College"`
   - `C-10052`: `C L E SOCIETYS COLLEGE OF EDUCATION` → keeps full name as `campusName` (safety guard)
2. Re-run `node src/geocode.js --state "Goa" --retry-centroids --limit 40` and `node src/geocode.js --state "Goa" --rescore-existing` to verify Goa `needs_review` improvement.

### Manual Verification
1. Refresh **http://127.0.0.1:3456** → **HIL Review Queue** (Goa / Karnataka) and confirm `Trust/Society` provenance and cleaner **Google Maps ↗** links.
