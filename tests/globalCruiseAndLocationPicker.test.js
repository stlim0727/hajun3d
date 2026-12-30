import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loadModules(files) {
  const sandbox = {
    window: {},
    THREE,
    document: { getElementById: () => null },
    location: { protocol: 'http:', hostname: 'localhost', href: 'http://localhost/' },
    history: { replaceState() {} },
    URL,
    URLSearchParams,
    console,
    Math,
    Date,
    setTimeout,
    clearTimeout,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const file of files) {
    vm.runInContext(readFileSync(file, 'utf8'), sandbox);
  }
  return sandbox;
}

test('GlobalAirports supports ICAO/IATA search, coord parsing, and nearest lookup', () => {
  const sandbox = loadModules(['web/js/airports_global.js']);
  const GA = sandbox.window.GlobalAirports;
  assert.ok(GA.airports.length >= 60);
  assert.ok(GA.scenic.length >= 10);

  const jfk = GA.search('KJFK', 'airports', 5);
  assert.equal(jfk[0].iata, 'JFK');

  const nrt = GA.search('nrt', 'airports', 5);
  assert.equal(nrt[0].icao, 'RJAA');

  const parsed = GA.parseCoords('45.9766, 7.6586');
  assert.deepEqual({ ...parsed }, { lat: 45.9766, lon: 7.6586 });
  assert.equal(GA.parseCoords('999, 0'), null);

  const near = GA.nearestAirport(45.9766, 7.6586);
  assert.ok(near.airport && near.distanceKm > 0 && near.distanceKm < 300);

  assert.ok(GA.randomPreset('scenic').type === 'scenic');
});

test('retargetGeo relaxes maxDepth outside Korea, skips jejuFocus, and builds runway flatZone', () => {
  const sandbox = loadModules([
    'web/js/flightsim_core_bundle.js',
    'web/js/geodesy.js',
    'web/js/core.js',
  ]);
  const AirplaneGame = vm.runInContext('AirplaneGame', sandbox);
  const { window } = sandbox;
  window.GEO_ANCHOR = { lat: 35.165199, lon: 128.938995, headingDeg: 353.9, height: 33.25 };

  let createdOptions = null;
  let providerConfig = null;
  window.HajunGeoTiles = {
    create(options) {
      createdOptions = options;
      return { update() {}, dispose() {} };
    },
  };
  window.TerrainProvider = {
    createTerrariumProvider(config) {
      providerConfig = config;
      return { dispose() {} };
    },
    assertTerrainProviderContract() { return true; },
    createBrowserTileLoader() { return async () => new Uint8Array(0); },
  };

  const game = Object.create(AirplaneGame.prototype);
  game.scene = {};
  game.camera = {};
  game.renderer = {};
  game.container = null;
  game.planeGroup = { position: { x: 0, z: 0 } };
  game.geoAnchor = { ...window.GEO_ANCHOR };
  game.defaultGeoAnchor = { ...window.GEO_ANCHOR };
  game.geoIonToken = 'tok';
  game.getJejuLocalPosition = () => ({ x: -241000, z: 157000 });

  const ok = game.retargetGeo(
    { lat: 47.4582, lon: 8.5555, height: 432, headingDeg: 340 },
    {
      ionToken: 'tok',
      simAnchor: { x: 0, y: 0, z: 0 },
      runwayZone: { cx: 0, cz: 0, halfW: 250, halfL: 2400, targetY: -1.2 },
    }
  );
  assert.equal(ok, true);
  assert.equal(game.isDefaultGeoAnchor(), false);
  assert.equal(createdOptions.nearAnchorMaxDepth, 0);
  assert.equal(createdOptions.focusAnchors.length, 0);
  assert.equal(providerConfig.flatZones.length, 1);
  assert.equal(providerConfig.flatZones[0].minZ, -2400);
});

test('isOverAirport gates Korea boxes outside default anchor and honors activeRunwayZone', () => {
  const sandbox = loadModules([
    'web/js/flightsim_core_bundle.js',
    'web/js/geodesy.js',
    'web/js/core.js',
    'web/js/effects.js',
  ]);
  const AirplaneGame = vm.runInContext('AirplaneGame', sandbox);
  const game = Object.create(AirplaneGame.prototype);
  game.defaultGeoAnchor = { lat: 35.165199, lon: 128.938995 };
  game.geoAnchor = { lat: 40.6413, lon: -73.7781 }; // JFK (outside Korea)
  game.activeRunwayZone = null;

  assert.equal(game.isOverAirport(0, -35000), false);
  assert.equal(game.isOverAirport(0, 0), false);

  game.activeRunwayZone = { cx: 0, cz: 0, halfW: 250, halfL: 2000 };
  assert.equal(game.isOverAirport(0, 0), true);
  assert.equal(game.isOverAirport(500, 0), false);

  game.geoAnchor = { ...game.defaultGeoAnchor };
  assert.equal(game.isOverAirport(0, -35000), true);
});

