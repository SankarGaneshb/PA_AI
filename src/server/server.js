const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const XLSX = require('xlsx');
const { getDb } = require('../core/db');
const { exportMyMaps } = require('../pipeline/export_mymaps');
const { extractTrustPrefix } = require('../core/parser');
const { runTriage } = require('../pipeline/triage');
const { parseNaacWorkbook, ingestNaacRows } = require('../pipeline/import_naac');
const { syncNirf } = require('../pipeline/sync_nirf');
const { geocodeBatch } = require('../pipeline/geocode');
const { fetchCollegeInsight } = require('../pipeline/insights_gemini');
const {
  extractPdfText,
  parseMandatoryDisclosureText,
  parseNaacSsrSection6,
  parseStateActSponsoringBody,
  upsertInstitutionGovernance,
} = require('../core/governance_parser');
const { discoverAndParseDisclosure } = require('../pipeline/sync_aicte_disclosure');
const { discoverAndParseNaacSsr } = require('../pipeline/sync_naac_ssr');
const {
  STATUTORY_COUNCILS,
  PARENT_VERIFICATION_RULE,
  UNIVERSAL_VERIFICATION_STEPS,
  COURSE_VERIFICATION_GUIDES,
  detectStatutoryCouncils,
  buildCollegeParentReport,
} = require('../core/council_verification');
const {
  DATA_SOURCES_GUIDE,
  STAKEHOLDER_PERSONAS,
  buildStakeholderReport,
} = require('../core/stakeholder_ecosystem');
const {
  VALID_COUNCILS,
  parseCouncilWorkbook,
  ingestCouncilRows,
  normalizeApprovalStatus,
} = require('../pipeline/import_council_approvals');

const PORT = Number(process.env.PORT || 3456);
const _pdfUrlStatusCache = new Map();

async function filterWorkingPdfUrls(urls = []) {
  const valid = new Set();
  const now = Date.now();
  await Promise.all(
    [...new Set(urls.filter(Boolean))].map(async (u) => {
      const cached = _pdfUrlStatusCache.get(u);
      if (cached && now - cached.ts < 3600_000) {
        if (cached.ok) valid.add(u);
        return;
      }
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 2000);
      try {
        const res = await fetch(u, { method: 'HEAD', signal: ctrl.signal });
        clearTimeout(timer);
        const ok = res.ok;
        _pdfUrlStatusCache.set(u, { ok, ts: now });
        if (ok) valid.add(u);
      } catch {
        clearTimeout(timer);
        _pdfUrlStatusCache.set(u, { ok: false, ts: now });
      }
    })
  );
  return valid;
}
const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');
const EVIDENCE_DIR = path.join(__dirname, '..', '..', 'data', 'evidence');
const GEO_PATH = path.join(__dirname, '..', '..', 'data', 'india_states.geojson');
const ALLOWED_EVIDENCE_MIMES = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/webp', '.webp'],
  ['application/pdf', '.pdf'],
]);
const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;

function isAdminPinAuthorized(req, body = {}) {
  const configured = String(process.env.PA_AI_ADMIN_PIN || '').trim();
  if (!configured) return true;
  const provided = String(req.headers['x-admin-pin'] || body.admin_pin || '').trim();
  return provided === configured;
}
let cachedGeoFeatures = null;

function getGeoFeatures() {
  if (cachedGeoFeatures) return cachedGeoFeatures;
  if (!fs.existsSync(GEO_PATH)) return [];
  const parsed = JSON.parse(fs.readFileSync(GEO_PATH, 'utf8'));
  cachedGeoFeatures = parsed.features || [];
  return cachedGeoFeatures;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 15e6) reject(new Error('Body too large'));
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch (e) {
        reject(e);
      }
    });
  });
}

