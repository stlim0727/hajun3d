import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function createThreeMock() {
  class Vector3 {
    constructor(x = 0, y = 0, z = 0) {
      this.x = x;
      this.y = y;
      this.z = z;
    }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    clone() { return new Vector3(this.x, this.y, this.z); }
    add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
    sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
    addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
    normalize() {
      const len = Math.sqrt(this.lengthSq()) || 1;
      return this.multiplyScalar(1 / len);
    }
    dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
    distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
    lerp(v, alpha) {
      this.x += (v.x - this.x) * alpha;
      this.y += (v.y - this.y) * alpha;
      this.z += (v.z - this.z) * alpha;
      return this;
    }
    applyQuaternion() { return this; }
    applyAxisAngle() { return this; }
    applyMatrix4(m) {
      if (m && m.offset) {
        this.x += m.offset.x;
        this.y += m.offset.y;
        this.z += m.offset.z;
      }
      return this;
    }
  }

  class Quaternion {
    constructor(x = 0, y = 0, z = 0, w = 1) {
      this.x = x; this.y = y; this.z = z; this.w = w;
    }
    copy(q) { this.x = q.x; this.y = q.y; this.z = q.z; this.w = q.w; return this; }
  }

  return {
    Vector3,
    Quaternion,
    MathUtils: {
      lerp: (a, b, t) => a + (b - a) * t,
      clamp: (v, min, max) => Math.max(min, Math.min(max, v))
    }
  };
}

function loadCameraRuntime(win = {}) {
  const THREE = createThreeMock();
  const sandbox = {
    THREE,
    AirplaneGame: { prototype: {} },
    window: win,
    document: {
      querySelectorAll: () => [],
      getElementById: () => null
    },
    performance: { now: () => 1000 }
  };
  vm.createContext(sandbox);
  vm.runInContext(readFileSync('web/js/aircraft_registry.js', 'utf8'), sandbox);
  vm.runInContext(readFileSync('web/js/cockpit_pov.js', 'utf8'), sandbox);
  vm.runInContext(readFileSync('web/js/physics.js', 'utf8'), sandbox);
  vm.runInContext(readFileSync('web/js/ui.js', 'utf8'), sandbox);
  vm.runInContext(readFileSync('web/js/input.js', 'utf8'), sandbox);
  return {
    THREE,
    proto: sandbox.AirplaneGame.prototype,
    CockpitPov: sandbox.CockpitPov,
    BoresightArrow: sandbox.BoresightArrow
  };
}

