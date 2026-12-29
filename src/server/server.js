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

const PORT = Number(process.env.PORT || 3456);
const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');
const GEO_PATH = path.join(__dirname, '..', '..', 'data', 'india_states.geojson');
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
                 c.college_type, c.website, c.formatted_address, c.lat, c.lng, c.geocode_source, c.confidence, c.status,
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
          WHERE ${clauses.map(cl => cl.replace(/^(is_duplicate|lat|lng|state|district|management|status|clean_name|aishe_code|university_name)/g, 'c.$1')).join(' AND ').replace(/\((c\.)?/g, '(').replace(/OR (clean_name|aishe_code|university_name)/g, 'OR c.$1')}
          ORDER BY (nirf_rank IS NOT NULL) DESC, (naac_grade IS NOT NULL) DESC, c.aishe_code ASC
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
        for (const r of rows) {
          r.nirf_entries = nirfByAishe.get(r.aishe_code) || [];
        }

        return sendJson(res, 200, { count: rows.length, rows });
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

  server.listen(port, '127.0.0.1', () => {
    console.log(`India College Atlas UI running at http://127.0.0.1:${port}`);
  });
  return server;
}

if (require.main === module) {
  startServer();
}

module.exports = { startServer };
