import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loadProblemReportEnv() {
  const storage = new Map([
    ['flight3d.renderQuality', 'high'],
    ['flight3d.aircraft', 'a320'],
    ['flight3d_client_id', 'secret-client-id'],
    ['ph_phc_token_posthog', 'secret-posthog'],
    ['flight3d.bookmarks.v1', '[{"name":"home"}]'],
    ['hajun-airline-skin', 'korean-air'],
  ]);

  class AirplaneGame {}
  const listeners = new Map();
  const sandbox = {
    AirplaneGame,
    window: null,
    globalThis: null,
    location: { href: 'https://stlim0727.github.io/hajun3d/' },
    navigator: { userAgent: 'TestAgent', platform: 'Linux', language: 'ko-KR', onLine: true },
    screen: { width: 384, height: 832 },
    innerWidth: 384,
    innerHeight: 646,
    devicePixelRatio: 2,
    performance: { memory: { usedJSHeapSize: 100, totalJSHeapSize: 200, jsHeapSizeLimit: 300 } },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      key: (i) => Array.from(storage.keys())[i],
      get length() { return storage.size; },
    },
    document: {
      querySelectorAll: () => [],
      querySelector: () => null,
      createElement: () => ({ click: () => {}, style: {}, appendChild: () => {} }),
      body: { appendChild: () => {}, removeChild: () => {} },
    },
    URL: {
      createObjectURL: () => 'blob:test',
      revokeObjectURL: () => {},
    },
    Blob: class MockBlob {
      constructor(parts) { this.parts = parts; }
    },
    TextEncoder,
    TextDecoder,
    DOMException: globalThis.DOMException || Error,
    atob: globalThis.atob,
    Uint8Array,
    Uint32Array,
    DataView,
    setTimeout: () => 0,
    console: { log: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    addEventListener: (name, fn) => listeners.set(name, fn),
    Math,
  };
  // Make Object.keys(localStorage) return our test keys
  for (const key of storage.keys()) {
    Object.defineProperty(sandbox.localStorage, key, { enumerable: true, value: storage.get(key) });
  }
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync('web/js/three_core_bundle.js', 'utf8'), sandbox);
  vm.runInContext(readFileSync('web/js/problem_report.js', 'utf8'), sandbox);
  return sandbox;
}

