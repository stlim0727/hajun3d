import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loadTiles() {
  const sandbox = {
    window: {},
    document: {
      createElement: () => ({ style: {}, appendChild: () => {} }),
    },
    location: { protocol: 'https:', hostname: 'stlim0727.github.io' },
    DOMException: globalThis.DOMException || Error,
    TextDecoder: globalThis.TextDecoder,
    TextEncoder: globalThis.TextEncoder,
    URL: globalThis.URL,
    fetch: () => Promise.resolve({ ok: false, status: 404, json: async () => ({}) }),
    console,
    Math,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync('web/js/three_core_bundle.js', 'utf8'), sandbox);
  return { HajunGeoTiles: sandbox.HajunGeoTiles, THREE: sandbox.THREE };
}

test('HajunGeoTiles creates neutral ground and ocean planes at worldAnchor and disposes them cleanly', () => {
  const { HajunGeoTiles, THREE } = loadTiles();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const renderer = {
    getPixelRatio: () => 1,
    getDrawingBufferSize: (v) => v.set(384, 646),
    getSize: (v) => v.set(384, 646),
  };

  const worldAnchor = { x: 160, y: 0, z: 1600 };
  const renderAnchor = { x: 160 - 100, y: 0, z: 1600 - 500 };
  const layer = HajunGeoTiles.create({
    ionToken: 'test-token',
    lat: 35.165199,
    lon: 128.938995,
    height: 33.25,
    azimuth: 173.9,
    simAnchor: worldAnchor,
    worldAnchor,
    simAnchorRender: renderAnchor,
    nearAnchorMaxDepth: 17,
    scene,
    camera,
    renderer,
  });

  assert.ok(layer, 'Layer should be created');

  const fallbackGround = scene.getObjectByName('GeoFallbackGround');
  assert.ok(fallbackGround, 'GeoFallbackGround must be added to scene');
  assert.equal(fallbackGround.position.x, 160);
  assert.equal(fallbackGround.position.y, -2.0);
  assert.equal(fallbackGround.position.z, 1600);
  assert.equal(fallbackGround.material.polygonOffset, true);

  const fallbackWater = scene.getObjectByName('GeoFallbackWater');
  assert.ok(fallbackWater, 'GeoFallbackWater must be added to scene');
  assert.equal(fallbackWater.position.x, 160);
  assert.equal(fallbackWater.position.y, -3.5);
  assert.equal(fallbackWater.position.z, 1600);

  // Verification of dispose
  layer.dispose();
  assert.equal(scene.getObjectByName('GeoFallbackGround'), undefined);
  assert.equal(scene.getObjectByName('GeoFallbackWater'), undefined);
});

test('HajunGeoTiles update compares camera against render-frame anchors without drift', () => {
  const { HajunGeoTiles, THREE } = loadTiles();
  const scene = new THREE.Scene();
  scene.position.set(-500, 0, 1000); // scene shifted by -renderOrigin
  const camera = new THREE.PerspectiveCamera();
  const renderer = {
    getPixelRatio: () => 1,
    getDrawingBufferSize: (v) => v.set(384, 646),
    getSize: (v) => v.set(384, 646),
  };

  const worldAnchor = { x: 160, y: 0, z: 1600 };
  const renderAnchor = { x: 160 - 500, y: 0, z: 1600 + 1000 };
  const layer = HajunGeoTiles.create({
    ionToken: 'test-token',
    lat: 35.165199,
    lon: 128.938995,
    height: 33.25,
    azimuth: 173.9,
    simAnchor: worldAnchor,
    worldAnchor,
    simAnchorRender: renderAnchor,
    nearAnchorMaxDepth: 17,
    scene,
    camera,
    renderer,
  });

  // When camera is close to anchor in render frame
  camera.position.set(renderAnchor.x + 10, 50, renderAnchor.z + 10);
  layer.update();
  assert.equal(layer.debug().maxDepth, 17, 'maxDepth should be 17 when near anchor in render frame');

  // When camera moves far away
  camera.position.set(renderAnchor.x + 20000, 50, renderAnchor.z + 20000);
  layer.update();
  assert.equal(layer.debug().maxDepth, 0, 'maxDepth should be 0 when far from anchor');

  layer.dispose();
});

