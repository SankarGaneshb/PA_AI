const { getDb } = require('../core/db');
const { tokenSimilarity, expandCollegeName, normalizeCityAlias, extractTrustPrefix, matchesDistrictOrCity, isTier1OrCapital } = require('../core/parser');

const INDIA_BOUNDS = { minLat: 6.5, maxLat: 37.6, minLng: 68.0, maxLng: 97.6 };
const USER_AGENT = 'PragyaAmudhamAI/1.0 (educational-mapping-pipeline)';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function inIndia(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= INDIA_BOUNDS.minLat &&
    lat <= INDIA_BOUNDS.maxLat &&
    lng >= INDIA_BOUNDS.minLng &&
    lng <= INDIA_BOUNDS.maxLng
  );
}

async function fetchJson(url, headers = {}, retries = 1) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers },
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 429 || res.status >= 500) {
        throw new Error(`HTTP ${res.status}`);
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} for ${url}`);
      }
      return await res.json();
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await sleep(600 * Math.pow(2, attempt));
      }
    }
  }
  throw lastErr;
}

function expandAbbreviations(name) {
  return expandCollegeName(name);
}

async function queryGoogleFreeTier(db, query, expectedName, expectedDistrict = '', extractedAddress = '', expectedState = '') {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  const maxCalls = Number(process.env.MAX_FREE_GOOGLE_CALLS || 0);
  if (!apiKey || maxCalls <= 0) return null;

  const periodKey = new Date().toISOString().slice(0, 7);
  db.prepare(`INSERT OR IGNORE INTO quota_guard (provider, period_key, calls_used, max_calls) VALUES ('google_places', ?, 0, ?)`).run(periodKey, maxCalls);
  db.prepare(`UPDATE quota_guard SET max_calls = ? WHERE provider = 'google_places' AND period_key = ?`).run(maxCalls, periodKey);
  const row = db.prepare(`SELECT calls_used FROM quota_guard WHERE provider = 'google_places' AND period_key = ?`).get(periodKey);
  if (!row || row.calls_used >= maxCalls) {
    return null;
  }

  const cleanQuery = String(query || '')
    .replace(/[\u2018\u2019\uFFFD\x91\x92]/g, "'")
    .replace(/[\u201C\u201D\x93\x94]/g, '"')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  db.prepare(`UPDATE quota_guard SET calls_used = calls_used + 1 WHERE provider = 'google_places' AND period_key = ?`).run(periodKey);
  const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(cleanQuery)}&region=in&key=${encodeURIComponent(apiKey)}`;
  const data = await fetchJson(url);
  if (data.status !== 'OK' || !data.results?.length) return null;
  const top = data.results[0];
  const { lat, lng } = top.geometry.location;
  if (!inIndia(lat, lng)) return null;
  const addr = top.formatted_address || '';
  const sim = tokenSimilarity(expectedName, addr);
  const distOk = expectedDistrict ? matchesDistrictOrCity(addr, expectedDistrict, extractedAddress) : true;
  const stateOk = expectedState ? addr.toLowerCase().includes(expectedState.toLowerCase().slice(0, 5)) : true;
  let within120 = true;
  if (expectedState && expectedDistrict) {
    const c = db.prepare(`SELECT lat, lng FROM district_centroids WHERE LOWER(state) = LOWER(?) AND LOWER(district) = LOWER(?)`).get(expectedState, expectedDistrict);
    if (c && Number.isFinite(c.lat) && Number.isFinite(c.lng)) {
      within120 = Math.abs(lat - c.lat) <= 1.2 && Math.abs(lng - c.lng) <= 1.2;
    }
  }
  let score = Number(Math.max(0.75, sim).toFixed(3));
  if (!stateOk || (expectedDistrict && !distOk && !within120)) {
    score = Math.min(score, 0.45);
  }
  return {
    lat,
    lng,
    formatted_address: top.formatted_address,
    place_id: top.place_id || null,
    raw_name_match: top.formatted_address,
    confidence: score,
    source: 'google_places',
  };
}

