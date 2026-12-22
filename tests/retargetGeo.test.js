import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loadCore() {
  const sandbox = {
    window: {},
    THREE,
    document: { getElementById: () => null },
    location: { protocol: 'http:', hostname: 'localhost' },
    URLSearchParams,
    console,
    Math,
  };
  vm.createContext(sandbox);
  vm.runInContext(readFileSync('web/js/flightsim_core_bundle.js', 'utf8'), sandbox);
  vm.runInContext(readFileSync('web/js/geodesy.js', 'utf8'), sandbox);
  vm.runInContext(readFileSync('web/js/core.js', 'utf8'), sandbox);
  return { AirplaneGame: vm.runInContext('AirplaneGame', sandbox), window: sandbox.window };
}

test('retargetGeo disposes the old layer/provider and re-anchors tiles and physics', () => {
  const { AirplaneGame, window } = loadCore();
  window.GEO_ANCHOR = { lat: 35.165199, lon: 128.938995, headingDeg: 353.9, height: 33.25 };

  let createdOptions = null;
  let providerConfig = null;
  let oldLayerDisposed = false;
  let oldProviderDisposed = false;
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
  game.planeGroup = { position: { x: -243337, z: 155399 } };
  game.geoAnchor = { ...window.GEO_ANCHOR };
  game.geoIonToken = '';
  game.geoLayer = { dispose() { oldLayerDisposed = true; } };
  game.terrainProvider = { dispose() { oldProviderDisposed = true; } };

  const simAnchor = { x: -243337, y: 0, z: 155399 };
  assert.equal(game.retargetGeo(
    { lat: 33.5141, lon: 126.5117, height: 36 },
    { ionToken: 'test-token', simAnchor }
  ), true);
  assert.equal(oldLayerDisposed, true);
  assert.equal(oldProviderDisposed, true);
  assert.equal(createdOptions.lat, 33.5141);
  assert.equal(createdOptions.lon, 126.5117);
  assert.equal(createdOptions.height, 36);
  assert.equal(createdOptions.simAnchor.x, simAnchor.x);
  assert.equal(createdOptions.simAnchor.y, simAnchor.y);
  assert.equal(createdOptions.simAnchor.z, simAnchor.z);
  assert.equal(window.GEO_ANCHOR.lat, 33.5141);
  assert.equal(window.GEO_SIM_ANCHOR.x, simAnchor.x);
  assert.equal(window.GEO_SIM_ANCHOR.z, simAnchor.z);
  assert.equal(game.geoAnchor.lon, 126.5117);
  assert.deepEqual(providerConfig.simOffset, simAnchor);
  assert.equal(providerConfig.flatZones.length, 0);

  // Re-anchoring to default anchor restores flatZones
  game.defaultGeoAnchor = { ...window.GEO_ANCHOR, lat: 35.165199, lon: 128.938995 };
  assert.equal(game.retargetGeo(
    game.defaultGeoAnchor,
    { ionToken: 'test-token', simAnchor: { x: 160, y: 0, z: 1600 } }
  ), true);
  assert.equal(providerConfig.flatZones.length, 2);
});

test('retargetGeo refuses to re-anchor without a tile token', () => {
  const { AirplaneGame, window } = loadCore();
  window.GEO_ANCHOR = { lat: 35.165199, lon: 128.938995, headingDeg: 353.9, height: 33.25 };
  window.HajunGeoTiles = { create() { throw new Error('should not create'); } };
  window.TerrainProvider = {
    createTerrariumProvider() { throw new Error('should not create'); },
    assertTerrainProviderContract() { return true; },
    createBrowserTileLoader() { return async () => new Uint8Array(0); },
  };

  const game = Object.create(AirplaneGame.prototype);
  game.scene = {};
  game.geoAnchor = { ...window.GEO_ANCHOR };
  game.geoIonToken = '';
  assert.equal(game.retargetGeo({ lat: 33.5141, lon: 126.5117 }), false);
  assert.equal(window.GEO_ANCHOR.lat, 35.165199);
});

test('applyAirfieldMinimalism hides Gimhae/Incheon/Haeundae GLB groups when geo frame is misaligned or outside Gimhae', () => {
  const { AirplaneGame, window } = loadCore();
  const baseAnchor = { lat: 35.165199279785156, lon: 128.93899536132812, headingDeg: 353.9, height: 33.25 };
  window.GEO_ANCHOR = { ...baseAnchor };

  const game = Object.create(AirplaneGame.prototype);
  game.defaultGeoAnchor = { ...baseAnchor };
  game.geoAnchor = { ...baseAnchor };
  game.geoLayer = { update() {}, dispose() {} };
  game.geoSimAnchorBase = { x: 160, y: 0, z: 1600 };
  game.airportGroup = { visible: true, traverse() {}, getObjectByName() { return null; } };
  game.incheonAirportGroup = { visible: true };
  game.cityGroup = { visible: true };

  // Aligned Gimhae frame keeps fixed GLB groups visible
  game.applyAirfieldMinimalism();
  assert.equal(game.isGimhaeGlbAligned(), true);
  assert.equal(game.airportGroup.visible, true);
  assert.equal(game.incheonAirportGroup.visible, true);
  assert.equal(game.cityGroup.visible, true);

  // Misaligned heading (0° instead of 353.9°) hides fixed GLB groups
  game.geoAnchor = { ...baseAnchor, headingDeg: 0 };
  game.applyAirfieldMinimalism();
  assert.equal(game.isGimhaeGlbAligned(), false);
  assert.equal(game.airportGroup.visible, false);
  assert.equal(game.incheonAirportGroup.visible, false);
  assert.equal(game.cityGroup.visible, false);

  // Misaligned simAnchor ({x:0, z:0} instead of {x:160, z:1600}) hides fixed GLB groups
  game.geoAnchor = { ...baseAnchor };
  game.geoSimAnchorBase = { x: 0, y: 0, z: 0 };
  game.applyAirfieldMinimalism();
  assert.equal(game.isGimhaeGlbAligned(), false);
  assert.equal(game.airportGroup.visible, false);

  // Non-Gimhae location (e.g. Tokyo) hides fixed GLB groups
  game.geoAnchor = { lat: 35.5494, lon: 139.7798, headingDeg: 337, height: 42 };
  game.geoSimAnchorBase = { x: 160, y: 0, z: 1600 };
  game.applyAirfieldMinimalism();
  assert.equal(game.isGimhaeGlbAligned(), false);
  assert.equal(game.airportGroup.visible, false);

  // Restoring calibrated Gimhae frame shows fixed GLB groups again
  game.geoAnchor = { ...baseAnchor };
  game.geoSimAnchorBase = { x: 160, y: 0, z: 1600 };
  game.applyAirfieldMinimalism();
  assert.equal(game.isGimhaeGlbAligned(), true);
  assert.equal(game.airportGroup.visible, true);
});
