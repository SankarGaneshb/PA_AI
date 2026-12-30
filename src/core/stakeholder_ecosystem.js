const { buildCollegeParentReport } = require('./council_verification');

const DATA_SOURCES_GUIDE = [
  {
    number: 1,
    code: 'UGC_GENERAL',
    category: 'Course Authority',
    name: 'UGC & Affiliating Universities (Arts, Science, Commerce, General Degrees)',
    domain: 'ugc.gov.in',
    url: 'https://www.ugc.gov.in/colleges',
    pipeline: 'Phase 2 Live Sync (sync_ugc_general.js / npm run sync-portals) / No CAPTCHA',
    valuable_fields: ['Sr No', 'Name of the college', 'Affiliated To University', 'College address', 'District', 'State', 'Status (2(f) / 2(f) & 12B)', 'Year of Estb.', 'Teaching Upto', 'Govt or Non Govt', 'Aided or Unaided'],
    how_to_check_steps: [
      'Open https://www.ugc.gov.in/ -> top nav HEIs -> Universities (Central / State / Deemed / State Private) to verify the degree-awarding university.',
      'Open HEIs -> Colleges -> Colleges (12(B)/2(f)) (https://www.ugc.gov.in/colleges) or Autonomous Colleges (https://www.ugc.gov.in/colleges/Autonomous_Colleges).',
      'No CAPTCHA: filter by Status, State, District, Affiliated To University, or use the Search box to verify the college.',
    ],
  },
  {
    number: 2,
    code: 'AICTE',
    category: 'Course Authority',
    name: 'AICTE (Engineering, Management, MCA, Polytechnic)',
    domain: 'facilities.aicte-india.org',
    url: 'https://facilities.aicte-india.org/dashboard/pages/angulardashboard.php#!/approved',
    pipeline: 'CAPTCHA-gated on Search / Workbook Import (npm run import-councils)',
    valuable_fields: ['Aicte ID', 'Name', 'Address', 'District', 'Institution Type', 'Women', 'Minority', 'Course Details', 'Faculty Details'],
    how_to_check_steps: [
      'Open https://facilities.aicte-india.org/dashboard/pages/angulardashboard.php#!/approved (AICTE Approved Institutes).',
      'Click the Search Institutes button to open the filter form.',
      'CAPTCHA Gate: A bot-verification / CAPTCHA challenge appears on Search Institutes — complete it manually in your browser to view Course Details and Faculty Details.',
    ],
  },
  {
    number: 3,
    code: 'NMC',
    category: 'Course Authority',
    name: 'National Medical Commission (MBBS, MD, MS, DM, M.Ch)',
    domain: 'nmc.org.in',
    url: 'https://nmc.org.in/information-desk-college-and-course-search',
    pipeline: 'Phase 1 Live Sync (sync_nmc.js) / No CAPTCHA',
    valuable_fields: ['Course Name', 'State', 'Name and Address of Medical College/Medical Institution', 'University Name', 'Management of College', 'Year of Inspection/Inception', 'Annual Intake (Seats)', 'Status of MCI/NMC Recognition', 'Date of LOP'],
    how_to_check_steps: [
      'Open https://nmc.org.in/ -> Information Desk -> For Students to Study in India -> List of College Teaching MBBS (or PG Courses), or directly open College and Course Search (https://nmc.org.in/information-desk-college-and-course-search).',
      'No CAPTCHA: filter by Course Name, Year, State, Management (All/Government/Private), University, and College Name, then click View Results (Export to Excel is also available).',
      'Check Annual Intake (Seats), Status of NMC Recognition, and Date of Last LOP.',
    ],
  },
  {
    number: 4,
    code: 'DCI',
    category: 'Course Authority',
    name: 'National Dental Commission / DCI (BDS, MDS)',
    domain: 'dciindia.gov.in',
    url: 'https://dciindia.gov.in/PermittedSeats.aspx',
    pipeline: 'No CAPTCHA (ASP.NET form search on dciindia.gov.in)',
    valuable_fields: ['College Name', 'State', 'Est.Year', 'Type', 'Permitted Seats for Academic Year (Course / Speciality / Seats)', 'Remark'],
    how_to_check_steps: [
      'Open https://dciindia.gov.in/ -> Searching Portal -> College Search (note: legacy /CollegeList.aspx?Course=BDS returns an error page).',
      'No CAPTCHA on College Search: select Course Type (BDS / MDS / PG-DIP / ALL), optional State, and click Search (opens CollegeSearch.aspx).',
      'Alternatively open National Dental Commission Statistics -> Permitted Seats -> View Details (https://dciindia.gov.in/PermittedSeats.aspx) and filter by Course.',
    ],
  },
  {
    number: 5,
    code: 'AYUSH',
    category: 'Course Authority',
    name: 'NCISM / NCH — AYUSH (BAMS, BHMS, BUMS, BSMS)',
    domain: 'nch.org.in / ncismindia.org',
    url: 'https://nch.org.in/',
    pipeline: 'No CAPTCHA on NCH PDFs (NCISM blocked by HTTP 406 WAF)',
    valuable_fields: ['Annual Permission Status PDF (AY 2026-27 / 2025-26 / 2024-25)', 'New UG/PG Course & Seat Enhancement Status PDF'],
    how_to_check_steps: [
      'For Homeopathy (No CAPTCHA): open https://nch.org.in/ (switch top-right language dropdown to English) -> Colleges + -> College Permission status (AY 2026-27) to open the official PDF.',
      'Also check Quick Links -> STATUS OF NEW APPLICATION FOR A.Y. 2026-2027 (https://nch.org.in/Status).',
      'For Ayurveda/Unani/Siddha: ncismindia.org currently returns HTTP 406 (Mod_Security WAF) to automated clients — open https://ncismindia.org directly in a regular browser.',
    ],
  },
  {
    number: 6,
    code: 'INC',
    category: 'Course Authority',
    name: 'Indian Nursing Council & State Nursing Councils (B.Sc Nursing, GNM, M.Sc)',
    domain: 'indiannursingcouncil.org',
    url: 'https://online.indiannursingcouncil.org/Reports/YearlyReportByState.aspx',
    pipeline: 'Phase 2 Live PDF Sync (sync_inc.js / npm run sync-portals) / No CAPTCHA',
    valuable_fields: ['Institution Name & Address', 'Trust Name', 'District Name', 'Sector (Govt/Private)', 'Programme (ANM/GNM/B.Sc(N)/M.Sc(N))', 'Annual Intake', 'Section 14 Withdrawal List PDF'],
    how_to_check_steps: [
      'Open https://www.indiannursingcouncil.org/ -> List of Nursing Institutions -> Nursing-institute-for-the-year-2025-26 and 2026-27.',
      'Click the Suitable Institutions link to open https://online.indiannursingcouncil.org/Reports/YearlyReportByState.aspx (No CAPTCHA).',
      'Filter by Academic Year (2026-2027 / 2025-2026), State Name, District Name, Sector, and Programme Name, and also check the Withdrawal List PDF on the 2025-26/2026-27 page.',
    ],
  },
  {
    number: 7,
    code: 'BCI',
    category: 'Course Authority',
    name: 'Bar Council of India (3-yr LL.B., 5-yr Integrated LL.B., LL.M.)',
    domain: 'barcouncilofindia.org',
    url: 'https://www.barcouncilofindia.org/info/recognised-universities-colleges',
    pipeline: 'Phase 2 Live PDF Sync (sync_bci.js / npm run sync-portals) / No CAPTCHA',
    valuable_fields: ['State', 'Affiliating University', 'College Name & Place', 'Course Name & strength', 'Approval of affiliation by BCI till', 'Year of Establishment', 'Remarks'],
    how_to_check_steps: [
      'Open https://www.barcouncilofindia.org/home -> top nav Legal Education -> Recognised Universities and Colleges (https://www.barcouncilofindia.org/info/recognised-universities-colleges).',
      'No CAPTCHA: click "Approved List of CLE\'s (Law Colleges / Universities)" to open the embedded PDF viewer (with Download and Print).',
      'Search inside the PDF for the college name and verify "Approval of affiliation by BCI till" covers the joining batch.',
    ],
  },
  {
    number: 8,
    code: 'PCI',
    category: 'Course Authority',
    name: 'Pharmacy Council of India (D.Pharm, B.Pharm, Pharm.D, M.Pharm)',
    domain: 'pci.nic.in / pci.gov.in',
    url: 'https://pci.nic.in/approved_degree_institutes_us__12.html',
    pipeline: 'Phase 1 Live Sync (sync_pci.js) / No CAPTCHA',
    valuable_fields: ['S.No.', 'PCI Code', 'State', 'Name of the Institution', 'Approval upto academic session', 'Examining Authority'],
    how_to_check_steps: [
      'Open https://pci.nic.in/ -> Approved Colleges dropdown (note: new portal https://pci.gov.in/en/ also exists under APPROVED COLLEGES with CSV/Excel export).',
      'Select the exact course list on pci.nic.in: Approved Degree institutions u/s 12 (/approved_degree_institutes_us__12.html), Approved Diploma (/approved_colleges_diplom_us_12.html), Pharm.D (/ApprovedInstitutionsForConductofPharmD.html), or M.Pharm (/approved_institutes_mpharm.html).',
      'No CAPTCHA: verify PCI Code, Name of the Institution, Approval upto academic session, and Examining Authority.',
    ],
  },
  {
    number: 9,
    code: 'COA',
    category: 'Course Authority',
    name: 'Council of Architecture (B.Arch, M.Arch, Diploma)',
    domain: 'coa.org.in / ecoa.in',
    url: 'https://ecoa.in/academic/public/Approved-Institution-UG-2026',
    pipeline: 'Phase 1 Live Sync (sync_coa.js) / No CAPTCHA',
    valuable_fields: ['Name & Address with Inst. Code', 'Affiliating University', 'Name of the Course', 'Course Commencement Year', 'Current Intake & Approval period'],
    how_to_check_steps: [
      'Open https://coa.org.in/ (redirected from coa.gov.in) -> Menu -> Education -> Approved Institutions (https://coa.org.in/education/approved-institutions).',
      'Select the academic year (e.g. 2026-27) and click B.Arch (UG) (https://ecoa.in/academic/public/Approved-Institution-UG-2026) or PG Program (Approved-Institution-PG-2026).',
      'No CAPTCHA: filter by Institution Code, State, or City and verify Current Intake & Approval period.',
    ],
  },
  {
    number: 10,
    code: 'NCTE',
    category: 'Course Authority',
    name: 'National Council for Teacher Education (B.Ed, D.El.Ed, M.Ed, ITEP)',
    domain: 'web.ncte.gov.in',
    url: 'https://web.ncte.gov.in/page-regional-committee/src',
    pipeline: 'Phase 2 Live Sync (sync_ncte.js / npm run sync-portals) / No CAPTCHA',
    valuable_fields: ['Institution Name', 'Address / Details', 'Management', 'Affiliating Body', 'File No', 'Course Name', 'Intake', 'Order Date', 'Session', 'Order Type', 'Order PDF'],
    how_to_check_steps: [
      'Open https://web.ncte.gov.in/ -> click English (/en) -> Institutions -> Recognized Institutions -> Southern Regional Committee -> Read More (/page-regional-committee/src).',
      'Click the Courses Recognised By NCTE tab -> select your State under State List (e.g., Andhra Pradesh, Karnataka, Kerala, Puducherry, Tamil Nadu, Telangana).',
      'No CAPTCHA: filter by District List, All Programmes, institute name, or File No., and verify the latest Order Type & Order PDF.',
    ],
  },
  {
    number: 11,
    code: 'ICAR',
    category: 'Course Authority',
    name: 'Indian Council of Agricultural Research (Agriculture & Allied Sciences)',
    domain: 'icar.org.in',
    url: 'https://icar.org.in/en/updated-list-accreditation-agricultural-universitiescolleges-and-their-programs',
    pipeline: 'Phase 2 Live PDF Sync (sync_icar.js / npm run sync-portals) / No CAPTCHA',
    valuable_fields: ['Accredited Agricultural Universities & Colleges PDFs (SAUs, Constituent, Affiliated)', 'ICAR Deemed/Central/State Agricultural Universities tables'],
    how_to_check_steps: [
      'Open https://icar.org.in/ -> search "accredited" or open https://icar.org.in/en/updated-list-accreditation-agricultural-universitiescolleges-and-their-programs (No CAPTCHA).',
      'Download the latest 4 accreditation PDFs (SAUs List 1-A, Constituent Colleges, Constituent under State Univs, Affiliated Colleges List-1-C).',
      'For the ICAR university network list, open Homepage -> ICAR Network -> Agricultural University (https://icar.org.in/en/deemed-universities).',
    ],
  },
  {
    number: 12,
    code: 'UGC_DEB',
    category: 'Course Authority',
    name: 'UGC Distance Education Bureau (ODL & Online Degrees)',
    domain: 'deb.ugc.ac.in',
    url: 'https://deb.ugc.ac.in/Home/HEI_Prog_List',
    pipeline: 'Phase 1 Live Sync (sync_ugc_deb.js) / No CAPTCHA',
    valuable_fields: ['Year', 'Session', 'Mode (ODL / Online)', 'Name', 'Type', 'State', 'Program name', 'UG/PG'],
    how_to_check_steps: [
      'Open https://deb.ugc.ac.in/ -> click Learn More (Looking for Programmes) to open https://deb.ugc.ac.in/Home/HEI_Prog_List (note: /Online/Index is 404).',
      'No CAPTCHA: filter using Year, Session, Mode, Name, Type, State, Program name, and UG/PG (Excel/CSV/PDF export available).',
      'Also check Hamburger Menu -> Recognised Programmes -> OL / ODL -> Recognised or Entitled for year-wise Recognition Detail PDFs.',
    ],
  },
  {
    number: 13,
    code: 'AISHE',
    category: 'Institutional & Identity',
    name: 'All India Survey on Higher Education (AISHE Directory)',
    domain: 'dashboard.aishe.gov.in',
    url: 'https://dashboard.aishe.gov.in/hedirectory/#/hedirectory',
    pipeline: 'Excel Ingest (npm run ingest & npm run ingest-universities) / No CAPTCHA',
    valuable_fields: ['AISHE Code', 'Name', 'State', 'District', 'Web URL', 'University Type', 'Year of Establishment', 'Location'],
    how_to_check_steps: [
      'Open https://aishe.gov.in/ -> top nav Directory of Institutions -> University / College / STANDALONE INSTITUTION (opens https://dashboard.aishe.gov.in/hedirectory/#/hedirectory).',
      'No CAPTCHA: filter by State, District, University Type, or Search institutions... (Download as Excel / PDF available).',
      'Note: The separate "Know your AISHE Code" link points to dcf.aishe.nic.in.',
    ],
  },
  {
    number: 14,
    code: 'UGC_FAKE',
    category: 'Institutional & Identity',
    name: 'UGC Fake Universities List',
    domain: 'ugc.gov.in',
    url: 'https://www.ugc.gov.in/universitydetails/Fakeuniversity',
    pipeline: 'Phase 1 Live Sync (npm run sync-fake-univs) / No CAPTCHA',
    valuable_fields: ['Sr No', 'State', 'University Name (32 listed as of Feb 2026)', 'Action Letters PDF'],
    how_to_check_steps: [
      'Open https://www.ugc.gov.in/ -> top nav HEIs -> Fake Universities (https://www.ugc.gov.in/universitydetails/Fakeuniversity).',
      'No CAPTCHA: use Search or Excel/CSV export to verify the institution and its parent university are not among the 32 listed fake universities.',
    ],
  },
  {
    number: 15,
    code: 'NIRF',
    category: 'Quality & Rankings',
    name: 'National Institutional Ranking Framework (NIRF)',
    domain: 'nirfindia.org',
    url: 'https://www.nirfindia.org/Rankings/2025/Ranking.html',
    pipeline: 'Live Sync (npm run sync-nirf) / No CAPTCHA',
    valuable_fields: ['Institute ID', 'Name', 'City', 'State', 'Score', 'Rank / Rank-band', 'Submitted Data DCS PDF (Median Salary, Placements, Faculty PhD)'],
    how_to_check_steps: [
      'Open https://www.nirfindia.org/ -> top nav Ranking -> select Year (e.g. 2025) -> select Category (17 categories including Overall, Engineering, Management, Pharmacy, Medical, Law, Architecture, Dental, College, University).',
      'No CAPTCHA: use the Search box, and click the PDF icon inside the Name cell to open the official DCS PDF (nirfpdfcdn/<Year>/pdf/<Category>/<ID>.pdf).',
    ],
  },
  {
    number: 16,
    code: 'NAAC',
    category: 'Quality & Rankings',
    name: 'National Assessment and Accreditation Council (NAAC)',
    domain: 'naac.gov.in',
    url: 'https://naac.gov.in/index.php/en/2-uncategorised/32-accreditation-status',
    pipeline: 'Excel Import (npm run import-naac) + Official Status Downloads',
    valuable_fields: ['NAAC Grade (A++ to C)', 'CGPA', 'Accreditation Cycle', 'valid_upto expiry date', 'Standing Committee Result PDFs'],
    how_to_check_steps: [
      'Open https://naac.gov.in/index.php/en/ -> Accreditation Status (/index.php/en/2-uncategorised/32-accreditation-status) or Accreditation Results (/index.php/en/19-quick-links/62-accreditationresults).',
      'Download the official "Institutions with valid accreditation" Excel (.xlsx) or Standing Committee result PDFs (note: assessmentonline.naac.gov.in HEI dashboard frequently times out).',
    ],
  },
  {
    number: 17,
    code: 'UGC_PRIVATE_UNIV',
    category: 'Governance & Legal',
    name: 'UGC State Private Universities Directory',
    domain: 'ugc.gov.in',
    url: 'https://www.ugc.gov.in/universitydetails/university?type=0wBmFB1Rb4JGVzq9UP/iOg==',
    pipeline: 'Live Sync (npm run sync-private-univs) / No CAPTCHA',
    valuable_fields: ['Sr.No', 'Type', 'Name of the University', 'Address', 'Zip', 'state', 'Status (2(f) / 12B)', 'URL (Website & Other Details)'],
    how_to_check_steps: [
      'Open https://www.ugc.gov.in/ -> top nav HEIs -> State Private Universities (https://www.ugc.gov.in/universitydetails/university?type=0wBmFB1Rb4JGVzq9UP/iOg==).',
      'No CAPTCHA: filter by State or Status (561 private universities listed; CSV/Excel export available) and click View other details.',
    ],
  },
  {
    number: 18,
    code: 'COLLEGE_DISCLOSURE',
    category: 'Governance & Legal',
    name: 'College Websites (AICTE Mandatory Disclosure & NAAC SSR/AQAR)',
    domain: 'Institution Website',
    url: '',
    pipeline: 'Live Crawler (npm run sync-aicte & npm run sync-naac-ssr)',
    valuable_fields: ['Sponsoring Trust/Society', 'Trustees / Governing Council', 'Faculty & Lab/Hospital infra', 'ICC/Anti-Ragging links'],
    how_to_check_steps: [
      'Open Role Lenses → Principal, Dean, President & Trustees on any map pin and click Scan Website (or Source Document).',
      'Inspect Mandatory Disclosure / NAAC Section 6 PDFs on the college website for trustees, faculty list, and statutory committees.',
    ],
  },
  {
    number: 19,
    code: 'NGO_DARPAN_TAX',
    category: 'Governance & Legal',
    name: 'NGO Darpan & Income Tax Exempted Institutions (12A / 10(23C) / 80G)',
    domain: 'ngodarpan.gov.in / eportal.incometax.gov.in',
    url: 'https://ngodarpan.gov.in/#/search-ngo',
    pipeline: 'CAPTCHA / Login-gated (Manual Lookup via HIL Links)',
    valuable_fields: ['NGO Darpan ID', 'Registration Act & Number', 'PAN', '12A / 10(23C) / 80G tax-exempt status'],
    how_to_check_steps: [
      'For NGO Darpan: open https://ngodarpan.gov.in/#/ -> Navigation -> NPO Directory (https://ngodarpan.gov.in/#/search-ngo) — note: old /index.php/search/ redirects to login.',
      'CAPTCHA Gate: Enter State/District/NPO Name or DARPAN ID, solve the image Captcha manually, and click Search.',
      'For Income Tax Exempted Institutions: https://eportal.incometax.gov.in/iec/foservices/#/TaxCalc/exempted-institutions currently redirects to #/login (User ID login required).',
    ],
  },
  {
    number: 20,
    code: 'NSP_SCHOLARSHIP',
    category: 'Scholarships & Financial Aid',
    name: 'National Scholarship Portal (NSP)',
    domain: 'scholarships.gov.in',
    url: 'https://scholarships.gov.in/onlineInstituteSearchIndex',
    pipeline: 'CAPTCHA-gated (Manual Lookup using Atlas AISHE Code)',
    valuable_fields: ['AISHE-based institution onboarding', 'Institution State & District', 'NSP registration status'],
    how_to_check_steps: [
      'Open https://scholarships.gov.in/ -> Public (/Public) -> Find Institutes on NSP -> Search now! (https://scholarships.gov.in/onlineInstituteSearchIndex).',
      'Choose Search by State/District/Name OR Search By AISHE Code (using the AISHE code from Atlas).',
      'CAPTCHA Gate: Enter the image Captcha manually and click Get Institute Based on Entered AISHE/DISE/ITI(NCVT) Code.',
    ],
  },
  {
    number: 21,
    code: 'MAPS_GEOCODING',
    category: 'Geospatial & Campus Ground-Truth',
    name: 'Google Places, Mappls (MapmyIndia), OSM Nominatim & GeoJSON',
    domain: 'maps.google.com / atlas.mappls.com',
    url: 'https://www.google.com/maps',
    pipeline: 'Geocode & Recheck (npm run geocode, npm run recheck, npm run export)',
    valuable_fields: ['Verified lat/lng', 'formatted_address', 'Confidence score', '3D Street View', 'State/District MyMaps CSV & KML'],
    how_to_check_steps: [
      'Click Google Maps or 3D Street View on any map pin to visually confirm the physical campus.',
      'Use npm run export to generate Google My Maps CSV/KML layers for Facilities & Campus Security teams.',
    ],
  },
  {
    number: 22,
    code: 'GEMINI_AI',
    category: 'AI Insights & Extraction',
    name: 'Google Gemini API (Maps Grounding & PDF Governance Extraction)',
    domain: 'ai.google.dev',
    url: 'https://ai.google.dev',
    pipeline: 'On-demand AI Insight (POST /api/insights/fetch) & Disclosure PDF extraction',
    valuable_fields: ['Grounded student/parent review summary', 'Google Maps review links', 'Structured trustee extraction'],
    how_to_check_steps: [
      'Click AI Review Summary on any map pin to fetch cached/grounded sentiment from college_insights.',
      'Cross-check qualitative AI insights against official NIRF, NAAC, and statutory council records.',
    ],
  },
];

