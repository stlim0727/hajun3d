import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const coreSource = fs.readFileSync(path.resolve(__dirname, '../web/js/core.js'), 'utf8');
const uiSource = fs.readFileSync(path.resolve(__dirname, '../web/js/ui.js'), 'utf8');
const effectsSource = fs.readFileSync(path.resolve(__dirname, '../web/js/effects.js'), 'utf8');

function createThreeStub() {
  class Vector2 {
    constructor(x = 0, y = 0) { this.x = x; this.y = y; }
    set(x, y) { this.x = x; this.y = y; return this; }
    copy(v) { this.x = v.x; this.y = v.y; return this; }
  }
  class Vector3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
    applyQuaternion() { return this; }
    normalize() {
      const len = Math.hypot(this.x, this.y, this.z) || 1;
      this.x /= len; this.y /= len; this.z /= len;
      return this;
    }
  }
  class Color {
    constructor(hex = 0xffffff) { this._hex = hex; }
    setHex(hex) { this._hex = hex; return this; }
    getHex() { return this._hex; }
  }
  class BufferAttribute {
    constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; this.needsUpdate = false; }
  }
  class BufferGeometry {
    constructor() { this.attributes = {}; this.index = null; }
    setAttribute(name, attr) { this.attributes[name] = attr; }
    setIndex(idx) { this.index = idx; }
  }
  class MeshBasicMaterial {
    constructor(opts = {}) {
      this.color = new Color(opts.color ?? 0xffffff);
      this.map = opts.map ?? null;
      this.transparent = Boolean(opts.transparent);
      this.opacity = opts.opacity ?? 1;
      this.depthWrite = opts.depthWrite ?? true;
      this.side = opts.side ?? 0;
      this.userData = {};
    }
  }
  class Mesh {
    constructor(geo, mat) {
      this.isMesh = true;
      this.geometry = geo;
      this.material = mat;
      this.visible = true;
      this.frustumCulled = true;
    }
  }
  return {
    Vector2,
    Vector3,
    Color,
    BufferAttribute,
    BufferGeometry,
    MeshBasicMaterial,
    Mesh,
    DoubleSide: 2,
    ClampToEdgeWrapping: 1001
  };
}

function loadGameClass() {
  const THREE = createThreeStub();
  const sandbox = {
    THREE,
    DEFAULT_SPEED_EFFECT_INTENSITY: 0.35,
    window: {
      addEventListener() {},
      location: { search: '', protocol: 'http:', hostname: 'localhost' }
    },
    document: {
      getElementById() { return null; },
      createElement() { return { getContext() { return null; } }; }
    },
    localStorage: { getItem() { return null; }, setItem() {} },
    console,
    Math,
    Number,
    String,
    Boolean,
    Object,
    Array,
    Float32Array,
    Date
  };
  vm.runInNewContext(coreSource + '\n;this.AirplaneGame = AirplaneGame;', sandbox);
  vm.runInNewContext(uiSource, sandbox);
  vm.runInNewContext(effectsSource, sandbox);
  return { AirplaneGame: sandbox.AirplaneGame, THREE };
}

