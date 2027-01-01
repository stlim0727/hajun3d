import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loadSandbox(files) {
  const sandbox = {
    THREE,
    Buffer,
    Math,
    Float32Array,
    Int8Array,
    Uint8Array,
    URLSearchParams,
    console,
    document: { getElementById: () => null },
    location: { protocol: 'http:', hostname: 'localhost', search: '' },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const file of files) {
    vm.runInContext(readFileSync(file, 'utf8'), sandbox);
  }
  return sandbox;
}

test('Geodesy.geoidUndulation accurately aligns MSL to WGS84 ellipsoidal height worldwide', () => {
  const sandbox = loadSandbox([
    'web/js/flightsim_core_bundle.js',
    'web/js/geodesy.js',
  ]);
  const geo = sandbox.window.Geodesy;
  assert.equal(typeof geo.geoidUndulation, 'function');
  assert.equal(typeof geo.mslToEllipsoid, 'function');
  assert.equal(typeof geo.ellipsoidToMsl, 'function');

  // Tokyo ~+36.4m, Gimhae ~+29.2m, Jeju ~+25.5m, London ~+45.8m, NYC ~-32.8m, Bengaluru ~-86.4m
  const tokyoN = geo.geoidUndulation(35.67954, 139.77768);
  assert.ok(tokyoN > 32 && tokyoN < 39, `Expected Tokyo geoid ~+36m, got ${tokyoN}`);

  const gimhaeN = geo.geoidUndulation(35.1652, 128.9390);
  assert.ok(gimhaeN > 26 && gimhaeN < 32, `Expected Gimhae geoid ~+29m, got ${gimhaeN}`);

  const nycN = geo.geoidUndulation(40.7061, -74.0092);
  assert.ok(nycN < -30 && nycN > -37, `Expected NYC geoid ~-33m, got ${nycN}`);

  const londonN = geo.geoidUndulation(51.5053, 0.0553);
  assert.ok(londonN > 42 && londonN < 49, `Expected London geoid ~+45.8m, got ${londonN}`);

  const bengaluruN = geo.geoidUndulation(12.9716, 77.5946);
  assert.ok(bengaluruN < -80 && bengaluruN > -95, `Expected Bengaluru geoid ~-86m, got ${bengaluruN}`);

  const ellip = geo.mslToEllipsoid(35.67954, 139.77768, 20);
  assert.ok(Math.abs(geo.ellipsoidToMsl(35.67954, 139.77768, ellip) - 20) < 1e-9);
});

test('retargetGeo converts MSL elevation to WGS84 ellipsoidal height when heightIsMsl is true', () => {
  const sandbox = loadSandbox([
    'web/js/flightsim_core_bundle.js',
    'web/js/geodesy.js',
    'web/js/core.js',
  ]);
  const AirplaneGame = vm.runInContext('AirplaneGame', sandbox);
  const { window } = sandbox;
  window.GEO_ANCHOR = { lat: 35.165199, lon: 128.938995, headingDeg: 353.9, height: 33.25 };

  let createdOptions = null;
  window.HajunGeoTiles = {
    create(options) {
      createdOptions = options;
      return { update() {}, dispose() {} };
    },
  };
  window.TerrainProvider = {
    createTerrariumProvider() { return { dispose() {} }; },
    assertTerrainProviderContract() { return true; },
    createBrowserTileLoader() { return async () => new Uint8Array(0); },
  };

  const game = Object.create(AirplaneGame.prototype);
  game.scene = {};
  game.camera = {};
  game.renderer = {};
  game.container = null;
  game.planeGroup = { position: { x: 0, y: 1100, z: 0 } };
  game.geoAnchor = { ...window.GEO_ANCHOR };
  game.defaultGeoAnchor = { ...window.GEO_ANCHOR };

  // Tokyo with MSL=0 and heightIsMsl: true must shift tiles down by Tokyo's ~+35m geoid undulation
  assert.equal(game.retargetGeo(
    { lat: 35.67954, lon: 139.77768, height: 0, headingDeg: 59 },
    { ionToken: 'test-token', simAnchor: { x: 0, y: 0, z: 0 }, heightIsMsl: true }
  ), true);
  assert.ok(createdOptions.height > 32 && createdOptions.height < 39, `Expected Tokyo ellipsoidal height ~35m, got ${createdOptions.height}`);
  assert.equal(game.geoAnchor.height, createdOptions.height);

  // Explicit ellipsoidal height (without heightIsMsl) stays unchanged
  assert.equal(game.retargetGeo(
    { lat: 35.67954, lon: 139.77768, height: 42 },
    { ionToken: 'test-token', simAnchor: { x: 0, y: 0, z: 0 } }
  ), true);
  assert.equal(createdOptions.height, 42);
});

