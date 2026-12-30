import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cockpitSource = fs.readFileSync(path.resolve(__dirname, '../web/js/cockpit_3d.js'), 'utf8');
const physicsSource = fs.readFileSync(path.resolve(__dirname, '../web/js/physics.js'), 'utf8');
const indexHtml = fs.readFileSync(path.resolve(__dirname, '../web/index.html'), 'utf8');

function createThreeStub() {
  class Vector3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
    applyQuaternion() { return this; }
  }
  class Quaternion {
    constructor() { this.x = 0; this.y = 0; this.z = 0; this.w = 1; }
    copy(q) { this.x = q.x; this.y = q.y; this.z = q.z; this.w = q.w; return this; }
  }
  class Euler {
    constructor() { this.x = 0; this.y = 0; this.z = 0; }
  }
  class Color {
    constructor(hex = 0xffffff) { this._hex = hex; }
    setHex(hex) { this._hex = hex; return this; }
    getHex() { return this._hex; }
  }
  class Object3D {
    constructor() {
      this.children = [];
      this.position = new Vector3();
      this.rotation = new Euler();
      this.quaternion = new Quaternion();
      this.visible = true;
    }
    add(child) { this.children.push(child); }
    remove(child) { this.children = this.children.filter((c) => c !== child); }
  }
  class Group extends Object3D {}
  class Mesh extends Object3D {
    constructor(geo, mat) { super(); this.geometry = geo; this.material = mat; }
  }
  class PointLight extends Object3D {
    constructor(color, intensity) { super(); this.color = new Color(color); this.intensity = intensity; }
  }
  class Material {
    constructor(opts = {}) { this.color = new Color(opts.color ?? 0xffffff); this.map = opts.map ?? null; }
  }
  class CanvasTexture {
    constructor(canvas) { this.canvas = canvas; this.needsUpdate = false; }
    dispose() {}
  }
  return {
    Vector3,
    Quaternion,
    Group,
    Mesh,
    PointLight,
    BoxGeometry: class {},
    CylinderGeometry: class {},
    PlaneGeometry: class {},
    SphereGeometry: class {},
    MeshStandardMaterial: Material,
    MeshBasicMaterial: Material,
    CanvasTexture,
    LinearFilter: 1006
  };
}

function createHarness() {
  const THREE = createThreeStub();
  function AirplaneGame() {}
  const drawCalls = [];
  const fakeCtx = new Proxy({}, {
    get(_target, prop) {
      if (prop === 'fillText') return (txt) => drawCalls.push(txt);
      return () => {};
    },
    set() { return true; }
  });
  const sandbox = {
    THREE,
    AirplaneGame,
    document: {
      createElement() {
        return { width: 256, height: 256, getContext() { return fakeCtx; } };
      }
    },
    console,
    Math,
    Number,
    String,
    Boolean,
    Object,
    Array,
    Date
  };
  vm.runInNewContext(cockpitSource, sandbox);
  vm.runInNewContext(physicsSource, sandbox);

  const game = new AirplaneGame();
  game.scene = new THREE.Group();
  game.planeGroup = new THREE.Group();
  game.cameraMode = '1st';
  game.isDestroyed = false;
  game.throttle = 0.8;
  game.n1 = 88;
  game.flapIndex = 2;
  game.spoilerExtended = true;
  game.reverseThrustActive = false;
  game.gearPhase = 'DOWN';
  game.pitch = 0.12;
  game.roll = 0.25;
  game.verticalSpeed = 6;
  game.keys = { up: false, down: true, left: false, right: true };
  game.timeOfDay = 'day';
  return { game, drawCalls };
}

test('Airbus uses left sidestick while Boeing uses center yoke and aircraft-specific throttle counts', () => {
  const { game } = createHarness();

  // Airbus A320 -> Sidestick + 2 throttles
  game.currentPlaneType = 'a320';
  game.updateCockpit3D(320, 0.05);
  assert.equal(game.cockpit3dGroup.visible, true);
  assert.ok(game._cockpit3d.sidestickPivot, 'A320 must have Airbus sidestick');
  assert.equal(game._cockpit3d.yokeWheelPivot, null, 'A320 must not have center yoke');
  assert.equal(game._cockpit3d.throttlePivots.length, 2);
  assert.ok(game._cockpit3d.sidestickPivot.rotation.x > 0, 'Sidestick pitches with pilot input');
  assert.ok(game._cockpit3d.sidestickPivot.rotation.z < 0, 'Sidestick rolls with pilot input');

  // Boeing 737 MAX 8 -> Center Yoke + 2 throttles
  game.currentPlaneType = 'b737_max8';
  game.updateCockpit3D(320, 0.05);
  assert.ok(game._cockpit3d.yokeColumnPivot && game._cockpit3d.yokeWheelPivot, 'B737 MAX 8 must have Boeing yoke');
  assert.equal(game._cockpit3d.sidestickPivot, null);
  assert.equal(game._cockpit3d.throttlePivots.length, 2);
  assert.ok(game._cockpit3d.yokeColumnPivot.rotation.x > 0, 'Yoke column pitches back on pull');
  assert.ok(game._cockpit3d.yokeWheelPivot.rotation.z < 0, 'Yoke wheel rotates clockwise on right roll');

  // Boeing 737-200 Gravel Kit -> Eyebrow windows + Yoke
  game.currentPlaneType = 'b737_200';
  assert.equal(game.getCockpitProfile('b737_200').hasEyebrowWindows, true);
  assert.equal(game.getCockpitProfile('b737_200').gravelKit, true);

  // Boeing 747 -> 4 throttles + Yoke; DC-10 -> 3 throttles
  game.currentPlaneType = 'b747';
  game.updateCockpit3D(400, 0.05);
  assert.equal(game._cockpit3d.throttlePivots.length, 4);

  game.currentPlaneType = 'dc10';
  game.updateCockpit3D(400, 0.05);
  assert.equal(game._cockpit3d.throttlePivots.length, 3);
});

