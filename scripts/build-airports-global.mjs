#!/usr/bin/env node
/**
 * build-airports-global.mjs
 *
 * Generates web/js/airports_global.js from public-domain OurAirports CSVs
 * (airports.csv + runways.csv). Keeps all large airports plus scheduled/IATA
 * medium airports with real longest-runway heading and length.
 *
 * Usage: node scripts/build-airports-global.mjs
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const AIRPORTS_URL = 'https://davidmegginson.github.io/ourairports-data/airports.csv';
const RUNWAYS_URL = 'https://davidmegginson.github.io/ourairports-data/runways.csv';

const MODELED_ICAOS = new Set(['RKPK', 'RKSI', 'RKSS', 'RKPC']);

const NAME_OVERRIDES = {
  RKPK: '김해국제공항 (Gimhae)',
  RKSI: '인천국제공항 (Incheon)',
  RKSS: '김포국제공항 (Gimpo)',
  RKPC: '제주국제공항 (Jeju)',
  RKTN: '대구국제공항 (Daegu)',
  RKJK: '군산공항 (Gunsan)',
  RKJJ: '광주공항 (Gwangju)',
  RKTU: '청주국제공항 (Cheongju)',
  RKNY: '양양국제공항 (Yangyang)',
  RJFF: '후쿠오카공항 (Fukuoka)',
};

const SCENIC_PRESETS = [
  { id: 'SCENIC-HAEUNDAE', name: '해운대 LCT (Haeundae)', region: 'KR', lat: 35.1603, lon: 129.1690, elevationM: 0, headingDeg: 90, type: 'scenic', icon: '🌊' },
  { id: 'SCENIC-SEOUL', name: '서울 남산·한강 (Seoul)', region: 'KR', lat: 37.5512, lon: 126.9882, elevationM: 40, headingDeg: 280, type: 'scenic', icon: '🏙️' },
  { id: 'SCENIC-HALLASAN', name: '제주 한라산 (Hallasan)', region: 'KR', lat: 33.3625, lon: 126.5335, elevationM: 1947, headingDeg: 0, type: 'scenic', icon: '🌋' },
  { id: 'SCENIC-FUJI', name: 'Mount Fuji (후지산)', region: 'JP', lat: 35.3606, lon: 138.7274, elevationM: 3776, headingDeg: 35, type: 'scenic', icon: '🗻' },
  { id: 'SCENIC-MANHATTAN', name: 'Manhattan Skyline (NYC)', region: 'US', lat: 40.7061, lon: -74.0092, elevationM: 10, headingDeg: 25, type: 'scenic', icon: '🗽' },
  { id: 'SCENIC-GG', name: 'Golden Gate Bridge (SF)', region: 'US', lat: 37.8199, lon: -122.4783, elevationM: 5, headingDeg: 185, type: 'scenic', icon: '🌉' },
  { id: 'SCENIC-GRANDCANYON', name: 'Grand Canyon Rim', region: 'US', lat: 36.1069, lon: -112.1129, elevationM: 2100, headingDeg: 300, type: 'scenic', icon: '🏜️' },
  { id: 'SCENIC-ALPS', name: 'Matterhorn / Swiss Alps', region: 'CH', lat: 45.9766, lon: 7.6586, elevationM: 4478, headingDeg: 210, type: 'scenic', icon: '🏔️' },
  { id: 'SCENIC-EIFFEL', name: 'Paris Eiffel Tower', region: 'FR', lat: 48.8584, lon: 2.2945, elevationM: 35, headingDeg: 130, type: 'scenic', icon: '🗼' },
  { id: 'SCENIC-DUBAI', name: 'Dubai Burj Khalifa', region: 'AE', lat: 25.1972, lon: 55.2744, elevationM: 10, headingDeg: 230, type: 'scenic', icon: '🌆' },
  { id: 'SCENIC-SYDNEY', name: 'Sydney Harbour & Opera', region: 'AU', lat: -33.8568, lon: 151.2153, elevationM: 5, headingDeg: 245, type: 'scenic', icon: '⛵' },
  { id: 'SCENIC-RIO', name: 'Rio Christ & Sugarloaf', region: 'BR', lat: -22.9519, lon: -43.2105, elevationM: 700, headingDeg: 100, type: 'scenic', icon: '🌴' },
];

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function indexByHeader(header) {
  const map = {};
  header.forEach((name, idx) => { map[name] = idx; });
  return map;
}

function cleanName(raw) {
  return String(raw || '')
    .replace(/\s+International Airport$/i, ' Intl')
    .replace(/\s+Airport$/i, '')
    .trim();
}

function initialBearingDeg(lat1, lon1, lat2, lon2) {
  const toRad = Math.PI / 180;
  const p1 = lat1 * toRad;
  const p2 = lat2 * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const y = Math.sin(dLon) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function runwayMidpoint(leLat, leLon, heLat, heLon) {
  const lat = (leLat + heLat) / 2;
  let dLon = heLon - leLon;
  if (dLon > 180) dLon -= 360;
  if (dLon < -180) dLon += 360;
  let lon = leLon + dLon / 2;
  if (lon > 180) lon -= 360;
  if (lon < -180) lon += 360;
  return { lat, lon };
}

function parseFinite(raw) {
  if (raw === undefined || raw === null || raw === '') return NaN;
  const n = Number(raw);
  return Number.isFinite(n) ? n : NaN;
}

async function main() {
  console.log('Fetching OurAirports CSVs...');
  const [airportsRes, runwaysRes] = await Promise.all([
    fetch(AIRPORTS_URL),
    fetch(RUNWAYS_URL),
  ]);
  if (!airportsRes.ok) throw new Error(`airports.csv HTTP ${airportsRes.status}`);
  if (!runwaysRes.ok) throw new Error(`runways.csv HTTP ${runwaysRes.status}`);

  const [airportsText, runwaysText] = await Promise.all([
    airportsRes.text(),
    runwaysRes.text(),
  ]);

  const runwayRows = parseCsvRows(runwaysText);
  const rIdx = indexByHeader(runwayRows[0]);
  const bestRunway = new Map();
  let midpointCount = 0;
  for (let i = 1; i < runwayRows.length; i++) {
    const r = runwayRows[i];
    if (r[rIdx.closed] === '1') continue;
    const ident = r[rIdx.airport_ident];
    if (!ident) continue;
    const lengthFt = Number(r[rIdx.length_ft]) || 0;
    const lighted = r[rIdx.lighted] === '1' ? 1 : 0;
    const leLat = parseFinite(r[rIdx.le_latitude_deg]);
    const leLon = parseFinite(r[rIdx.le_longitude_deg]);
    const heLat = parseFinite(r[rIdx.he_latitude_deg]);
    const heLon = parseFinite(r[rIdx.he_longitude_deg]);
    const hasEndpoints = Number.isFinite(leLat) && Number.isFinite(leLon)
      && Number.isFinite(heLat) && Number.isFinite(heLon);
    const rawHeading = parseFinite(r[rIdx.le_heading_degT]);
    const heading = Number.isFinite(rawHeading)
      ? ((rawHeading % 360) + 360) % 360
      : (hasEndpoints ? initialBearingDeg(leLat, leLon, heLat, heLon) : NaN);
    const score = lengthFt + (lighted ? 500 : 0);
    const prev = bestRunway.get(ident);
    if (!prev || score > prev.score) {
      const mid = hasEndpoints ? runwayMidpoint(leLat, leLon, heLat, heLon) : null;
      bestRunway.set(ident, {
        score,
        lengthM: lengthFt > 0 ? Math.round(lengthFt * 0.3048) : 0,
        headingDeg: Number.isFinite(heading) ? Math.round((((heading % 360) + 360) % 360) * 10) / 10 : 0,
        midLat: mid ? mid.lat : NaN,
        midLon: mid ? mid.lon : NaN,
      });
    }
  }

  const airportRows = parseCsvRows(airportsText);
  const aIdx = indexByHeader(airportRows[0]);
  const entries = [];

  for (let i = 1; i < airportRows.length; i++) {
    const r = airportRows[i];
    const type = r[aIdx.type];
    if (type !== 'large_airport' && type !== 'medium_airport') continue;
    const icao = (r[aIdx.ident] || '').trim().toUpperCase();
    if (!icao || icao.length > 6) continue;
    const iata = (r[aIdx.iata_code] || '').trim().toUpperCase();
    const scheduled = r[aIdx.scheduled_service] === 'yes';

    if (type === 'medium_airport' && !scheduled && !iata && !MODELED_ICAOS.has(icao) && !NAME_OVERRIDES[icao]) {
      continue;
    }

    const rwy = bestRunway.get(icao) || { lengthM: 0, headingDeg: 0, midLat: NaN, midLon: NaN };
    const useRunwayMid = Number.isFinite(rwy.midLat) && Number.isFinite(rwy.midLon);
    if (useRunwayMid) midpointCount++;
    const lat = useRunwayMid ? rwy.midLat : Number(r[aIdx.latitude_deg]);
    const lon = useRunwayMid ? rwy.midLon : Number(r[aIdx.longitude_deg]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const elevFt = Number(r[aIdx.elevation_ft]);
    const elevM = Number.isFinite(elevFt) ? Math.round(elevFt * 0.3048) : 0;
    const name = NAME_OVERRIDES[icao] || cleanName(r[aIdx.name]);
    const city = (r[aIdx.municipality] || '').trim();
    const country = (r[aIdx.iso_country] || '').trim();
    const modeled = MODELED_ICAOS.has(icao) ? 1 : 0;
    const tier = (type === 'large_airport' || modeled || NAME_OVERRIDES[icao]) ? 1 : 2;

    entries.push([
      icao,
      iata,
      name,
      city,
      country,
      Number(lat.toFixed(5)),
      Number(lon.toFixed(5)),
      elevM,
      rwy.headingDeg,
      rwy.lengthM,
      modeled,
      tier,
    ]);
  }
  console.log(`Used true runway midpoint coordinates for ${midpointCount} / ${entries.length} airports`);

  // Sort modeled first, then tier 1 (large), then alphabetical by ICAO.
  entries.sort((a, b) => (b[10] - a[10]) || (a[11] - b[11]) || a[0].localeCompare(b[0]));

  const largeCount = entries.filter((e) => e[11] === 1).length;
  const output = `/**
 * airports_global.js — OurAirports global directory + scenic presets.
 *
 * Generated by scripts/build-airports-global.mjs from public-domain
 * OurAirports CSV data (${entries.length} airports: ${largeCount} large/hub, ${entries.length - largeCount} medium).
 * Works completely offline and on file:// WebView (no CORS fetch required).
 */