test('Flight3d-style camera modes: all 8 modes cycle, update, and clamp ground clearance', () => {
  const { THREE, proto } = loadCameraRuntime();

  const game = Object.create(proto);
  game.cameraMode = '3rd';
  game.currentPlaneType = 'a320';
  game.isOnGround = true;
  game.groundSpeed = 0;
  game.verticalSpeed = 0;
  game.currentG = 1.0;
  game.isStalling = false;
  game.buffetVibration = 0;
  game.camModeText = { textContent: '' };
  game.showPopup = () => {};
  game.camera = {
    fov: 60,
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    up: new THREE.Vector3(0, 1, 0),
    lookAtTarget: null,
    lookAt(v) { this.lookAtTarget = v.clone(); },
    updateProjectionMatrix() {}
  };
  game.planeGroup = {
    position: new THREE.Vector3(160, 6.84, 0),
    quaternion: new THREE.Quaternion(),
    matrixWorld: { offset: new THREE.Vector3(160, 6.84, 0) },
    updateMatrixWorld() { this.matrixWorld.offset.copy(this.position); }
  };

  const defs = game.getCameraModeDefs();
  assert.equal(defs.length, 8);
  assert.deepEqual(Array.from(defs, (d) => d.id), ['3rd', '1st', 'wing', 'drone', 'flyby', 'tower', 'gear', 'hud']);

  // Verify cycling through all 8 modes returns to '3rd'
  const visited = [];
  for (let i = 0; i < defs.length; i++) {
    game.toggleCamera();
    visited.push(game.cameraMode);
  }
  assert.equal(visited.length, 8);
  assert.equal(visited[visited.length - 1], '3rd');

  // Verify updateCameraFromPhysics works cleanly in every mode
  for (const def of defs) {
    game.setCameraMode(def.id);
    game.updateCameraFromPhysics(260, 0.016);
    assert.ok(Number.isFinite(game.camera.position.x), `${def.id} x finite`);
    assert.ok(Number.isFinite(game.camera.position.y), `${def.id} y finite`);
    assert.ok(Number.isFinite(game.camera.position.z), `${def.id} z finite`);
    assert.ok(game.camera.position.y >= 2.6, `${def.id} must not clip below runway (${game.camera.position.y})`);
    const expectHidden = def.id === '1st' || def.id === 'hud';
    assert.equal(game.planeGroup.visible, !expectHidden, `${def.id} airframe visibility`);
  }

  // Destroyed airframe stays hidden even in exterior modes
  game.isDestroyed = true;
  game.setCameraMode('3rd');
  game.updateCameraFromPhysics(0, 0.016);
  assert.equal(game.planeGroup.visible, false);
  game.isDestroyed = false;

  // Per-aircraft cockpit camera offsets match aircraft nose/deck geometry
  const a320Eye = game.getCockpitCameraOffset('a320', '1st');
  const dc10Eye = game.getCockpitCameraOffset('dc10', '1st');
  const a350Eye = game.getCockpitCameraOffset('a350', '1st');
  const ancestorEye = game.getCockpitCameraOffset('ancestor', '1st');
  assert.ok(dc10Eye.z < a320Eye.z, 'DC-10 cockpit must sit further forward than A320');
  assert.ok(dc10Eye.y > a320Eye.y, 'DC-10 cockpit must sit higher than A320');
  assert.ok(a350Eye.z < dc10Eye.z, 'A350 cockpit must sit further forward than DC-10');
  assert.ok(ancestorEye.z > a320Eye.z, 'Ancestor cockpit must sit closer to center than A320');

  // Verify tower mode selects Incheon ATC tower when near Incheon (z < -22500)
  game.planeGroup.position.set(-155, 6.84, -45000);
  game.setCameraMode('tower');
  game.updateCameraFromPhysics(0, 0.016);
  assert.equal(game.camera.position.x, -395);
  assert.equal(game.camera.position.z, -45850);

  // Verify resetCameraLook restores neutral angles
  const cs = game.ensureCameraState();
  cs.chaseYaw = 1.2;
  cs.lookYaw = -0.8;
  cs.wingLookPitch = 0.4;
  game.resetCameraLook();
  assert.equal(cs.chaseYaw, 0);
  assert.equal(cs.lookYaw, 0);
  assert.equal(cs.wingLookPitch, 0);
});

test('web/index.html includes camera mode selector menu and mobile camera buttons', () => {
  const html = readFileSync('web/index.html', 'utf8');
  assert.ok(html.includes('id="cam-mode-menu"'), 'PC camera mode menu must exist');
  assert.ok(html.includes('id="cam-menu-btn"'), 'Camera dropdown button must exist');
  for (const mode of ['3rd', '1st', 'wing', 'drone', 'flyby', 'tower', 'gear', 'hud']) {
    assert.ok(html.includes(`data-cam-mode="${mode}"`), `index.html must include data-cam-mode="${mode}"`);
  }
});

