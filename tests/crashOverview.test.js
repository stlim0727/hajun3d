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
  }

  class Quaternion {
    constructor(x = 0, y = 0, z = 0, w = 1) {
      this.x = x; this.y = y; this.z = z; this.w = w;
    }
    copy(q) { this.x = q.x; this.y = q.y; this.z = q.z; this.w = q.w; return this; }
    clone() { return new Quaternion(this.x, this.y, this.z, this.w); }
  }

  class Mesh {
    constructor(geometry, material) {
      this.isMesh = true;
      this.geometry = geometry;
      this.material = material;
      this.position = new Vector3();
      this.rotation = new Vector3();
      this.scale = new Vector3(1, 1, 1);
    }
    lookAt() {}
  }

  class Group {
    constructor() {
      this.children = [];
      this.position = new Vector3();
      this.rotation = new Vector3();
      this.quaternion = new Quaternion();
      this.visible = true;
    }
    add(c) { this.children.push(c); }
    remove(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); }
    updateMatrixWorld() {}
    traverse(fn) { fn(this); }
  }

  return {
    Vector3,
    Quaternion,
    Mesh,
    Group,
    Scene: Group,
    RingGeometry: class {},
    SphereGeometry: class {},
    BoxGeometry: class {},
    ConeGeometry: class {},
    CylinderGeometry: class {},
    DodecahedronGeometry: class {},
    MeshBasicMaterial: class { constructor(o) { Object.assign(this, o); } },
    MeshStandardMaterial: class { constructor(o) { Object.assign(this, o); } },
    DoubleSide: 2,
    MathUtils: {
      lerp: (a, b, t) => a + (b - a) * t,
      clamp: (v, min, max) => Math.max(min, Math.min(max, v))
    }
  };
}