(function (root) {
  'use strict';

  const EARTH_RADIUS_KM = 6371.0088;
  const DEG = Math.PI / 180;

  // Tuple: [icao, iata, name, city, country, lat, lon, elevM, headingDeg, runwayLengthM, modeled, tier]
  const AIRPORT_ROWS = ${JSON.stringify(entries)};

  const SCENIC_PRESETS = ${JSON.stringify(SCENIC_PRESETS, null, 2)};

  const FEATURED_3D_FOLDER_DEFS = [
    {
      id: 'skyline',
      icon: '🏙️',
      label: '도심 스카이라인 · 랜드마크',
      shortLabel: '🏙️ 3D 도심 스카이라인',
      airports: [
        { icao: 'RJTT', shortKo: '도쿄 하네다' },
        { icao: 'RJOO', shortKo: '오사카 이타미' },
        { icao: 'KJFK', shortKo: '뉴욕 JFK' },
        { icao: 'KLGA', shortKo: '뉴욕 라과디아' },
        { icao: 'KSAN', shortKo: '샌디에이고' },
        { icao: 'KLAS', shortKo: '라스베이거스' },
        { icao: 'EGLC', shortKo: '런던 시티' },
        { icao: 'EGLL', shortKo: '런던 히드로' },
        { icao: 'LFPG', shortKo: '파리 샤를드골' },
        { icao: 'CYTZ', shortKo: '토론토 빌리비숍' },
        { icao: 'KDCA', shortKo: '워싱턴 DC 내셔널' }
      ]
    },
    {
      id: 'coastal',
      icon: '🌊',
      label: '해안 · 섬 · 항구 절경',
      shortLabel: '🌊 3D 해안 · 섬 절경',
      airports: [
        { icao: 'KSFO', shortKo: '샌프란시스코' },
        { icao: 'KLAX', shortKo: '로스앤젤레스' },
        { icao: 'PHNL', shortKo: '호놀룰루 (와이키키)' },
        { icao: 'SBRJ', shortKo: '리우 산투스 두몽' },
        { icao: 'YSSY', shortKo: '시드니' },
        { icao: 'LFMN', shortKo: '니스 코트다쥐르' },
        { icao: 'LIPZ', shortKo: '베니스 마르코폴로' },
        { icao: 'KMIA', shortKo: '마이애미' },
        { icao: 'LPPT', shortKo: '리스본' },
        { icao: 'LEBL', shortKo: '바르셀로나' },
        { icao: 'RJBB', shortKo: '오사카 간사이' },
        { icao: 'LIRF', shortKo: '로마 피우미치노' }
      ]
    },
    {
      id: 'mountain',
      icon: '🏔️',
      label: '산악 · 알프스 · 피요르드',
      shortLabel: '🏔️ 3D 산악 · 알프스',
      airports: [
        { icao: 'LOWI', shortKo: '인스브루크 (알프스)' },
        { icao: 'NZQN', shortKo: '퀸스타운 (뉴질랜드)' },
        { icao: 'CYVR', shortKo: '밴쿠버' },
        { icao: 'KSEA', shortKo: '시애틀' },
        { icao: 'FACT', shortKo: '케이프타운 (테이블마운틴)' },
        { icao: 'LSGG', shortKo: '제네바 (알프스)' }
      ]
    }
  ];

  const SCENIC_3D_IDS = new Set([
    'SCENIC-MANHATTAN',
    'SCENIC-GG',
    'SCENIC-EIFFEL',
    'SCENIC-SYDNEY'
  ]);

  function isKoreaRegionCoord(lat, lon) {
    return Number.isFinite(lat) && Number.isFinite(lon)
      && lat >= 32 && lat <= 39 && lon >= 124 && lon <= 132;
  }

  for (let i = 0; i < SCENIC_PRESETS.length; i++) {
    const s = SCENIC_PRESETS[i];
    if (SCENIC_3D_IDS.has(s.id) && s.region !== 'KR' && !isKoreaRegionCoord(s.lat, s.lon)) {
      s.tiles3d = true;
      s.tiles3dDepth = 19;
      s.categoryId = 'scenic3d';
      s.categoryLabel = '실사 3D 명소';
    }
  }

  const airports = AIRPORT_ROWS.map((r) => ({
    id: r[0],
    icao: r[0],
    iata: r[1],
    name: r[2],
    city: r[3],
    country: r[4],
    lat: r[5],
    lon: r[6],
    elevationM: r[7],
    headingDeg: r[8],
    runwayLengthM: r[9],
    modeled: Boolean(r[10]),
    tier: r[11] || 2,
    type: 'airport',
    icon: r[10] ? '🛫' : '✈️'
  }));

  const airportsByIcao = new Map();
  for (let i = 0; i < airports.length; i++) {
    airportsByIcao.set(airports[i].icao, airports[i]);
  }

  const featured3d = [];
  const featured3dFolders = [];
  const featured3dSeen = new Set();
  for (let f = 0; f < FEATURED_3D_FOLDER_DEFS.length; f++) {
    const folderDef = FEATURED_3D_FOLDER_DEFS[f];
    const items = [];
    for (let i = 0; i < folderDef.airports.length; i++) {
      const def = folderDef.airports[i];
      const airport = airportsByIcao.get(def.icao);
      if (!airport || featured3dSeen.has(airport.icao) || airport.country === 'KR' || isKoreaRegionCoord(airport.lat, airport.lon)) {
        continue;
      }
      featured3dSeen.add(airport.icao);
      airport.tiles3d = true;
      airport.tiles3dDepth = 19;
      airport.featured3d = true;
      airport.shortKo = def.shortKo;
      airport.categoryId = folderDef.id;
      airport.categoryLabel = folderDef.label;
      airport.categoryShortLabel = folderDef.shortLabel;
      featured3d.push(airport);
      items.push(airport);
    }
    if (items.length > 0) {
      featured3dFolders.push({
        id: folderDef.id,
        icon: folderDef.icon,
        label: folderDef.label,
        shortLabel: folderDef.shortLabel,
        items
      });
    }
  }

  const scenic3dItems = SCENIC_PRESETS.filter((s) => Boolean(s.tiles3d));
  if (scenic3dItems.length > 0) {
    featured3dFolders.push({
      id: 'scenic3d',
      icon: '✨',
      label: '실사 3D 명소',
      shortLabel: '✨ 3D 명소',
      items: scenic3dItems
    });
  }

  function prioritizedAirports() {
    const seen = new Set();
    const out = [];
    for (let i = 0; i < airports.length; i++) {
      if (airports[i].modeled && !seen.has(airports[i].id)) {
        seen.add(airports[i].id);
        out.push(airports[i]);
      }
    }
    for (let i = 0; i < featured3d.length; i++) {
      if (!seen.has(featured3d[i].id)) {
        seen.add(featured3d[i].id);
        out.push(featured3d[i]);
      }
    }
    for (let i = 0; i < airports.length; i++) {
      if (!seen.has(airports[i].id)) {
        seen.add(airports[i].id);
        out.push(airports[i]);
      }
    }
    return out;
  }

  function distanceKm(from, to) {
    const lat1 = from.lat * DEG;
    const lat2 = to.lat * DEG;
    const dLat = lat2 - lat1;
    const dLon = (to.lon - from.lon) * DEG;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function bearingDeg(from, to) {
    const lat1 = from.lat * DEG;
    const lat2 = to.lat * DEG;
    const dLon = (to.lon - from.lon) * DEG;
    const y = Math.sin(dLon) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
    return (Math.atan2(y, x) / DEG + 360) % 360;
  }

  function getAll() {
    return airports.concat(SCENIC_PRESETS);
  }

  function nearestAirport(lat, lon) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const origin = { lat, lon };
    let best = null;
    let bestDist = Infinity;
    for (let i = 0; i < airports.length; i++) {
      const a = airports[i];
      const d = distanceKm(origin, a);
      if (d < bestDist) {
        bestDist = d;
        best = a;
      }
    }
    return best ? { airport: best, distanceKm: bestDist, bearingDeg: bearingDeg(origin, best) } : null;
  }

  function parseCoords(query) {
    const m = String(query || '').trim().match(/^(-?\\d+(?:\\.\\d+)?)\\s*[,\\s]\\s*(-?\\d+(?:\\.\\d+)?)$/);
    if (!m) return null;
    const lat = Number(m[1]);
    const lon = Number(m[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { lat, lon };
  }

  function search(query, filter = 'all', limit = 25) {
    const q = String(query || '').trim().toLowerCase();
    let pool;
    if (filter === '3d' || filter === 'featured3d') {
      pool = featured3d.concat(SCENIC_PRESETS.filter((s) => Boolean(s.tiles3d)));
    } else if (filter === 'airports') {
      pool = q ? airports : prioritizedAirports();
    } else if (filter === 'scenic') {
      pool = SCENIC_PRESETS;
    } else {
      pool = q ? getAll() : prioritizedAirports().concat(SCENIC_PRESETS);
    }

    if (!q) return pool.slice(0, limit);
    const scored = [];
    for (let i = 0; i < pool.length; i++) {
      const item = pool[i];
      const icao = (item.icao || '').toLowerCase();
      const iata = (item.iata || '').toLowerCase();
      const name = (item.name || '').toLowerCase();
      const shortKo = (item.shortKo || '').toLowerCase();
      const city = (item.city || '').toLowerCase();
      const country = (item.country || item.region || '').toLowerCase();
      let score = 0;
      if (icao === q || iata === q) score = 100;
      else if (icao.startsWith(q) || iata.startsWith(q)) score = 80;
      else if (name.includes(q) || (shortKo && shortKo.includes(q))) score = 50;
      else if (city.includes(q)) score = 40;
      else if (country === q) score = 30;
      else if ((q === '3d' || q === 'depth 19' || q === 'depth19') && item.tiles3d) score = 45;
      if (score > 0) {
        if (item.modeled) score += 10;
        else if (item.featured3d) score += 8;
        else if (item.tier === 1) score += 5;
        scored.push({ item, score });
      }
    }
    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((entry) => entry.item);
  }

  function randomPreset(pool = 'all') {
    const list = (pool === '3d' || pool === 'featured3d')
      ? featured3d
      : (pool === 'scenic' ? SCENIC_PRESETS : (pool === 'airports' ? airports : getAll()));
    return list[Math.floor(Math.random() * list.length)];
  }

  const api = {
    airports,
    featured3d,
    featured3dFolders,
    scenic: SCENIC_PRESETS,
    getAll,
    nearestAirport,
    parseCoords,
    search,
    randomPreset,
    distanceKm,
    bearingDeg
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.GlobalAirports = api;
})(typeof window !== 'undefined' ? window : globalThis);
`;

  const outPath = join(process.cwd(), 'web/js/airports_global.js');
  writeFileSync(outPath, output, 'utf8');
  console.log(`Wrote ${entries.length} airports (${largeCount} tier-1) to ${outPath} (${(output.length / 1024).toFixed(1)} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