test('in-game POV drag follows terrain provider grab-world direction', () => {
  const windowListeners = {};
  const { proto } = loadCameraRuntime({
    addEventListener(type, handler) { windowListeners[type] = handler; }
  });

  const targetListeners = {};
  const target = {
    clientHeight: 800,
    addEventListener(type, handler) { targetListeners[type] = handler; }
  };

  const cs = {
    chaseYaw: 0, chasePitch: 0,
    lookYaw: 0, lookPitch: -0.06,
    wingLookYaw: 0, wingLookPitch: 0,
    gearLookYaw: 0, gearLookPitch: 0,
    droneOrbitAngle: 0, dronePitch: 0.28,
    isDraggingLook: false, dragPointerId: null,
    dragLastX: 0, dragLastY: 0
  };
  const game = Object.create(proto);
  game.isPlaying = true;
  game.container = target;
  game.renderer = { domElement: target };
  game.camera = { zoom: 1, updateProjectionMatrix() {} };
  game.ensureCameraState = () => cs;
  game.showPopup = () => {};
  game.setupCameraDragControls();

  const dragRightDown = () => {
    targetListeners.pointerdown({
      pointerId: 7, pointerType: 'mouse', button: 0,
      clientX: 100, clientY: 100, target, preventDefault() {}
    });
    windowListeners.pointermove({ pointerId: 7, clientX: 200, clientY: 150 });
    windowListeners.pointerup({ pointerId: 7 });
  };

  // 1st-person sensitivity matches terrainprovider.html: 0.0055 * 0.8 = 0.0044 rad/px.
  game.cameraMode = '1st';
  dragRightDown();
  assert.ok(Math.abs(cs.lookYaw - 0.44) < 1e-9, 'cockpit drag right must increase yaw');
  assert.ok(Math.abs(cs.lookPitch - 0.16) < 1e-9, 'cockpit drag down must increase pitch');

  game.cameraMode = 'wing';
  dragRightDown();
  assert.ok(cs.wingLookYaw > 0, 'wing drag right must increase yaw');
  assert.ok(cs.wingLookPitch > 0, 'wing drag down must increase pitch');

  game.cameraMode = 'gear';
  dragRightDown();
  assert.ok(cs.gearLookYaw < 0, 'belly-cam look target uses the opposite yaw offset sign');
  assert.ok(cs.gearLookPitch > 0, 'belly-cam drag down must raise the look target');
});

test('projection zoom reaches a near-infinite wide view but never reaches zero', () => {
  const windowListeners = {};
  const { proto } = loadCameraRuntime({
    addEventListener(type, handler) { windowListeners[type] = handler; }
  });

  const targetListeners = {};
  const target = {
    clientHeight: 800,
    addEventListener(type, handler) { targetListeners[type] = handler; }
  };
  const camera = { zoom: 1, updateProjectionMatrix() { this.projectionUpdates = (this.projectionUpdates || 0) + 1; } };
  const game = Object.create(proto);
  game.isPlaying = true;
  game.container = target;
  game.renderer = { domElement: target };
  game.camera = camera;
  game.ensureCameraState = () => ({});
  game.setupCameraDragControls();

  const wheel = (deltaY) => targetListeners.wheel({
    deltaY, deltaMode: 0, shiftKey: false, ctrlKey: false, preventDefault() {}
  });

  wheel(100000);
  assert.equal(camera.zoom, 0.65, 'wheel zoom-out must stop at the distortion-free wide-view floor');

  wheel(-100000);
  assert.equal(camera.zoom, 3, 'wheel zoom-in cap must still hold');

  targetListeners.pointerdown({ pointerId: 1, pointerType: 'touch', button: 0, clientX: 100, clientY: 100, target, preventDefault() {} });
  targetListeners.pointerdown({ pointerId: 2, pointerType: 'touch', button: 0, clientX: 1100, clientY: 100, target, preventDefault() {} });
  windowListeners.pointermove({ pointerId: 2, clientX: 100, clientY: 100 });
  assert.equal(camera.zoom, 0.65, 'pinch zoom-out must use the same floor');
  assert.ok(camera.projectionUpdates > 0, 'zoom changes must refresh the projection matrix');
});

