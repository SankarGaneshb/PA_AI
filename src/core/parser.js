/**
 * Parse AISHE college names:
 * - Strips leading numeric/code prefixes (e.g. "100001-", "061-")
 * - Extracts 6-digit Indian PIN codes if present
 * - Splits embedded trailing address segments from the college name
 * - Expands abbreviations/initials and scores distinctive tokens
 */

const ADDRESS_MARKERS = /\b(TAL\.?|TALUKA|DIST\.?|DISTRICT|TEHSIL|PIN\s*[-:]?\s*\d{6}|ROAD|MARG|NAGAR|PURAM|VILLAGE|POST|VIA|BLOCK|SECTOR|PHASE|CROSS|MAIN|LAYOUT|EXTENSION|COLONY)\b/i;

const GENERIC_TOKENS = new Set([
  'college', 'institute', 'institution', 'school', 'academy', 'centre', 'center',
  'arts', 'science', 'sience', 'commerce', 'management', 'engineering', 'technology',
  'education', 'educational', 'degree', 'first', 'grade', 'mahavidyalaya', 'vidyalaya',
  'university', 'society', 'trust', 'association', 'foundation', 'rural', 'urban',
  'women', 'womens', 'mens', 'govt', 'government', 'public', 'private', 'aided',
  'karnataka', 'maharashtra', 'india', 'belagavi', 'bengaluru', 'ballari', 'mysuru',
]);

const CITY_ALIASES = [
  [/\bbelgaum\b/gi, 'Belagavi'],
  [/\bbangalore\b/gi, 'Bengaluru'],
  [/\bbellary\b/gi, 'Ballari'],
  [/\bmysore\b/gi, 'Mysuru'],
  [/\bgulbarga\b/gi, 'Kalaburagi'],
  [/\bmangalore\b/gi, 'Mangaluru'],
  [/\bhubli\b/gi, 'Hubballi'],
  [/\bshimoga\b/gi, 'Shivamogga'],
  [/\btumkur\b/gi, 'Tumakuru'],
  [/\bbagalkot\b/gi, 'Bagalkote'],
];

function normalizeCityAlias(text) {
  let out = String(text || '');
  for (const [re, rep] of CITY_ALIASES) {
    out = out.replace(re, rep);
  }
  return out;
}

function expandCollegeName(name) {
  let s = String(name || '').replace(/\s+/g, ' ').trim();
  // Collapse spaced or dotted single-letter initials: "A M C" / "A.M.C." -> "AMC"
  s = s.replace(/\b[A-Za-z](?:[\s.]+\s*[A-Za-z]\b\.?){1,5}/g, (m) =>
    m.replace(/[\s.]+/g, '')
  );
  // Expand common Indian college abbreviations
  s = s
    .replace(/\bGFGC\b/gi, 'Government First Grade College')
    .replace(/\bGOVT\.?\b/gi, 'Government')
    .replace(/\bPU\b/gi, 'Pre University')
    .replace(/\bMGMT\.?\b/gi, 'Management')
    .replace(/\bENGG\.?\b/gi, 'Engineering')
    .replace(/\bTECH\.?\b/gi, 'Technology')
    .replace(/\bINST\.?\b/gi, 'Institute')
    .replace(/\bINSTITUTION\b/gi, 'Institute')
    .replace(/\bEDN\.?\b/gi, 'Education')
    .replace(/\bEDU\.?\b/gi, 'Education')
    .replace(/\bSCI\.?\b/gi, 'Science')
    .replace(/\bSIENCE\b/gi, 'Science')
    .replace(/\bCOMM\.?\b/gi, 'Commerce');
  return normalizeCityAlias(s).replace(/\s+/g, ' ').trim();
}

const TRUST_ORG_WORDS = '(?:Trust|Societ(?:y|ies)|Mandal(?:i|ss)?|Sansth(?:a|e|an)|Samsth(?:a|e)|Samit(?:i|hi)|Sangh(?:a)?|Pratishthan(?:a)?|Parishad|Association(?:s)?|Foundation(?:s)?)';
const TRUST_PREFIX_RE = new RegExp(
  `^(.{3,90}?\\b${TRUST_ORG_WORDS}(?:['’]?s{1,2})?(?:\\s+Sanchalit)?)\\s+(.{4,})$`,
  'i'
);

/**
 * Extracts a leading Trust/Society/Mandal/Sansthe prefix from an AISHE college name.
 * Safety guard: only uses the stripped campusName if it retains >= 1 distinctive (non-generic) token.
 */
