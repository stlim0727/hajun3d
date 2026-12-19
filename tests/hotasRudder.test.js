import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const inputSrc = fs.readFileSync(path.resolve(__dirname, '../web/js/input.js'), 'utf8');

function createHarness(gamepad) {
  function AirplaneGame() {
    this.hotasState = {
      connected: false,
      id: '',
      rawName: '',
      mode: 'tca_airbus',
      pitch: 0,
      roll: 0,
      yaw: 0,
      throttle: 0,
      hasThrottleAxis: false,
      lastThrottleRaw: null,
      throttleAxisIndex: 2,
      rudderAxisIndex: 3,
      useTwistRudder: true,
      invertThrottle: false,
      rollCenter: 0,
      pitchCenter: 0,
      yawCenter: 0,
      rawAxes: [],
      buttons: {},
      prevButtons: {}
    };
    this.hotasExpo = 1.25;
    this.keys = { brake: false };
    this.popups = [];
  }
  AirplaneGame.prototype.showPopup = function (msg) { this.popups.push(msg); };
  AirplaneGame.prototype.updateHOTASModalUI = function () {};

  const sandbox = {
    AirplaneGame,
    THREE: {
      MathUtils: {
        lerp: (a, b, t) => a + (b - a) * t,
        clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v))
      }
    },
    window: { addEventListener() {} },
    document: { getElementById() { return null; } },
    navigator: { getGamepads: () => [gamepad] },
    Math, Number, Object, Array, String, Boolean, console
  };
  vm.runInNewContext(inputSrc, sandbox);
  return new AirplaneGame();
}

test('Thrustmaster T.Flight HOTAS One auto-maps twist rudder to axis 5 and drives yaw', () => {
  const pad = {
    id: 'T.Flight Hotas One (Vendor: 044f Product: b68d)',
    connected: true,
    axes: [0, 0, 1.0, 0, 0, 0, 0],
    buttons: []
  };
  const game = createHarness(pad);

  // Initial poll connects and locks axis 5
  game.pollHOTAS(0.016);
  assert.equal(game.hotasState.connected, true);
  assert.equal(game.hotasState.mode, 'hotas_one');
  assert.equal(game.hotasState.rudderAxisIndex, 5);
  assert.equal(game.hotasState.yaw, 0);

  // Twist right on axis 5
  pad.axes[5] = 0.75;
  game.pollHOTAS(0.016);
  assert.ok(game.hotasState.yaw > 0.5, `Expected positive rudder yaw on right twist, got ${game.hotasState.yaw}`);

  // Twist left on axis 5
  pad.axes[5] = -0.80;
  game.pollHOTAS(0.016);
  assert.ok(game.hotasState.yaw < -0.5, `Expected negative rudder yaw on left twist, got ${game.hotasState.yaw}`);
});

test('Auto-detects active twist rudder axis on generic HOTAS when default axis 3 is idle', () => {
  const pad = {
    id: 'Generic Flight Stick',
    connected: true,
    axes: [0, 0, 0.5, 0, 0, 0],
    buttons: []
  };
  const game = createHarness(pad);

  // Baseline capture at rest
  game.pollHOTAS(0.016);
  assert.equal(game.hotasState.rudderAxisIndex, 3);

  // User twists axis 4 while axis 3 remains idle
  pad.axes[4] = 0.65;
  game.pollHOTAS(0.016);
  assert.equal(game.hotasState.rudderAxisIndex, 4);
  assert.ok(game.hotasState.yaw > 0.4, `Expected auto-detected axis 4 to drive yaw, got ${game.hotasState.yaw}`);
});