test('POV reset button appears when dragged off origin and hides on reset or mode switch', () => {
  const windowListeners = {};
  const { proto } = loadCameraRuntime({
    addEventListener(type, handler) { windowListeners[type] = handler; }
  });

  const targetListeners = {};
  const target = {
    clientHeight: 800,
    addEventListener(type, handler) { targetListeners[type] = handler; }
  };
  let isHidden = true;
  const povResetBtn = {
    classList: {
      toggle(cls, force) {
        if (cls === 'hidden') isHidden = Boolean(force);
      }
    }
  };

  const game = Object.create(proto);
  game.isPlaying = true;
  game.isDestroyed = false;
  game.screenPaused = false;
  game.cameraMode = '3rd';
  game.container = target;
  game.renderer = { domElement: target };
  game.povResetBtn = povResetBtn;
  game.showPopup = () => {};
  game.ensureCameraState();
  game.setupCameraDragControls();

  game.updatePovResetButton();
  assert.equal(isHidden, true, 'button stays hidden at origin');

  // Drag POV in 3rd-person mode
  targetListeners.pointerdown({ pointerId: 1, pointerType: 'mouse', button: 0, clientX: 100, clientY: 100, target });
  windowListeners.pointermove({ pointerId: 1, clientX: 180, clientY: 140 });
  windowListeners.pointerup({ pointerId: 1 });
  assert.equal(game.isCameraPovOffset(), true);
  assert.equal(isHidden, false, 'button becomes visible after dragging POV');

  // Switch to 1st-person mode (at origin) -> hides; switch back to 3rd -> shows
  game.setCameraMode('1st');
  assert.equal(isHidden, true, 'button hides when switching to a mode still at origin');
  game.setCameraMode('3rd');
  assert.equal(isHidden, false, 'button reappears when returning to dragged mode');

  // Reset POV -> hides
  game.resetCameraLook();
  assert.equal(game.isCameraPovOffset(), false);
  assert.equal(isHidden, true, 'button hides after resetCameraLook');
});

test('MD500 1st-person cockpit keeps native airframe visible, tightens near clip to 0.18m, and restores 1.2m outside cockpit', () => {
  const { THREE, proto } = loadCameraRuntime();
  const game = Object.create(proto);
  game.currentPlaneType = 'md500';
  game.cameraMode = '1st';
  game.isOnGround = false;
  game.isDestroyed = false;
  game.groundSpeed = 50;
  game.verticalSpeed = 0;
  game.currentG = 1.0;
  game.isStalling = false;
  game.buffetVibration = 0;
  game.camModeText = { textContent: '' };
  game.showPopup = () => {};
  let cockpitModeCalls = [];
  game._md500Visual = {
    isCockpit: false,
    setCockpitMode(v) {
      this.isCockpit = Boolean(v);
      cockpitModeCalls.push(this.isCockpit);
    }
  };
  let projUpdates = 0;
  game.camera = {
    fov: 60,
    near: 1.2,
    aspect: 16 / 9,
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    up: new THREE.Vector3(0, 1, 0),
    lookAt() {},
    updateProjectionMatrix() { projUpdates++; }
  };
  game.planeGroup = {
    position: new THREE.Vector3(160, 1100, -15000),
    quaternion: new THREE.Quaternion(),
    visible: true,
    updateMatrixWorld() {}
  };

  game.updateCameraFromPhysics(180, 0.016);
  assert.equal(game.planeGroup.visible, true, 'MD500 1st-person cockpit must keep MD500 GLB visible');
  assert.equal(game._md500Visual.isCockpit, true, 'MD500 visual must enable cockpit glass/clutter visibility');
  assert.equal(game.camera.near, 0.18, 'MD500 1st-person cockpit must tighten near clip so bubble canopy/console do not clip');
  assert.ok(projUpdates >= 1, 'camera projection matrix must update when near plane changes');
  assert.deepEqual(cockpitModeCalls, [true]);

  // Leaving 1st-person mode restores near clip to 1.2m and exterior glass
  game.setCameraMode('3rd');
  game.updateCameraFromPhysics(180, 0.016);
  assert.equal(game.planeGroup.visible, true);
  assert.equal(game._md500Visual.isCockpit, false);
  assert.equal(game.camera.near, 1.2, 'exterior camera must restore 1.2m near plane');
  assert.deepEqual(cockpitModeCalls, [true, false]);

  // Switching to A320 1st-person cockpit hides airframe and keeps 1.2m near plane
  game.currentPlaneType = 'a320';
  game._md500Visual = null;
  game.setCameraMode('1st');
  game.updateCameraFromPhysics(260, 0.016);
  assert.equal(game.planeGroup.visible, false);
  assert.equal(game.camera.near, 1.2);
});