test('three_core_bundle embeds a single unified Three.js instance with no duplicate three.core.js', () => {
  const bundleSrc = readFileSync('web/js/three_core_bundle.js', 'utf8');
  const coreMatches = bundleSrc.match(/\/\/ .*three\/build\/three\.core\.js/g) || [];
  assert.equal(coreMatches.length, 1, `Expected exactly 1 three.core.js in bundle, found ${coreMatches.length}: ${coreMatches.join(', ')}`);
  assert.ok(!bundleSrc.includes('var REVISION2 ='), 'Bundle must not contain duplicate Three.js REVISION2');
});

test('HajunGeoTiles.update refreshes scene and camera world matrices after floating-origin shift following camera.lookAt', () => {
  const { HajunGeoTiles, THREE } = loadTiles();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(72, 384 / 646, 1.2, 70000);
  const renderer = {
    getPixelRatio: () => 1,
    getDrawingBufferSize: (v) => v.set(384, 646),
    getSize: (v) => v.set(384, 646),
  };

  const worldAnchor = { x: 160, y: 0, z: 1600 };
  const layer = HajunGeoTiles.create({
    ionToken: 'test-token',
    lat: 35.165199,
    lon: 128.938995,
    height: 33.25,
    azimuth: 173.9,
    simAnchor: worldAnchor,
    worldAnchor,
    nearAnchorMaxDepth: 17,
    scene,
    camera,
    renderer,
  });

  // Simulate updateCameraFromPhysics() calling camera.lookAt() in world space,
  // which bakes world-space position into camera.matrixWorld / matrixWorldInverse.
  camera.position.set(160, 111.5, -1061);
  camera.lookAt(160, 113.5, -1150);
  assert.equal(Math.round(camera.matrixWorld.elements[14]), -1061);

  // Simulate applyFloatingOrigin() shifting scene and camera into render space.
  scene.position.set(-160, -109, 1110);
  camera.position.set(0, 2.5, 49);

  // layer.update() must refresh world matrices before TilesRenderer traversal.
  layer.update();

  assert.ok(Math.abs(camera.matrixWorld.elements[12] - 0) < 1e-6);
  assert.ok(Math.abs(camera.matrixWorld.elements[13] - 2.5) < 1e-6);
  assert.ok(Math.abs(camera.matrixWorld.elements[14] - 49) < 1e-6);

  const tilesGroup = scene.children.find((c) => c && c.isTilesGroup);
  assert.ok(tilesGroup, 'TilesGroup should be in scene');
  assert.ok(Math.abs(tilesGroup.matrixWorld.elements[14] - 1110) < 1e-6);

  const coreSrc = readFileSync('web/js/core.js', 'utf8');
  const applyStart = coreSrc.indexOf('applyFloatingOrigin() {');
  const applySlice = coreSrc.slice(applyStart, applyStart + 2400);
  assert.ok(applySlice.includes('this.scene.updateMatrixWorld()'), 'applyFloatingOrigin must refresh scene.matrixWorld');
  assert.ok(applySlice.includes('this.camera.updateMatrixWorld()'), 'applyFloatingOrigin must refresh camera.matrixWorld');

  layer.dispose();
});