test('startAtPlace spawns global places at local origin with safe altitude buffer', () => {
  const sandbox = loadModules([
    'web/js/flightsim_core_bundle.js',
    'web/js/aircraft_registry.js',
    'web/js/spawn_resolver.js',
    'web/js/geodesy.js',
    'web/js/core.js',
    'web/js/ui.js',
  ]);
  const AirplaneGame = vm.runInContext('AirplaneGame', sandbox);
  const { window } = sandbox;
  window.GEO_ANCHOR = { lat: 35.165199, lon: 128.938995, headingDeg: 353.9, height: 33.25 };
  window.DEFAULT_GEO_ANCHOR = { ...window.GEO_ANCHOR };
  window.GEO_ION_TOKEN = 'test-tok';

  const calls = {};
  const game = Object.create(AirplaneGame.prototype);
  game.defaultGeoAnchor = { ...window.GEO_ANCHOR };
  game.geoAnchor = { ...window.GEO_ANCHOR };
  game.phaseDisplay = { textContent: '' };
  game.showGateActionPrompt = () => {};
  game.buildAircraft = () => {};
  game.setupAirborneCruiseState = (x, y, z) => { calls.spawn = { x, y, z }; };
  game.clearGPWS = () => {};
  game.updateFlapsUI = () => {};
  game.updateSpoilerUI = () => {};
  game.updateReverserUI = () => {};
  game.showPopup = () => {};
  game.startJetSound = () => {};
  game.retargetGeo = (anchor, opts) => { calls.anchor = anchor; calls.opts = opts; return true; };

  game.startAtPlace({
    id: 'PIN-ALPS',
    name: 'Alps Pin',
    lat: 45.9766,
    lon: 7.6586,
    elevationM: 0,
    elevationUnknown: true,
    headingDeg: 180,
    spawnMode: 'cruise',
  });

  assert.equal(calls.spawn.x, 0);
  assert.equal(calls.spawn.z, 0);
  assert.ok(calls.spawn.y >= 2500);
  assert.equal(calls.anchor.headingDeg, 180);
  assert.deepEqual({ ...calls.opts.simAnchor }, { x: 0, y: 0, z: 0 });
});

test('GlobalAirports exposes categorized depth-19 3D Tiles folders while excluding Korea from 3D badges', () => {
  const sandbox = loadModules(['web/js/airports_global.js']);
  const GA = sandbox.window.GlobalAirports;

  assert.ok(Array.isArray(GA.featured3d) && GA.featured3d.length >= 25);
  assert.ok(Array.isArray(GA.featured3dFolders) && GA.featured3dFolders.length === 4);
  assert.deepEqual(
    Array.from(GA.featured3dFolders, (f) => f.id),
    ['skyline', 'coastal', 'mountain', 'scenic3d']
  );

  const icaos = GA.featured3d.map((a) => a.icao);
  assert.equal(new Set(icaos).size, icaos.length, 'featured3d must not have duplicate ICAOs');
  for (const expected of ['RJTT', 'RJOO', 'KJFK', 'KLGA', 'KSAN', 'KLAS', 'KSFO', 'KLAX', 'PHNL', 'SBRJ', 'LFMN', 'LIPZ', 'LFPG', 'EGLL', 'EGLC', 'YSSY', 'LOWI', 'NZQN', 'CYVR', 'FACT']) {
    assert.ok(icaos.includes(expected), `Expected ${expected} in featured3d`);
  }

  for (const airport of GA.featured3d) {
    assert.equal(airport.tiles3d, true);
    assert.equal(airport.tiles3dDepth, 19);
    assert.ok(airport.categoryId && airport.categoryLabel && airport.categoryShortLabel);
    assert.notEqual(airport.country, 'KR');
    // Reuses canonical airport object from GA.airports
    const canonical = GA.airports.find((a) => a.icao === airport.icao);
    assert.equal(canonical, airport);
  }

  // Korean airports and Korean scenic presets must NOT carry depth 19 / 3D badge
  for (const krCode of ['RKPK', 'RKSI', 'RKSS', 'RKPC']) {
    const kr = GA.airports.find((a) => a.icao === krCode);
    assert.ok(kr);
    assert.ok(!kr.tiles3d, `${krCode} must not be marked tiles3d`);
  }
  for (const krScenic of GA.scenic.filter((s) => s.region === 'KR')) {
    assert.ok(!krScenic.tiles3d, `${krScenic.id} must not be marked tiles3d`);
  }

  // Filter '3d' returns curated 3D airports + scenic spots and Korean search finds scenic airports
  const list3d = GA.search('', '3d', 50);
  assert.ok(list3d.length >= GA.featured3d.length);
  assert.ok(list3d.every((item) => item.tiles3d === true));
  assert.equal(GA.search('도쿄', 'all', 10)[0].icao, 'RJTT');
  assert.equal(GA.search('퀸스타운', 'all', 10)[0].icao, 'NZQN');
  assert.equal(GA.search('인스브루크', 'all', 10)[0].icao, 'LOWI');

  // Empty 'all' search prioritizes modeled hubs + curated 3D airports near the top
  const defaultTop = GA.search('', 'all', 25).map((item) => item.icao);
  assert.ok(defaultTop.includes('RKPK'));
  assert.ok(defaultTop.includes('RJTT'));
  assert.ok(defaultTop.includes('KJFK'));
});

