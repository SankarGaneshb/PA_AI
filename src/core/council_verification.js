const STATUTORY_COUNCILS = [
  {
    code: 'NMC',
    stream: 'Medical',
    council_name: 'National Medical Commission (NMC)',
    domain: 'nmc.org.in',
    url: 'https://www.nmc.org.in',
    example_courses: 'MBBS, MD, MS, DM, M.Ch',
    nirf_categories: ['Medical', 'Dental'],
    name_patterns: [
      /\bmedical\s+college\b/i,
      /\binstitute\s+of\s+medical\s+sciences\b/i,
      /\bmedical\s+university\b/i,
      /\bhealth\s+sciences\b/i,
      /\bmbbs\b/i,
      /\baiims\b/i,
      /\bjipmer\b/i,
    ],
  },
  {
    code: 'BCI',
    stream: 'Law',
    council_name: 'Bar Council of India (BCI)',
    domain: 'barcouncilofindia.org',
    url: 'https://www.barcouncilofindia.org',
    example_courses: '3-year LL.B., 5-year Integrated LL.B. (BA/BBA/B.Com LL.B.), LL.M.',
    nirf_categories: ['Law'],
    name_patterns: [
      /\blaw\s+college\b/i,
      /\bschool\s+of\s+law\b/i,
      /\blaw\s+university\b/i,
      /\bcollege\s+of\s+law\b/i,
      /\blegal\s+studies\b/i,
      /\bll\.?b\b/i,
      /\bnlsiu\b/i,
    ],
  },
  {
    code: 'PCI',
    stream: 'Pharmacy',
    council_name: 'Pharmacy Council of India (PCI)',
    domain: 'pci.nic.in',
    url: 'https://www.pci.nic.in',
    example_courses: 'D.Pharm, B.Pharm, Pharm.D, M.Pharm',
    nirf_categories: ['Pharmacy'],
    name_patterns: [
      /\bpharmacy\b/i,
      /\bpharmaceutical\b/i,
      /\bb\.?\s*pharm\b/i,
      /\bpharm\.?\s*d\b/i,
      /\bniper\b/i,
    ],
  },
  {
    code: 'COA',
    stream: 'Architecture',
    council_name: 'Council of Architecture (COA)',
    domain: 'coa.gov.in',
    url: 'https://www.coa.gov.in',
    example_courses: 'B.Arch, M.Arch',
    nirf_categories: ['Architecture', 'Architecture and Planning'],
    name_patterns: [
      /\barchitecture\b/i,
      /\barchitectural\b/i,
      /\bb\.?\s*arch\b/i,
    ],
  },
  {
    code: 'NCTE',
    stream: 'Teacher Education',
    council_name: 'National Council for Teacher Education (NCTE)',
    domain: 'ncte.gov.in',
    url: 'https://ncte.gov.in',
    example_courses: 'B.Ed, D.El.Ed, M.Ed, B.P.Ed',
    nirf_categories: [],
    name_patterns: [
      /\bb\.?\s*ed\b/i,
      /\bd\.?\s*el\.?\s*ed\b/i,
      /\bm\.?\s*ed\b/i,
      /\bteacher\s+(?:education|training)\b/i,
      /\bcollege\s+of\s+education\b/i,
      /\binstitute\s+of\s+education\b/i,
      /\bshiksha\s+(?:mahavidyalaya|shastra|niketan)\b/i,
    ],
  },
];

const PARENT_VERIFICATION_RULE = {
  title: 'Quick Verification Rule for Parents',
  warning:
    'Never take a college brochure\'s phrase "Applied for Approval" or "Under Process" at face value. Before paying an admission fee for any course or stream:',
  steps: [
    'Verify universal baseline criteria (UGC/University recognition, exact course & batch approval, NAAC/disclosure, fee & refund rules).',
    'Visit the official regulatory council / university website directly for the specific course stream.',
    'Verify three things for the current academic year:',
  ],
  checklist: [
    'The college name appears on the approved list.',
    'The specific course (e.g., B.Pharm vs. Pharm.D, or 3-year vs. 5-year LL.B.) is explicitly approved.',
    'The approval status is active/valid for the batch your child is joining (since approvals are renewed periodically and can be withdrawn for non-compliance).',
  ],
};

