const { tokenSimilarity, extractTrustPrefix, matchesDistrictOrCity } = require('../core/parser');
const { extractPdfText } = require('../core/governance_parser');
const { normalizeApprovalStatus } = require('./import_council_approvals');

const SOUTH_INDIA_STATES = [
  'Andhra Pradesh',
  'Karnataka',
  'Kerala',
  'Tamil Nadu',
  'Telangana',
  'Puducherry',
  'Pondicherry',
  'Lakshadweep',
];

const SOUTH_INDIA_SET = new Set(SOUTH_INDIA_STATES.map((s) => s.toLowerCase()));

function normalizeStateName(raw) {
  const s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const low = s.toLowerCase();
  if (low === 'pondicherry' || low === 'puducherry') return 'Puducherry';
  if (low === 'andhra pradesh' || low === 'ap') return 'Andhra Pradesh';
  if (low === 'tamil nadu' || low === 'tamilnadu' || low === 'tn') return 'Tamil Nadu';
  if (low === 'telangana' || low === 'ts') return 'Telangana';
  if (low === 'karnataka' || low === 'ka') return 'Karnataka';
  if (low === 'kerala' || low === 'kl') return 'Kerala';
  if (low === 'lakshadweep') return 'Lakshadweep';
  return s;
}

function isStateInScope(rawState, scope = 'SOUTH') {
  if (!scope || String(scope).toUpperCase() === 'ALL') return true;
  const norm = normalizeStateName(rawState);
  if (!norm) return false;
  if (String(scope).toUpperCase() === 'SOUTH') {
    return SOUTH_INDIA_SET.has(norm.toLowerCase());
  }
  return norm.toLowerCase() === normalizeStateName(scope).toLowerCase();
}

function stripHtmlTags(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractHtmlTables(html) {
  const tables = [];
  const tableMatches = String(html || '').match(/<table[^>]*>[\s\S]*?<\/table>/gi) || [];
  for (const tbl of tableMatches) {
    const trs = tbl.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || [];
    if (!trs.length) continue;
    let headers = [];
    const rows = [];
    for (const tr of trs) {
      const ths = tr.match(/<th[^>]*>[\s\S]*?<\/th>/gi);
      const tds = tr.match(/<td[^>]*>[\s\S]*?<\/td>/gi);
      if (ths && ths.length && !headers.length && (!tds || !tds.length)) {
        headers = ths.map((h) => stripHtmlTags(h));
        continue;
      }
      if (!tds || !tds.length) continue;
      const cells = tds.map((d) => stripHtmlTags(d));
      const links = [...tr.matchAll(/href=["']([^"']+)["']/gi)].map((m) => m[1]);
      if (!headers.length && cells.some((c) => /name|college|institution|state|university/i.test(c))) {
        headers = cells;
        continue;
      }
      const obj = {};
      if (headers.length) {
        headers.forEach((h, idx) => {
          if (h) obj[h] = cells[idx] ?? '';
        });
      }
      rows.push({ cells, obj, links });
    }
    if (rows.length) tables.push({ headers, rows });
  }
  return tables;
}

async function fetchWithRetry(url, { timeoutMs = 20000, retries = 1, headers = {}, fetchFn = fetch } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchFn(url, {
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) PA-AI-Atlas/1.0',
          Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
          ...headers,
        },
      });
      clearTimeout(timer);
      if (res.status >= 500 && attempt < retries) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        continue;
      }
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
      }
    }
  }
  throw lastErr;
}

function buildCollegeMatcher(db) {
  const colleges = db
    .prepare(
      `SELECT aishe_code, clean_name, university_name, state, district, extracted_address
       FROM colleges WHERE is_duplicate = 0`
    )
    .all();

  const byAishe = new Map(colleges.map((c) => [c.aishe_code.toUpperCase(), c]));
  const byExactNameState = new Map();
  const byStateToken = new Map();
  const byState = new Map();
  const STOP_WORDS = new Set(['college', 'colleges', 'institute', 'institution', 'university', 'school', 'arts', 'science', 'commerce', 'education', 'government', 'govt', 'degree', 'women', 'womens', 'and', 'the', 'for', 'of', 'in']);
  const sigTokens = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));

  for (const c of colleges) {
    const k = normalizeStateName(c.state).toLowerCase();
    if (!byState.has(k)) byState.set(k, []);
    byState.get(k).push(c);
    const normClean = String(c.clean_name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (normClean) byExactNameState.set(`${k}|${normClean}`, c);
    for (const tok of sigTokens(c.clean_name)) {
      const tk = `${k}|${tok}`;
      if (!byStateToken.has(tk)) byStateToken.set(tk, []);
      byStateToken.get(tk).push(c);
    }
  }

  return {
    match({ aishe = '', name = '', state = '', district = '' } = {}) {
      const code = String(aishe || '').trim().toUpperCase();
      if (code && byAishe.has(code)) {
        return { matched_aishe_code: byAishe.get(code).aishe_code, match_confidence: 1.0 };
      }
      const clean = String(name || '').trim();
      if (!clean) return { matched_aishe_code: null, match_confidence: 0 };

      const normState = normalizeStateName(state).toLowerCase();
      const normClean = clean.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const exactHit = byExactNameState.get(`${normState}|${normClean}`);
      if (exactHit) {
        return { matched_aishe_code: exactHit.aishe_code, match_confidence: 0.99 };
      }

      const toks = sigTokens(clean);
      let candidates;
      if (normState && toks.length) {
        const counts = new Map();
        for (const tok of toks) {
          for (const c of (byStateToken.get(`${normState}|${tok}`) || [])) {
            counts.set(c, (counts.get(c) || 0) + 1);
          }
        }
        candidates = [...counts.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 40)
          .map((e) => e[0]);
      } else {
        candidates = normState ? (byState.get(normState) || []).slice(0, 200) : colleges.slice(0, 200);
      }
      let bestCode = null;
      let bestConf = 0;

      for (const c of candidates) {
        const { campusName } = extractTrustPrefix(c.clean_name);
        const sim = Math.max(tokenSimilarity(c.clean_name, clean), tokenSimilarity(campusName, clean));
        if (sim < 0.7) continue;
        const distOk = !district || matchesDistrictOrCity(`${district}, ${state}`, c.district, c.extracted_address);
        const conf = Number((sim * (distOk ? 1 : 0.85)).toFixed(3));
        if (conf >= 0.7 && conf > bestConf) {
          bestConf = conf;
          bestCode = c.aishe_code;
        }
      }
      return { matched_aishe_code: bestCode, match_confidence: bestConf };
    },
  };
}

