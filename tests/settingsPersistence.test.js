import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loadGamePrototype(initialStorage = {}) {
  const storage = new Map(Object.entries(initialStorage));
  const localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value))
  };
  const elements = new Map([
    ['sound-btn', { textContent: '🔊' }],
    ['settings-sound-btn', { textContent: '' }],
    ['settings-time-btn', { textContent: '' }],
    ['settings-effect-slider', { value: '35' }],
    ['settings-effect-value', { textContent: '' }]
  ]);
  const sandbox = {
    localStorage,
    window: { localStorage },
    document: {
      getElementById: (id) => elements.get(id) || null,
      querySelectorAll: () => []
    },
    console
  };

  vm.createContext(sandbox);
  vm.runInContext(readFileSync(new URL('../web/js/core.js', import.meta.url), 'utf8'), sandbox);
  const AirplaneGame = vm.runInContext('AirplaneGame', sandbox);
  vm.runInContext(readFileSync(new URL('../web/js/audio.js', import.meta.url), 'utf8'), sandbox);
  vm.runInContext(readFileSync(new URL('../web/js/ui.js', import.meta.url), 'utf8'), sandbox);

  return { AirplaneGame, storage, elements };
}

test('saved sound-off and night choices restore on a fresh game instance', () => {
  const { AirplaneGame } = loadGamePrototype({
    hajun3d_sound_enabled: 'false',
    hajun3d_time_of_day: 'night'
  });
  const game = Object.create(AirplaneGame.prototype);
  game.soundEnabled = true;
  game.timeOfDay = 'day';

  game.restoreUserSettings();

  assert.equal(game.soundEnabled, false, 'saved mute must survive a reload');
  assert.equal(game.timeOfDay, 'night', 'saved time of day must survive a reload');
});

test('toggling sound writes the preference used by the next restore', () => {
  const { AirplaneGame, storage } = loadGamePrototype();
  const game = Object.create(AirplaneGame.prototype);
  game.soundEnabled = true;
  game.syncAudioHint = () => {};
  game.resumeAudio = () => {};

  game.setMuted(true);

  assert.equal(storage.get('hajun3d_sound_enabled'), 'false');
  const restored = Object.create(AirplaneGame.prototype);
  restored.restoreUserSettings();
  assert.equal(restored.soundEnabled, false);
});

test('day/night choice persists and constructor restore stays silent', () => {
  const { AirplaneGame, storage } = loadGamePrototype();
  const game = Object.create(AirplaneGame.prototype);
  game.timeOfDay = 'day';
  let announcements = 0;
  game.showPopup = () => { announcements++; };

  game.setTimeOfDay('night');

  assert.equal(storage.get('hajun3d_time_of_day'), 'night');
  assert.equal(announcements, 1, 'user-initiated toggle should announce');

  const restored = Object.create(AirplaneGame.prototype);
  restored.restoreUserSettings();
  assert.equal(restored.timeOfDay, 'night');

  game.setTimeOfDay('day', { announce: false });
  assert.equal(announcements, 1, 'startup restore should not show a popup');
});

test('settings UI mirrors restored sound state', () => {
  const { AirplaneGame, elements } = loadGamePrototype({
    hajun3d_sound_enabled: 'false'
  });
  const game = Object.create(AirplaneGame.prototype);
  game.restoreUserSettings();
  game.speedEffectIntensity = 0.35;

  game.syncSettingsUI();

  assert.equal(elements.get('sound-btn').textContent, '🔇');
  assert.equal(elements.get('settings-sound-btn').textContent, '🔇 사운드 OFF');
});

