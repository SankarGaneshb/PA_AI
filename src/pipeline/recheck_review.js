const { getDb } = require('../core/db');
const { tokenSimilarity, expandCollegeName, normalizeCityAlias, extractTrustPrefix, matchesDistrictOrCity, isTier1OrCapital } = require('../core/parser');

const USER_AGENT = 'PragyaAmudhamAI/1.0';
const MAX_KM_FROM_DISTRICT = 120.0;

const DISTRICT_CENTROIDS = {
  bagalkote: [16.185, 75.696],
  bagalkot: [16.185, 75.696],
  ballari: [15.1394, 76.9214],
  bellary: [15.1394, 76.9214],
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0;
  const toRad = (d) => (d * Math.PI) / 180;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dphi = toRad(lat2 - lat1);
  const dlambda = toRad(lon2 - lon1);
  const a = Math.sin(dphi / 2) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(dlambda / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isWithinDistrict(lat, lng, district, fallbackCentroid = null, maxKm = MAX_KM_FROM_DISTRICT) {
  const key = String(district || '').trim().toLowerCase();
  const centroid = DISTRICT_CENTROIDS[key] || fallbackCentroid;
  if (!centroid || !Number.isFinite(centroid[0]) || !Number.isFinite(centroid[1])) {
    const inIndia = lat >= 6.0 && lat <= 37.5 && lng >= 68.0 && lng <= 97.5;
    return { ok: inIndia, distKm: -1 };
  }
  const distKm = haversineKm(lat, lng, centroid[0], centroid[1]);
  return { ok: distKm <= maxKm, distKm };
}

function expandName(name) {
  return expandCollegeName(name);
}

function buildQuery(name, district, state, address) {
  return [name, normalizeCityAlias(address), normalizeCityAlias(district), state, 'India']
    .map((p) => String(p || '').trim())
    .filter(Boolean)
    .join(', ');
}

async function fetchJson(url, retries = 1) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      lastErr = err;
      if (i < retries) await sleep(600 * 2 ** i);
    }
  }
  throw lastErr;
}

async function geocodeGoogle(db, query) {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  const maxCalls = Number(process.env.MAX_FREE_GOOGLE_CALLS || 0);
  if (!apiKey) throw new Error('Set GOOGLE_MAPS_API_KEY for --provider google.');
  if (maxCalls > 0) {
    const periodKey = new Date().toISOString().slice(0, 7);
    db.prepare(`INSERT OR IGNORE INTO quota_guard (provider, period_key, calls_used, max_calls) VALUES ('google_places', ?, 0, ?)`).run(periodKey, maxCalls);
    const qRow = db.prepare(`SELECT calls_used FROM quota_guard WHERE provider = 'google_places' AND period_key = ?`).get(periodKey);
    if (qRow.calls_used >= maxCalls) throw new Error(`Free-tier quota cap (${maxCalls}) reached.`);
    db.prepare(`UPDATE quota_guard SET calls_used = calls_used + 1 WHERE provider = 'google_places' AND period_key = ?`).run(periodKey);
  }
  const cleanQuery = String(query || '')
    .replace(/[\u2018\u2019\uFFFD\x91\x92]/g, "'")
    .replace(/[\u201C\u201D\x93\x94]/g, '"')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const data = await fetchJson(`https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(cleanQuery)}&region=in&key=${encodeURIComponent(apiKey)}`);
  if (data.status !== 'OK' || !data.results?.length) return null;
  const top = data.results[0];
  return {
    lat: Number(top.geometry.location.lat),
    lng: Number(top.geometry.location.lng),
    formatted_address: top.formatted_address || '',
    matchName: top.formatted_address || '',
  };
}

