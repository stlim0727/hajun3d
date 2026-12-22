import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

test('gimpo_airport.glb is a valid real-scale glTF 2.0 binary with runways, taxiways, and buildings', () => {
  const glbPath = path.join(rootDir, 'web/models/gimpo_airport.glb');
  const buf = fs.readFileSync(glbPath);
  assert.equal(buf.subarray(0, 4).toString('ascii'), 'glTF');
  assert.equal(buf.readUInt32LE(4), 2);
  assert.ok(buf.length > 500 * 1024, 'gimpo_airport.glb must contain full real-footprint geometry (>500KB)');

  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  assert.equal(gltf.nodes[0].name, 'Gimpo_RKSS_Airport');
  const matNames = (gltf.materials || []).map((m) => m.name);
  for (const required of ['RunwayAsphalt', 'TaxiwayApron', 'RunwayWhiteMarkings', 'TerminalGlassWalls', 'HangarSteel', 'TowerGlass']) {
    assert.ok(matNames.includes(required), `gimpo_airport.glb must include material ${required}`);
  }
});

test('alignGimpoAirportToActiveGeo aligns Gimpo Airport group to active geoAnchor and heading', () => {
  const airportsSrc = fs.readFileSync(path.join(rootDir, 'web/js/airports.js'), 'utf8');
  function AirplaneGame() {}
  class Group {
    constructor() {
      this.children = [];
      this.visible = false;
      this.position = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
      this.rotation = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
    }
    add(c) { this.children.push(c); }
  }
  const sandbox = {
    AirplaneGame,
    THREE: { Group },
    window: {
      Geodesy: {
        wgs84ToGame(lat, lon, anchor) {
          return { x: (lon - anchor.lon) * 1000, z: -(lat - anchor.lat) * 1000 };
        }
      }
    },
    Math, Number, Object, Array, String, Boolean, console
  };
  vm.runInNewContext(airportsSrc, sandbox);

  const game = new AirplaneGame();
  game.scene = new Group();
  game.geoAnchor = { lat: 37.5583, lon: 126.7910, headingDeg: 135.5 };
  game.geoSimAnchorBase = { x: 100, z: -200 };
  game.initGimpoAirport();

  assert.ok(game.gimpoAirportGroup);
  assert.equal(game.gimpoAirportGroup.visible, true);
  assert.equal(game.gimpoAirportGroup.position.x, 100);
  assert.equal(game.gimpoAirportGroup.position.z, -200);
  assert.ok(Math.abs(game.gimpoAirportGroup.rotation.y - (135.5 * Math.PI / 180)) < 1e-6);

  // Retargeting outside Korea hides Gimpo Airport group
  game.geoAnchor = { lat: 51.4707, lon: -0.4599, headingDeg: 90 };
  assert.equal(game.alignGimpoAirportToActiveGeo(), false);
  assert.equal(game.gimpoAirportGroup.visible, false);
});

test('pack_glb_bundle.js, glb_pipeline.js, and glb_viewer.js register gimpo_airport', () => {
  const packSrc = fs.readFileSync(path.join(rootDir, 'scripts/pack_glb_bundle.js'), 'utf8');
  const pipeSrc = fs.readFileSync(path.join(rootDir, 'web/js/glb_pipeline.js'), 'utf8');
  const viewerSrc = fs.readFileSync(path.join(rootDir, 'web/js/glb_viewer.js'), 'utf8');
  assert.ok(packSrc.includes("gimpo_airport: 'gimpo_airport.glb'"));
  assert.ok(pipeSrc.includes("parseAndMountGLB('gimpo_airport'"));
  assert.ok(viewerSrc.includes("id: 'gimpo_airport'"));
});