const UNIVERSAL_VERIFICATION_STEPS = [
  {
    step_number: 1,
    title: 'Institution & University Recognition (UGC / State Act / AISHE)',
    why_critical: 'A degree is legally invalid for jobs, higher studies, or passports if the awarding university or affiliating body is unrecognized.',
    what_to_verify: [
      'Confirm the college is affiliated to a UGC-recognized Central, State, Deemed, or Private University (or is an Institute of National Importance).',
      'Check that the university is NOT on the UGC Fake Universities list.',
      'For Private Universities, verify the State Legislature Act and confirm the campus is within its authorized state jurisdiction (off-campus centers require explicit approval).',
      'Verify the college has an active AISHE code on aishe.gov.in (needed for government scholarships and education loans).',
    ],
    official_portals: [
      { label: 'UGC Universities List', url: 'https://www.ugc.gov.in' },
      { label: 'AISHE Portal', url: 'https://aishe.gov.in' },
    ],
    red_flags: [
      'Claims like "Autonomous" without naming the degree-awarding university.',
      'Private university offering affiliated colleges or study centers outside its home state.',
    ],
  },
  {
    step_number: 2,
    title: 'Exact Course, Intake & Current-Batch Approval',
    why_critical: 'An institution may be approved for one course (e.g., B.Com or B.Pharm) while another course or newly added specialization is unapproved.',
    what_to_verify: [
      'Verify the exact degree nomenclature (e.g., B.Tech vs. B.Sc, 3-year vs. 5-year LL.B., B.Pharm vs. Pharm.D) is listed on the regulator/university portal.',
      'Verify the approval is active for the exact academic year your child is joining (approvals are renewed annually or periodically).',
      'Check the sanctioned seat intake so your child is not admitted into unapproved "excess" seats.',
    ],
    official_portals: [
      { label: 'AICTE Approved Institutes', url: 'https://facilities.aicte-india.org/dashboard/pages/angulardashboard.php' },
    ],
    red_flags: [
      'Brochure says "Applied for Approval", "Affiliation Under Process", or "Recognition Awaited".',
      'Admission offered via management/direct quota without required entrance exam counselling (e.g., NEET, JEE/State CET, CLAT, NATA).',
    ],
  },
  {
    step_number: 3,
    title: 'Quality, Accreditation & Mandatory Disclosure',
    why_critical: 'Accreditation and public disclosures reveal whether faculty, labs, and governance actually exist on the ground.',
    what_to_verify: [
      'Check NAAC accreditation grade and its validity/expiry date on naac.gov.in (many colleges advertise expired grades).',
      'Cross-check any claimed NIRF ranking directly on nirfindia.org by year and category.',
      'Inspect the college website\'s Mandatory Disclosure / AQAR for full-time faculty count, labs/hospital beds, and governing trust/society details.',
    ],
    official_portals: [
      { label: 'NAAC Portal', url: 'https://www.naac.gov.in' },
      { label: 'NIRF Rankings', url: 'https://www.nirfindia.org' },
    ],
    red_flags: [
      'Advertising an old NAAC grade without mentioning the cycle expiry year.',
      'No Mandatory Disclosure, faculty list, or trust/management details published on the website.',
    ],
  },
  {
    step_number: 4,
    title: 'Fee Structure, Refund Policy & Original Documents',
    why_critical: 'Prevents hidden charges, capitation fees, and loss of money or original certificates if your child gets a better seat elsewhere.',
    what_to_verify: [
      'Verify tuition and hostel/mess fees against the State Fee Regulatory Committee (FRC) or university-approved fee schedule.',
      'Get the written fee-refund policy before paying (UGC/AICTE mandate full/pro-rata refunds within notified withdrawal timelines).',
      'Confirm the college does NOT demand original 10th/12th marksheets or TC as "security" to block transfers.',
      'Pay fees only to the institution\'s official bank account with a GST/official receipt—never to agents or personal accounts.',
    ],
    official_portals: [
      { label: 'UGC Fee Refund Guidelines', url: 'https://www.ugc.gov.in' },
    ],
    red_flags: [
      'Demand for cash/capitation/donation without an official receipt.',
      'Refusal to return original certificates or "non-refundable" blanket clauses violating UGC norms.',
    ],
  },
  {
    step_number: 5,
    title: 'Placement Claims, Scholarships & Learning Mode',
    why_critical: 'Protects against inflated placement statistics and invalid online/distance degrees.',
    what_to_verify: [
      'Ask for batch-wise, audited placement records (median salary & percentage placed) rather than "highest package" posters.',
      'Verify scholarship eligibility (National Scholarship Portal / State portals) using the college\'s AISHE code.',
      'If enrolling in an Online or Distance (ODL) program, verify UGC-DEB approval for that exact course and session on deb.ugc.ac.in.',
    ],
    official_portals: [
      { label: 'UGC-DEB (ODL/Online)', url: 'https://deb.ugc.ac.in' },
      { label: 'National Scholarship Portal', url: 'https://scholarships.gov.in' },
    ],
    red_flags: [
      '100% placement guarantees in writing or "affiliated to foreign university" without UGC/AIU equivalence.',
      'Professional/clinical degrees (MBBS, B.Tech, B.Arch, B.Pharm, LL.B., Nursing) offered in distance/online mode.',
    ],
  },
];

