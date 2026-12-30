const { PDFParse } = require('pdf-parse');

/**
 * Normalize a Trust / Society / Section 8 Company name for deduplication and matching.
 */
function normalizeEntityName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/\b(m\/s|shri|sri|late|smt|dr)\b\.?/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Infer legal entity type from name or descriptive text.
 */
function inferEntityType(text) {
  const s = String(text || '');
  if (/\b(section\s*8|sec\.?\s*8|non[-\s]?profit\s+company|company\s+act)\b/i.test(s)) return 'Section 8 Company';
  if (/\b(societ(?:y|ies)|mandal|sansth(?:a|e|an)|samit(?:i|hi)|sangh(?:a)?|parishad|association)\b/i.test(s)) return 'Society';
  if (/\b(trust|foundation|pratishthan(?:a)?|charitable)\b/i.test(s)) return 'Trust';
  if (/\b(government|govt\.?|ministry|state\s+legislature)\b/i.test(s)) return 'Government';
  return 'Other';
}

/**
 * Extract plain text from a PDF Buffer using pdf-parse v2.
 */
async function extractPdfText(buffer) {
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    return String(result?.text || '').trim();
  } finally {
    await parser.destroy().catch(() => {});
  }
}

function cleanField(val) {
  return String(val || '')
    .replace(/\s+/g, ' ')
    .replace(/^[:\-\s–]+|[:\-\s–]+$/g, '')
    .trim();
}

/**
 * Parse AICTE Mandatory Disclosure text for Trust/Society name,
 * registration number, registration date, and Trustees/Governing Council members.
 */
function parseMandatoryDisclosureText(text) {
  const raw = String(text || '');
  const lines = raw.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const flat = lines.join('\n');

  let entityName = '';
  const namePatterns = [
    /(?:name\s+(?:and\s+address\s+)?of\s+(?:the\s+)?(?:trust|society|company|sponsoring\s+body|organization|promoting\s+body)[^:\n]*[:\-]\s*)([^\n]{4,140})/i,
    /(?:trust\s*\/\s*society\s*\/\s*company\s+name[^:\n]*[:\-]\s*)([^\n]{4,140})/i,
    /(?:run\s+by\s+(?:the\s+)?)([A-Z][^\n]{4,120}?\b(?:Trust|Society|Foundation|Mandal|Sanstha|Samiti|Company)\b[^\n]{0,40})/i,
  ];
  for (const re of namePatterns) {
    const m = flat.match(re);
    if (m && m[1]) {
      const candidate = cleanField(m[1]).split(/\s{2,}|\s+(?:Address|Reg|Phone|Tel|Email|Website)\b/i)[0].trim();
      if (candidate.length >= 4 && !/^(yes|no|na|n\/a|nil)$/i.test(candidate)) {
        entityName = candidate;
        break;
      }
    }
  }

  let registrationNumber = '';
  const regPatterns = [
    /(?:registration\s*(?:no\.?|number)|regn?\.?\s*no\.?)\s*[:\-]?\s*([A-Z0-9][A-Z0-9\/\-\.\(\) ]{2,45})/i,
    /(?:registered\s+under\s+[^,\n]{3,60}\s+vide\s+no\.?)\s*[:\-]?\s*([A-Z0-9][A-Z0-9\/\-\.]{2,40})/i,
  ];
  for (const re of regPatterns) {
    const m = flat.match(re);
    if (m && m[1]) {
      const candidate = cleanField(m[1]).split(/\s+(?:dated|date|dt\.?|on|registration)\b/i)[0].trim();
      if (candidate.length >= 3 && !/^(na|n\/a|nil|none)$/i.test(candidate)) {
        registrationNumber = candidate;
        break;
      }
    }
  }

  let registrationDate = '';
  const datePatterns = [
    /(?:date\s+of\s+registration|registration\s+date|registered\s+on|regn?\.?\s*date)\s*[:\-]?\s*(\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{2,4}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})/i,
    /(?:dated|dt\.?)\s*[:\-]?\s*(\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{2,4})/i,
  ];
  for (const re of datePatterns) {
    const m = flat.match(re);
    if (m && m[1]) {
      registrationDate = cleanField(m[1]);
      break;
    }
  }

  // Extract Trustees / Governing Council / Board of Governors members
  const trustees = [];
  const seenTrustees = new Set();
  const sectionMatch = flat.match(
    /(?:members\s+of\s+(?:the\s+)?(?:trust|society|governing\s+(?:body|council)|board\s+of\s+governors)|list\s+of\s+(?:trustees|governing\s+council|directors))([\s\S]{0,3000})/i
  );
  const trusteeBlock = sectionMatch ? sectionMatch[1] : '';
  if (trusteeBlock) {
    const roleRe = /\b(Chairman|Chairperson|President|Vice[\s-]President|Secretary|Joint\s+Secretary|Treasurer|Managing\s+Trustee|Trustee|Member|Director|Nominee|Convenor|Principal|Ex[\s-]Officio)\b/i;
    for (const line of trusteeBlock.split('\n')) {
      if (trustees.length >= 25) break;
      if (/^(?:s\.?\s*no|sr\.?\s*no|name|designation|role|qualification|\d+\s*$)/i.test(line)) continue;
      if (/(?:^|\b)(?:organizational\s+chart|mechanism|grievance|anti[\s-]ragging|academic\s+advisory)/i.test(line) && trustees.length > 0) break;

      const rm = line.match(roleRe);
      if (rm) {
        const role = rm[1];
        const cleanedLine = line.replace(/^\d+[\.\)]\s*/, '').trim();
        const namePart = cleanField(cleanedLine.slice(0, rm.index)).replace(/\d+$/, '').trim();
        const afterRole = cleanField(cleanedLine.slice(rm.index + role.length));
        const name = namePart.length >= 3 ? namePart : cleanField(afterRole.split(/\s{2,}|,/)[0]);
        if (name && name.length >= 3 && name.length <= 80 && !seenTrustees.has(name.toLowerCase())) {
          seenTrustees.add(name.toLowerCase());
          trustees.push({ name, role, qualification: namePart.length >= 3 ? afterRole.slice(0, 80) : '' });
        }
      }
    }
  }

  let confidence = 0;
  if (entityName) confidence += 0.45;
  if (registrationNumber) confidence += 0.25;
  if (registrationDate) confidence += 0.15;
  if (trustees.length > 0) confidence += 0.15;

  return {
    entityName,
    entityType: inferEntityType(entityName || flat.slice(0, 600)),
    registrationNumber,
    registrationDate,
    trustees,
    confidence: Number(confidence.toFixed(2)),
    excerpt: lines.slice(0, 12).join(' | ').slice(0, 600),
  };
}

