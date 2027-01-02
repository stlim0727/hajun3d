import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as THREE from 'three';

function loadHelicopterStack(initialStorage = {}) {
  const storage = new Map(Object.entries(initialStorage));
  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
  };
  const sandbox = {
    THREE,
    localStorage,
    Math,
    Number,
    Object,
    Array,
    String,
    Boolean,
    console,
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  vm.createContext(sandbox);

  for (const file of [
    'web/js/flightsim_core_bundle.js',
    'web/js/helicopter_realism.js',
    'web/js/flight_dynamics.js',
    'web/js/helicopter_synth.js',
  ]) {
    vm.runInContext(readFileSync(file, 'utf8'), sandbox);
  }
  return { sandbox, storage };
}

test('HelicopterRealism defaults to realistic mode (SAS OFF, manual anti-torque) and persists toggle', () => {
  const { sandbox, storage } = loadHelicopterStack();
  const HR = sandbox.HelicopterRealism;
  const f3d = sandbox.FlightSimCore;

  assert.equal(HR.getMode(), 'realistic');
  assert.equal(HR.isRealisticMode(), true);

  const heli = new f3d.HelicopterPhysics(f3d.MD500_SPECS);
  HR.applyModeToCore(heli);
  assert.equal(heli.sasEnabled, false, 'Realistic default must disable SAS');
  assert.equal(heli.yawAssist, false, 'Realistic default must disable yawAssist');

  const next = HR.toggleMode();
  assert.equal(next, 'assisted');
  assert.equal(storage.get(HR.STORAGE_KEY), 'assisted');
  HR.applyModeToCore(heli);
  assert.equal(heli.sasEnabled, true);
  assert.equal(heli.yawAssist, true);

  // Fresh context restores persisted assisted mode
  const reloaded = loadHelicopterStack({ [HR.STORAGE_KEY]: 'assisted' });
  assert.equal(reloaded.sandbox.HelicopterRealism.getMode(), 'assisted');
});

test('HelicopterRealism supports independent SAS and YAW-A toggles like flight3d', () => {
  const { sandbox } = loadHelicopterStack();
  const HR = sandbox.HelicopterRealism;
  const f3d = sandbox.FlightSimCore;
  const heli = new f3d.HelicopterPhysics(f3d.MD500_SPECS);
  const game = { _helicopterCore: heli, showPopup: () => {} };

  HR.applyModeToCore(heli);
  assert.equal(heli.sasEnabled, false);
  assert.equal(heli.yawAssist, false);

  // Toggle YAW-A ON independently; must persist across repeated applyModeToCore steps
  assert.equal(HR.toggleYawAssistForGame(game), true);
  assert.equal(heli.yawAssist, true);
  assert.equal(heli.sasEnabled, false);
  HR.applyModeToCore(heli);
  assert.equal(heli.yawAssist, true, 'YAW-A override must survive per-step applyModeToCore');
  assert.equal(heli.sasEnabled, false);

  // Tail rotor failure always disables yawAssist regardless of override
  heli.tailRotorFailed = true;
  HR.applyModeToCore(heli);
  assert.equal(heli.yawAssist, false, 'Tail rotor failure must force yawAssist off');
  heli.tailRotorFailed = false;

  // Toggle SAS ON independently
  assert.equal(HR.toggleSasForGame(game), true);
  assert.equal(heli.sasEnabled, true);
  assert.equal(heli.yawAssist, true);

  // Switching mode clears per-toggle overrides back to mode defaults
  assert.equal(HR.toggleModeForGame(game), 'assisted');
  assert.equal(heli.sasEnabled, true);
  assert.equal(heli.yawAssist, true);
  assert.equal(HR.toggleModeForGame(game), 'realistic');
  assert.equal(heli.sasEnabled, false);
  assert.equal(heli.yawAssist, false);
});

