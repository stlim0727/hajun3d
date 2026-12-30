import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function createMockThree() {
  class Vector3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { return this.set(v.x, v.y, v.z); }
    clone() { return new Vector3(this.x, this.y, this.z); }
  }
  class Quaternion {
    setFromAxisAngle() { return this; }
    copy() { return this; }
    multiply() { return this; }
  }
  class Group {
    constructor() {
      this.name = '';
      this.children = [];
      this.position = new Vector3();
      this.quaternion = new Quaternion();
      this.visible = true;
    }
    add(child) { this.children.push(child); }
    remove(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
    }
    updateMatrixWorld() {}
    traverse(fn) {
      fn(this);
      for (const c of this.children) {
        if (typeof c.traverse === 'function') c.traverse(fn);
        else fn(c);
      }
    }
  }
  class SphereGeometry {}
  class MeshBasicMaterial {}
  class Mesh {
    constructor(g, m) {
      this.geometry = g;
      this.material = m;
      this.isMesh = true;
      this.position = new Vector3();
      this.rotation = new Vector3();
      this.children = [];
    }
    traverse(fn) { fn(this); }
  }
  class GLTFLoader {}
  return { Vector3, Quaternion, Group, SphereGeometry, MeshBasicMaterial, Mesh, GLTFLoader };
}

function createRuntime({ fetchImpl, parseImpl } = {}) {
  const THREE = createMockThree();
  const planeNameEl = { textContent: '' };
  const sandbox = {
    THREE,
    AirplaneGame: { prototype: {} },
    console,
    Math,
    Number,
    String,
    Boolean,
    Object,
    Array,
    Promise,
    ArrayBuffer,
    fetch: fetchImpl,
    document: {
      querySelectorAll: () => [],
      getElementById: (id) => (id === 'plane-name-text' ? planeNameEl : null)
    },
    window: {
      GEO_SIM_ANCHOR: { x: 160, z: 0 }
    },
    FlightSimCore: {
      MD500_CONFIG: {
        id: 'MD500',
        name: 'MD 500',
        controls: { type: 'helicopter' },
        model: { urlPath: 'models/md500.glb', mainRotorNode: 'MainRotor', tailRotorNode: 'TailRotor' }
      },
      MD500_SPECS: { skidBottomY: -1.378, rotorNominalRpm: 492, tailRotorNominalRpm: 2952, rotorBlades: 5, rotorRadiusM: 4.02, rotorMastHeightM: 1.55 }
    }
  };
  sandbox.globalThis = sandbox;
  sandbox.window.FlightSimCore = sandbox.FlightSimCore;

  vm.createContext(sandbox);
  for (const file of ['aircraft_registry.js', 'config.js', 'md500.js', 'glb_pipeline.js', 'aircraft_builder.js', 'ui.js']) {
    vm.runInContext(readFileSync(new URL(`../web/js/${file}`, import.meta.url), 'utf8'), sandbox);
  }

  const game = Object.create(sandbox.AirplaneGame.prototype);
  game.scene = new THREE.Group();
  game.planeGroup = new THREE.Group();
  game.scene.add(game.planeGroup);
  game.overlay = { classList: { add() {}, remove() {} } };
  game.phaseDisplay = { textContent: '' };
  game.velocity = new THREE.Vector3();
  game.currentPlaneType = 'a320';
  game._aircraftLoadSeq = 0;
  game._mountedPlaneType = null;
  game._aircraftModelPending = false;
  game._glbFetchPromises = {};
  game.glbBuffers = {};
  game.popups = [];
  game.showPopup = (m) => game.popups.push(m);
  game.updateGearUI = () => {};
  game.updateFlapsUI = () => {};
  game.updateSpoilerUI = () => {};
  game.updateReverserUI = () => {};
  game.showGateActionPrompt = () => {};
  game.clearGPWS = () => {};
  game.startJetSound = () => {};
  game.getSelectedPlace = () => null;
  game.glbLoader = {
    parse: parseImpl || ((_buf, _path, onLoad) => {
      const s = new THREE.Group();
      s.name = 'parsed_scene';
      onLoad({ scene: s, animations: [] });
    })
  };

  return { game, THREE, sandbox, planeNameEl };
}