function loadCrashRuntime() {
  const THREE = createThreeMock();
  const timers = [];
  const sandbox = {
    THREE,
    AirplaneGame: { prototype: {} },
    window: {},
    document: {
      querySelectorAll: () => [],
      getElementById: () => null
    },
    performance: { now: () => 1000 },
    setTimeout(fn, ms) {
      const entry = { id: timers.length + 1, fn, ms, cleared: false };
      timers.push(entry);
      return entry.id;
    },
    clearTimeout(id) {
      const found = timers.find((t) => t.id === id);
      if (found) found.cleared = true;
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync('web/js/aircraft_registry.js', 'utf8'), sandbox);
  vm.runInContext(readFileSync('web/js/cockpit_pov.js', 'utf8'), sandbox);
  vm.runInContext(readFileSync('web/js/physics.js', 'utf8'), sandbox);
  vm.runInContext(readFileSync('web/js/effects.js', 'utf8'), sandbox);
  return { THREE, proto: sandbox.AirplaneGame.prototype, timers };
}

function createMockGame(THREE, proto, overrides = {}) {
  const game = Object.create(proto);
  game.scene = new THREE.Scene();
  game.cameraMode = '3rd';
  game.currentPlaneType = 'md500';
  game.isPlaying = true;
  game.isDestroyed = false;
  game.isOnGround = false;
  game.speed = 0.24;
  game.verticalSpeed = -6.0;
  game.groundSpeed = 18;
  game.yaw = 0;
  game.pitch = 0;
  game.roll = 0;
  game.hullIntegrity = 100;
  game.passengers = 285;
  game.debrisPieces = [];
  game.particles = [];
  game.renderOriginApplied = new THREE.Vector3();
  game.camera = {
    fov: 61,
    aspect: 0.59,
    near: 1.2,
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    up: new THREE.Vector3(0, 1, 0),
    lookAtTarget: null,
    lookAt(v) { this.lookAtTarget = v.clone(); },
    updateProjectionMatrix() {}
  };
  game.planeGroup = new THREE.Group();
  game.planeGroup.position.set(729.76, -1.01, 1033.39);
  game.clearGPWS = () => {};
  game.stopJetSound = () => {};
  game.playExplosionSound = () => {};
  game.showPopup = () => {};
  game.displayPassengerDialogue = () => {};
  game.showLobbyResult = () => {};
  game.renderCrashReportHTML = () => '<div>report</div>';
  game.createSoftParticleSprite = (kind, opts) => {
    const sprite = new THREE.Mesh({}, { opacity: opts.opacity || 0.7 });
    sprite.isSoftSmoke = kind === 'smoke';
    sprite.isSoftFire = kind === 'fire';
    sprite.life = opts.life || 1;
    sprite.maxLife = opts.life || 1;
    return sprite;
  };
  return Object.assign(game, overrides);
}

test('inverted MD500 crash switches camera to elevated upright crash-site overview and orbits', () => {
  const { THREE, proto } = loadCrashRuntime();
  const game = createMockGame(THREE, proto, {
    currentPlaneType: 'md500',
    cameraMode: '3rd',
    _geoTilesSurfaceCache: { valid: true, x: 729.76, z: 1033.39, surfaceY: -4.01 }
  });
  // Reproduce Sydney Harbour problem report: camera stuck below inverted helicopter with floating-origin offset
  game.renderOriginApplied.set(729.76, -1.01, 1033.39);
  game.camera.position.set(0.98, -1.6, -14.11);
  game.camera.up.set(0, -1, 0);

  game.triggerExplosion('로터 지상 충돌 (main): blade strike', { crashGroundY: -4.01 });

  assert.equal(game.isDestroyed, true);
  assert.equal(game.isPlaying, false);
  assert.equal(game.planeGroup.visible, false);
  assert.equal(game.cameraState.crashOverviewActive, true);
  assert.equal(game.camera.up.y, 1, 'Crash overview camera must restore upright horizon');
  assert.ok(
    game.camera.position.y > game.planeGroup.position.y + 6.0,
    `Expected immediate elevated camera above crash site, got y=${game.camera.position.y} vs plane y=${game.planeGroup.position.y}`
  );
  assert.ok(game.camera.lookAtTarget, 'Crash overview camera must look at the crash site');
  assert.ok(
    Math.hypot(
      game.camera.lookAtTarget.x - game.planeGroup.position.x,
      game.camera.lookAtTarget.z - game.planeGroup.position.z
    ) < 1.0,
    'Crash overview lookAt must stay centered on the crash site'
  );

  // Advance overview for ~1.5 seconds of frames
  const initialAngle = game.cameraState.crashOrbitAngle;
  const beforeParticles = game.particles.length;
  for (let i = 0; i < 30; i++) {
    game.updateCameraFromPhysics(0, 0.05);
    game.updateDebrisPhysics(0.05);
  }
  assert.ok(
    game.cameraState.crashOrbitAngle > initialAngle + 0.3,
    'Crash overview camera must smoothly orbit around the crash site'
  );
  assert.ok(
    game.camera.position.y > game.planeGroup.position.y + 20.0,
    `Expected full overview altitude > +20m above crash site, got y=${game.camera.position.y}`
  );
  const horizDist = Math.hypot(
    game.camera.position.x - game.planeGroup.position.x,
    game.camera.position.z - game.planeGroup.position.z
  );
  assert.ok(horizDist > 30 && horizDist < 60, `Expected portrait-adjusted MD500 overview distance ~47m, got ${horizDist}`);
  assert.ok(game.particles.length > beforeParticles, 'Crash site must emit ongoing smoke/fire particles');

  // Resetting damage/flight clears crash overview and pending result timer
  game.isDestroyed = false;
  game.resetPartialDamageState();
  assert.equal(game.cameraState.crashOverviewActive, false);
});

test('1st-person and tower crashes pull immediately to crash site overview and hide cockpit3d', () => {
  const { THREE, proto } = loadCrashRuntime();
  let cockpitUpdated = false;
  const cockpit3dGroup = { visible: true };
  const game = createMockGame(THREE, proto, {
    currentPlaneType: 'a320',
    cameraMode: '1st',
    cockpit3dGroup,
    updateCockpit3D() {
      cockpitUpdated = true;
      if (this.isDestroyed) this.cockpit3dGroup.visible = false;
    },
    terrainProvider: {
      isReady: () => true,
      isWater: () => false,
      getHeight: (x, z) => (Math.hypot(x - 160, z + 5000) > 20 ? 35 : 10)
    }
  });
  game.camera.aspect = 1.6;
  game.camera.near = 0.18;
  game.planeGroup.position.set(160, 14, -5000);
  game.camera.position.set(160, 16, -5016);

  game.triggerExplosion('산악 지형 정면 충돌 폭발');

  assert.equal(cockpitUpdated, true);
  assert.equal(cockpit3dGroup.visible, false, '3D cockpit must be hidden in crash overview');
  assert.equal(game.camera.near, 1.2, 'Camera near plane must restore to exterior 1.2m');
  const startHorizDist = Math.hypot(
    game.camera.position.x - 160,
    game.camera.position.z - (-5000)
  );
  assert.ok(startHorizDist >= 30, `1st-person crash must immediately pull outside cockpit (got ${startHorizDist}m)`);

  for (let i = 0; i < 40; i++) {
    game.updateCameraFromPhysics(0, 0.05);
  }
  assert.ok(
    game.camera.position.y >= 2.12 + 35 + 10,
    `Overview camera must stay well above surrounding slope elevation (got y=${game.camera.position.y})`
  );
});

test('crash report timer does not fire after restart cancels it', () => {
  const { THREE, proto, timers } = loadCrashRuntime();
  let modalShown = false;
  const game = createMockGame(THREE, proto, {
    showLobbyResult() { modalShown = true; }
  });

  game.triggerExplosion('테스트 충돌');
  assert.equal(timers.length, 1);
  assert.equal(timers[0].cleared, false);

  game.isDestroyed = false;
  game.resetPartialDamageState();
  assert.equal(timers[0].cleared, true);
  // Even if callback somehow fired, !isDestroyed guards it
  timers[0].fn();
  assert.equal(modalShown, false);
});

test('core.js animate loop updates crash overview camera and debris/crash effects while destroyed', () => {
  const coreSrc = readFileSync('web/js/core.js', 'utf8');
  assert.ok(
    coreSrc.includes('if (!game.screenPaused) game.updateCameraFromPhysics?.(0, dt);'),
    'core.js animate loop must keep updating camera into crash overview while destroyed'
  );
  assert.ok(
    coreSrc.includes('game.updateDebrisPhysics(dt);') && coreSrc.includes('stepInactiveOrDestroyedFrame(this, dt);'),
    'core.js animate loop must update debris and sustained crash site effects while destroyed'
  );
});