test('3D cockpit hides outside 1st-person mode and animates levers & live canvas screens', () => {
  const { game, drawCalls } = createHarness();
  game.currentPlaneType = 'b737_max8';
  game.reverseThrustActive = true;
  game.gearPhase = 'UP';
  game.updateCockpit3D(280, 0.1);

  assert.ok(game._cockpit3d.reverserPivots[0].rotation.x > 0, 'Reverser levers lift when reverse thrust is active');
  assert.ok(game._cockpit3d.spoilerLeverPivot.rotation.x > 0, 'Spoiler lever pulls back when extended');
  assert.ok(game._cockpit3d.flapLeverPivot.rotation.x > 0, 'Flap lever moves for flap detent 2');
  assert.ok(game._cockpit3d.gearLeverPivot.rotation.x > 0, 'Gear lever flips up when gearPhase is UP');
  assert.ok(drawCalls.some((t) => String(t).includes('BOEING 737 MAX 8')), 'EICAS screen renders live aircraft label');

  // Switching to 3rd or hud hides the 3D cockpit cleanly
  game.cameraMode = 'hud';
  game.updateCockpit3D(280, 0.016);
  assert.equal(game.cockpit3dGroup.visible, false);

  game.cameraMode = '3rd';
  game.updateCockpit3D(280, 0.016);
  assert.equal(game.cockpit3dGroup.visible, false);

  assert.ok(indexHtml.includes('js/cockpit_3d.js'), 'web/index.html must load cockpit_3d.js');
  assert.equal(game.getCockpitGLBKey('a320'), 'cockpit_airbus');
  assert.equal(game.getCockpitGLBKey('a350'), 'cockpit_airbus');
  assert.equal(game.getCockpitGLBKey('atr72'), 'cockpit_airbus');
  assert.equal(game.getCockpitGLBKey('b737_max8'), 'cockpit_boeing');
  assert.equal(game.getCockpitGLBKey('b737_200'), 'cockpit_boeing');
  assert.equal(game.getCockpitGLBKey('b747'), 'cockpit_boeing');
  assert.equal(game.getCockpitGLBKey('ancestor'), null);
  assert.equal(game.getCockpitGLBKey('md500'), null);

  for (const filename of ['cockpit_airbus.glb', 'cockpit_boeing.glb']) {
    const buf = fs.readFileSync(path.resolve(__dirname, '../web/models', filename));
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'glTF', `${filename} must have glTF magic header`);
    assert.equal(buf.readUInt32LE(4), 2, `${filename} must be glTF version 2`);
    assert.ok(buf.length > 50 * 1024, `${filename} must be a real CAD cockpit mesh (>50KB)`);
  }
});

test('MD500 uses its native GLB cockpit interior (no airliner cockpit overlay) with Flight3d eye position and near clip', () => {
  const { game } = createHarness();
  game.camera = {
    fov: 60,
    near: 1.2,
    aspect: 16 / 9,
    position: game.planeGroup.position.clone ? game.planeGroup.position.clone() : { x: 0, y: 0, z: 0, copy() {} },
    up: { x: 0, y: 1, z: 0, copy() {} },
    lookAt() {},
    updateProjectionMatrix() { this._projUpdated = (this._projUpdated || 0) + 1; }
  };

  // First open A320 1st-person cockpit so an airliner cockpit3dGroup exists
  game.currentPlaneType = 'a320';
  game.cameraMode = '1st';
  game.updateCockpit3D(280, 0.05);
  assert.equal(game.cockpit3dGroup.visible, true);

  // Switch to MD500 in 1st-person mode: airliner cockpit3dGroup must hide and MD500 profile uses native model cockpit
  game.currentPlaneType = 'md500';
  const profile = game.getCockpitProfile('md500');
  assert.equal(profile.usesNativeModelCockpit, true);
  assert.equal(game.getCockpitGLBKey('md500'), null);

  game.updateCockpit3D(160, 0.05);
  assert.equal(game.cockpit3dGroup.visible, false, 'MD500 must hide airliner 3D cockpit overlay');

  // Eye offset matches Flight3d latest main (md500Config.js captainEyePos)
  const eye = game.getCockpitCameraOffset('md500', '1st');
  assert.equal(eye.x, 0.30);
  assert.equal(eye.y, 0.36);
  assert.equal(eye.z, -1.42);
});