test('selecting MD500 then starting Cruise clears stale A320 immediately, discards late A320 parse, deduplicates fetch, and mounts MD500 cleanly', async () => {
  const fetchCalls = [];
  let resolveMd500Fetch;
  const fetchImpl = (url) => {
    fetchCalls.push(url);
    return new Promise((resolve) => {
      resolveMd500Fetch = () => resolve({
        ok: true,
        arrayBuffer: async () => new ArrayBuffer(32)
      });
    });
  };

  const pendingParses = [];
  const { game, THREE, planeNameEl } = createRuntime({
    fetchImpl,
    parseImpl: (buf, _path, onLoad) => {
      pendingParses.push({ buf, onLoad });
    }
  });

  // Simulate boot A320 already mounted in planeGroup and an extra slow boot A320 parse still in flight.
  const staleA320Mesh = new THREE.Group();
  staleA320Mesh.name = 'A320_mesh';
  game.planeGroup.add(staleA320Mesh);
  game._mountedPlaneType = 'a320';
  const staleBootSeq = ++game._aircraftLoadSeq;
  game.glbBuffers.a320 = new ArrayBuffer(16);
  game.loadGLBFile(game.glbBuffers.a320, 'A320.glb', 'plane', { loadSeq: staleBootSeq, planeType: 'a320' });
  assert.equal(pendingParses.length, 1);
  const lateA320Parse = pendingParses.shift();

  // 1. User selects MD500 in the lobby (deferLoad: true).
  game.switchAircraft('md500', { deferLoad: true });
  assert.equal(game.currentPlaneType, 'md500');
  assert.equal(game.planeGroup.children.length, 0, 'stale A320 mesh must be removed when switching to MD500 in lobby');
  assert.equal(game._mountedPlaneType, null);
  assert.deepEqual(fetchCalls, ['models/md500.glb'], 'lobby selection must begin prefetching md500.glb');

  // 2. Late boot A320 parse finishes AFTER user selected MD500: must be ignored (never wrapped in MD500!).
  const wrongA320Scene = new THREE.Group();
  wrongA320Scene.name = 'A320_late_scene';
  lateA320Parse.onLoad({ scene: wrongA320Scene, animations: [] });
  assert.equal(game.planeGroup.children.length, 0, 'late A320 parse must not mount after switching to MD500');
  assert.equal(game._md500Visual, null, 'late A320 scene must never be wrapped inside MD500 visual');

  // 3. User clicks Cruise before md500.glb download completes.
  let physicsResets = 0;
  game.resetFlight3dPhysics = () => {
    physicsResets++;
    game._helicopterCore = { mockHeli: true };
    game._flight3dPlaneType = game.currentPlaneType;
  };
  game.startCruisePhase();

  assert.equal(game.flightPhase, 'CLIMB_CRUISE');
  assert.equal(game.planeGroup.children.length, 0, 'planeGroup must remain free of wrong aircraft while md500.glb downloads');
  assert.equal(game._aircraftModelPending, true, 'model pending flag must hold physics until md500.glb mounts');
  assert.equal(fetchCalls.length, 1, 'startCruisePhase must reuse the in-flight lobby prefetch instead of downloading twice');
  assert.equal(game.groundSpeed, 50, 'MD500 cruise spawn should use helicopter cruise speed instead of jetliner 118 m/s');
  assert.equal(physicsResets, 1);

  // 4. md500.glb finishes downloading and parsing.
  resolveMd500Fetch();
  await new Promise((r) => setImmediate(r));
  assert.equal(pendingParses.length, 1, 'md500 buffer must enter GLTFLoader.parse');
  const md500Scene = new THREE.Group();
  md500Scene.name = 'MD500_raw_scene';
  pendingParses.shift().onLoad({ scene: md500Scene, animations: [] });

  assert.equal(game._mountedPlaneType, 'md500');
  assert.equal(game._aircraftModelPending, false, 'pending flag must clear once MD500 mounts');
  assert.ok(game._md500Visual, 'MD500 visual controller must be mounted');
  assert.equal(game.planeGroup.children.length, 1);
  assert.equal(game.planeGroup.children[0].name, 'MD500');
  assert.equal(planeNameEl.textContent, 'MD 500 헬리콥터');
  assert.equal(physicsResets, 1, 'applyGLBScene must not double-reset an already initialized MD500 cruise physics core');
});

test('MD500 fetch failure never falls back to models/airplane.glb or procedural jetliner and clears pending flag', async () => {
  const attemptedUrls = [];
  const fetchImpl = async (url) => {
    attemptedUrls.push(url);
    return { ok: false, status: 404 };
  };

  const { game } = createRuntime({ fetchImpl });
  let proceduralCalled = false;
  game.buildProceduralAircraft = () => { proceduralCalled = true; };

  game.loadGLBPreset('md500');
  assert.equal(game._aircraftModelPending, true);

  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));

  assert.deepEqual(attemptedUrls, ['models/md500.glb', 'assets/models/md500.glb']);
  assert.equal(proceduralCalled, false, 'MD500 must never fall back to procedural fixed-wing airliner');
  assert.equal(game._aircraftModelPending, false, 'pending flag must clear on fetch failure');
});

test('switching from MD500 back to A320 while MD500 is downloading ignores late MD500 response', async () => {
  let resolveMd500;
  const fetchImpl = () => new Promise((resolve) => {
    resolveMd500 = () => resolve({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(32)
    });
  });

  const { game, THREE } = createRuntime({ fetchImpl });
  game.glbBuffers.a320 = new ArrayBuffer(16);
  const applied = [];
  game.applyGLBScene = (_scene, fileName, _anims, opts) => {
    applied.push({ fileName, opts });
    game._mountedPlaneType = opts?.planeType || game.currentPlaneType;
    game._aircraftModelPending = false;
  };

  game.loadGLBPreset('md500');
  assert.equal(game._aircraftModelPending, true);

  // User changes mind and switches to A320 before MD500 finishes downloading.
  game.loadGLBPreset('a320');
  assert.equal(game.currentPlaneType, 'a320');
  assert.equal(applied.length, 1);
  assert.equal(applied[0].fileName, 'A320.glb');
  assert.equal(game._mountedPlaneType, 'a320');
  assert.equal(game._aircraftModelPending, false);

  // Late MD500 download finishes — must be cached in glbBuffers, NOT mounted over A320!
  resolveMd500();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));

  assert.ok(game.glbBuffers.md500, 'late download may still warm buffer cache');
  assert.equal(applied.length, 1, 'late MD500 load must not overwrite active A320');
  assert.equal(game._mountedPlaneType, 'a320');
  assert.equal(game.planeGroup instanceof THREE.Group, true);
});
