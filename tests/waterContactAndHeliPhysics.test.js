import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as THREE from 'three';

function loadWaterAndHeliStack() {
  const storage = new Map();
  const sandbox = {
    THREE,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    document: {
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      body: { classList: { add() {}, remove() {} } },
    },
    location: { href: 'https://example.test/', search: '' },
    navigator: { userAgent: 'node-test' },
    performance: { now: () => 0 },
    Math,
    Number,
    Object,
    Array,
    String,
    Boolean,
    console,
    setTimeout,
    clearTimeout,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  for (const file of [
    'web/js/flightsim_core_bundle.js',
    'web/js/aircraft_registry.js',
    'web/js/ground_surface.js',
    'web/js/water_contact.js',
    'web/js/helicopter_realism.js',
    'web/js/flight_dynamics.js',
    'web/js/core.js',
    'web/js/config.js',
    'web/js/effects.js',
    'web/js/physics.js',
  ]) {
    vm.runInContext(readFileSync(file, 'utf8'), sandbox, { filename: file });
  }
  return sandbox;
}

test('WaterContact resolves unified profiles across amphibian, landplane, helicopter, and float-helicopter', () => {
  const sandbox = loadWaterAndHeliStack();
  const { WaterContact, DEFAULT_AIRCRAFT_REGISTRY, FlightSimCore } = sandbox;

  const amphib = WaterContact.resolveProfile(DEFAULT_AIRCRAFT_REGISTRY.get('amphibian'));
  const jet = WaterContact.resolveProfile(DEFAULT_AIRCRAFT_REGISTRY.get('a320'));
  const heli = WaterContact.resolveProfile(DEFAULT_AIRCRAFT_REGISTRY.get('md500'), FlightSimCore.MD500_SPECS);
  const floatHeli = WaterContact.resolveProfile({
    capabilities: { isHelicopter: true, hasFloats: true },
  }, FlightSimCore.MD500_SPECS);

  assert.equal(amphib.watertight, true);
  assert.equal(amphib.canTakeoffFromWater, true);
  assert.equal(amphib.limits.maxSinkRate, 5.5);

  assert.equal(jet.buoyantHull, true);
  assert.equal(jet.watertight, false);
  assert.equal(jet.limits.maxSinkRate, 4.5);

  assert.equal(heli.isHelicopter, true);
  assert.equal(heli.buoyantHull, false);
  assert.equal(heli.watertight, false);
  assert.equal(heli.limits.maxSinkRate, 4.2);
  assert.equal(heli.limits.maxSpeedMs, 28);
  assert.ok(heli.capsizeTorqueFactor > 0, 'Non-float helicopter must have top-heavy capsize tendency when flooding');

  assert.equal(floatHeli.watertight, true);
  assert.equal(floatHeli.canTakeoffFromWater, true);
  assert.equal(floatHeli.floodRatePerSec, 0);
  assert.equal(floatHeli.capsizeTorqueFactor, 0);
});

test('WaterContact aligns fixed-wing water elevation with live 3D Tiles bays and rejects bridge decks', () => {
  const sandbox = loadWaterAndHeliStack();
  const { WaterContact } = sandbox;

  const ctx = { groundY: 6.84, _flight3dGroundOffset: 3.5, _terrainSurfaceSeaSimY: -4.84 };
  // Haneda bay 3D Tiles water at -20.2m -> simY = -20.2 - 6.84 + 3.5 = -23.54
  const hanedaSimY = WaterContact.resolveFlight3dWaterLevelSimY(
    ctx, -766, -1622, { surfaceY: -20.2 }, true, () => false
  );
  assert.ok(Math.abs(hanedaSimY - (-23.54)) < 1e-6, `Expected -23.54, got ${hanedaSimY}`);

  // Bridge deck (+18m) over water stays non-water (-100)
  const bridgeSimY = WaterContact.resolveFlight3dWaterLevelSimY(
    ctx, -66, -3098, { surfaceY: 18.0 }, true, () => false
  );
  assert.equal(bridgeSimY, -100.0);

  // Legacy ocean fallback without tile cache preserves _terrainSurfaceSeaSimY
  const legacySeaSimY = WaterContact.resolveFlight3dWaterLevelSimY(
    ctx, 0, -10000, null, null, () => false
  );
  assert.equal(legacySeaSimY, -4.84);
});

test('MD500 collective-0 cruise descent stays pitch-stable, disengages governor clutch, and hits water with hull (not +53deg tail strike)', () => {
  const sandbox = loadWaterAndHeliStack();
  const { FlightSimCore, FlightDynamics, DEFAULT_AIRCRAFT_REGISTRY } = sandbox;
  const f3d = FlightSimCore;
  const Strat = FlightDynamics.HelicopterDynamicsStrategy;

  const waterY = -20.2;
  const core = new f3d.HelicopterPhysics(f3d.MD500_SPECS);
  core.reset({ x: 0, y: 25, z: 0, headingRad: 0, engineOn: true });
  core.velocity = [0, 0, -50];
  core.onGround = false;

  const strat = new Strat({
    core,
    config: f3d.MD500_CONFIG,
    specs: f3d.MD500_SPECS,
    descriptor: DEFAULT_AIRCRAFT_REGISTRY.get('md500'),
    detectRotorStrike: f3d.detectRotorStrike,
  });
  const surfaceAt = () => ({ isWater: true, waterY, surfaceY: waterY, seabedY: waterY - 45 });

  let maxPitchDeg = 0;
  let maxNrPct = 0;
  let minTqAfterSettled = Infinity;
  let crashEv = null;
  let finalOut = null;

  for (let i = 0; i < 600; i++) {
    const out = strat.step(1 / 60, { throttle: 0, elevator: 0, aileron: 0, rudder: 0 }, {
      throttle: 0,
      engineOn: true,
      surfaceAt,
      isDestroyed: false,
    });
    finalOut = out;
    const euler = new THREE.Euler(0, 0, 0, 'YXZ').setFromQuaternion(new THREE.Quaternion(...out.telemetry.quaternion));
    const pitchDeg = Math.abs(euler.x * (180 / Math.PI));
    if (pitchDeg > maxPitchDeg) maxPitchDeg = pitchDeg;
    if (out.n1 > maxNrPct) maxNrPct = out.n1;
    if (i >= 90 && Number.isFinite(out.telemetry.torquePct)) {
      minTqAfterSettled = Math.min(minTqAfterSettled, out.telemetry.torquePct);
    }
    crashEv = out.waterEvents.find((e) => e.type === 'waterCrash') || null;
    if (crashEv) break;
  }

  assert.ok(crashEv, 'High-sink hands-off collective-0 descent into water must trigger waterCrash');
  assert.equal(crashEv.strikePart, undefined, `Must hit water with skids/hull first, not tail-rotor strike (got ${crashEv.strikePart})`);
  assert.ok(maxPitchDeg < 18, `T-tail pitch stability must prevent +53deg pitch runaway (got max ${maxPitchDeg.toFixed(1)} deg)`);
  assert.ok(minTqAfterSettled < 10.0, `Governed collective-0 descent must drop to low idle torque (<10%, got ${minTqAfterSettled.toFixed(1)}%)`);
  assert.ok(maxNrPct <= 106.5, `Autorotative NR must self-limit realistically <= 106.5% (got ${maxNrPct.toFixed(1)}%)`);
  assert.equal(finalOut.telemetry.onWater, true, 'Crash must occur on water contact');
  assert.equal(core.onGround, false, 'Helicopter must not hit a fake solid concrete ocean floor');

  // Verify freewheeling sprag clutch unloads engine torque to exact 0% during windmilling flare even with engineOn=true
  const fwCore = new f3d.HelicopterPhysics(f3d.MD500_SPECS);
  fwCore.reset({ x: 0, y: 250, z: 0, headingRad: 0, engineOn: true });
  fwCore.velocity = [0, -14, -40];
  fwCore.onGround = false;
  let fwTel = null;
  for (let i = 0; i < 60; i++) {
    fwTel = fwCore.step(1 / 60, { collective: 0, elevator: 0.25, aileron: 0, rudder: 0 }, () => 0);
  }
  assert.equal(fwTel.torquePct, 0, `Freewheeling sprag clutch must drop engine torque to 0% while windmilling (got ${fwTel.torquePct.toFixed(1)}%)`);
});

test('Helicopter engine-off autorotation sustains NR at low collective and bleeds NR under high collective', () => {
  const sandbox = loadWaterAndHeliStack();
  const { FlightSimCore, FlightDynamics, DEFAULT_AIRCRAFT_REGISTRY } = sandbox;
  const f3d = FlightSimCore;
  const Strat = FlightDynamics.HelicopterDynamicsStrategy;

  const runPowerOff = (collective) => {
    const core = new f3d.HelicopterPhysics(f3d.MD500_SPECS);
    core.reset({ x: 0, y: 200, z: 0, headingRad: 0, engineOn: false });
    core.rotorOmega = core.omegaNominal;
    core.velocity = [0, -3, -32];
    core.onGround = false;
    const strat = new Strat({
      core,
      config: f3d.MD500_CONFIG,
      specs: f3d.MD500_SPECS,
      descriptor: DEFAULT_AIRCRAFT_REGISTRY.get('md500'),
    });
    let out = null;
    for (let i = 0; i < 180; i++) {
      out = strat.step(1 / 60, { throttle: collective, elevator: 0, aileron: 0, rudder: 0 }, {
        throttle: collective,
        engineOn: false,
        groundAt: () => 0,
        isDestroyed: false,
      });
    }
    return out;
  };

  const lowCol = runPowerOff(0.0);
  const highCol = runPowerOff(0.75);

  assert.equal(lowCol.telemetry.torquePct, 0, 'Engine-off torque must remain 0%');
  assert.ok(lowCol.n1 >= 90 && lowCol.n1 <= 106.5, `Low-collective autorotation must sustain NR in 90-106.5% (got ${lowCol.n1.toFixed(1)}%)`);
  assert.ok(highCol.n1 < 85, `Pulling high collective with engine off must bleed NR below 85% (got ${highCol.n1.toFixed(1)}%)`);
});

test('Helicopter gentle level water ditching decelerates, floods, and does not stand rigidly on concrete', () => {
  const sandbox = loadWaterAndHeliStack();
  const { FlightSimCore, FlightDynamics, DEFAULT_AIRCRAFT_REGISTRY } = sandbox;
  const f3d = FlightSimCore;
  const Strat = FlightDynamics.HelicopterDynamicsStrategy;

  const waterY = -1.5;
  const core = new f3d.HelicopterPhysics(f3d.MD500_SPECS);
  core.reset({ x: 0, y: waterY + 1.45, z: 0, headingRad: 0, engineOn: false });
  core.rotorOmega = core.omegaNominal * 0.45;
  core.velocity = [0, -1.8, -10];
  core.onGround = false;

  const strat = new Strat({
    core,
    config: f3d.MD500_CONFIG,
    specs: f3d.MD500_SPECS,
    descriptor: DEFAULT_AIRCRAFT_REGISTRY.get('md500'),
    detectRotorStrike: f3d.detectRotorStrike,
  });
  const surfaceAt = () => ({ isWater: true, waterY, surfaceY: waterY, seabedY: waterY - 45 });

  let ditched = false;
  let crashed = false;
  let stopped = false;
  let maxFlooding = 0;
  let maxSubmersion = 0;

  for (let i = 0; i < 240; i++) {
    const out = strat.step(1 / 60, { throttle: 0.0, elevator: 0, aileron: 0, rudder: 0 }, {
      throttle: 0.0,
      engineOn: false,
      surfaceAt,
      isDestroyed: false,
    });
    if (out.waterEvents.some((e) => e.type === 'waterDitching')) ditched = true;
    if (out.waterEvents.some((e) => e.type === 'waterCrash')) crashed = true;
    if (out.waterEvents.some((e) => e.type === 'landingStopped')) stopped = true;
    maxFlooding = Math.max(maxFlooding, out.telemetry.waterFlooding || 0);
    maxSubmersion = Math.max(maxSubmersion, out.telemetry.waterSubmersion || 0);
  }

  assert.equal(ditched, true, 'Gentle level water contact must enter survivable waterDitching');
  assert.equal(crashed, false, 'Gentle level water ditching must not trigger instant catastrophic waterCrash');
  assert.equal(core.onGround, false, 'Helicopter must rest in water hydrodynamics, not solid ground springs');
  assert.ok(maxSubmersion > 0.3, `Skids must submerge into water instead of standing on top (got ${maxSubmersion.toFixed(2)}m)`);
  assert.ok(maxFlooding > 0.2, `Non-float helicopter must flood progressively on water (got ${maxFlooding.toFixed(2)})`);
  assert.equal(stopped, true, 'Hydrodynamic drag must decelerate ditched helicopter to stopped rescue state');
});

test('WaterContact crash severity calibrates tail-rotor water strike G and lightweight sub-MJ kinetic energy', () => {
  const sandbox = loadWaterAndHeliStack();
  const { WaterContact } = sandbox;

  const tailGraze = WaterContact.adjustCrashImpactMetrics('해상 테일 로터 수면 충돌 추락', 113, 4.8, {
    strikePart: 'tail-rotor',
    isHelicopter: true,
    isWater: true,
    massKg: 1100,
  });
  assert.ok(tailGraze.estimatedG < 14, `Tail-rotor graze should not report airliner wall-impact G (got ${tailGraze.estimatedG}G)`);
  assert.ok(tailGraze.kineticEnergy > 0.4 && tailGraze.kineticEnergy < 0.8, `1.1t helicopter at 113km/h must report ~0.55MJ (got ${tailGraze.kineticEnergy}MJ)`);

  const heavyJet = WaterContact.adjustCrashImpactMetrics('해상 고속 격돌 추락', 320, 12.0, {
    isWater: true,
    massKg: 150000,
  });
  assert.ok(heavyJet.estimatedG >= 50, `Heavy airliner high-speed water slam must preserve high G (got ${heavyJet.estimatedG}G)`);
  assert.ok(heavyJet.kineticEnergy >= 500, `Heavy airliner kinetic energy must remain in hundreds of MJ (got ${heavyJet.kineticEnergy}MJ)`);
});

test('Textbook FAA engine-off autorotation procedure lands safely on both land and water', () => {
  const sandbox = loadWaterAndHeliStack();
  const { FlightSimCore, FlightDynamics, DEFAULT_AIRCRAFT_REGISTRY } = sandbox;
  const f3d = FlightSimCore;
  const Strat = FlightDynamics.HelicopterDynamicsStrategy;
  const desc = DEFAULT_AIRCRAFT_REGISTRY.get('md500');

  for (const overWater of [false, true]) {
    const core = new f3d.HelicopterPhysics(f3d.MD500_SPECS);
    core.reset({ x: 0, y: 180, z: 0, headingRad: 0, engineOn: false });
    core.rotorOmega = core.omegaNominal;
    core.velocity = [0, 0, -32];
    core.onGround = false;

    const strat = new Strat({
      core,
      config: f3d.MD500_CONFIG,
      specs: f3d.MD500_SPECS,
      descriptor: desc,
      detectRotorStrike: f3d.detectRotorStrike,
    });
    const surfaceAt = () => (overWater
      ? { isWater: true, waterY: 0, surfaceY: 0, seabedY: -45 }
      : { isWater: false, waterY: -Infinity, surfaceY: 0, seabedY: 0 });

    let touched = false;
    let ditched = false;
    let stopped = false;
    let crashed = false;
    let touchdownIge = 1;

    for (let i = 0; i < 1800; i++) {
      const euler = new THREE.Euler(0, 0, 0, 'YXZ').setFromQuaternion(new THREE.Quaternion(...core.quaternion));
      const pitchDeg = euler.x * (180 / Math.PI);
      const rollDeg = euler.z * (180 / Math.PI);
      const agl = Math.max(0, core.position[1] + f3d.MD500_SPECS.skidBottomY);
      const gs = Math.hypot(core.velocity[0], core.velocity[2]);
      const vsi = core.velocity[1];

      let col = 0;
      let elev = 0;
      const ail = Math.max(-0.8, Math.min(0.8, rollDeg * 0.12 + core.angularVelocity[2] * 0.55));
      const rud = Math.max(-0.6, Math.min(0.6, core.angularVelocity[1] * 0.6));
      if (!touched) {
        if (agl > 40) {
          col = 0.0;
          const targetPitch = gs > 31 ? 4 : (gs < 26 ? -4 : 0);
          elev = Math.max(-0.7, Math.min(0.7, (targetPitch - pitchDeg) * 0.08 - core.angularVelocity[0] * 0.4));
        } else if (agl > 5.5) {
          col = 0.0;
          const targetPitch = gs > 4 ? 24 : 5;
          elev = Math.max(-0.8, Math.min(1.0, (targetPitch - pitchDeg) * 0.12 - core.angularVelocity[0] * 0.4));
        } else {
          const targetPitch = 1.0;
          elev = Math.max(-0.9, Math.min(0.9, (targetPitch - pitchDeg) * 0.16 - core.angularVelocity[0] * 0.5));
          col = Math.max(0.25, Math.min(0.95, (-vsi - 0.6) * 0.24 + 0.55));
        }
      } else {
        col = 0;
        elev = Math.max(-0.4, Math.min(0.4, (0 - pitchDeg) * 0.08 - core.angularVelocity[0] * 0.5));
      }

      const out = strat.step(1 / 60, { throttle: col, elevator: elev, aileron: ail, rudder: rud }, {
        throttle: col,
        engineOn: false,
        surfaceAt,
        isDestroyed: false,
      });
      if (out.waterEvents.some((x) => x.type === 'waterDitching')) ditched = true;
      if (!touched && (out.isOnGround || out.telemetry.onWater)) {
        touched = true;
        touchdownIge = out.telemetry.groundEffect || 1;
      }
      if (out.waterEvents.some((x) => x.type === 'waterCrash') || out.rotorStrike || out.realism?.hardLanding?.severity === 'crash') {
        crashed = true;
        break;
      }
      if (out.waterEvents.some((x) => x.type === 'landingStopped') || (!overWater && touched && out.groundSpeed < 0.5)) {
        stopped = true;
        break;
      }
    }

    const label = overWater ? 'water' : 'land';
    assert.equal(touched, true, `Autorotation on ${label} must reach touchdown`);
    assert.ok(touchdownIge > 1.25, `Autorotation on ${label} must receive IGE cushion (got ${touchdownIge.toFixed(2)})`);
    assert.equal(crashed, false, `Textbook autorotation on ${label} must not crash`);
    assert.equal(stopped, true, `Textbook autorotation on ${label} must come to a safe stop`);
    if (overWater) {
      assert.equal(ditched, true, 'Water autorotation must trigger survivable waterDitching');
    }
  }
});

test('Low-sink grazing tail-rotor strike during autorotation flare damages tail rotor without instant fireball explosion', () => {
  const sandbox = loadWaterAndHeliStack();
  const { FlightSimCore, FlightDynamics, DEFAULT_AIRCRAFT_REGISTRY } = sandbox;
  const f3d = FlightSimCore;
  const Strat = FlightDynamics.HelicopterDynamicsStrategy;

  // Exact Haneda flare geometry: AGL ~1.25m, +26.4 deg pitch-up, zero sink (+0.13 m/s), 30.7 m/s forward
  const core = new f3d.HelicopterPhysics(f3d.MD500_SPECS);
  core.reset({ x: 0, y: 2.63, z: 0, headingRad: 0, engineOn: true });
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(26.4 * Math.PI / 180, 0, 0, 'YXZ'));
  core.quaternion = [q.x, q.y, q.z, q.w];
  core.velocity = [0, 0.13, -30.7];
  core.onGround = false;

  const strat = new Strat({
    core,
    config: f3d.MD500_CONFIG,
    specs: f3d.MD500_SPECS,
    descriptor: DEFAULT_AIRCRAFT_REGISTRY.get('md500'),
    detectRotorStrike: f3d.detectRotorStrike,
  });

  const out = strat.step(1 / 60, { throttle: 0, elevator: 0.15, aileron: 0, rudder: 0.8 }, {
    throttle: 0,
    engineOn: true,
    groundAt: () => 0,
    isDestroyed: false,
  });

  assert.equal(out.rotorStrike, null, 'Low-sink tail-rotor graze must NOT trigger terminal crash/explosion');
  assert.ok(out.tailStrike, 'Low-sink tail-rotor graze must emit non-fatal tailStrike damage event');
  assert.equal(out.tailStrike.firstFailure, true);
  assert.equal(strat.realismState.tailRotorFailed, true, 'Tail-rotor damage must disable anti-torque authority');
  assert.ok(out.telemetry.angularVelocity[0] < 0, 'Tail stinger bounce must nudge nose downward toward level');

  // Next frame: rudder pedal input must be zeroed out due to lost tail rotor
  const next = strat.step(1 / 60, { throttle: 0, elevator: -0.4, aileron: 0, rudder: 1.0 }, {
    throttle: 0,
    engineOn: true,
    groundAt: () => 0,
    isDestroyed: false,
  });
  assert.equal(next.realism.tailRotorFailed, true);
  assert.ok(Math.abs(next.telemetry.angularVelocity[1]) < 0.2, 'At torque 0% autorotation, lost tail rotor stays controllable');
});

