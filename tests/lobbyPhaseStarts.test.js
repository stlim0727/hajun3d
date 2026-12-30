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
    set(x, y, z) {
      this.x = x;
      this.y = y;
      this.z = z;
      return this;
    }
    clone() { return new Vector3(this.x, this.y, this.z); }
    copy(v) { return this.set(v.x, v.y, v.z); }
    distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
    applyQuaternion() { return this; }
    sub() { return this; }
  }
  class Quaternion {
    setFromAxisAngle() { return this; }
    copy() { return this; }
    multiply() { return this; }
  }
  return { Vector3, Quaternion };
}

function loadUiRuntime() {
  const THREE = createThreeMock();
  const sandbox = {
    THREE,
    AirplaneGame: { prototype: {} },
    window: {
      GEO_SIM_ANCHOR: { x: 160, z: 0 },
      GEO_POINTS: { haeundae: { lat: 35.16, lon: 129.1 } }
    },
    document: {
      querySelectorAll: () => [],
      getElementById: () => null
    }
  };
  vm.createContext(sandbox);
  sandbox.globalThis = sandbox;
  for (const file of ['flightsim_core_bundle.js', 'aircraft_registry.js', 'spawn_resolver.js', 'geodesy.js', 'geo_config.js', 'airport_indicators.js', 'route_model.js', 'ui.js']) {
    vm.runInContext(readFileSync(`web/js/${file}`, 'utf8'), sandbox);
  }
  return { THREE, proto: sandbox.AirplaneGame.prototype };
}

