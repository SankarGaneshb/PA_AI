const { getDb } = require('../core/db');
const {
  SOUTH_INDIA_STATES,
  fetchWithRetry,
  extractPdfTextFromUrl,
  normalizeStateName,
  replaceLiveSyncApprovals,
} = require('./portal_sync_utils');

const BCI_LIST_URL = 'https://www.barcouncilofindia.org/info/recognised-universities-colleges';

function extractBciPdfUrls(html, baseUrl = BCI_LIST_URL) {
  const urls = [...String(html || '').matchAll(/(?:href|src)=["']([^"']+\.pdf[^"']*)["']/gi)].map((m) => {
    try {
      return new URL(m[1], baseUrl).href;
    } catch {
      return m[1];
    }
  });
  return [...new Set(urls)];
}

function parseBciPdfText(text, sourceUrl = BCI_LIST_URL) {
  const rows = [];
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const stateRegex = new RegExp(`\\b(${SOUTH_INDIA_STATES.join('|')})\\b`, 'i');
  let currentState = '';

  for (const line of lines) {
    const stMatch = line.match(stateRegex);
    if (stMatch) currentState = normalizeStateName(stMatch[1]);
    if (/^(state|sl\.?\s*no|affiliating\s+university)/i.test(line)) continue;

    // Look for law college / CLE lines mentioning LL.B. or Law
    if (!/\b(ll\.?\s*b|law\s+college|school\s+of\s+law|legal\s+studies|faculty\s+of\s+law)\b/i.test(line)) continue;
    const parts = line.split(/\s{2,}|\t/).map((p) => p.trim()).filter(Boolean);
    const name =
      parts.find((p) => /\b(college|school|academy|institute|faculty|studies)\b/i.test(p)) ||
      parts.find((p) => /\buniversity\b/i.test(p)) ||
      parts[0];
    if (!name) continue;

    const courseMatch = line.match(/\b(5\s*years?\s*[^,;]+LL\.?\s*B\.?|3\s*years?\s*LL\.?\s*B\.?|BA\s*LL\.?\s*B\.?|BBA\s*LL\.?\s*B\.?|B\.?Com\s*LL\.?\s*B\.?|LL\.?\s*B\.?)\b/i);
    const yrMatch = line.match(/\b(20\d{2}\s*[-–]\s*20?\d{2,4}|20\d{2})\b/);
    rows.push({
      institution_name: name,
      course_name: courseMatch ? courseMatch[0].trim() : 'LL.B.',
      academic_year: yrMatch ? yrMatch[0] : null,
      approval_status: 'Approved',
      state: currentState,
      source_url: sourceUrl,
    });
  }
  return rows;
}

async function syncBci({
  db = getDb(),
  scope = 'SOUTH',
  dryRun = false,
  fetchFn = fetchWithRetry,
  parsePdfFn,
} = {}) {
  const res = await fetchFn(BCI_LIST_URL);
  if (!res.ok) throw new Error(`BCI HTTP ${res.status}`);
  const html = await res.text();
  const pdfUrls = extractBciPdfUrls(html, BCI_LIST_URL);
  if (!pdfUrls.length) {
    throw new Error('BCI CLE PDF link not found on /info/recognised-universities-colleges');
  }

  const allRows = [];
  const errors = [];
  for (const pdfUrl of pdfUrls) {
    try {
      const text = await extractPdfTextFromUrl(pdfUrl, { fetchFn, ...(parsePdfFn ? { parsePdfFn } : {}) });
      allRows.push(...parseBciPdfText(text, pdfUrl));
    } catch (err) {
      errors.push(`${pdfUrl}: ${err.message}`);
    }
  }

  if (allRows.length === 0 && errors.length > 0) {
    throw new Error(`BCI sync failed: ${errors.join('; ')}`);
  }

  const result = replaceLiveSyncApprovals(db, 'BCI', allRows, {
    sourceUrl: pdfUrls[0] || BCI_LIST_URL,
    scope,
    dryRun,
  });
  return { ...result, errors };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const all = args.includes('--all');
  const stateArg = args.find((a) => a.startsWith('--state='));
  const scope = all ? 'ALL' : stateArg ? stateArg.split('=')[1] : 'SOUTH';
  syncBci({ scope, dryRun })
    .then((r) => console.log('BCI sync:', r))
    .catch((err) => {
      console.error('BCI sync failed:', err.message);
      process.exitCode = 1;
    });
}

module.exports = {
  BCI_LIST_URL,
  extractBciPdfUrls,
  parseBciPdfText,
  syncBci,
};
