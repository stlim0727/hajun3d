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

test('Boeing 737-200 and Boeing 737 MAX 8 specs, cockpit offsets, and procedural routing are configured', () => {
  const AirplaneGame = loadProto();
  const game = new AirplaneGame();

  const b732 = game.getAircraftSpecs('b737_200');
  const b38m = game.getAircraftSpecs('b737_max8');
  assert.equal(b732.name, 'Boeing 737-200 Advanced');
  assert.equal(b38m.name, 'Boeing 737 MAX 8');
  assert.ok(b732.wingSpan < b38m.wingSpan, 'MAX 8 has wider wingspan than 737-200');
  assert.ok(b732.maxThrust < b38m.maxThrust, 'LEAP-1B MAX 8 has higher thrust than JT8D 737-200');

  const cam732 = game.getCockpitCameraOffset('b737_200', '1st');
  const camMax8 = game.getCockpitCameraOffset('b737_max8', '1st');
  assert.ok(cam732.z > camMax8.z, 'Shorter 737-200 cockpit sits less far forward than longer MAX 8');

  // loadGLBPreset must build procedural B737 models directly without falling back to A320 airplane.glb
  const built = [];
  const popups = [];
  game.unpackGLBBundle = () => {};
  game.buildProceduralAircraft = (type) => built.push(type);
  game.showPopup = (msg) => popups.push(msg);
  game.loadGLBPreset('b737_200');
  game.loadGLBPreset('b737_max8');
  assert.deepEqual(built, ['b737_200', 'b737_max8']);
  assert.equal(game.groundY, 6.84);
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
