import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as THREE from 'three';

function loadUiAndAirportsEnv() {
  const sandbox = {
    THREE,
    AirplaneGame: class AirplaneGame {},
    window: {},
    document: {
      querySelectorAll: () => [],
      getElementById: () => null,
    },
    localStorage: { getItem: () => '' },
    setTimeout: () => 0,
    console,
    Math,
    Number,
    String,
    Boolean,
    Object,
    Array,
    Date,
    URLSearchParams,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const file of [
    'flightsim_core_bundle.js',
    'aircraft_registry.js',
    'spawn_resolver.js',
    'geodesy.js',
    'geo_config.js',
    'airport_indicators.js',
    'route_model.js',
    'airports.js',
    'ui.js',
  ]) {
    vm.runInContext(readFileSync(`web/js/${file}`, 'utf8'), sandbox);
  }
  return sandbox;
}

function makeScenarioGame(sandbox) {
  const { AirplaneGame, THREE: ThreeCtx } = sandbox;
  const retargetCalls = [];
  const enableCalls = [];
  const airborneCalls = [];
  const popups = [];
  const defaultAnchor = { ...sandbox.DEFAULT_GEO_ANCHOR };

  const game = Object.create(AirplaneGame.prototype);
  Object.assign(game, {
    overlay: { classList: { add() {}, remove() {} } },
    placePickerPanel: { classList: { add() {}, remove() {} } },
    phaseDisplay: { textContent: '' },
    planeGroup: {
      position: new ThreeCtx.Vector3(),
      quaternion: new ThreeCtx.Quaternion(),
      visible: false,
    },
    velocity: new ThreeCtx.Vector3(),
    cameraState: null,
    currentPlaneType: 'a320',
    defaultGeoAnchor: { ...defaultAnchor },
    geoAnchor: { ...defaultAnchor },
    geoSimAnchorBase: { x: 160, y: 0, z: 0 },
    geoIonToken: 'test-ion-token',
    geoLayer: null,
    buildAircraft() {},
    updateGearUI() {},
    updateFlapsUI() {},
    updateSpoilerUI() {},
    updateReverserUI() {},
    showGateActionPrompt() {},
    clearGPWS() {},
    startJetSound() {},
    resetFlight3dPhysics() {},
    showPopup(msg) { popups.push(msg); },
    enableGeoTiles(token) {
      enableCalls.push(token);
      this.geoLayer = { active: true, dispose() {} };
      this.geoSimAnchorBase = { x: 160, y: 0, z: 1600 };
      sandbox.GEO_SIM_ANCHOR = { x: 160, z: 1600 };
      return true;
    },
    retargetGeo(anchor, options = {}) {
      retargetCalls.push({ anchor: { ...anchor }, options });
      const next = {
        lat: Number(anchor.lat),
        lon: Number(anchor.lon),
        headingDeg: Number.isFinite(anchor.headingDeg) ? anchor.headingDeg : this.geoAnchor.headingDeg,
        height: Number.isFinite(anchor.height) ? anchor.height : (Number(anchor.elevationM) || 0),
      };
      Object.assign(this.geoAnchor, next);
      Object.assign(sandbox.GEO_ANCHOR, next);
      const sim = options.simAnchor || { x: 0, y: 0, z: 0 };
      this.geoSimAnchorBase = { ...sim };
      sandbox.GEO_SIM_ANCHOR = { x: sim.x, z: sim.z || 0 };
      this.geoLayer = { active: true, dispose() {} };
      return true;
    },
    setupAirborneCruiseState(x, y, z) {
      airborneCalls.push({ x, y, z });
      this.planeGroup.position.set(x, y, z);
    },
  });

  return { game, retargetCalls, enableCalls, airborneCalls, popups, defaultAnchor };
}