test('HajunGeoTiles prunes 404 child subtrees so loaded parent tiles stay visible instead of opening holes', () => {
  const { HajunGeoTiles, THREE } = loadTiles();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 1.2, 70000);
  const renderer = {
    getPixelRatio: () => 1,
    getDrawingBufferSize: (v) => v.set(640, 480),
    getSize: (v) => v.set(640, 480),
  };

  const layer = HajunGeoTiles.create({
    ionToken: 'test-token',
    lat: 35.165199,
    lon: 128.938995,
    height: 33.25,
    azimuth: 173.9,
    simAnchor: { x: 160, y: 0, z: 1600 },
    nearAnchorMaxDepth: 0,
    scene,
    camera,
    renderer,
  });

  const tilesGroup = scene.children.find((c) => c && c.isTilesGroup);
  const tiles = tilesGroup && tilesGroup.tilesRenderer;
  assert.ok(tiles, 'TilesRenderer should be accessible via TilesGroup');

  // Build a mock parent tile (depth 17, loaded renderable mesh) with two child tiles,
  // where one child fails with HTTP 404 (matching Google 3D Tiles over Korea).
  const parentTile = {
    refine: 'REPLACE',
    geometricError: 120,
    internal: { hasRenderableContent: true, loadingState: 4 },
    traversal: { allChildrenLoaded: true, allChildrenReady: true, visible: false, active: false },
    children: [],
    parent: null,
  };
  const missingChild = {
    refine: 'REPLACE',
    geometricError: 40,
    internal: { hasRenderableContent: true, loadingState: -1 },
    traversal: { used: true, usedLastFrame: true, visible: false, active: false },
    children: [],
    parent: parentTile,
  };
  const siblingChild = {
    refine: 'REPLACE',
    geometricError: 40,
    internal: { hasRenderableContent: true, loadingState: 4 },
    traversal: { used: true, usedLastFrame: true, visible: false, active: false },
    children: [],
    parent: parentTile,
  };
  parentTile.children.push(missingChild, siblingChild);

  // Non-404 transient error must NOT permanently prune the parent's children.
  tiles.dispatchEvent({
    type: 'load-error',
    tile: missingChild,
    error: new Error('Failed to load model with error code 503'),
    url: '/v1/3dtiles/transient.glb',
  });
  assert.equal(parentTile.children.length, 2);
  assert.equal(parentTile.geometricError, 120);

  // HTTP 404 must prune the broken child subtree and turn the loaded parent into a leaf.
  tiles.dispatchEvent({
    type: 'load-error',
    tile: missingChild,
    error: new Error('Failed to load model with error code 404'),
    url: '/v1/3dtiles/missing.glb',
  });
  assert.equal(parentTile.children.length, 0);
  assert.equal(parentTile.geometricError, 0);
  assert.equal(parentTile.traversal.allChildrenLoaded, false);
  assert.equal(layer.stats.errors, 2);

  layer.dispose();
});

test('HajunGeoTiles omits TilesFadePlugin and forwards load-model scenes to onLoadModel before first draw', () => {
  const { HajunGeoTiles, THREE } = loadTiles();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 1.2, 70000);
  const renderer = {
    capabilities: { getMaxAnisotropy: () => 8 },
    getSize: (target) => target.set(1280, 720),
    getPixelRatio: () => 1,
  };
  const seen = [];

  const layer = HajunGeoTiles.create({
    ionToken: 'test-token',
    lat: 34.1642,
    lon: 77.58481,
    height: 3475.2,
    simAnchor: { x: 160, y: 0, z: 1600 },
    onLoadModel: (modelScene) => seen.push(modelScene),
    scene,
    camera,
    renderer,
  });

  const tilesGroup = scene.children.find((c) => c && c.isTilesGroup);
  const tiles = tilesGroup && tilesGroup.tilesRenderer;
  assert.ok(tiles, 'TilesRenderer should be accessible via TilesGroup');
  assert.equal(
    tiles.getPluginByName('FADE_TILES_PLUGIN'),
    null,
    'TilesFadePlugin causes Bayer dither Z-fighting and FEATURE_FADE shader recompiles during flight'
  );

  const mockTileScene = { traverse() {} };
  tiles.dispatchEvent({ type: 'load-model', scene: mockTileScene, tile: {} });
  assert.equal(seen.length, 1);
  assert.equal(seen[0], mockTileScene);

  layer.dispose();
});