test('collectProblemReportData includes camera, render origin, attitude, tilesStats, rendererInfo, and safe settings', () => {
  const sandbox = loadProblemReportEnv();
  const { AirplaneGame, THREE, HajunGeoTiles } = sandbox;
  const game = new AirplaneGame();

  const scene = new THREE.Scene();
  scene.position.set(-160, -145, 1359);
  const camera = new THREE.PerspectiveCamera(72, 384 / 646, 1.2, 70000);
  camera.position.set(0, 2.5, 49.4);
  camera.rotation.set(0.05, 0, 0);
  camera.updateMatrixWorld();

  const renderer = {
    getPixelRatio: () => 1.5,
    getDrawingBufferSize: (v) => v.set(384, 646),
    getSize: (v) => v.set(384, 646),
    getContext: () => null,
    info: {
      render: { calls: 42, triangles: 12345, lines: 0, points: 0 },
      memory: { geometries: 18, textures: 9 },
      programs: [{}, {}],
    },
  };

  game.scene = scene;
  game.camera = camera;
  game.renderer = renderer;
  game.geoAnchor = { lat: 35.165, lon: 128.939, headingDeg: 353.9, height: 33.25 };
  game.renderOrigin = new THREE.Vector3(160, 145, -1359);
  game.planeGroup = new THREE.Group();
  game.planeGroup.position.set(160, 145, -1359);
  game.planeGroup.rotation.set(10 * Math.PI / 180, 0, -5 * Math.PI / 180);
  game.groundY = 6.84;
  game.speed = 1.35;
  game.velocity = new THREE.Vector3(0, 14, -106);
  game.jejuAirportGroup = { visible: false };
  game.terrainGroup = { visible: true };

  game.geoLayer = HajunGeoTiles.create({
    ionToken: 'test-token',
    lat: 35.165,
    lon: 128.939,
    height: 33.25,
    azimuth: 173.9,
    simAnchor: { x: 160, y: 0, z: 1600 },
    nearAnchorMaxDepth: 17,
    scene,
    camera,
    renderer,
  });

  const report = JSON.parse(JSON.stringify(game.collectProblemReportData()));

  assert.deepEqual(report.geo.renderOrigin, { x: 160, y: 145, z: -1359 });
  assert.deepEqual(report.geo.scenePosition, { x: -160, y: -145, z: 1359 });
  assert.deepEqual(report.geo.camera.position, { x: 0, y: 2.5, z: 49.4 });
  assert.deepEqual(report.geo.camera.matrixWorldPosition, { x: 0, y: 2.5, z: 49.4 });
  assert.equal(report.geo.camera.fov, 72);
  assert.ok(report.geo.geoTilesDebug.tilesStats, 'geoTilesDebug.tilesStats should be present');
  assert.equal(report.geo.geoTilesDebug.errorTarget, 16);

  assert.equal(report.flight.pitchDeg, 10);
  assert.equal(report.flight.rollDeg, -5);
  assert.equal(report.flight.headingDeg, 353.9);
  assert.equal(report.flight.altitudeM, 145);
  assert.equal(report.flight.aglM, 138.16);
  assert.equal(report.flight.iasKmh, 378);

  assert.equal(report.environment.rendererInfo.calls, 42);
  assert.equal(report.environment.rendererInfo.triangles, 12345);
  assert.equal(report.environment.rendererInfo.programs, 2);
  assert.equal(report.environment.rendererInfo.pixelRatio, 1.5);

  assert.equal(report.environment.settings['flight3d.renderQuality'], 'high');
  assert.equal(report.environment.settings['hajun-airline-skin'], 'korean-air');
  assert.equal(report.environment.settings['flight3d_client_id'], undefined);
  assert.equal(report.environment.settings['ph_phc_token_posthog'], undefined);
  assert.equal(report.environment.settings['flight3d.bookmarks.v1'], undefined);
  assert.ok(!report.environment.localStorageKeys.includes('flight3d_client_id'));
  assert.ok(!report.environment.localStorageKeys.includes('ph_phc_token_posthog'));
  assert.deepEqual(report.environment.sceneVisibility, {
    jejuAirportGroup: false,
    terrainGroup: true,
    GeoFallbackGround: true,
    GeoFallbackWater: true,
  });

  game.geoLayer.dispose();
});

test('downloadProblemReport captures screenshot before serializing ui-layout.json so UI rects are non-empty', () => {
  const sandbox = loadProblemReportEnv();
  const { AirplaneGame } = sandbox;
  const game = new AirplaneGame();

  const callOrder = [];
  let capturedArchive = null;
  sandbox.Blob = class CaptureBlob {
    constructor(parts) { capturedArchive = parts[0]; }
  };

  game.showPopup = () => {};
  game.collectProblemReportData = function () {
    callOrder.push('collect');
    return { geo: {}, flight: {}, environment: {}, logs: [] };
  };
  game.captureProblemScreenshot = function () {
    callOrder.push('screenshot');
    this._lastCapturedUIRects = [{ id: 'hud-test', left: 10, top: 20, width: 100, height: 40, text: 'HDG 354' }];
    return 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
  };

  const result = game.downloadProblemReport();
  assert.ok(result && result.screenshot);
  assert.deepEqual(callOrder, ['collect', 'screenshot']);

  const zipText = Buffer.from(capturedArchive).toString('utf8');
  assert.ok(zipText.includes('"id": "hud-test"'), 'ui-layout.json in ZIP must include freshly captured UI rects');
  assert.ok(zipText.includes('screenshot.webp'), 'ZIP should store WebP screenshot when supported');
  assert.ok(!zipText.includes('geo.txt'), 'ZIP should not duplicate report.json into geo.txt');
});

