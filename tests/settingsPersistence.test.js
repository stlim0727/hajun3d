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
