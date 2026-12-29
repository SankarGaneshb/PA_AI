const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseCollegeName,
  normalizeForDedup,
  expandCollegeName,
  tokenSimilarity,
  extractTrustPrefix,
  matchesDistrictOrCity,
  isTier1OrCapital,
} = require('../src/core/parser');

test('expandCollegeName collapses spaced initials and expands abbreviations', () => {
  assert.equal(expandCollegeName('A M C Engineering College, BANGALORE'), 'AMC Engineering College, Bengaluru');
  assert.ok(expandCollegeName('Angadi Institute of Technology & Mgmt').includes('Management'));
});

test('tokenSimilarity promotes genuine abbreviation matches and rejects false positives', () => {
  const angadiSim = tokenSimilarity(
    'Angadi Institute of Technology & Mgmt',
    'Angadi Institution of Technology And Management, Savagaon Road, Belagavi, Karnataka'
  );
  assert.ok(angadiSim >= 0.75);

  const gogteFalseSim = tokenSimilarity(
    'ANGADI COLLEGE OF COMMERCE & SIENCE',
    'Gogte College of Commerce, GSS Gogte College Road, Belagavi, Karnataka'
  );
  assert.ok(gogteFalseSim < 0.5);
});

test('extractTrustPrefix separates trust/society/mandal/sansthe prefixes safely', () => {
  const c1 = extractTrustPrefix('Dempo Charities Trust Dhempe College of Arts & Science Miramar');
  assert.equal(c1.trustName, 'Dempo Charities Trust');
  assert.equal(c1.campusName, 'Dhempe College of Arts & Science Miramar');

  const c2 = extractTrustPrefix('Devi Sharvani Education Societys V.M. Salgaocar College of Law Miramar Panaji');
  assert.equal(c2.trustName, 'Devi Sharvani Education Societys');
  assert.equal(c2.campusName, 'V.M. Salgaocar College of Law Miramar Panaji');

  const c3 = extractTrustPrefix('Dnyan Prabodhini Mandal’s SHREE MALLIKARJUN & Shri. Chetan Manju Desai College');
  assert.equal(c3.trustName, 'Dnyan Prabodhini Mandal’s');
  assert.equal(c3.campusName, 'SHREE MALLIKARJUN & Shri. Chetan Manju Desai College');

  const c4 = extractTrustPrefix('C L E SOCIETYS COLLEGE OF EDUCATION');
  assert.equal(c4.campusName, 'C L E SOCIETYS COLLEGE OF EDUCATION');

  const c5 = extractTrustPrefix('SHIVASHAKTI EDUCATION SANSTHE BASAVESHWARA ARTS COLLEGE');
  assert.equal(c5.trustName, 'SHIVASHAKTI EDUCATION SANSTHE');
  assert.equal(c5.campusName, 'BASAVESHWARA ARTS COLLEGE');
});

test('matchesDistrictOrCity validates district, city aliases, and rejects wrong-city matches', () => {
  assert.equal(matchesDistrictOrCity('Bengaluru, Karnataka', 'Chitradurga', ''), false);
  assert.equal(matchesDistrictOrCity('Savagaon Road, Belagavi, Karnataka', 'Belagavi', 'BELGAUM'), true);
  assert.equal(matchesDistrictOrCity('Bagalkot, Karnataka', 'Bagalkote', ''), true);
  assert.equal(matchesDistrictOrCity('Bannerghatta Road, Bangalore, Karnataka', 'Bengaluru Urban', ''), true);
});

test('isTier1OrCapital identifies state capitals, metros, and Tier-1 cities', () => {
  assert.equal(isTier1OrCapital('Bengaluru Urban', ''), true);
  assert.equal(isTier1OrCapital('North Goa', ''), true);
  assert.equal(isTier1OrCapital('Pune', ''), true);
  assert.equal(isTier1OrCapital('Bagalkote', ''), false);
  assert.equal(isTier1OrCapital('', 'MG Road, Mumbai'), true);
});

test('parseCollegeName strips leading codes, extracts PIN, and splits trailing address', () => {
  const p1 = parseCollegeName('100001 - St. Xavier College, Mapusa, North Goa, PIN 403507', 'North Goa', 'Goa');
  assert.equal(p1.cleanName, 'St. Xavier College');
  assert.equal(p1.extractedAddress, 'Mapusa, North Goa, PIN 403507');
  assert.equal(p1.pincode, '403507');
  assert.ok(p1.normalizedKey.includes('xavier'));

  const p2 = parseCollegeName('061: Gogte Institute of Technology, Belagavi', 'Belagavi', 'Karnataka');
  assert.equal(p2.cleanName, 'Gogte Institute of Technology');
  assert.equal(p2.extractedAddress, 'Belagavi');
  assert.equal(p2.pincode, null);

  const p3 = parseCollegeName('KLE Society, Institute of Dental Sciences, Belagavi', 'Belagavi', 'Karnataka');
  assert.equal(p3.cleanName, 'KLE Society, Institute of Dental Sciences');
  assert.equal(p3.extractedAddress, 'Belagavi');

  const p4 = parseCollegeName('Single Name College');
  assert.equal(p4.cleanName, 'Single Name College');
  assert.equal(p4.extractedAddress, '');

  assert.equal(tokenSimilarity('', 'ABC'), 0);
  assert.equal(matchesDistrictOrCity('', 'Goa', ''), false);
  assert.equal(normalizeForDedup('Dr. S. R. Govt. College'), 'sr college');
});