test('selected aircraft persists and restores on a fresh game instance', () => {
  const { AirplaneGame, storage } = loadGamePrototype();
  const game = Object.create(AirplaneGame.prototype);
  game.currentPlaneType = 'a320';
  game.updateGearUI = () => {};
  game.loadGLBPreset = () => {};

  game.switchAircraft('b747', { deferLoad: true });

  assert.equal(storage.get('hajun3d_plane_type'), 'b747');
  const restored = Object.create(AirplaneGame.prototype);
  restored.currentPlaneType = 'a320';
  restored.restoreUserSettings();
  assert.equal(restored.currentPlaneType, 'b747', 'saved aircraft must survive a reload');

  game.switchAircraft('md500', { deferLoad: true });
  assert.equal(storage.get('hajun3d_plane_type'), 'md500');
  const restoredHeli = Object.create(AirplaneGame.prototype);
  restoredHeli.currentPlaneType = 'a320';
  restoredHeli.restoreUserSettings();
  assert.equal(restoredHeli.currentPlaneType, 'md500', 'saved MD500 helicopter must survive a reload');
});

test('invalid saved aircraft id falls back to default', () => {
  const { AirplaneGame } = loadGamePrototype({
    hajun3d_plane_type: 'not_a_real_plane'
  });
  const restored = Object.create(AirplaneGame.prototype);
  restored.currentPlaneType = 'a320';

  restored.restoreUserSettings();

  assert.equal(restored.currentPlaneType, 'a320');
});

test('initUI places last flown location at the top of place-select without duplicating presets', () => {
  const storage = new Map([
    ['hajun3d_plane_type', 'b747'],
    ['hajun3d.recentPlaces', JSON.stringify([
      { id: 'RKPC', name: 'CJU 제주 (RKPC)', lat: 33.5121, lon: 126.4925, elevationM: 36 }
    ])]
  ]);
  const makeOption = () => ({
    value: '',
    textContent: '',
    dataset: {},
    selected: false
  });
  const placeSelect = {
    options: [],
    value: '',
    innerHTML: '',
    appendChild(opt) {
      this.options.push(opt);
      if (this.options.length === 1) this.value = opt.value;
    },
    addEventListener() {},
    get selectedOptions() {
      return this.options.filter((o) => o.value === this.value);
    }
  };
  const planeSelect = {
    options: [{ value: 'a320' }, { value: 'b747' }],
    value: 'a320'
  };
  const elements = new Map([
    ['place-select', placeSelect],
    ['plane-select', planeSelect],
    ['plane-name-text', { textContent: '' }]
  ]);
  const sandbox = {
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v))
    },
    document: {
      getElementById: (id) => elements.get(id) || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => makeOption()
    },
    console
  };
  sandbox.window = {
    localStorage: sandbox.localStorage,
    AirportIndicators: {
      airports: [
        { icao: 'RKPK', iata: 'PUS', short: '김해', lat: 35.1652, lon: 128.939, elevationM: 4 },
        { icao: 'RKPC', iata: 'CJU', short: '제주', lat: 33.5121, lon: 126.4925, elevationM: 36 }
      ]
    },
    LocationPicker: {
      readRecent: () => JSON.parse(storage.get('hajun3d.recentPlaces') || '[]')
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(new URL('../web/js/core.js', import.meta.url), 'utf8'), sandbox);
  const AirplaneGame = vm.runInContext('AirplaneGame', sandbox);
  vm.runInContext(readFileSync(new URL('../web/js/ui.js', import.meta.url), 'utf8'), sandbox);

  const game = Object.create(AirplaneGame.prototype);
  game.currentPlaneType = 'a320';
  game.speedEffectIntensity = 0.35;
  game.updateSpeedEffectUI = () => {};
  game.restoreUserSettings();
  game.initUI();

  assert.equal(planeSelect.value, 'b747');
  assert.equal(elements.get('plane-name-text').textContent, 'B747-400 점보');
  assert.equal(placeSelect.options[0].value, 'RKPC');
  assert.equal(placeSelect.options[0].textContent, '최근: CJU 제주 (RKPC)');
  assert.equal(placeSelect.options[0].dataset.name, 'CJU 제주 (RKPC)');
  assert.equal(placeSelect.value, 'RKPC');
  assert.equal(placeSelect.options[1].value, '');
  assert.equal(placeSelect.options.filter((o) => o.value === 'RKPC').length, 1);
  assert.equal(game.getSelectedPlace().name, 'CJU 제주 (RKPC)');
});