test('startJejuFlyover re-anchors 3D Tiles to Jeju and keeps consistent simAnchor on repeated calls', () => {
  const sandbox = loadUiAndAirportsEnv();
  const { game, retargetCalls, enableCalls, airborneCalls, defaultAnchor } = makeScenarioGame(sandbox);
  const expectedJeju = sandbox.Geodesy.wgs84ToGame(33.5141, 126.5117, defaultAnchor);

  game.startJejuFlyover();
  assert.equal(enableCalls.length, 0);
  assert.equal(retargetCalls.length, 1);
  assert.equal(retargetCalls[0].anchor.lat, 33.5141);
  assert.equal(retargetCalls[0].anchor.lon, 126.5117);
  assert.equal(retargetCalls[0].anchor.height, 36);
  assert.ok(Math.abs(retargetCalls[0].options.simAnchor.x - expectedJeju.x) < 1e-6);
  assert.ok(Math.abs(retargetCalls[0].options.simAnchor.z - expectedJeju.z) < 1e-6);
  assert.equal(airborneCalls.length, 1);
  assert.ok(Math.abs(airborneCalls[0].x - expectedJeju.x) < 1e-6);
  assert.ok(Math.abs(airborneCalls[0].z - (expectedJeju.z + 4200)) < 1e-6);

  // Calling startJejuFlyover a second time must keep the Gimhae-derived world simAnchor, not collapse to (0, 0).
  game.startJejuFlyover();
  assert.equal(retargetCalls.length, 2);
  assert.ok(Math.abs(retargetCalls[1].options.simAnchor.x - expectedJeju.x) < 1e-6);
  assert.ok(Math.abs(retargetCalls[1].options.simAnchor.z - expectedJeju.z) < 1e-6);
  assert.ok(Math.abs(airborneCalls[1].x - expectedJeju.x) < 1e-6);
  assert.ok(Math.abs(airborneCalls[1].z - (expectedJeju.z + 4200)) < 1e-6);
});

test('getJejuLocalPosition stays consistent before and after retargetGeo sets GEO_ANCHOR to Jeju', () => {
  const sandbox = loadUiAndAirportsEnv();
  const { game } = makeScenarioGame(sandbox);

  const before = game.getJejuLocalPosition();
  assert.ok(before.x < -200000 && before.z > 100000, 'Expected Gimhae-framed Jeju coords');

  game.startJejuFlyover();
  const after = game.getJejuLocalPosition();
  assert.ok(Math.abs(after.x - before.x) < 1e-3, `Expected x to stay near ${before.x}, got ${after.x}`);
  assert.ok(Math.abs(after.z - before.z) < 1e-3, `Expected z to stay near ${before.z}, got ${after.z}`);
});

test('startHaeundaeFlight restores defaultGeoAnchor after being retargeted to Jeju', () => {
  const sandbox = loadUiAndAirportsEnv();
  const { game, retargetCalls, airborneCalls, defaultAnchor, popups } = makeScenarioGame(sandbox);
  const expectedHaeundae = sandbox.Geodesy.wgs84ToGame(
    sandbox.GEO_POINTS.haeundae.lat,
    sandbox.GEO_POINTS.haeundae.lon,
    defaultAnchor
  );

  game.startJejuFlyover();
  assert.equal(game.geoAnchor.lat, 33.5141);

  game.startHaeundaeFlight();
  assert.equal(retargetCalls.length, 2);
  assert.equal(retargetCalls[1].anchor.lat, defaultAnchor.lat);
  assert.equal(retargetCalls[1].anchor.lon, defaultAnchor.lon);
  assert.deepEqual({ ...retargetCalls[1].options.simAnchor }, { x: 160, y: 0, z: 1600 });
  assert.ok(Math.abs(airborneCalls[1].x - expectedHaeundae.x) < 1e-6);
  assert.ok(Math.abs(airborneCalls[1].z - (expectedHaeundae.z + 800)) < 1e-6);
  assert.match(popups[popups.length - 1], /실제 스트리밍 지형/);
});

test('startAtPlace preserves non-zero simAnchor on repeated calls to the same place', () => {
  const sandbox = loadUiAndAirportsEnv();
  const { game, retargetCalls, defaultAnchor } = makeScenarioGame(sandbox);
  const jejuPlace = { id: 'RKPC', name: 'CJU 제주 (RKPC)', lat: 33.5121, lon: 126.4925, elevationM: 36 };
  const expectedLocal = sandbox.Geodesy.wgs84ToGame(jejuPlace.lat, jejuPlace.lon, defaultAnchor);

  game.startAtPlace(jejuPlace);
  game.startAtPlace(jejuPlace);
  assert.equal(retargetCalls.length, 2);
  assert.ok(Math.abs(retargetCalls[0].options.simAnchor.x - expectedLocal.x) < 1e-6);
  assert.ok(Math.abs(retargetCalls[0].options.simAnchor.z - expectedLocal.z) < 1e-6);
  assert.ok(Math.abs(retargetCalls[1].options.simAnchor.x - expectedLocal.x) < 1e-6);
  assert.ok(Math.abs(retargetCalls[1].options.simAnchor.z - expectedLocal.z) < 1e-6);
});