let mapplsTokenCache = { token: null, expiresAt: 0 };
async function getMapplsToken() {
  if (mapplsTokenCache.token && Date.now() < mapplsTokenCache.expiresAt) return mapplsTokenCache.token;
  const cid = process.env.MAPPLS_CLIENT_ID;
  const csec = process.env.MAPPLS_CLIENT_SECRET;
  if (!cid || !csec) return null;
  const res = await fetch('https://outpost.mappls.com/api/security/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: cid, client_secret: csec }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  mapplsTokenCache = { token: data.access_token, expiresAt: Date.now() + ((data.expires_in || 3600) - 60) * 1000 };
  return mapplsTokenCache.token;
}

async function queryMapplsFreeTier(db, query, expectedName, expectedDistrict = '', extractedAddress = '') {
  const maxCalls = Number(process.env.MAX_FREE_MAPPLS_CALLS || 0);
  if (maxCalls <= 0) return null;
  const token = await getMapplsToken();
  if (!token) return null;

  const periodKey = new Date().toISOString().slice(0, 7);
  db.prepare(`INSERT OR IGNORE INTO quota_guard (provider, period_key, calls_used, max_calls) VALUES ('mappls', ?, 0, ?)`).run(periodKey, maxCalls);
  const row = db.prepare(`SELECT calls_used FROM quota_guard WHERE provider = 'mappls' AND period_key = ?`).get(periodKey);
  if (!row || row.calls_used >= maxCalls) return null;

  await sleep(1050);
  db.prepare(`UPDATE quota_guard SET calls_used = calls_used + 1 WHERE provider = 'mappls' AND period_key = ?`).run(periodKey);
  const res = await fetch(`https://atlas.mappls.com/api/places/textsearch/json?query=${encodeURIComponent(query)}`, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  const loc = data?.suggestedLocations?.[0];
  const lat = Number(loc?.latitude ?? loc?.lat);
  const lng = Number(loc?.longitude ?? loc?.lng);
  if (!loc || !inIndia(lat, lng)) return null;
  const addr = [loc.placeName, loc.placeAddress].filter(Boolean).join(', ');
  const sim = tokenSimilarity(expectedName, loc.placeName || addr);
  const distOk = expectedDistrict ? matchesDistrictOrCity(addr, expectedDistrict, extractedAddress) : true;
  let score = Number(Math.min(1, sim * 0.75 + (distOk ? 0.25 : 0)).toFixed(3));
  if (expectedDistrict && !distOk) score = Math.min(score, 0.45);
  return {
    lat,
    lng,
    formatted_address: addr,
    place_id: loc.eLoc ? `mappls:${loc.eLoc}` : null,
    raw_name_match: loc.placeName || '',
    confidence: score,
    source: 'mappls',
  };
}

async function geocodeBatch({ state = null, district = null, limit = 100, includeDuplicates = false, retryCentroids = false, wave = null } = {}) {
  const db = getDb();
  const statusCond = retryCentroids
    ? `(c.status IN ('pending', 'not_found') OR (c.status = 'needs_review' AND c.geocode_source = 'district_centroid'))`
    : `c.status IN ('pending', 'not_found')`;
  const clauses = [statusCond];
  const params = [];
  if (!includeDuplicates) clauses.push(`c.is_duplicate = 0`);
  if (state) {
    clauses.push(`LOWER(c.state) = LOWER(?)`);
    params.push(state);
  }
  if (district) {
    clauses.push(`LOWER(c.district) = LOWER(?)`);
    params.push(district);
  }
  if (wave === 2) {
    clauses.push(`(EXISTS (SELECT 1 FROM nirf_rankings n WHERE n.matched_aishe_code = c.aishe_code) OR EXISTS (SELECT 1 FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code))`);
  }

  let rows = db.prepare(`
    SELECT c.aishe_code, c.clean_name, c.extracted_address, c.pincode, c.district, c.state
    FROM colleges c
    WHERE ${clauses.join(' AND ')}
    ORDER BY c.state, c.district, c.aishe_code
    LIMIT ?
  `).all(...params, wave === 1 ? 50000 : limit);

  if (wave === 1) {
    rows = rows.filter((r) => isTier1OrCapital(r.district, r.extracted_address)).slice(0, limit);
  }

  console.log(`Geocoding ${rows.length} colleges (state=${state || 'ALL'}, wave=${wave || 'ALL'}, limit=${limit})...`);

  const getCache = db.prepare(`SELECT * FROM geocode_cache WHERE query_key = ?`);
  const setCache = db.prepare(`
    INSERT OR REPLACE INTO geocode_cache (query_key, source, lat, lng, formatted_address, place_id, raw_name_match, confidence)
    VALUES (@query_key, @source, @lat, @lng, @formatted_address, @place_id, @raw_name_match, @confidence)
  `);
  const getOfflineCentroid = db.prepare(`SELECT lat, lng FROM district_centroids WHERE LOWER(state) = LOWER(?) AND LOWER(district) = LOWER(?)`);
  const updateCollege = db.prepare(`
    UPDATE colleges
    SET lat = @lat, lng = @lng, formatted_address = @formatted_address, place_id = @place_id,
        geocode_source = @geocode_source, confidence = @confidence, status = @status, updated_at = datetime('now')
    WHERE aishe_code = @aishe_code
  `);

  const stats = { geocoded: 0, needs_review: 0, not_found: 0, cached_hits: 0 };

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const cleanExpanded = expandAbbreviations(r.clean_name);
    const { campusName } = extractTrustPrefix(r.clean_name);
    const campusExpanded = expandAbbreviations(campusName);
    const hasDistinctCampus = campusExpanded.toLowerCase() !== cleanExpanded.toLowerCase();
    const normDistrict = normalizeCityAlias(r.district);
    const queries = [];
    if (hasDistinctCampus) {
      queries.push(`${campusExpanded}, ${normDistrict}, ${r.state}, India`);
      if (r.extracted_address) {
        queries.push(`${campusExpanded}, ${normalizeCityAlias(r.extracted_address)}, ${r.state}, India`);
      }
    } else {
      queries.push(`${cleanExpanded}, ${normDistrict}, ${r.state}, India`);
      if (r.extracted_address) {
        queries.push(`${cleanExpanded}, ${normalizeCityAlias(r.extracted_address)}, ${r.state}, India`);
      }
    }
    // Cap to at most 2 queries per college so API calls stay close to 1.0x
    queries.splice(2);

    const scoreTarget = hasDistinctCampus ? campusExpanded : cleanExpanded;

    let match = null;
    for (const q of queries) {
      const qKey = q.toLowerCase();
      const cached = getCache.get(qKey);
      if (cached) {
        stats.cached_hits++;
        if (cached.lat && cached.lng) {
          match = cached;
          break;
        }
        continue;
      }

      try {
        match = await queryGoogleFreeTier(db, q, scoreTarget, r.district, r.extracted_address, r.state);
      } catch (err) {
        console.warn(`Warn Google [${r.aishe_code}]: ${err.message}`);
      }

      if (!match || match.confidence < 0.65) {
        try {
          const mp = await queryMapplsFreeTier(db, q, scoreTarget, r.district, r.extracted_address);
          if (mp && (!match || mp.confidence > match.confidence)) {
            match = mp;
          }
        } catch (err) {
          console.warn(`Warn Mappls [${r.aishe_code}]: ${err.message}`);
        }
      }

      if (match) {
        setCache.run({
          query_key: qKey,
          source: match.source,
          lat: match.lat,
          lng: match.lng,
          formatted_address: match.formatted_address,
          place_id: match.place_id,
          raw_name_match: match.raw_name_match || '',
          confidence: match.confidence,
        });
        if (match.confidence >= 0.65) break;
      }
    }

    // Offline District Centroid fallback (zero API calls)
    if (!match || !inIndia(match.lat, match.lng)) {
      const off = getOfflineCentroid.get(r.state, r.district) || getOfflineCentroid.get(r.state, normDistrict);
      if (off && inIndia(off.lat, off.lng)) {
        match = {
          lat: off.lat,
          lng: off.lng,
          formatted_address: `${r.district}, ${r.state}, India`,
          place_id: null,
          source: 'district_centroid',
          confidence: 0.35,
        };
      }
    }

    let finalStatus = 'not_found';
    if (match && inIndia(match.lat, match.lng)) {
      finalStatus = match.source !== 'district_centroid' && match.confidence >= 0.65 ? 'geocoded' : 'needs_review';
    }

    updateCollege.run({
      aishe_code: r.aishe_code,
      lat: match?.lat ?? null,
      lng: match?.lng ?? null,
      formatted_address: match?.formatted_address ?? null,
      place_id: match?.place_id ?? null,
      geocode_source: match?.source ?? null,
      confidence: match?.confidence ?? 0,
      status: finalStatus,
    });

    stats[finalStatus] = (stats[finalStatus] || 0) + 1;
    if ((i + 1) % 10 === 0 || i + 1 === rows.length) {
      console.log(`Progress: ${i + 1}/${rows.length} | geocoded=${stats.geocoded} needs_review=${stats.needs_review} not_found=${stats.not_found}`);
    }
  }

  return stats;
}

function rescoreExisting({ state = null } = {}) {
  const db = getDb();
  const whereState = state ? `AND LOWER(state) = LOWER(?)` : '';
  const params = state ? [state] : [];
  const rows = db.prepare(`
    SELECT aishe_code, clean_name, state, district, extracted_address, formatted_address, lat, lng, geocode_source, confidence, status
    FROM colleges
    WHERE is_duplicate = 0
      AND status IN ('geocoded', 'needs_review')
      AND geocode_source NOT IN ('district_centroid', 'manual')
      AND formatted_address IS NOT NULL
      ${whereState}
  `).all(...params);

  const upd = db.prepare(`UPDATE colleges SET confidence = ?, status = ?, updated_at = datetime('now') WHERE aishe_code = ?`);
  const getCentroid = db.prepare(`SELECT lat, lng FROM district_centroids WHERE LOWER(state) = LOWER(?) AND LOWER(district) = LOWER(?)`);
  let promoted = 0;
  let demoted = 0;
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      const { campusName } = extractTrustPrefix(r.clean_name);
      const sim = Math.max(
        tokenSimilarity(r.clean_name, r.formatted_address),
        tokenSimilarity(campusName, r.formatted_address)
      );
      const distMatch = matchesDistrictOrCity(r.formatted_address, r.district, r.extracted_address);
      const stateBonus = r.state && r.formatted_address.toLowerCase().includes(r.state.toLowerCase().slice(0, 5)) ? 0.25 : 0;
      let newConf = Number(Math.min(1, sim * 0.75 + (distMatch ? stateBonus : 0)).toFixed(3));
      // Google Geocoding API returns street addresses (often omitting the college name);
      // trust it when the State matches and either district matches or no centroid conflict exists
      if (r.geocode_source === 'google_places') {
        if (stateBonus > 0) {
          const c = getCentroid.get(r.state, r.district);
          const hasCentroid = c && Number.isFinite(r.lat) && Number.isFinite(r.lng);
          const within120 = !hasCentroid || (Math.abs(r.lat - c.lat) <= 1.2 && Math.abs(r.lng - c.lng) <= 1.2);
          newConf = (distMatch || within120)
            ? Number(Math.max(0.75, sim * 0.75 + stateBonus).toFixed(3))
            : Math.min(newConf, 0.45);
        } else {
          newConf = Math.min(newConf, 0.45);
        }
      } else if (r.district && !distMatch) {
        newConf = Math.min(newConf, 0.45);
      }
      const newStatus = newConf >= 0.65 ? 'geocoded' : 'needs_review';
      if (newStatus !== r.status) {
        if (newStatus === 'geocoded') promoted++;
        else demoted++;
      }
      upd.run(newConf, newStatus, r.aishe_code);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  console.log(`Rescored ${rows.length} rows (state=${state || 'ALL'}): promoted=${promoted}, demoted=${demoted}`);
  return { total: rows.length, promoted, demoted };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx !== -1 ? args[idx + 1] : null;
  };
  const state = getArg('--state');
  if (args.includes('--rescore-existing')) {
    rescoreExisting({ state });
    process.exit(0);
  }
  const district = getArg('--district');
  const limit = Number(getArg('--limit') || 100);
  const retryCentroids = args.includes('--retry-centroids');
  const waveArg = getArg('--wave');
  const wave = waveArg ? Number(waveArg) : null;
  geocodeBatch({ state, district, limit, retryCentroids, wave }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { geocodeBatch, rescoreExisting };
