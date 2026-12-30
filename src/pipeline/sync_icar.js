const { getDb } = require('../core/db');
const {
  SOUTH_INDIA_STATES,
  fetchWithRetry,
  extractPdfTextFromUrl,
  normalizeStateName,
  replaceLiveSyncApprovals,
} = require('./portal_sync_utils');

const ICAR_LIST_URL = 'https://icar.org.in/en/updated-list-accreditation-agricultural-universitiescolleges-and-their-programs';

function extractIcarPdfUrls(html, baseUrl = ICAR_LIST_URL) {
  const urls = [...String(html || '').matchAll(/href=["']([^"']+\.pdf[^"']*)["']/gi)].map((m) => {
    try {
      return new URL(m[1], baseUrl).href;
    } catch {
      return m[1];
    }
  });
  return [...new Set(urls)];
}

function parseIcarPdfText(text, sourceUrl = ICAR_LIST_URL) {
  const rows = [];
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const stateRegex = new RegExp(`\\b(${SOUTH_INDIA_STATES.join('|')})\\b`, 'i');
  let currentState = '';

  for (const line of lines) {
    const stMatch = line.match(stateRegex);
    if (stMatch) currentState = normalizeStateName(stMatch[1]);
    if (!/\b(agricultur|horticultur|forestry|veterinary|fisheries|university|college)\b/i.test(line)) continue;
    if (/^(s\.?\s*no|name\s+of\s+(the\s+)?university|accredited)/i.test(line)) continue;

    const parts = line.split(/\s{2,}|\t/).map((p) => p.trim()).filter(Boolean);
    const cleaned = parts[0] && /^\d+\.?$/.test(parts[0]) ? parts.slice(1) : parts;
    const name = cleaned[0] || '';
    if (!name || name.length < 5) continue;

    const yrMatch = line.match(/\b(20\d{2}\s*[-–]\s*20?\d{2,4})\b/);
    rows.push({
      institution_name: name,
      course_name: 'Agriculture / Allied Sciences',
      academic_year: yrMatch ? yrMatch[0] : null,
      approval_status: 'Approved',
      state: currentState,
      source_url: sourceUrl,
    });
  }
  return rows;
}

async function syncIcar({
  db = getDb(),
  scope = 'SOUTH',
  dryRun = false,
  fetchFn = fetchWithRetry,
  parsePdfFn,
} = {}) {
  const res = await fetchFn(ICAR_LIST_URL);
  if (!res.ok) throw new Error(`ICAR HTTP ${res.status}`);
  const html = await res.text();
  const pdfUrls = extractIcarPdfUrls(html, ICAR_LIST_URL);
  if (!pdfUrls.length) {
    throw new Error('ICAR accreditation PDF links not found');
  }

  const allRows = [];
  const errors = [];
  for (const pdfUrl of pdfUrls) {
    try {
      const text = await extractPdfTextFromUrl(pdfUrl, { fetchFn, ...(parsePdfFn ? { parsePdfFn } : {}) });
      allRows.push(...parseIcarPdfText(text, pdfUrl));
    } catch (err) {
      errors.push(`${pdfUrl}: ${err.message}`);
    }
  }

  if (allRows.length === 0 && errors.length > 0) {
    throw new Error(`ICAR sync failed: ${errors.join('; ')}`);
  }

  const result = replaceLiveSyncApprovals(db, 'ICAR', allRows, {
    sourceUrl: ICAR_LIST_URL,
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
  syncIcar({ scope, dryRun })
    .then((r) => console.log('ICAR sync:', r))
    .catch((err) => {
      console.error('ICAR sync failed:', err.message);
      process.exitCode = 1;
    });
}

module.exports = {
  ICAR_LIST_URL,
  extractIcarPdfUrls,
  parseIcarPdfText,
  syncIcar,
};
