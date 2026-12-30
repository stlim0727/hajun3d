import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { compareWithBaseline } from '../scripts/check-arch-metrics.mjs';

function loadArchModules() {
  const sandbox = {};
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const file of ['aircraft_registry.js', 'domain_events.js', 'flight_dynamics.js', 'spawn_resolver.js']) {
    vm.runInContext(readFileSync(`web/js/${file}`, 'utf8'), sandbox);
  }
  return sandbox;
}

test('AircraftRegistry enforces OCP/LSP: custom aircraft registers cleanly without modifying subsystems', () => {
  const { AircraftRegistry, DEFAULT_AIRCRAFT_REGISTRY } = loadArchModules();

  const b737_200 = DEFAULT_AIRCRAFT_REGISTRY.get('b737_200');
  assert.equal(b737_200.landingTolerance.maxSafeSinkMs, 6.2);
  assert.equal(b737_200.landingTolerance.maxSafeG, 4.2);
  assert.equal(DEFAULT_AIRCRAFT_REGISTRY.get('b738').id, 'b737');
  assert.equal(DEFAULT_AIRCRAFT_REGISTRY.get('a320_simplified').id, 'a320');

  // LSP: uniform collision envelope contract for both fixed-wing and helicopter
  const jetEnv = DEFAULT_AIRCRAFT_REGISTRY.getCollisionEnvelope('a320', true);
  const heliEnv = DEFAULT_AIRCRAFT_REGISTRY.getCollisionEnvelope('md500', false);
  assert.ok(jetEnv.halfSpan > heliEnv.halfSpan);
  assert.ok(jetEnv.bellyOffset > heliEnv.bellyOffset);

  // OCP: register a brand-new helicopter without touching physics/audio/ui
  const customReg = new AircraftRegistry();
  customReg.register({
    id: 'uh60',
    category: 'helicopter',
    geometry: { wingspanM: 16.36, lengthM: 19.76, gearDownClearanceM: 1.5, gearUpClearanceM: 1.5 },
    helicopterConfigKey: 'UH60_CONFIG',
    helicopterSpecsKey: 'UH60_SPECS',
  });
  const fakeCore = { UH60_CONFIG: { id: 'UH60' }, UH60_SPECS: { skidBottomY: -1.6 } };
  assert.equal(customReg.resolveHelicopterConfig('uh60', fakeCore).id, 'UH60');
  assert.equal(customReg.resolveHelicopterSpecs('uh60', fakeCore).skidBottomY, -1.6);
});

test('DomainEventBus supports on/once/off/emit and isolates subscribers', () => {
  const { DomainEventBus } = loadArchModules();
  const bus = new DomainEventBus();
  const seen = [];

  const unsub = bus.on('flight:liftoff', (p) => seen.push(`on:${p.aircraftName}`));
  bus.once('flight:liftoff', (p) => seen.push(`once:${p.aircraftName}`));

  assert.equal(bus.emit('flight:liftoff', { aircraftName: 'A320' }), 2);
  assert.equal(bus.emit('flight:liftoff', { aircraftName: 'A350' }), 1);
  unsub();
  assert.equal(bus.emit('flight:liftoff', { aircraftName: 'B747' }), 0);
  assert.deepEqual(seen, ['on:A320', 'once:A320', 'on:A350']);
});

