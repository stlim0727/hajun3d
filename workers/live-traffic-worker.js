/**
 * Cloudflare Worker CORS proxy for Hajun Plane 3D live ADS-B traffic.
 *
 * Verified upstreams (2026-12-27):
 *   - Primary:  https://opendata.adsb.fi/api/v3/lat/{lat}/lon/{lon}/dist/{distNm} (HTTP 200, no CORS)
 *   - Fallback: https://api.adsb.lol/v2/point/{lat}/{lon}/{distNm}               (HTTP 200, no CORS)
 *
 * Deploy (Cloudflare free tier: 100k req/day):
 *   wrangler deploy workers/live-traffic-worker.js --name hajun3d-live-traffic --compatibility-date 2026-12-01
 *
 * Then set `window.LIVE_TRAFFIC_API_URL` in web/js/geo_config.js (or pass ?liveTrafficUrl=...)
 * to: https://hajun3d-live-traffic.<your-subdomain>.workers.dev/api/live-traffic
 */

const FT_TO_M = 0.3048;
const KT_TO_MS = 0.514444;
const FPM_TO_MS = 0.00508;
const CACHE_TTL_SEC = 25;
const STALE_TTL_MS = 5 * 60 * 1000;
const staleMemory = new Map();

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function toFinite(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeAircraft(ac) {
  if (!ac || typeof ac !== 'object') return null;
  const lat = toFinite(ac.lat);
  const lon = toFinite(ac.lon);
  if (lat === null || lon === null) return null;
  const icao24 = String(ac.hex || ac.icao24 || '').trim().toLowerCase();
  if (!icao24) return null;

  const onGround = ac.alt_baro === 'ground' || ac.on_ground === true;
  let altFt = onGround ? 0 : (toFinite(ac.alt_geom) ?? toFinite(ac.alt_baro) ?? 0);
  const speedKt = toFinite(ac.gs) ?? 0;
  const headingDeg = toFinite(ac.track) ?? toFinite(ac.true_heading) ?? 0;
  const verticalRateFpm = toFinite(ac.baro_rate) ?? toFinite(ac.geom_rate) ?? 0;

  return {
    icao24,
    callsign: String(ac.flight || ac.callsign || '').trim().toUpperCase() || icao24.toUpperCase(),
    type: String(ac.t || ac.type || '').trim().toUpperCase() || 'UNK',
    reg: String(ac.r || ac.reg || '').trim().toUpperCase(),
    lat: Number(lat.toFixed(6)),
    lon: Number(lon.toFixed(6)),
    altFt: Math.round(altFt),
    altM: Math.round(altFt * FT_TO_M * 10) / 10,
    speedKt: Math.round(speedKt),
    speedMs: Math.round(Math.max(0, speedKt * KT_TO_MS) * 10) / 10,
    headingDeg: Number((((headingDeg % 360) + 360) % 360).toFixed(1)),
    verticalRateFpm: Math.round(verticalRateFpm),
    verticalRateMs: Math.round(verticalRateFpm * FPM_TO_MS * 10) / 10,
    onGround,
  };
}

function normalizeOpenSkyState(st) {
  if (!Array.isArray(st) || st.length < 11) return null;
  const icao24 = String(st[0] || '').trim().toLowerCase();
  const lon = toFinite(st[5]);
  const lat = toFinite(st[6]);
  if (!icao24 || lat === null || lon === null) return null;
  const onGround = st[8] === true;
  const altM = onGround ? 0 : (toFinite(st[13]) ?? toFinite(st[7]) ?? 0);
  const altFt = altM / FT_TO_M;
  const speedMs = Math.max(0, toFinite(st[9]) ?? 0);
  const speedKt = speedMs / KT_TO_MS;
  const headingDeg = toFinite(st[10]) ?? 0;
  const verticalRateMs = toFinite(st[11]) ?? 0;
  const verticalRateFpm = verticalRateMs / FPM_TO_MS;
  return {
    icao24,
    callsign: String(st[1] || '').trim().toUpperCase() || icao24.toUpperCase(),
    type: 'JET',
    reg: '',
    lat: Number(lat.toFixed(6)),
    lon: Number(lon.toFixed(6)),
    altFt: Math.round(altFt),
    altM: Math.round(altM * 10) / 10,
    speedKt: Math.round(speedKt),
    speedMs: Math.round(speedMs * 10) / 10,
    headingDeg: Number((((headingDeg % 360) + 360) % 360).toFixed(1)),
    verticalRateFpm: Math.round(verticalRateFpm),
    verticalRateMs: Math.round(verticalRateMs * 10) / 10,
    onGround,
  };
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

export default {
  async fetch(request, _env, ctx) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return jsonResponse({ ok: true, service: 'hajun3d-live-traffic' });
    }
    if (url.pathname !== '/api/live-traffic') {
      return jsonResponse({ ok: false, error: 'Use /api/live-traffic?lat=35.17&lon=128.94&distNm=45' }, 404);
    }

    const lat = toFinite(url.searchParams.get('lat'));
    const lon = toFinite(url.searchParams.get('lon'));
    const distNm = toFinite(url.searchParams.get('distNm')) ?? 45;
    if (lat === null || lon === null || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      return jsonResponse({ ok: false, error: 'Valid lat/lon required' }, 400);
    }

    // Quantize coordinates to 0.5 deg grid to maximize Cloudflare edge cache hits across users.
    const qLat = Math.round(lat * 2) / 2;
    const qLon = Math.round(lon * 2) / 2;
    const qDist = clamp(Math.round(distNm / 10) * 10, 10, 250);
    const keyStr = `${qLat.toFixed(1)}|${qLon.toFixed(1)}|${qDist}`;
    const cacheKey = new Request(`${url.origin}/api/live-traffic?lat=${qLat.toFixed(1)}&lon=${qLon.toFixed(1)}&distNm=${qDist}`);
    const cache = caches.default;
    const cached = await cache.match(cacheKey);
    if (cached) return cached;

    const dLat = Math.max(0.5, qDist / 60);
    const dLon = Math.max(0.5, qDist / (60 * Math.max(0.2, Math.cos((qLat * Math.PI) / 180))));
    const lamin = (qLat - dLat).toFixed(2);
    const lamax = (qLat + dLat).toFixed(2);
    const lomin = (qLon - dLon).toFixed(2);
    const lomax = (qLon + dLon).toFixed(2);

    const providers = [
      {
        name: 'adsb.lol',
        kind: 'adsb',
        url: `https://api.adsb.lol/v2/point/${qLat.toFixed(2)}/${qLon.toFixed(2)}/${qDist}`,
      },
      {
        name: 'opensky',
        kind: 'opensky',
        url: `https://opensky-network.org/api/states/all?lamin=${lamin}&lomin=${lomin}&lamax=${lamax}&lomax=${lomax}`,
      },
      {
        name: 'adsb.fi',
        kind: 'adsb',
        url: `https://opendata.adsb.fi/api/v3/lat/${qLat.toFixed(2)}/lon/${qLon.toFixed(2)}/dist/${qDist}`,
      },
    ];

    const errors = [];
    for (const provider of providers) {
      try {
        const res = await fetch(provider.url, {
          headers: { Accept: 'application/json', 'User-Agent': 'hajun3d-live-traffic-worker/1.2' },
          cf: { cacheTtl: CACHE_TTL_SEC, cacheEverything: true },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const raw = await res.json();
        const aircraft = [];
        if (provider.kind === 'opensky') {
          const states = Array.isArray(raw?.states) ? raw.states : [];
          for (const st of states) {
            const norm = normalizeOpenSkyState(st);
            if (norm) aircraft.push(norm);
          }
        } else {
          const list = Array.isArray(raw?.ac) ? raw.ac : Array.isArray(raw?.aircraft) ? raw.aircraft : [];
          for (const item of list) {
            const norm = normalizeAircraft(item);
            if (norm) aircraft.push(norm);
          }
        }
        const payload = {
          ok: true,
          source: provider.name,
          center: { lat: qLat, lon: qLon, distNm: qDist },
          timestamp: Date.now(),
          count: aircraft.length,
          aircraft,
        };
        staleMemory.set(keyStr, { savedAt: Date.now(), payload });
        const response = jsonResponse(
          payload,
          200,
          { 'Cache-Control': `public, max-age=${CACHE_TTL_SEC}, s-maxage=${CACHE_TTL_SEC}` },
        );
        ctx.waitUntil(cache.put(cacheKey, response.clone()));
        return response;
      } catch (err) {
        errors.push(`${provider.name}: ${err.message}`);
      }
    }

    // Serve last known good snapshot on transient 429/5xx upstream errors.
    const stale = staleMemory.get(keyStr);
    if (stale && Date.now() - stale.savedAt < STALE_TTL_MS) {
      return jsonResponse(
        { ...stale.payload, stale: true, errors },
        200,
        { 'Cache-Control': 'public, max-age=10, s-maxage=10' },
      );
    }

    return jsonResponse({ ok: false, aircraft: [], count: 0, errors }, 502, { 'Cache-Control': 'no-store' });
  },
};