test('3D Tiles collision detects Tokyo buildings, visual ground, underground penetration, and respects flatten zones', () => {
  const sandbox = loadSandbox([
    'web/js/flightsim_core_bundle.js',
    'web/js/geodesy.js',
    'web/js/core.js',
    'web/js/environment.js',
    'web/js/effects.js',
  ]);
  const AirplaneGame = vm.runInContext('AirplaneGame', sandbox);
  const game = Object.create(AirplaneGame.prototype);

  // Build a realistic floating-origin Three.js scene with 3D Tiles meshes:
  // - Ground plane at sim Y = 52m (simulating Tokyo photogrammetry ground)
  // - Skyscraper box centered at (-8300, 120, 4050), width 40m, height 140m (sim Y = 50..190m)
  // - Hollow bridge deck at (-8000, 100, 4000) above ground at Y = 52m
  const scene = new THREE.Scene();
  const tilesGroup = new THREE.Group();
  scene.add(tilesGroup);

  const groundGeo = new THREE.PlaneGeometry(1000, 1000);
  groundGeo.rotateX(-Math.PI / 2);
  const groundMesh = new THREE.Mesh(groundGeo, new THREE.MeshBasicMaterial());
  groundMesh.position.set(-8300, 52, 4100);
  tilesGroup.add(groundMesh);

  const towerGeo = new THREE.BoxGeometry(40, 140, 40);
  const towerMesh = new THREE.Mesh(towerGeo, new THREE.MeshBasicMaterial());
  towerMesh.position.set(-8300, 120, 4050);
  tilesGroup.add(towerMesh);

  const bridgeGeo = new THREE.PlaneGeometry(80, 30);
  bridgeGeo.rotateX(-Math.PI / 2);
  const bridgeMesh = new THREE.Mesh(bridgeGeo, new THREE.MeshBasicMaterial());
  bridgeMesh.position.set(-8000, 100, 4000);
  tilesGroup.add(bridgeMesh);

  // Apply floating-origin shift just like applyFloatingOrigin() does in production
  const applyOrigin = (px, py, pz) => {
    scene.position.set(-px, -py, -pz);
    scene.updateMatrixWorld(true);
  };

  game.scene = scene;
  game._geoTilesGroup = tilesGroup;
  game.geoLayer = { active: true };
  game.geoAnchor = { lat: 35.67954, lon: 139.77768, headingDeg: 59, height: 35 };
  game.defaultGeoAnchor = { lat: 35.165199, lon: 128.938995, headingDeg: 353.9, height: 33.25 };
  game.terrainProvider = {
    isReady: () => true,
    isWater: () => false,
    getHeight: () => 18.73, // bare-earth Terrarium much lower than visual 52m ground
  };
  game.gearExtended = false;
  game.speed = 0.8; // ~224 km/h
  game.verticalSpeed = -12;
  game.pitch = -0.1;
  game.roll = 0;
  game.isOnGround = false;
  game.isDestroyed = false;

  const quat = new THREE.Quaternion();

  // 1) Open sky above ground and away from tower -> safe & samples exact visual ground Y = 52m
  const skyPos = new THREE.Vector3(-8300, 110, 4120);
  applyOrigin(skyPos.x, skyPos.y, skyPos.z);
  const surf = game.sampleGeoTilesSurface(skyPos.x, skyPos.y, skyPos.z);
  assert.ok(surf && surf.valid);
  assert.ok(Math.abs(surf.surfaceY - 52) < 1e-3, `Expected visual ground Y=52, got ${surf.surfaceY}`);
  assert.equal(surf.isBelowSurface, false);
  assert.equal(game.getGeoTilesSurfaceHit(skyPos, quat), null);

  // 2) Flying forward (-Z) into the Tokyo skyscraper wall at z = 4070 (nose reach ~16m)
  game._prevGeoCollisionPos = new THREE.Vector3(-8300, 110, 4090);
  const hitWallPos = new THREE.Vector3(-8300, 110, 4082); // nose extends to 4066 -> hits z=4070 wall
  applyOrigin(hitWallPos.x, hitWallPos.y, hitWallPos.z);
  const wallHit = game.getGeoTilesSurfaceHit(hitWallPos, quat);
  assert.ok(wallHit, 'Must detect skyscraper wall collision');
  assert.equal(wallHit.isBuilding, true);
  assert.equal(wallHit.collider.name, '3D 건물/구조물');

  // 3) Wingtip clipping the skyscraper side (fuselage at x=-8268, tower face at x=-8280, halfSpan ~15.3m)
  game._prevGeoCollisionPos = new THREE.Vector3(-8268, 110, 4050);
  const wingClipPos = new THREE.Vector3(-8268, 110, 4050);
  applyOrigin(wingClipPos.x, wingClipPos.y, wingClipPos.z);
  const wingHit = game.getGeoTilesSurfaceHit(wingClipPos, quat);
  assert.ok(wingHit, 'Must detect wingtip building collision');
  assert.equal(wingHit.isBuilding, true);

  // 4) Descending onto visual 3D Tiles ground (Y = 52m) with gear UP -> hits at Y = 52m, NEVER pierces below!
  game._prevGeoCollisionPos = new THREE.Vector3(-8300, 58, 4150);
  const groundTouchPos = new THREE.Vector3(-8300, 53.5, 4150); // belly at 53.5 - 2.55 = 50.95 <= 52
  applyOrigin(groundTouchPos.x, groundTouchPos.y, groundTouchPos.z);
  const groundHit = game.getGeoTilesSurfaceHit(groundTouchPos, quat);
  assert.ok(groundHit, 'Must collide right at visual 3D Tiles ground surface');
  assert.ok(Math.abs(groundHit.terrainY - 52) < 1e-2);

  // 5) Underground / shell penetration guard (plane somehow below visual 52m ground at Y = 24.5m like the bug report)
  game._prevGeoCollisionPos = new THREE.Vector3(-8300, 24.5, 4150);
  const underPos = new THREE.Vector3(-8300, 24.5, 4150);
  applyOrigin(underPos.x, underPos.y, underPos.z);
  const underHit = game.getGeoTilesSurfaceHit(underPos, quat);
  assert.ok(underHit, 'Must immediately catch underground penetration');
  assert.equal(underHit.isBelowSurface, true);

  // 6) Flying under a hollow bridge (plane at Y=75 between bridge Y=100 and ground Y=52) -> SAFE!
  game._prevGeoCollisionPos = new THREE.Vector3(-8000, 75, 4000);
  const underBridgePos = new THREE.Vector3(-8000, 75, 4000);
  applyOrigin(underBridgePos.x, underBridgePos.y, underBridgePos.z);
  const bridgeSurf = game.sampleGeoTilesSurface(underBridgePos.x, underBridgePos.y, underBridgePos.z);
  assert.ok(bridgeSurf && bridgeSurf.valid);
  assert.equal(bridgeSurf.isBelowSurface, false);
  assert.ok(Math.abs(bridgeSurf.surfaceY - 52) < 1e-3);
  assert.equal(game.getGeoTilesSurfaceHit(underBridgePos, quat), null);

  // 7) Gentle gear-down landing onto horizontal ground does NOT falsely trigger obstacle explosion
  game.gearExtended = true;
  game.verticalSpeed = -2.0;
  game.pitch = 0.05;
  game.roll = 0.02;
  game._prevGeoCollisionPos = new THREE.Vector3(-8300, 56.5, 4150);
  const gentleTouchPos = new THREE.Vector3(-8300, 56.0, 4150);
  applyOrigin(gentleTouchPos.x, gentleTouchPos.y, gentleTouchPos.z);
  assert.equal(game.getGeoTilesSurfaceHit(gentleTouchPos, quat), null);

  // 8) Inside active runway flatten zone -> skips raw CPU 3D Tiles geometry
  game.gearExtended = false;
  game.activeRunwayZone = { cx: -8300, cz: 4150, halfW: 250, halfL: 1600 };
  game._prevGeoCollisionPos = new THREE.Vector3(-8300, 53.0, 4150);
  assert.equal(game.getGeoTilesSurfaceHit(new THREE.Vector3(-8300, 53.0, 4150), quat), null);
});

