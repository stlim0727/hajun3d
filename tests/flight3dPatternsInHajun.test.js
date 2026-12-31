import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loadBorrowedModules() {
  const sandbox = {};
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const file of [
    'aircraft_registry.js',
    'command_bus.js',
    'flight_session_state.js',
    'physics_timing.js',
    'audio_nodes.js',
  ]) {
    vm.runInContext(readFileSync(`web/js/${file}`, 'utf8'), sandbox);
  }
  return sandbox;
}

test('CommandBus executes registered commands with fault isolation and observer notifications', () => {
  const { createCommandBus } = loadBorrowedModules();
  const errors = [];
  const events = [];
  const bus = createCommandBus({ onError: (id, err) => errors.push([id, err.message]) });

  bus.subscribe((ev) => events.push(ev));
  bus.register('flight.toggleGear', (p) => `gear:${p}`, { owner: 'core' });
  bus.register('flight.boom', () => { throw new Error('kaboom'); }, { owner: 'addon' });

  const ok = bus.execute('flight.toggleGear', 'UP');
  assert.equal(ok.ok, true);
  assert.equal(ok.value, 'gear:UP');

  const bad = bus.execute('flight.boom');
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'kaboom');
  assert.deepEqual(errors, [['flight.boom', 'kaboom']]);

  const missing = bus.execute('unknown.cmd');
  assert.equal(missing.ok, false);
  assert.equal(missing.error, 'unknown-command');

  assert.equal(bus.unregisterByOwner('addon'), 1);
  assert.equal(bus.has('flight.boom'), false);
  assert.equal(events.length, 2);
});

test('FlightSessionState resets flight state uniformly and retargets default Gimhae anchor when drifted', () => {
  const { FlightSessionState } = loadBorrowedModules();
  const calls = [];
  const game = {
    currentPlaneType: 'ancestor',
    isDestroyed: true,
    isBellySliding: true,
    isWaterLanding: true,
    currentEmergency: 'engine_fire',
    hullIntegrity: 20,
    isEngineOff: true,
    gearExtended: false,
    defaultGeoAnchor: { lat: 35.165, lon: 128.939 },
    geoAnchor: { lat: 37.55, lon: 126.79 },
    geoLayer: { active: true },
    resetPartialDamageState: () => calls.push('partial'),
    resetTailstrikeState: () => calls.push('tailstrike'),
    updateGearUI: (p, cls) => calls.push(`gear:${p}:${cls}`),
    clearGPWS: () => calls.push('gpws'),
    retargetGeo: (anchor, opts) => calls.push(`retarget:${anchor.lat}:${opts.flatZones.length}`),
  };

  assert.equal(FlightSessionState.retargetDefaultGimhaeIfNeeded(game), true);
  FlightSessionState.resetFlightSessionState(game, {
    gearDown: true,
    updateGroundY: true,
    resetStartTime: true,
    clearGpws: true,
  });

  assert.equal(game.isDestroyed, false);
  assert.equal(game.hullIntegrity, 100);
  assert.equal(game.groundY, 1.65);
  assert.equal(game.gearPhase, 'DOWN');
  assert.ok(calls.includes('retarget:35.165:2'));
  assert.ok(calls.includes('partial'));
  assert.ok(calls.includes('tailstrike'));
  assert.ok(calls.includes('gpws'));
});

test('PhysicsTiming FixedStepClock steps deterministically at 120Hz and RenderPose interpolates smoothly', () => {
  const { PhysicsTiming } = loadBorrowedModules();
  const { FixedStepClock, RenderPose } = PhysicsTiming;

  const clock = new FixedStepClock({ fixedDt: 1 / 120, maxFrameDelta: 0.05 });
  let stepCount = 0;
  // Simulate 144Hz monitor frame (~6.94ms) -> 0 steps on first frame, 1 step on second frame
  const r1 = clock.advance(1 / 144, () => { stepCount++; });
  assert.equal(r1.steps, 0);
  assert.ok(r1.alpha > 0.8 && r1.alpha < 0.86);

  const r2 = clock.advance(1 / 144, () => { stepCount++; });
  assert.equal(r2.steps, 1);
  assert.equal(stepCount, 1);

  const pose = new RenderPose({ x: 0, y: 10, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
  pose.captureAuthoritative({ x: 10, y: 20, z: -30 }, { x: 0, y: 0, z: 0, w: 1 });
  const target = { position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 } };
  pose.applyInterpolated(target, 0.5);
  assert.equal(target.position.x, 5);
  assert.equal(target.position.y, 15);
  assert.equal(target.position.z, -15);
  pose.restoreAuthoritative(target);
  assert.equal(target.position.x, 10);
});

test('AudioNodes builds MasterMixerChain and modulates WindSlipstreamNode & GroundRumbleNode', () => {
  const { AudioNodes } = loadBorrowedModules();
  const makeParam = () => ({
    val: 0,
    setValueAtTime(v) { this.val = v; },
    setTargetAtTime(v) { this.val = v; },
  });
  const makeNode = () => ({
    connectedTo: [],
    gain: makeParam(),
    frequency: makeParam(),
    threshold: makeParam(),
    knee: makeParam(),
    ratio: makeParam(),
    attack: makeParam(),
    release: makeParam(),
    connect(dst) { this.connectedTo.push(dst); },
  });
  const dest = {};
  const ctx = {
    currentTime: 0,
    destination: dest,
    createDynamicsCompressor: makeNode,
    createGain: makeNode,
  };

  const mixer = new AudioNodes.MasterMixerChain(ctx, { soundEnabled: true });
  assert.ok(mixer.masterGain.connectedTo.includes(mixer.compressor));
  assert.ok(mixer.compressor.connectedTo.includes(mixer.makeupGain));
  assert.ok(mixer.makeupGain.connectedTo.includes(dest));
  assert.ok(mixer.engineBus.connectedTo.includes(mixer.masterGain));

  const windFilter = makeNode();
  const windGain = makeNode();
  const wind = new AudioNodes.WindSlipstreamNode(windFilter, windGain);
  wind.update({ speedNorm: 1.0, spoilerExtended: true, active: true }, 1.0);
  assert.ok(windGain.gain.val > 0.4);
  assert.ok(windFilter.frequency.val > 1500);

  const rumbleFilter = makeNode();
  const rumbleGain = makeNode();
  const rumble = new AudioNodes.GroundRumbleNode(rumbleFilter, rumbleGain);
  rumble.update({ active: true, isOnGround: true, groundSpeedKmh: 120, airSpeedKmh: 120, clearance: 0, isWater: false }, 1.0);
  assert.ok(rumbleGain.gain.val > 0.3);
  rumble.update({ active: false, isOnGround: true, groundSpeedKmh: 120, airSpeedKmh: 120, clearance: 0, isWater: false }, 2.0);
  assert.equal(rumbleGain.gain.val, 0);
});