test('collectProblemReportData includes loading diagnostics and sanitizes secret query parameters from resource URLs', () => {
  const sandbox = loadProblemReportEnv();
  const { AirplaneGame, THREE } = sandbox;
  sandbox.performance.now = () => 4321.567;
  sandbox.performance.getEntriesByType = (type) => {
    if (type === 'navigation') {
      return [{
        type: 'navigate',
        nextHopProtocol: 'h2',
        transferSize: 22000,
        encodedBodySize: 21500,
        decodedBodySize: 94000,
        redirectStart: 0,
        redirectEnd: 0,
        domainLookupStart: 5,
        domainLookupEnd: 20,
        connectStart: 20,
        connectEnd: 65,
        secureConnectionStart: 40,
        requestStart: 65,
        responseStart: 140,
        responseEnd: 190,
        domInteractive: 820,
        domContentLoadedEventStart: 840,
        domContentLoadedEventEnd: 850,
        domComplete: 1500,
        loadEventStart: 1510,
        loadEventEnd: 1525,
        duration: 1525
      }];
    }
    if (type === 'paint') {
      return [
        { name: 'first-paint', startTime: 310.2 },
        { name: 'first-contentful-paint', startTime: 340.8 }
      ];
    }
    if (type === 'resource') {
      return [
        {
          name: 'https://stlim0727.github.io/hajun3d/models/md500.glb',
          initiatorType: 'fetch',
          nextHopProtocol: 'h2',
          startTime: 400,
          responseStart: 500,
          duration: 1400,
          transferSize: 3877257,
          encodedBodySize: 3877000,
          decodedBodySize: 5947020
        },
        {
          name: 'https://stlim0727.github.io/hajun3d/models/md500.glb',
          initiatorType: 'fetch',
          nextHopProtocol: 'h2',
          startTime: 410,
          responseStart: 520,
          duration: 1350,
          transferSize: 3877257,
          encodedBodySize: 3877000,
          decodedBodySize: 5947020
        },
        {
          name: 'https://tile.googleapis.com/v1/3dtiles/root.json?key=SECRET_API_KEY&session=SECRET_SESS',
          initiatorType: 'fetch',
          nextHopProtocol: 'h2',
          startTime: 450,
          responseStart: 600,
          duration: 220,
          transferSize: 0,
          encodedBodySize: 0,
          decodedBodySize: 0
        }
      ];
    }
    return [];
  };
  sandbox.navigator.connection = { effectiveType: '4g', type: 'cellular', downlink: 12.5, rtt: 50, saveData: false };
  sandbox.__HAJUN_BOOT_PERF__ = {
    headStartMs: 12.3,
    marks: { glbBundleMode: 'ondemand-fetch', firstAircraftMountedMs: 1810.4 },
    stages: { initThreeMs: 42.1, constructorTotalMs: 115.6 },
    glbEvents: [{ key: 'md500', source: 'aircraft-fetch', fetchMs: 1390, bytes: 5947020 }],
    firstFramesMs: [{ atMs: 920, frameMs: 18.2, renderMs: 14.5 }],
    longTaskCount: 1,
    longTaskTotalMs: 88.4,
    longTasks: [{ startMs: 320, durationMs: 88.4, name: 'self' }]
  };

  const game = new AirplaneGame();
  game.airportGroup = new THREE.Group();
  game.airportGroup.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()));
  game.glbBuffers = { md500: new ArrayBuffer(64) };

  const report = JSON.parse(JSON.stringify(game.collectProblemReportData()));

  assert.equal(report.loading.uptimeMs, 4321.57);
  assert.equal(report.loading.network.effectiveType, '4g');
  assert.equal(report.loading.navigation.ttfbMs, 75);
  assert.equal(report.loading.paint['first-contentful-paint'], 340.8);
  assert.equal(report.loading.boot.marks.glbBundleMode, 'ondemand-fetch');
  assert.equal(report.loading.boot.stages.initThreeMs, 42.1);
  assert.equal(report.loading.boot.longTaskCount, 1);
  assert.equal(report.loading.resources.count, 3);
  assert.equal(report.loading.resources.duplicates.length, 1);
  assert.equal(report.loading.resources.duplicates[0].count, 2);
  assert.equal(report.loading.glbBuffersBytes.md500, 64);
  assert.equal(report.loading.sceneBreakdown.airportGroup.meshes, 1);

  const serialized = JSON.stringify(report.loading);
  assert.ok(!serialized.includes('SECRET_API_KEY'), 'API key query param must be stripped from resource URLs');
  assert.ok(!serialized.includes('SECRET_SESS'), 'Session query param must be stripped from resource URLs');
  assert.ok(serialized.includes('https://tile.googleapis.com/v1/3dtiles/root.json'));
});

