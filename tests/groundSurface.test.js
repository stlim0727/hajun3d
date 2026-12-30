import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as THREE from 'three';

function loadFullSurfaceStack() {
  const sandbox = {
    THREE,
    window: {},
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], body: { classList: { add() {}, remove() {} } } },
    location: { href: 'https://example.test/', search: '' },
    navigator: { userAgent: 'node-test' },
    performance: { now: () => 0 },
    screen: { width: 384, height: 832 },
    innerWidth: 384,
    innerHeight: 646,
    devicePixelRatio: 2,
    TextEncoder,
    Uint8Array,
    DataView,
    addEventListener() {},
    removeEventListener() {},
    console,
    Math,
    Date,
    setTimeout,
    clearTimeout,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const file of [
    'web/js/flightsim_core_bundle.js',
    'web/js/tile_engine.js',
    'web/js/terrain_provider.js',
    'web/js/ground_surface.js',
    'web/js/core.js',
    'web/js/environment.js',
    'web/js/physics.js',
    'web/js/effects.js',
    'web/js/problem_report.js',
  ]) {
    vm.runInContext(readFileSync(file, 'utf8'), sandbox, { filename: file });
  }
  return sandbox;
}

test('GroundSurface SSOT keeps helicopter, fixed-wing, effects, collider, and problem report in exact agreement at Haneda', () => {
  const sandbox = loadFullSurfaceStack();
  const { GroundSurface } = sandbox;
  const AirplaneGame = vm.runInContext('AirplaneGame', sandbox);
  const game = Object.create(AirplaneGame.prototype);

  game.geoLayer = { active: true, stats: { tiles: 200, errors: 0 }, debug: () => ({ nadirProbeActive: true }) };
  game.geoAnchor = { lat: 35.5528, lon: 139.79584, headingDeg: 150, height: 45.47876 };
  game.defaultGeoAnchor = { lat: 35.165199, lon: 128.938995, headingDeg: 353.9, height: 33.25 };
  game.groundY = 6.84;
  game.isOverAirport = () => false;
  game.planeGroup = {
    position: new THREE.Vector3(1311.04, 12.53, 317.39),
    rotation: new THREE.Euler(0, 0, 0),
    quaternion: new THREE.Quaternion(),
  };
  game.terrainProvider = {
    isReady: () => true,
    isWater: () => false,
    getHeight: () => 8.82326586438886,
    getNormal: () => ({ x: 0, y: 1, z: 0 }),
  };

  // Global non-default live 3D Tiles anchor isolates legacy Gimhae +2.12m offset
  assert.equal(GroundSurface.resolveLandBaseY(game), 0.0);

  // Calibrate demBias from visual 3D Tiles tarmac at Y = -5.99m
  game._geoTilesSurfaceCache = {
    valid: true,
    x: 1311.04,
    z: 317.39,
    surfaceY: -5.99,
    normalX: 0,
    normalY: 1,
    normalZ: 0,
    isBelowSurface: false,
  };
  GroundSurface.updateDemBias(game, game._geoTilesSurfaceCache, {
    simX: 1311.04,
    simZ: 317.39,
    surfaceY: -5.99,
    normalY: 1,
    isBelowSurface: false,
  });

  // 1) All subsystems agree on -5.99m while tile cache is valid
  const env = game.buildFlight3dEnvironment();
  assert.ok(Math.abs(game.getHelicopterGroundSurfaceY(1311.04, 317.39) - (-5.99)) < 1e-6);
  assert.ok(Math.abs(env.getGroundHeight(1311.04, 317.39) - (-5.99 - 2.12)) < 1e-6);
  assert.ok(Math.abs(game.getSurfaceUnderPlane(1311.04, 317.39).surfaceY - (-5.99)) < 1e-6);
  assert.equal(game.getTerrainColliderHit(1311.04, 12.53, 317.39), null);

  // 2) Even after tile cache expires (distance > 80m), all subsystems STILL agree on calibrated ~ -5.99m
  game._geoTilesSurfaceCache.valid = false;
  assert.ok(Math.abs(game.getHelicopterGroundSurfaceY(1500, 317.39) - (-5.99)) < 1e-5);
  assert.ok(Math.abs(env.getGroundHeight(1500, 317.39) - (-5.99 - 2.12)) < 1e-5);
  assert.ok(Math.abs(game.getSurfaceUnderPlane(1500, 317.39).surfaceY - (-5.99)) < 1e-5);
  assert.equal(game.getTerrainColliderHit(1500, 12.53, 317.39), null);

  // 3) Problem report exposes groundSurfaceSource, resolvedGroundYM, and demBiasM cleanly
  const report = game.collectProblemReportData();
  assert.equal(report.geo.groundSurfaceSource, 'terrain-dem');
  assert.ok(Math.abs(report.geo.resolvedGroundYM - (-5.99)) < 0.02);
  assert.ok(report.geo.demBiasM < -10);
});

