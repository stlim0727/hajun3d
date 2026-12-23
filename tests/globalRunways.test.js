import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loadEnv(files) {
  const sandbox = {
    window: {},
    THREE,
    AirplaneGame: class AirplaneGame {},
    document: { getElementById: () => null, querySelectorAll: () => [], createElement: () => ({ width: 512, height: 512, getContext: () => ({ fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '', fillRect() {}, strokeRect() {}, fillText() {}, createLinearGradient: () => ({ addColorStop() {} }) }) }) },
    localStorage: { getItem: () => '' },
    location: { protocol: 'http:', hostname: 'localhost', href: 'http://localhost/' },
    history: { replaceState() {} },
    URL,
    URLSearchParams,
    console,
    Math,
    Number,
    String,
    Boolean,
    Object,
    Array,
    Date,
    setTimeout: () => 0,
    clearTimeout: () => {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const file of files) {
    vm.runInContext(readFileSync(file, 'utf8'), sandbox);
  }
  return sandbox;
}

test('resolveAirportRunwayMeta resolves Jeju & global airports and skips GLB-modeled hubs', () => {
  const sandbox = loadEnv([
    'web/js/airport_indicators.js',
    'web/js/airports_global.js',
    'web/js/airports.js',
  ]);
  const game = Object.create(sandbox.AirplaneGame.prototype);

  // Jeju (RKPC) has no GLB so it must receive a procedural runway
  const jeju = game.resolveAirportRunwayMeta({ icao: 'RKPC' });
  assert.ok(jeju);
  assert.equal(jeju.icao, 'RKPC');
  assert.equal(jeju.runwayLengthM, 3180);
  assert.equal(jeju.headingDeg, 58.5);
  assert.ok(Math.abs(jeju.lat - 33.50745) < 0.001);
  assert.ok(Math.abs(jeju.lon - 126.483) < 0.001);

  // Global airport lookup by nearest coords (JFK) resolves real 13R/31L midpoint
  const jfk = game.resolveAirportRunwayMeta({ icao: 'KJFK' });
  assert.ok(jfk);
  assert.equal(jfk.icao, 'KJFK');
  assert.ok(jfk.runwayLengthM >= 3000);
  assert.ok(Math.abs(jfk.lat - 40.63815) < 0.001);
  assert.ok(Math.abs(jfk.lon - (-73.79415)) < 0.001);

  // GLB-modeled airports must return null to avoid overlapping procedural runways
  assert.equal(game.resolveAirportRunwayMeta({ icao: 'RKPK' }), null);
  assert.equal(game.resolveAirportRunwayMeta({ icao: 'RKSI' }), null);
  assert.equal(game.resolveAirportRunwayMeta({ icao: 'RKSS' }), null);

  // Scenic spot far from airports must return null
  assert.equal(game.resolveAirportRunwayMeta({ id: 'SCENIC-EVEREST', lat: 27.9881, lon: 86.9250 }), null);
});

test('retargetGeo builds and clears globalRunwayGroup based on runwayZone', () => {
  const sandbox = {
    window: {},
    THREE,
    document: { getElementById: () => null, querySelectorAll: () => [], createElement: () => ({ width: 512, height: 512, getContext: () => ({ fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '', fillRect() {}, strokeRect() {}, fillText() {}, createLinearGradient: () => ({ addColorStop() {} }) }) }) },
    localStorage: { getItem: () => '' },
    location: { protocol: 'http:', hostname: 'localhost', href: 'http://localhost/' },
    history: { replaceState() {} },
    URL,
    URLSearchParams,
    console,
    Math,
    Number,
    String,
    Boolean,
    Object,
    Array,
    Date,
    setTimeout: () => 0,
    clearTimeout: () => {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const file of [
    'web/js/flightsim_core_bundle.js',
    'web/js/geodesy.js',
    'web/js/core.js',
    'web/js/airports_global.js',
    'web/js/airports.js',
  ]) {
    vm.runInContext(readFileSync(file, 'utf8'), sandbox);
  }
  const AirplaneGame = vm.runInContext('AirplaneGame', sandbox);
  const { window } = sandbox;
  window.GEO_ANCHOR = { lat: 35.165199, lon: 128.938995, headingDeg: 353.9, height: 33.25 };
  window.HajunGeoTiles = { create: () => ({ update() {}, dispose() {} }) };
  window.TerrainProvider = {
    createTerrariumProvider: () => ({ dispose() {} }),
    assertTerrainProviderContract: () => true,
    createBrowserTileLoader: () => async () => new Uint8Array(0),
  };

  const scene = new THREE.Scene();
  const game = Object.create(AirplaneGame.prototype);
  game.scene = scene;
  game.camera = {};
  game.renderer = {};
  game.planeGroup = { position: { x: 0, z: 0 } };
  game.geoAnchor = { ...window.GEO_ANCHOR };
  game.defaultGeoAnchor = { ...window.GEO_ANCHOR };
  game.geoIonToken = 'tok';

  // Retarget to Jeju with runwayZone
  const ok = game.retargetGeo(
    { lat: 33.5121, lon: 126.4925, height: 36, headingDeg: 59 },
    {
      ionToken: 'tok',
      simAnchor: { x: -241000, y: 0, z: 157000 },
      runwayZone: { cx: -241000, cz: 157000, halfW: 250, halfL: 2067, length: 3180, targetY: -1.2, icao: 'RKPC' },
    }
  );
  assert.equal(ok, true);
  assert.ok(game.globalRunwayGroup);
  assert.equal(game.globalRunwayGroup.name, 'globalRunwayGroup');
  assert.equal(game.globalRunwayGroup.position.x, -241000);
  assert.equal(game.globalRunwayGroup.position.z, 157000);
  assert.ok(game.globalRunwayGroup.getObjectByName('GlobalRunwayDeck'));
  assert.ok(game.globalRunwayGroup.getObjectByName('RunwayPavement'));
  assert.equal(game.globalRunwayGroup.visible, true);

  // Once 3D Tiles load, hide the thick procedural runway deck overlay and flat fallback planes
  const fallbackGround = { name: 'GeoFallbackGround', visible: true };
  const fallbackWater = { name: 'GeoFallbackWater', visible: true };
  game._geoFallbackPlanes = [fallbackGround, fallbackWater];
  game.geoLayer = { stats: () => ({ tiles: 12 }), update() {}, dispose() {} };
  game.syncGeoTerrainFallbackVisibility(true);
  assert.equal(game.globalRunwayGroup.visible, false);
  assert.equal(fallbackGround.visible, false);
  assert.equal(fallbackWater.visible, false);

  // Returning to default Gimhae anchor without runwayZone clears the procedural runway
  game.retargetGeo(game.defaultGeoAnchor, { ionToken: 'tok', simAnchor: { x: 160, y: 0, z: 1600 } });
  assert.equal(game.globalRunwayGroup, null);
});
