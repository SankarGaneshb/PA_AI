const fs = require('node:fs');
const path = require('node:path');
const { getDb } = require('../core/db');
const { normalizeForDedup, tokenSimilarity } = require('../core/parser');

const TRIAGE_DIR = path.join(__dirname, '..', '..', 'exports', 'triage');
const CENTROID_RADIUS_KM = 0.15;
const AUTO_PROMOTE_CONF = 0.85;
const MEDIUM_CONF = 0.55;
const FUZZY_DUP_SIM = 0.92;

function haversineKm(lat1, lon1, lat2, lon2) {
  if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) return null;
  const R = 6371.0;
  const toRad = (d) => (d * Math.PI) / 180;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dphi = toRad(lat2 - lat1);
  const dlambda = toRad(lon2 - lon1);
  const a = Math.sin(dphi / 2) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(dlambda / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function csvEscape(val) {
  const s = String(val ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function runTriage({ state = null, exportCsv = false } = {}) {
  const db = getDb();
  const whereState = state ? `WHERE LOWER(c.state) = LOWER(?)` : '';
  const params = state ? [state] : [];

  const rows = db.prepare(`
    SELECT
      c.aishe_code, c.raw_name, c.clean_name, c.state, c.district, c.pincode,
      c.extracted_address, c.university_name, c.website,
      c.lat, c.lng, c.geocode_source, c.confidence, c.status, c.is_duplicate,
      dc.lat AS centroid_lat, dc.lng AS centroid_lng,
      (SELECT n.rank FROM nirf_rankings n WHERE n.matched_aishe_code = c.aishe_code ORDER BY n.year DESC, n.rank ASC LIMIT 1) AS nirf_rank,
      (SELECT a.grade FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code ORDER BY a.id DESC LIMIT 1) AS naac_grade
    FROM colleges c
    LEFT JOIN district_centroids dc
      ON LOWER(dc.state) = LOWER(c.state) AND LOWER(dc.district) = LOWER(c.district)
    ${whereState}
    ORDER BY c.state, c.district, c.confidence DESC, c.aishe_code ASC
  `).all(...params);

  // Group by (state, district) to detect fuzzy duplicates in addition to existing is_duplicate flags
  const byDist = new Map();
  for (const r of rows) {
    const key = `${(r.state || '').toLowerCase()}|${(r.district || '').toLowerCase()}`;
    if (!byDist.has(key)) byDist.set(key, []);
    byDist.get(key).push(r);
  }

  const fuzzyDupSet = new Set();
  for (const group of byDist.values()) {
    if (group.length < 2) continue;
    // Canonical order: highest confidence, NIRF ranked, NAAC graded, lowest aishe_code
    const ordered = [...group].sort((a, b) => {
      const confDiff = (b.confidence || 0) - (a.confidence || 0);
      if (confDiff !== 0) return confDiff;
      const nirfDiff = (b.nirf_rank ? 1 : 0) - (a.nirf_rank ? 1 : 0);
      if (nirfDiff !== 0) return nirfDiff;
      const naacDiff = (b.naac_grade ? 1 : 0) - (a.naac_grade ? 1 : 0);
      if (naacDiff !== 0) return naacDiff;
      return a.aishe_code.localeCompare(b.aishe_code);
    });
    const canonicals = [];
    for (const r of ordered) {
      const nm = normalizeForDedup(r.clean_name);
      if (!nm || nm.length < 4) continue;
      const addrA = (r.extracted_address || '').toLowerCase().trim();
      const siteA = (r.website || '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/.*$/, '').trim();

      const matchedCanon = canonicals.find((c) => {
        // Symmetric token similarity >= 0.92
        const sim = Math.min(tokenSimilarity(nm, c.nm), tokenSimilarity(c.nm, nm));
        if (sim < FUZZY_DUP_SIM) return false;
        // Never mark duplicate if different towns/addresses or different websites
        if (addrA && c.addr && addrA !== c.addr && !addrA.includes(c.addr) && !c.addr.includes(addrA)) return false;
        if (siteA && c.site && siteA !== '-' && c.site !== '-' && siteA !== c.site) return false;
        return true;
      });

      if (r.is_duplicate === 1 || matchedCanon) {
        fuzzyDupSet.add(r.aishe_code);
      } else {
        canonicals.push({ nm, addr: addrA, site: siteA });
      }
    }
  }

  const buckets = {
    DUPLICATE_CANDIDATE: [],
    PENDING_GEOCODE: [],
    DISTRICT_CENTROID_RETRY: [],
    AUTO_PROMOTE_CANDIDATE: [],
    LOW_CONFIDENCE_MEDIUM: [],
    LOW_CONFIDENCE_HARD: [],
    VERIFIED: [],
  };

  for (const r of rows) {
    const distFromCentroidKm = haversineKm(r.lat, r.lng, r.centroid_lat, r.centroid_lng);
    const hilPriority = r.nirf_rank ? 1 : ['A++', 'A+', 'A'].includes((r.naac_grade || '').toUpperCase()) ? 2 : 3;

    let bucket;
    if (fuzzyDupSet.has(r.aishe_code)) {
      bucket = 'DUPLICATE_CANDIDATE';
    } else if (r.lat == null || r.lng == null) {
      bucket = 'PENDING_GEOCODE';
    } else if (
      (distFromCentroidKm !== null && distFromCentroidKm <= CENTROID_RADIUS_KM) ||
      String(r.geocode_source || '').toLowerCase().includes('centroid')
    ) {
      bucket = 'DISTRICT_CENTROID_RETRY';
    } else if (r.status === 'approved' || r.status === 'geocoded') {
      bucket = 'VERIFIED';
    } else if ((r.confidence || 0) >= AUTO_PROMOTE_CONF) {
      bucket = 'AUTO_PROMOTE_CANDIDATE';
    } else if ((r.confidence || 0) >= MEDIUM_CONF) {
      bucket = 'LOW_CONFIDENCE_MEDIUM';
    } else {
      bucket = 'LOW_CONFIDENCE_HARD';
    }

    buckets[bucket].push({
      ...r,
      dist_from_centroid_km: distFromCentroidKm !== null ? Number(distFromCentroidKm.toFixed(3)) : null,
      triage_bucket: bucket,
      hil_priority: hilPriority,
    });
  }

  const counts = Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, v.length]));

  if (exportCsv) {
    fs.mkdirSync(TRIAGE_DIR, { recursive: true });
    const headers = [
      'aishe_code', 'clean_name', 'state', 'district', 'pincode', 'university_name',
      'lat', 'lng', 'geocode_source', 'confidence', 'dist_from_centroid_km',
      'nirf_rank', 'naac_grade', 'hil_priority', 'triage_bucket'
    ];
    for (const [bucket, items] of Object.entries(buckets)) {
      if (items.length === 0) continue;
      items.sort((a, b) => a.hil_priority - b.hil_priority || (b.confidence || 0) - (a.confidence || 0));
      const outPath = path.join(TRIAGE_DIR, `queue_${bucket.toLowerCase()}.csv`);
      const lines = [headers.map(csvEscape).join(',')];
      for (const it of items) {
        lines.push(headers.map((h) => csvEscape(it[h])).join(','));
      }
      fs.writeFileSync(outPath, lines.join('\n'), 'utf8');
    }
  }

  return { state: state || 'ALL', total: rows.length, counts, buckets };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const stateIdx = args.indexOf('--state');
  const state = stateIdx !== -1 ? args[stateIdx + 1] : null;
  const exportCsv = args.includes('--export');
  const res = runTriage({ state, exportCsv });
  console.log(`Triage Summary (state=${res.state}, total=${res.total}):`);
  console.log(JSON.stringify(res.counts, null, 2));
  if (exportCsv) console.log(`Exported CSV queues to ${TRIAGE_DIR}`);
}

module.exports = { runTriage, haversineKm };