test('1st-person cockpit two-finger pan adjusts POV X/Y and pinch adjusts POV Z without changing projection zoom', () => {
  const windowListeners = {};
  const { THREE, proto, CockpitPov } = loadCameraRuntime({
    addEventListener(type, handler) { windowListeners[type] = handler; }
  });

  const targetListeners = {};
  const target = {
    clientHeight: 800,
    addEventListener(type, handler) { targetListeners[type] = handler; }
  };
  let isHidden = true;
  const povResetBtn = {
    classList: {
      toggle(cls, force) {
        if (cls === 'hidden') isHidden = Boolean(force);
      }
    }
  };

  const game = Object.create(proto);
  game.isPlaying = true;
  game.isDestroyed = false;
  game.screenPaused = false;
  game.currentPlaneType = 'a320';
  game.cameraMode = '1st';
  game.isOnGround = true;
  game.groundSpeed = 0;
  game.verticalSpeed = 0;
  game.currentG = 1.0;
  game.isStalling = false;
  game.buffetVibration = 0;
  game.container = target;
  game.renderer = { domElement: target };
  game.povResetBtn = povResetBtn;
  game.showPopup = () => {};
  game.camera = {
    fov: 64,
    near: 1.2,
    zoom: 1,
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    up: new THREE.Vector3(0, 1, 0),
    lookAt() {},
    updateProjectionMatrix() { this.projectionUpdates = (this.projectionUpdates || 0) + 1; }
  };
  game.planeGroup = {
    position: new THREE.Vector3(160, 6.84, 0),
    quaternion: new THREE.Quaternion(),
    visible: true,
    updateMatrixWorld() {}
  };

  const cs = game.ensureCameraState();
  game.setupCameraDragControls();

  // Baseline cockpit eye position at origin
  game.updateCameraFromPhysics(0, 0.016);
  const basePos = game.camera.position.clone();
  assert.equal(isHidden, true, 'POV reset button starts hidden at origin');

  // 1) Two-finger pan left (-100px) and down (+80px): moves camera right (+X) and up (+Y) with zero Z drift
  targetListeners.pointerdown({ pointerId: 1, pointerType: 'touch', button: 0, clientX: 200, clientY: 200, target });
  targetListeners.pointerdown({ pointerId: 2, pointerType: 'touch', button: 0, clientX: 300, clientY: 200, target });
  windowListeners.pointermove({ pointerId: 1, clientX: 100, clientY: 280 });
  windowListeners.pointermove({ pointerId: 2, clientX: 200, clientY: 280 });
  assert.ok(cs.cockpitOffsetX > 0.5, `panning left moves cockpit POV right (+X), got ${cs.cockpitOffsetX}`);
  assert.ok(cs.cockpitOffsetY > 0.4, `panning down moves cockpit POV up (+Y), got ${cs.cockpitOffsetY}`);
  assert.ok(Math.abs(cs.cockpitOffsetZ) < 1e-9, `parallel two-finger pan must not drift Z, got ${cs.cockpitOffsetZ}`);
  assert.equal(game.camera.zoom, 1, 'cockpit two-finger gesture must not alter projection zoom');
  assert.equal(game.isCameraPovOffset(), true, 'cockpit XYZ offset marks POV as offset');
  assert.equal(isHidden, false, 'POV reset button becomes visible when cockpit XYZ is adjusted');

  // 2) Two-finger spread (+100px distance, symmetric): moves camera forward (-Z) with zero X/Y drift
  const xBeforePinch = cs.cockpitOffsetX;
  const yBeforePinch = cs.cockpitOffsetY;
  windowListeners.pointermove({ pointerId: 1, clientX: 50, clientY: 280 });
  windowListeners.pointermove({ pointerId: 2, clientX: 250, clientY: 280 });
  assert.ok(Math.abs(cs.cockpitOffsetX - xBeforePinch) < 1e-9, 'symmetric spread preserves X');
  assert.ok(Math.abs(cs.cockpitOffsetY - yBeforePinch) < 1e-9, 'symmetric spread preserves Y');
  assert.ok(cs.cockpitOffsetZ < -0.7, `spreading fingers moves cockpit POV forward (-Z), got ${cs.cockpitOffsetZ}`);

  // 3) updateCameraFromPhysics applies cockpit XYZ offsets to world camera position
  game.updateCameraFromPhysics(0, 0.016);
  assert.ok(Math.abs((game.camera.position.x - basePos.x) - cs.cockpitOffsetX) < 1e-4);
  assert.ok(Math.abs((game.camera.position.y - basePos.y) - cs.cockpitOffsetY) < 1e-4);
  assert.ok(Math.abs((game.camera.position.z - basePos.z) - cs.cockpitOffsetZ) < 1e-4);

  // 4) Two-finger pinch together moves camera backward (+Z) and clamps at maxZ
  windowListeners.pointerup({ pointerId: 1 });
  windowListeners.pointerup({ pointerId: 2 });
  targetListeners.pointerdown({ pointerId: 3, pointerType: 'touch', button: 0, clientX: 50, clientY: 200, target });
  targetListeners.pointerdown({ pointerId: 4, pointerType: 'touch', button: 0, clientX: 450, clientY: 200, target });
  windowListeners.pointermove({ pointerId: 3, clientX: 249, clientY: 200 });
  windowListeners.pointermove({ pointerId: 4, clientX: 251, clientY: 200 });
  const a320Bounds = CockpitPov.getBounds('a320', game);
  assert.equal(cs.cockpitOffsetZ, a320Bounds.maxZ, 'pinching together moves backward and clamps at maxZ');
  windowListeners.pointerup({ pointerId: 3 });
  windowListeners.pointerup({ pointerId: 4 });

  // 5) Switching to MD500 clamps effective cockpit POV within 1:1 helicopter cabin bounds
  game.currentPlaneType = 'md500';
  const md500Bounds = CockpitPov.getBounds('md500', game);
  const md500Base = game.getCockpitCameraOffset('md500', '1st');
  game.updateCameraFromPhysics(0, 0.016);
  assert.ok(
    Math.abs((game.camera.position.z - (game.planeGroup.position.z + md500Base.z)) - md500Bounds.maxZ) < 1e-4,
    'MD500 must clamp cockpit POV offset to 1:1 helicopter cabin bounds'
  );

  // 6) Reset restores cockpit XYZ to 0 and hides POV reset button
  game.resetCameraLook();
  assert.equal(cs.cockpitOffsetX, 0);
  assert.equal(cs.cockpitOffsetY, 0);
  assert.equal(cs.cockpitOffsetZ, 0);
  assert.equal(game.isCameraPovOffset(), false);
  assert.equal(isHidden, true, 'POV reset button hides after resetCameraLook');
});

