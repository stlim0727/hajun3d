/**
 * airports_global.js — compact global airport & scenic preset directory.
 *
 * Works completely offline and on file:// WebView (no CORS fetch required).
 * Entries carry real WGS84 coordinates, elevation (m MSL), runway heading and
 * length so the Location Picker and procedural runway flattener can use them
 * directly.
 */
(function (root) {
  'use strict';

  const EARTH_RADIUS_KM = 6371.0088;
  const DEG = Math.PI / 180;

  // Compact tuple: [icao, iata, name, city, country, lat, lon, elevM, headingDeg, runwayLengthM, modeled]
  const AIRPORT_ROWS = [
    // East Asia (Korea modeled hubs first)
    ['RKPK', 'PUS', '김해국제공항 (Gimhae)', 'Busan', 'KR', 35.1652, 128.9390, 4, 353.9, 3200, true],
    ['RKSI', 'ICN', '인천국제공항 (Incheon)', 'Incheon', 'KR', 37.4690, 126.4510, 7, 333.0, 4000, true],
    ['RKSS', 'GMP', '김포국제공항 (Gimpo)', 'Seoul', 'KR', 37.5583, 126.7910, 18, 322.0, 3600, true],
    ['RKPC', 'CJU', '제주국제공항 (Jeju)', 'Jeju', 'KR', 33.5121, 126.4925, 36, 70.0, 3180, true],
    ['RKTN', 'TAE', '대구국제공항 (Daegu)', 'Daegu', 'KR', 35.8944, 128.6570, 35, 310.0, 2755, false],
    ['RKJK', 'KUV', '군산공항 (Gunsan)', 'Gunsan', 'KR', 35.9038, 126.6160, 9, 357.0, 2743, false],
    ['RKJJ', 'KWJ', '광주공항 (Gwangju)', 'Gwangju', 'KR', 35.1264, 126.8090, 12, 42.0, 2835, false],
    ['RKTU', 'CJJ', '청주국제공항 (Cheongju)', 'Cheongju', 'KR', 36.7166, 127.4991, 58, 240.0, 2744, false],
    ['RKNY', 'YNY', '양양국제공항 (Yangyang)', 'Yangyang', 'KR', 38.0613, 128.6692, 73, 330.0, 2500, false],
    ['RJTT', 'HND', 'Tokyo Haneda', 'Tokyo', 'JP', 35.5494, 139.7798, 6, 337.0, 3360, false],
    ['RJAA', 'NRT', 'Tokyo Narita', 'Tokyo', 'JP', 35.7720, 140.3929, 43, 340.0, 4000, false],
    ['RJBB', 'KIX', 'Kansai International', 'Osaka', 'JP', 34.4347, 135.2440, 8, 240.0, 4000, false],
    ['RJFF', 'FUK', '후쿠오카공항 (Fukuoka)', 'Fukuoka', 'JP', 33.5859, 130.4510, 10, 340.0, 2800, false],
    ['RJCC', 'CTS', 'New Chitose', 'Sapporo', 'JP', 42.7752, 141.6923, 25, 185.0, 3000, false],
    ['ROAH', 'OKA', 'Naha Airport', 'Okinawa', 'JP', 26.1958, 127.6459, 4, 360.0, 3000, false],
    ['VHHH', 'HKG', 'Hong Kong International', 'Hong Kong', 'HK', 22.3080, 113.9185, 9, 73.0, 3800, false],
    ['RCTP', 'TPE', 'Taiwan Taoyuan', 'Taipei', 'TW', 25.0777, 121.2328, 32, 52.0, 3800, false],
    ['ZBAA', 'PEK', 'Beijing Capital', 'Beijing', 'CN', 40.0799, 116.6031, 35, 360.0, 3800, false],
    ['ZSPD', 'PVG', 'Shanghai Pudong', 'Shanghai', 'CN', 31.1443, 121.8083, 4, 345.0, 4000, false],
    ['ZGGG', 'CAN', 'Guangzhou Baiyun', 'Guangzhou', 'CN', 23.3924, 113.2988, 15, 200.0, 3800, false],

    // Southeast & South Asia
    ['WSSS', 'SIN', 'Singapore Changi', 'Singapore', 'SG', 1.3644, 103.9915, 7, 23.0, 4000, false],
    ['VTBS', 'BKK', 'Suvarnabhumi', 'Bangkok', 'TH', 13.6900, 100.7501, 2, 195.0, 4000, false],
    ['WMKK', 'KUL', 'Kuala Lumpur Intl', 'Kuala Lumpur', 'MY', 2.7456, 101.7099, 21, 325.0, 4124, false],
    ['VVNB', 'HAN', 'Noi Bai Intl', 'Hanoi', 'VN', 21.2212, 105.8072, 12, 290.0, 3800, false],
    ['VVTS', 'SGN', 'Tan Son Nhat', 'Ho Chi Minh City', 'VN', 10.8188, 106.6520, 10, 250.0, 3800, false],
    ['RPLL', 'MNL', 'Ninoy Aquino Intl', 'Manila', 'PH', 14.5086, 121.0198, 23, 240.0, 3737, false],
    ['WADD', 'DPS', 'Ngurah Rai Intl', 'Bali', 'ID', -8.7482, 115.1672, 4, 90.0, 3000, false],
    ['WIII', 'CGK', 'Soekarno-Hatta Intl', 'Jakarta', 'ID', -6.1256, 106.6559, 10, 250.0, 3660, false],
    ['VIDP', 'DEL', 'Indira Gandhi Intl', 'New Delhi', 'IN', 28.5562, 77.1000, 237, 280.0, 4430, false],
    ['VABB', 'BOM', 'Chhatrapati Shivaji', 'Mumbai', 'IN', 19.0896, 72.8656, 11, 270.0, 3660, false],
    ['VNKT', 'KTM', 'Tribhuvan Intl', 'Kathmandu', 'NP', 27.6966, 85.3591, 1338, 20.0, 3050, false],

    // Middle East & Africa
    ['OMDB', 'DXB', 'Dubai International', 'Dubai', 'AE', 25.2532, 55.3657, 19, 300.0, 4000, false],
    ['OTHH', 'DOH', 'Hamad International', 'Doha', 'QA', 25.2731, 51.6081, 4, 340.0, 4850, false],
    ['LTFM', 'IST', 'Istanbul Airport', 'Istanbul', 'TR', 41.2753, 28.7519, 99, 340.0, 4100, false],
    ['HECA', 'CAI', 'Cairo International', 'Cairo', 'EG', 30.1219, 31.4056, 116, 230.0, 4000, false],
    ['FACT', 'CPT', 'Cape Town Intl', 'Cape Town', 'ZA', -33.9648, 18.6017, 46, 190.0, 3201, false],
    ['FAOR', 'JNB', 'O.R. Tambo Intl', 'Johannesburg', 'ZA', -26.1392, 28.2460, 1694, 30.0, 4418, false],

    // Europe
    ['EGLL', 'LHR', 'London Heathrow', 'London', 'GB', 51.4700, -0.4543, 25, 270.0, 3902, false],
    ['EGKK', 'LGW', 'London Gatwick', 'London', 'GB', 51.1481, -0.1903, 62, 260.0, 3316, false],
    ['LFPG', 'CDG', 'Paris Charles de Gaulle', 'Paris', 'FR', 49.0097, 2.5479, 119, 265.0, 4200, false],
    ['EHAM', 'AMS', 'Amsterdam Schiphol', 'Amsterdam', 'NL', 52.3105, 4.7683, -3, 180.0, 3800, false],
    ['EDDF', 'FRA', 'Frankfurt Airport', 'Frankfurt', 'DE', 50.0379, 8.5622, 111, 250.0, 4000, false],
    ['EDDM', 'MUC', 'Munich Airport', 'Munich', 'DE', 48.3537, 11.7750, 453, 260.0, 4000, false],
    ['LSZH', 'ZRH', 'Zurich Airport', 'Zurich', 'CH', 47.4582, 8.5555, 432, 340.0, 3700, false],
    ['LOWI', 'INN', 'Innsbruck Airport', 'Innsbruck', 'AT', 47.2602, 11.3440, 581, 260.0, 2000, false],
    ['LIRF', 'FCO', 'Rome Fiumicino', 'Rome', 'IT', 41.8003, 12.2389, 5, 340.0, 3900, false],
    ['LEMD', 'MAD', 'Madrid Barajas', 'Madrid', 'ES', 40.4983, -3.5676, 610, 320.0, 4179, false],
    ['LEBL', 'BCN', 'Barcelona El Prat', 'Barcelona', 'ES', 41.2974, 2.0833, 4, 250.0, 3352, false],
    ['LPPT', 'LIS', 'Lisbon Humberto Delgado', 'Lisbon', 'PT', 38.7756, -9.1354, 114, 210.0, 3705, false],
    ['LGAV', 'ATH', 'Athens International', 'Athens', 'GR', 37.9364, 23.9445, 94, 30.0, 4000, false],
    ['ESSA', 'ARN', 'Stockholm Arlanda', 'Stockholm', 'SE', 59.6498, 17.9238, 42, 190.0, 3301, false],
    ['EKCH', 'CPH', 'Copenhagen Kastrup', 'Copenhagen', 'DK', 55.6180, 12.6560, 5, 220.0, 3600, false],
    ['ENGM', 'OSL', 'Oslo Gardermoen', 'Oslo', 'NO', 60.1976, 11.1004, 208, 190.0, 3600, false],
    ['BIKF', 'KEF', 'Keflavik Intl', 'Reykjavik', 'IS', 63.9850, -22.6056, 52, 20.0, 3065, false],

    // North America
    ['KJFK', 'JFK', 'John F. Kennedy Intl', 'New York', 'US', 40.6413, -73.7781, 4, 310.0, 4423, false],
    ['KLGA', 'LGA', 'LaGuardia Airport', 'New York', 'US', 40.7769, -73.8740, 7, 220.0, 2134, false],
    ['KLAX', 'LAX', 'Los Angeles Intl', 'Los Angeles', 'US', 33.9416, -118.4085, 38, 250.0, 3685, false],
    ['KSFO', 'SFO', 'San Francisco Intl', 'San Francisco', 'US', 37.6213, -122.3790, 4, 280.0, 3618, false],
    ['KSEA', 'SEA', 'Seattle-Tacoma Intl', 'Seattle', 'US', 47.4502, -122.3088, 132, 340.0, 3627, false],
    ['KORD', 'ORD', 'Chicago O\'Hare Intl', 'Chicago', 'US', 41.9742, -87.9073, 205, 280.0, 3962, false],
    ['KATL', 'ATL', 'Hartsfield-Jackson', 'Atlanta', 'US', 33.6407, -84.4277, 313, 270.0, 3776, false],
    ['KDEN', 'DEN', 'Denver International', 'Denver', 'US', 39.8561, -104.6737, 1656, 340.0, 4877, false],
    ['KLAS', 'LAS', 'Harry Reid Intl', 'Las Vegas', 'US', 36.0840, -115.1537, 665, 260.0, 4424, false],
    ['KMIA', 'MIA', 'Miami International', 'Miami', 'US', 25.7959, -80.2870, 3, 270.0, 3962, false],
    ['KBOS', 'BOS', 'Boston Logan Intl', 'Boston', 'US', 42.3656, -71.0096, 6, 330.0, 3073, false],
    ['PHNL', 'HNL', 'Daniel K. Inouye Intl', 'Honolulu', 'US', 21.3187, -157.9225, 4, 80.0, 3767, false],
    ['PANC', 'ANC', 'Anchorage Intl', 'Anchorage', 'US', 61.1743, -149.9962, 46, 330.0, 3531, false],
    ['CYYZ', 'YYZ', 'Toronto Pearson Intl', 'Toronto', 'CA', 43.6777, -79.6248, 173, 230.0, 3389, false],
    ['CYVR', 'YVR', 'Vancouver Intl', 'Vancouver', 'CA', 49.1967, -123.1815, 4, 260.0, 3505, false],
    ['MMMX', 'MEX', 'Mexico City Intl', 'Mexico City', 'MX', 19.4361, -99.0719, 2230, 50.0, 3985, false],
    ['TNCM', 'SXM', 'Princess Juliana (Maho Beach)', 'St. Maarten', 'SX', 18.0410, -63.1089, 4, 100.0, 2300, false],

    // South America & Oceania
    ['SBGR', 'GRU', 'São Paulo Guarulhos', 'São Paulo', 'BR', -23.4356, -46.4731, 750, 90.0, 3700, false],
    ['SBRJ', 'SDU', 'Santos Dumont', 'Rio de Janeiro', 'BR', -22.9105, -43.1631, 3, 20.0, 1323, false],
    ['SCEL', 'SCL', 'Santiago Intl', 'Santiago', 'CL', -33.3930, -70.7858, 474, 170.0, 3800, false],
    ['SAEZ', 'EZE', 'Buenos Aires Ezeiza', 'Buenos Aires', 'AR', -34.8222, -58.5358, 20, 110.0, 3300, false],
    ['SPJC', 'LIM', 'Lima Jorge Chávez', 'Lima', 'PE', -12.0219, -77.1143, 34, 150.0, 3507, false],
    ['YSSY', 'SYD', 'Sydney Kingsford Smith', 'Sydney', 'AU', -33.9461, 151.1772, 6, 340.0, 3962, false],
    ['YMML', 'MEL', 'Melbourne Tullamarine', 'Melbourne', 'AU', -37.6690, 144.8410, 132, 340.0, 3657, false],
    ['NZAA', 'AKL', 'Auckland Airport', 'Auckland', 'NZ', -37.0082, 174.7850, 7, 230.0, 3635, false],
    ['NZQN', 'ZQN', 'Queenstown Airport', 'Queenstown', 'NZ', -45.0211, 168.7392, 357, 230.0, 1891, false]
  ];

  // Curated scenic spots for instant wow-factor exploration.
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
    { id: 'SCENIC-RIO', name: 'Rio Christ & Sugarloaf', region: 'BR', lat: -22.9519, lon: -43.2105, elevationM: 700, headingDeg: 100, type: 'scenic', icon: '🌴' }
  ];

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
    type: 'airport',
    icon: r[10] ? '🛫' : '✈️'
  }));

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
    const m = String(query || '').trim().match(/^(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)$/);
    if (!m) return null;
    const lat = Number(m[1]);
    const lon = Number(m[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { lat, lon };
  }

  function search(query, filter = 'all', limit = 20) {
    const q = String(query || '').trim().toLowerCase();
    let pool;
    if (filter === 'airports') pool = airports;
    else if (filter === 'scenic') pool = SCENIC_PRESETS;
    else pool = getAll();

    if (!q) return pool.slice(0, limit);
    const scored = [];
    for (let i = 0; i < pool.length; i++) {
      const item = pool[i];
      const icao = (item.icao || '').toLowerCase();
      const iata = (item.iata || '').toLowerCase();
      const name = (item.name || '').toLowerCase();
      const city = (item.city || '').toLowerCase();
      const country = (item.country || item.region || '').toLowerCase();
      let score = 0;
      if (icao === q || iata === q) score = 100;
      else if (icao.startsWith(q) || iata.startsWith(q)) score = 80;
      else if (name.includes(q)) score = 50;
      else if (city.includes(q)) score = 40;
      else if (country === q) score = 30;
      if (score > 0) scored.push({ item, score });
    }
    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((entry) => entry.item);
  }

  function randomPreset(pool = 'all') {
    const list = pool === 'scenic' ? SCENIC_PRESETS : (pool === 'airports' ? airports : getAll());
    return list[Math.floor(Math.random() * list.length)];
  }

  const api = {
    airports,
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