let mapplsTokenCache = { token: null, expiresAt: 0 };
async function getMapplsAccessToken() {
  if (process.env.MAPPLS_API_KEY) return { token: process.env.MAPPLS_API_KEY, isStatic: true };
  if (mapplsTokenCache.token && Date.now() < mapplsTokenCache.expiresAt) {
    return { token: mapplsTokenCache.token, isStatic: false };
  }
  const cid = process.env.MAPPLS_CLIENT_ID;
  const csec = process.env.MAPPLS_CLIENT_SECRET;
  if (!cid || !csec) throw new Error('Set MAPPLS_API_KEY (or MAPPLS_CLIENT_ID + MAPPLS_CLIENT_SECRET) for --provider mappls.');
  const res = await fetch('https://outpost.mappls.com/api/security/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: cid, client_secret: csec }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Mappls OAuth HTTP ${res.status}`);
  const data = await res.json();
  mapplsTokenCache = { token: data.access_token, expiresAt: Date.now() + ((data.expires_in || 3600) - 60) * 1000 };
  return { token: mapplsTokenCache.token, isStatic: false };
}

let lastMapplsAt = 0;
async function geocodeMappls(db, query) {
  const maxCalls = Number(process.env.MAX_FREE_MAPPLS_CALLS || 5000);
  const periodKey = new Date().toISOString().slice(0, 7);
  db.prepare(`INSERT OR IGNORE INTO quota_guard (provider, period_key, calls_used, max_calls) VALUES ('mappls', ?, 0, ?)`).run(periodKey, maxCalls);
  const qRow = db.prepare(`SELECT calls_used FROM quota_guard WHERE provider = 'mappls' AND period_key = ?`).get(periodKey);
  if (qRow && qRow.calls_used >= maxCalls) {
    throw new Error(`Mappls free-tier quota cap (${maxCalls}) reached.`);
  }

  const wait = Math.max(0, 1050 - (Date.now() - lastMapplsAt));
  if (wait > 0) await sleep(wait);
  lastMapplsAt = Date.now();

  const { token, isStatic } = await getMapplsAccessToken();

  if (isStatic) {
    // Static REST API Key uses apis.mapmyindia.com/advancedmaps/v1/{key}/geo_code
    const staticUrl = `https://apis.mapmyindia.com/advancedmaps/v1/${encodeURIComponent(token)}/geo_code?addr=${encodeURIComponent(query)}`;
    db.prepare(`UPDATE quota_guard SET calls_used = calls_used + 1 WHERE provider = 'mappls' AND period_key = ?`).run(periodKey);
    const sRes = await fetch(staticUrl, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
    if (!sRes.ok) {
      const errTxt = await sRes.text().catch(() => '');
      throw new Error(`Mappls Static Geocode HTTP ${sRes.status}: ${errTxt.slice(0, 160)}`);
    }
    const sData = await sRes.json();
    const first = Array.isArray(sData?.results) ? sData.results[0] : sData?.results;
    const sLat = Number(first?.lat ?? first?.latitude);
    const sLng = Number(first?.lng ?? first?.longitude);
    if (!first || !Number.isFinite(sLat) || !Number.isFinite(sLng)) return null;
    return {
      lat: sLat,
      lng: sLng,
      formatted_address: first.formatted_address || first.formattedAddress || '',
      matchName: first.formatted_address || first.formattedAddress || '',
    };
  }

  // OAuth 2.0 Bearer token uses atlas.mappls.com/api/places/textsearch/json + geocode
  const headers = { 'User-Agent': USER_AGENT, Accept: 'application/json', Authorization: `Bearer ${token}` };
  const textUrl = `https://atlas.mappls.com/api/places/textsearch/json?query=${encodeURIComponent(query)}`;
  db.prepare(`UPDATE quota_guard SET calls_used = calls_used + 1 WHERE provider = 'mappls' AND period_key = ?`).run(periodKey);
  const tsRes = await fetch(textUrl, { headers, signal: AbortSignal.timeout(10000) });
  if (tsRes.ok) {
    const tsData = await tsRes.json();
    const loc = tsData?.suggestedLocations?.[0];
    const lat = Number(loc?.latitude ?? loc?.lat);
    const lng = Number(loc?.longitude ?? loc?.lng);
    if (loc && Number.isFinite(lat) && Number.isFinite(lng)) {
      return {
        lat,
        lng,
        formatted_address: [loc.placeName, loc.placeAddress].filter(Boolean).join(', '),
        matchName: loc.placeName || loc.placeAddress || '',
      };
    }
  }

  const geoUrl = `https://atlas.mappls.com/api/places/geocode?address=${encodeURIComponent(query)}`;
  db.prepare(`UPDATE quota_guard SET calls_used = calls_used + 1 WHERE provider = 'mappls' AND period_key = ?`).run(periodKey);
  const geoRes = await fetch(geoUrl, { headers, signal: AbortSignal.timeout(10000) });
  if (!geoRes.ok) {
    const errTxt = await geoRes.text().catch(() => '');
    throw new Error(`Mappls Geocode HTTP ${geoRes.status}: ${errTxt.slice(0, 160)}`);
  }
  const geoData = await geoRes.json();
  const cop = Array.isArray(geoData?.copResults) ? geoData.copResults[0] : geoData?.copResults;
  const gLat = Number(cop?.latitude ?? cop?.lat);
  const gLng = Number(cop?.longitude ?? cop?.lng);
  if (!cop || !Number.isFinite(gLat) || !Number.isFinite(gLng)) return null;
  return {
    lat: gLat,
    lng: gLng,
    formatted_address: cop.formattedAddress || '',
    matchName: cop.formattedAddress || '',
  };
}

async function runRecheck({ provider = 'google', apply = false, state = null, limit = 0, sleepSec = 0.5, maxKm = MAX_KM_FROM_DISTRICT, wave = null } = {}) {
  const db = getDb();
  const clauses = [`c.status = 'needs_review'`, `c.is_duplicate = 0`];
  const params = [];
  if (state) {
    clauses.push(`LOWER(c.state) = LOWER(?)`);
    params.push(state);
  }
  if (wave === 2) {
    clauses.push(`(EXISTS (SELECT 1 FROM nirf_rankings n WHERE n.matched_aishe_code = c.aishe_code) OR EXISTS (SELECT 1 FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code))`);
  }
  let sql = `
    SELECT c.aishe_code, c.clean_name, c.district, c.state, c.extracted_address, c.lat, c.lng, c.geocode_source
    FROM colleges c
    WHERE ${clauses.join(' AND ')}
    ORDER BY c.state, c.district, c.aishe_code
  `;
  if (limit > 0 && wave !== 1) sql += ` LIMIT ${Number(limit)}`;

  let rows = db.prepare(sql).all(...params);
  if (wave === 1) {
    rows = rows.filter((r) => isTier1OrCapital(r.district, r.extracted_address));
    if (limit > 0) rows = rows.slice(0, limit);
  }
  console.log(`Found ${rows.length} needs_review rows (provider=${provider}, wave=${wave || 'ALL'}, apply=${apply}, maxKm=${maxKm}).\n`);

  const getOfflineCentroid = db.prepare(`SELECT lat, lng FROM district_centroids WHERE LOWER(state) = LOWER(?) AND LOWER(district) = LOWER(?)`);
  const updateStmt = db.prepare(`
    UPDATE colleges
    SET lat = ?, lng = ?, formatted_address = COALESCE(NULLIF(?, ''), formatted_address),
        confidence = ?, status = 'approved', geocode_source = ?, updated_at = datetime('now')
    WHERE aishe_code = ?
  `);

  let updated = 0;
  let rejected = 0;
  let missed = 0;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const { campusName } = extractTrustPrefix(r.clean_name);
    const name = expandName(campusName);
    const query = buildQuery(name, r.district, r.state, r.extracted_address);
    const shortQuery = buildQuery(name, r.district, r.state, null);

    let res = null;
    const usedProvider = provider;
    try {
      const lookup = async (q) => {
        if (provider === 'mappls') return geocodeMappls(db, q);
        return geocodeGoogle(db, q);
      };
      res = await lookup(query);
      if (!res && shortQuery !== query) {
        res = await lookup(shortQuery);
      }
    } catch (err) {
      console.log(`[${i + 1}/${rows.length}] ERROR  ${r.aishe_code} (${r.clean_name}): ${err.message}`);
      missed++;
      await sleep(sleepSec * 1000);
      continue;
    }

    if (!res || !Number.isFinite(res.lat) || !Number.isFinite(res.lng)) {
      console.log(`[${i + 1}/${rows.length}] MISS   ${r.aishe_code} | ${r.clean_name} (${r.district})`);
      missed++;
      await sleep(sleepSec * 1000);
      continue;
    }

    // Validate both District/City match (or 120km fallback) AND tokenSimilarity >= 0.50
    const offCentroid = getOfflineCentroid.get(r.state, r.district);
    const fallbackCentroid = offCentroid?.lat ? [offCentroid.lat, offCentroid.lng] : (r.lat && r.lng ? [r.lat, r.lng] : null);
    const cityDistOk = matchesDistrictOrCity(res.formatted_address, r.district, r.extracted_address);
    const { ok: kmOk, distKm } = isWithinDistrict(res.lat, res.lng, r.district, fallbackCentroid, maxKm);

    if (!cityDistOk && !kmOk) {
      console.log(`[${i + 1}/${rows.length}] REJECT ${r.aishe_code} | ${r.clean_name} -> (${res.lat.toFixed(6)}, ${res.lng.toFixed(6)}) outside ${r.district} (${distKm.toFixed(1)} km)`);
      rejected++;
      await sleep(sleepSec * 1000);
      continue;
    }

    const sim = tokenSimilarity(name, res.matchName || res.formatted_address);
    // Google Geocoding returns street addresses (often omitting college names), so trust district/city + 120km check for Google
    if (provider !== 'google' && sim < 0.50) {
      console.log(`[${i + 1}/${rows.length}] REJECT ${r.aishe_code} | ${r.clean_name} -> low name match (${sim.toFixed(2)}) for "${res.matchName || res.formatted_address}"`);
      rejected++;
      await sleep(sleepSec * 1000);
      continue;
    }
    const conf = Number(Math.max(0.75, sim).toFixed(3));
    console.log(`[${i + 1}/${rows.length}] OK     ${r.aishe_code} | ${r.clean_name} -> (${res.lat.toFixed(6)}, ${res.lng.toFixed(6)}) [${distKm >= 0 ? distKm.toFixed(1) + ' km' : 'India bbox'}]`);
    updated++;

    if (apply) {
      updateStmt.run(Number(res.lat.toFixed(6)), Number(res.lng.toFixed(6)), res.formatted_address, conf, `batch_${usedProvider}`, r.aishe_code);
    }

    await sleep(sleepSec * 1000);
  }

  console.log(apply ? '\nChanges committed to database.' : '\nDry run complete. Re-run with --apply to save changes.');
  console.log(`Summary: updated=${updated}, rejected=${rejected}, missed=${missed}`);
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const getArg = (flag, def = null) => {
    const idx = args.indexOf(flag);
    return idx !== -1 ? args[idx + 1] : def;
  };
  const waveArg = getArg('--wave', null);
  runRecheck({
    provider: getArg('--provider', 'google'),
    apply: args.includes('--apply'),
    state: getArg('--state', null),
    limit: Number(getArg('--limit', 0)),
    sleepSec: Number(getArg('--sleep', 0.5)),
    maxKm: Number(getArg('--max-km', MAX_KM_FROM_DISTRICT)),
    wave: waveArg ? Number(waveArg) : null,
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { runRecheck, haversineKm, isWithinDistrict };