test('enableGeoTiles uses unlimited nearAnchorMaxDepth (0) globally for both overseas and Korea airports', () => {
  const sandbox = loadModules([
    'web/js/flightsim_core_bundle.js',
    'web/js/geodesy.js',
    'web/js/core.js',
  ]);
  const AirplaneGame = vm.runInContext('AirplaneGame', sandbox);
  const { window } = sandbox;

  const calls = [];
  window.HajunGeoTiles = {
    create(options) {
      calls.push(options);
      return { update() {}, dispose() {} };
    },
  };
  window.TerrainProvider = {
    createTerrariumProvider() { return { dispose() {} }; },
    assertTerrainProviderContract() { return true; },
    createBrowserTileLoader() { return async () => new Uint8Array(0); },
  };

  // Direct URL launch to Tokyo Haneda (RJTT) -> unlimited depth (0)
  const tokyoGame = Object.create(AirplaneGame.prototype);
  tokyoGame.scene = { children: [] };
  tokyoGame.camera = {};
  tokyoGame.renderer = {};
  tokyoGame.container = null;
  tokyoGame.geoAnchor = { lat: 35.5497, lon: 139.787, headingDeg: 150, height: 47 };
  tokyoGame.geoAzimuth = 330;
  tokyoGame.enableGeoTiles('test-token');
  assert.equal(calls[0].nearAnchorMaxDepth, 0);
  assert.equal(calls[0].focusAnchors.length, 0);

  // Direct launch to Gimhae (RKPK) -> also unlimited depth (0), no Korea/airport-specific clamp
  const krGame = Object.create(AirplaneGame.prototype);
  krGame.scene = { children: [] };
  krGame.camera = {};
  krGame.renderer = {};
  krGame.container = null;
  krGame.geoAnchor = { lat: 35.165199, lon: 128.938995, headingDeg: 353.9, height: 33.25 };
  krGame.geoAzimuth = 173.9;
  krGame.enableGeoTiles('test-token');
  assert.equal(calls[1].nearAnchorMaxDepth, 0);
  assert.equal(calls[1].focusAnchors.length, 0);
});

test('lobby place-select includes curated [3D] airports while preserving last flown location at top', () => {
  const storage = new Map([
    ['hajun3d.recentPlaces', JSON.stringify([
      { id: 'RJTT', name: 'HND 도쿄 하네다 (RJTT) [3D]', lat: 35.5497, lon: 139.787, elevationM: 11, headingDeg: 150, runwayLengthM: 3360, tiles3d: true }
    ])]
  ]);
  const makeOption = () => ({ value: '', textContent: '', dataset: {}, selected: false });
  const placeSelect = {
    options: [],
    value: '',
    innerHTML: '',
    appendChild(opt) {
      this.options.push(opt);
      if (this.options.length === 1) this.value = opt.value;
    },
    addEventListener() {},
    get selectedOptions() {
      return this.options.filter((o) => o.value === this.value);
    }
  };
  const sandbox = {
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v))
    },
    document: {
      getElementById: (id) => (id === 'place-select' ? placeSelect : null),
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => makeOption()
    },
    console,
    Math
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.AirportIndicators = {
    airports: [
      { icao: 'RKPK', iata: 'PUS', short: '김해', lat: 35.1652, lon: 128.939, elevationM: 4 },
      { icao: 'RKSI', iata: 'ICN', short: '인천', lat: 37.469, lon: 126.451, elevationM: 7 }
    ]
  };
  vm.createContext(sandbox);
  vm.runInContext(readFileSync('web/js/airports_global.js', 'utf8'), sandbox);
  vm.runInContext(readFileSync('web/js/location_picker.js', 'utf8'), sandbox);
  vm.runInContext(readFileSync('web/js/core.js', 'utf8'), sandbox);
  vm.runInContext(readFileSync('web/js/ui.js', 'utf8'), sandbox);

  const AirplaneGame = vm.runInContext('AirplaneGame', sandbox);
  const game = Object.create(AirplaneGame.prototype);
  game.currentPlaneType = 'a320';
  game.speedEffectIntensity = 0.35;
  game.updateSpeedEffectUI = () => {};
  game.initUI();

  // Last flown location (RJTT) stays pinned at top with no duplicate in presets
  assert.equal(placeSelect.options[0].value, 'RJTT');
  assert.equal(placeSelect.options[0].textContent, '최근: HND 도쿄 하네다 (RJTT) [3D]');
  assert.equal(placeSelect.options.filter((o) => o.value === 'RJTT').length, 1);
  assert.equal(placeSelect.options[1].value, '');

  // Other curated 3D airports appear with [3D] badge, while Korea hubs do not
  const jfkOpt = placeSelect.options.find((o) => o.value === 'KJFK');
  assert.ok(jfkOpt && jfkOpt.textContent.includes('[3D]'));
  assert.equal(jfkOpt.dataset.tiles3d, '1');
  const rkpkOpt = placeSelect.options.find((o) => o.value === 'RKPK');
  assert.ok(rkpkOpt && !rkpkOpt.textContent.includes('[3D]'));
  assert.equal(rkpkOpt.dataset.tiles3d, undefined);

  const selected = game.getSelectedPlace();
  assert.equal(selected.id, 'RJTT');
  assert.equal(selected.tiles3d, true);
});

