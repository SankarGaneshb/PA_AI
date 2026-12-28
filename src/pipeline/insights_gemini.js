const { getDb } = require('../core/db');
const { extractTrustPrefix } = require('../core/parser');

const DEFAULT_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

async function fetchCollegeInsight(aisheCode) {
  const db = getDb();
  const cached = db.prepare(`SELECT * FROM college_insights WHERE aishe_code = ?`).get(aisheCode);
  if (cached) {
    return {
      aishe_code: cached.aishe_code,
      summary_text: cached.summary_text,
      maps_links: JSON.parse(cached.maps_links_json || '[]'),
      model: cached.model,
      cached: true,
    };
  }

  const col = db.prepare(`SELECT aishe_code, clean_name, district, state, lat, lng FROM colleges WHERE aishe_code = ?`).get(aisheCode);
  if (!col) throw new Error(`College ${aisheCode} not found`);

  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  const maxCalls = Number(process.env.MAX_FREE_GEMINI_MAPS_CALLS || 35);
  if (!apiKey) {
    throw new Error('Set GEMINI_API_KEY (or GOOGLE_API_KEY) to fetch live AI Review Summaries.');
  }

  const periodKey = new Date().toISOString().slice(0, 7);
  db.prepare(`INSERT OR IGNORE INTO quota_guard (provider, period_key, calls_used, max_calls) VALUES ('gemini_maps', ?, 0, ?)`).run(periodKey, maxCalls);
  const qRow = db.prepare(`SELECT calls_used, max_calls FROM quota_guard WHERE provider = 'gemini_maps' AND period_key = ?`).get(periodKey);
  if (qRow && qRow.calls_used >= maxCalls) {
    throw new Error(`Gemini Maps Grounding quota cap (${maxCalls}) reached for ${periodKey}.`);
  }

  const { campusName } = extractTrustPrefix(col.clean_name);
  const prompt = `Provide a concise review summary for "${campusName}" in ${col.district}, ${col.state}, India using Google Maps data:
1. Overall Google Rating & review count (if available).
2. 3 Positive Highlights from student/visitor reviews.
3. 2 Improvement Suggestions from reviews.
Keep it brief and factual.`;

  const body = {
    contents: [{ parts: [{ text: prompt }] }],
    tools: [{ googleMaps: {} }],
  };
  if (Number.isFinite(col.lat) && Number.isFinite(col.lng)) {
    body.toolConfig = {
      retrievalConfig: {
        latLng: { latitude: col.lat, longitude: col.lng },
      },
    };
  }

  db.prepare(`UPDATE quota_guard SET calls_used = calls_used + 1 WHERE provider = 'gemini_maps' AND period_key = ?`).run(periodKey);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(DEFAULT_MODEL)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini API HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const cand = data?.candidates?.[0];
  const summaryText = (cand?.content?.parts || []).map((p) => p.text || '').join('\n').trim() || 'No grounded insights returned.';
  const chunks = cand?.groundingMetadata?.groundingChunks || [];
  const mapsLinks = chunks
    .map((ch) => (ch.maps ? { title: ch.maps.title || 'Google Maps', uri: ch.maps.uri || '#' } : null))
    .filter(Boolean);

  db.prepare(`
    INSERT OR REPLACE INTO college_insights (aishe_code, summary_text, maps_links_json, model, updated_at)
    VALUES (?, ?, ?, ?, datetime('now'))
  `).run(aisheCode, summaryText, JSON.stringify(mapsLinks), DEFAULT_MODEL);

  return {
    aishe_code: aisheCode,
    summary_text: summaryText,
    maps_links: mapsLinks,
    model: DEFAULT_MODEL,
    cached: false,
  };
}

module.exports = { fetchCollegeInsight };