function makeGame(proto, THREE) {
  const game = Object.create(proto);
  game.overlay = { classList: { add() {}, remove() {} } };
  game.planeGroup = {
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    visible: false
  };
  game.cameraState = null;
  game.currentPlaneType = 'a320';
  game.phaseDisplay = { textContent: '' };
  game.velocity = { set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
  game.popups = [];
  game.showPopup = (msg) => game.popups.push(msg);
  game.buildAircraft = () => {};
  game.updateGearUI = () => {};
  game.updateFlapsUI = () => {};
  game.updateSpoilerUI = () => {};
  game.updateReverserUI = () => {};
  game.showGateActionPrompt = () => {};
  game.clearGPWS = () => {};
  game.startJetSound = () => {};
  game.resetFlight3dPhysics = () => {};
  game.getSelectedPlace = () => null;
  return game;
}

test('cruise lobby action starts airborne at cruise state toward the destination', () => {
  const { proto, THREE } = loadUiRuntime();
  const game = makeGame(proto, THREE);
  game.startCruisePhase();
  assert.equal(game.flightPhase, 'CLIMB_CRUISE');
  assert.equal(game.isPlaying, true);
  assert.equal(game.gearExtended, false);
  assert.equal(game.throttle > 0, true);
  assert.match(game.phaseDisplay.textContent, /Cruise/);
  assert.match(game.popups.join(' '), /순항/);
});

test('approach lobby action starts on final with gear and flaps configured', () => {
  const { proto, THREE } = loadUiRuntime();
  const game = makeGame(proto, THREE);
  game.startApproachPhase();
  assert.equal(game.flightPhase, 'FINAL_APPROACH');
  assert.equal(game.gearExtended, true);
  assert.equal(game.gearPhase, 'DOWN');
  assert.equal(game.flapIndex, 3);
  assert.equal(game.velocity.y < 0, true);
  assert.match(game.phaseDisplay.textContent, /Approach/);
  assert.match(game.popups.join(' '), /착륙 접근/);
});

test('takeoff lobby action keeps runway takeoff behavior', () => {
  const { proto, THREE } = loadUiRuntime();
  const game = makeGame(proto, THREE);
  game.startTakeoffPhase();
  assert.equal(game.flightPhase, 'TAKEOFF_RUN');
  assert.equal(game.gearExtended, true);
  assert.equal(game.throttle, 1);
  assert.equal(game.groundSpeed, 0);
});

test('takeoff lobby action at London Heathrow (EGLL) starts on the procedural runway, not in cruise', () => {
  const { proto, THREE } = loadUiRuntime();
  const game = makeGame(proto, THREE);
  const retargetCalls = [];
  const resetOrder = [];
  game.retargetGeo = (anchor, opts) => {
    retargetCalls.push({ anchor, opts });
    resetOrder.push('retargetGeo');
    return true;
  };
  game.resetFlight3dPhysics = () => {
    resetOrder.push('resetFlight3dPhysics');
  };
  game.getSelectedPlace = () => ({
    id: 'EGLL',
    name: 'LHR 런던 히드로 (EGLL) [3D]',
    lat: 51.4707,
    lon: -0.4599,
    elevationM: 25,
    headingDeg: 90,
    runwayLengthM: 3901,
    tiles3d: true
  });

  game.startTakeoffPhase();

  assert.equal(game.flightPhase, 'TAKEOFF_RUN');
  assert.equal(game.isOnGround, true);
  assert.equal(game.gearExtended, true);
  assert.equal(game.gearPhase, 'DOWN');
  assert.equal(game.flapIndex, 1);
  assert.equal(game.throttle, 1);
  assert.equal(game.groundSpeed, 0);
  assert.equal(game.planeGroup.position.y, 6.84);
  assert.ok(game.planeGroup.position.z > 1000, 'Aircraft must start at the south runway threshold');
  assert.equal(retargetCalls.length, 1);
  assert.equal(retargetCalls[0].anchor.lat, 51.4707);
  assert.equal(retargetCalls[0].anchor.headingDeg, 90);
  assert.ok(retargetCalls[0].opts.runwayZone && retargetCalls[0].opts.runwayZone.length === 3901);
  assert.deepEqual(resetOrder, ['retargetGeo', 'resetFlight3dPhysics']);
  assert.match(game.phaseDisplay.textContent, /이륙 활주/);
  assert.match(game.popups.join(' '), /활주로 정렬/);
});

test('cruise lobby action at London Heathrow (EGLL) still starts airborne in cruise', () => {
  const { proto, THREE } = loadUiRuntime();
  const game = makeGame(proto, THREE);
  game.retargetGeo = () => true;
  game.getSelectedPlace = () => ({
    id: 'EGLL',
    name: 'LHR 런던 히드로 (EGLL) [3D]',
    lat: 51.4707,
    lon: -0.4599,
    elevationM: 25,
    headingDeg: 90,
    runwayLengthM: 3901,
    tiles3d: true
  });

  game.startCruisePhase();

  assert.equal(game.flightPhase, 'CLIMB_CRUISE');
  assert.equal(game.gearExtended, false);
  assert.ok(game.planeGroup.position.y >= 1100);
});

test('startAtPlace for Gimhae (RKPK) preserves calibrated Gimhae GLB geo frame (heading 353.9, simAnchor 160/1600)', () => {
  const { proto, THREE } = loadUiRuntime();
  const game = makeGame(proto, THREE);
  const retargetCalls = [];
  game.defaultGeoAnchor = {
    lat: 35.165199279785156,
    lon: 128.93899536132812,
    headingDeg: 353.9,
    height: 33.25
  };
  game.retargetGeo = (anchor, opts) => {
    retargetCalls.push({ anchor, opts });
    return true;
  };

  game.startAtPlace({
    id: 'RKPK',
    name: 'PUS 김해 (RKPK)',
    lat: 35.165199,
    lon: 128.938995,
    elevationM: 4
  });

  assert.equal(retargetCalls.length, 1);
  assert.equal(retargetCalls[0].anchor.headingDeg, 353.9);
  assert.equal(retargetCalls[0].anchor.height, 33.25);
  assert.deepEqual({ ...retargetCalls[0].opts.simAnchor }, { x: 160, y: 0, z: 1600 });
  assert.equal(retargetCalls[0].opts.heightIsMsl, false);
  assert.equal(retargetCalls[0].opts.flatZones, undefined);
});

test('startAtPlace runway takeoff at Gimpo (RKSS) aligns to GLB runway 14L heading and centerline offset', () => {
  const { proto, THREE } = loadUiRuntime();
  const game = makeGame(proto, THREE);
  const retargetCalls = [];
  game.defaultGeoAnchor = {
    lat: 35.165199279785156,
    lon: 128.93899536132812,
    headingDeg: 353.9,
    height: 33.25
  };
  game.retargetGeo = (anchor, opts) => {
    retargetCalls.push({ anchor, opts });
    return true;
  };

  game.startAtPlace({
    id: 'RKSS',
    name: 'GMP 김포 (RKSS)',
    lat: 37.5583,
    lon: 126.791,
    elevationM: 18,
    headingDeg: 0,
    spawnMode: 'runway'
  });

  assert.equal(game.flightPhase, 'TAKEOFF_RUN');
  assert.equal(retargetCalls.length, 1);
  assert.equal(retargetCalls[0].anchor.headingDeg, 134.59);
  assert.ok(Math.abs((game.planeGroup.position.x - retargetCalls[0].opts.simAnchor.x) - (-179.1)) < 0.01);
  assert.equal(retargetCalls[0].opts.runwayZone.skipProceduralRunway, true);
});

test('startAtPlace runway takeoff at Incheon (RKSI) snaps ARP to real runway midpoint and heading', () => {
  const { proto, THREE } = loadUiRuntime();
  const game = makeGame(proto, THREE);
  const retargetCalls = [];
  game.defaultGeoAnchor = {
    lat: 35.165199279785156,
    lon: 128.93899536132812,
    headingDeg: 353.9,
    height: 33.25
  };
  game.retargetGeo = (anchor, opts) => {
    retargetCalls.push({ anchor, opts });
    return true;
  };

  game.startAtPlace({
    id: 'RKSI',
    name: 'ICN 인천 (RKSI)',
    lat: 37.469,
    lon: 126.451,
    elevationM: 7,
    spawnMode: 'runway'
  });

  assert.equal(game.flightPhase, 'TAKEOFF_RUN');
  assert.equal(retargetCalls.length, 1);
  assert.equal(retargetCalls[0].anchor.lat, 37.45809);
  assert.equal(retargetCalls[0].anchor.lon, 126.42866);
  assert.equal(retargetCalls[0].anchor.headingDeg, 145);
  assert.equal(retargetCalls[0].opts.runwayZone.length, 4000);
});
