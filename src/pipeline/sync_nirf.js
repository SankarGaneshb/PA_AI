const { getDb } = require('../core/db');
const { tokenSimilarity, extractTrustPrefix, matchesDistrictOrCity } = require('../core/parser');

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CATEGORIES = [
  { key: 'Colleges', file: 'CollegeRanking.html' },
  { key: 'Engineering', file: 'EngineeringRanking.html' },
  { key: 'Management', file: 'ManagementRanking.html' },
  { key: 'Pharmacy', file: 'PharmacyRanking.html' },
  { key: 'Medical', file: 'MedicalRanking.html' },
  { key: 'Law', file: 'LawRanking.html' },
  { key: 'Architecture', file: 'ArchitectureRanking.html' },
  { key: 'Overall', file: 'OverallRanking.html' },
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stripTags(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseNirfTable(html, year, category) {
  const rows = [];
  // Split at outer ranking rows (each starts with <tr><td>IR-...) to avoid nested More-Details <table> tags
  const chunks = String(html || '').split(/<tr[^>]*>\s*<td[^>]*>\s*(?=IR-[A-Z0-9-]+\s*<\/td>)/i);
  for (let i = 1; i < chunks.length; i++) {
    const chunk = chunks[i];
    const idMatch = chunk.match(/^(IR-[A-Z0-9-]+)\s*<\/td>/i);
    if (!idMatch) continue;
    const nirfId = idMatch[1].trim();
    const pdfMatch = chunk.match(/href="(https:\/\/www\.nirfindia\.org\/nirfpdfcdn\/[^"]+\.pdf)"/i);
    const pdf_url = pdfMatch ? pdfMatch[1] : null;
    // Strip the nested More-Details div/table before reading the remaining <td> cells
    const withoutDetails = chunk.replace(/<div[^>]*>[\s\S]*?<\/table>\s*<\/div>/gi, '');
    const tds = withoutDetails.match(/<td[^>]*>[\s\S]*?<\/td>/gi) || [];
    // Note: tds[0] is Name (since nirfId <td> was before the split), followed by City, State, Score, Rank
    if (tds.length < 5) continue;

    const name = stripTags(tds[0].split(/<div|<a\s+class="btn-more-details"/i)[0]);
    const city = stripTags(tds[tds.length - 4] || '');
    const state = stripTags(tds[tds.length - 3] || '');
    const score = Number(stripTags(tds[tds.length - 2] || '')) || null;
    const rank = parseInt(stripTags(tds[tds.length - 1] || ''), 10) || null;

    if (nirfId && name) {
      rows.push({ nirf_id: nirfId, year, category, rank, rank_band: null, score, name, city, state, pdf_url });
    }
  }
  return rows;
}

function discoverBandLinks(html) {
  const seen = new Set();
  const bands = [];
  const re = /<a[^>]*href="([^"]+)"[^>]*>[^<]*Rank-band:\s*(\d+)\s*-\s*(\d+)[^<]*<\/a>/gi;
  let m;
  while ((m = re.exec(String(html || ''))) !== null) {
    const href = m[1].trim();
    const startRank = Number(m[2]);
    const endRank = Number(m[3]);
    if (!href || seen.has(href)) continue;
    seen.add(href);
    bands.push({ href, startRank, endRank, band: `${startRank}-${endRank}` });
  }
  return bands;
}