const COURSE_VERIFICATION_GUIDES = [
  {
    code: 'UGC_GENERAL',
    stream: 'Arts, Science, Commerce & General Degrees',
    authority: 'UGC & Affiliating University',
    domain: 'ugc.gov.in',
    url: 'https://www.ugc.gov.in',
    courses: 'B.A., B.Sc., B.Com., BBA, BCA, B.Voc., M.A., M.Sc., M.Com.',
    what_to_verify: [
      'Affiliating university is UGC-recognized and not on the UGC Fake Universities list.',
      'College appears on the affiliating university\'s current-year affiliated colleges list for that exact degree.',
      'If Autonomous, verify valid UGC Autonomous status period and degree-awarding university tie-up.',
    ],
  },
  {
    code: 'AICTE',
    stream: 'Engineering, Management, MCA & Polytechnic',
    authority: 'All India Council for Technical Education (AICTE)',
    domain: 'aicte-india.org',
    url: 'https://facilities.aicte-india.org/dashboard/pages/angulardashboard.php',
    courses: 'B.E., B.Tech, M.Tech, MBA, PGDM, MCA, Polytechnic Diploma',
    what_to_verify: [
      'Current-year Extension of Approval (EoA) on AICTE\'s Approved Institutes portal (university-run departments are UGC-governed; affiliated/standalone & PGDM institutes require AICTE EoA).',
      'Exact branch/specialization (e.g., CSE, AI/ML, Data Science) and sanctioned intake match the EoA.',
      'For PGDM, verify AIU equivalence if MBA equivalence is needed for government jobs or PhD.',
    ],
  },
  {
    code: 'NMC',
    stream: 'Medical',
    authority: 'National Medical Commission (NMC)',
    domain: 'nmc.org.in',
    url: 'https://www.nmc.org.in',
    courses: 'MBBS, MD, MS, DM, M.Ch',
    what_to_verify: [
      'College and seat matrix appear on NMC\'s official Colleges & Courses list for the current academic year.',
      'Check whether seats are "Permitted" (new/annual renewal) or "Recognized", and confirm active renewal.',
      'Admission is strictly via NEET-UG/PG centralized counselling (MCC / State DME)—never direct/backdoor.',
    ],
  },
  {
    code: 'DCI',
    stream: 'Dental',
    authority: 'Dental Council of India (DCI)',
    domain: 'dciindia.gov.in',
    url: 'https://dciindia.gov.in',
    courses: 'BDS, MDS',
    what_to_verify: [
      'College and BDS/MDS course appear on DCI\'s active approved institutions list.',
      'Recognition/annual renewal status is valid for the joining batch.',
      'Admission is strictly through NEET-UG/MDS counselling.',
    ],
  },
  {
    code: 'AYUSH',
    stream: 'AYUSH (Ayurveda, Homeopathy, Unani, Siddha)',
    authority: 'NCISM / NCH',
    domain: 'ncismindia.org',
    url: 'https://ncismindia.org',
    courses: 'BAMS, BHMS, BUMS, BSMS, MD/MS (AYUSH)',
    what_to_verify: [
      'Active annual permission letter from NCISM (Ayurveda/Unani/Siddha) or NCH (nch.org.in for Homeopathy) for the current year.',
      'Attached teaching hospital is functional with required bed strength.',
      'Admission is strictly through NEET-UG AYUSH counselling (AACCC / State AYUSH).',
    ],
  },
  {
    code: 'INC',
    stream: 'Nursing & Allied Health',
    authority: 'Indian Nursing Council (INC) & State Nursing Council / NCAHP',
    domain: 'indiannursingcouncil.org',
    url: 'https://www.indiannursingcouncil.org',
    courses: 'B.Sc Nursing, GNM, ANM, M.Sc Nursing, BPT / Allied Health',
    what_to_verify: [
      'Both INC suitability list AND State Nursing Council recognition (required for state nurse registration & jobs).',
      'Parent/affiliated hospital tie-up for mandatory clinical postings.',
      'For Physiotherapy/Allied Health, check State Allied Health Council / NCAHP norms and university affiliation.',
    ],
  },
  {
    code: 'BCI',
    stream: 'Law',
    authority: 'Bar Council of India (BCI)',
    domain: 'barcouncilofindia.org',
    url: 'https://www.barcouncilofindia.org',
    courses: '3-year LL.B., 5-year Integrated LL.B. (BA/BBA/B.Com LL.B.), LL.M.',
    what_to_verify: [
      'College appears on BCI\'s current List of Approved Law Colleges.',
      'Specific program (3-year LL.B. vs. 5-year Integrated LL.B.) is explicitly approved.',
      'Approval validity period has not expired (expired BCI approval can block AIBE & advocate enrollment).',
    ],
  },
  {
    code: 'PCI',
    stream: 'Pharmacy',
    authority: 'Pharmacy Council of India (PCI)',
    domain: 'pci.nic.in',
    url: 'https://www.pci.nic.in',
    courses: 'D.Pharm, B.Pharm, Pharm.D, M.Pharm',
    what_to_verify: [
      'Institution AND each specific course (e.g., B.Pharm vs. Pharm.D vs. D.Pharm) appear on PCI\'s Approved Institutions portal.',
      'Approval is valid up to the current/joining academic session with sanctioned intake.',
      'Without PCI approval, graduates cannot register as a licensed Pharmacist.',
    ],
  },
  {
    code: 'COA',
    stream: 'Architecture',
    authority: 'Council of Architecture (COA)',
    domain: 'coa.gov.in',
    url: 'https://www.coa.gov.in',
    courses: 'B.Arch, M.Arch',
    what_to_verify: [
      'Active COA approval for the current academic year and sanctioned intake on coa.gov.in.',
      'Valid NATA / JEE Paper 2 score requirement is met for admission.',
      'COA approval is mandatory to register and practice as an Architect in India.',
    ],
  },
  {
    code: 'NCTE',
    stream: 'Teacher Education',
    authority: 'National Council for Teacher Education (NCTE)',
    domain: 'ncte.gov.in',
    url: 'https://ncte.gov.in',
    courses: 'B.Ed, D.El.Ed, M.Ed, B.P.Ed, Integrated B.A./B.Sc. B.Ed',
    what_to_verify: [
      'Active NCTE recognition order on ncte.gov.in (verify status is NOT withdrawn or kept in abeyance).',
      'Affiliating university or state SCERT/examining body approval is active for the current session.',
      'Required for eligibility in CTET, State TET, and government teacher recruitment.',
    ],
  },
  {
    code: 'ICAR',
    stream: 'Agriculture & Allied Sciences',
    authority: 'ICAR & State Agricultural University',
    domain: 'icar.org.in',
    url: 'https://icar.org.in',
    courses: 'B.Sc. (Hons.) Agriculture, Horticulture, Forestry, Fisheries',
    what_to_verify: [
      'State Agricultural University / UGC affiliation for the college.',
      'ICAR accreditation status (crucial for ICAR PG/JRF scholarships and several central/state agri jobs).',
    ],
  },
  {
    code: 'UGC_DEB',
    stream: 'Online & Distance Learning (ODL)',
    authority: 'UGC Distance Education Bureau (DEB)',
    domain: 'deb.ugc.ac.in',
    url: 'https://deb.ugc.ac.in',
    courses: 'Online/ODL B.A., B.Com., BBA, BCA, MBA, MCA, M.A., M.Sc.',
    what_to_verify: [
      'Both the University AND the specific Online/ODL programme are approved by UGC-DEB for the current academic session.',
      'Degree is NOT a prohibited practical/clinical course (MBBS, B.Tech, B.Arch, B.Pharm, LL.B., Nursing cannot be done via ODL/Online).',
    ],
  },
];

