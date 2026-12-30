const { getDb } = require('../core/db');
const { extractTrustPrefix } = require('../core/parser');
const { inferEntityType, upsertInstitutionGovernance } = require('../core/governance_parser');

/**
 * Seed governance_entities and institution_governance from existing
 * Trust/Society/Mandal/Sansthe prefixes in colleges.clean_name.
 */
function seedGovernanceFromPrefixes({ state = null, minYear = null } = {}) {
  const db = getDb();
  const clauses = ['is_duplicate = 0'];
  const params = [];
  if (state) {
    clauses.push('state = ?');
    params.push(state);
  }
  if (minYear) {
    clauses.push('CAST(year_of_establishment AS INTEGER) >= ?');
    params.push(Number(minYear));
  }

  const rows = db.prepare(`
    SELECT aishe_code, clean_name, state
    FROM colleges
    WHERE ${clauses.join(' AND ')}
    ORDER BY CAST(year_of_establishment AS INTEGER) DESC, aishe_code ASC
  `).all(...params);

  let seeded = 0;
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      const { trustName } = extractTrustPrefix(r.clean_name);
      if (!trustName) continue;
      upsertInstitutionGovernance(db, {
        aisheCode: r.aishe_code,
        entityName: trustName,
        entityType: inferEntityType(trustName),
        state: r.state,
        sourceType: 'NAME_PREFIX',
        extractionConfidence: 0.6,
        verifiedStatus: 'unverified',
      });
      seeded++;
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  console.log(`Seeded ${seeded} institutions with Trust/Society prefixes (scanned ${rows.length}).`);
  return { scanned: rows.length, seeded };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : null;
  };
  seedGovernanceFromPrefixes({
    state: getArg('--state'),
    minYear: getArg('--min-year'),
  });
}

module.exports = { seedGovernanceFromPrefixes };
