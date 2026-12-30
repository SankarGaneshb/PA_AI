const { getDb } = require('../core/db');
const { tokenSimilarity } = require('../core/parser');
const {
  extractHtmlTables,
  fetchWithRetry,
  normalizeStateName,
  isStateInScope,
  buildCollegeMatcher,
  recordPortalSyncLog,
} = require('./portal_sync_utils');

const UGC_FAKE_UNIV_URL = 'https://www.ugc.gov.in/universitydetails/Fakeuniversity';

function parseUgcFakeUniversitiesHtml(html, sourceUrl = UGC_FAKE_UNIV_URL) {
  const tables = extractHtmlTables(html);
  const results = [];
  for (const tbl of tables) {
    for (const row of tbl.rows) {
      const cells = row.cells.filter(Boolean);
      if (!cells.length) continue;
      // Typical UGC table: S.No | State | Name & Address (or Name | State | Address)
      let name = '';
      let state = '';
      let address = '';
      if (row.obj && Object.keys(row.obj).length) {
        const entries = Object.entries(row.obj);
        for (const [k, v] of entries) {
          if (/state/i.test(k)) state = v;
          else if (/name|university|institution/i.test(k)) name = v;
          else if (/address|location/i.test(k)) address = v;
        }
      }
      if (!name && cells.length >= 2) {
        // Fallback positional: skip leading serial number
        const startIdx = /^\d+\.?$/.test(cells[0]) ? 1 : 0;
        if (cells.length - startIdx >= 2) {
          const a = cells[startIdx];
          const b = cells[startIdx + 1];
          // Heuristic: shorter token without "University/Vidya/Institute" is likely state
          if (a.length <= 28 && !/university|vidya|institute|sansthan|vishwa/i.test(a)) {
            state = a;
            name = b;
            address = cells.slice(startIdx + 2).join(', ');
          } else {
            name = a;
            state = b;
            address = cells.slice(startIdx + 2).join(', ');
          }
        } else {
          name = cells[startIdx];
        }
      }
      if (!name || /name\s+of\s+(the\s+)?university|fake\s+universities/i.test(name)) continue;
      results.push({
        institution_name: name.trim(),
        state: normalizeStateName(state),
        address: address.trim() || null,
        source_url: sourceUrl,
      });
    }
  }
  return results;
}

async function syncUgcFakeUniversities({
  db = getDb(),
  scope = 'SOUTH',
  dryRun = false,
  fetchFn = fetchWithRetry,
} = {}) {
  const res = await fetchFn(UGC_FAKE_UNIV_URL);
  if (!res.ok) throw new Error(`UGC Fake Universities HTTP ${res.status}`);
  const html = await res.text();
  const parsed = parseUgcFakeUniversitiesHtml(html, UGC_FAKE_UNIV_URL);
  const scoped = parsed.filter((r) => !r.state || isStateInScope(r.state, scope));

  const matcher = buildCollegeMatcher(db);
  const collegesWithUniv = db
    .prepare(`SELECT aishe_code, clean_name, university_name, state FROM colleges WHERE is_duplicate = 0`)
    .all();

  const prepared = scoped.map((r) => {
    const fakeNameOnly = String(r.institution_name || '').split(',')[0].trim();
    let { matched_aishe_code, match_confidence } = matcher.match({ name: fakeNameOnly, state: r.state });
    if (match_confidence < 0.95) {
      matched_aishe_code = null;
      match_confidence = 0;
    }
    if (!matched_aishe_code) {
      for (const c of collegesWithUniv) {
        if (!c.university_name) continue;
        const sim = tokenSimilarity(c.university_name, fakeNameOnly);
        if (sim >= 0.95 && sim > match_confidence) {
          matched_aishe_code = c.aishe_code;
          match_confidence = Number(sim.toFixed(3));
        }
      }
    }
    return { ...r, matched_aishe_code, match_confidence };
  });

  const matchedCount = prepared.filter((p) => p.matched_aishe_code).length;
  if (dryRun) {
    return { fetched: prepared.length, matched: matchedCount, stored: 0, dryRun: true, sample: prepared.slice(0, 5) };
  }

  db.exec('BEGIN');
  try {
    db.prepare(`DELETE FROM ugc_fake_universities`).run();
    const ins = db.prepare(`
      INSERT INTO ugc_fake_universities (institution_name, state, address, matched_aishe_code, match_confidence, source_url)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const p of prepared) {
      ins.run(p.institution_name, p.state || null, p.address, p.matched_aishe_code, p.match_confidence, p.source_url);
    }
    recordPortalSyncLog(db, {
      portalCode: 'UGC_FAKE',
      status: 'ok',
      scope,
      fetchedCount: prepared.length,
      matchedCount,
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { fetched: prepared.length, matched: matchedCount, stored: prepared.length, dryRun: false };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const all = args.includes('--all');
  const stateArg = args.find((a) => a.startsWith('--state='));
  const scope = all ? 'ALL' : stateArg ? stateArg.split('=')[1] : 'SOUTH';
  syncUgcFakeUniversities({ scope, dryRun })
    .then((r) => console.log('UGC Fake Universities sync:', r))
    .catch((err) => {
      console.error('UGC Fake Universities sync failed:', err.message);
      process.exitCode = 1;
    });
}

module.exports = {
  UGC_FAKE_UNIV_URL,
  parseUgcFakeUniversitiesHtml,
  syncUgcFakeUniversities,
};
