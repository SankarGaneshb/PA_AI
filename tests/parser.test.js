const test = require('node:test');
const assert = require('node:assert/strict');
const {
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
});