test('FlightDynamics DI strategies evaluate custom landing tolerance, helicopter step, and audio routing', () => {
  const { FlightDynamics, DEFAULT_AIRCRAFT_REGISTRY } = loadArchModules();

  // 1. Gravel-kit tolerance survives 5.2 m/s sink while standard airliner explodes
  const gravelTol = DEFAULT_AIRCRAFT_REGISTRY.get('b737_200').landingTolerance;
  const standardTol = DEFAULT_AIRCRAFT_REGISTRY.get('a320').landingTolerance;
  const gravelRes = FlightDynamics.evaluateTouchdownOutcome({
    rating: 'crash', sinkRate: 5.2, contactG: 3.5, gearPhase: 'DOWN', currentEmergency: null, pitch: 0.05, roll: 0.02, tolerance: gravelTol,
  });
  const stdRes = FlightDynamics.evaluateTouchdownOutcome({
    rating: 'crash', sinkRate: 5.2, contactG: 3.5, gearPhase: 'DOWN', currentEmergency: null, pitch: 0.05, roll: 0.02, tolerance: standardTol,
  });
  assert.equal(gravelRes.kind, 'survivedCrash');
  assert.ok(gravelRes.popup.includes('그래블킷'));
  assert.equal(stdRes.kind, 'explosion');

  // 2. HelicopterDynamicsStrategy receives injected core & strike detector (no hardcoded MD500_SPECS)
  const customSpecs = { skidBottomY: -1.5, id: 'CUSTOM_HELI' };
  let detectedWithSpecs = null;
  const strategy = new FlightDynamics.HelicopterDynamicsStrategy({
    core: {
      engineOn: true,
      step: () => ({
        position: [0, 10, 0],
        quaternion: [0, 0, 0, 1],
        velocity: [0, 0, -20],
        angularVelocity: [0, 0, 0],
        ias: 20,
        vsi: 0,
        rotorRpmPct: 99,
        onGround: false,
      }),
    },
    config: { controls: { axes: { collective: 'throttle' } } },
    specs: customSpecs,
    detectRotorStrike: (_tel, _g, specs) => {
      detectedWithSpecs = specs;
      return { type: 'main', reason: 'test' };
    },
  });
  const out = strategy.step(0.016, { throttle: 0.6 }, { throttle: 0.6, engineOn: true, groundAt: () => 0, isDestroyed: false });
  assert.equal(detectedWithSpecs, customSpecs);
  assert.equal(out.rotorStrike.type, 'main');

  // 3. PropulsionAudioRouter routes modes cleanly without inline aircraft branching
  const calls = [];
  const router = new FlightDynamics.PropulsionAudioRouter({
    createHelicopterSynth: () => ({
      update: () => calls.push('heli:update'),
      silence: () => calls.push('heli:silence'),
    }),
  });
  const baseState = {
    now: 1, isRunning: true, soundEnabled: true, isDestroyed: false, throttle: 0.5,
    silenceJet: () => calls.push('jet:silence'),
    silencePiston: () => calls.push('piston:silence'),
    updateJet: () => calls.push('jet:update'),
    updatePiston: (_t, _r, v) => calls.push(`piston:${v}`),
    pistonVariant: 'turboprop',
  };
  router.update('helicopter', baseState);
  router.update('piston', baseState);
  router.update('jet', baseState);
  assert.deepEqual(calls, [
    'jet:silence', 'piston:silence', 'heli:update',
    'heli:silence', 'jet:silence', 'piston:turboprop',
    'heli:silence', 'piston:silence', 'jet:update',
  ]);
});

test('SpawnResolver resolves RKSS/RKSI/RKPK/EGLL plans deterministically without DOM', () => {
  const { SpawnResolver } = loadArchModules();
  const baseAnchor = { lat: 35.165199, lon: 128.938995, headingDeg: 353.9, height: 33.25 };

  const gimpo = SpawnResolver.resolveSpawnPlan(
    { id: 'RKSS', name: '김포', lat: 37.5583, lon: 126.791, spawnMode: 'runway' },
    { baseAnchor }
  );
  assert.equal(gimpo.isGimpo, true);
  assert.equal(gimpo.headingDeg, 134.59);
  assert.equal(gimpo.canRunwayTakeoff, true);
  assert.equal(gimpo.runwayZone.skipProceduralRunway, true);

  const egll = SpawnResolver.resolveSpawnPlan(
    { id: 'EGLL', name: 'Heathrow', lat: 51.47, lon: -0.4543, runwayLengthM: 3902, spawnMode: 'runway' },
    { baseAnchor }
  );
  assert.equal(egll.canRunwayTakeoff, true);
  assert.equal(egll.runwayZone.length, 3902);
  assert.equal(egll.local.x, 0);
});

test('check-arch-metrics ratchet detects regressions and highlights improvements', () => {
  const baseline = { thresholds: { aircraftLiteralBranchesInLogic: 40, maxCyclomaticComplexity: 140 } };
  const reg = compareWithBaseline({ aircraftLiteralBranchesInLogic: 42, maxCyclomaticComplexity: 130 }, baseline);
  assert.equal(reg.regressions.length, 1);
  assert.equal(reg.regressions[0].key, 'aircraftLiteralBranchesInLogic');
  assert.equal(reg.improvements.length, 1);
  assert.equal(reg.improvements[0].key, 'maxCyclomaticComplexity');
});
