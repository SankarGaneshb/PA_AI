# Multi-Category NIRF Ranking Representation Plan

## Goal Description
Unlike NAAC (which assigns a single institutional Grade + CGPA), **NIRF** ranks institutions across **8 separate categories** (`Colleges`, `Engineering`, `Management`, `Pharmacy`, `Medical`, `Law`, `Architecture`, `Overall`). Many institutions hold multiple ranks simultaneously (for example, `C-1263`: *Engineering #17, Overall #54*; `C-1331`: *Engineering #75, Architecture #31*).

Currently, `server.js` uses `LIMIT 1`, which hides secondary categories. This plan exposes **all** NIRF categories per college across the API, Map UI, and My Maps exports.

---

## Proposed Changes

### 1. API: Return All NIRF Categories per College
#### [MODIFY] [server.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/PA_AI/src/server/server.js)
- In `GET /api/colleges`, aggregate all matching `nirf_rankings` rows into `nirf_entries` (JSON array of `{ category, rank, score, year, pdf_url }`, ordered by `rank ASC`), while keeping `nirf_rank`, `nirf_category`, `nirf_score`, and `nirf_pdf_url` for the best rank.

---

### 2. Map UI: Category Filter, "Color by: NIRF Category" & Multi-Badge Popups
#### [MODIFY] [index.html](file:///C:/Users/bsank/.gemini/antigravity/scratch/PA_AI/public/index.html)
- Add **`Color by: NIRF Category`** to `#colorBySelect` (with distinct colors for `Engineering`, `Colleges`, `Management`, `Pharmacy`, `Medical`, `Law`, `Architecture`, `Overall`, `Multi-Category (2+)`).
- Add a **`#nirfCategoryFilter`** dropdown (`All NIRF Categories`, `Colleges`, `Engineering`, `Management`, `Pharmacy`, `Medical`, `Law`, `Architecture`, `Overall`) that filters pins and evaluates `NIRF Top 50` / `51–100` for that specific category.
- Render **all** NIRF category badges in map popups, each with its own rank, score, and **`PDF ↗`** link (e.g., `Engineering #17 [PDF ↗] · Overall #54 [PDF ↗]`).

---

### 3. My Maps Exporter
#### [MODIFY] [export_mymaps.js](file:///C:/Users/bsank/.gemini/antigravity/scratch/PA_AI/src/pipeline/export_mymaps.js)
- Add `NIRF All Categories` column (e.g., `Engineering #17 | Overall #54`) to CSV layers and KML `<description>`.

---

## Verification Plan

### Automated Tests
1. Run `node -c src/server/server.js`, `node -c src/pipeline/export_mymaps.js`, and UI `<script>` syntax check.
2. Probe `GET /api/colleges?state=Karnataka` and confirm multi-category colleges (`C-1263`, `C-1331`) return `nirf_entries` with length `>= 2`.

### Manual Verification
1. Refresh **http://127.0.0.1:3456**, select **Karnataka**, and test **Color by: NIRF Category**, **Color by: NIRF Ranked** + **NIRF Category** filter, and click a multi-category college pin to verify all category badges + PDF links render.
