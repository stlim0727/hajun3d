#!/usr/bin/env node
/**
 * Local ADS-B live-traffic proxy for Hajun Plane 3D.
 *
 * Fetches real-time aircraft state vectors around a WGS84 point from
 * adsb.fi (primary) with airplanes.live (fallback), normalizes them into
 * a compact JSON schema, caches by 0.25 deg grid cell for 10s, and adds
 * permissive CORS headers for local browser development.
 *
 * Usage:
 *   node scripts/live-traffic-proxy.mjs
 *   PORT=8787 node scripts/live-traffic-proxy.mjs
 *   node scripts/live-traffic-proxy.mjs --self-test
 */
import http from 'node:http';
import { URL } from 'node:url';

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const CACHE_TTL_MS = 10_000;
const FETCH_TIMEOUT_MS = 6_000;
const FT_TO_M = 0.3048;
const KT_TO_MS = 0.514444;
const FPM_TO_MS = 0.00508;

const cache = new Map();
const startedAt = Date.now();

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function toFiniteNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function normalizeAircraftRecord(ac) {
  if (!ac || typeof ac !== 'object') return null;
  const lat = toFiniteNumber(ac.lat);
  const lon = toFiniteNumber(ac.lon);
  if (lat === null || lon === null) return null;

  const icao24 = String(ac.hex || ac.icao24 || '').trim().toLowerCase();
  if (!icao24) return null;

  const rawCallsign = String(ac.flight || ac.callsign || '').trim().toUpperCase();
  const type = String(ac.t || ac.type || '').trim().toUpperCase();
  const reg = String(ac.r || ac.reg || '').trim().toUpperCase();

  const onGround = ac.alt_baro === 'ground' || ac.on_ground === true;
  let altFt = null;
  if (onGround) {
    altFt = 0;
  } else {
    altFt = toFiniteNumber(ac.alt_geom);
    if (altFt === null) altFt = toFiniteNumber(ac.alt_baro);
    if (altFt === null) altFt = 0;
  }
  const altM = altFt * FT_TO_M;

  const speedKt = toFiniteNumber(ac.gs) ?? 0;
  const speedMs = Math.max(0, speedKt * KT_TO_MS);
  const headingDeg = toFiniteNumber(ac.track) ?? toFiniteNumber(ac.true_heading) ?? 0;
  const verticalRateFpm = toFiniteNumber(ac.baro_rate) ?? toFiniteNumber(ac.geom_rate) ?? 0;
  const verticalRateMs = verticalRateFpm * FPM_TO_MS;

  return {
    icao24,
    callsign: rawCallsign || icao24.toUpperCase(),
    type: type || 'UNK',
    reg,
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

async function fetchJsonWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'hajun3d-local-live-traffic/1.0',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLiveTraffic(lat, lon, distNm) {
  const qLat = Math.round(lat * 4) / 4;
  const qLon = Math.round(lon * 4) / 4;
  const qDist = clamp(Math.round(distNm / 10) * 10, 10, 250);
  const key = `${qLat}|${qLon}|${qDist}`;
  const now = Date.now();

  const cached = cache.get(key);
  if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
    return { ...cached.payload, cached: true };
  }

  const providers = [
    {
      name: 'adsb.fi',
      url: `https://opendata.adsb.fi/api/v3/lat/${qLat.toFixed(2)}/lon/${qLon.toFixed(2)}/dist/${qDist}`,
    },
    {
      name: 'adsb.lol',
      url: `https://api.adsb.lol/v2/point/${qLat.toFixed(2)}/${qLon.toFixed(2)}/${qDist}`,
    },
  ];

  const errors = [];
  for (const provider of providers) {
    try {
      const raw = await fetchJsonWithTimeout(provider.url);
      const list = Array.isArray(raw?.aircraft)
        ? raw.aircraft
        : Array.isArray(raw?.ac)
          ? raw.ac
          : [];
      const aircraft = [];
      for (const item of list) {
        const norm = normalizeAircraftRecord(item);
        if (norm) aircraft.push(norm);
      }
      const payload = {
        ok: true,
        source: provider.name,
        center: { lat: qLat, lon: qLon, distNm: qDist },
        timestamp: now,
        count: aircraft.length,
        aircraft,
      };
      cache.set(key, { fetchedAt: now, payload });
      if (cache.size > 64) {
        const oldestKey = cache.keys().next().value;
        cache.delete(oldestKey);
      }
      return { ...payload, cached: false };
    } catch (err) {
      errors.push(`${provider.name}: ${err.message}`);
    }
  }

  if (cached) {
    return { ...cached.payload, cached: true, stale: true, errors };
  }
  return {
    ok: false,
    source: null,
    center: { lat: qLat, lon: qLon, distNm: qDist },
    timestamp: now,
    count: 0,
    aircraft: [],
    errors,
  };
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function runSelfTest() {
  const sample = normalizeAircraftRecord({
    hex: '71BE12',
    flight: 'KAL123  ',
    t: 'b77w',
    r: 'hl8006',
    lat: 35.1923412,
    lon: 128.9812345,
    alt_geom: 12000,
    gs: 320,
    track: 395,
    baro_rate: 1200,
  });
  const ground = normalizeAircraftRecord({
    hex: '71bf01',
    flight: 'AAR8101',
    t: 'A321',
    lat: 35.17,
    lon: 128.94,
    alt_baro: 'ground',
    gs: 14,
    track: -10,
  });
  if (!sample || sample.callsign !== 'KAL123' || sample.type !== 'B77W' || sample.headingDeg !== 35) {
    throw new Error(`Self-test failed for airborne sample: ${JSON.stringify(sample)}`);
  }
  if (!ground || !ground.onGround || ground.altFt !== 0 || ground.headingDeg !== 350) {
    throw new Error(`Self-test failed for ground sample: ${JSON.stringify(ground)}`);
  }
  if (normalizeAircraftRecord({ hex: '000000' }) !== null) {
    throw new Error('Self-test failed: record without lat/lon should return null');
  }
  console.log('✔ live-traffic-proxy self-test passed');
}

if (process.argv.includes('--self-test')) {
  runSelfTest();
} else {
  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://${req.headers.host || `${HOST}:${PORT}`}`);
    if (url.pathname === '/health') {
      sendJson(res, 200, {
        ok: true,
        cacheSize: cache.size,
        uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      });
      return;
    }

    if (url.pathname === '/api/live-traffic') {
      const lat = toFiniteNumber(url.searchParams.get('lat'));
      const lon = toFiniteNumber(url.searchParams.get('lon'));
      const distNm = toFiniteNumber(url.searchParams.get('distNm')) ?? 60;
      if (lat === null || lon === null || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        sendJson(res, 400, { ok: false, error: 'Valid lat and lon query parameters are required.' });
        return;
      }
      const payload = await fetchLiveTraffic(lat, lon, distNm);
      sendJson(res, payload.ok ? 200 : 502, payload);
      return;
    }

    sendJson(res, 404, {
      ok: false,
      error: 'Not found. Use /health or /api/live-traffic?lat=35.17&lon=128.94&distNm=60',
    });
  });

  server.listen(PORT, HOST, () => {
    console.log(`[live-traffic-proxy] listening at http://${HOST}:${PORT}`);
    console.log(`[live-traffic-proxy] example: http://${HOST}:${PORT}/api/live-traffic?lat=35.17&lon=128.94&distNm=60`);
  });
}
