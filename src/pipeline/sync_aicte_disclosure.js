const { getDb } = require('../core/db');
const {
  extractPdfText,
  parseMandatoryDisclosureText,
  upsertInstitutionGovernance,
} = require('../core/governance_parser');

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function normalizeWebsiteUrl(raw) {
  const s = String(raw || '').trim();
  if (!s || s === '-' || s.toLowerCase() === 'na' || s.toLowerCase() === 'n/a' || /\s/.test(s)) return null;
  if (/^https?:\/\//i.test(s)) return s;
  return `https://${s}`;
}

async function fetchWithTimeout(url, timeoutMs = 15000) {
  try {
    return await fetch(url, {
      headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/pdf,*/*' },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (/^https:\/\//i.test(url)) {
      return await fetch(url.replace(/^https:\/\//i, 'http://'), {
        headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/pdf,*/*' },
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });
    }
    throw err;
  }
}

/**
 * Extract anchor links from HTML and score them against keyword regexes.
 */
function discoverLinksFromHtml(html, baseUrl, keywordRe) {
  const links = [];
  const seen = new Set();
  const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html || ''))) !== null) {
    const hrefRaw = m[1].trim();
    const label = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!hrefRaw || hrefRaw.startsWith('#') || hrefRaw.startsWith('mailto:') || hrefRaw.startsWith('javascript:')) continue;
    let absUrl;
    try {
      absUrl = new URL(hrefRaw, baseUrl).href;
    } catch {
      continue;
    }
    if (seen.has(absUrl)) continue;
    const hay = `${label} ${absUrl}`;
    if (keywordRe.test(hay)) {
      seen.add(absUrl);
      const isPdf = /\.pdf(\?|$)/i.test(absUrl);
      links.push({ url: absUrl, label, isPdf });
    }
  }
  return links.sort((a, b) => Number(b.isPdf) - Number(a.isPdf));
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, '\n')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

async function extractTextFromResponse(res) {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  const url = res.url || '';
  if (ct.includes('pdf') || /\.pdf(\?|$)/i.test(url)) {
    const buf = Buffer.from(await res.arrayBuffer());
    return { isPdf: true, text: await extractPdfText(buf) };
  }
  const html = await res.text();
  return { isPdf: false, text: stripHtml(html), html };
}

async function parseWithGeminiFallback(text) {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey || !text || text.length < 40) return null;
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const prompt = `Extract JSON from this AICTE Mandatory Disclosure text. Return ONLY valid JSON with keys: entityName (string), entityType ("Trust"|"Society"|"Section 8 Company"|"Government"|"Other"), registrationNumber (string), registrationDate (string), trustees (array of {name, role, qualification}). Text:\n${text.slice(0, 12000)}`;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json' },
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

const DISCLOSURE_LINK_RE = /mandatory[\s\-_]*disclosure|aicte[\s\-_]*disclosure|disclosure[\s\-_]*aicte|\bmandatory\b.*\.pdf|\bdisclosure\.pdf/i;

/**
 * Discover and parse AICTE Mandatory Disclosure for a single college row.
 */