test('per-aircraft cockpit POV XYZ persists across aircraft switches and reloads, and reset clears only active aircraft', () => {
  const storage = new Map();
  const localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value))
  };
  const windowListeners = {};
  const THREE = {
    Vector3: class Vector3 {
      constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
      set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
      copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
      clone() { return new THREE.Vector3(this.x, this.y, this.z); }
      add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
      sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
      applyQuaternion() { return this; }
      applyAxisAngle() { return this; }
    },
    Quaternion: class Quaternion {
      constructor() { this.x = 0; this.y = 0; this.z = 0; this.w = 1; }
      copy() { return this; }
    },
    MathUtils: {
      lerp: (a, b, t) => a + (b - a) * t,
      clamp: (v, min, max) => Math.max(min, Math.min(max, v))
    }
  };
  const loadFullSandbox = () => {
    const sandbox = {
      THREE,
      localStorage,
      window: {
        localStorage,
        addEventListener(type, handler) { windowListeners[type] = handler; }
      },
      document: {
        getElementById: () => null,
        querySelectorAll: () => []
      },
      performance: { now: () => 1000 },
      console
    };
    vm.createContext(sandbox);
    vm.runInContext(readFileSync(new URL('../web/js/aircraft_registry.js', import.meta.url), 'utf8'), sandbox);
    vm.runInContext(readFileSync(new URL('../web/js/cockpit_pov.js', import.meta.url), 'utf8'), sandbox);
    vm.runInContext(readFileSync(new URL('../web/js/core.js', import.meta.url), 'utf8'), sandbox);
    vm.runInContext(readFileSync(new URL('../web/js/physics.js', import.meta.url), 'utf8'), sandbox);
    vm.runInContext(readFileSync(new URL('../web/js/ui.js', import.meta.url), 'utf8'), sandbox);
    vm.runInContext(readFileSync(new URL('../web/js/input.js', import.meta.url), 'utf8'), sandbox);
    return vm.runInContext('AirplaneGame', sandbox);
  };

  const AirplaneGame = loadFullSandbox();
  const targetListeners = {};
  const target = {
    clientHeight: 800,
    addEventListener(type, handler) { targetListeners[type] = handler; }
  };

  const game = Object.create(AirplaneGame.prototype);
  game.isPlaying = true;
  game.isDestroyed = false;
  game.screenPaused = false;
  game.currentPlaneType = 'a320';
  game.cameraMode = '1st';
  game.container = target;
  game.renderer = { domElement: target };
  game.camera = { zoom: 1, updateProjectionMatrix() {} };
  game.updateGearUI = () => {};
  game.loadGLBPreset = () => {};
  game.showPopup = () => {};
  game.restoreUserSettings();
  const cs = game.ensureCameraState();
  game.setupCameraDragControls();

  // Adjust A320 cockpit POV with two fingers (pan + pinch spread) and release to persist
  targetListeners.pointerdown({ pointerId: 1, pointerType: 'touch', button: 0, clientX: 200, clientY: 200, target });
  targetListeners.pointerdown({ pointerId: 2, pointerType: 'touch', button: 0, clientX: 300, clientY: 200, target });
  windowListeners.pointermove({ pointerId: 1, clientX: 120, clientY: 260 });
  windowListeners.pointermove({ pointerId: 2, clientX: 280, clientY: 260 });
  windowListeners.pointerup({ pointerId: 2 });
  windowListeners.pointerup({ pointerId: 1 });

  const savedA320 = { x: cs.cockpitOffsetX, y: cs.cockpitOffsetY, z: cs.cockpitOffsetZ };
  assert.ok(Math.abs(savedA320.x) > 0.2 && Math.abs(savedA320.y) > 0.2 && savedA320.z < -0.2);

  // Switch to MD500 -> starts at 0, adjust MD500 cockpit POV separately
  game.switchAircraft('md500', { deferLoad: true });
  assert.equal(cs.cockpitOffsetX, 0);
  assert.equal(cs.cockpitOffsetY, 0);
  assert.equal(cs.cockpitOffsetZ, 0);

  targetListeners.pointerdown({ pointerId: 3, pointerType: 'touch', button: 0, clientX: 200, clientY: 200, target });
  targetListeners.pointerdown({ pointerId: 4, pointerType: 'touch', button: 0, clientX: 300, clientY: 200, target });
  windowListeners.pointermove({ pointerId: 3, clientX: 250, clientY: 160 });
  windowListeners.pointermove({ pointerId: 4, clientX: 330, clientY: 160 });
  windowListeners.pointerup({ pointerId: 4 });
  windowListeners.pointerup({ pointerId: 3 });

  const savedMd500 = { x: cs.cockpitOffsetX, y: cs.cockpitOffsetY, z: cs.cockpitOffsetZ };
  assert.ok(savedMd500.x < -0.05 && savedMd500.y < -0.05 && savedMd500.z > 0.02);

  // Switch back to A320 -> restores A320 saved XYZ; switch to untouched B747 -> 0,0,0
  game.switchAircraft('a320', { deferLoad: true });
  assert.ok(Math.abs(cs.cockpitOffsetX - savedA320.x) < 1e-4);
  assert.ok(Math.abs(cs.cockpitOffsetY - savedA320.y) < 1e-4);
  assert.ok(Math.abs(cs.cockpitOffsetZ - savedA320.z) < 1e-4);

  game.switchAircraft('b747', { deferLoad: true });
  assert.equal(cs.cockpitOffsetX, 0);
  assert.equal(cs.cockpitOffsetY, 0);
  assert.equal(cs.cockpitOffsetZ, 0);

  // Switch back to MD500 so MD500 is the persisted plane, then simulate full page reload
  game.switchAircraft('md500', { deferLoad: true });
  const ReloadedGame = loadFullSandbox();
  const reloaded = Object.create(ReloadedGame.prototype);
  reloaded.currentPlaneType = 'a320';
  reloaded.updateGearUI = () => {};
  reloaded.loadGLBPreset = () => {};
  reloaded.showPopup = () => {};
  reloaded.restoreUserSettings();
  const reloadedCs = reloaded.ensureCameraState();

  assert.equal(reloaded.currentPlaneType, 'md500');
  assert.ok(Math.abs(reloadedCs.cockpitOffsetX - savedMd500.x) < 1e-4, 'reloaded MD500 restores X');
  assert.ok(Math.abs(reloadedCs.cockpitOffsetY - savedMd500.y) < 1e-4, 'reloaded MD500 restores Y');
  assert.ok(Math.abs(reloadedCs.cockpitOffsetZ - savedMd500.z) < 1e-4, 'reloaded MD500 restores Z');

  // Resetting POV on MD500 clears MD500 saved entry while keeping A320 saved entry intact
  reloaded.resetCameraLook();
  assert.equal(reloadedCs.cockpitOffsetX, 0);
  assert.equal(reloadedCs.cockpitOffsetY, 0);
  assert.equal(reloadedCs.cockpitOffsetZ, 0);

  reloaded.switchAircraft('a320', { deferLoad: true });
  assert.ok(Math.abs(reloadedCs.cockpitOffsetX - savedA320.x) < 1e-4, 'A320 saved X survives MD500 reset');
  assert.ok(Math.abs(reloadedCs.cockpitOffsetY - savedA320.y) < 1e-4, 'A320 saved Y survives MD500 reset');
  assert.ok(Math.abs(reloadedCs.cockpitOffsetZ - savedA320.z) < 1e-4, 'A320 saved Z survives MD500 reset');

  // Reloading again confirms MD500 reset stayed cleared
  reloaded.switchAircraft('md500', { deferLoad: true });
  const reloadedAfterReset = Object.create(ReloadedGame.prototype);
  reloadedAfterReset.currentPlaneType = 'a320';
  reloadedAfterReset.restoreUserSettings();
  const resetCs = reloadedAfterReset.ensureCameraState();
  assert.equal(resetCs.cockpitOffsetX, 0);
  assert.equal(resetCs.cockpitOffsetY, 0);
  assert.equal(resetCs.cockpitOffsetZ, 0);
});