test('addRunwayVisualDetails batches repetitive markings with InstancedMesh and unpackGLBBundle unpacks lazily', () => {
  const sandbox = loadProblemReportEnv();
  const { THREE } = sandbox;
  function TestAirplaneGame() {}
  sandbox.AirplaneGame = TestAirplaneGame;
  sandbox.document.getElementById = () => null;
  sandbox.document.createElement = () => ({
    width: 0,
    height: 0,
    getContext: () => ({
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 0,
      font: '',
      textAlign: '',
      textBaseline: '',
      fillRect() {},
      strokeRect() {},
      fillText() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      stroke() {},
      createLinearGradient: () => ({ addColorStop() {} })
    })
  });
  sandbox.window.GLB_BUNDLE = {
    a320: Buffer.from('glTF_A320').toString('base64'),
    b747: Buffer.from('glTF_B747').toString('base64')
  };
  vm.runInContext(readFileSync('web/js/airports.js', 'utf8'), sandbox);
  vm.runInContext(readFileSync('web/js/glb_pipeline.js', 'utf8'), sandbox);

  const game = new TestAirplaneGame();
  const runwayGroup = new THREE.Group();
  game.addRunwayVisualDetails(runwayGroup, 160, 0, 4000, new THREE.MeshBasicMaterial());

  let instancedCount = 0;
  let totalMeshes = 0;
  runwayGroup.traverse((obj) => {
    if (obj.isMesh) totalMeshes++;
    if (obj.isInstancedMesh) instancedCount++;
  });
  assert.ok(instancedCount >= 6, `Expected >= 6 InstancedMesh runway batches, got ${instancedCount}`);
  assert.ok(totalMeshes < 40, `Expected < 40 runway meshes after instancing, got ${totalMeshes}`);

  // Lazy per-key bundle unpack decodes only the requested key and frees its base64 string
  game.unpackGLBBundle('a320');
  assert.equal(game.glbBuffers.a320?.byteLength, 9);
  assert.equal(game.glbBuffers.b747, undefined);
  assert.equal(sandbox.window.GLB_BUNDLE.a320, undefined);
  assert.ok(typeof sandbox.window.GLB_BUNDLE.b747 === 'string');

  // loadAllRealGLBModels({ skipAircraft: true }) with active geoLayer at Gimhae skips terrain, gimpo, and aircraft prefetch
  const fetchedUrls = [];
  sandbox.fetch = (url) => {
    fetchedUrls.push(url);
    return Promise.resolve({ ok: false, status: 404 });
  };
  game.glbLoader = { parse: () => {} };
  game.glbBuffers = {};
  sandbox.window.GLB_BUNDLE = undefined;
  game.geoLayer = { stats: { tiles: 0 } };
  game.geoAnchor = { lat: 35.165, lon: 128.939, headingDeg: 353.9, height: 33.25 };
  game.currentPlaneType = 'md500';
  game.loadAllRealGLBModels({ skipAircraft: true });

  assert.ok(!fetchedUrls.some((u) => u.includes('md500')), 'skipAircraft should not double-fetch selected aircraft');
  assert.ok(!fetchedUrls.some((u) => u.includes('atr72')), 'startup must not eagerly prefetch unused aircraft');
  assert.ok(!fetchedUrls.some((u) => u.includes('terrain')), 'startup with 3D Tiles should skip hidden terrain.glb');
  assert.ok(!fetchedUrls.some((u) => u.includes('gimpo_airport')), 'startup at Gimhae should defer distant gimpo_airport.glb');
});