async function discoverAndParseDisclosure(db, col, { docUrlOverride = null, useGemini = false, fetchFn = fetchWithTimeout } = {}) {
  const baseUrl = normalizeWebsiteUrl(docUrlOverride || col.website);
  if (!baseUrl) return { status: 'no_website' };

  const recordDoc = (docUrl, fetchStatus, httpStatus = null, errorMessage = null) => {
    db.prepare(`
      INSERT INTO governance_documents (aishe_code, doc_type, doc_url, fetch_status, http_status, error_message)
      VALUES (?, 'AICTE_MANDATORY_DISCLOSURE', ?, ?, ?, ?)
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
    const candidates = discoverLinksFromHtml(homeHtml, homeRes.url || baseUrl, DISCLOSURE_LINK_RE);
    if (!candidates.length) {
      recordDoc(baseUrl, 'not_found', homeRes.status, 'No Mandatory Disclosure link found on homepage');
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
  let parsed = parseMandatoryDisclosureText(extracted.text);

  // 2-hop: if targetUrl was an HTML landing page (e.g. /aicte/ or /mandatory-disclosure.php),
  // follow the best PDF link inside it.
  if (!extracted.isPdf && !parsed.entityName && !parsed.registrationNumber && extracted.html) {
    const subPdfs = discoverLinksFromHtml(
      extracted.html,
      docRes.url || targetUrl,
      /mandatory|disclosure|aicte|approval|eoa|trust|governance|society/i
    ).filter((l) => l.isPdf);
    if (subPdfs.length > 0) {
      try {
        const subRes = await fetchFn(subPdfs[0].url);
        if (subRes.ok) {
          targetUrl = subPdfs[0].url;
          extracted = await extractTextFromResponse(subRes);
          parsed = parseMandatoryDisclosureText(extracted.text);
        }
      } catch (_) {}
    }
  }

  if (useGemini && (!parsed.entityName || parsed.trustees.length === 0)) {
    const gem = await parseWithGeminiFallback(extracted.text);
    if (gem && gem.entityName) {
      parsed = {
        entityName: gem.entityName || parsed.entityName,
        entityType: gem.entityType || parsed.entityType,
        registrationNumber: gem.registrationNumber || parsed.registrationNumber,
        registrationDate: gem.registrationDate || parsed.registrationDate,
        trustees: Array.isArray(gem.trustees) && gem.trustees.length ? gem.trustees : parsed.trustees,
        confidence: Math.max(parsed.confidence, 0.8),
        excerpt: parsed.excerpt,
      };
    }
  }

  if (!parsed.entityName && !parsed.registrationNumber && parsed.trustees.length === 0) {
    recordDoc(targetUrl, 'parsed_empty', docRes.status, 'Could not extract trust or registration fields');
    return { status: 'parsed_empty', url: targetUrl };
  }

  upsertInstitutionGovernance(db, {
    aisheCode: col.aishe_code,
    entityName: parsed.entityName || col.clean_name,
    entityType: parsed.entityType,
    registrationNumber: parsed.registrationNumber,
    registrationDate: parsed.registrationDate,
    state: col.state,
    sourceType: 'AICTE_MD',
    sourceUrl: targetUrl,
    trustees: parsed.trustees,
    extractionConfidence: parsed.confidence,
    verifiedStatus: 'auto_extracted',
    rawExcerpt: parsed.excerpt,
  });

  recordDoc(targetUrl, 'parsed', docRes.status, null);
  return { status: 'parsed', url: targetUrl, parsed };
}

/**
 * Batch sync AICTE Mandatory Disclosures, prioritizing newest (2026 -> 2025 -> 2024...)
 * and unrated/non-NAAC Private institutions first.
 */
async function syncAicteDisclosure({
  state = null,
  limit = 25,
  aisheCode = null,
  year = null,
  minYear = null,
  includeAccredited = false,
  aicteOnly = false,
  retryAttempted = false,
  useGemini = false,
  fetchFn = fetchWithTimeout,
} = {}) {
  const db = getDb();
  const clauses = [
    'c.is_duplicate = 0',
    "c.website IS NOT NULL AND length(trim(c.website)) > 0 AND c.website != '-'",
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
  if (year) {
    clauses.push('CAST(c.year_of_establishment AS INTEGER) = ?');
    params.push(Number(year));
  }
  if (minYear) {
    clauses.push('CAST(c.year_of_establishment AS INTEGER) >= ?');
    params.push(Number(minYear));
  }
  if (!includeAccredited && !aisheCode) {
    clauses.push('NOT EXISTS (SELECT 1 FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code)');
    clauses.push('NOT EXISTS (SELECT 1 FROM nirf_rankings n WHERE n.matched_aishe_code = c.aishe_code)');
  }
  if (!retryAttempted && !aisheCode) {
    clauses.push("NOT EXISTS (SELECT 1 FROM governance_documents gd WHERE gd.aishe_code = c.aishe_code AND gd.doc_type = 'AICTE_MANDATORY_DISCLOSURE')");
  }
  if (aicteOnly) {
    clauses.push(`(
      lower(c.clean_name) LIKE '%engineering%'
      OR lower(c.clean_name) LIKE '%technology%'
      OR lower(c.clean_name) LIKE '%management%'
      OR lower(c.clean_name) LIKE '%pharmacy%'
      OR lower(c.clean_name) LIKE '%polytechnic%'
      OR lower(c.clean_name) LIKE '%architecture%'
      OR lower(c.clean_name) LIKE '%technical%'
      OR lower(c.clean_name) LIKE '%mba%'
      OR lower(c.clean_name) LIKE '%mca%'
    )`);
  }

  const rows = db.prepare(`
    SELECT c.aishe_code, c.clean_name, c.state, c.website, c.management, c.year_of_establishment
    FROM colleges c
    WHERE ${clauses.join(' AND ')}
    ORDER BY
      CAST(COALESCE(NULLIF(c.year_of_establishment, ''), '0') AS INTEGER) DESC,
      CASE WHEN c.management LIKE 'Private%' THEN 0 ELSE 1 END ASC,
      c.aishe_code ASC
    LIMIT ?
  `).all(...params, Number(limit));

  const summary = { scanned: rows.length, parsed: 0, noLink: 0, failed: 0 };
  for (const col of rows) {
    const res = await discoverAndParseDisclosure(db, col, { useGemini, fetchFn });
    if (res.status === 'parsed') summary.parsed++;
    else if (res.status === 'no_link_found' || res.status === 'parsed_empty') summary.noLink++;
    else summary.failed++;
  }

  console.log(`AICTE Disclosure Sync: scanned=${summary.scanned}, parsed=${summary.parsed}, noLink=${summary.noLink}, failed=${summary.failed}`);
  return summary;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : null;
  };
  const positional = args.filter((a, i) => !a.startsWith('--') && (i === 0 || !args[i - 1].startsWith('--')));
  syncAicteDisclosure({
    state: getArg('--state'),
    limit: Number(getArg('--limit') || positional[1] || 25),
    aisheCode: getArg('--aishe'),
    year: getArg('--year'),
    minYear: getArg('--min-year') || positional[0] || null,
    includeAccredited: args.includes('--include-accredited'),
    aicteOnly: args.includes('--aicte-only'),
    retryAttempted: args.includes('--retry-attempted'),
    useGemini: args.includes('--use-gemini'),
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = {
  normalizeWebsiteUrl,
  fetchWithTimeout,
  discoverLinksFromHtml,
  extractTextFromResponse,
  discoverAndParseDisclosure,
  syncAicteDisclosure,
};