test('core.js syncGeoTilesTangentPlane reorients in-flight beyond threshold, guards ground/destroyed, and snaps back near base', () => {
  const sandbox = {
    window: {},
    THREE,
    document: { getElementById: () => null },
    location: { protocol: 'http:', hostname: 'localhost' },
    URLSearchParams,
    console,
    Math,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync('web/js/flightsim_core_bundle.js', 'utf8'), sandbox);
  vm.runInContext(readFileSync('web/js/geodesy.js', 'utf8'), sandbox);
  vm.runInContext(readFileSync('web/js/geo_config.js', 'utf8'), sandbox);
  vm.runInContext(readFileSync('web/js/core.js', 'utf8'), sandbox);

  const AirplaneGame = vm.runInContext('AirplaneGame', sandbox);
  const reorientCalls = [];
  const game = Object.create(AirplaneGame.prototype);
  const baseAnchor = { ...sandbox.GEO_ANCHOR };
  game.geoAnchor = { ...baseAnchor };
  game.geoAzimuth = (baseAnchor.headingDeg + 180) % 360;
  game.geoSimAnchorBase = { x: 160, y: 0, z: 1600 };
  game._geoTilesTangentAnchor = { x: 160, y: 0, z: 1600 };
  game.groundY = 6.84;
  game.isOnGround = false;
  game.isDestroyed = false;
  game.isFixed = false;
  game.planeGroup = { position: new THREE.Vector3(160, 1100, -5000) };
  game.geoLayer = {
    reorient(opts) {
      reorientCalls.push(opts);
      return true;
    },
  };

  // Within 10 km -> skip
  assert.equal(game.syncGeoTilesTangentPlane(), false);
  assert.equal(reorientCalls.length, 0);

  // Beyond 10 km, but on ground or destroyed -> skip
  game.planeGroup.position.set(-245148, 1100, 159994);
  game.isOnGround = true;
  assert.equal(game.syncGeoTilesTangentPlane(), false);
  game.isOnGround = false;
  game.isDestroyed = true;
  assert.equal(game.syncGeoTilesTangentPlane(), false);
  assert.equal(reorientCalls.length, 0);

  // Airborne >10 km away -> reorients to exact WGS84 lat/lon, preserved height, meridian-corrected azimuth
  game.isDestroyed = false;
  assert.equal(game.syncGeoTilesTangentPlane(), true);
  assert.equal(reorientCalls.length, 1);
  const expectedLL = sandbox.Geodesy.gameToWgs84(-245148 - 160, 159994 - 1600, baseAnchor);
  assert.ok(Math.abs(reorientCalls[0].lat - expectedLL.lat) < 1e-6);
  assert.ok(Math.abs(reorientCalls[0].lon - expectedLL.lon) < 1e-6);
  assert.equal(reorientCalls[0].height, baseAnchor.height);
  assert.deepEqual({ ...reorientCalls[0].worldAnchor }, { x: -245148, y: 0, z: 159994 });
  assert.ok(Math.abs(reorientCalls[0].azimuth - game.geoAzimuth) > 0.5, 'Expected meridian convergence offset');

  // Returning within 6 km of base anchor snaps back cleanly
  game.planeGroup.position.set(160, 450, 2000);
  assert.equal(game.syncGeoTilesTangentPlane(), true);
  assert.equal(reorientCalls.length, 2);
  assert.equal(reorientCalls[1].lat, baseAnchor.lat);
  assert.equal(reorientCalls[1].lon, baseAnchor.lon);
  assert.equal(reorientCalls[1].height, baseAnchor.height);
  assert.equal(reorientCalls[1].azimuth, game.geoAzimuth);
  assert.deepEqual({ ...reorientCalls[1].worldAnchor }, { x: 160, y: 0, z: 1600 });
});