const STAKEHOLDER_PERSONAS = [
  {
    id: 'students_parents_alumni',
    label: 'Students, Parents & Alumni',
    roles: ['Students', 'Parents', 'Alumni'],
    data_sources: [
      'AISHE', 'UGC_FAKE', 'UGC_GENERAL', 'UGC_PRIVATE_UNIV',
      '12 Authorities', 'NAAC', 'NIRF', 'NSP_SCHOLARSHIP',
      'MAPS_GEOCODING', 'COLLEGE_DISCLOSURE', 'GEMINI_AI',
    ],
    daily_use_cases: [
      'Verify genuine degree/university status and spot UGC Fake Universities before paying admission fees.',
      'Check scholarship eligibility (AISHE code on National Scholarship Portal) and ODL/Online validity (UGC-DEB).',
      'Verify historical/current NAAC grade, NIRF rank, and AISHE identity for WES/foreign credential evaluation and employer checks.',
    ],
  },
  {
    id: 'academic_career',
    label: 'Teachers, Mentors, Placement & Library',
    roles: ['Teachers / Faculty', 'Mentors', 'Placement Officers', 'Librarian'],
    data_sources: [
      'NIRF', 'NAAC', 'COLLEGE_DISCLOSURE', '12 Authorities',
      'NSP_SCHOLARSHIP', 'UGC_DEB', 'AISHE', 'GEMINI_AI',
    ],
    daily_use_cases: [
      'Benchmark Median Salary & Placement % against NIRF DCS PDFs of peer institutions.',
      'Guide students on licensing eligibility (PCI Pharmacist, COA Architect, BCI AIBE, NMC/DCI/INC) and scholarships.',
      'Track NAAC Criterion 4 & council-mandated library/lab norms from Mandatory Disclosure and NAAC SSR.',
    ],
  },
  {
    id: 'registrar_coe_admin',
    label: 'Registrar, CoE & Admin Staff',
    roles: ["Registrar's Office", 'Controller of Examinations (CoE)', 'Admin Staff'],
    data_sources: [
      'AISHE', 'UGC_PRIVATE_UNIV', 'UGC_GENERAL', '12 Authorities',
      'COLLEGE_DISCLOSURE', 'NAAC', 'NSP_SCHOLARSHIP', 'portal_sync_log', 'duplicate_audit',
    ],
    daily_use_cases: [
      'Track statutory approval renewals (AICTE EoA, PCI, BCI, COA, NCTE, NMC, DCI, INC) and intake caps.',
      'Ensure CoE exam results & degrees match sanctioned intake and approved course nomenclature.',
      'Maintain Mandatory Disclosure links, NSP scholarship KYC/AISHE onboarding, and clean duplicate audit records.',
    ],
  },
  {
    id: 'hr_facilities_safety',
    label: 'HR, Facilities, ICC & Campus Security',
    roles: [
      'HR (Educational Sector)',
      'Facilities & Facilities Management Team',
      'Internal Complaints Committee (ICC)',
      'Campus Security',
    ],
    data_sources: [
      'COLLEGE_DISCLOSURE', 'NIRF', 'NAAC', '12 Authorities',
      'MAPS_GEOCODING', 'exports', 'UGC_GENERAL',
    ],
    daily_use_cases: [
      'Verify faculty-to-student ratios, PhD/cadre norms, and council-specific faculty qualifications before hiring.',
      'Audit lab, classroom, library, and teaching hospital bed norms against Mandatory Disclosure & inspection checklists.',
      'Confirm ICC/POSH & anti-ragging disclosures and verify campus coordinates, Street View, and MyMaps KML perimeters.',
    ],
  },
  {
    id: 'executive_leadership',
    label: 'Principal, Dean, President & Trustees',
    roles: ['Principal', 'Dean', 'President / Management / Trustees'],
    data_sources: [
      'NIRF', 'NAAC', '12 Authorities', 'UGC_FAKE', 'UGC_PRIVATE_UNIV',
      'NGO_DARPAN_TAX', 'COLLEGE_DISCLOSURE', 'GEMINI_AI', 'portal_sync_log',
    ],
    daily_use_cases: [
      'Monitor NAAC cycle expiry, NIRF score/rank trends, and council approval health in one executive view.',
      'Audit sponsoring trust/society governance (NGO Darpan ID, 12A, 10(23C), 80G, PAN, State Act, Trustees).',
      'Zero-tolerance monitoring for any Withdrawn/Unapproved course flags or UGC Fake University name collisions.',
    ],
  },
];

