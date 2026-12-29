const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { getDb } = require('../src/core/db');
const { syncNirf, parseNirfTable, rematchExistingNirf } = require('../src/pipeline/sync_nirf');
const { fetchCollegeInsight } = require('../src/pipeline/insights_gemini');
const { geocodeBatch, rescoreExisting } = require('../src/pipeline/geocode');
const { runRecheck, haversineKm, isWithinDistrict } = require('../src/pipeline/recheck_review');

function setupTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-ai-net-'));
  const dbPath = path.join(dir, 'test.db');
  const prevDb = process.env.PA_AI_DB_PATH;
  const prevGem = process.env.GEMINI_API_KEY;
  const prevGmaps = process.env.GOOGLE_MAPS_API_KEY;
  process.env.PA_AI_DB_PATH = dbPath;
  return {
    dir,
    cleanup() {
      if (prevDb === undefined) delete process.env.PA_AI_DB_PATH;
      else process.env.PA_AI_DB_PATH = prevDb;
      if (prevGem === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGem;
      if (prevGmaps === undefined) delete process.env.GOOGLE_MAPS_API_KEY;
      else process.env.GOOGLE_MAPS_API_KEY = prevGmaps;
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    },
  };
}

function seedCollege(db, { aishe_code, clean_name, state = 'Goa', district = 'North Goa', status = 'pending', lat = null, lng = null, confidence = 0, geocode_source = null }) {
  db.prepare(`
    INSERT INTO colleges (aishe_code, raw_name, clean_name, normalized_key, state, district, status, lat, lng, confidence, geocode_source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(aishe_code, clean_name, clean_name, clean_name.toLowerCase(), state, district, status, lat, lng, confidence, geocode_source);
}

test('parseNirfTable, rematchExistingNirf, and syncNirf with mocked fetch', async (t) => {
  const env = setupTempEnv();
  const sampleHtml = `
    <html><body>
      <a href="EngineeringRanking150.html">Rank-band: 101-150</a>
      <table><tbody>
        <tr>
          <td>IR-E-C-1269</td>
          <td>Alpha Engineering College <a href="https://www.nirfindia.org/nirfpdfcdn/2025/pdf/Engineering/IR-E-C-1269.pdf">PDF</a></td>
          <td>Panaji</td>
          <td>Goa</td>
          <td>62.50</td>
          <td>45</td>
        </tr>
      </tbody></table>
    </body></html>
  `;
  const bandHtml = `
    <html><body><table><tbody>
      <tr><td>Beta Institute of Technology</td><td>Mapusa</td><td>Goa</td></tr>
    </tbody></table></body></html>
  `;

  t.mock.method(global, 'fetch', async (url) => {
    const u = String(url);
    if (u.includes('EngineeringRanking150.html')) {
      return { ok: true, status: 200, text: async () => bandHtml };
    }
    if (u.includes('EngineeringRanking.html')) {
      return { ok: true, status: 200, text: async () => sampleHtml };
    }
    return { ok: false, status: 404, text: async () => '' };
  });

  try {
    const parsed = parseNirfTable(sampleHtml, 2025, 'Engineering');
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].nirf_id, 'IR-E-C-1269');
    assert.equal(parsed[0].rank, 45);
    assert.equal(parsed[0].score, 62.5);
    assert.ok(parsed[0].pdf_url.endsWith('IR-E-C-1269.pdf'));

    const db = getDb();
    seedCollege(db, { aishe_code: 'C-1269', clean_name: 'Alpha Engineering College', state: 'Goa', district: 'North Goa' });
    seedCollege(db, { aishe_code: 'C-2000', clean_name: 'Beta Institute of Technology', state: 'Goa', district: 'North Goa' });

    const res = await syncNirf({ year: 2025, stateFilter: 'Goa' });
    assert.ok(res.totalFetched >= 2);
    assert.ok(res.totalMatched >= 1);

    const rem = rematchExistingNirf({ stateFilter: 'Goa' });
    assert.ok(rem.total >= 2);
    assert.ok(rem.matched >= 1);
    db.close();
  } finally {
    env.cleanup();
  }
});

test('fetchCollegeInsight handles errors, mocked Gemini response, caching, and quota', async (t) => {
  const env = setupTempEnv();
  try {
    const db = getDb();
    await assert.rejects(() => fetchCollegeInsight('C-MISSING'), /not found/);

    seedCollege(db, { aishe_code: 'C-101', clean_name: 'Goa College of Engineering', state: 'Goa', district: 'North Goa', lat: 15.42, lng: 73.98 });
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    await assert.rejects(() => fetchCollegeInsight('C-101'), /Set GEMINI_API_KEY/);

    process.env.GEMINI_API_KEY = 'test-gemini-key';
    t.mock.method(global, 'fetch', async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [
          {
            content: { parts: [{ text: 'Rating: 4.3/5. Great campus.' }] },
            groundingMetadata: {
              groundingChunks: [{ maps: { title: 'Goa College of Engineering', uri: 'https://maps.google.com/?q=15.42,73.98' } }],
            },
          },
        ],
      }),
    }));

    const first = await fetchCollegeInsight('C-101');
    assert.equal(first.cached, false);
    assert.ok(first.summary_text.includes('4.3/5'));
    assert.equal(first.maps_links.length, 1);

    const second = await fetchCollegeInsight('C-101');
    assert.equal(second.cached, true);
    assert.equal(second.summary_text, first.summary_text);
    db.close();
  } finally {
    env.cleanup();
  }
});

test('geocodeBatch and rescoreExisting with mocked Nominatim/Google and cache', async (t) => {
  const env = setupTempEnv();
  try {
    const db = getDb();
    delete process.env.GOOGLE_MAPS_API_KEY;
    seedCollege(db, { aishe_code: 'C-301', clean_name: 'St. Xavier College', state: 'Goa', district: 'North Goa', status: 'pending' });
    seedCollege(db, { aishe_code: 'C-302', clean_name: 'Unknown Rural College', state: 'Goa', district: 'South Goa', status: 'pending' });
    db.prepare(`INSERT INTO district_centroids (state, district, lat, lng) VALUES ('Goa', 'South Goa', 15.27, 74.08)`).run();

    t.mock.method(global, 'fetch', async (url) => {
      const u = String(url);
      if (u.includes('nominatim') && u.includes('Xavier')) {
        return {
          ok: true,
          status: 200,
          json: async () => ([{
            lat: '15.591',
            lon: '73.811',
            display_name: 'St. Xavier College, Mapusa, North Goa, Goa, India',
            place_id: 12345,
          }]),
        };
      }
      return { ok: true, status: 200, json: async () => ([]) };
    });

    const stats = await geocodeBatch({ state: 'Goa', limit: 10 });
    assert.equal(stats.geocoded + stats.needs_review + stats.not_found, 2);

    // Also exercise Google Maps geocoding path in geocodeBatch, then rescoreExisting
    process.env.GOOGLE_MAPS_API_KEY = 'test-google-key';
    process.env.MAX_FREE_GOOGLE_CALLS = '10';
    seedCollege(db, { aishe_code: 'C-303', clean_name: 'Don Bosco College', state: 'Goa', district: 'North Goa', status: 'pending' });
    t.mock.method(global, 'fetch', async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        status: 'OK',
        results: [{
          name: 'Don Bosco College',
          formatted_address: 'Panaji, North Goa, Goa, India',
          place_id: 'gplace123',
          geometry: { location: { lat: 15.49, lng: 73.83 } },
        }],
      }),
    }));
    const gStats = await geocodeBatch({ state: 'Goa', limit: 10 });
    assert.ok(gStats.geocoded >= 1 || gStats.needs_review >= 1);
    const c303 = db.prepare(`SELECT status, lat, lng, geocode_source FROM colleges WHERE aishe_code = 'C-303'`).get();
    assert.equal(c303.geocode_source, 'google_places');
    assert.equal(c303.lat, 15.49);

    const rescored = await rescoreExisting({ state: 'Goa' });
    assert.ok(rescored.total >= 1);
    db.close();
  } finally {
    env.cleanup();
  }
});

test('recheck_review helpers and runRecheck with mocked Google fetch', async (t) => {
  const env = setupTempEnv();
  try {
    assert.equal(haversineKm(15.5, 73.8, 15.5, 73.8), 0);
    assert.equal(isWithinDistrict(15.55, 73.85, 'North Goa', [15.5, 73.8], 60).ok, true);
    assert.equal(isWithinDistrict(28.6, 77.2, 'North Goa', [15.5, 73.8], 60).ok, false);

    const db = getDb();
    process.env.GOOGLE_MAPS_API_KEY = 'test-google-key';
    db.prepare(`INSERT INTO district_centroids (state, district, lat, lng) VALUES ('Goa', 'North Goa', 15.5, 73.8)`).run();
    seedCollege(db, {
      aishe_code: 'C-401',
      clean_name: 'Dhempe College of Arts and Science',
      state: 'Goa',
      district: 'North Goa',
      status: 'needs_review',
      lat: 15.5,
      lng: 73.8,
      confidence: 0.4,
      geocode_source: 'district_centroid',
    });

    t.mock.method(global, 'fetch', async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        status: 'OK',
        results: [{
          name: 'Dhempe College of Arts and Science',
          formatted_address: 'Miramar, Panaji, North Goa, Goa 403001, India',
          geometry: { location: { lat: 15.48, lng: 73.81 } },
        }],
      }),
    }));

    await runRecheck({ provider: 'google', apply: true, state: 'Goa', limit: 5, sleepSec: 0 });

    const updated = db.prepare(`SELECT status, geocode_source FROM colleges WHERE aishe_code = 'C-401'`).get();
    assert.equal(updated.status, 'approved');
    assert.equal(updated.geocode_source, 'batch_google');
    db.close();
  } finally {
    env.cleanup();
  }
});