/**
 * Extract Section 6 / Criterion 6 (Governance, Leadership and Management)
 * from a NAAC Self-Study Report (SSR) text.
 */
function parseNaacSsrSection6(text) {
  const raw = String(text || '').replace(/\r/g, '');
  const m = raw.match(
    /(?:criterion\s*(?:vi|6)|section\s*6)\s*[:\-–\s]*governance,?\s*leadership\s*(?:and|&)\s*management([\s\S]{100,4500})/i
  );
  if (!m) return { found: false, summary: '', excerpt: '' };

  const body = m[1]
    .split(/(?:criterion\s*(?:vii|7)|section\s*7)\b/i)[0]
    .replace(/\s+/g, ' ')
    .trim();

  const summary = body.slice(0, 1400).trim();
  return {
    found: summary.length >= 50,
    summary,
    excerpt: summary.slice(0, 500),
  };
}

/**
 * Extract State Act title, year, and Sponsoring Body from Private University Act / UGC text.
 */
function parseStateActSponsoringBody(text) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  const actMatch = flat.match(/\b([A-Z][A-Za-z\s,&\-]{4,90}University\s+Act,?\s*(?:No\.?\s*\d+\s+of\s+)?(\d{4}))/);
  const stateActName = actMatch ? actMatch[1].trim() : '';
  const stateActYear = actMatch ? Number(actMatch[2]) : null;

  let sponsoringBody = '';
  const sponsorPatterns = [
    /(?:sponsoring\s+body|established\s+by|promoted\s+by|sponsored\s+by)\s*[:\-]?\s*([A-Z][A-Za-z0-9\s,&\.'’\-]{4,120}?\b(?:Trust|Society|Foundation|Section\s*8\s*Company|Company|Sanstha|Samiti|Mandal)\b)/i,
  ];
  for (const re of sponsorPatterns) {
    const m = flat.match(re);
    if (m && m[1]) {
      sponsoringBody = cleanField(m[1]);
      break;
    }
  }

  return {
    stateActName,
    stateActYear,
    sponsoringBody,
    entityType: inferEntityType(sponsoringBody || flat.slice(0, 400)),
  };
}

/**
 * Shared DB helper: upsert a governance_entities row (deduplicated by normalized_name + state)
 * and link it to institution_governance for an aishe_code.
 */
function upsertInstitutionGovernance(db, {
  aisheCode,
  entityName,
  entityType,
  registrationNumber = null,
  registrationDate = null,
  registrationAct = null,
  pan = null,
  darpanId = null,
  taxExempt12a = null,
  taxExempt1023c = null,
  taxExempt80g = null,
  taxVerifiedSource = null,
  state = null,
  sourceType,
  sourceUrl = null,
  stateActName = null,
  stateActYear = null,
  trustees = null,
  governanceSummary = null,
  extractionConfidence = 0,
  verifiedStatus = 'auto_extracted',
  rawExcerpt = null,
}) {
  let entityId = null;
  if (entityName && entityName.trim()) {
    const norm = normalizeEntityName(entityName);
    const existing = db.prepare(`
      SELECT id FROM governance_entities
      WHERE normalized_name = ? AND COALESCE(state, '') = COALESCE(?, '')
      LIMIT 1
    `).get(norm, state || '');

    if (existing) {
      entityId = existing.id;
      db.prepare(`
        UPDATE governance_entities
        SET entity_type = COALESCE(NULLIF(?, 'Other'), entity_type),
            registration_number = COALESCE(NULLIF(?, ''), registration_number),
            registration_date = COALESCE(NULLIF(?, ''), registration_date),
            registration_act = COALESCE(NULLIF(?, ''), registration_act),
            pan = COALESCE(NULLIF(?, ''), pan),
            darpan_id = COALESCE(NULLIF(?, ''), darpan_id),
            tax_exempt_12a = COALESCE(NULLIF(?, ''), tax_exempt_12a),
            tax_exempt_10_23c = COALESCE(NULLIF(?, ''), tax_exempt_10_23c),
            tax_exempt_80g = COALESCE(NULLIF(?, ''), tax_exempt_80g),
            tax_verified_source = COALESCE(NULLIF(?, ''), tax_verified_source),
            tax_verified_at = CASE WHEN ? IS NOT NULL AND ? != '' THEN datetime('now') ELSE tax_verified_at END,
            updated_at = datetime('now')
        WHERE id = ?
      `).run(
        entityType || 'Other',
        registrationNumber || '',
        registrationDate || '',
        registrationAct || '',
        pan || '',
        darpanId || '',
        taxExempt12a || '',
        taxExempt1023c || '',
        taxExempt80g || '',
        taxVerifiedSource || '',
        taxVerifiedSource || '',
        taxVerifiedSource || '',
        entityId
      );
    } else {
      const info = db.prepare(`
        INSERT INTO governance_entities (
          entity_name, normalized_name, entity_type, registration_number, registration_date,
          registration_act, pan, darpan_id, tax_exempt_12a, tax_exempt_10_23c, tax_exempt_80g,
          tax_verified_source, tax_verified_at, state
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        entityName.trim(),
        norm,
        entityType || inferEntityType(entityName),
        registrationNumber || null,
        registrationDate || null,
        registrationAct || null,
        pan || null,
        darpanId || null,
        taxExempt12a || 'Unknown',
        taxExempt1023c || 'Unknown',
        taxExempt80g || 'Unknown',
        taxVerifiedSource || null,
        taxVerifiedSource ? new Date().toISOString() : null,
        state || null
      );
      entityId = Number(info.lastInsertRowid);
    }
  }

  const existingInst = db.prepare(`SELECT * FROM institution_governance WHERE aishe_code = ?`).get(aisheCode);
  const trusteesJson = Array.isArray(trustees) && trustees.length > 0 ? JSON.stringify(trustees) : null;

  if (existingInst) {
    db.prepare(`
      UPDATE institution_governance
      SET entity_id = COALESCE(?, entity_id),
          source_type = CASE WHEN ? = 'MANUAL' OR verified_status != 'hil_verified' THEN ? ELSE source_type END,
          source_url = COALESCE(NULLIF(?, ''), source_url),
          state_act_name = COALESCE(NULLIF(?, ''), state_act_name),
          state_act_year = COALESCE(?, state_act_year),
          trustees_json = COALESCE(?, trustees_json),
          governance_summary = COALESCE(NULLIF(?, ''), governance_summary),
          extraction_confidence = MAX(COALESCE(extraction_confidence, 0), ?),
          verified_status = CASE WHEN verified_status = 'hil_verified' AND ? != 'hil_verified' THEN 'hil_verified' ELSE ? END,
          raw_excerpt = COALESCE(NULLIF(?, ''), raw_excerpt),
          updated_at = datetime('now')
      WHERE aishe_code = ?
    `).run(
      entityId,
      sourceType, sourceType,
      sourceUrl || '',
      stateActName || '',
      stateActYear || null,
      trusteesJson,
      governanceSummary || '',
      Number(extractionConfidence || 0),
      verifiedStatus, verifiedStatus,
      rawExcerpt || '',
      aisheCode
    );
  } else {
    db.prepare(`
      INSERT INTO institution_governance (
        aishe_code, entity_id, source_type, source_url, state_act_name, state_act_year,
        trustees_json, governance_summary, extraction_confidence, verified_status, raw_excerpt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      aisheCode,
      entityId,
      sourceType,
      sourceUrl || null,
      stateActName || null,
      stateActYear || null,
      trusteesJson,
      governanceSummary || null,
      Number(extractionConfidence || 0),
      verifiedStatus,
      rawExcerpt || null
    );
  }

  return { aisheCode, entityId };
}

module.exports = {
  normalizeEntityName,
  inferEntityType,
  extractPdfText,
  parseMandatoryDisclosureText,
  parseNaacSsrSection6,
  parseStateActSponsoringBody,
  upsertInstitutionGovernance,
};