function detectStatutoryCouncils(college = {}) {
  const name = String(college.clean_name || college.raw_name || '').trim();
  const univ = String(college.university_name || '').trim();
  const combinedText = `${name} ${univ}`.trim();
  const nirfCats = new Set(
    (Array.isArray(college.nirf_entries) ? college.nirf_entries : [])
      .map((e) => String(e?.category || '').trim().toLowerCase())
      .filter(Boolean)
  );
  if (college.nirf_category) {
    nirfCats.add(String(college.nirf_category).trim().toLowerCase());
  }

  const matches = [];
  for (const council of STATUTORY_COUNCILS) {
    const matchedBy = [];
    if (council.nirf_categories.some((cat) => nirfCats.has(cat.toLowerCase()))) {
      matchedBy.push('nirf_category');
    }
    if (combinedText && council.name_patterns.some((re) => re.test(combinedText))) {
      matchedBy.push('institution_name');
    }
    if (matchedBy.length > 0) {
      matches.push({
        code: council.code,
        stream: council.stream,
        council_name: council.council_name,
        domain: council.domain,
        url: council.url,
        example_courses: council.example_courses,
        matched_by: matchedBy,
      });
    }
  }
  return matches;
}

const ADDITIONAL_AUTHORITY_PATTERNS = [
  {
    code: 'AICTE',
    nirf_categories: ['Engineering', 'Management', 'Innovation'],
    name_patterns: [
      /\bengineering\b/i,
      /\btechnology\b/i,
      /\btechnological\b/i,
      /\bpolytechnic\b/i,
      /\bmanagement\b/i,
      /\bbusiness\s+school\b/i,
      /\bmba\b/i,
      /\bpgdm\b/i,
      /\bmca\b/i,
      /\biit\b/i,
      /\bnit\b/i,
      /\biiit\b/i,
      /\biim\b/i,
    ],
  },
  {
    code: 'DCI',
    nirf_categories: ['Dental'],
    name_patterns: [/\bdental\b/i, /\bodontology\b/i, /\bbds\b/i, /\bmds\b/i],
  },
  {
    code: 'AYUSH',
    nirf_categories: [],
    name_patterns: [
      /\bayurved/i,
      /\bhomeopath/i,
      /\bhomoeopath/i,
      /\bunani\b/i,
      /\bsiddha\b/i,
      /\bayush\b/i,
      /\bbams\b/i,
      /\bbhms\b/i,
      /\bbums\b/i,
    ],
  },
  {
    code: 'INC',
    nirf_categories: [],
    name_patterns: [/\bnursing\b/i, /\bphysiotherapy\b/i, /\ballied\s+health\b/i, /\bparamedical\b/i],
  },
  {
    code: 'ICAR',
    nirf_categories: ['Agriculture and Allied Sectors'],
    name_patterns: [
      /\bagricultur/i,
      /\bhorticultur/i,
      /\bforestry\b/i,
      /\bveterinary\b/i,
      /\bfisheries\b/i,
      /\bicar\b/i,
    ],
  },
];

