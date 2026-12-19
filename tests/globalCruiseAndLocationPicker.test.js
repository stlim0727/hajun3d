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
  assert.equal(createdOptions.nearAnchorMaxDepth, 20);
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