test('GroundSurface preserves Sydney Harbour depressed sea level (-5.92m), bridge deck (+18m), and Gimhae legacy runway (2.12m)', () => {
  const sandbox = loadFullSurfaceStack();
  const { GroundSurface } = sandbox;

  // Sydney Harbour over 3D Tiles water
  const sydneyCtx = {
    geoLayer: { active: true },
    isDefaultGeoAnchor: () => false,
    planeGroup: { position: { x: -66, y: 2, z: -3098 } },
    _geoTilesSurfaceCache: { valid: true, x: -66, z: -3098, surfaceY: -5.92, normalY: 1, isBelowSurface: false },
    terrainProvider: { isReady: () => true, isWater: () => true, getHeight: () => -5.67 },
  };
  const sea = GroundSurface.resolveSurface(sydneyCtx, -66, -3098);
  assert.equal(sea.worldY, -5.92);
  assert.equal(sea.isWater, true);
  assert.equal(sea.source, 'geo-tiles');

  // Harbour Bridge deck (> 4.0m) stays solid non-water
  sydneyCtx._geoTilesSurfaceCache.surfaceY = 18.0;
  const bridge = GroundSurface.resolveSurface(sydneyCtx, -66, -3098);
  assert.equal(bridge.worldY, 18.0);
  assert.equal(bridge.isWater, false);

  // Default Gimhae anchor preserves legacy 2.12m runway datum
  const gimhaeCtx = {
    geoLayer: { active: true },
    isDefaultGeoAnchor: () => true,
    terrainProvider: { isReady: () => true, isWater: () => false, getHeight: () => 0 },
  };
  assert.equal(GroundSurface.resolveLandBaseY(gimhaeCtx), 2.12);
  assert.equal(GroundSurface.resolveSurface(gimhaeCtx, 160, 1400).worldY, 2.12);
});

test('GroundSurface rejects rooftop spikes from demBias and detects genuine mountains in resolveTerrainColliderY', () => {
  const sandbox = loadFullSurfaceStack();
  const { GroundSurface } = sandbox;

  const ctx = {
    geoLayer: { active: true },
    isDefaultGeoAnchor: () => false,
    terrainProvider: { isReady: () => true, isWater: () => false, getHeight: () => 10 },
    _geoTilesSurfaceCache: { valid: false, x: 0, z: 0, surfaceY: 0, demBias: -14 },
  };

  // Building roof at +85m must NOT raise demBias
  GroundSurface.updateDemBias(ctx, ctx._geoTilesSurfaceCache, {
    simX: 100, simZ: 100, surfaceY: 85, normalY: 1, isBelowSurface: false,
  });
  assert.equal(ctx._geoTilesSurfaceCache.demBias, -14);

  // Real 500m mountain peak still returns valid mountain collider elevation (500 - 14 = 486m)
  ctx.terrainProvider.getHeight = () => 500;
  assert.equal(GroundSurface.resolveTerrainColliderY(ctx, 100, 100), 486);
});