function startServer(port = PORT) {
  const db = getDb();

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://127.0.0.1:${port}`);
      const pathname = url.pathname;

      if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        const html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(html);
      }

      if (req.method === 'GET' && pathname === '/api/stats') {
        const summary = db.prepare(`
          SELECT
            COUNT(*) as total,
            SUM(CASE WHEN is_duplicate = 1 THEN 1 ELSE 0 END) as duplicates,
            SUM(CASE WHEN is_duplicate = 0 AND status = 'geocoded' THEN 1 ELSE 0 END) as geocoded,
            SUM(CASE WHEN is_duplicate = 0 AND status = 'approved' THEN 1 ELSE 0 END) as approved,
            SUM(CASE WHEN is_duplicate = 0 AND status = 'needs_review' THEN 1 ELSE 0 END) as needs_review,
            SUM(CASE WHEN is_duplicate = 0 AND status = 'not_found' THEN 1 ELSE 0 END) as not_found,
            SUM(CASE WHEN is_duplicate = 0 AND status = 'pending' THEN 1 ELSE 0 END) as pending
          FROM colleges
        `).get();

        const byState = db.prepare(`
          SELECT state,
            COUNT(*) as total,
            SUM(CASE WHEN is_duplicate = 0 AND status IN ('geocoded', 'approved') THEN 1 ELSE 0 END) as mapped,
            SUM(CASE WHEN is_duplicate = 0 AND status = 'needs_review' THEN 1 ELSE 0 END) as needs_review,
            SUM(CASE WHEN is_duplicate = 1 THEN 1 ELSE 0 END) as duplicates
          FROM colleges
          GROUP BY state
          ORDER BY total DESC
        `).all();

        return sendJson(res, 200, { summary, byState });
      }

      if (req.method === 'GET' && pathname === '/api/filters') {
        const state = url.searchParams.get('state') || '';
        const classifyStatus = (r) => {
          if (!r.mapped) return 'not mapped';
          if (r.mapped === r.total) return 'fully mapped';
          if (r.pending === 0) return 'mapped';
          return 'partially mapped';
        };
        const states = db.prepare(`
          SELECT state AS name,
            COUNT(*) AS total,
            SUM(CASE WHEN status IN ('geocoded', 'approved') THEN 1 ELSE 0 END) AS mapped,
            SUM(CASE WHEN status = 'pending' OR status IS NULL THEN 1 ELSE 0 END) AS pending
          FROM colleges
          WHERE COALESCE(is_duplicate, 0) = 0 AND state IS NOT NULL AND state != ''
          GROUP BY state
          ORDER BY state
        `).all().map((r) => ({ ...r, mapping_status: classifyStatus(r) }));

        const districts = state
          ? db.prepare(`
              SELECT district AS name,
                COUNT(*) AS total,
                SUM(CASE WHEN status IN ('geocoded', 'approved') THEN 1 ELSE 0 END) AS mapped,
                SUM(CASE WHEN status = 'pending' OR status IS NULL THEN 1 ELSE 0 END) AS pending
              FROM colleges
              WHERE COALESCE(is_duplicate, 0) = 0 AND state = ? AND district IS NOT NULL AND district != ''
              GROUP BY district
              ORDER BY district
            `).all(state).map((r) => ({ ...r, mapping_status: classifyStatus(r) }))
          : [];
        const managements = db.prepare(`SELECT DISTINCT management FROM colleges WHERE management != '' ORDER BY management`).all().map((r) => r.management);
        return sendJson(res, 200, { states, districts, managements });
      }

      if (req.method === 'GET' && pathname === '/api/config') {
        return sendJson(res, 200, { googleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY || '' });
      }

      if (req.method === 'GET' && pathname === '/api/boundaries') {
        const stateRaw = (url.searchParams.get('state') || '').trim();
        const districtRaw = (url.searchParams.get('district') || '').trim();
        if (!stateRaw) return sendJson(res, 200, { type: 'FeatureCollection', features: [] });
        const normState = stateRaw === 'The Dadra and Nagar Haveli and Daman and Diu'
          ? 'Dadra and Nagar Haveli and Daman and Diu'
          : stateRaw;
        const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const distKey = norm(districtRaw);
        const features = getGeoFeatures()
          .filter((f) => (f.properties?.st_nm || '').trim() === normState)
          .map((f) => ({
            ...f,
            properties: {
              ...f.properties,
              _selectedDistrict: Boolean(distKey && norm(f.properties?.district) === distKey),
            },
          }));
        return sendJson(res, 200, { type: 'FeatureCollection', features });
      }

      if (req.method === 'GET' && pathname === '/api/colleges') {
        const state = url.searchParams.get('state') || '';
        const district = url.searchParams.get('district') || '';
        const management = url.searchParams.get('management') || '';
        const status = url.searchParams.get('status') || '';
        const q = url.searchParams.get('q') || '';
        const year = Number(url.searchParams.get('year') || 0);
        const minYear = Number(url.searchParams.get('minYear') || 0);
        const nearLat = Number(url.searchParams.get('lat'));
        const nearLng = Number(url.searchParams.get('lng'));
        const radiusKm = Number(url.searchParams.get('radiusKm') || 0);
        const hasNear = Number.isFinite(nearLat) && Number.isFinite(nearLng) && radiusKm > 0;
        const limit = Math.min(50000, Number(url.searchParams.get('limit') || 5000));

        const clauses = ['is_duplicate = 0', 'lat IS NOT NULL', 'lng IS NOT NULL'];
        const params = [];
        if (state) { clauses.push('state = ?'); params.push(state); }
        if (district) { clauses.push('district = ?'); params.push(district); }
        if (management) { clauses.push('management = ?'); params.push(management); }
        if (status) { clauses.push('status = ?'); params.push(status); }
        if (year > 0) { clauses.push('CAST(c.year_of_establishment AS INTEGER) = ?'); params.push(year); }
        if (minYear > 0) { clauses.push('CAST(c.year_of_establishment AS INTEGER) >= ?'); params.push(minYear); }
        if (hasNear) {
          const dLat = radiusKm / 111.0;
          const dLng = radiusKm / (111.0 * Math.max(0.2, Math.cos((nearLat * Math.PI) / 180)));
          clauses.push('lat BETWEEN ? AND ?');
          clauses.push('lng BETWEEN ? AND ?');
          params.push(nearLat - dLat, nearLat + dLat, nearLng - dLng, nearLng + dLng);
        }
        if (q) {
          clauses.push('(clean_name LIKE ? OR aishe_code LIKE ? OR university_name LIKE ?)');
          params.push(`%${q}%`, `%${q}%`, `%${q}%`);
        }

        let rows = db.prepare(`
          SELECT c.aishe_code, c.clean_name, c.state, c.district, c.university_name, c.management,
                 c.college_type, c.website, c.year_of_establishment, c.formatted_address, c.lat, c.lng,
                 c.geocode_source, c.confidence, c.status,
                 ge.entity_name AS trust_name,
                 ge.entity_type AS trust_type,
                 ge.registration_number AS trust_reg_no,
                 ge.registration_date AS trust_reg_date,
                 ge.tax_exempt_12a,
                 ge.tax_exempt_80g,
                 ge.darpan_id,
                 ig.state_act_name,
                 ig.source_type AS governance_source_type,
                 ig.verified_status AS governance_verified_status,
                 (SELECT n.rank FROM nirf_rankings n WHERE n.matched_aishe_code = c.aishe_code ORDER BY n.year DESC, n.rank ASC LIMIT 1) AS nirf_rank,
                 (SELECT n.category FROM nirf_rankings n WHERE n.matched_aishe_code = c.aishe_code ORDER BY n.year DESC, n.rank ASC LIMIT 1) AS nirf_category,
                 (SELECT n.score FROM nirf_rankings n WHERE n.matched_aishe_code = c.aishe_code ORDER BY n.year DESC, n.rank ASC LIMIT 1) AS nirf_score,
                 (SELECT n.year FROM nirf_rankings n WHERE n.matched_aishe_code = c.aishe_code ORDER BY n.year DESC, n.rank ASC LIMIT 1) AS nirf_year,
                 (SELECT n.pdf_url FROM nirf_rankings n WHERE n.matched_aishe_code = c.aishe_code ORDER BY n.year DESC, n.rank ASC LIMIT 1) AS nirf_pdf_url,
                 (SELECT a.grade FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code ORDER BY a.id DESC LIMIT 1) AS naac_grade,
                 (SELECT a.cgpa FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code ORDER BY a.id DESC LIMIT 1) AS naac_cgpa,
                 (SELECT a.cycle FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code ORDER BY a.id DESC LIMIT 1) AS naac_cycle,
                 (SELECT a.valid_upto FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code ORDER BY a.id DESC LIMIT 1) AS naac_declared
          FROM colleges c
          LEFT JOIN institution_governance ig ON ig.aishe_code = c.aishe_code
          LEFT JOIN governance_entities ge ON ge.id = ig.entity_id
          WHERE ${clauses.map(cl => cl.replace(/^(is_duplicate|lat|lng|state|district|management|status|clean_name|aishe_code|university_name)/g, 'c.$1')).join(' AND ').replace(/\((c\.)?/g, '(').replace(/OR (clean_name|aishe_code|university_name)/g, 'OR c.$1')}
          ORDER BY (nirf_rank IS NOT NULL) DESC, (naac_grade IS NOT NULL) DESC, CAST(COALESCE(NULLIF(c.year_of_establishment, ''), '0') AS INTEGER) DESC, c.aishe_code ASC
          LIMIT ?
        `).all(...params, limit);

        if (hasNear) {
          const toRad = (d) => (d * Math.PI) / 180;
          const haversine = (lat1, lng1, lat2, lng2) => {
            const dLat = toRad(lat2 - lat1);
            const dLng = toRad(lng2 - lng1);
            const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
            return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
          };
          rows = rows
            .map((r) => ({ ...r, distance_km: Number(haversine(nearLat, nearLng, r.lat, r.lng).toFixed(2)) }))
            .filter((r) => r.distance_km <= radiusKm)
            .sort((a, b) => a.distance_km - b.distance_km);
        }

        const nirfRows = db.prepare(`
          SELECT matched_aishe_code, category, rank, rank_band, score, year, pdf_url
          FROM nirf_rankings
          WHERE matched_aishe_code IS NOT NULL
          ORDER BY year DESC, rank ASC
        `).all();
        const nirfByAishe = new Map();
        for (const nr of nirfRows) {
          if (!nirfByAishe.has(nr.matched_aishe_code)) nirfByAishe.set(nr.matched_aishe_code, []);
          nirfByAishe.get(nr.matched_aishe_code).push({
            category: nr.category,
            rank: nr.rank,
            rank_band: nr.rank_band || null,
            score: nr.score,
            year: nr.year,
            pdf_url: nr.pdf_url,
          });
        }
        const councilRows = db.prepare(`
          SELECT id, matched_aishe_code, council_code, course_name, academic_year,
                 approval_status, intake, source_url, source_type, verified_at, notes
          FROM council_approvals
          WHERE matched_aishe_code IS NOT NULL
          ORDER BY verified_at DESC, id DESC
        `).all();
        const councilsByAishe = new Map();
        for (const cr of councilRows) {
          if (!councilsByAishe.has(cr.matched_aishe_code)) councilsByAishe.set(cr.matched_aishe_code, []);
          councilsByAishe.get(cr.matched_aishe_code).push(cr);
        }

        for (const r of rows) {
          r.nirf_entries = nirfByAishe.get(r.aishe_code) || [];
          r.matched_councils = detectStatutoryCouncils(r);
          r.council_approvals = councilsByAishe.get(r.aishe_code) || [];
        }

        return sendJson(res, 200, { count: rows.length, rows });
      }

      if (req.method === 'GET' && pathname === '/api/councils/verification-rule') {
        return sendJson(res, 200, {
          rule: PARENT_VERIFICATION_RULE,
          councils: STATUTORY_COUNCILS,
          universal_steps: UNIVERSAL_VERIFICATION_STEPS,
          course_guides: COURSE_VERIFICATION_GUIDES,
        });
      }

      if (req.method === 'POST' && pathname === '/api/councils/verify') {
        const body = await readBody(req);
        const aishe = String(body.aishe_code || '').trim();
        const councilCode = String(body.council_code || '').trim().toUpperCase();
        if (!aishe || !VALID_COUNCILS.has(councilCode)) {
          return sendJson(res, 400, {
            error: `aishe_code and valid council_code (${[...VALID_COUNCILS].join(', ')}) are required`,
          });
        }
        const col = db.prepare(`SELECT aishe_code, clean_name, state, district FROM colleges WHERE aishe_code = ?`).get(aishe);
        if (!col) return sendJson(res, 404, { error: 'College not found' });

        const courseName = String(body.course_name || '').trim() || null;
        const academicYear = String(body.academic_year || '').trim() || null;
        const approvalStatus = normalizeApprovalStatus(body.approval_status || 'Approved');
        const intake = body.intake !== undefined && body.intake !== '' && Number.isFinite(Number(body.intake))
          ? Number(body.intake)
          : null;
        const sourceUrl = String(body.source_url || '').trim() || null;
        const notes = String(body.notes || '').trim() || null;

        const info = db.prepare(`
          INSERT INTO council_approvals (
            council_code, institution_name, course_name, academic_year, approval_status,
            intake, state, district, matched_aishe_code, match_confidence, source_url, source_type, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1.0, ?, 'HIL_VERIFIED', ?)
        `).run(
          councilCode,
          col.clean_name,
          courseName,
          academicYear,
          approvalStatus,
          intake,
          col.state,
          col.district,
          aishe,
          sourceUrl,
          notes
        );

        const created = db.prepare(`SELECT * FROM council_approvals WHERE id = ?`).get(info.lastInsertRowid);
        return sendJson(res, 200, { ok: true, approval: created });
      }

      if (req.method === 'POST' && pathname === '/api/councils/upload') {
        const body = await readBody(req);
        const councilCode = String(body.council_code || '').trim().toUpperCase();
        if (!body.base64 || !VALID_COUNCILS.has(councilCode)) {
          return sendJson(res, 400, { error: 'base64 file content and valid council_code are required' });
        }
        const buf = Buffer.from(body.base64, 'base64');
        const wb = XLSX.read(buf, { type: 'buffer' });
        const rows = parseCouncilWorkbook(wb);
        const result = ingestCouncilRows(db, rows, {
          councilCode,
          academicYear: String(body.academic_year || '').trim(),
          replaceExisting: Boolean(body.replace_existing),
        });
        return sendJson(res, 200, { ok: true, council_code: councilCode, imported: result.imported, matched: result.matched });
      }

      if (req.method === 'GET' && pathname === '/api/stats/accreditation') {
        const state = url.searchParams.get('state') || '';
        const whereS = state ? 'WHERE state = ?' : '';
        const p = state ? [state] : [];
        const nirf = db.prepare(`SELECT COUNT(*) as total, COUNT(matched_aishe_code) as matched FROM nirf_rankings ${whereS}`).get(...p);
        const naac = db.prepare(`SELECT COUNT(*) as total, COUNT(matched_aishe_code) as matched FROM naac_accreditations ${whereS}`).get(...p);
        return sendJson(res, 200, { nirf, naac });
      }

      if (req.method === 'GET' && pathname === '/api/triage') {
        const state = url.searchParams.get('state') || null;
        const bucket = url.searchParams.get('bucket') || '';
        const limit = Math.min(500, Number(url.searchParams.get('limit') || 100));
        const resTriage = runTriage({ state, exportCsv: false });
        const rows = bucket && resTriage.buckets[bucket]
          ? resTriage.buckets[bucket].slice(0, limit)
          : [];
        return sendJson(res, 200, { state: resTriage.state, total: resTriage.total, counts: resTriage.counts, rows });
      }

      if (req.method === 'GET' && pathname === '/api/review-queue') {
        const state = url.searchParams.get('state') || '';
        const mode = url.searchParams.get('mode') || 'review'; // 'review' | 'duplicates'
        const limit = Math.min(500, Number(url.searchParams.get('limit') || 100));
        const clauses = [];
        const params = [];

        if (mode === 'duplicates') {
          clauses.push('c.is_duplicate = 1');
        } else {
          clauses.push(`c.is_duplicate = 0 AND c.status IN ('needs_review', 'not_found')`);
        }
        if (state) {
          clauses.push('c.state = ?');
          params.push(state);
        }

        const rows = db.prepare(`
          SELECT c.*, canon.raw_name AS canonical_name, canon.aishe_code AS canonical_code,
                 (SELECT a.grade FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code ORDER BY a.id DESC LIMIT 1) AS naac_grade,
                 (SELECT a.cgpa FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code ORDER BY a.id DESC LIMIT 1) AS naac_cgpa
          FROM colleges c
          LEFT JOIN colleges canon ON c.duplicate_of = canon.aishe_code
          WHERE ${clauses.join(' AND ')}
          ORDER BY
            CASE WHEN EXISTS(SELECT 1 FROM nirf_rankings n WHERE n.matched_aishe_code = c.aishe_code) THEN 1
                 WHEN EXISTS(SELECT 1 FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code) THEN 2
                 ELSE 3 END ASC,
            c.state, c.district, c.clean_name
          LIMIT ?
        `).all(...params, limit).map((r) => {
          const { trustName, campusName } = extractTrustPrefix(r.clean_name);
          return { ...r, trust_name: trustName, campus_name: campusName };
        });

        return sendJson(res, 200, { rows });
      }

      const approveMatch = pathname.match(/^\/api\/colleges\/([^/]+)\/approve$/);
      if (req.method === 'POST' && approveMatch) {
        const aishe = decodeURIComponent(approveMatch[1]);
        const body = await readBody(req);
        const lat = Number(body.lat);
        const lng = Number(body.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          return sendJson(res, 400, { error: 'Valid numeric lat and lng are required' });
        }
        db.prepare(`
          UPDATE colleges
          SET lat = ?, lng = ?,
              formatted_address = COALESCE(NULLIF(?, ''), formatted_address),
              clean_name = COALESCE(NULLIF(?, ''), clean_name),
              review_notes = ?,
              geocode_source = 'manual',
              confidence = 1.0,
              status = 'approved',
              updated_at = datetime('now')
          WHERE aishe_code = ?
        `).run(lat, lng, body.formatted_address || '', body.clean_name || '', body.review_notes || 'HIL approved', aishe);
        return sendJson(res, 200, { ok: true, aishe_code: aishe });
      }

      const unflagMatch = pathname.match(/^\/api\/colleges\/([^/]+)\/unflag-duplicate$/);
      if (req.method === 'POST' && unflagMatch) {
        const aishe = decodeURIComponent(unflagMatch[1]);
        db.prepare(`UPDATE colleges SET is_duplicate = 0, duplicate_of = NULL, duplicate_reason = 'HIL kept' WHERE aishe_code = ?`).run(aishe);
        return sendJson(res, 200, { ok: true, aishe_code: aishe });
      }

      const deleteMatch = pathname.match(/^\/api\/colleges\/([^/]+)$/);
      if (req.method === 'DELETE' && deleteMatch) {
        const aishe = decodeURIComponent(deleteMatch[1]);
        const row = db.prepare(`
          SELECT c.*, canon.raw_name AS canonical_name
          FROM colleges c
          LEFT JOIN colleges canon ON c.duplicate_of = canon.aishe_code
          WHERE c.aishe_code = ?
        `).get(aishe);
        if (row) {
          db.prepare(`
            INSERT INTO duplicate_audit (
              aishe_code, raw_name, clean_name, state, district, university_name,
              management, website, duplicate_of, canonical_name, duplicate_reason,
              removed_action, raw_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'single_delete', ?)
          `).run(
            row.aishe_code, row.raw_name, row.clean_name, row.state, row.district,
            row.university_name, row.management, row.website, row.duplicate_of,
            row.canonical_name || '', row.duplicate_reason || 'Deleted via HIL',
            JSON.stringify(row)
          );
        }
        const info = db.prepare(`DELETE FROM colleges WHERE aishe_code = ?`).run(aishe);
        return sendJson(res, 200, { ok: true, deleted: info.changes });
      }

      if (req.method === 'POST' && pathname === '/api/duplicates/purge') {
        const body = await readBody(req);
        const rowsToPurge = body.state
          ? db.prepare(`
              SELECT c.*, canon.raw_name AS canonical_name
              FROM colleges c
              LEFT JOIN colleges canon ON c.duplicate_of = canon.aishe_code
              WHERE c.is_duplicate = 1 AND c.state = ?
            `).all(body.state)
          : db.prepare(`
              SELECT c.*, canon.raw_name AS canonical_name
              FROM colleges c
              LEFT JOIN colleges canon ON c.duplicate_of = canon.aishe_code
              WHERE c.is_duplicate = 1
            `).all();

        const insertAudit = db.prepare(`
          INSERT INTO duplicate_audit (
            aishe_code, raw_name, clean_name, state, district, university_name,
            management, website, duplicate_of, canonical_name, duplicate_reason,
            removed_action, raw_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'bulk_purge', ?)
        `);

        db.exec('BEGIN');
        let info;
        try {
          for (const row of rowsToPurge) {
            insertAudit.run(
              row.aishe_code, row.raw_name, row.clean_name, row.state, row.district,
              row.university_name, row.management, row.website, row.duplicate_of,
              row.canonical_name || '', row.duplicate_reason || 'Bulk purge',
              JSON.stringify(row)
            );
          }
          info = body.state
            ? db.prepare(`DELETE FROM colleges WHERE is_duplicate = 1 AND state = ?`).run(body.state)
            : db.prepare(`DELETE FROM colleges WHERE is_duplicate = 1`).run();
          db.exec('COMMIT');
        } catch (e) {
          db.exec('ROLLBACK');
          throw e;
        }
        return sendJson(res, 200, { ok: true, purged: info.changes });
      }

      if (req.method === 'GET' && pathname === '/api/duplicates/audit') {
        const state = url.searchParams.get('state') || '';
        const limit = Math.min(500, Number(url.searchParams.get('limit') || 200));
        const rows = state
          ? db.prepare(`SELECT * FROM duplicate_audit WHERE state = ? ORDER BY removed_at DESC, id DESC LIMIT ?`).all(state, limit)
          : db.prepare(`SELECT * FROM duplicate_audit ORDER BY removed_at DESC, id DESC LIMIT ?`).all(limit);
        return sendJson(res, 200, { rows });
      }

      const restoreMatch = pathname.match(/^\/api\/duplicates\/restore\/([^/]+)$/);
      if (req.method === 'POST' && restoreMatch) {
        const aishe = decodeURIComponent(restoreMatch[1]);
        const audit = db.prepare(`SELECT * FROM duplicate_audit WHERE aishe_code = ? ORDER BY id DESC LIMIT 1`).get(aishe);
        if (!audit || !audit.raw_json) {
          return sendJson(res, 404, { error: 'Audit record not found' });
        }
        const orig = JSON.parse(audit.raw_json);
        db.prepare(`
          INSERT OR REPLACE INTO colleges (
            aishe_code, raw_name, clean_name, normalized_key, extracted_address, pincode,
            state, district, website, year_of_establishment, location_type, college_type,
            management, university_aishe_code, university_name, university_type,
            lat, lng, formatted_address, place_id, geocode_source, confidence, status,
            is_duplicate, duplicate_of, duplicate_reason, review_notes, updated_at
          ) VALUES (
            @aishe_code, @raw_name, @clean_name, @normalized_key, @extracted_address, @pincode,
            @state, @district, @website, @year_of_establishment, @location_type, @college_type,
            @management, @university_aishe_code, @university_name, @university_type,
            @lat, @lng, @formatted_address, @place_id, @geocode_source, @confidence, @status,
            0, NULL, 'Restored from duplicate audit', @review_notes, datetime('now')
          )
        `).run(orig);
        db.prepare(`DELETE FROM duplicate_audit WHERE aishe_code = ?`).run(aishe);
        return sendJson(res, 200, { ok: true, restored: aishe });
      }

      if (req.method === 'POST' && pathname === '/api/naac/update') {
        const body = await readBody(req);
        const aishe = String(body.aishe_code || '').trim();
        const grade = String(body.grade || '').trim();
        const cgpa = body.cgpa ? Number(body.cgpa) : null;
        if (!aishe || !grade) {
          return sendJson(res, 400, { error: 'aishe_code and grade are required' });
        }
        const col = db.prepare(`SELECT aishe_code, clean_name, state, district FROM colleges WHERE aishe_code = ?`).get(aishe);
        if (!col) return sendJson(res, 404, { error: 'College not found' });

        db.prepare(`DELETE FROM naac_accreditations WHERE matched_aishe_code = ?`).run(aishe);
        db.prepare(`
          INSERT INTO naac_accreditations (aishe_code, institution_name, state, district, grade, cgpa, cycle, valid_upto, matched_aishe_code, match_confidence)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1.0)
        `).run(aishe, col.clean_name, col.state, col.district, grade, Number.isFinite(cgpa) ? cgpa : null, body.cycle || '', body.valid_upto || '', aishe);
        return sendJson(res, 200, { ok: true, aishe_code: aishe, grade, cgpa });
      }

      if (req.method === 'POST' && pathname === '/api/naac/upload') {
        const body = await readBody(req);
        if (!body.base64) return sendJson(res, 400, { error: 'base64 file content is required' });
        const buf = Buffer.from(body.base64, 'base64');
        const wb = XLSX.read(buf, { type: 'buffer' });
        const rows = parseNaacWorkbook(wb);
        const result = ingestNaacRows(db, rows);
        return sendJson(res, 200, { ok: true, imported: result.imported, matched: result.matched });
      }

      if (req.method === 'GET' && pathname === '/api/quota') {
        const periodKey = new Date().toISOString().slice(0, 7);
        const rows = db.prepare(`SELECT provider, calls_used, max_calls FROM quota_guard WHERE period_key = ?`).all(periodKey);
        const map = Object.fromEntries(rows.map((r) => [r.provider, { calls_used: r.calls_used, max_calls: r.max_calls }]));
        return sendJson(res, 200, {
          period: periodKey,
          google_places: map.google_places || { calls_used: 0, max_calls: Number(process.env.MAX_FREE_GOOGLE_CALLS || 170) },
          gemini_maps: map.gemini_maps || { calls_used: 0, max_calls: Number(process.env.MAX_FREE_GEMINI_MAPS_CALLS || 35) },
        });
      }

      if (req.method === 'POST' && pathname === '/api/insights/fetch') {
        const body = await readBody(req);
        if (!body.aishe_code) return sendJson(res, 400, { error: 'aishe_code is required' });
        const insight = await fetchCollegeInsight(String(body.aishe_code).trim());
        return sendJson(res, 200, { ok: true, insight });
      }

      const govMatch = pathname.match(/^\/api\/governance\/([^/]+)$/);
      if (req.method === 'GET' && govMatch) {
        const aishe = decodeURIComponent(govMatch[1]);
        const college = db.prepare(`
          SELECT aishe_code, clean_name, state, district, website, management, college_type, year_of_establishment
          FROM colleges WHERE aishe_code = ?
        `).get(aishe);
        if (!college) return sendJson(res, 404, { error: 'College not found' });

        const gov = db.prepare(`
          SELECT ig.*, ge.entity_name, ge.entity_type, ge.registration_number, ge.registration_date,
                 ge.registration_act, ge.pan, ge.darpan_id, ge.tax_exempt_12a, ge.tax_exempt_10_23c,
                 ge.tax_exempt_80g, ge.tax_verified_source, ge.tax_verified_at
          FROM institution_governance ig
          LEFT JOIN governance_entities ge ON ge.id = ig.entity_id
          WHERE ig.aishe_code = ?
        `).get(aishe);

        const docs = db.prepare(`
          SELECT id, doc_type, doc_url, fetch_status, http_status, error_message, fetched_at
          FROM governance_documents
          WHERE aishe_code = ?
          ORDER BY id DESC LIMIT 10
        `).all(aishe);

        let trustees = [];
        if (gov?.trustees_json) {
          try { trustees = JSON.parse(gov.trustees_json); } catch {}
        }

        const nirfCats = db.prepare(`
          SELECT category FROM nirf_rankings WHERE matched_aishe_code = ?
        `).all(aishe);

        const councilApprovals = db.prepare(`
          SELECT id, council_code, institution_name, course_name, academic_year,
                 approval_status, intake, source_url, source_type, verified_at, notes
          FROM council_approvals
          WHERE matched_aishe_code = ?
          ORDER BY verified_at DESC, id DESC
        `).all(aishe);

        return sendJson(res, 200, {
          college,
          governance: gov ? { ...gov, trustees } : null,
          documents: docs,
          matched_councils: detectStatutoryCouncils({ ...college, nirf_entries: nirfCats }),
          council_approvals: councilApprovals,
          verification_rule: PARENT_VERIFICATION_RULE,
        });
      }

      const parentCheckMatch = pathname.match(/^\/api\/parent-check\/([^/]+)$/);
      if (req.method === 'GET' && parentCheckMatch) {
        const aishe = decodeURIComponent(parentCheckMatch[1]);
        const college = db.prepare(`
          SELECT c.aishe_code, c.clean_name, c.university_name, c.state, c.district, c.website, c.management,
                 c.college_type, c.year_of_establishment, c.updated_at,
                 (SELECT a.grade FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code ORDER BY a.id DESC LIMIT 1) AS naac_grade,
                 (SELECT a.cgpa FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code ORDER BY a.id DESC LIMIT 1) AS naac_cgpa,
                 (SELECT a.cycle FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code ORDER BY a.id DESC LIMIT 1) AS naac_cycle,
                 (SELECT a.valid_upto FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code ORDER BY a.id DESC LIMIT 1) AS naac_declared
          FROM colleges c WHERE c.aishe_code = ?
        `).get(aishe);
        if (!college) return sendJson(res, 404, { error: 'College not found' });

        const gov = db.prepare(`
          SELECT ig.*, ge.entity_name, ge.entity_type, ge.registration_number, ge.darpan_id,
                 ge.tax_exempt_12a, ge.tax_exempt_80g
          FROM institution_governance ig
          LEFT JOIN governance_entities ge ON ge.id = ig.entity_id
          WHERE ig.aishe_code = ?
        `).get(aishe);

        const docs = db.prepare(`
          SELECT id, doc_type, doc_url, fetch_status, fetched_at
          FROM governance_documents
          WHERE aishe_code = ?
          ORDER BY id DESC LIMIT 10
        `).all(aishe);

        const nirfEntries = db.prepare(`
          SELECT category, year, rank, rank_band, score, pdf_url
          FROM nirf_rankings
          WHERE matched_aishe_code = ?
          ORDER BY year DESC, rank ASC
        `).all(aishe);

        const councilApprovals = db.prepare(`
          SELECT id, council_code, institution_name, course_name, academic_year,
                 approval_status, intake, source_url, source_type, verified_at, notes
          FROM council_approvals
          WHERE matched_aishe_code = ?
          ORDER BY verified_at DESC, id DESC
        `).all(aishe);

        const fakeUniversityMatch = db.prepare(`
          SELECT institution_name, state, address, match_confidence, source_url, updated_at
          FROM ugc_fake_universities
          WHERE matched_aishe_code = ?
          ORDER BY match_confidence DESC LIMIT 1
        `).get(aishe) || null;

        const syncMetadata = db.prepare(`
          SELECT portal_code, status, scope, fetched_count, matched_count, last_synced_at
          FROM portal_sync_log
          ORDER BY last_synced_at DESC
        `).all();

        return sendJson(res, 200, buildCollegeParentReport(college, {
          governance: gov || null,
          documents: docs,
          councilApprovals,
          nirfEntries,
          fakeUniversityMatch,
          syncMetadata,
        }));
      }

      if (req.method === 'GET' && pathname === '/api/stakeholders/playbook') {
        return sendJson(res, 200, { personas: STAKEHOLDER_PERSONAS, data_sources: DATA_SOURCES_GUIDE });
      }

      const stakeholderMatch = pathname.match(/^\/api\/stakeholders\/([^/]+)$/);
      if (req.method === 'GET' && stakeholderMatch) {
        const aishe = decodeURIComponent(stakeholderMatch[1]);
        const college = db.prepare(`
          SELECT c.aishe_code, c.clean_name, c.university_name, c.state, c.district, c.website, c.management,
                 c.college_type, c.year_of_establishment, c.lat, c.lng, c.geocode_source, c.confidence, c.updated_at,
                 (SELECT a.grade FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code ORDER BY a.id DESC LIMIT 1) AS naac_grade,
                 (SELECT a.cgpa FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code ORDER BY a.id DESC LIMIT 1) AS naac_cgpa,
                 (SELECT a.cycle FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code ORDER BY a.id DESC LIMIT 1) AS naac_cycle,
                 (SELECT a.valid_upto FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code ORDER BY a.id DESC LIMIT 1) AS naac_declared
          FROM colleges c WHERE c.aishe_code = ?
        `).get(aishe);
        if (!college) return sendJson(res, 404, { error: 'College not found' });

        const gov = db.prepare(`
          SELECT ig.*, ge.entity_name, ge.entity_type, ge.registration_number, ge.darpan_id,
                 ge.tax_exempt_12a, ge.tax_exempt_10_23c, ge.tax_exempt_80g
          FROM institution_governance ig
          LEFT JOIN governance_entities ge ON ge.id = ig.entity_id
          WHERE ig.aishe_code = ?
        `).get(aishe);

        const docs = db.prepare(`
          SELECT id, doc_type, doc_url, fetch_status, fetched_at
          FROM governance_documents
          WHERE aishe_code = ?
          ORDER BY id DESC LIMIT 10
        `).all(aishe);

        const nirfEntries = db.prepare(`
          SELECT category, year, rank, rank_band, score, pdf_url
          FROM nirf_rankings
          WHERE matched_aishe_code = ?
          ORDER BY year DESC, rank ASC
        `).all(aishe);

        const councilApprovals = db.prepare(`
          SELECT id, council_code, institution_name, course_name, academic_year,
                 approval_status, intake, source_url, source_type, verified_at, notes
          FROM council_approvals
          WHERE matched_aishe_code = ?
          ORDER BY verified_at DESC, id DESC
        `).all(aishe);

        const fakeUniversityMatch = db.prepare(`
          SELECT institution_name, state, address, match_confidence, source_url, updated_at
          FROM ugc_fake_universities
          WHERE matched_aishe_code = ?
          ORDER BY match_confidence DESC LIMIT 1
        `).get(aishe) || null;

        const insight = db.prepare(`
          SELECT summary_text, maps_links_json, updated_at
          FROM college_insights
          WHERE aishe_code = ?
        `).get(aishe) || null;

        const syncMetadata = db.prepare(`
          SELECT portal_code, status, scope, fetched_count, matched_count, last_synced_at
          FROM portal_sync_log
          ORDER BY last_synced_at DESC
        `).all();

        const communityVerifications = db.prepare(`
          SELECT id, aishe_code, source_code, contributor_role, contributor_name, submitted_value,
                 source_url, evidence_filename, evidence_mime, evidence_path, notes, status,
                 submitted_at, reviewed_at
          FROM community_verifications
          WHERE aishe_code = ? AND status IN ('approved', 'pending')
          ORDER BY CASE status WHEN 'approved' THEN 1 ELSE 2 END, id DESC
        `).all(aishe);

        const validPdfUrls = await filterWorkingPdfUrls([
          ...nirfEntries.map((n) => n.pdf_url),
          ...docs.map((d) => d.doc_url),
        ]);

        return sendJson(res, 200, buildStakeholderReport(college, {
          governance: gov || null,
          documents: docs,
          councilApprovals,
          nirfEntries,
          fakeUniversityMatch,
          insight,
          syncMetadata,
          communityVerifications,
          validPdfUrls,
        }));
      }

      if (req.method === 'POST' && pathname === '/api/verifications/contribute') {
        const body = await readBody(req);
        const aishe = String(body.aishe_code || '').trim();
        const sourceCode = String(body.source_code || '').trim().toUpperCase();
        const contributorRole = String(body.contributor_role || '').trim();
        const submittedValue = String(body.submitted_value || '').trim();
        const sourceUrl = String(body.source_url || '').trim();

        if (!aishe || !sourceCode || !contributorRole || !submittedValue || !sourceUrl) {
          return sendJson(res, 400, {
            error: 'aishe_code, source_code, contributor_role, submitted_value, and source_url are required',
          });
        }
        if (!/^https?:\/\//i.test(sourceUrl)) {
          return sendJson(res, 400, { error: 'source_url must start with http:// or https://' });
        }
        const col = db.prepare(`SELECT aishe_code FROM colleges WHERE aishe_code = ?`).get(aishe);
        if (!col) return sendJson(res, 404, { error: 'College not found' });

        let evidenceFilename = null;
        let evidenceMime = null;
        let evidencePath = null;

        if (body.file_base64) {
          const mime = String(body.file_mime || '').trim().toLowerCase();
          const ext = ALLOWED_EVIDENCE_MIMES.get(mime);
          if (!ext) {
            return sendJson(res, 400, { error: 'Unsupported file type. Allowed: PNG, JPG, WEBP, PDF' });
          }
          const rawB64 = String(body.file_base64).replace(/^data:[^;]+;base64,/, '');
          const buf = Buffer.from(rawB64, 'base64');
          if (!buf.length || buf.length > MAX_EVIDENCE_BYTES) {
            return sendJson(res, 400, { error: 'Evidence file must be between 1 byte and 5 MB' });
          }
          const safeAishe = aishe.replace(/[^a-zA-Z0-9_-]/g, '_');
          const safeBase = path.basename(String(body.file_name || `evidence${ext}`)).replace(/[^a-zA-Z0-9._-]/g, '_');
          const storedName = `${Date.now()}_${safeBase.endsWith(ext) ? safeBase : safeBase + ext}`;
          const targetDir = path.join(EVIDENCE_DIR, safeAishe);
          fs.mkdirSync(targetDir, { recursive: true });
          const fullPath = path.join(targetDir, storedName);
          fs.writeFileSync(fullPath, buf);
          evidenceFilename = safeBase;
          evidenceMime = mime;
          evidencePath = path.relative(EVIDENCE_DIR, fullPath).replace(/\\/g, '/');
        }

        const contributorName = body.contributor_name ? String(body.contributor_name).trim() : null;
        const notes = body.notes ? String(body.notes).trim() : null;

        const info = db.prepare(`
          INSERT INTO community_verifications (
            aishe_code, source_code, contributor_role, contributor_name, submitted_value,
            source_url, evidence_filename, evidence_mime, evidence_path, notes, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
        `).run(
          aishe, sourceCode, contributorRole, contributorName, submittedValue,
          sourceUrl, evidenceFilename, evidenceMime, evidencePath, notes
        );

        return sendJson(res, 200, { ok: true, id: Number(info.lastInsertRowid), status: 'pending' });
      }

      if (req.method === 'GET' && pathname === '/api/verifications/queue') {
        const statusFilter = String(url.searchParams.get('status') || 'pending').trim().toLowerCase();
        const rows = db.prepare(`
          SELECT cv.*, c.clean_name, c.state, c.district
          FROM community_verifications cv
          LEFT JOIN colleges c ON c.aishe_code = cv.aishe_code
          WHERE cv.status = ?
          ORDER BY cv.id DESC
          LIMIT 200
        `).all(statusFilter);
        return sendJson(res, 200, {
          admin_pin_required: Boolean(process.env.PA_AI_ADMIN_PIN),
          rows,
        });
      }

      const verReviewMatch = pathname.match(/^\/api\/verifications\/(\d+)\/review$/);
      if (req.method === 'POST' && verReviewMatch) {
        const id = Number(verReviewMatch[1]);
        const body = await readBody(req);
        if (!isAdminPinAuthorized(req, body)) {
          return sendJson(res, 401, { error: 'Valid Admin PIN required (set PA_AI_ADMIN_PIN header or admin_pin)' });
        }
        const action = String(body.action || '').trim().toLowerCase();
        if (action !== 'approve' && action !== 'reject') {
          return sendJson(res, 400, { error: 'action must be "approve" or "reject"' });
        }
        const row = db.prepare(`SELECT * FROM community_verifications WHERE id = ?`).get(id);
        if (!row) return sendJson(res, 404, { error: 'Submission not found' });

        const nextStatus = action === 'approve' ? 'approved' : 'rejected';
        const reviewNotes = body.review_notes ? String(body.review_notes).trim() : null;
        db.prepare(`
          UPDATE community_verifications
          SET status = ?, review_notes = ?, reviewed_at = datetime('now')
          WHERE id = ?
        `).run(nextStatus, reviewNotes, id);

        // If approved for one of the 12 course authorities, sync into council_approvals as HIL too
        if (nextStatus === 'approved' && VALID_COUNCILS.has(row.source_code)) {
          const col = db.prepare(`SELECT clean_name, state, district FROM colleges WHERE aishe_code = ?`).get(row.aishe_code);
          if (col) {
            db.prepare(`
              INSERT INTO council_approvals (
                council_code, institution_name, course_name, academic_year, approval_status,
                state, district, matched_aishe_code, match_confidence, source_url, source_type, notes
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1.0, ?, 'HIL', ?)
            `).run(
              row.source_code,
              col.clean_name,
              row.submitted_value,
              null,
              normalizeApprovalStatus(row.submitted_value),
              col.state,
              col.district,
              row.aishe_code,
              row.source_url,
              `Community (${row.contributor_role}) + Admin HIL approved (#${id})`
            );
          }
        }

        return sendJson(res, 200, { ok: true, id, status: nextStatus });
      }

      const evidenceMatch = pathname.match(/^\/api\/evidence\/(\d+)$/);
      if (req.method === 'GET' && evidenceMatch) {
        const id = Number(evidenceMatch[1]);
        const row = db.prepare(`SELECT evidence_path, evidence_mime, evidence_filename FROM community_verifications WHERE id = ?`).get(id);
        if (!row || !row.evidence_path) {
          return sendJson(res, 404, { error: 'Evidence file not found' });
        }
        const resolved = path.resolve(EVIDENCE_DIR, row.evidence_path);
        const root = path.resolve(EVIDENCE_DIR);
        if (!resolved.startsWith(root + path.sep) || !fs.existsSync(resolved)) {
          return sendJson(res, 404, { error: 'Evidence file missing on disk' });
        }
        const buf = fs.readFileSync(resolved);
        res.writeHead(200, {
          'Content-Type': row.evidence_mime || 'application/octet-stream',
          'Content-Disposition': `inline; filename="${path.basename(row.evidence_filename || 'evidence')}"`,
          'X-Content-Type-Options': 'nosniff',
          'Content-Length': buf.length,
        });
        res.end(buf);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/governance/discover') {
        const body = await readBody(req);
        const aishe = String(body.aishe_code || '').trim();
        if (!aishe) return sendJson(res, 400, { error: 'aishe_code is required' });
        const col = db.prepare(`SELECT aishe_code, clean_name, state, website FROM colleges WHERE aishe_code = ?`).get(aishe);
        if (!col) return sendJson(res, 404, { error: 'College not found' });

        const docType = String(body.doc_type || 'AICTE_MANDATORY_DISCLOSURE').toUpperCase();
        const docUrlOverride = body.doc_url ? String(body.doc_url).trim() : null;
        const result = docType === 'NAAC_SSR'
          ? await discoverAndParseNaacSsr(db, col, { docUrlOverride })
          : await discoverAndParseDisclosure(db, col, { docUrlOverride, useGemini: Boolean(body.use_gemini) });

        return sendJson(res, 200, { ok: true, result });
      }

      if (req.method === 'POST' && pathname === '/api/governance/upload-pdf') {
        const body = await readBody(req);
        const aishe = String(body.aishe_code || '').trim();
        if (!aishe || !body.base64) return sendJson(res, 400, { error: 'aishe_code and base64 are required' });
        const col = db.prepare(`SELECT aishe_code, clean_name, state FROM colleges WHERE aishe_code = ?`).get(aishe);
        if (!col) return sendJson(res, 404, { error: 'College not found' });

        const buf = Buffer.from(body.base64, 'base64');
        const text = await extractPdfText(buf);
        const docType = String(body.doc_type || 'AICTE_MD').toUpperCase();

        if (docType === 'NAAC_SSR') {
          const sec6 = parseNaacSsrSection6(text);
          upsertInstitutionGovernance(db, {
            aisheCode: aishe,
            state: col.state,
            sourceType: 'NAAC_SSR',
            sourceUrl: body.filename || 'uploaded.pdf',
            governanceSummary: sec6.summary || text.slice(0, 1200),
            extractionConfidence: sec6.found ? 0.9 : 0.5,
            verifiedStatus: 'auto_extracted',
            rawExcerpt: sec6.excerpt || text.slice(0, 400),
          });
          return sendJson(res, 200, { ok: true, docType, foundSection6: sec6.found });
        }

        if (docType === 'STATE_ACT') {
          const act = parseStateActSponsoringBody(text);
          upsertInstitutionGovernance(db, {
            aisheCode: aishe,
            entityName: act.sponsoringBody || null,
            entityType: act.entityType,
            state: col.state,
            sourceType: 'UGC_STATE_ACT',
            sourceUrl: body.filename || 'uploaded.pdf',
            stateActName: act.stateActName,
            stateActYear: act.stateActYear,
            extractionConfidence: act.sponsoringBody ? 0.85 : 0.5,
            verifiedStatus: 'auto_extracted',
            rawExcerpt: text.slice(0, 500),
          });
          return sendJson(res, 200, { ok: true, docType, parsed: act });
        }

        const parsed = parseMandatoryDisclosureText(text);
        upsertInstitutionGovernance(db, {
          aisheCode: aishe,
          entityName: parsed.entityName || col.clean_name,
          entityType: parsed.entityType,
          registrationNumber: parsed.registrationNumber,
          registrationDate: parsed.registrationDate,
          state: col.state,
          sourceType: 'AICTE_MD',
          sourceUrl: body.filename || 'uploaded.pdf',
          trustees: parsed.trustees,
          extractionConfidence: parsed.confidence,
          verifiedStatus: 'auto_extracted',
          rawExcerpt: parsed.excerpt,
        });
        return sendJson(res, 200, { ok: true, docType, parsed });
      }

      if (req.method === 'POST' && pathname === '/api/governance/verify') {
        const body = await readBody(req);
        const aishe = String(body.aishe_code || '').trim();
        if (!aishe) return sendJson(res, 400, { error: 'aishe_code is required' });
        const col = db.prepare(`SELECT aishe_code, state FROM colleges WHERE aishe_code = ?`).get(aishe);
        if (!col) return sendJson(res, 404, { error: 'College not found' });

        upsertInstitutionGovernance(db, {
          aisheCode: aishe,
          entityName: body.entity_name || null,
          entityType: body.entity_type || 'Other',
          registrationNumber: body.registration_number || null,
          registrationDate: body.registration_date || null,
          registrationAct: body.registration_act || null,
          pan: body.pan || null,
          darpanId: body.darpan_id || null,
          taxExempt12a: body.tax_exempt_12a || null,
          taxExempt1023c: body.tax_exempt_10_23c || null,
          taxExempt80g: body.tax_exempt_80g || null,
          taxVerifiedSource: body.tax_verified_source || 'Manual HIL',
          state: col.state,
          sourceType: 'MANUAL',
          sourceUrl: body.source_url || null,
          stateActName: body.state_act_name || null,
          stateActYear: body.state_act_year ? Number(body.state_act_year) : null,
          trustees: Array.isArray(body.trustees) ? body.trustees : null,
          governanceSummary: body.governance_summary || null,
          extractionConfidence: 1.0,
          verifiedStatus: 'hil_verified',
        });
        return sendJson(res, 200, { ok: true, aishe_code: aishe });
      }

      if (req.method === 'POST' && pathname === '/api/sync/nirf') {
        const body = await readBody(req);
        const result = await syncNirf({ year: Number(body.year || 2025), stateFilter: body.state || null });
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (req.method === 'POST' && pathname === '/api/geocode/run') {
        const body = await readBody(req);
        const stats = await geocodeBatch({
          state: body.state || null,
          limit: Math.min(200, Number(body.limit || 25)),
          retryCentroids: Boolean(body.retryCentroids),
        });
        return sendJson(res, 200, { ok: true, stats });
      }

      if (req.method === 'POST' && pathname === '/api/export') {
        const body = await readBody(req);
        const result = exportMyMaps({ state: body.state || null, includeNeedsReview: body.includeNeedsReview !== false });
        return sendJson(res, 200, { ok: true, files: result.files });
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      console.error(err);
      return sendJson(res, 500, { error: err.message });
    }
  });

  async function maybeAutoSyncSeasonalNirf(now = new Date()) {
    const month = now.getMonth() + 1;
    const year = now.getFullYear();
    if (month !== 8 && month !== 9) return { skipped: 'outside_aug_sep_window' };
    const row = db.prepare(`SELECT MAX(year) AS maxYear FROM nirf_rankings`).get();
    if (row && Number(row.maxYear || 0) >= year) return { skipped: 'already_synced_for_year', year };
    const dayKey = now.toISOString().slice(0, 10);
    const seen = db.prepare(`SELECT calls_used FROM quota_guard WHERE provider = 'nirf_auto_sync' AND period_key = ?`).get(dayKey);
    if (seen) return { skipped: 'already_checked_today', dayKey };
    db.prepare(`INSERT OR IGNORE INTO quota_guard (provider, period_key, calls_used, max_calls) VALUES ('nirf_auto_sync', ?, 1, 1)`).run(dayKey);
    return await syncNirf({ year });
  }

  server.on('close', () => {
    try { db.close(); } catch {}
  });

  server.listen(port, '127.0.0.1', () => {
    console.log(`India College Atlas UI running at http://127.0.0.1:${port}`);
    if (port !== 0) {
      maybeAutoSyncSeasonalNirf().catch((e) => console.warn('Seasonal NIRF check failed:', e.message));
    }
  });
  return server;
}

if (require.main === module) {
  startServer();
}

module.exports = { startServer };