test('physics.js uses 3D Tiles surface for ground height and GPWS while guarding against building roof trampoline', () => {
  const sandbox = loadSandbox([
    'web/js/flightsim_core_bundle.js',
    'web/js/tile_engine.js',
    'web/js/terrain_provider.js',
    'web/js/core.js',
    'web/js/physics.js',
  ]);
  const AirplaneGame = vm.runInContext('AirplaneGame', sandbox);
  const game = Object.create(AirplaneGame.prototype);
  game.groundY = 6.84;
  game.isOverAirport = () => false;
  game.planeGroup = { position: new THREE.Vector3(-8300, 60, 4100), rotation: { z: 0 } };
  game.terrainProvider = {
    isReady: () => true,
    isWater: () => false,
    getHeight: () => 18.73,
    getNormal: () => ({ x: 0, y: 1, z: 0 }),
  };

  // Visual 3D Tiles ground at Y = 52m -> physics getGroundHeight must return 52 - 2.12 = 49.88m (not 18.73m!)
  game._geoTilesSurfaceCache = {
    valid: true,
    x: -8300,
    z: 4100,
    surfaceY: 52.0,
    normalX: 0,
    normalY: 1,
    normalZ: 0,
    isBelowSurface: false,
  };
  const env = game.buildFlight3dEnvironment();
  assert.ok(Math.abs(env.getGroundHeight(-8300, 4100) - (52.0 - 2.12)) < 1e-6);

  // checkGPWS uses visual 3D Tiles surface (52m -> refY 56.72m) so diving at Y=62m (only ~5m above visual ground) triggers PULL_UP
  const gpwsAlerts = [];
  game.isPlaying = true;
  game.isDestroyed = false;
  game.isOnGround = false;
  game.gearExtended = false;
  game.speed = 0.85;
  game.throttle = 0.6;
  game.verticalSpeed = -18;
  game.planeGroup.position.set(-8300, 62, 4100);
  game.velocity = new THREE.Vector3(0, -18, -80);
  game._flightWarningsCore = new sandbox.FlightSimCore.FlightWarningsCore('B738');
  game.triggerGPWS = (type, text) => gpwsAlerts.push({ type, text });
  game.clearGPWS = () => {};
  game.speakGPWS = () => {};
  game.playGPWSWhoopSiren = () => {};
  game.playCautionChime = () => {};
  game.checkGPWS(0.1);
  assert.ok(gpwsAlerts.some(a => a.type === 'PULL_UP'), 'Expected PULL_UP near visual 3D Tiles surface');

  // Trampoline guard: if aircraft clips into side of a 190m skyscraper at Y=80m (isBelowSurface=true),
  // physics ground height must NOT jump to 190m and catapult the aircraft upward.
  game.planeGroup.position.set(-8300, 80, 4050);
  game._geoTilesSurfaceCache = {
    valid: true,
    x: -8300,
    z: 4050,
    surfaceY: 190.0,
    normalX: 0,
    normalY: 1,
    normalZ: 0,
    isBelowSurface: true,
  };
  assert.ok(Math.abs(env.getGroundHeight(-8300, 4050) - 18.73) < 1e-6);
});