function recordPortalSyncLog(db, { portalCode, status, scope = 'SOUTH', fetchedCount = 0, matchedCount = 0, errorMessage = null }) {
  db.prepare(`
    INSERT INTO portal_sync_log (portal_code, status, scope, fetched_count, matched_count, error_message, last_synced_at)
    VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(portal_code) DO UPDATE SET
      status = excluded.status,
      scope = excluded.scope,
      fetched_count = excluded.fetched_count,
      matched_count = excluded.matched_count,
      error_message = excluded.error_message,
      last_synced_at = datetime('now')
  `).run(portalCode, status, scope, fetchedCount, matchedCount, errorMessage);
}

function replaceLiveSyncApprovals(db, councilCode, rows, { sourceUrl = null, scope = 'SOUTH', dryRun = false } = {}) {
  const matcher = buildCollegeMatcher(db);
  const prepared = [];
  let matched = 0;

  for (const r of rows) {
    const name = String(r.institution_name || '').trim();
    if (!name) continue;
    const state = normalizeStateName(r.state);
    if (!isStateInScope(state, scope)) continue;

    const { matched_aishe_code, match_confidence } = matcher.match({
      aishe: r.aishe_code,
      name,
      state,
      district: r.district,
    });
    if (matched_aishe_code) matched++;

    prepared.push({
      council_code: councilCode,
      institution_name: name,
      course_name: r.course_name ? String(r.course_name).trim() : null,
      academic_year: r.academic_year ? String(r.academic_year).trim() : null,
      approval_status: normalizeApprovalStatus(r.approval_status || 'Approved'),
      intake: Number.isFinite(Number(r.intake)) && Number(r.intake) > 0 ? Number(r.intake) : null,
      state: state || null,
      district: r.district ? String(r.district).trim() : null,
      matched_aishe_code,
      match_confidence,
      source_url: r.source_url || sourceUrl || null,
      notes: r.notes ? String(r.notes).trim() : null,
    });
  }

  if (dryRun) {
    return { fetched: prepared.length, matched, stored: 0, dryRun: true, sample: prepared.slice(0, 5) };
  }

  const insert = db.prepare(`
    INSERT INTO council_approvals (
      council_code, institution_name, course_name, academic_year, approval_status,
      intake, state, district, matched_aishe_code, match_confidence, source_url, source_type, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'LIVE_SYNC', ?)
  `);

  db.exec('BEGIN');
  try {
    db.prepare(`DELETE FROM council_approvals WHERE council_code = ? AND source_type = 'LIVE_SYNC'`).run(councilCode);
    for (const p of prepared) {
      insert.run(
        p.council_code,
        p.institution_name,
        p.course_name,
        p.academic_year,
        p.approval_status,
        p.intake,
        p.state,
        p.district,
        p.matched_aishe_code,
        p.match_confidence,
        p.source_url,
        p.notes
      );
    }
    recordPortalSyncLog(db, {
      portalCode: councilCode,
      status: 'ok',
      scope,
      fetchedCount: prepared.length,
      matchedCount: matched,
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { fetched: prepared.length, matched, stored: prepared.length, dryRun: false };
}

async function extractPdfTextFromUrl(url, { timeoutMs = 30000, fetchFn = fetchWithRetry, parsePdfFn = extractPdfText } = {}) {
  const res = await fetchFn(url, { timeoutMs });
  if (!res.ok) throw new Error(`PDF fetch HTTP ${res.status} for ${url}`);
  if (typeof res.arrayBuffer === 'function') {
    const buf = Buffer.from(await res.arrayBuffer());
    return parsePdfFn(buf);
  }
  return String(await res.text());
}

module.exports = {
  SOUTH_INDIA_STATES,
  normalizeStateName,
  isStateInScope,
  stripHtmlTags,
  extractHtmlTables,
  fetchWithRetry,
  extractPdfTextFromUrl,
  buildCollegeMatcher,
  recordPortalSyncLog,
  replaceLiveSyncApprovals,
};
