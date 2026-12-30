const { getDb } = require('../core/db');
const {
  SOUTH_INDIA_STATES,
  fetchWithRetry,
  extractPdfTextFromUrl,
  normalizeStateName,
  replaceLiveSyncApprovals,
} = require('./portal_sync_utils');

const INC_LIST_URLS = [
  'https://www.indiannursingcouncil.org/nursing-institute-for-the-year-2025-26-and-2026-27',
  'https://www.indiannursingcouncil.org/nursing-institute-for-the-year-2024-25',
];
const INC_LIST_URL = INC_LIST_URLS[0];

function extractIncPdfLinks(html, baseUrl = INC_LIST_URL) {
  const links = [...String(html || '').matchAll(/href=["']([^"']+\.pdf[^"']*)["']/gi)].map((m) => {
    try {
      return new URL(m[1], baseUrl).href;
    } catch {
      return m[1];
    }
  });
  const withdrawalPdfs = links.filter((u) => /withdraw/i.test(u));
  const suitablePdfs = links.filter((u) => /nursingreport|suitable|listofnursing/i.test(u));
  return { withdrawalPdfs: [...new Set(withdrawalPdfs)], suitablePdfs: [...new Set(suitablePdfs)] };
}

function parseIncPdfText(text, { status = 'Approved', sourceUrl = INC_LIST_URL } = {}) {
  const rows = [];
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let currentState = '';
  const stateRegex = new RegExp(`\\b(${SOUTH_INDIA_STATES.join('|')})\\b`, 'i');

  for (const line of lines) {
    const stMatch = line.match(stateRegex);
    if (stMatch && line.length < 45) {
      currentState = normalizeStateName(stMatch[1]);
      continue;
    }
    // Match numbered rows: "123  College of Nursing, District ...  B.Sc(N)  60"
    const m = line.match(/^\d+\s+(.+?)(?:\s{2,}|\t)(.+)$/);
    if (!m) continue;
    const rowState = stMatch ? normalizeStateName(stMatch[1]) : currentState;
    const name = m[1].replace(/\s+/g, ' ').trim();
    if (!name || /institution\s+name|sl\.?\s*no/i.test(name)) continue;

    const progMatch = line.match(/\b(B\.?\s*Sc\s*\(?\s*N\s*\)?|M\.?\s*Sc\s*\(?\s*N\s*\)?|P\.?\s*B\.?\s*B\.?\s*Sc|GNM|ANM)\b/i);
    const intakeMatch = line.match(/\b(\d{1,3})\s*$/);
    rows.push({
      institution_name: name,
      course_name: progMatch ? progMatch[1].replace(/\s+/g, '') : 'Nursing',
      approval_status: status,
      intake: intakeMatch ? Number(intakeMatch[1]) : null,
      state: rowState,
      source_url: sourceUrl,
    });
  }
  return rows;
}

async function syncInc({
  db = getDb(),
  scope = 'SOUTH',
  dryRun = false,
  fetchFn = fetchWithRetry,
  parsePdfFn,
} = {}) {
  const suitableSet = new Set();
  const withdrawalSet = new Set();
  for (const pageUrl of INC_LIST_URLS) {
    try {
      const res = await fetchFn(pageUrl);
      if (!res.ok) continue;
      const html = await res.text();
      const { withdrawalPdfs, suitablePdfs } = extractIncPdfLinks(html, pageUrl);
      suitablePdfs.forEach((u) => suitableSet.add(u));
      withdrawalPdfs.forEach((u) => withdrawalSet.add(u));
    } catch (_) {
      // continue to next page
    }
  }
  const suitablePdfs = [...suitableSet];
  const withdrawalPdfs = [...withdrawalSet];

  const allRows = [];
  const errors = [];

  for (const pdfUrl of suitablePdfs) {
    try {
      const text = await extractPdfTextFromUrl(pdfUrl, { fetchFn, ...(parsePdfFn ? { parsePdfFn } : {}) });
      allRows.push(...parseIncPdfText(text, { status: 'Approved', sourceUrl: pdfUrl }));
    } catch (err) {
      errors.push(`Suitable PDF: ${err.message}`);
    }
  }
  for (const pdfUrl of withdrawalPdfs) {
    try {
      const text = await extractPdfTextFromUrl(pdfUrl, { fetchFn, ...(parsePdfFn ? { parsePdfFn } : {}) });
      allRows.push(...parseIncPdfText(text, { status: 'Withdrawn', sourceUrl: pdfUrl }));
    } catch (err) {
      errors.push(`Withdrawal PDF: ${err.message}`);
    }
  }

  if (allRows.length === 0 && errors.length > 0) {
    throw new Error(`INC sync failed: ${errors.join('; ')}`);
  }

  const result = replaceLiveSyncApprovals(db, 'INC', allRows, {
    sourceUrl: INC_LIST_URL,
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
  syncInc({ scope, dryRun })
    .then((r) => console.log('INC sync:', r))
    .catch((err) => {
      console.error('INC sync failed:', err.message);
      process.exitCode = 1;
    });
}

module.exports = {
  INC_LIST_URL,
  extractIncPdfLinks,
  parseIncPdfText,
  syncInc,
};