test('Realistic mode demands manual anti-torque pedal on collective liftoff and applies rotor lag', () => {
  const { sandbox } = loadHelicopterStack();
  const f3d = sandbox.FlightSimCore;
  const HR = sandbox.HelicopterRealism;
  const Strat = sandbox.FlightDynamics.HelicopterDynamicsStrategy;

  const core = new f3d.HelicopterPhysics(f3d.MD500_SPECS);
  core.reset({ x: 0, y: 20, z: 0, engineOn: true });
  core.onGround = false;

  const strategy = new Strat({
    core,
    config: f3d.MD500_CONFIG,
    specs: f3d.MD500_SPECS,
    realism: HR,
  });

  // Step 1: Rotor lag should prevent instantaneous 100% collective jump
  const firstStep = strategy.step(0.016, { throttle: 0.9, elevator: 0, aileron: 0, rudder: 0 }, {
    throttle: 0.9, engineOn: true, groundAt: () => 0, isDestroyed: false,
  });
  assert.ok(firstStep.telemetry.collectiveInput < 0.4, `Expected lagged collective < 0.4, got ${firstStep.telemetry.collectiveInput}`);

  // Step for 0.8s with zero pedal -> main rotor reaction torque must yaw nose right (wy < 0)
  let out = firstStep;
  for (let i = 0; i < 45; i++) {
    out = strategy.step(0.016, { throttle: 0.65, elevator: 0, aileron: 0, rudder: 0 }, {
      throttle: 0.65, engineOn: true, groundAt: () => 0, isDestroyed: false,
    });
  }
  assert.ok(out.telemetry.angularVelocity[1] < -0.2, `Expected uncompensated main rotor torque yaw < -0.2, got ${out.telemetry.angularVelocity[1]}`);

  // Applying left pedal (rudder < 0) counters right yaw
  const yawBeforePedal = out.telemetry.angularVelocity[1];
  for (let i = 0; i < 30; i++) {
    out = strategy.step(0.016, { throttle: 0.65, elevator: 0, aileron: 0, rudder: -0.65 }, {
      throttle: 0.65, engineOn: true, groundAt: () => 0, isDestroyed: false,
    });
  }
  assert.ok(out.telemetry.angularVelocity[1] > yawBeforePedal + 0.3, 'Left anti-torque pedal must arrest right yaw');
});

test('Vortex Ring State (VRS) collapses lift when descending vertically at low speed and clears with forward speed', () => {
  const { sandbox } = loadHelicopterStack();
  const f3d = sandbox.FlightSimCore;
  const HR = sandbox.HelicopterRealism;

  const core = new f3d.HelicopterPhysics(f3d.MD500_SPECS);
  core.reset({ x: 0, y: 120, z: 0, engineOn: true });
  core.onGround = false;
  core.agl = 118;
  core.velocity = [0, -6.5, -1.0]; // Steep low-speed descent right into vortex ring
  const state = HR.createRealismState(0.75);
  const tel = core.getTelemetry();
  const vyBefore = core.velocity[1];

  const realism = HR.applyRealismPostStep(
    core, tel, state,
    { collective: 0.85, elevator: 0, aileron: 0, rudder: 0 },
    0.05, f3d.MD500_SPECS, 'realistic'
  );
  assert.ok(realism.vrsIntensity > 0.5, `Expected strong VRS intensity, got ${realism.vrsIntensity}`);
  assert.ok(core.velocity[1] < vyBefore - 0.3, 'VRS with high collective must cause additional sink acceleration');
  assert.ok(realism.primaryAlert.includes('VRS'));

  // Escape VRS by flying forward at 20 m/s
  core.velocity = [0, -6.5, -20.0];
  const escaped = HR.applyRealismPostStep(
    core, core.getTelemetry(), state,
    { collective: 0.55, elevator: 0, aileron: 0, rudder: 0 },
    0.05, f3d.MD500_SPECS, 'realistic'
  );
  assert.equal(escaped.vrsIntensity, 0, 'Forward airspeed must clear Vortex Ring State');
});

