const fs = require('node:fs');
const XLSX = require('xlsx');
const { getDb } = require('../core/db');
const { tokenSimilarity, normalizeForDedup } = require('../core/parser');
const { inferEntityType, parseStateActSponsoringBody, upsertInstitutionGovernance } = require('../core/governance_parser');
const { fetchWithTimeout } = require('./sync_aicte_disclosure');

const UGC_PRIVATE_UNIV_JSON_URL = 'https://www.ugc.gov.in/universitydetails/Getuniversity_details?unitypeID=3';
const UGC_PRIVATE_UNIV_URL = 'https://www.ugc.gov.in/universitydetails/university?type=0wBmFB1Rb4JGVzq9UP/iOg==';

function stripTags(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parse UGC State Private Universities HTML table rows.
 */
function parseUgcPrivateUniversityHtml(html, baseUrl = UGC_PRIVATE_UNIV_URL) {
  const rows = [];
  const trs = String(html || '').match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || [];
  for (const tr of trs) {
    const tds = tr.match(/<td[^>]*>[\s\S]*?<\/td>/gi) || [];
    if (tds.length < 3) continue;
    const name = stripTags(tds[1] || tds[0]);
    const state = stripTags(tds[2] || '');
    const actText = stripTags(tds[3] || '');
    const sponsorText = stripTags(tds[4] || '');
    if (!name || /university\s+name/i.test(name)) continue;

    const hrefMatch = tr.match(/href=["']([^"']+)["']/i);
    let sourceUrl = baseUrl;
    if (hrefMatch) {
      try {
        sourceUrl = new URL(hrefMatch[1], baseUrl).href;
      } catch {
        sourceUrl = baseUrl;
      }
    }

    const parsedAct = parseStateActSponsoringBody(`${actText} ${sponsorText}`);
    rows.push({
      name,
      state,
      stateActName: parsedAct.stateActName || actText,
      stateActYear: parsedAct.stateActYear || null,
      sponsoringBody: parsedAct.sponsoringBody || sponsorText,
      sourceUrl,
    });
  }
  return rows;
}

function parsePrivateUnivFile(filePath) {
  const wb = XLSX.readFile(filePath);
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
  return rawRows.map((r) => ({
    name: String(r.university_name || r.name || r['University Name'] || '').trim(),
    state: String(r.state || r.State || '').trim(),
    stateActName: String(r.state_act_name || r['State Act'] || r.act || '').trim(),
    stateActYear: Number(r.state_act_year || r.year || 0) || null,
    sponsoringBody: String(r.sponsoring_body || r['Sponsoring Body'] || r.trust || '').trim(),
    sourceUrl: String(r.source_url || r.website || UGC_PRIVATE_UNIV_URL).trim(),
  })).filter((r) => r.name);
}

function parseUgcPrivateUniversityJson(json) {
  const list = Array.isArray(json?.List) ? json.List : [];
  return list
    .map((r) => {
      const name = String(r.uni_name || '').replace(/\s+/g, ' ').trim();
      const state = String(r.state || '').replace(/\s+/g, ' ').trim();
      const estd = r.ESTD ? String(r.ESTD).match(/\b(19|20)\d{2}\b/)?.[0] : null;
      const website = String(r.url || '').trim();
      const aishe = String(r.AIshe_code || '').trim().toUpperCase();
      return {
        name,
        state,
        aisheCode: /^U-\d+$/i.test(aishe) ? aishe : '',
        website,
        address: String(r.address || '').trim(),
        zip: String(r.Zip || '').trim(),
        ugcStatus: String(r.status || '').trim(),
        stateActName: r.status ? `UGC ${r.status} State Private University` : 'State Private University',
        stateActYear: estd ? Number(estd) : null,
        sponsoringBody: '',
        sourceUrl: website || UGC_PRIVATE_UNIV_URL,
      };
    })
    .filter((r) => r.name);
}

/**
 * Sync UGC State Private Universities & State Acts into governance_entities + institution_governance.
 * Optionally inserts missing (e.g., newly established 2026) Private Universities into colleges.
 */
async function syncPrivateUniversities({
  state = null,
  file = null,
  insertMissing = false,
  fetchFn = fetchWithTimeout,
} = {}) {
  const db = getDb();
  let ugcRows = [];
  if (file && fs.existsSync(file)) {
    ugcRows = parsePrivateUnivFile(file);
  } else {
    const res = await fetchFn(UGC_PRIVATE_UNIV_JSON_URL);
    if (!res.ok) throw new Error(`UGC portal HTTP ${res.status}`);
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    const rawText = await res.text();
    if (ct.includes('json') || rawText.trim().startsWith('{')) {
      ugcRows = parseUgcPrivateUniversityJson(JSON.parse(rawText));
    } else {
      ugcRows = parseUgcPrivateUniversityHtml(rawText, UGC_PRIVATE_UNIV_URL);
    }
  }

  if (state) {
    const stLower = state.toLowerCase();
    ugcRows = ugcRows.filter((r) => r.state.toLowerCase() === stLower);
  }

  const univRows = db.prepare(`
    SELECT aishe_code, clean_name, state, year_of_establishment
    FROM colleges
    WHERE is_duplicate = 0 AND aishe_code LIKE 'U-%'
  `).all();

  const byState = new Map();
  const byAishe = new Set();
  for (const u of univRows) {
    byAishe.add(u.aishe_code);
    const k = u.state.toLowerCase();
    if (!byState.has(k)) byState.set(k, []);
    byState.get(k).push(u);
  }

  let matched = 0;
  let inserted = 0;
  let nextSyntheticId = 1;

  for (const row of ugcRows) {
    let aisheCode = row.aisheCode && byAishe.has(row.aisheCode) ? row.aisheCode : null;
    let best = aisheCode ? { aishe_code: aisheCode, sim: 1.0 } : null;
    if (!aisheCode) {
      const candidates = byState.get(row.state.toLowerCase()) || [];
      for (const c of candidates) {
        const sim = Math.min(tokenSimilarity(c.clean_name, row.name), tokenSimilarity(row.name, c.clean_name));
        if (sim >= 0.72 && (!best || sim > best.sim)) {
          best = { aishe_code: c.aishe_code, sim };
        }
      }
      aisheCode = best ? best.aishe_code : null;
    }

    if (aisheCode && row.website) {
      db.prepare(`
        UPDATE colleges
        SET website = COALESCE(NULLIF(trim(website), ''), ?)
        WHERE aishe_code = ?
      `).run(row.website, aisheCode);
    }

    if (!aisheCode && insertMissing && row.state) {
      aisheCode = row.aisheCode || `U-UGC-${String(nextSyntheticId++).padStart(4, '0')}`;
      db.prepare(`
        INSERT OR IGNORE INTO colleges (
          aishe_code, raw_name, clean_name, normalized_key, state, district, website,
          management, college_type, university_type, year_of_establishment, status
        ) VALUES (?, ?, ?, ?, ?, '', ?, 'Private Un-Aided', 'Private University', 'State Private University', ?, 'pending')
      `).run(
        aisheCode,
        row.name,
        row.name,
        normalizeForDedup(row.name),
        row.state,
        row.website || '',
        row.stateActYear ? String(row.stateActYear) : ''
      );
      inserted++;
    }

    if (!aisheCode) continue;
    matched++;

    upsertInstitutionGovernance(db, {
      aisheCode,
      entityName: row.sponsoringBody || null,
      entityType: inferEntityType(row.sponsoringBody),
      state: row.state,
      sourceType: 'UGC_STATE_ACT',
      sourceUrl: row.sourceUrl,
      stateActName: row.stateActName,
      stateActYear: row.stateActYear,
      extractionConfidence: best ? best.sim : 0.9,
      verifiedStatus: 'auto_extracted',
    });
  }

  console.log(`Private Universities Sync: parsed=${ugcRows.length}, matched=${matched}, inserted=${inserted}`);
  return { parsed: ugcRows.length, matched, inserted };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : null;
  };
  syncPrivateUniversities({
    state: getArg('--state'),
    file: getArg('--file'),
    insertMissing: args.includes('--insert-missing'),
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = {
  parseUgcPrivateUniversityHtml,
  parseUgcPrivateUniversityJson,
  parsePrivateUnivFile,
  syncPrivateUniversities,
};