test('night mode switches PMREM environment map, darkens 3D Tiles shader tint, and tints fallback planes', () => {
  const { AirplaneGame, THREE } = loadGameClass();
  const game = Object.create(AirplaneGame.prototype);

  const dayEnv = { id: 'day-env' };
  const nightEnv = { id: 'night-env' };
  const fallbackWater = {
    name: 'GeoFallbackWater',
    material: new THREE.MeshBasicMaterial({ color: 0x3b82f6 })
  };
  const fallbackGround = {
    name: 'GeoFallbackGround',
    material: new THREE.MeshBasicMaterial({ color: 0x6b7280 })
  };
  const tileMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const tileGroup = {
    traverse(fn) {
      fn({ isMesh: true, material: tileMat });
    }
  };

  game.timeOfDay = 'day';
  game.dayEnvMap = dayEnv;
  game.nightEnvMap = nightEnv;
  game.scene = {
    background: new THREE.Color(0x7ec8e3),
    fog: { color: new THREE.Color(0xa3d5ed), density: 0.000028 },
    position: new THREE.Vector3(0, 0, 0),
    environment: dayEnv,
    environmentIntensity: 1.0,
    children: [fallbackWater, fallbackGround, tileGroup]
  };
  game.sunLight = { intensity: 2.15 };
  game.moonLight = { intensity: 0 };
  game.ambientLight = { color: new THREE.Color(0xffffff), intensity: 0.28 };
  game.hemiLight = { color: new THREE.Color(0xdff2fd), groundColor: new THREE.Color(0x1e293b), intensity: 0.38 };
  game.showPopup = () => {};

  game._captureGeoTilesGroup(0);
  assert.equal(game._geoTilesGroup, tileGroup);

  game.applyGeoTilesFlattenZones();
  assert.equal(tileMat.userData._geoFlattenPatched, true);
  const shader = {
    uniforms: {},
    vertexShader: '#include <project_vertex>',
    fragmentShader: 'gl_FragColor = vec4(1.0);\n#include <fog_fragment>\n#include <dithering_fragment>'
  };
  tileMat.onBeforeCompile(shader, {});
  assert.ok(shader.uniforms.uGeoDaylightTint);
  assert.ok(shader.fragmentShader.includes('gl_FragColor.rgb *= uGeoDaylightTint;'));
  assert.ok(
    shader.fragmentShader.indexOf('uGeoDaylightTint;') < shader.fragmentShader.indexOf('#include <fog_fragment>')
  );

  // Switch to night
  game.setTimeOfDay('night', { announce: false });
  assert.equal(game.scene.environment, nightEnv);
  assert.equal(game.scene.environmentIntensity, 0.35);
  assert.equal(fallbackWater.material.color.getHex(), 0x040d1c);
  assert.equal(fallbackGround.material.color.getHex(), 0x0a111f);
  assert.ok(shader.uniforms.uGeoDaylightTint.value.x < 0.25);

  // Switch back to day
  game.setTimeOfDay('day', { announce: false });
  assert.equal(game.scene.environment, dayEnv);
  assert.equal(game.scene.environmentIntensity, 1.0);
  assert.equal(fallbackWater.material.color.getHex(), 0x3b82f6);
  assert.equal(fallbackGround.material.color.getHex(), 0x6b7280);
  assert.equal(shader.uniforms.uGeoDaylightTint.value.x, 1.0);
});

test('wingtip vapor trails use continuous reusable ribbons with zero per-frame particle allocations', () => {
  const { AirplaneGame, THREE } = loadGameClass();
  const game = Object.create(AirplaneGame.prototype);
  const added = [];
  game.scene = { add(obj) { added.push(obj); } };
  game.planeGroup = {
    position: new THREE.Vector3(0, 250, 0),
    quaternion: { x: 0, y: 0, z: 0, w: 1 }
  };
  game.particles = [];
  game.isOnGround = false;
  game.isDestroyed = false;
  game.currentPlaneType = 'a320';
  game.roll = -0.8;
  game.timeOfDay = 'night';

  // Simulate 5 frames of banked flight at 468 km/h
  for (let i = 0; i < 5; i++) {
    game.planeGroup.position.z = -i * 15;
    game.updateSpeedEffects(0.016, 468);
  }

  // Only 2 persistent ribbon meshes added; zero legacy particle meshes pushed.
  assert.equal(added.length, 2);
  assert.equal(game.particles.length, 0);
  assert.equal(game._wingtipTrails[0].mesh.visible, true);
  assert.equal(game._wingtipTrails[1].mesh.visible, true);
  assert.equal(game._wingtipTrails[0].count, 5);
  assert.equal(game._wingtipTrails[0].mat.color.getHex(), 0x64748b);

  // Teleport > 250 m resets the trail so it never stretches across the map.
  game.planeGroup.position.set(0, 250, -5000);
  game.updateSpeedEffects(0.016, 468);
  assert.equal(game._wingtipTrails[0].count, 1);
  assert.equal(game._wingtipTrails[0].mesh.visible, false);
});