test('patchGeoTileObject upgrades unlit MeshBasicMaterial tiles to shadow-receiving Lambert shaders', () => {
  const { THREE } = loadTiles();
  const sandbox = {
    THREE,
    window: { innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1, addEventListener() {} },
    document: { getElementById: () => null, createElement: () => ({ style: {}, appendChild() {} }) },
    localStorage: { getItem: () => null, setItem() {} },
    performance: { now: () => 0 },
    console,
    Math,
  };
  sandbox.window.THREE = THREE;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync('web/js/core.js', 'utf8'), sandbox);

  const AirplaneGame = vm.runInContext('AirplaneGame', sandbox);
  const game = Object.create(AirplaneGame.prototype);
  game.timeOfDay = 'day';

  const tex = { isTexture: true };
  const basicMat = new THREE.MeshBasicMaterial({ map: tex, color: 0xffffff });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), basicMat);
  const group = new THREE.Group();
  group.add(mesh);

  game.patchGeoTileObject(group);

  assert.equal(mesh.receiveShadow, true, '3D Tile mesh must receive shadows');
  assert.equal(mesh.material.isMeshLambertMaterial, true, 'MeshBasicMaterial must upgrade to MeshLambertMaterial');
  assert.equal(mesh.material.map, tex, 'Original tile texture map must be preserved');
  assert.equal(mesh.material.userData._geoFlattenPatched, true);
  assert.equal(mesh.material.customProgramCacheKey(), 'hajun-geo-tile-shadow-v1');

  const shader = {
    uniforms: {},
    vertexShader: '#include <project_vertex>\n#include <worldpos_vertex>\n',
    fragmentShader: '#include <shadowmap_pars_fragment>\nvec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;\n#include <fog_fragment>\n',
  };
  mesh.material.onBeforeCompile(shader, {});

  assert.ok(shader.vertexShader.includes('vec4 worldPosition = wpGeoFlat;'), 'Shadow coords must use flattened world position');
  assert.ok(shader.fragmentShader.includes('#include <shadowmask_pars_fragment>'), 'Fragment shader must include shadowmask chunk');
  assert.ok(shader.fragmentShader.includes('getShadowMask()'), 'Fragment shader must modulate tile brightness by getShadowMask()');
  assert.ok(shader.uniforms.uGeoShadowStrength, 'Shadow strength uniform must be bound');
  assert.ok(shader.uniforms.uGeoShadowStrength.value > 0, 'Daytime shadow strength must be positive');

  // Night mode disables sun shadow darkening on unlit photogrammetry
  game.timeOfDay = 'night';
  game.syncGeoFallbackLighting();
  assert.equal(shader.uniforms.uGeoShadowStrength.value, 0);
});

test('HajunGeoTiles activates lightweight nadir ground probe camera at low altitude and removes it in cruise or on dispose', () => {
  const { HajunGeoTiles, THREE } = loadTiles();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const renderer = {
    getPixelRatio: () => 1,
    getDrawingBufferSize: (v) => v.set(384, 646),
    getSize: (v) => v.set(384, 646),
  };

  const layer = HajunGeoTiles.create({
    ionToken: 'test-token',
    lat: 35.5528,
    lon: 139.79584,
    height: 45.48,
    azimuth: 330,
    simAnchor: { x: 0, y: 0, z: 0 },
    scene,
    camera,
    renderer,
  });

  assert.equal(layer.debug().nadirProbeActive, false);
  layer.update({ enableNadirProbe: true });
  assert.equal(layer.debug().nadirProbeActive, true);
  layer.update({ enableNadirProbe: false });
  assert.equal(layer.debug().nadirProbeActive, false);
  layer.update({ enableNadirProbe: true });
  assert.equal(layer.debug().nadirProbeActive, true);
  layer.dispose();
  assert.equal(layer.debug().nadirProbeActive, false);
});
