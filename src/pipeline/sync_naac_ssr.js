const { getDb } = require('../core/db');
const { parseNaacSsrSection6, upsertInstitutionGovernance } = require('../core/governance_parser');
const {
  normalizeWebsiteUrl,
  fetchWithTimeout,
  discoverLinksFromHtml,
  extractTextFromResponse,
} = require('./sync_aicte_disclosure');

const SSR_LINK_RE = /self[\s\-_]*study[\s\-_]*report|\bssr\b|naac[\s\-_]*ssr|iqac[\s\-_]*ssr|\bssr\.pdf/i;

/**
 * Discover and parse NAAC SSR Section 6 (Governance, Leadership and Management)
 * from a college's own website (non-CAPTCHA).
 */
async function discoverAndParseNaacSsr(db, col, { docUrlOverride = null, fetchFn = fetchWithTimeout } = {}) {
  const baseUrl = normalizeWebsiteUrl(docUrlOverride || col.website);
  if (!baseUrl) return { status: 'no_website' };

  const recordDoc = (docUrl, fetchStatus, httpStatus = null, errorMessage = null) => {
    db.prepare(`
      INSERT INTO governance_documents (aishe_code, doc_type, doc_url, fetch_status, http_status, error_message)
      VALUES (?, 'NAAC_SSR', ?, ?, ?, ?)
    `).run(col.aishe_code, docUrl, fetchStatus, httpStatus, errorMessage);
  };

  let targetUrl = docUrlOverride || null;
  if (!targetUrl) {
    let homeRes;
    try {
      homeRes = await fetchFn(baseUrl);
    } catch (err) {
      recordDoc(baseUrl, 'failed', null, err.message);
      return { status: 'fetch_failed', error: err.message };
    }
    if (!homeRes.ok) {
      recordDoc(baseUrl, 'failed', homeRes.status, `HTTP ${homeRes.status}`);
      return { status: 'fetch_failed', error: `HTTP ${homeRes.status}` };
    }
    const homeHtml = await homeRes.text();
    const candidates = discoverLinksFromHtml(homeHtml, homeRes.url || baseUrl, SSR_LINK_RE);
    if (!candidates.length) {
      recordDoc(baseUrl, 'not_found', homeRes.status, 'No SSR link found on website');
      return { status: 'no_link_found' };
    }
    targetUrl = candidates[0].url;
  }

  let docRes;
  try {
    docRes = await fetchFn(targetUrl);
  } catch (err) {
    recordDoc(targetUrl, 'failed', null, err.message);
    return { status: 'fetch_failed', url: targetUrl, error: err.message };
  }
  if (!docRes.ok) {
    recordDoc(targetUrl, 'failed', docRes.status, `HTTP ${docRes.status}`);
    return { status: 'fetch_failed', url: targetUrl, error: `HTTP ${docRes.status}` };
  }

  let extracted;
  try {
    extracted = await extractTextFromResponse(docRes);
  } catch (err) {
    recordDoc(targetUrl, 'failed', docRes.status, err.message);
    return { status: 'fetch_failed', url: targetUrl, error: err.message };
  }
  const sec6 = parseNaacSsrSection6(extracted.text);
  if (!sec6.found) {
    recordDoc(targetUrl, 'parsed_empty', docRes.status, 'Section 6 not found in SSR');
    return { status: 'parsed_empty', url: targetUrl };
  }

  upsertInstitutionGovernance(db, {
    aisheCode: col.aishe_code,
    state: col.state,
    sourceType: 'NAAC_SSR',
    sourceUrl: targetUrl,
    governanceSummary: sec6.summary,
    extractionConfidence: 0.85,
    verifiedStatus: 'auto_extracted',
    rawExcerpt: sec6.excerpt,
  });

  recordDoc(targetUrl, 'parsed', docRes.status, null);
  return { status: 'parsed', url: targetUrl, summary: sec6.summary };
}

/**
 * Optional enrichment for NAAC-accredited colleges with websites.
 */
async function syncNaacSsr({
  state = null,
  limit = 20,
  aisheCode = null,
  fetchFn = fetchWithTimeout,
} = {}) {
  const db = getDb();
  const clauses = [
    'c.is_duplicate = 0',
    "c.website IS NOT NULL AND length(trim(c.website)) > 0 AND c.website != '-'",
    'EXISTS (SELECT 1 FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code)',
  ];
  const params = [];
  if (aisheCode) {
    clauses.push('c.aishe_code = ?');
    params.push(aisheCode);
  }
  if (state) {
    clauses.push('c.state = ?');
    params.push(state);
  }

  const rows = db.prepare(`
    SELECT c.aishe_code, c.clean_name, c.state, c.website
    FROM colleges c
    WHERE ${clauses.join(' AND ')}
    ORDER BY CAST(COALESCE(NULLIF(c.year_of_establishment, ''), '0') AS INTEGER) DESC, c.aishe_code ASC
    LIMIT ?
  `).all(...params, Number(limit));

  const summary = { scanned: rows.length, parsed: 0, noLink: 0, failed: 0 };
  for (const col of rows) {
    const res = await discoverAndParseNaacSsr(db, col, { fetchFn });
    if (res.status === 'parsed') summary.parsed++;
    else if (res.status === 'no_link_found' || res.status === 'parsed_empty') summary.noLink++;
    else summary.failed++;
  }

  console.log(`NAAC SSR Sync: scanned=${summary.scanned}, parsed=${summary.parsed}, noLink=${summary.noLink}, failed=${summary.failed}`);
  return summary;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : null;
  };
  syncNaacSsr({
    state: getArg('--state'),
    limit: Number(getArg('--limit') || 20),
    aisheCode: getArg('--aishe'),
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { discoverAndParseNaacSsr, syncNaacSsr };
