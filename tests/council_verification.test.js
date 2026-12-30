const test = require('node:test');
const assert = require('node:assert/strict');

const {
  STATUTORY_COUNCILS,
  PARENT_VERIFICATION_RULE,
  UNIVERSAL_VERIFICATION_STEPS,
  COURSE_VERIFICATION_GUIDES,
  detectStatutoryCouncils,
  detectAllCourseAuthorities,
  buildCollegeParentReport,
} = require('../src/core/council_verification');

test('STATUTORY_COUNCILS, PARENT_VERIFICATION_RULE, universal steps, and all-course guides are complete', () => {
  assert.equal(STATUTORY_COUNCILS.length, 5);
  assert.deepEqual(
    STATUTORY_COUNCILS.map((c) => c.domain),
    ['nmc.org.in', 'barcouncilofindia.org', 'pci.nic.in', 'coa.gov.in', 'ncte.gov.in']
  );
  assert.equal(PARENT_VERIFICATION_RULE.title, 'Quick Verification Rule for Parents');
  assert.ok(PARENT_VERIFICATION_RULE.warning.includes('Applied for Approval'));
  assert.ok(PARENT_VERIFICATION_RULE.warning.includes('Under Process'));
  assert.equal(PARENT_VERIFICATION_RULE.checklist.length, 3);

  assert.ok(UNIVERSAL_VERIFICATION_STEPS.length >= 5);
  for (const step of UNIVERSAL_VERIFICATION_STEPS) {
    assert.ok(step.title && step.why_critical);
    assert.ok(Array.isArray(step.what_to_verify) && step.what_to_verify.length >= 3);
    assert.ok(Array.isArray(step.red_flags) && step.red_flags.length >= 1);
  }

  assert.ok(COURSE_VERIFICATION_GUIDES.length >= 10);
  const codes = new Set(COURSE_VERIFICATION_GUIDES.map((g) => g.code));
  for (const expected of ['UGC_GENERAL', 'AICTE', 'NMC', 'DCI', 'AYUSH', 'INC', 'BCI', 'PCI', 'COA', 'NCTE', 'ICAR', 'UGC_DEB']) {
    assert.ok(codes.has(expected), `Missing course guide for ${expected}`);
  }
  for (const guide of COURSE_VERIFICATION_GUIDES) {
    assert.ok(guide.stream && guide.authority && guide.url && guide.courses);
    assert.ok(Array.isArray(guide.what_to_verify) && guide.what_to_verify.length >= 2);
  }
});

test('detectStatutoryCouncils matches Medical, Law, Pharmacy, Architecture, and Teacher Education colleges', () => {
  const med = detectStatutoryCouncils({ clean_name: 'Goa Medical College', university_name: 'Goa University' });
  assert.deepEqual(med.map((m) => m.code), ['NMC']);

  const law = detectStatutoryCouncils({ clean_name: 'V.M. Salgaocar College of Law' });
  assert.deepEqual(law.map((m) => m.code), ['BCI']);

  const pharm = detectStatutoryCouncils({ clean_name: 'Goa College of Pharmacy' });
  assert.deepEqual(pharm.map((m) => m.code), ['PCI']);

  const arch = detectStatutoryCouncils({ clean_name: 'Goa College of Architecture' });
  assert.deepEqual(arch.map((m) => m.code), ['COA']);

  const bed = detectStatutoryCouncils({ clean_name: 'Nirmala Institute of Education (B.Ed)' });
  assert.deepEqual(bed.map((m) => m.code), ['NCTE']);

  const nirfLaw = detectStatutoryCouncils({
    clean_name: 'National Institute of Advanced Studies',
    nirf_entries: [{ category: 'Law', rank: 12 }],
  });
  assert.deepEqual(nirfLaw.map((m) => m.code), ['BCI']);
  assert.ok(nirfLaw[0].matched_by.includes('nirf_category'));

  const general = detectStatutoryCouncils({ clean_name: 'Dhempe College of Arts and Science' });
  assert.deepEqual(general, []);
});

test('detectAllCourseAuthorities and buildCollegeParentReport automate 5-step checks for pinned colleges', () => {
  const engAuths = detectAllCourseAuthorities({
    clean_name: 'Goa College of Engineering',
    university_name: 'Goa University',
    nirf_entries: [{ category: 'Engineering', rank: 120 }],
  });
  assert.ok(engAuths.some((a) => a.code === 'AICTE'));

  const genAuths = detectAllCourseAuthorities({
    clean_name: 'Dhempe College of Arts and Science',
    university_name: 'Goa University',
  });
  assert.deepEqual(genAuths.map((a) => a.code), ['UGC_GENERAL']);

  const report = buildCollegeParentReport(
    {
      aishe_code: 'C-9001',
      clean_name: 'Test Medical College',
      university_name: 'Goa University',
      state: 'Goa',
      district: 'North Goa',
      naac_grade: 'A',
    },
    {
      councilApprovals: [{ council_code: 'NMC', course_name: 'MBBS', approval_status: 'Under Process' }],
      nirfEntries: [{ category: 'Medical', year: 2025, rank: 40 }],
    }
  );
  assert.equal(report.automated_steps.length, 5);
  assert.equal(report.automated_steps[0].status, 'VERIFIED');
  assert.equal(report.automated_steps[1].status, 'WARNING');
  assert.equal(report.automated_steps[2].status, 'VERIFIED');
  assert.ok(report.detected_authorities.some((a) => a.code === 'NMC'));
});