function parseNirfBandTable(html, year, category, startRank, endRank) {
  const rows = [];
  const tbody = String(html || '').match(/<tbody[\s\S]*?<\/tbody>/i)?.[0] || String(html || '');
  const trs = tbody.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || [];
  const catSlug = String(category || '').slice(0, 3).toUpperCase();
  const band = `${startRank}-${endRank}`;
  for (const tr of trs) {
    const tds = tr.match(/<td[^>]*>[\s\S]*?<\/td>/gi) || [];
    if (tds.length < 3) continue;
    const name = stripTags(tds[0]);
    const city = stripTags(tds[1]);
    const state = stripTags(tds[2]);
    if (!name || !state) continue;
    const slug = `${name}|${state}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 64);
    const nirf_id = `BAND-${catSlug}-${band}-${slug}`;
    rows.push({ nirf_id, year, category, rank: startRank, rank_band: band, score: null, name, city, state, pdf_url: null });
  }
  return rows;
}

function matchCollege(byAishe, dbCollegesByState, nirfRow) {
  // 1. Direct AISHE code embedded in NIRF ID (e.g. IR-E-C-1269 -> C-1269, IR-E-U-0456 -> U-0456)
  const aisheMatch = String(nirfRow.nirf_id || '').match(/\b([CUIS]-\d+)\b/i);
  if (aisheMatch) {
    const code = aisheMatch[1].toUpperCase();
    if (byAishe.has(code)) {
      return { aishe_code: byAishe.get(code).aishe_code, conf: 1.0 };
    }
  }

  // 2. Symmetric name + city match (requires >= 0.75 in both directions)
  const st = (nirfRow.state || '').toLowerCase();
  const candidates = dbCollegesByState.get(st) || [];
  let best = null;
  for (const c of candidates) {
    const { campusName } = extractTrustPrefix(c.clean_name);
    const sim1 = Math.min(tokenSimilarity(c.clean_name, nirfRow.name), tokenSimilarity(nirfRow.name, c.clean_name));
    const sim2 = Math.min(tokenSimilarity(campusName, nirfRow.name), tokenSimilarity(nirfRow.name, campusName));
    const sim = Math.max(sim1, sim2);
    if (sim < 0.75) continue;
    const cityOk = !nirfRow.city || matchesDistrictOrCity(`${nirfRow.city}, ${nirfRow.state}`, c.district, c.extracted_address);
    const conf = Number((sim * (cityOk ? 1 : 0.85)).toFixed(3));
    if (conf >= 0.75 && (!best || conf > best.conf)) {
      best = { aishe_code: c.aishe_code, conf };
    }
  }
  return best;
}

function rematchExistingNirf({ stateFilter = null } = {}) {
  const db = getDb();
  const colleges = db
    .prepare(`SELECT aishe_code, clean_name, state, district, extracted_address FROM colleges WHERE is_duplicate = 0`)
    .all();
  const byAishe = new Map(colleges.map((c) => [c.aishe_code.toUpperCase(), c]));
  const byState = new Map();
  for (const c of colleges) {
    const k = (c.state || '').toLowerCase();
    if (!byState.has(k)) byState.set(k, []);
    byState.get(k).push(c);
  }
  const rows = stateFilter
    ? db.prepare(`SELECT nirf_id, year, category, name, city, state FROM nirf_rankings WHERE LOWER(state) = LOWER(?)`).all(stateFilter)
    : db.prepare(`SELECT nirf_id, year, category, name, city, state FROM nirf_rankings`).all();

  const upd = db.prepare(`UPDATE nirf_rankings SET matched_aishe_code = ?, match_confidence = ? WHERE nirf_id = ? AND year = ? AND category = ?`);
  let matched = 0;
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      const m = matchCollege(byAishe, byState, r);
      upd.run(m?.aishe_code || null, m?.conf || 0, r.nirf_id, r.year, r.category);
      if (m) matched++;
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  console.log(`Rematched ${rows.length} NIRF rows -> matched_to_colleges=${matched}`);
  return { total: rows.length, matched };
}

async function syncNirf({ year = 2025, stateFilter = null } = {}) {
  const db = getDb();
  const colleges = db
    .prepare(`SELECT aishe_code, clean_name, state, district, extracted_address FROM colleges WHERE is_duplicate = 0`)
    .all();

  const byAishe = new Map(colleges.map((c) => [c.aishe_code.toUpperCase(), c]));
  const byState = new Map();
  for (const c of colleges) {
    const k = (c.state || '').toLowerCase();
    if (!byState.has(k)) byState.set(k, []);
    byState.get(k).push(c);
  }

  const upsert = db.prepare(`
    INSERT INTO nirf_rankings (nirf_id, year, category, rank, rank_band, score, name, city, state, matched_aishe_code, match_confidence, pdf_url, updated_at)
    VALUES (@nirf_id, @year, @category, @rank, @rank_band, @score, @name, @city, @state, @matched_aishe_code, @match_confidence, @pdf_url, datetime('now'))
    ON CONFLICT(nirf_id, year, category) DO UPDATE SET
      rank = excluded.rank, rank_band = excluded.rank_band, score = excluded.score, name = excluded.name,
      city = excluded.city, state = excluded.state,
      matched_aishe_code = excluded.matched_aishe_code,
      match_confidence = excluded.match_confidence,
      pdf_url = COALESCE(excluded.pdf_url, nirf_rankings.pdf_url),
      updated_at = datetime('now')
  `);

  let totalFetched = 0;
  let totalMatched = 0;

  for (const cat of CATEGORIES) {
    const url = `https://www.nirfindia.org/Rankings/${year}/${cat.file}`;
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html' },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        console.warn(`NIRF ${year} ${cat.key}: HTTP ${res.status}`);
        await sleep(1100);
        continue;
      }
      const html = await res.text();
      const parsed = parseNirfTable(html, year, cat.key);
      const bandLinks = discoverBandLinks(html);
      for (const b of bandLinks) {
        await sleep(800);
        try {
          const bUrl = new URL(b.href, url).toString();
          const bRes = await fetch(bUrl, {
            headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html' },
            signal: AbortSignal.timeout(15000),
          });
          if (bRes.ok) {
            const bHtml = await bRes.text();
            const bRows = parseNirfBandTable(bHtml, year, cat.key, b.startRank, b.endRank);
            parsed.push(...bRows);
            console.log(`  NIRF ${year} ${cat.key} [${b.band}]: parsed=${bRows.length}`);
          }
        } catch (bErr) {
          console.warn(`  NIRF ${year} ${cat.key} [${b.band}] failed: ${bErr.message}`);
        }
      }
      const filtered = stateFilter
        ? parsed.filter((r) => r.state.toLowerCase() === stateFilter.toLowerCase())
        : parsed;

      db.exec('BEGIN');
      try {
        for (const r of filtered) {
          const m = matchCollege(byAishe, byState, r);
          upsert.run({
            ...r,
            matched_aishe_code: m?.aishe_code || null,
            match_confidence: m?.conf || 0,
          });
          totalFetched++;
          if (m) totalMatched++;
        }
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      console.log(`NIRF ${year} ${cat.key}: parsed=${parsed.length}, stored=${filtered.length}`);
    } catch (err) {
      console.warn(`NIRF ${year} ${cat.key} failed: ${err.message}`);
    }
    await sleep(1100);
  }

  console.log(`NIRF Sync complete: stored=${totalFetched}, matched_to_colleges=${totalMatched}`);
  return { totalFetched, totalMatched };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const getArg = (f, d = null) => {
    const idx = args.indexOf(f);
    return idx !== -1 ? args[idx + 1] : d;
  };
  const stateFilter = getArg('--state', null);
  if (args.includes('--rematch')) {
    rematchExistingNirf({ stateFilter });
    process.exit(0);
  }
  const year = Number(getArg('--year', 2025));
  syncNirf({ year, stateFilter }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { syncNirf, parseNirfTable, rematchExistingNirf };
