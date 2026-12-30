const { getDb } = require('../core/db');
const { recordPortalSyncLog } = require('./portal_sync_utils');
const { syncUgcFakeUniversities } = require('./sync_ugc_fake_universities');
const { syncPci } = require('./sync_pci');
const { syncNmc } = require('./sync_nmc');
const { syncCoa } = require('./sync_coa');
const { syncDci } = require('./sync_dci');
const { syncUgcDeb } = require('./sync_ugc_deb');
const { syncUgcGeneral } = require('./sync_ugc_general');
const { syncInc } = require('./sync_inc');
const { syncBci } = require('./sync_bci');
const { syncNcte } = require('./sync_ncte');
const { syncIcar } = require('./sync_icar');

const ALL_CONNECTORS = {
  ugc_fake: { portalCode: 'UGC_FAKE', label: 'UGC Fake Universities', fn: syncUgcFakeUniversities },
  ugc_general: { portalCode: 'UGC_GENERAL', label: 'UGC Colleges (2(f)/12B)', fn: syncUgcGeneral },
  pci: { portalCode: 'PCI', label: 'Pharmacy Council of India (PCI)', fn: syncPci },
  nmc: { portalCode: 'NMC', label: 'National Medical Commission (NMC)', fn: syncNmc },
  coa: { portalCode: 'COA', label: 'Council of Architecture (COA)', fn: syncCoa },
  dci: { portalCode: 'DCI', label: 'Dental Council of India (DCI)', fn: syncDci },
  ugc_deb: { portalCode: 'UGC_DEB', label: 'UGC Distance Education Bureau (DEB)', fn: syncUgcDeb },
  inc: { portalCode: 'INC', label: 'Indian Nursing Council (INC)', fn: syncInc },
  bci: { portalCode: 'BCI', label: 'Bar Council of India (BCI)', fn: syncBci },
  ncte: { portalCode: 'NCTE', label: 'National Council for Teacher Education (NCTE)', fn: syncNcte },
  icar: { portalCode: 'ICAR', label: 'ICAR Agricultural Accreditation', fn: syncIcar },
};
const PHASE1_CONNECTORS = ALL_CONNECTORS;

async function syncAllPortals({
  db = getDb(),
  only = null,
  scope = 'SOUTH',
  dryRun = false,
  fetchFn,
} = {}) {
  const keys = Array.isArray(only) && only.length
    ? only.map((k) => k.trim().toLowerCase()).filter((k) => ALL_CONNECTORS[k])
    : Object.keys(ALL_CONNECTORS);

  const summary = [];
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const conn = ALL_CONNECTORS[key];
    console.log(`[${i + 1}/${keys.length}] Syncing ${conn.portalCode} (${conn.label})...`);
    try {
      const res = await conn.fn({ db, scope, dryRun, ...(fetchFn ? { fetchFn } : {}) });
      console.log(`  -> ${conn.portalCode}: ok (fetched=${res.fetched ?? 0}, matched=${res.matched ?? 0})`);
      summary.push({ portal: conn.portalCode, status: 'ok', ...res });
    } catch (err) {
      console.log(`  -> ${conn.portalCode}: error (${err.message})`);
      if (!dryRun) {
        recordPortalSyncLog(db, {
          portalCode: conn.portalCode,
          status: 'error',
          scope,
          fetchedCount: 0,
          matchedCount: 0,
          errorMessage: err.message,
        });
      }
      summary.push({ portal: conn.portalCode, status: 'error', error: err.message });
    }
  }
  return summary;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const all = args.includes('--all');
  const stateArg = args.find((a) => a.startsWith('--state='));
  const onlyArg = args.find((a) => a.startsWith('--only='));
  const scope = all ? 'ALL' : stateArg ? stateArg.split('=')[1] : 'SOUTH';
  const only = onlyArg ? onlyArg.split('=')[1].split(',') : null;

  console.log(`Starting Portal Sync (scope=${scope}, dryRun=${dryRun})...`);
  syncAllPortals({ only, scope, dryRun })
    .then((summary) => {
      console.table(
        summary.map((s) => ({
          Portal: s.portal,
          Status: s.status,
          Fetched: s.fetched ?? 0,
          Matched: s.matched ?? 0,
          Stored: s.stored ?? 0,
          Error: s.error || (s.errors && s.errors.join('; ')) || '',
        }))
      );
    })
    .catch((err) => {
      console.error('Portal sync orchestrator failed:', err);
      process.exitCode = 1;
    });
}

module.exports = {
  ALL_CONNECTORS,
  PHASE1_CONNECTORS,
  syncAllPortals,
};