function buildStakeholderReport(college = {}, details = {}) {
  const baseReport = buildCollegeParentReport(college, details);
  const governance = details.governance || null;
  const documents = Array.isArray(details.documents) ? details.documents : [];
  const nirfEntries = Array.isArray(details.nirfEntries) ? details.nirfEntries : [];
  const councilApprovals = Array.isArray(details.councilApprovals) ? details.councilApprovals : [];
  const insight = details.insight || null;
  const fakeMatch = details.fakeUniversityMatch || null;
  const syncMetadata = Array.isArray(details.syncMetadata) ? details.syncMetadata : [];
  const communityVerifications = Array.isArray(details.communityVerifications) ? details.communityVerifications : [];

  const approvedBySource = new Map();
  const pendingBySource = new Map();
  for (const cv of communityVerifications) {
    const sc = String(cv.source_code || '').trim().toUpperCase();
    if (!sc) continue;
    if (cv.status === 'approved' && !approvedBySource.has(sc)) approvedBySource.set(sc, cv);
    if (cv.status === 'pending' && !pendingBySource.has(sc)) pendingBySource.set(sc, cv);
  }

  const applyCommunity = (checks) =>
    checks.map((chk) => {
      const codes = String(chk.source || '')
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      const approved = codes.map((c) => approvedBySource.get(c)).find(Boolean);
      const pending = codes.map((c) => pendingBySource.get(c)).find(Boolean);

      if (approved && chk.status !== 'WARNING') {
        return {
          ...chk,
          status: 'VERIFIED',
          detail: `${approved.submitted_value} (Verified by ${approved.contributor_role} + Admin HIL)`,
          proof: {
            source: `Community (${approved.contributor_role}) + Admin HIL`,
            portal_url: approved.source_url || chk.proof?.portal_url || null,
            pdf_url: approved.evidence_path ? `/api/evidence/${approved.id}` : chk.proof?.pdf_url || null,
            verified_at: approved.reviewed_at || approved.submitted_at || null,
          },
        };
      }
      if (pending && chk.status !== 'VERIFIED' && chk.status !== 'WARNING') {
        return {
          ...chk,
          pending_review: true,
          detail: `${chk.detail} · ⏳ Pending Admin HIL review (${pending.contributor_role}: "${pending.submitted_value}")`,
        };
      }
      return chk;
    });

  const hasValidNaac = Boolean(college.naac_grade);
  const nirfLinks = [];
  const validPdfSet = details.validPdfUrls instanceof Set ? details.validPdfUrls : null;
  for (const n of nirfEntries) {
    const catSlug = String(n.category || 'Overall').replace(/\s+/g, '');
    const tableUrl = `https://www.nirfindia.org/Rankings/${n.year || 2025}/${catSlug}Ranking.html`;
    nirfLinks.push({
      label: `NIRF ${n.year} ${n.category} (${n.rank_band || '#' + n.rank}) Table`,
      url: tableUrl,
    });
    const pdfOk = n.pdf_url && (!validPdfSet || validPdfSet.has(n.pdf_url));
    if (pdfOk) {
      nirfLinks.push({
        label: `NIRF ${n.year} ${n.category} PDF`,
        url: n.pdf_url,
      });
    }
  }
  const workingNirfPdf = nirfEntries.find((n) => n.pdf_url && (!validPdfSet || validPdfSet.has(n.pdf_url)))?.pdf_url || null;
  const disclosureDocs = documents.map((d) => ({
    doc_type: d.doc_type,
    fetch_status: d.fetch_status,
    doc_url: d.doc_url && (!validPdfSet || validPdfSet.has(d.doc_url)) ? d.doc_url : null,
    fetched_at: d.fetched_at,
  }));

  const flaggedApprovals = councilApprovals.filter((a) =>
    /withdraw|unapproved|under process/i.test(a.approval_status || '')
  );
  const latestApproval = flaggedApprovals[0] || councilApprovals[0] || null;
  const authorityLabel = [...new Set([
    ...councilApprovals.map((a) => a.council_code),
    ...baseReport.detected_authorities.map((a) => a.code),
  ])].join(', ') || 'UGC_GENERAL';

  const computePersonaStatus = (checks) => {
    const hasWarning = checks.some((c) => c.status === 'WARNING');
    const verifiedCount = checks.filter((c) => c.status === 'VERIFIED').length;
    const totalCount = checks.length;
    const status = hasWarning
      ? 'WARNING'
      : verifiedCount === totalCount && totalCount > 0
        ? 'VERIFIED'
        : verifiedCount > 0
          ? 'PARTIAL'
          : 'ACTION_NEEDED';
    return { status, verified_count: verifiedCount, total_count: totalCount };
  };

  const spaChecks = [
    {
      source: 'AISHE',
      status: college.aishe_code ? 'VERIFIED' : 'ACTION_NEEDED',
      detail: college.aishe_code
        ? `AISHE Code ${college.aishe_code} (${college.college_type || 'Institution'} · ${college.management || 'N/A'})${college.university_name ? ` · Univ: ${college.university_name}` : ''}`
        : 'AISHE code missing.',
      proof: college.aishe_code ? { source: 'AISHE Directory', portal_url: 'https://dashboard.aishe.gov.in/hedirectory/#/hedirectory', verified_at: college.updated_at || null } : null,
    },
    {
      source: 'UGC_FAKE',
      status: fakeMatch ? 'WARNING' : syncMetadata.some((m) => m.portal_code === 'UGC_FAKE') ? 'VERIFIED' : 'ACTION_NEEDED',
      detail: fakeMatch
        ? `Matched UGC Fake Universities list: ${fakeMatch.institution_name}`
        : syncMetadata.some((m) => m.portal_code === 'UGC_FAKE')
          ? 'Checked against UGC Fake Universities list — no match.'
          : 'UGC Fake Universities live sync not yet run.',
      proof: {
        source: 'UGC Fake Universities',
        portal_url: fakeMatch?.source_url || 'https://www.ugc.gov.in/universitydetails/Fakeuniversity',
        verified_at: fakeMatch?.updated_at || syncMetadata.find((m) => m.portal_code === 'UGC_FAKE')?.last_synced_at || null,
      },
    },
    {
      source: 'NAAC',
      status: hasValidNaac ? 'VERIFIED' : 'ACTION_NEEDED',
      detail: hasValidNaac
        ? `Grade ${college.naac_grade}${college.naac_cgpa ? ` (CGPA ${college.naac_cgpa})` : ''}${college.naac_declared ? ` · Valid Upto ${college.naac_declared}` : ''}`
        : 'NAAC grade not imported — check NAAC Accreditation Status page.',
      proof: hasValidNaac
        ? { source: 'NAAC Accreditation', portal_url: 'https://naac.gov.in/index.php/en/2-uncategorised/32-accreditation-status', verified_at: college.updated_at || null }
        : null,
    },
    {
      source: 'NIRF',
      status: nirfEntries.length ? 'VERIFIED' : 'ACTION_NEEDED',
      detail: nirfEntries.length
        ? `${nirfEntries.slice(0, 3).map((n) => `${n.category} ${n.year}: ${n.rank_band || '#' + n.rank}`).join(' | ')}`
        : 'No NIRF ranking entries found.',
      proof: nirfEntries.length
        ? { source: `NIRF ${nirfEntries[0].year} ${nirfEntries[0].category}`, portal_url: nirfLinks[0]?.url || null, pdf_url: workingNirfPdf, verified_at: college.updated_at || null }
        : null,
    },
    {
      source: authorityLabel,
      status: flaggedApprovals.length ? 'WARNING' : councilApprovals.length ? 'VERIFIED' : 'ACTION_NEEDED',
      detail: councilApprovals.length
        ? `${councilApprovals.length} approval record(s) in Atlas (${flaggedApprovals.length} flagged)`
        : `No cached course approval rows for detected authority (${authorityLabel}).`,
      proof: latestApproval
        ? { source: `${latestApproval.council_code} (${latestApproval.source_type || 'LIVE_SYNC'})`, portal_url: latestApproval.source_url || baseReport.detected_authorities[0]?.url || null, verified_at: latestApproval.verified_at || null }
        : null,
    },
    {
      source: 'NSP_SCHOLARSHIP',
      status: 'MANUAL_CHECK',
      detail: 'Image CAPTCHA required on scholarships.gov.in — verify using AISHE code.',
      proof: { source: 'National Scholarship Portal', portal_url: 'https://scholarships.gov.in/onlineInstituteSearchIndex', verified_at: null },
    },
  ];

  const acChecks = [
    {
      source: 'NIRF',
      status: nirfEntries.length ? 'VERIFIED' : 'ACTION_NEEDED',
      detail: nirfEntries.length
        ? `${nirfEntries.slice(0, 3).map((n) => `${n.category} ${n.year}: ${n.rank_band || '#' + n.rank}${n.score != null ? ` (${n.score})` : ''}`).join(' | ')}`
        : 'No NIRF ranking entries found — benchmark against peer state institutions.',
      proof: nirfEntries.length
        ? { source: `NIRF ${nirfEntries[0].year} ${nirfEntries[0].category}`, portal_url: nirfLinks[0]?.url || null, pdf_url: workingNirfPdf, verified_at: college.updated_at || null }
        : null,
    },
    {
      source: 'COLLEGE_DISCLOSURE',
      status: disclosureDocs.length ? 'VERIFIED' : 'ACTION_NEEDED',
      detail: disclosureDocs.length
        ? `Indexed: ${disclosureDocs.map((d) => `${d.doc_type} (${d.fetch_status})`).join(', ')}`
        : 'No Mandatory Disclosure / NAAC SSR PDFs indexed yet — scan website in Role Lenses → Principal, Dean, President & Trustees.',
      proof: disclosureDocs.length
        ? { source: disclosureDocs[0].doc_type, pdf_url: disclosureDocs[0].doc_url || null, verified_at: disclosureDocs[0].fetched_at || null }
        : null,
    },
    {
      source: 'GEMINI_AI',
      status: insight && insight.summary_text ? 'VERIFIED' : 'ACTION_NEEDED',
      detail: insight && insight.summary_text
        ? `AI Review Summary cached (${String(insight.summary_text).slice(0, 120)}...)`
        : 'No AI Review Summary cached yet — click "AI Review Summary" on the map pin.',
      proof: insight && insight.summary_text
        ? { source: 'Gemini AI + Maps Grounding', url: null, verified_at: insight.updated_at || null }
        : null,
    },
  ];

  const regChecks = [
    {
      source: 'AISHE',
      status: college.aishe_code ? 'VERIFIED' : 'ACTION_NEEDED',
      detail: `AISHE Code: ${college.aishe_code} | Management: ${college.management || 'N/A'} | Est.: ${college.year_of_establishment || 'N/A'}`,
      proof: college.aishe_code ? { source: 'AISHE Directory', portal_url: 'https://dashboard.aishe.gov.in/hedirectory/#/hedirectory', verified_at: college.updated_at || null } : null,
    },
    {
      source: authorityLabel,
      status: flaggedApprovals.length ? 'WARNING' : councilApprovals.length ? 'VERIFIED' : 'ACTION_NEEDED',
      detail: councilApprovals.length
        ? `Cached Approvals: ${councilApprovals.length} record(s) (${flaggedApprovals.length} flagged)`
        : 'No cached council approval rows — run live sync or record HIL check.',
      proof: latestApproval
        ? { source: `${latestApproval.council_code} (${latestApproval.source_type || 'LIVE_SYNC'})`, portal_url: latestApproval.source_url || baseReport.detected_authorities[0]?.url || null, verified_at: latestApproval.verified_at || null }
        : null,
    },
    {
      source: 'UGC_PRIVATE_UNIV',
      status: governance && governance.state_act_name ? 'VERIFIED' : 'ACTION_NEEDED',
      detail: governance && governance.state_act_name
        ? `State Act: ${governance.state_act_name}${governance.state_act_year ? ` (${governance.state_act_year})` : ''}`
        : 'No State Act recorded (applicable to Private Universities; verify affiliating university for colleges).',
      proof: governance && governance.state_act_name
        ? { source: governance.source_type || 'UGC Private Univ', portal_url: governance.source_url || null, verified_at: governance.updated_at || null }
        : null,
    },
  ];

  const hrChecks = [
    {
      source: 'COLLEGE_DISCLOSURE',
      status: disclosureDocs.length ? 'VERIFIED' : 'ACTION_NEEDED',
      detail: disclosureDocs.length
        ? `Governance/Disclosure Docs: ${disclosureDocs.map((d) => `${d.doc_type} (${d.fetch_status})`).join(', ')}`
        : 'No Mandatory Disclosure / NAAC SSR PDFs indexed yet — scan website in Role Lenses → Principal, Dean, President & Trustees.',
      proof: disclosureDocs.length
        ? { source: disclosureDocs[0].doc_type, pdf_url: disclosureDocs[0].doc_url || null, verified_at: disclosureDocs[0].fetched_at || null }
        : null,
    },
    {
      source: 'MAPS_GEOCODING',
      status: college.lat && college.lng ? 'VERIFIED' : 'ACTION_NEEDED',
      detail: college.lat && college.lng
        ? `Campus Coordinates: ${Number(college.lat).toFixed(5)}, ${Number(college.lng).toFixed(5)} (${college.geocode_source || 'geocoded'}, conf: ${college.confidence ?? 'N/A'})`
        : 'Campus coordinates not yet verified.',
      proof: college.lat && college.lng
        ? { source: `Geocoder (${college.geocode_source || 'maps'})`, portal_url: `https://www.google.com/maps/search/?api=1&query=${college.lat},${college.lng}`, verified_at: college.updated_at || null }
        : null,
    },
    {
      source: 'ICC / Anti-Ragging',
      status: 'MANUAL_CHECK',
      detail: 'Confirm ICC/POSH constitution, Anti-Ragging, and Fire-NOC links inside Mandatory Disclosure PDFs.',
      proof: null,
    },
  ];

  const execChecks = [
    {
      source: 'GOVERNANCE_ENTITY',
      status: governance && governance.entity_name ? 'VERIFIED' : 'ACTION_NEEDED',
      detail: governance && governance.entity_name
        ? `Sponsoring Body: ${governance.entity_name} (${governance.entity_type || 'Trust/Society'}${governance.registration_number ? `, Reg: ${governance.registration_number}` : ''})`
        : 'Sponsoring Trust/Society not yet verified — update in Role Lenses → Principal, Dean, President & Trustees.',
      proof: governance && governance.entity_name
        ? { source: governance.source_type || 'Governance Record', pdf_url: governance.source_url || null, verified_at: governance.updated_at || null }
        : null,
    },
    {
      source: 'NGO_DARPAN_TAX',
      status: governance && governance.darpan_id && governance.tax_exempt_12a && governance.tax_exempt_12a !== 'Unknown' ? 'VERIFIED' : 'MANUAL_CHECK',
      detail: governance
        ? `12A=${governance.tax_exempt_12a || 'Unknown'}, 80G=${governance.tax_exempt_80g || 'Unknown'}, 10(23C)=${governance.tax_exempt_10_23c || 'Unknown'}, Darpan=${governance.darpan_id || 'N/A'}`
        : '12A / 80G / 10(23C) / NGO Darpan not yet verified (CAPTCHA/login required on portals).',
      proof: { source: 'NGO Darpan / IT Portal', portal_url: 'https://ngodarpan.gov.in/#/search-ngo', verified_at: governance?.updated_at || null },
    },
    {
      source: 'UGC_FAKE / Compliance',
      status: fakeMatch || flaggedApprovals.length ? 'WARNING' : 'VERIFIED',
      detail: fakeMatch || flaggedApprovals.length
        ? 'Warning detected on Fake University or Council Approval records.'
        : 'No Fake University or Withdrawn council flags.',
      proof: { source: 'Atlas Compliance', url: null, verified_at: college.updated_at || null },
    },
  ];

  const spaChecksFinal = applyCommunity(spaChecks);
  const acChecksFinal = applyCommunity(acChecks);
  const regChecksFinal = applyCommunity(regChecks);
  const hrChecksFinal = applyCommunity(hrChecks);
  const execChecksFinal = applyCommunity(execChecks);

  const personaInsights = {
    students_parents_alumni: {
      ...computePersonaStatus(spaChecksFinal),
      source_checks: spaChecksFinal,
      proof: spaChecksFinal.find((c) => c.proof)?.proof || null,
      highlights: spaChecksFinal.map((c) => `${c.source}: ${c.detail}`),
      links: [
        { label: 'National Scholarship Portal', url: 'https://scholarships.gov.in/onlineInstituteSearchIndex' },
        ...(college.website ? [{ label: 'Official Website', url: college.website.startsWith('http') ? college.website : `https://${college.website}` }] : []),
      ],
    },
    academic_career: {
      ...computePersonaStatus(acChecksFinal),
      source_checks: acChecksFinal,
      proof: acChecksFinal.find((c) => c.status === 'VERIFIED')?.proof || null,
      highlights: acChecksFinal.map((c) => `${c.source}: ${c.detail}`),
      links: nirfLinks,
    },
    registrar_coe_admin: {
      ...computePersonaStatus(regChecksFinal),
      source_checks: regChecksFinal,
      proof: regChecksFinal.find((c) => c.status === 'VERIFIED')?.proof || null,
      highlights: regChecksFinal.map((c) => `${c.source}: ${c.detail}`),
      links: baseReport.detected_authorities.map((a) => ({ label: `${a.code} (${a.domain})`, url: a.url })),
    },
    hr_facilities_safety: {
      ...computePersonaStatus(hrChecksFinal),
      source_checks: hrChecksFinal,
      proof: hrChecksFinal.find((c) => c.status === 'VERIFIED')?.proof || null,
      highlights: hrChecksFinal.map((c) => `${c.source}: ${c.detail}`),
      links: disclosureDocs.filter((d) => d.doc_url).map((d) => ({ label: d.doc_type, url: d.doc_url })),
    },
    executive_leadership: {
      ...computePersonaStatus(execChecksFinal),
      source_checks: execChecksFinal,
      proof: execChecksFinal.find((c) => c.status === 'VERIFIED')?.proof || null,
      highlights: execChecksFinal.map((c) => `${c.source}: ${c.detail}`),
      links: [
        { label: 'NGO Darpan', url: 'https://ngodarpan.gov.in/#/search-ngo' },
        { label: 'IT Exempted Institutions', url: 'https://eportal.incometax.gov.in/iec/foservices/#/login' },
      ],
    },
  };

  return {
    ...baseReport,
    personas: STAKEHOLDER_PERSONAS.map((p) => ({
      ...p,
      insights: personaInsights[p.id],
    })),
  };
}

module.exports = {
  DATA_SOURCES_GUIDE,
  STAKEHOLDER_PERSONAS,
  buildStakeholderReport,
};