test('Retreating blade stall, over-torque gearbox failure, hard landing, and Low-RPM horn work continuously', () => {
  const { sandbox } = loadHelicopterStack();
  const f3d = sandbox.FlightSimCore;
  const HR = sandbox.HelicopterRealism;

  // 1. Retreating blade stall at high forward speed (~74 m/s)
  const core = new f3d.HelicopterPhysics(f3d.MD500_SPECS);
  core.reset({ x: 0, y: 150, z: 0, engineOn: true });
  core.onGround = false;
  core.agl = 148;
  core.velocity = [0, 0, -74];
  core.thrustN = f3d.MD500_SPECS.massKg * 9.81 * 1.15;
  const state = HR.createRealismState(0.75);
  const rbs = HR.applyRealismPostStep(
    core, core.getTelemetry(), state,
    { collective: 0.75, elevator: 0, aileron: 0, rudder: 0 },
    0.05, f3d.MD500_SPECS, 'realistic'
  );
  assert.ok(rbs.rbsIntensity > 0.35, `Expected retreating blade stall > 0.35, got ${rbs.rbsIntensity}`);
  assert.ok(core.angularVelocity[0] > 0.01, 'Retreating blade stall must pitch nose up');
  assert.ok(core.angularVelocity[2] > 0.01, 'Retreating blade stall must roll toward retreating left side');

  // 2. Sustained over-torque fails engine into autorotation
  core.velocity = [0, 0, -10];
  core.torquePct = 115;
  let otOut = null;
  for (let i = 0; i < 80; i++) {
    otOut = HR.applyRealismPostStep(
      core, core.getTelemetry(), state,
      { collective: 0.98, elevator: 0, aileron: 0, rudder: 0 },
      0.05, f3d.MD500_SPECS, 'realistic'
    );
    if (otOut.overTorqueFailure) break;
  }
  assert.equal(otOut.overTorqueFailure, true, 'Sustained redline over-torque must trigger engine failure');
  assert.equal(core.engineOn, false);

  // 3. Low rotor RPM alarm triggers cockpit horn in HelicopterSynthesizer
  core.rotorOmega = core.omegaNominal * 0.86;
  const lowRpm = HR.applyRealismPostStep(
    core, core.getTelemetry(), state,
    { collective: 0.65, elevator: 0, aileron: 0, rudder: 0 },
    0.05, f3d.MD500_SPECS, 'realistic'
  );
  assert.equal(lowRpm.lowRpmAlarm, true);

  // 4. Hard landing crash detection on high-sink touchdown
  state.prevOnGround = false;
  state.prevVsi = -6.4;
  core.onGround = true;
  core.agl = 0;
  const crashOut = HR.applyRealismPostStep(
    core, core.getTelemetry(), state,
    { collective: 0.1, elevator: 0, aileron: 0, rudder: 0 },
    0.016, f3d.MD500_SPECS, 'realistic'
  );
  assert.equal(crashOut.hardLanding?.severity, 'crash');
});

test('Mobile friction pedals and HOTAS precision tuning adapt to helicopter realistic mode', () => {
  const { sandbox } = loadHelicopterStack();
  const HR = sandbox.HelicopterRealism;

  const heliGame = { _helicopterCore: { trimPitch: 0, trimRoll: 0 } };
  const jetGame = { _helicopterCore: null };

  assert.equal(HR.isFrictionPedalActive(heliGame), true);
  assert.equal(HR.isFrictionPedalActive(jetGame), false);
  assert.equal(HR.formatRudderReadout(heliGame, -0.32), 'L 32%');
  assert.equal(HR.formatRudderReadout(jetGame, -0.5), '-15°');

  const heliHotas = HR.getHotasRudderTuning(heliGame);
  const jetHotas = HR.getHotasRudderTuning(jetGame);
  assert.ok(heliHotas.deadzone < jetHotas.deadzone, 'Helicopter HOTAS twist rudder should have tighter deadzone');
  assert.ok(heliHotas.stepThrottle < jetHotas.stepThrottle, 'Helicopter HOTAS LB/RB collective step should be finer');

  // Assisted mode disables friction pedals (restores spring centering)
  HR.setMode('assisted');
  assert.equal(HR.isFrictionPedalActive(heliGame), false);
});