function detectAllCourseAuthorities(college = {}) {
  const name = String(college.clean_name || college.raw_name || '').trim();
  const univ = String(college.university_name || '').trim();
  const combinedText = `${name} ${univ}`.trim();
  const nirfCats = new Set(
    (Array.isArray(college.nirf_entries) ? college.nirf_entries : [])
      .map((e) => String(e?.category || '').trim().toLowerCase())
      .filter(Boolean)
  );
  if (college.nirf_category) {
    nirfCats.add(String(college.nirf_category).trim().toLowerCase());
  }

  const guideByCode = new Map(COURSE_VERIFICATION_GUIDES.map((g) => [g.code, g]));
  const matchedCodes = new Map();

  for (const council of STATUTORY_COUNCILS) {
    const matchedBy = [];
    if (council.nirf_categories.some((cat) => nirfCats.has(cat.toLowerCase()))) matchedBy.push('nirf_category');
    if (combinedText && council.name_patterns.some((re) => re.test(combinedText))) matchedBy.push('institution_name');
    if (matchedBy.length > 0) matchedCodes.set(council.code, matchedBy);
  }

  for (const auth of ADDITIONAL_AUTHORITY_PATTERNS) {
    const matchedBy = [];
    if (auth.nirf_categories.some((cat) => nirfCats.has(cat.toLowerCase()))) matchedBy.push('nirf_category');
    if (combinedText && auth.name_patterns.some((re) => re.test(combinedText))) matchedBy.push('institution_name');
    if (matchedBy.length > 0 && !matchedCodes.has(auth.code)) matchedCodes.set(auth.code, matchedBy);
  }

  // Always include UGC_GENERAL if no specific professional council matched, or if it's a general/university/arts/science/commerce college
  if (
    matchedCodes.size === 0 ||
    /\b(arts|science|commerce|degree|university|mahavidyalaya|college)\b/i.test(name) ||
    nirfCats.has('colleges') ||
    nirfCats.has('overall') ||
    nirfCats.has('university')
  ) {
    if (!matchedCodes.has('UGC_GENERAL')) {
      matchedCodes.set('UGC_GENERAL', matchedCodes.size === 0 ? ['default_general'] : ['institution_name']);
    }
  }

  return [...matchedCodes.entries()]
    .map(([code, matched_by]) => {
      const guide = guideByCode.get(code);
      return guide ? { ...guide, matched_by } : null;
    })
    .filter(Boolean);
}