test('frustum-culled tile beneath aircraft never teleports ground upward to uncalibrated DEM (Haneda MD500 airborne crash regression)', () => {
  const sandbox = loadSandbox([
    'web/js/flightsim_core_bundle.js',
    'web/js/tile_engine.js',
    'web/js/terrain_provider.js',
    'web/js/ground_surface.js',
    'web/js/core.js',
    'web/js/environment.js',
    'web/js/physics.js',
    'web/js/effects.js',
  ]);
  const AirplaneGame = vm.runInContext('AirplaneGame', sandbox);
  const game = Object.create(AirplaneGame.prototype);

  const scene = new THREE.Scene();
  const tilesGroup = new THREE.Group();
  scene.add(tilesGroup);

  // Adjacent visible 3D Tile tarmac strip 12m ahead (-Z) at Y = -6.0m, with a hole directly at (1311, 317)
  // simulating 3d-tiles-renderer frustum-culling the tile directly underneath a pitched-up helicopter.
  const nearbyTarmac = new THREE.Mesh(
    new THREE.PlaneGeometry(80, 40),
    new THREE.MeshBasicMaterial()
  );
  nearbyTarmac.rotation.x = -Math.PI / 2;
  nearbyTarmac.position.set(1311, -6.0, 290); // covers z in [270, 310], misses z = 317 directly, hits at z = 305 (-12m)
  tilesGroup.add(nearbyTarmac);

  // Nearby terminal building roof 12m to the right (+X) at Y = +18.0m — ring fallback must pick ground (-6m), NOT roof (+18m)!
  const terminalRoof = new THREE.Mesh(
    new THREE.BoxGeometry(20, 24, 20),
    new THREE.MeshBasicMaterial()
  );
  terminalRoof.position.set(1330, 6.0, 317); // x in [1320, 1340], top at Y = +18.0m
  tilesGroup.add(terminalRoof);

  const applyOrigin = (px, py, pz) => {
    scene.position.set(-px, -py, -pz);
    scene.updateMatrixWorld(true);
  };

  game.scene = scene;
  game._geoTilesGroup = tilesGroup;
  game.geoLayer = { active: true };
  game.geoAnchor = { lat: 35.5528, lon: 139.79584, headingDeg: 150, height: 45.47876 };
  game.defaultGeoAnchor = { lat: 35.165199, lon: 128.938995, headingDeg: 353.9, height: 33.25 };
  game.groundY = 6.84;
  game.isOverAirport = () => false;
  // Haneda Terrarium DEM reads +8.82m (and +14.72m on nearby terminal DSM spike) relative to 0m coastal datum
  let demHeight = 8.82326586438886;
  game.terrainProvider = {
    isReady: () => true,
    isWater: () => false,
    getHeight: () => demHeight,
    getNormal: () => ({ x: 0, y: 1, z: 0 }),
  };
  game.planeGroup = {
    position: new THREE.Vector3(1311.04, 12.53, 317.39),
    quaternion: new THREE.Quaternion(),
  };

  // 1) Center ray at (1311.04, 317.39) misses frustum-culled tile -> fallback ring hits nearby tarmac at -6.0m (NOT +18m roof!)
  applyOrigin(1311.04, 12.53, 317.39);
  const surf = game.sampleGeoTilesSurface(1311.04, 12.53, 317.39);
  assert.ok(surf && surf.valid, 'Fallback ring must recover nearby visual tarmac surface');
  assert.ok(Math.abs(surf.surfaceY - (-6.0)) < 1e-3, `Expected visual tarmac -6.0m, got ${surf.surfaceY}`);
  assert.equal(surf.isBelowSurface, false, 'Fallback ring must never mark aircraft as underground');
  assert.ok(Math.abs(game.getHelicopterGroundSurfaceY(1311.04, 317.39) - (-6.0)) < 1e-3);

  // Verify no phantom rotor strike at Y = 12.53m with pitch +14.1 deg, roll +27.3 deg
  const euler = new THREE.Euler(14.11 * Math.PI / 180, -32.4 * Math.PI / 180, 27.26 * Math.PI / 180, 'YXZ');
  const q = new THREE.Quaternion().setFromEuler(euler);
  const strike = sandbox.FlightSimCore.detectRotorStrike(
    { position: [1311.04, 12.53, 317.39], quaternion: [q.x, q.y, q.z, q.w], agl: 17.15 },
    (x, z) => game.getHelicopterGroundSurfaceY(x, z),
    sandbox.FlightSimCore.MD500_SPECS
  );
  assert.equal(strike, null, 'Airborne helicopter 18m above tarmac must NOT trigger rotor strike');

  // 2) Steep climb where ALL visible tiles leave frustum -> recent cache stays valid within 80m
  tilesGroup.visible = false;
  const miss = game.sampleGeoTilesSurface(1311.04, 15.0, 330.0);
  assert.equal(miss, null, 'Transient miss returns null so penetration guard cannot false-fire');
  assert.equal(game._geoTilesSurfaceCache.valid, true, 'Recent visual surface cache must be preserved across transient miss');
  assert.ok(Math.abs(game.getHelicopterGroundSurfaceY(1311.04, 330.0) - (-6.0)) < 1e-3);

  // 3) Even after flying >120m away with no visible tiles, calibrated demBias keeps DEM fallback aligned (~ -6.0m, NOT +10.94m!)
  game.planeGroup.position.set(1311.04, 12.53, 500.0);
  applyOrigin(1311.04, 12.53, 500.0);
  game.sampleGeoTilesSurface(1311.04, 12.53, 500.0);
  assert.equal(game._geoTilesSurfaceCache.valid, false, 'Stale cache >120m away expires');
  const fallbackHeliY = game.getHelicopterGroundSurfaceY(1311.04, 500.0);
  assert.ok(Math.abs(fallbackHeliY - (-6.0)) < 0.2, `Expected calibrated DEM fallback ~ -6.0m, got ${fallbackHeliY}`);
  const env = game.buildFlight3dEnvironment();
  assert.ok(Math.abs(env.getGroundHeight(1311.04, 500.0) - (-6.0 - 2.12)) < 0.2, 'Fixed-wing DEM fallback must also respect calibrated demBias');
  assert.ok(Math.abs(game.getSurfaceUnderPlane(1311.04, 500.0).surfaceY - (-6.0)) < 0.2);

  // 4) SRTM terminal DSM spike (+14.72m) must NOT trigger phantom mountain collision in getTerrainColliderHit
  demHeight = 14.72;
  assert.equal(game.getTerrainColliderHit(1000, 12.53, 200), null, 'Calibrated DEM spike over flat Haneda tarmac must not trigger mountain collision');

  // 5) Flying directly over a tall building rooftop (+18m) must NOT corrupt demBias upward
  tilesGroup.visible = true;
  demHeight = 8.82326586438886;
  const biasBefore = game._geoTilesSurfaceCache.demBias;
  applyOrigin(1330, 30, 317);
  const roofSurf = game.sampleGeoTilesSurface(1330, 30, 317);
  assert.ok(roofSurf && Math.abs(roofSurf.surfaceY - 18.0) < 1e-2);
  assert.equal(game._geoTilesSurfaceCache.demBias, biasBefore, 'Rooftop hit above DEM must not shift demBias upward');
});

