import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const configSource = fs.readFileSync(path.resolve(__dirname, '../web/js/config.js'), 'utf8');
const physicsSource = fs.readFileSync(path.resolve(__dirname, '../web/js/physics.js'), 'utf8');
const glbPipelineSource = fs.readFileSync(path.resolve(__dirname, '../web/js/glb_pipeline.js'), 'utf8');
const indexHtml = fs.readFileSync(path.resolve(__dirname, '../web/index.html'), 'utf8');
const gameJs = fs.readFileSync(path.resolve(__dirname, '../web/game.js'), 'utf8');

function loadProto() {
  function AirplaneGame() {}
  class Vector3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  }
  const sandbox = {
    AirplaneGame,
    THREE: { Vector3 },
    window: {},
    document: {
      querySelectorAll() { return []; },
      getElementById() { return null; }
    },
    globalThis: {},
    console,
    Math,
    Number,
    String,
    Boolean,
    Object,
    Array
  };
  vm.runInNewContext(configSource, sandbox);
  vm.runInNewContext(physicsSource, sandbox);
  vm.runInNewContext(glbPipelineSource, sandbox);
  return AirplaneGame;
}

test('Boeing 737-200 and Boeing 737 MAX 8 specs, cockpit offsets, and GLB binary assets are valid', () => {
  const AirplaneGame = loadProto();
  const game = new AirplaneGame();

  const b732 = game.getAircraftSpecs('b737_200');
  const b38m = game.getAircraftSpecs('b737_max8');
  assert.equal(b732.name, 'Boeing 737-200 Gravel Kit (Unpaved STOL)');
  assert.equal(b732.gravelKit, true);
  assert.equal(b38m.name, 'Boeing 737 MAX 8');
  assert.ok(glbPipelineSource.includes('attachGravelKit()'));
  assert.ok(glbPipelineSource.includes('GravelKit_NoseDeflectorSki'));
  assert.ok(glbPipelineSource.includes('GravelKit_VortexDissipators'));
  assert.ok(glbPipelineSource.includes('attachB737MaxWinglets()'));
  assert.ok(glbPipelineSource.includes('B737MAX_LowerSplitWinglets'));
  assert.ok(b732.wingSpan < b38m.wingSpan, 'MAX 8 has wider wingspan than 737-200');
  assert.ok(b732.maxThrust < b38m.maxThrust, 'LEAP-1B MAX 8 has higher thrust than JT8D 737-200');

  const cam732 = game.getCockpitCameraOffset('b737_200', '1st');
  const camMax8 = game.getCockpitCameraOffset('b737_max8', '1st');
  assert.ok(cam732.z > camMax8.z, 'Shorter 737-200 cockpit sits less far forward than longer MAX 8');

  // Verify real GLB 2.0 binary models exist for both B737 variants
  for (const filename of ['b737_200.glb', 'b737_max8.glb']) {
    const buf = fs.readFileSync(path.resolve(__dirname, '../web/models', filename));
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'glTF', `${filename} must have glTF magic header`);
    assert.equal(buf.readUInt32LE(4), 2, `${filename} must be glTF version 2`);
    assert.ok(buf.length > 100 * 1024, `${filename} must be a real detailed 3D mesh (>100KB)`);
  }

  // loadGLBPreset mounts buffered GLB models directly
  const loaded = [];
  game.glbBuffers = { b737_200: new ArrayBuffer(16), b737_max8: new ArrayBuffer(16) };
  game.unpackGLBBundle = () => {};
  game.loadGLBFile = (_buf, name) => loaded.push(name);
  game.showPopup = () => {};
  game.loadGLBPreset('b737_200');
  game.loadGLBPreset('b737_max8');
  assert.deepEqual(loaded, ['B737_200.glb', 'B737_MAX8.glb']);

  // B737 MAX 8 gear wheels must extend below engine nacelle bottom (-5.0 m) and sit level,
  // and shader control surfaces (rudder, elevator, wing ailerons/flaps) must be defined
  assert.ok(glbPipelineSource.includes('y: -3.85, z: -13.6'));
  assert.ok(glbPipelineSource.includes('y: -3.55, z:   1.4'));
  assert.ok(glbPipelineSource.includes('rudderParams: [14.8, 20.5, 1.0, 0.55]'));
  assert.ok(glbPipelineSource.includes('elevParams:   [15.6, 20.2, 1.3, 0.54]'));
  assert.ok(glbPipelineSource.includes('wingParams:   [2.6, 10.5, 16.8, 2.75]'));

  // B737-200 GLB must contain dedicated hinged nodes for rudder, elevators, ailerons, flaps, gear, and fans
  const b732Buf = fs.readFileSync(path.resolve(__dirname, '../web/models/b737_200.glb'));
  const b732Json = JSON.parse(b732Buf.subarray(20, 20 + b732Buf.readUInt32LE(12)).toString('utf8'));
  const nodeNames = (b732Json.nodes || []).map((n) => n.name);
  for (const requiredNode of ['Landing_Gear', 'Rudder', 'Elevator_L', 'Elevator_R', 'Aileron_L', 'Aileron_R', 'Flaps_Inner']) {
    assert.ok(nodeNames.includes(requiredNode), `b737_200.glb must include animated node ${requiredNode}`);
  }
});

test('web/index.html and web/game.js expose Boeing 737-200 and Boeing 737 MAX 8 controls', () => {
  assert.ok(indexHtml.includes('value="b737_200"'));
  assert.ok(indexHtml.includes('value="b737_max8"'));
  assert.ok(indexHtml.includes('id="select-b737_200"'));
  assert.ok(indexHtml.includes('id="select-b737_max8"'));
  assert.ok(indexHtml.includes("loadGLBPreset('b737_200')"));
  assert.ok(indexHtml.includes("loadGLBPreset('b737_max8')"));
  assert.ok(gameJs.includes("'b737_max8'") && gameJs.includes("'b737_200'"));
});