test('1st-person cockpit mouse right/middle drag adjusts POV X/Y and wheel adjusts POV Z on desktop', () => {
  const storage = new Map();
  const windowListeners = {};
  const { THREE, proto, BoresightArrow } = loadCameraRuntime({
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v))
    },
    addEventListener(type, handler) { windowListeners[type] = handler; }
  });

  const targetListeners = {};
  const target = {
    clientHeight: 800,
    addEventListener(type, handler) { targetListeners[type] = handler; }
  };

  const game = Object.create(proto);
  game.isPlaying = true;
  game.isDestroyed = false;
  game.screenPaused = false;
  game.currentPlaneType = 'a320';
  game.cameraMode = '1st';
  game.container = target;
  game.renderer = { domElement: target };
  game.camera = { zoom: 1, updateProjectionMatrix() {} };
  game.planeGroup = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), updateMatrixWorld() {} };
  game.showPopup = () => {};

  const cs = game.ensureCameraState();
  game.setupCameraDragControls();

  // Context menu is suppressed in 1st-person cockpit so right-drag never opens browser menu
  let contextMenuPrevented = false;
  targetListeners.contextmenu({ preventDefault() { contextMenuPrevented = true; } });
  assert.equal(contextMenuPrevented, true);

  // Right-click drag pans X/Y without changing lookYaw/lookPitch
  targetListeners.pointerdown({ pointerId: 10, pointerType: 'mouse', button: 2, clientX: 300, clientY: 300, target });
  windowListeners.pointermove({ pointerId: 10, clientX: 200, clientY: 380 });
  windowListeners.pointerup({ pointerId: 10 });
  assert.ok(cs.cockpitOffsetX > 0.5, 'right-drag left moves cockpit POV right (+X)');
  assert.ok(cs.cockpitOffsetY > 0.4, 'right-drag down moves cockpit POV up (+Y)');
  assert.equal(cs.lookYaw, 0, 'right-drag in cockpit must not rotate lookYaw');

  // Middle-click drag also pans X/Y
  const prevX = cs.cockpitOffsetX;
  targetListeners.pointerdown({ pointerId: 11, pointerType: 'mouse', button: 1, clientX: 300, clientY: 300, target });
  windowListeners.pointermove({ pointerId: 11, clientX: 360, clientY: 300 });
  windowListeners.pointerup({ pointerId: 11 });
  assert.ok(cs.cockpitOffsetX < prevX, 'middle-drag right moves cockpit POV left (-X)');

  // Mouse wheel up moves forward (-Z), wheel down moves backward (+Z), without changing projection zoom
  targetListeners.wheel({ deltaY: -200, deltaMode: 0, shiftKey: false, ctrlKey: false, preventDefault() {} });
  assert.ok(cs.cockpitOffsetZ < -0.3, `wheel up moves cockpit POV forward (-Z), got ${cs.cockpitOffsetZ}`);
  assert.equal(game.camera.zoom, 1, 'wheel in cockpit must not alter projection zoom');

  const forwardZ = cs.cockpitOffsetZ;
  targetListeners.wheel({ deltaY: 400, deltaMode: 0, shiftKey: false, ctrlKey: false, preventDefault() {} });
  assert.ok(cs.cockpitOffsetZ > forwardZ, 'wheel down moves cockpit POV backward (+Z)');
  assert.equal(game.camera.zoom, 1);

  // Left-click drag in 1st-person still rotates look angle without changing cockpit XYZ
  const savedOffset = { x: cs.cockpitOffsetX, y: cs.cockpitOffsetY, z: cs.cockpitOffsetZ };
  targetListeners.pointerdown({ pointerId: 12, pointerType: 'mouse', button: 0, clientX: 200, clientY: 200, target });
  windowListeners.pointermove({ pointerId: 12, clientX: 250, clientY: 220 });
  windowListeners.pointerup({ pointerId: 12 });
  assert.ok(cs.lookYaw > 0, 'left-drag still rotates cockpit lookYaw');
  assert.equal(cs.cockpitOffsetX, savedOffset.x);
  assert.equal(cs.cockpitOffsetY, savedOffset.y);
  assert.equal(cs.cockpitOffsetZ, savedOffset.z);
});