function extractTrustPrefix(name) {
  const full = String(name || '').replace(/\s+/g, ' ').trim();
  const m = full.match(TRUST_PREFIX_RE);
  if (!m) return { trustName: '', campusName: full };
  const trustName = m[1].trim();
  const remainder = m[2].trim();
  const remTokens = normalizeForDedup(remainder).split(' ').filter((t) => t.length > 1);
  const hasDistinctive = remTokens.some((t) => !GENERIC_TOKENS.has(t));
  if (!hasDistinctive) {
    return { trustName, campusName: full };
  }
  return { trustName, campusName: remainder };
}

function parseCollegeName(rawName, district = '', state = '') {
  let text = String(rawName || '').replace(/\s+/g, ' ').trim();
  // Strip leading AISHE/affiliation numeric prefix like "100001-" or "061 - "
  text = text.replace(/^\d{2,7}\s*[-–:]\s*/, '').trim();

  // Extract 6-digit Indian PIN code if present
  let pincode = null;
  const pinMatch = text.match(/\b([1-9]\d{5})\b/);
  if (pinMatch) {
    pincode = pinMatch[1];
  }

  let cleanName = text;
  let extractedAddress = '';

  const parts = text.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1) {
    const nameParts = [parts[0]];
    const addrParts = [];
    let inAddress = false;
    for (let i = 1; i < parts.length; i++) {
      const part = parts[i];
      const looksLikeCollege = /\b(COLLEGE|INSTITUTE|ACADEMY|SCHOOL|MAHAVIDYALAYA|VIDYALAYA|UNIVERSITY|POLYTECHNIC|CENTRE|CENTER|ENGINEERING|PHARMACY|LAW|EDUCATION|ARTS|SCIENCE|COMMERCE|MANAGEMENT|MEDICAL|DENTAL|NURSING|AYURVEDIC)\b/i.test(part);
      const looksLikePlace =
        ADDRESS_MARKERS.test(part) ||
        (district && part.toLowerCase().includes(district.toLowerCase())) ||
        (state && part.toLowerCase().includes(state.toLowerCase())) ||
        part.split(' ').length <= 3;

      if (!inAddress && looksLikeCollege && !ADDRESS_MARKERS.test(part)) {
        nameParts.push(part);
      } else if (looksLikePlace || inAddress) {
        inAddress = true;
        addrParts.push(part);
      } else {
        nameParts.push(part);
      }
    }
    cleanName = nameParts.join(', ').replace(/\.+$/, '').trim();
    extractedAddress = addrParts.join(', ').replace(/\.+$/, '').trim();
  }

  const normalizedKey = normalizeForDedup(cleanName);
  return { cleanName, extractedAddress, pincode, normalizedKey };
}

