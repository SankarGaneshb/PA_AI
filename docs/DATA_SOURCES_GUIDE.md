# Step-by-Step Guide: All 22 Higher Education Data Sources (Browser-Verified)

This guide is for **all ecosystem stakeholders** (Students, Parents, Teachers, Mentors, Placement Officers, Librarians, Registrar's Office, Controller of Examinations, Admin Staff, HR, Facilities & Facilities Management, ICC, Campus Security, Alumni, Principal, Dean, President, and Trustees).

In the web UI, click **📚 22 Data Sources** in the top bar (or query `GET /api/stakeholders/playbook`). Every URL, menu path, table column, and CAPTCHA/login note below was verified in a live browser.

---

## System Ingestion Coverage Summary (All 22 Sources)

| Status | Count | Sources | Pipeline / Command | What Information It Gathers in SQLite |
| :--- | :---: | :--- | :--- | :--- |
| **Live Web / API Pullers In Place** | **16** | `NMC`, `DCI`*, `PCI`, `COA`, `UGC_DEB`, `UGC_GENERAL`, `INC`, `BCI`, `NCTE`, `ICAR`, `UGC_FAKE`, `NIRF`, `UGC_PRIVATE_UNIV`, `COLLEGE_DISCLOSURE`, `MAPS_GEOCODING`, `GEMINI_AI` | `sync-portals`, `sync-fake-univs`, `sync-nirf`, `sync-private-univs`, `sync-aicte`, `sync-naac-ssr`, `geocode`, `recheck`, `/api/insights/fetch` | Course approvals, intake, academic year, status, withdrawals (`council_approvals`); Fake university flags (`ugc_fake_universities`); NIRF ranks, scores, DCS PDFs (`nirf_rankings`); State Act & UGC status (`institution_governance`); Trust/Society, trustees, disclosure PDFs (`governance_entities`, `governance_documents`); lat/lng, address, confidence (`colleges`); AI review summaries & Maps links (`college_insights`). |
| **Workbook (Excel/CSV) Ingest In Place** | **2** (+12 via `import-councils`) | `AISHE`, `NAAC` *(plus `import-councils` for any of the 12 authorities)* | `ingest`, `ingest-universities`, `import-naac`, `import-councils` | AISHE code, clean name, university, state, district, management, type, est. year, website (`colleges`); NAAC grade, CGPA, cycle, `valid_upto` (`naac_accreditations`); downloaded council Excel/CSV sheets (`council_approvals`). |
| **CAPTCHA / Login / WAF Gated (Manual Only)** | **4** | `AICTE`, `AYUSH` (`NCISM` WAF / `NCH` PDFs), `NGO_DARPAN_TAX`, `NSP_SCHOLARSHIP` | Manual browser check + HIL save (`POST /api/governance/verify`, `POST /api/councils/verify`) | EoA branches/intake (`AICTE`); Annual permission (`AYUSH`); Darpan ID, 12A/80G (`NGO_DARPAN_TAX`); Scholarship onboarding (`NSP_SCHOLARSHIP`). |

*\*Note on `DCI`: `sync_dci.js` exists, but per live browser check `CollegeList.aspx` returns `Error.aspx`; live DCI search runs via `CollegeSearch.aspx` / `PermittedSeats.aspx`.*

---

## Part 1: 12 Course & Regulatory Authorities

1. **UGC & Affiliating Universities (`UGC_GENERAL` — `ugc.gov.in`)** *(No CAPTCHA)*
   - **URLs:** `https://www.ugc.gov.in/colleges` (`2(f)`/`12B`), `https://www.ugc.gov.in/colleges/Autonomous_Colleges`
   - **Fields:** `Sr No`, `Name of the college`, `Affiliated To University`, `College address`, `District`, `State`, `Status`, `Year of Estb.`, `Teaching Upto`, `Govt or Non Govt`, `Aided or Unaided`
   - **Steps:** Open `https://www.ugc.gov.in/` → `HEIs` → `Universities` (to verify the degree-awarding university) and `HEIs` → `Colleges` → `Colleges (12(B)/2(f))` → filter by `Status`, `State`, `District`, or `Affiliated To University`.
2. **AICTE (`AICTE` — `facilities.aicte-india.org`)** *(CAPTCHA / Bot-Check on Search)*
   - **URL:** `https://facilities.aicte-india.org/dashboard/pages/angulardashboard.php#!/approved`
   - **Fields:** `Aicte ID`, `Name`, `Address`, `District`, `Institution Type`, `Women`, `Minority`, `Course Details`, `Faculty Details`
   - **Steps:** Open the Approved Institutes dashboard → click `Search Institutes` → **complete the CAPTCHA/bot-verification challenge manually** to filter and inspect `Course Details` and `Faculty Details`. *(Workbook import: `npm run import-councils`)*
3. **National Medical Commission (`NMC` — `nmc.org.in`)** *(No CAPTCHA)*
   - **URLs:** `https://nmc.org.in/page/information-desk-for-students-to-study-in-india-list-of-college-teaching-mbbs`, `https://nmc.org.in/information-desk-college-and-course-search`
   - **Fields:** `Course Name`, `State`, `Name and Address of Medical College/Medical Institution`, `University Name`, `Management of College`, `Year of Inspection/Inception`, `Annual Intake (Seats)`, `Status of MCI/NMC Recognition`, `Date of LOP`
   - **Steps:** Open `https://nmc.org.in/` → `Information Desk` → `For Students to Study in India` → `List of College Teaching MBBS` (or `PG Courses`) or `College and Course Search` → filter and click `View Results` (`Export to Excel` supported).
4. **National Dental Commission / DCI (`DCI` — `dciindia.gov.in`)** *(No CAPTCHA on College Search)*
   - **URLs:** `https://dciindia.gov.in/` (`College Search`), `https://dciindia.gov.in/PermittedSeats.aspx` *(note: legacy `/CollegeList.aspx?Course=BDS` returns `Error.aspx`)*
   - **Fields:** `College Name`, `State`, `Est.Year`, `Type`, `Permitted Seats for Academic Year` (`Course` / `Speciality` / `Seats`), `Remark`
   - **Steps:** Open `https://dciindia.gov.in/` → `Searching Portal` → `College Search` → choose `Course Type` (`BDS`/`MDS`/`PG-DIP`/`ALL`) and click `Search`, or open `National Dental Commission Statistics` → `Permitted Seats` → `View Details`.
5. **AYUSH — NCISM / NCH (`AYUSH` — `nch.org.in` / `ncismindia.org`)** *(No CAPTCHA on NCH; NCISM returns HTTP 406 WAF to automated clients)*
   - **URL:** `https://nch.org.in/` (`https://nch.org.in/Status`)
   - **Fields:** `College Permission status (AY 2026-27 / 2025-26 / 2024-25)` PDFs, `Status of New HMC` PDF
   - **Steps:** On `https://nch.org.in/`, switch top-right language dropdown to `English` → `Colleges +` → `College Permission status (AY 2026-27)`. For Ayurveda/Unani/Siddha, open `https://ncismindia.org` in a regular browser.
6. **Indian Nursing Council (`INC` — `indiannursingcouncil.org`)** *(No CAPTCHA)*
   - **URL:** `https://online.indiannursingcouncil.org/Reports/YearlyReportByState.aspx`
   - **Fields:** `Institution Name & Address`, `Trust Name`, `District Name`, `Sector`, `Programme`, `Annual Intake`, plus `Withdrawal_List_of_Institution_*.pdf`
   - **Steps:** Open `https://www.indiannursingcouncil.org/` → `List of Nursing Institutions` → `Nursing-institute-for-the-year-2025-26 and 2026-27` → click the Suitable Institutions link (`YearlyReportByState.aspx`) → filter by `Academic Year`, `State Name`, `District Name`, `Sector`, `Programme Name`; also check the Withdrawal List PDF.
7. **Bar Council of India (`BCI` — `barcouncilofindia.org`)** *(No CAPTCHA)*
   - **URL:** `https://www.barcouncilofindia.org/info/recognised-universities-colleges`
   - **Fields:** `State`, `Affiliating University`, `College Name & Place`, `Course Name & strength`, `Approval of affiliation by BCI till`, `Year of Establishment`, `Remarks`
   - **Steps:** Open `https://www.barcouncilofindia.org/home` → `Legal Education` → `Recognised Universities and Colleges` → click `Approved List of CLE's (Law Colleges / Universities)` to open the PDF viewer (`Download`/`Print`).
8. **Pharmacy Council of India (`PCI` — `pci.nic.in` / `pci.gov.in`)** *(No CAPTCHA)*
   - **URLs:** `https://pci.nic.in/approved_degree_institutes_us__12.html`, `/approved_colleges_diplom_us_12.html`, `/ApprovedInstitutionsForConductofPharmD.html`, `/approved_institutes_mpharm.html` *(note: `/approved-degree-institutions-u-s-12/` is 404)*
   - **Fields:** `S.No.`, `PCI Code`, `State`, `Name of the Institution`, `Approval upto academic session`, `Examining Authority`
   - **Steps:** Open `https://pci.nic.in/` → `Approved Colleges` dropdown → select the exact course HTML table (or check `https://pci.gov.in/en/` → `APPROVED COLLEGES`).
9. **Council of Architecture (`COA` — `coa.org.in` / `ecoa.in`)** *(No CAPTCHA)*
   - **URLs:** `https://coa.org.in/education/approved-institutions`, `https://ecoa.in/academic/public/Approved-Institution-UG-2026` *(redirected from `coa.gov.in`)*
   - **Fields:** `Name & Address with Inst. Code`, `Affiliating University`, `Name of the Course`, `Course Commencement Year`, `Current Intake & Approval period`
   - **Steps:** Open `https://coa.org.in/` → `Menu` → `Education` → `Approved Institutions` → select Academic Year (e.g. `2026-27`) → click `B.Arch (UG)` (`ecoa.in`) or `PG Program` → filter by `Institution Code`, `State`, or `City`.
10. **National Council for Teacher Education (`NCTE` — `web.ncte.gov.in`)** *(No CAPTCHA)*
    - **URL:** `https://web.ncte.gov.in/page-regional-committee/src`
    - **Fields:** `Institution Name`, `Address/ Details`, `Management`, `Affiliating Body`, `File No`, `Course Name`, `Intake`, `Order Date`, `Session`, `Order Type`, `Order` (PDF)
    - **Steps:** Open `https://web.ncte.gov.in/` → `English` → `Institutions` → `Recognized Institutions` → `Southern Regional Committee` → `Courses Recognised By NCTE` → select `State List` → filter by `District List`, `All Programmes`, `searchTerm`, or `ApplicationID`.
11. **ICAR (`ICAR` — `icar.org.in`)** *(No CAPTCHA)*
    - **URLs:** `https://icar.org.in/en/updated-list-accreditation-agricultural-universitiescolleges-and-their-programs`, `https://icar.org.in/en/deemed-universities`
    - **Fields:** Accredited SAUs, Constituent Colleges, and Affiliated Colleges PDFs (dated 23.12.2025) + ICAR Deemed/Central/State Agricultural University tables
    - **Steps:** Open `https://icar.org.in/` → search `"accredited"` or open the Updated List page to download the 4 accreditation PDFs; for the university network, open `ICAR Network` → `Agricultural University`.
12. **UGC Distance Education Bureau (`UGC_DEB` — `deb.ugc.ac.in`)** *(No CAPTCHA)*
    - **URL:** `https://deb.ugc.ac.in/Home/HEI_Prog_List` *(note: `/Online/Index` is 404)*
    - **Fields:** `Year`, `Session`, `Mode`, `Name`, `Type`, `State`, `Program name`, `UG/PG` (Excel/CSV/PDF export) + year-wise `Recognition Detail` PDFs
    - **Steps:** Open `https://deb.ugc.ac.in/` → `Learn More` (`Looking for Programmes`) → filter by `Year`, `Session`, `Mode` (`ODL`/`Online`), `State`, `Program name`, `UG/PG`; or open Menu → `Recognised Programmes` → `OL`/`ODL` → `Recognised`/`Entitled`.

---

## Part 2: 10 Cross-Cutting Institutional, Quality, Governance & Geo Sources

13. **AISHE (`AISHE` — `dashboard.aishe.gov.in/hedirectory/#/hedirectory`)** *(No CAPTCHA)* — `Directory of Institutions` → `University` / `College` / `STANDALONE INSTITUTION` (Excel/PDF export).
14. **UGC Fake Universities (`UGC_FAKE` — `https://www.ugc.gov.in/universitydetails/Fakeuniversity`)** *(No CAPTCHA)* — `HEIs` → `Fake Universities` (32 listed as of Feb 2026; Excel/CSV export).
15. **NIRF (`NIRF` — `https://www.nirfindia.org/Rankings/2025/Ranking.html`)** *(No CAPTCHA)* — `Ranking` → Year → Category (17 categories) → click PDF icon in `Name` cell for DCS PDF.
16. **NAAC (`NAAC` — `https://naac.gov.in/index.php/en/2-uncategorised/32-accreditation-status`)** *(No CAPTCHA on `naac.gov.in`; `assessmentonline.naac.gov.in` frequently times out)* — `Accreditation Status` (`.xlsx` / `.pdf` downloads) & `Accreditation Results` (Standing Committee PDFs).
17. **UGC State Private Universities (`UGC_PRIVATE_UNIV` — `https://www.ugc.gov.in/universitydetails/university?type=0wBmFB1Rb4JGVzq9UP/iOg==`)** *(No CAPTCHA)* — `HEIs` → `State Private Universities` (561 listed; filter by `State` & `Status`).
18. **College Websites — Mandatory Disclosure & NAAC SSR/AQAR** — Governance modal → `Scan Website` / `Source Document`.
19. **NGO Darpan & IT Exempted Institutions (`NGO_DARPAN_TAX`)** *(CAPTCHA / Login-gated)* — NGO Darpan public search is `https://ngodarpan.gov.in/#/search-ngo` (`Navigation` → `NPO Directory`, **Image CAPTCHA required**); `eportal.incometax.gov.in/iec/foservices/#/TaxCalc/exempted-institutions` redirects to `#/login` (**User ID login required**).
20. **National Scholarship Portal (`NSP_SCHOLARSHIP` — `https://scholarships.gov.in/onlineInstituteSearchIndex`)** *(Image CAPTCHA)* — `Public` → `Find Institutes on NSP` → `Search now!` → enter State/District/Name or Atlas `AISHE Code`, **solve Image CAPTCHA**, and submit.
21. **Google Places, Mappls (`atlas.mappls.com`), OSM Nominatim & `india_states.geojson`** — `npm run geocode`, `npm run recheck`, `npm run export`.
22. **Google Gemini API (`GEMINI_AI` — `generativelanguage.googleapis.com`)** — `POST /api/insights/fetch` & Disclosure PDF extraction.
