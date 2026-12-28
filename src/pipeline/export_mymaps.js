const fs = require('node:fs');
const path = require('node:path');
const { getDb } = require('../core/db');

const EXPORT_DIR = path.join(__dirname, '..', '..', 'exports');
const MAX_LAYERS_PER_MAP = 10;
const MAX_ROWS_PER_LAYER = 2000;

function csvEscape(val) {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function xmlEscape(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeSlug(str) {
  return String(str || 'unknown')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 50);
}

/**
 * Exports geocoded/approved/needs_review (with valid lat/lng) colleges for a state
 * into Google My Maps-ready CSV layers and a combined KML file, respecting:
 * - <= 10 layers per map
 * - <= 2,000 rows per layer
 */
function exportMyMaps({ state = null, includeNeedsReview = true } = {}) {
  const db = getDb();
  const statuses = includeNeedsReview ? `('geocoded', 'approved', 'needs_review')` : `('geocoded', 'approved')`;
  const whereState = state ? `AND LOWER(state) = LOWER(?)` : '';
  const params = state ? [state] : [];

  const rows = db.prepare(`
    SELECT c.aishe_code, c.clean_name, c.state, c.district, c.university_name, c.management,
           c.college_type, c.location_type, c.year_of_establishment, c.website,
           c.formatted_address, c.lat, c.lng, c.geocode_source, c.confidence, c.status,
           (SELECT n.rank FROM nirf_rankings n WHERE n.matched_aishe_code = c.aishe_code ORDER BY n.year DESC, n.rank ASC LIMIT 1) AS nirf_rank,
           (SELECT n.category FROM nirf_rankings n WHERE n.matched_aishe_code = c.aishe_code ORDER BY n.year DESC, n.rank ASC LIMIT 1) AS nirf_category,
           (SELECT GROUP_CONCAT(n.category || ' #' || n.rank, ' | ') FROM nirf_rankings n WHERE n.matched_aishe_code = c.aishe_code) AS nirf_all_categories,
           (SELECT a.grade FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code ORDER BY a.id DESC LIMIT 1) AS naac_grade,
           (SELECT a.cgpa FROM naac_accreditations a WHERE a.matched_aishe_code = c.aishe_code ORDER BY a.id DESC LIMIT 1) AS naac_cgpa
    FROM colleges c
    WHERE c.is_duplicate = 0
      AND c.lat IS NOT NULL AND c.lng IS NOT NULL
      AND c.status IN ${statuses}
      ${whereState ? 'AND LOWER(c.state) = LOWER(?)' : ''}
    ORDER BY c.state, c.university_name, c.clean_name
  `).all(...params);

  if (rows.length === 0) {
    console.log('No geocoded rows found to export.');
    return { files: [] };
  }

  // Group by State
  const byState = new Map();
  for (const r of rows) {
    if (!byState.has(r.state)) byState.set(r.state, []);
    byState.get(r.state).push(r);
  }

  const createdFiles = [];
  for (const [st, stRows] of byState.entries()) {
    const stateDir = path.join(EXPORT_DIR, safeSlug(st));
    fs.mkdirSync(stateDir, { recursive: true });

    // Group by University Name inside the state
    const byUni = new Map();
    for (const r of stRows) {
      const uni = r.university_name || 'Other / Independent';
      if (!byUni.has(uni)) byUni.set(uni, []);
      byUni.get(uni).push(r);
    }

    // Sort universities by count descending; keep top 9 + consolidate rest into "Other Universities"
    const sortedUnis = [...byUni.entries()].sort((a, b) => b[1].length - a[1].length);
    const layers = [];
    if (sortedUnis.length <= MAX_LAYERS_PER_MAP) {
      for (const [uni, uRows] of sortedUnis) layers.push({ name: uni, rows: uRows });
    } else {
      for (let i = 0; i < MAX_LAYERS_PER_MAP - 1; i++) {
        layers.push({ name: sortedUnis[i][0], rows: sortedUnis[i][1] });
      }
      const otherRows = sortedUnis.slice(MAX_LAYERS_PER_MAP - 1).flatMap((x) => x[1]);
      layers.push({ name: 'Other Universities', rows: otherRows });
    }

    // Chunk any layer exceeding 2,000 rows so My Maps import never fails
    const finalLayers = [];
    for (const layer of layers) {
      if (layer.rows.length <= MAX_ROWS_PER_LAYER) {
        finalLayers.push(layer);
      } else {
        for (let i = 0; i < layer.rows.length; i += MAX_ROWS_PER_LAYER) {
          const part = Math.floor(i / MAX_ROWS_PER_LAYER) + 1;
          finalLayers.push({
            name: `${layer.name} (Part ${part})`,
            rows: layer.rows.slice(i, i + MAX_ROWS_PER_LAYER),
          });
        }
      }
    }

    // Write CSV per layer
    const headers = [
      'Name', 'Latitude', 'Longitude', 'AISHE Code', 'District', 'State',
      'University', 'Management', 'College Type', 'Location', 'Established',
      'Website', 'NIRF Rank', 'NIRF Category', 'NIRF All Categories', 'NAAC Grade', 'NAAC CGPA',
      'Address', 'Geocode Source', 'Confidence', 'Status'
    ];

    finalLayers.forEach((layer, idx) => {
      const fileName = `${String(idx + 1).padStart(2, '0')}_${safeSlug(layer.name)}.csv`;
      const filePath = path.join(stateDir, fileName);
      const lines = [headers.map(csvEscape).join(',')];
      for (const r of layer.rows) {
        lines.push([
          r.clean_name, r.lat, r.lng, r.aishe_code, r.district, r.state,
          r.university_name, r.management, r.college_type, r.location_type,
          r.year_of_establishment, r.website, r.nirf_rank ?? '', r.nirf_category ?? '',
          r.nirf_all_categories ?? '', r.naac_grade ?? '', r.naac_cgpa ?? '', r.formatted_address,
          r.geocode_source, r.confidence, r.status
        ].map(csvEscape).join(','));
      }
      fs.writeFileSync(filePath, lines.join('\n'), 'utf8');
      createdFiles.push(filePath);
    });

    // Also write a combined KML (in packs of <= 10 layers for My Maps)
    for (let packIdx = 0; packIdx < finalLayers.length; packIdx += MAX_LAYERS_PER_MAP) {
      const packLayers = finalLayers.slice(packIdx, packIdx + MAX_LAYERS_PER_MAP);
      const kmlName = finalLayers.length > MAX_LAYERS_PER_MAP
        ? `${safeSlug(st)}_mymaps_part${Math.floor(packIdx / MAX_LAYERS_PER_MAP) + 1}.kml`
        : `${safeSlug(st)}_mymaps.kml`;
      const kmlPath = path.join(stateDir, kmlName);

      const foldersXml = packLayers.map((layer) => {
        const placemarks = layer.rows.map((r) => `
      <Placemark>
        <name>${xmlEscape(r.clean_name)}</name>
        <description>${xmlEscape(`AISHE: ${r.aishe_code}\nUniversity: ${r.university_name}\nManagement: ${r.management}\nDistrict: ${r.district}, ${r.state}\nNIRF: ${r.nirf_all_categories || 'N/A'}\nNAAC: ${r.naac_grade || 'N/A'}\nWebsite: ${r.website || 'N/A'}\nSource: ${r.geocode_source} (${r.confidence})`)}</description>
        <Point><coordinates>${r.lng},${r.lat},0</coordinates></Point>
      </Placemark>`).join('');
        return `
    <Folder>
      <name>${xmlEscape(layer.name)}</name>${placemarks}
    </Folder>`;
      }).join('');

      const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${xmlEscape(st)} - Affiliated Colleges</name>${foldersXml}
  </Document>
</kml>`;
      fs.writeFileSync(kmlPath, kml, 'utf8');
      createdFiles.push(kmlPath);
    }

    console.log(`Exported ${st}: ${stRows.length} colleges -> ${finalLayers.length} layer CSV(s) + KML in ${stateDir}`);
  }

  return { files: createdFiles };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const stateIdx = args.indexOf('--state');
  const state = stateIdx !== -1 ? args[stateIdx + 1] : null;
  exportMyMaps({ state });
}

module.exports = { exportMyMaps };