test('Low-energy main-rotor ground strike uses mechanical breakup (no fireball) while keeping fuselage intact', () => {
  const sandbox = loadWaterAndHeliStack();
  const AirplaneGame = vm.runInContext('AirplaneGame', sandbox);
  const { THREE } = sandbox;
  const game = Object.create(AirplaneGame.prototype);

  let massiveFireballCalled = false;
  let explosionSoundCalled = false;
  let cautionChimeCalled = false;
  let debrisSpawned = false;
  game.currentPlaneType = 'md500';
  game.isDestroyed = false;
  game.isPlaying = true;
  game.speed = 0.2;
  game.verticalSpeed = -0.8;
  game.planeGroup = {
    visible: true,
    position: new THREE.Vector3(0, 1.5, 0),
    rotation: new THREE.Euler(0, 0, 0),
    quaternion: new THREE.Quaternion(),
  };
  game.clearGPWS = () => {};
  game.stopJetSound = () => {};
  game.playExplosionSound = () => { explosionSoundCalled = true; };
  game.playCautionChime = () => { cautionChimeCalled = true; };
  game.applyBodyContactSparks = () => {};
  game.spawnAirframeDebris = () => { debrisSpawned = true; };
  game.createMassiveExplosion = () => { massiveFireballCalled = true; };
  game.showPopup = () => {};
  game.displayPassengerDialogue = () => {};
  game.showLobbyResult = () => {};
  sandbox.setTimeout = () => 0;

  game.triggerExplosion('로터 지면 접촉 파손 (rotor-strike)', {
    isHelicopter: true,
    strikePart: 'main-rotor',
    noFireball: true,
    sinkRate: 0.8,
    speedMs: 12,
  });

  assert.equal(massiveFireballCalled, false, 'Low-energy rotor strike must not detonate a jet-fuel fireball');
  assert.equal(explosionSoundCalled, false, 'Low-energy rotor strike must not play giant explosion detonation');
  assert.equal(debrisSpawned, false, 'Low-energy rotor strike must not shred fuselage into airliner debris chunks');
  assert.equal(game.planeGroup.visible, true, 'Intact helicopter fuselage must remain visible with detached blades');
  assert.equal(cautionChimeCalled, true);
});