test('getGeoTilesSurfaceHit rejects implausible sky-tile hits far above DEM water/land during cruise', () => {
  const sandbox = loadSandbox([
    'web/js/flightsim_core_bundle.js',
    'web/js/geodesy.js',
    'web/js/ground_surface.js',
    'web/js/core.js',
    'web/js/environment.js',
    'web/js/effects.js',
  ]);
  const AirplaneGame = vm.runInContext('AirplaneGame', sandbox);
  const game = Object.create(AirplaneGame.prototype);

  const scene = new THREE.Scene();
  const tilesGroup = new THREE.Group();
  // Reproduce the Penang problem report: stray 3D tile surface at sim Y = 1135.82m above water DEM (-0.49m)
  const strayTile = new THREE.Mesh(
    new THREE.BoxGeometry(200, 4, 200),
    new THREE.MeshBasicMaterial()
  );
  strayTile.position.set(0, 1135.82 - 2, -131.15);
  tilesGroup.add(strayTile);
  scene.add(tilesGroup);

  game.scene = scene;
  game.geoLayer = { stats: { tiles: 1 } };
  game._geoTilesGroup = tilesGroup;
  game.currentPlaneType = 'amphibian';
  game.gearExtended = false;
  game.isOnGround = false;
  game.isBellySliding = false;
  game.speed = 72.05 / 77.777;
  game.isDefaultGeoAnchor = () => false;
  game.terrainProvider = {
    isReady: () => true,
    isWater: () => true,
    getHeight: () => -0.49,
  };

  const pos = new THREE.Vector3(-0.32, 1109.22, -131.15);
  const quat = new THREE.Quaternion();
  game.planeGroup = { position: pos, quaternion: quat };
  game.scene.position.set(-pos.x, -pos.y, -pos.z);
  game.scene.updateMatrixWorld(true);
  game._prevGeoCollisionPos = new THREE.Vector3(-0.32, 1108.15, -120.0);

  const hit = game.getGeoTilesSurfaceHit(pos, quat);
  assert.equal(hit, null, 'Must ignore implausible 3D tile hit >250m above water DEM');
});