function buildCollegeParentReport(college = {}, details = {}) {
  const governance = details.governance || null;
  const documents = Array.isArray(details.documents) ? details.documents : [];
  const councilApprovals = Array.isArray(details.councilApprovals) ? details.councilApprovals : [];
  const nirfEntries = Array.isArray(details.nirfEntries) ? details.nirfEntries : (college.nirf_entries || []);
  const fakeUniversityMatch = details.fakeUniversityMatch || null;
  const syncMetadata = Array.isArray(details.syncMetadata) ? details.syncMetadata : [];

  const detectedAuthorities = detectAllCourseAuthorities({ ...college, nirf_entries: nirfEntries });
  const flaggedApprovals = councilApprovals.filter((a) =>
    /withdraw|unapproved|under process/i.test(a.approval_status || '')
  );
  const validApprovals = councilApprovals.filter((a) =>
    !/withdraw|unapproved|under process/i.test(a.approval_status || '')
  );

  // Step 1: Institution & University Recognition
  const hasAishe = Boolean(college.aishe_code);
  const hasUniv = Boolean(college.university_name);
  const hasStateAct = Boolean(governance && governance.state_act_name);
  const step1Findings = [];
  if (fakeUniversityMatch) {
    step1Findings.push(`WARNING: Matched UGC Fake Universities list (${fakeUniversityMatch.institution_name}).`);
  }
  if (hasAishe) step1Findings.push(`AISHE Code: ${college.aishe_code}`);
  if (hasUniv) step1Findings.push(`Affiliating/Parent University: ${college.university_name}`);
  const instType = college.institution_type || college.college_type || '';
  if (instType) step1Findings.push(`Type: ${instType}`);
  if (college.management) step1Findings.push(`Management: ${college.management}`);
  if (hasStateAct) step1Findings.push(`State Act: ${governance.state_act_name}`);
  const step1Status = fakeUniversityMatch
    ? 'WARNING'
    : hasAishe && (hasUniv || /university|ini/i.test(instType))
      ? 'VERIFIED'
      : 'ACTION_NEEDED';

  // Step 2: Exact Course, Intake & Current-Batch Approval
  const step2Findings = [];
  if (detectedAuthorities.length) {
    step2Findings.push(`Detected Authorities: ${detectedAuthorities.map((a) => a.code).join(', ')}`);
  }
  if (validApprovals.length) {
    step2Findings.push(`${validApprovals.length} cached approval record(s) found`);
  }
  if (flaggedApprovals.length) {
    step2Findings.push(
      `WARNING: ${flaggedApprovals.length} record(s) marked ${flaggedApprovals.map((a) => a.approval_status).join(', ')}`
    );
  }
  if (!councilApprovals.length) {
    step2Findings.push('No cached council/university course approval rows in Atlas yet — verify on the official portal(s) below.');
  }
  const step2Status = flaggedApprovals.length
    ? 'WARNING'
    : validApprovals.length > 0
      ? 'VERIFIED'
      : 'ACTION_NEEDED';

  // Step 3: Quality, Accreditation & Mandatory Disclosure
  const step3Findings = [];
  if (college.naac_grade) {
    step3Findings.push(
      `NAAC Grade ${college.naac_grade}${college.naac_cgpa ? ` (CGPA ${college.naac_cgpa})` : ''}${college.naac_cycle ? ` · Cycle ${college.naac_cycle}` : ''}${college.naac_declared ? ` · Declared ${college.naac_declared}` : ''}`
    );
  } else {
    step3Findings.push('NAAC grade not imported — check NAAC HEI Dashboard.');
  }
  if (nirfEntries.length) {
    step3Findings.push(
      `NIRF: ${nirfEntries.map((n) => `${n.category} (${n.year || 2025}): ${n.rank_band || '#' + n.rank}`).join('; ')}`
    );
  }
  if (governance && governance.trust_name) {
    step3Findings.push(`Trust/Society: ${governance.trust_name}${governance.trust_reg_no ? ` (Reg: ${governance.trust_reg_no})` : ''}`);
  }
  if (documents.length) {
    step3Findings.push(`${documents.length} governance document(s) indexed`);
  }
  const step3Status = college.naac_grade || nirfEntries.length || documents.length ? 'VERIFIED' : 'ACTION_NEEDED';

  // Step 4: Fee Structure, Refund Policy & Original Documents
  const step4Findings = [
    college.state ? `Check ${college.state} Fee Regulatory Committee / university fee schedule.` : 'Check State Fee Regulatory Committee / university fee schedule.',
    college.website ? `Official website: ${college.website}` : 'No official website recorded — confirm official domain before paying fees.',
    'Confirm written UGC/AICTE fee-refund policy and never surrender original 10th/12th certificates as security.',
  ];

  // Step 5: Placement Claims, Scholarships & Learning Mode
  const step5Findings = [
    hasAishe ? `AISHE ${college.aishe_code} supports NSP/State scholarship lookup.` : 'Verify AISHE code for scholarship eligibility.',
    'Ask for audited batch-wise placement records and verify UGC-DEB (deb.ugc.ac.in) if enrolling in Online/ODL mode.',
  ];

  const nirfRankUrl = (n) => {
    const catSlug = String(n?.category || 'Overall').replace(/\s+/g, '');
    return `https://www.nirfindia.org/Rankings/${n?.year || 2025}/${catSlug}Ranking.html`;
  };
  const syncMap = new Map(syncMetadata.map((s) => [s.portal_code, s.last_synced_at]));

  return {
    college: {
      aishe_code: college.aishe_code,
      clean_name: college.clean_name,
      university_name: college.university_name || null,
      state: college.state,
      district: college.district || null,
      management: college.management || null,
      institution_type: college.institution_type || college.college_type || null,
      website: college.website || null,
      naac_grade: college.naac_grade || null,
    },
    detected_authorities: detectedAuthorities,
    council_approvals: councilApprovals,
    fake_university_flag: fakeUniversityMatch,
    sync_metadata: syncMetadata,
    automated_steps: [
      {
        step_number: 1,
        title: UNIVERSAL_VERIFICATION_STEPS[0].title,
        status: step1Status,
        findings: step1Findings,
        portals: UNIVERSAL_VERIFICATION_STEPS[0].official_portals,
        proof: {
          source: fakeUniversityMatch ? 'UGC Fake Universities' : 'AISHE Directory',
          url: fakeUniversityMatch?.source_url || 'https://dashboard.aishe.gov.in/hedirectory/#/hedirectory',
          verified_at: fakeUniversityMatch?.updated_at || syncMap.get('UGC_FAKE') || college.updated_at || null,
        },
      },
      {
        step_number: 2,
        title: UNIVERSAL_VERIFICATION_STEPS[1].title,
        status: step2Status,
        findings: step2Findings,
        portals: detectedAuthorities.map((a) => ({ label: `${a.stream} (${a.domain})`, url: a.url })),
        proof: validApprovals[0] || flaggedApprovals[0]
          ? {
              source: (flaggedApprovals[0] || validApprovals[0]).source_type || 'LIVE_SYNC',
              url: (flaggedApprovals[0] || validApprovals[0]).source_url || detectedAuthorities[0]?.url || null,
              verified_at: (flaggedApprovals[0] || validApprovals[0]).verified_at || null,
            }
          : null,
      },
      {
        step_number: 3,
        title: UNIVERSAL_VERIFICATION_STEPS[2].title,
        status: step3Status,
        findings: step3Findings,
        portals: UNIVERSAL_VERIFICATION_STEPS[2].official_portals,
        proof: nirfEntries[0] || documents[0] || college.naac_grade
          ? {
              source: nirfEntries[0] ? `NIRF ${nirfEntries[0].year} ${nirfEntries[0].category}` : documents[0] ? documents[0].doc_type : 'NAAC Import',
              url: nirfEntries[0] ? nirfRankUrl(nirfEntries[0]) : documents[0]?.doc_url || 'https://naac.gov.in/index.php/en/2-uncategorised/32-accreditation-status',
              pdf_url: nirfEntries[0]?.pdf_url || documents[0]?.doc_url || null,
              verified_at: documents[0]?.fetched_at || college.updated_at || null,
            }
          : null,
      },
      {
        step_number: 4,
        title: UNIVERSAL_VERIFICATION_STEPS[3].title,
        status: 'PARENT_CHECK',
        findings: step4Findings,
        portals: UNIVERSAL_VERIFICATION_STEPS[3].official_portals,
        proof: null,
      },
      {
        step_number: 5,
        title: UNIVERSAL_VERIFICATION_STEPS[4].title,
        status: 'PARENT_CHECK',
        findings: step5Findings,
        portals: UNIVERSAL_VERIFICATION_STEPS[4].official_portals,
        proof: null,
      },
    ],
  };
}

module.exports = {
  STATUTORY_COUNCILS: STATUTORY_COUNCILS.map(({ name_patterns, nirf_categories, ...rest }) => rest),
  PARENT_VERIFICATION_RULE,
  UNIVERSAL_VERIFICATION_STEPS,
  COURSE_VERIFICATION_GUIDES,
  detectStatutoryCouncils,
  detectAllCourseAuthorities,
  buildCollegeParentReport,
};