test('hud view supports look-around drag, boresight arrow orientation, and reset across camera modes', () => {
  const windowListeners = {};
  const { THREE, proto, BoresightArrow } = loadCameraRuntime({
    addEventListener(type, handler) { windowListeners[type] = handler; }
  });

  const targetListeners = {};
  const target = {
    clientHeight: 800,
    addEventListener(type, handler) { targetListeners[type] = handler; }
  };

  let arrowHidden = true;
  const arrowBtn = {
    classList: {
      toggle(cls, force) {
        if (cls === 'hidden') arrowHidden = Boolean(force);
      }
    }
  };
  const arrow3d = { style: { transform: '' } };

  let drawCalls = 0;
  const mockCtx = {
    clearRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    arc() {},
    fill() { drawCalls++; },
    stroke() { drawCalls++; }
  };
  const planeCanvas = { width: 128, height: 128, getContext: () => mockCtx };

  const game = Object.create(proto);
  game.isPlaying = true;
  game.isDestroyed = false;
  game.screenPaused = false;
  game.currentPlaneType = 'a320';
  game.cameraMode = 'hud';
  game.isOnGround = false;
  game.groundSpeed = 0;
  game.verticalSpeed = 0;
  game.container = target;
  game.renderer = { domElement: target };
  game.boresightArrowBtn = arrowBtn;
  game.boresightPlaneCanvas = planeCanvas;
  game.showPopup = () => {};
  game.planeGroup = {
    visible: true,
    position: new THREE.Vector3(0, 100, 0),
    quaternion: new THREE.Quaternion(),
    updateMatrixWorld() {}
  };
  game.camera = {
    fov: 64,
    near: 1.2,
    aspect: 16 / 9,
    zoom: 1,
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    up: new THREE.Vector3(0, 1, 0),
    lookAt() {
      // Build exact quaternion for HUD yaw/pitch when looking from origin
      const yaw = (game.cameraState?.hudLookYaw || 0) * 0.5;
      const pitch = (game.cameraState?.hudLookPitch || 0) * 0.5;
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      this.quaternion.x = cy * sp;
      this.quaternion.y = sy * cp;
      this.quaternion.z = -sy * sp;
      this.quaternion.w = cy * cp;
    },
    updateProjectionMatrix() {}
  };

  const cs = game.ensureCameraState();
  game.setupCameraDragControls();

  // At origin, arrow is hidden and quaternion matches plane boresight
  game.updateCameraFromPhysics(0, 0.016);
  assert.equal(arrowHidden, true);
  assert.equal(cs.hudLookYaw, 0);
  assert.equal(cs.hudLookPitch, 0);

  // Drag right (+dx) in HUD view -> looks left, so boresight arrow points right (+90 deg)
  targetListeners.pointerdown({ pointerId: 3, pointerType: 'mouse', button: 0, clientX: 200, clientY: 200, target });
  windowListeners.pointermove({ pointerId: 3, clientX: 300, clientY: 200 });
  windowListeners.pointerup({ pointerId: 3 });

  assert.ok(cs.hudLookYaw > 0, 'hud drag right must increase hudLookYaw');
  assert.equal(game.isCameraPovOffset(), true, 'hud offset must be detected');
  game.updateCameraFromPhysics(0, 0.016);
  assert.equal(arrowHidden, false, 'boresight arrow must show when HUD view is offset');
  const rightState = BoresightArrow.computeState(game);
  assert.ok(rightState.angleDeg > 70 && rightState.angleDeg < 110, `expected nose pointing right (~90deg), got ${rightState.angleDeg}`);
  assert.ok(rightState.forwardCam[0] > 0.3, `expected positive +X forward vector in camera space, got ${rightState.forwardCam[0]}`);
  assert.ok(drawCalls > 0, '3D mini-airplane canvas must render faces and forward vector');

  // Reset returns to boresight and hides gizmo
  game.resetCameraLook();
  assert.equal(cs.hudLookYaw, 0);
  assert.equal(cs.hudLookPitch, 0);
  assert.equal(game.isCameraPovOffset(), false);
  assert.equal(arrowHidden, true, 'boresight gizmo hides after resetCameraLook');

  // Drone mode pitch offset keeps real 3D relative attitude vector
  game.cameraMode = 'drone';
  cs.dronePitch = 0.65;
  game.planeGroup.quaternion = new THREE.Quaternion(0, 0, Math.sin(0.25), Math.cos(0.25));
  game.camera.quaternion = new THREE.Quaternion();
  BoresightArrow.update(game);
  assert.equal(arrowHidden, false);
  const droneState = BoresightArrow.computeState(game);
  assert.ok(Math.abs(droneState.relQuat.z - Math.sin(0.25)) < 1e-6, 'relative quaternion must carry aircraft roll');

  const html = readFileSync('web/index.html', 'utf8');
  assert.ok(html.includes('id="boresight-arrow-btn"'), 'index.html must include #boresight-arrow-btn');
  assert.ok(html.includes('id="boresight-arrow-3d"'), 'index.html must include #boresight-arrow-3d');
  assert.ok(html.includes('id="boresight-plane-canvas"'), 'index.html must include #boresight-plane-canvas');
});