test('sampleSpawnElevationM uses (lat, lon, zoom) -> { fx, fy } and decodes RGBA Terrarium elevation', async () => {
  const sandbox = loadModules([
    'web/js/flightsim_core_bundle.js',
    'web/js/geodesy.js',
    'web/js/core.js',
  ]);
  const AirplaneGame = vm.runInContext('AirplaneGame', sandbox);
  const { window } = sandbox;
  const called = {};
  const encodeTerrarium = (elevM) => {
    const v = elevM + 32768;
    const r = Math.floor(v / 256);
    const g = Math.floor(v - r * 256);
    const b = Math.round((v - r * 256 - g) * 256);
    return [r, g, b, 255];
  };
  const lehRgba = new Uint8Array(256 * 256 * 4);
  const [r, g, b, a] = encodeTerrarium(3500);
  for (let i = 0; i < lehRgba.length; i += 4) {
    lehRgba[i] = r;
    lehRgba[i + 1] = g;
    lehRgba[i + 2] = b;
    lehRgba[i + 3] = a;
  }
  window.TerrainProvider = {
    lonLatToTilePixel: (lat, lon, zoom) => {
      called.args = { lat, lon, zoom };
      return window.FlightSimCore.lonLatToTilePixel(lat, lon, zoom);
    },
    createBrowserTileLoader: () => async (z, x, y) => {
      called.tile = { z, x, y };
      return lehRgba;
    },
  };

  const game = Object.create(AirplaneGame.prototype);
  const res = await game.sampleSpawnElevationM(34.1642, 77.58481, 0);
  assert.equal(res.sampled, true);
  assert.equal(res.elevationM, 3500);
  assert.equal(called.args.lat, 34.1642);
  assert.equal(called.args.lon, 77.58481);
  assert.equal(called.args.zoom, 11);
  assert.equal(called.tile.z, 11);
  assert.ok(Number.isInteger(called.tile.x) && called.tile.x >= 0);
  assert.ok(Number.isInteger(called.tile.y) && called.tile.y >= 0);
});

test('buildFlight3dEnvironment lowers seaSimY seabed floor for high-altitude anchors (no mid-air floor)', () => {
  const sandbox = loadModules([
    'web/js/flightsim_core_bundle.js',
    'web/js/geodesy.js',
    'web/js/core.js',
    'web/js/physics.js',
  ]);
  const AirplaneGame = vm.runInContext('AirplaneGame', sandbox);
  const { window } = sandbox;
  window.TerrainProvider = {
    createGroundSurfaceQueries: window.FlightSimCore.createGroundSurfaceQueries,
  };
  sandbox.TerrainProvider = window.TerrainProvider;
  const game = Object.create(AirplaneGame.prototype);
  game.groundY = 1.65;
  game.geoLayer = { stats: () => ({ tiles: 100 }) };
  game.geoAnchor = { lat: 34.1642, lon: 77.58481, headingDeg: 0, height: 3475.23 };
  game.isDefaultGeoAnchor = () => false;
  game.isOverAirport = () => false;
  game.terrainProvider = {
    kind: 'terrarium',
    getHeight: () => -156.6,
    isReady: () => true,
    isWater: () => false,
  };

  const env = game.buildFlight3dEnvironment();
  assert.ok(env.getGroundHeight(-2204, 1956) < -150, 'valley floor below -45m must not clamp to mid-air floor');
  assert.ok(env.getGroundHeight(-2204, 1956) > -160);
});