test('HajunGeoTiles.reorient updates tangentAnchor and tiles.group transform without disposing layer', async () => {
  const minimalTileset = {
    asset: { version: '1.1' },
    geometricError: 1000,
    root: {
      boundingVolume: { sphere: [-3167038, 4280813, 3498946, 50000] },
      geometricError: 100,
    },
  };
  const sandbox = {
    window: {},
    THREE,
    DOMException: globalThis.DOMException || Error,
    TextDecoder,
    TextEncoder,
    URL,
    console,
    Math,
    Number,
    Array,
    Object,
    Float32Array,
    Uint8Array,
    Map,
    Set,
    Date,
    Promise,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    fetch: async (url) => {
      const s = String(url);
      if (s.includes('endpoint')) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({
            type: '3DTILES',
            url: 'https://example.invalid/tileset.json',
            accessToken: 'mock-access-token',
          }),
        };
      }
      if (s.includes('tileset.json')) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => minimalTileset,
          arrayBuffer: async () => Buffer.from(JSON.stringify(minimalTileset)),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    },
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync('web/js/flightsim_core_bundle.js', 'utf8'), sandbox);
  vm.runInContext(readFileSync('web/js/geodesy.js', 'utf8'), sandbox);
  vm.runInContext(readFileSync('web/js/three_core_bundle.js', 'utf8'), sandbox);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(72, 1, 1.2, 70000);
  const renderer = {
    getDrawingBufferSize: (v) => v.set(800, 600),
    getSize: (v) => v.set(800, 600),
    capabilities: { getMaxAnisotropy: () => 4 },
  };

  let disposed = false;
  const layer = sandbox.HajunGeoTiles.create({
    ionToken: 'test-token',
    lat: 35.165199,
    lon: 128.938995,
    height: 33.25,
    azimuth: 173.9,
    simAnchor: { x: 160, y: 0, z: 1600 },
    scene,
    camera,
    renderer,
  });
  const origDispose = layer.dispose;
  layer.dispose = () => {
    disposed = true;
    origDispose();
  };

  // Drive load-root-tileset via mocked fetch
  layer.update();
  await new Promise((r) => setTimeout(r, 40));
  layer.update();
  await new Promise((r) => setTimeout(r, 40));

  const before = layer.debug();
  const jejuWorld = { x: -243337, y: 0, z: 155399 };
  assert.equal(layer.reorient({
    lat: 33.5141,
    lon: 126.5117,
    height: 33.25,
    azimuth: 175.0,
    worldAnchor: jejuWorld,
  }), true);
  assert.equal(disposed, false);

  const after = layer.debug();
  assert.deepEqual(
    { ...after.tangentAnchor, worldAnchor: { ...after.tangentAnchor.worldAnchor } },
    {
      lat: 33.5141,
      lon: 126.5117,
      height: 33.25,
      azimuth: 175.0,
      worldAnchor: jejuWorld,
    }
  );
  assert.notDeepEqual(after.position, before.position);
  assert.notDeepEqual(after.quaternion, before.quaternion);

  // Verify an ECEF point at Jeju maps cleanly onto jejuWorld with zero curvature drop.
  const ecefJeju = sandbox.window.Geodesy.wgs84ToEcef(33.5141, 126.5117, 33.25);
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(...after.position),
    new THREE.Quaternion(...after.quaternion),
    new THREE.Vector3(1, 1, 1)
  );
  const mapped = new THREE.Vector3(ecefJeju.x, ecefJeju.y, ecefJeju.z).applyMatrix4(m);
  assert.ok(Math.abs(mapped.x - jejuWorld.x) < 1e-2, `x mismatch: ${mapped.x}`);
  assert.ok(Math.abs(mapped.y) < 1e-2, `y mismatch (curvature drop?): ${mapped.y}`);
  assert.ok(Math.abs(mapped.z - jejuWorld.z) < 1e-2, `z mismatch: ${mapped.z}`);

  origDispose();
});

test('environment.js getTerrainColliderHit checks terrainProvider mountains during Jeju flyover', () => {
  function AirplaneGame() {}
  const ctx = { AirplaneGame, THREE: {}, Math, Float32Array };
  vm.createContext(ctx);
  vm.runInContext(readFileSync('web/js/environment.js', 'utf8'), ctx);

  const game = Object.create(AirplaneGame.prototype);
  game.isJejuFlyover = true;
  game.geoLayer = { update() {}, dispose() {} };
  game.terrainProvider = {
    isReady: () => true,
    isWater: () => false,
    getHeight: () => 250,
  };

  const hit = game.getTerrainColliderHit(-245148, 107, 159994, 6.0);
  assert.ok(hit, 'Expected terrain collider hit when terrainProvider height exceeds aircraft y');
  assert.equal(hit.collider.name, '산악 지형');
  assert.ok(Math.abs(hit.terrainY - 252.12) < 1e-6);
  assert.equal(game.getTerrainColliderHit(-245148, 300, 159994, 6.0), null);
});