function normalizeForDedup(name) {
  return expandCollegeName(name)
    .toLowerCase()
    .replace(/['’`".,()\-/&]/g, ' ')
    .replace(/\b(the|of|and|for|in|at|to|s|shri|smt|dr|late|govt|government)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Weighted token similarity:
 * - Generic academic words carry 0.25 weight
 * - Distinctive proper-noun tokens carry 1.0 weight
 * - If expected name has distinctive tokens and ZERO match target, cap at 0.20
 */
function tokenSimilarity(a, b) {
  const tokA = [...new Set(normalizeForDedup(a).split(' ').filter((t) => t.length > 1))];
  const tokB = new Set(normalizeForDedup(b).split(' ').filter((t) => t.length > 1));
  if (tokA.length === 0 || tokB.size === 0) return 0;

  let totalWeight = 0;
  let matchedWeight = 0;
  let distinctiveCount = 0;
  let distinctiveMatched = 0;

  for (const t of tokA) {
    const isGeneric = GENERIC_TOKENS.has(t);
    const w = isGeneric ? 0.25 : 1.0;
    totalWeight += w;
    if (!isGeneric) distinctiveCount++;
    if (tokB.has(t)) {
      matchedWeight += w;
      if (!isGeneric) distinctiveMatched++;
    }
  }

  if (distinctiveCount > 0 && distinctiveMatched === 0) {
    return 0.2;
  }
  return totalWeight > 0 ? matchedWeight / totalWeight : 0;
}

const DISTRICT_ALIAS_MAP = {
  'bengaluru urban': ['bengaluru', 'bangalore'],
  'bengaluru rural': ['bengaluru', 'bangalore', 'devanahalli', 'doddaballapura', 'nelamangala', 'hoskote'],
  'bengaluru south': ['bengaluru', 'bangalore', 'ramanagara', 'kanakapura', 'channapatna', 'magadi'],
  belagavi: ['belagavi', 'belgaum'],
  ballari: ['ballari', 'bellary'],
  vijayanagara: ['vijayanagara', 'hospet', 'hosapete', 'ballari', 'bellary'],
  kalaburagi: ['kalaburagi', 'gulbarga'],
  mysuru: ['mysuru', 'mysore'],
  mangaluru: ['mangaluru', 'mangalore', 'dakshina kannada'],
  'dakshina kannada': ['dakshina kannada', 'mangaluru', 'mangalore'],
  'uttara kannada': ['uttara kannada', 'karwar', 'sirsi', 'kumta'],
  hubballi: ['hubballi', 'hubli', 'dharwad'],
  dharwad: ['dharwad', 'hubballi', 'hubli'],
  shivamogga: ['shivamogga', 'shimoga'],
  tumakuru: ['tumakuru', 'tumkur'],
  bagalkote: ['bagalkote', 'bagalkot', 'jamkhandi', 'mudhol', 'badami', 'ilkal', 'hunagund'],
  vijayapura: ['vijayapura', 'bijapur'],
};

/**
 * Checks whether a geocoded formattedAddress matches the college's expected district or extracted city/town.
 */
function matchesDistrictOrCity(formattedAddress, district = '', extractedAddress = '') {
  const addr = normalizeCityAlias(String(formattedAddress || '')).toLowerCase();
  if (!addr) return false;
  const distLower = String(district || '').trim().toLowerCase();
  const candidates = new Set();
  if (distLower) {
    candidates.add(distLower);
    candidates.add(normalizeCityAlias(distLower).toLowerCase());
    if (DISTRICT_ALIAS_MAP[distLower]) {
      for (const a of DISTRICT_ALIAS_MAP[distLower]) candidates.add(a);
    }
  }
  if (extractedAddress) {
    for (const part of String(extractedAddress).split(',')) {
      const p = normalizeCityAlias(part).trim().toLowerCase();
      if (p.length >= 3 && !/^(tal|dist|taluka|district|karnataka|india)$/.test(p)) {
        candidates.add(p);
      }
    }
  }
  for (const c of candidates) {
    if (c && addr.includes(c)) return true;
  }
  return false;
}

const TIER1_CAPITAL_CITIES = new Set([
  // Metros & Tier-1
  'bengaluru', 'bangalore', 'bengaluru urban', 'mumbai', 'mumbai suburban', 'thane', 'navi mumbai',
  'delhi', 'new delhi', 'central delhi', 'north delhi', 'south delhi', 'east delhi', 'west delhi',
  'chennai', 'hyderabad', 'rangareddy', 'medchal malkajgiri', 'kolkata', 'pune', 'ahmedabad',
  'surat', 'jaipur', 'lucknow', 'kanpur', 'nagpur', 'indore', 'visakhapatnam', 'coimbatore', 'kochi', 'ernakulam',
  // State / UT Capitals
  'amaravati', 'guntur', 'itanagar', 'papum pare', 'dispur', 'kamrup metropolitan', 'guwahati',
  'patna', 'raipur', 'panaji', 'north goa', 'gandhinagar', 'chandigarh', 'shimla', 'ranchi',
  'thiruvananthapuram', 'bhopal', 'imphal', 'shillong', 'east khasi hills', 'aizawl', 'kohima',
  'bhubaneswar', 'khordha', 'puducherry', 'gangtok', 'agartala', 'west tripura', 'dehradun',
  'srinagar', 'jammu', 'leh', 'port blair', 'south andaman', 'kavaratti', 'silvassa', 'daman',
]);

function isTier1OrCapital(district = '', extractedAddress = '') {
  const d = normalizeCityAlias(String(district || '')).toLowerCase().trim();
  const a = normalizeCityAlias(String(extractedAddress || '')).toLowerCase();
  if (TIER1_CAPITAL_CITIES.has(d)) return true;
  for (const c of TIER1_CAPITAL_CITIES) {
    if (d.includes(c) || (a && a.includes(c))) return true;
  }
  return false;
}

module.exports = {
  parseCollegeName,
  normalizeForDedup,
  tokenSimilarity,
  expandCollegeName,
  normalizeCityAlias,
  extractTrustPrefix,
  matchesDistrictOrCity,
  isTier1OrCapital,
};
