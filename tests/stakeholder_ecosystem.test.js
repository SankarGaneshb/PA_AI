const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DATA_SOURCES_GUIDE,
  STAKEHOLDER_PERSONAS,
  buildStakeholderReport,
} = require('../src/core/stakeholder_ecosystem');

test('DATA_SOURCES_GUIDE covers all 22 sources and STAKEHOLDER_PERSONAS covers all 17+ roles', () => {
  assert.equal(DATA_SOURCES_GUIDE.length, 22);
  for (const s of DATA_SOURCES_GUIDE) {
    assert.ok(s.code && s.name && s.category && s.pipeline);
    assert.ok(Array.isArray(s.valuable_fields) && s.valuable_fields.length >= 2);
    assert.ok(Array.isArray(s.how_to_check_steps) && s.how_to_check_steps.length >= 2);
  }
  assert.equal(STAKEHOLDER_PERSONAS.length, 5);
  const allRoles = STAKEHOLDER_PERSONAS.flatMap((p) => p.roles);
  for (const expected of [
    'Parents', 'Students', 'Alumni',
    'Teachers / Faculty', 'Mentors', 'Placement Officers', 'Librarian',
    "Registrar's Office", 'Controller of Examinations (CoE)', 'Admin Staff',
    'HR (Educational Sector)', 'Facilities & Facilities Management Team',
    'Internal Complaints Committee (ICC)', 'Campus Security',
    'Principal', 'Dean', 'President / Management / Trustees',
  ]) {
    assert.ok(allRoles.includes(expected), `Missing role: ${expected}`);
  }
});

test('buildStakeholderReport aggregates NIRF, NAAC, governance, and fake flags per persona', () => {
  const report = buildStakeholderReport(
    {
      aishe_code: 'U-0456',
      clean_name: 'Indian Institute of Technology Madras',
      university_name: 'Indian Institute of Technology Madras',
      state: 'Tamil Nadu',
      district: 'Chennai',
      management: 'Central Government',
      naac_grade: 'A++',
      lat: 12.9915,
      lng: 80.2337,
      geocode_source: 'google',
      confidence: 0.98,
      updated_at: '2026-12-30T18:00:00Z',
    },
    {
      nirfEntries: [{ category: 'Engineering', year: 2025, rank: 1, score: 89.7, pdf_url: 'https://www.nirfindia.org/example.pdf' }],
      governance: { entity_name: 'IIT Madras Board', entity_type: 'Statutory', tax_exempt_12a: 'Yes', verified_status: 'verified', updated_at: '2026-12-30T18:00:00Z' },
      documents: [{ doc_type: 'NAAC_SSR', fetch_status: 'parsed', doc_url: 'https://iitm.ac.in/ssr.pdf', fetched_at: '2026-12-30T18:00:00Z' }],
      councilApprovals: [{ council_code: 'AICTE', course_name: 'B.Tech', approval_status: 'Approved', verified_at: '2026-12-30T18:00:00Z' }],
    }
  );

  assert.equal(report.personas.length, 5);
  const byId = Object.fromEntries(report.personas.map((p) => [p.id, p]));
  assert.equal(byId.students_parents_alumni.insights.status, 'PARTIAL');
  assert.ok(byId.students_parents_alumni.insights.source_checks.some((c) => c.source === 'NSP_SCHOLARSHIP' && c.status === 'MANUAL_CHECK'));
  assert.ok(byId.students_parents_alumni.insights.source_checks.some((c) => c.source === 'NAAC' && c.status === 'VERIFIED'));
  assert.equal(byId.academic_career.insights.status, 'PARTIAL');
  assert.equal(byId.registrar_coe_admin.insights.status, 'PARTIAL');
  assert.equal(byId.hr_facilities_safety.insights.status, 'PARTIAL');
  assert.equal(byId.executive_leadership.insights.status, 'PARTIAL');
  assert.ok(byId.academic_career.insights.links.some((l) => l.url.includes('EngineeringRanking.html')));
  assert.ok(byId.academic_career.insights.links.some((l) => l.url.includes('nirfindia.org/example.pdf')));
  for (const p of report.personas) {
    assert.ok(Array.isArray(p.insights.source_checks) && p.insights.source_checks.length >= 3);
    assert.ok(p.insights.proof && p.insights.proof.source && p.insights.proof.verified_at, `Missing proof/timestamp for ${p.id}`);
  }
});
