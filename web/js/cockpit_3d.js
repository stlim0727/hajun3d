/**
 * Sky Jet Explorer 3D - High-Detail Interactive 3D 1st-Person Cockpit Interior
 * Subsystem: cockpit_3d
 *
 * Renders a clean, fully enclosed, richly textured airliner flight deck in '1st' camera mode:
 * - Airbus (A320 / A350): Left-hand Sidestick, tray table, Airbus detent throttles, wrap-around/panoramic windshield
 * - Boeing (B737 MAX 8 / B737-200 Gravel Kit / B747): Center Boeing Yoke, round-knob throttles (2 or 4),
 *   black/white trim wheels, sharp V-windshield (+ classic upper eyebrow windows on B737-200 & MD-80)
 * - Concorde: M-shaped ram's-horn yoke, 4 throttles, narrow supersonic V-visor
 * - DC-10 / MD-80 / CL-215 / 1903 Wright Flyer: Tailored controls, throttle count, and frame geometry
 * - High-res procedural aviation panel textures (MCP/FCU digital LEDs, MCDU/FMC pedestal, overhead switches)
 * - Live animated CanvasTexture glass displays (Captain + FO PFD/ND + Center EICAS/ECAM) + moving levers
 *
 * Geometry is scaled ~2.5x around the captain eye point so every mesh sits safely beyond camera.near (1.2m)
 * while projecting identically to a 1:1 cockpit, preserving Early-Z and 70km far clipping.
 */
(function () {
  'use strict';

  const COCKPIT_PROFILES = {
    a320: {
      manufacturer: 'airbus',
      controlType: 'sidestick',
      numEngines: 2,
      windowStyle: 'airbus_angular',
      hasEyebrowWindows: false,
      panelColor: 0x3b4d5e,
      trimColor: 0x1b2430,
      accentLabel: 'AIRBUS A320'
    },
    a350: {
      manufacturer: 'airbus',
      controlType: 'sidestick',
      numEngines: 2,
      windowStyle: 'airbus_a350_panoramic',
      hasEyebrowWindows: false,
      panelColor: 0x24303d,
      trimColor: 0x111722,
      accentLabel: 'AIRBUS A350 XWB'
    },
    b737_max8: {
      manufacturer: 'boeing',
      controlType: 'yoke',
      numEngines: 2,
      windowStyle: 'boeing_v',
      hasEyebrowWindows: false,
      panelColor: 0x343a44,
      trimColor: 0x191d24,
      accentLabel: 'BOEING 737 MAX 8'
    },
    b737_200: {
      manufacturer: 'boeing',
      controlType: 'yoke',
      numEngines: 2,
      windowStyle: 'boeing_classic',
      hasEyebrowWindows: true,
      gravelKit: true,
      panelColor: 0x423d37,
      trimColor: 0x1e1c1a,
      accentLabel: 'B737-200 GRAVEL KIT'
    },
    b747: {
      manufacturer: 'boeing',
      controlType: 'yoke',
      numEngines: 4,
      windowStyle: 'boeing_v',
      hasEyebrowWindows: false,
      panelColor: 0x443c35,
      trimColor: 0x1e1b18,
      accentLabel: 'BOEING 747-400'
    },
    dc10: {
      manufacturer: 'douglas',
      controlType: 'yoke',
      numEngines: 3,
      windowStyle: 'douglas_wide',
      hasEyebrowWindows: false,
      panelColor: 0x3a4452,
      trimColor: 0x1d242e,
      accentLabel: 'DC-10 TRI-JET'
    },
    md80: {
      manufacturer: 'douglas',
      controlType: 'yoke',
      numEngines: 2,
      windowStyle: 'boeing_classic',
      hasEyebrowWindows: true,
      panelColor: 0x354354,
      trimColor: 0x1c2530,
      accentLabel: 'MD-80 TWIN JET'
    },
    concorde: {
      manufacturer: 'concorde',
      controlType: 'concorde_yoke',
      numEngines: 4,
      windowStyle: 'concorde_visor',
      hasEyebrowWindows: false,
      panelColor: 0x262a32,
      trimColor: 0x12151a,
      accentLabel: 'CONCORDE SST'
    },
    amphibian: {
      manufacturer: 'utility',
      controlType: 'yoke',
      numEngines: 2,
      windowStyle: 'utility_flat',
      hasEyebrowWindows: false,
      panelColor: 0x343b42,
      trimColor: 0x1a1e24,
      accentLabel: 'CL-215 AMPHIBIAN'
    },
    atr72: {
      manufacturer: 'atr',
      controlType: 'yoke',
      numEngines: 2,
      windowStyle: 'airliner',
      hasEyebrowWindows: false,
      panelColor: 0x2c3440,
      trimColor: 0x161b22,
      accentLabel: 'ATR 72-600 TURBOPROP'
    },
    ancestor: {
      manufacturer: 'wright',
      controlType: 'wright_levers',
      numEngines: 1,
      windowStyle: 'open_biplane',
      hasEyebrowWindows: false,
      panelColor: 0x6b4423,
      trimColor: 0x4a2e16,
      accentLabel: '1903 WRIGHT FLYER'
    },
    md500: {
      manufacturer: 'md',
      controlType: 'helicopter_cyclic',
      numEngines: 1,
      windowStyle: 'native_model_cockpit',
      usesNativeModelCockpit: true,
      hasEyebrowWindows: false,
      panelColor: 0x1f242b,
      trimColor: 0x111419,
      accentLabel: 'MD 500 HELICOPTER'
    }
  };

  function getCockpitProfile(planeType) {
    const key = String(planeType || 'a320').toLowerCase();
    if (key.startsWith('a320')) return COCKPIT_PROFILES.a320;
    return COCKPIT_PROFILES[key] || COCKPIT_PROFILES.a320;
  }

  const cockpitFetchCache = new Map();

  Object.assign(AirplaneGame.prototype, {
    getCockpitProfile(planeType) {
      return getCockpitProfile(planeType || this.currentPlaneType);
    },

    getCockpitGLBKey(planeType) {
      const profile = getCockpitProfile(planeType || this.currentPlaneType);
      if (profile.windowStyle === 'open_biplane' || profile.usesNativeModelCockpit) return null;
      // Airbus / ATR(글래스 칵핏) → 실제 A320 CAD 칵핏 GLB
      // Boeing / Douglas / Concorde / CL-215(요크 기반) → 실제 B737 CAD 칵핏 GLB
      if (profile.manufacturer === 'airbus' || profile.manufacturer === 'atr') {
        return 'cockpit_airbus';
      }
      return 'cockpit_boeing';
    },

    _mountRealCockpitGLB(root, fallbackShell, state, type) {
      const key = this.getCockpitGLBKey(type);
      if (!key || typeof THREE === 'undefined' || typeof THREE.GLTFLoader !== 'function') return false;
      this.unpackGLBBundle?.(key);
      const buf = this.glbBuffers && this.glbBuffers[key];

      this._cockpitParsedCache = this._cockpitParsedCache || {};
      const attachClone = (scene) => {
        if (!scene || !this.cockpit3dGroup || this.cockpit3dGroup !== root) return;
        const clone = scene.clone(true);
        clone.name = `RealCAD_${key}`;
        clone.traverse((c) => {
          if (c.isMesh) {
            c.castShadow = false;
            c.receiveShadow = false;
          }
        });
        root.add(clone);
        // Seal cockpit floor, forward pedal bulkhead, and lower sidewalls so runway/ground never shows through
        const floorMat = new THREE.MeshStandardMaterial({
          color: 0x1c2430,
          roughness: 0.90,
          metalness: 0.08
        });
        const tubMat = new THREE.MeshStandardMaterial({
          color: 0x151c26,
          roughness: 0.88,
          metalness: 0.10
        });
        const floorEnclosure = new THREE.Group();
        floorEnclosure.name = `RealCAD_FloorEnclosure_${key}`;
        const floorDeck = new THREE.Mesh(new THREE.BoxGeometry(11.0, 0.20, 9.2), floorMat);
        floorDeck.position.set(1.45, -3.40, -0.35);
        floorEnclosure.add(floorDeck);
        const frontBulkhead = new THREE.Mesh(new THREE.BoxGeometry(10.8, 3.0, 0.20), tubMat);
        frontBulkhead.position.set(1.45, -2.10, -4.05);
        floorEnclosure.add(frontBulkhead);
        const leftKick = new THREE.Mesh(new THREE.BoxGeometry(0.20, 2.2, 8.8), tubMat);
        leftKick.position.set(-3.40, -2.35, -0.35);
        floorEnclosure.add(leftKick);
        const rightKick = new THREE.Mesh(new THREE.BoxGeometry(0.20, 2.2, 8.8), tubMat);
        rightKick.position.set(6.30, -2.35, -0.35);
        floorEnclosure.add(rightKick);
        const rearWall = new THREE.Mesh(new THREE.BoxGeometry(10.8, 5.2, 0.20), tubMat);
        rearWall.position.set(1.45, -0.80, 3.80);
        floorEnclosure.add(rearWall);
        clone.add(floorEnclosure);

        // Bind real animated CAD control nodes (sidesticks, thrust levers, flap/speedbrake/gear levers)
        if (typeof clone.getObjectByName === 'function') {
          state.cadControls = {
            sidestickL: clone.getObjectByName('Sidestick_L') || null,
            sidestickR: clone.getObjectByName('Sidestick_R') || null,
            throttleL: clone.getObjectByName('Throttle_L') || null,
            throttleR: clone.getObjectByName('Throttle_R') || null,
            flapLever: clone.getObjectByName('FlapLever') || null,
            speedbrakeLever: clone.getObjectByName('SpeedbrakeLever') || null,
            gearLever: clone.getObjectByName('GearLever') || null
          };
        }

        // Hide procedural shell completely so ONLY the real textured CAD cockpit renders (zero overlap!)
        if (fallbackShell) fallbackShell.visible = false;
        // Position the 3 live glass screens flush on the real A320 PFD / ND / ECAM bays
        if (state.liveScreenGroup) {
          state.liveScreenGroup.visible = true;
        }
      };

      if (this._cockpitParsedCache[key]) {
        attachClone(this._cockpitParsedCache[key]);
        return true;
      }

      const parseBuffer = (arrayBuf) => {
        try {
          const loader = new THREE.GLTFLoader();
          loader.parse(
            arrayBuf.slice ? arrayBuf.slice(0) : arrayBuf,
            '',
            (gltf) => {
              if (gltf && gltf.scene) {
                this._cockpitParsedCache[key] = gltf.scene;
                attachClone(gltf.scene);
              }
            },
            () => {}
          );
          return true;
        } catch (_) {
          return false;
        }
      };

      if (buf) return parseBuffer(buf);

      if (typeof fetch === 'function') {
        const fetchKey = `models/${key}.glb`;
        const pending = cockpitFetchCache.get(key) || fetch(fetchKey)
          .then((r) => (r && r.ok ? r.arrayBuffer() : null))
          .then((b) => {
            if (b) {
              this.glbBuffers = this.glbBuffers || {};
              this.glbBuffers[key] = b;
            }
            return b;
          })
          .catch(() => null)
          .finally(() => { cockpitFetchCache.delete(key); });
        cockpitFetchCache.set(key, pending);
        pending.then((loadedBuf) => {
          if (loadedBuf) parseBuffer(loadedBuf);
        });
      }
      return false;
    },

    _createCockpitScreenTexture(width = 256, height = 256) {
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
        return { canvas: null, ctx: null, texture: null };
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext ? canvas.getContext('2d') : null;
      const texture = (ctx && typeof THREE !== 'undefined' && typeof THREE.CanvasTexture === 'function')
        ? new THREE.CanvasTexture(canvas)
        : null;
      if (texture) {
        texture.minFilter = THREE.LinearFilter;
        texture.magFilter = THREE.LinearFilter;
      }
      return { canvas, ctx, texture };
    },

    _createStaticPanelTexture(width, height, drawFn) {
      const obj = this._createCockpitScreenTexture(width, height);
      if (obj.ctx) {
        drawFn(obj.ctx, width, height);
        if (obj.texture) obj.texture.needsUpdate = true;
      }
      return obj.texture;
    },

    _makeMCPTexture(profile) {
      return this._createStaticPanelTexture(512, 96, (ctx, W, H) => {
        ctx.fillStyle = profile.manufacturer === 'airbus' ? '#2c3d4f' : '#252a33';
        ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 2;
        ctx.strokeRect(2, 2, W - 4, H - 4);

        const cols = [
          { x: 18,  lbl: 'SPD / MACH', val: '250' },
          { x: 136, lbl: 'HDG / TRK',  val: '354' },
          { x: 266, lbl: 'ALTITUDE',   val: '10000' },
          { x: 400, lbl: 'V/S · FPA',  val: '+0000' }
        ];
        cols.forEach((c) => {
          ctx.fillStyle = '#cbd5e1';
          ctx.font = 'bold 11px monospace';
          ctx.fillText(c.lbl, c.x, 18);
          ctx.fillStyle = '#090d14';
          ctx.fillRect(c.x, 24, 96, 28);
          ctx.strokeStyle = '#334155';
          ctx.strokeRect(c.x, 24, 96, 28);
          ctx.fillStyle = '#fbbf24';
          ctx.font = 'bold 20px monospace';
          ctx.fillText(c.val, c.x + 8, 45);
        });

        // Glowing green autopilot pushbuttons
        const btns = ['FD', 'A/THR', 'AP1', 'AP2', 'LOC', 'APPR'];
        btns.forEach((b, i) => {
          const bx = 26 + i * 78;
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(bx, 62, 56, 24);
          ctx.fillStyle = (i <= 2) ? '#22c55e' : '#64748b';
          ctx.fillRect(bx + 12, 65, 32, 4);
          ctx.fillStyle = '#e2e8f0';
          ctx.font = 'bold 11px monospace';
          ctx.textAlign = 'center';
          ctx.fillText(b, bx + 28, 82);
        });
        ctx.textAlign = 'left';
      });
    },

    _makePedestalTexture(profile) {
      return this._createStaticPanelTexture(512, 512, (ctx, W, H) => {
        ctx.fillStyle = '#1e242d';
        ctx.fillRect(0, 0, W, H);

        // Dual MCDU / FMC Flight Computer displays at top of pedestal
        [24, 276].forEach((mx, idx) => {
          ctx.fillStyle = '#11161f';
          ctx.fillRect(mx, 18, 212, 236);
          ctx.strokeStyle = '#475569';
          ctx.strokeRect(mx, 18, 212, 236);

          // MCDU screen
          ctx.fillStyle = '#05080f';
          ctx.fillRect(mx + 14, 28, 184, 110);
          ctx.fillStyle = '#22c55e';
          ctx.font = 'bold 12px monospace';
          ctx.fillText(idx === 0 ? 'F-PLN  RKPK -> RKSI' : 'PERF TAKEOFF  V2 142', mx + 22, 48);
          ctx.fillStyle = '#38bdf8';
          ctx.fillText('CRZ FL280   CI 35', mx + 22, 70);
          ctx.fillStyle = '#e2e8f0';
          ctx.fillText('RWY 36L  HDG 354°', mx + 22, 92);
          ctx.fillStyle = '#fbbf24';
          ctx.fillText(profile.gravelKit ? 'GRAVEL KIT: ACTIVE' : 'NAV MODE: ARMED', mx + 22, 114);

          // Keypad grid
          for (let r = 0; r < 5; r++) {
            for (let c = 0; c < 6; c++) {
              ctx.fillStyle = '#273140';
              ctx.fillRect(mx + 16 + c * 30, 148 + r * 19, 22, 13);
            }
          }
        });

        // Throttle detent markings (center-bottom quadrant deck)
        ctx.fillStyle = '#0f141c';
        ctx.fillRect(150, 274, 212, 210);
        ctx.strokeStyle = '#64748b';
        ctx.strokeRect(150, 274, 212, 210);
        const detents = profile.manufacturer === 'airbus'
          ? ['TO/GA', 'FLX MCT', 'CLB', 'IDLE', 'REV']
          : ['TOGA', 'CLB', 'CRZ', 'IDLE', 'REV'];
        detents.forEach((d, i) => {
          const dy = 302 + i * 38;
          ctx.fillStyle = d.includes('REV') ? '#f59e0b' : '#e2e8f0';
          ctx.font = 'bold 12px monospace';
          ctx.fillText(d, 160, dy);
          ctx.fillStyle = '#334155';
          ctx.fillRect(225, dy - 8, 120, 4);
        });

        // Left & Right VHF Radio / Transponder panels
        [24, 382].forEach((rx) => {
          ctx.fillStyle = '#11161f';
          ctx.fillRect(rx, 274, 106, 210);
          ctx.fillStyle = '#05080f';
          ctx.fillRect(rx + 10, 290, 86, 28);
          ctx.fillStyle = '#fbbf24';
          ctx.font = 'bold 14px monospace';
          ctx.fillText('118.200', rx + 16, 309);
          ctx.fillStyle = '#94a3b8';
          ctx.font = '10px monospace';
          ctx.fillText('VHF1 ACTIVE', rx + 14, 334);
          ctx.fillText('XPDR  1200', rx + 14, 370);
          ctx.fillText('ENG MASTER', rx + 14, 420);
        });
      });
    },

    _makeOverheadTexture(profile) {
      return this._createStaticPanelTexture(512, 256, (ctx, W, H) => {
        ctx.fillStyle = profile.manufacturer === 'airbus' ? '#2c3d4f' : '#262b33';
        ctx.fillRect(0, 0, W, H);
        const sections = ['ADIRS', 'FLT CTL', 'ELEC', 'FUEL PUMPS', 'HYD', 'AIR COND', 'APU', 'EXT LT'];
        for (let i = 0; i < 8; i++) {
          const col = i % 4;
          const row = Math.floor(i / 4);
          const bx = 12 + col * 124;
          const by = 12 + row * 120;
          ctx.strokeStyle = '#64748b';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(bx, by, 114, 108);
          ctx.fillStyle = '#e2e8f0';
          ctx.font = 'bold 11px monospace';
          ctx.fillText(sections[i], bx + 8, by + 16);
          for (let r = 0; r < 3; r++) {
            for (let c = 0; c < 4; c++) {
              const sx = bx + 10 + c * 25;
              const sy = by + 28 + r * 24;
              ctx.fillStyle = '#0f172a';
              ctx.fillRect(sx, sy, 18, 16);
              if ((i + r + c) % 4 === 0) {
                ctx.fillStyle = (c % 2 === 0) ? '#38bdf8' : '#22c55e';
                ctx.fillRect(sx + 3, sy + 4, 12, 4);
              } else if ((i + r + c) % 7 === 0) {
                ctx.fillStyle = '#f59e0b';
                ctx.fillRect(sx + 3, sy + 9, 12, 4);
              }
            }
          }
        }
      });
    },

    disposeCockpit3D() {
      if (this.cockpit3dGroup && this.scene) {
        this.scene.remove(this.cockpit3dGroup);
      }
      if (this._cockpit3d) {
        if (this._cockpit3d.screens) {
          for (const s of Object.values(this._cockpit3d.screens)) {
            if (s && s.texture && typeof s.texture.dispose === 'function') s.texture.dispose();
          }
        }
        if (Array.isArray(this._cockpit3d.staticTextures)) {
          for (const t of this._cockpit3d.staticTextures) {
            if (t && typeof t.dispose === 'function') t.dispose();
          }
        }
      }
      this.cockpit3dGroup = null;
      this._cockpit3d = null;
      this._cockpitBuiltType = null;
    },

    ensureCockpit3D(planeType) {
      if (!this.scene || typeof THREE === 'undefined') return null;
      const type = String(planeType || this.currentPlaneType || 'a320').toLowerCase();
      if (this.cockpit3dGroup && this._cockpitBuiltType === type) {
        return this.cockpit3dGroup;
      }
      this.disposeCockpit3D();

      const profile = getCockpitProfile(type);
      const root = new THREE.Group();
      root.name = `Cockpit3D_${type}`;
      root.visible = false;

      const state = {
        profile,
        frameCount: 0,
        yokeColumnPivot: null,
        yokeWheelPivot: null,
        sidestickPivot: null,
        throttlePivots: [],
        reverserPivots: [],
        flapLeverPivot: null,
        spoilerLeverPivot: null,
        gearLeverPivot: null,
        gearLights: [],
        masterWarnLight: null,
        domeLight: null,
        staticTextures: [],
        screens: {
          pfd: this._createCockpitScreenTexture(256, 256),
          nd: this._createCockpitScreenTexture(256, 256),
          eicas: this._createCockpitScreenTexture(256, 256)
        }
      };

      const panelMat = new THREE.MeshStandardMaterial({
        color: profile.panelColor,
        roughness: 0.68,
        metalness: 0.22
      });
      const darkMat = new THREE.MeshStandardMaterial({
        color: profile.trimColor,
        roughness: 0.80,
        metalness: 0.16
      });
      const coamingMat = new THREE.MeshStandardMaterial({
        color: 0x161b22,
        roughness: 0.88,
        metalness: 0.08
      });
      const frameMat = new THREE.MeshStandardMaterial({
        color: profile.windowStyle === 'airbus_a350_panoramic' ? 0x0d131f : 0x1c222b,
        roughness: 0.62,
        metalness: 0.30
      });
      const metalMat = new THREE.MeshStandardMaterial({
        color: 0xd0d8e2,
        roughness: 0.24,
        metalness: 0.88
      });
      const gripMat = new THREE.MeshStandardMaterial({
        color: 0x101318,
        roughness: 0.84,
        metalness: 0.10
      });
      const whiteMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.5, metalness: 0.1 });

      // Soft cockpit interior lights so real textured CAD panels & instruments are crisp day & night
      if (typeof THREE.PointLight === 'function') {
        const domeLight = new THREE.PointLight(0xfff5e8, 1.5, 16);
        domeLight.position.set(0.6, 0.8, -1.4);
        root.add(domeLight);
        state.domeLight = domeLight;
      }

      const shellGroup = new THREE.Group();
      shellGroup.name = 'ProceduralCockpitShell';
      root.add(shellGroup);
      const targetGroup = shellGroup;

      if (profile.windowStyle === 'open_biplane') {
        const woodMat = new THREE.MeshStandardMaterial({ color: 0x8b5a2b, roughness: 0.82, metalness: 0.05 });
        [-1.85, 1.85].forEach((sx) => {
          const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3.2, 8), woodMat);
          strut.position.set(sx, 0.2, -2.8);
          targetGroup.add(strut);
        });
        const topSpar = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.10, 0.22), woodMat);
        topSpar.position.set(0, 1.65, -2.8);
        targetGroup.add(topSpar);
        const cradleBar = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.12, 0.24), woodMat);
        cradleBar.position.set(0, -1.15, -2.4);
        targetGroup.add(cradleBar);

        const leverPivot = new THREE.Group();
        leverPivot.position.set(-0.95, -1.15, -2.1);
        const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 1.0, 8), woodMat);
        stick.position.set(0, 0.5, 0);
        leverPivot.add(stick);
        targetGroup.add(leverPivot);
        state.sidestickPivot = leverPivot;

        const thrPivot = new THREE.Group();
        thrPivot.position.set(0.95, -1.15, -2.1);
        const thr = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.85, 8), metalMat);
        thr.position.set(0, 0.42, 0);
        thrPivot.add(thr);
        targetGroup.add(thrPivot);
        state.throttlePivots.push(thrPivot);
      } else {
        const mcpTex = this._makeMCPTexture(profile);
        const pedTex = this._makePedestalTexture(profile);
        const ohTex = this._makeOverheadTexture(profile);
        if (mcpTex) state.staticTextures.push(mcpTex);
        if (pedTex) state.staticTextures.push(pedTex);
        if (ohTex) state.staticTextures.push(ohTex);

        // =====================================================================
        // 1. FULLY ENCLOSED AIRLINER FLIGHT DECK SHELL & ANGLED WINDSHIELD
        // =====================================================================
        const isNarrowVisor = profile.windowStyle === 'concorde_visor';
        const isPanoramic = profile.windowStyle === 'airbus_a350_panoramic';
        const isBoeingV = profile.windowStyle === 'boeing_v' || profile.windowStyle === 'boeing_classic';
        const topY = isNarrowVisor ? 1.15 : 1.46;

        // Center windshield mullion (Captain sits left of centerline; center post sits at x = +1.12)
        const centerPost = new THREE.Mesh(
          new THREE.BoxGeometry(isPanoramic ? 0.13 : 0.17, topY + 1.25, 0.24),
          frameMat
        );
        centerPost.position.set(1.12, (topY - 0.85) * 0.5, -3.28);
        centerPost.rotation.x = isNarrowVisor ? -0.58 : -0.36;
        targetGroup.add(centerPost);

        // Left A-pillar (Captain's front/side windshield divider)
        const leftAPillar = new THREE.Mesh(new THREE.BoxGeometry(0.18, topY + 1.3, 0.24), frameMat);
        leftAPillar.position.set(-1.55, (topY - 0.85) * 0.5, -2.92);
        leftAPillar.rotation.x = -0.30;
        leftAPillar.rotation.z = isBoeingV ? -0.15 : -0.09;
        targetGroup.add(leftAPillar);

        // Right A-pillar (First Officer's front/side windshield divider)
        const rightAPillar = new THREE.Mesh(new THREE.BoxGeometry(0.18, topY + 1.3, 0.24), frameMat);
        rightAPillar.position.set(3.72, (topY - 0.85) * 0.5, -2.92);
        rightAPillar.rotation.x = -0.30;
        rightAPillar.rotation.z = isBoeingV ? 0.15 : 0.09;
        targetGroup.add(rightAPillar);

        // Left & Right B-pillars (aft edge of side windows) + enclosed cockpit aft cabin walls
        const leftBPillar = new THREE.Mesh(new THREE.BoxGeometry(0.22, 3.2, 0.45), frameMat);
        leftBPillar.position.set(-2.22, 0.15, -0.45);
        targetGroup.add(leftBPillar);

        const rightBPillar = new THREE.Mesh(new THREE.BoxGeometry(0.22, 3.2, 0.45), frameMat);
        rightBPillar.position.set(4.35, 0.15, -0.45);
        targetGroup.add(rightBPillar);

        // Lower side cockpit walls (below side windows, extending full length so looking left/right is 100% enclosed)
        const leftLowerWall = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.85, 4.6), darkMat);
        leftLowerWall.position.set(-2.15, -1.58, -1.25);
        targetGroup.add(leftLowerWall);

        const rightLowerWall = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.85, 4.6), darkMat);
        rightLowerWall.position.set(4.30, -1.58, -1.25);
        targetGroup.add(rightLowerWall);

        // Upper side window headers (left & right eaves)
        const leftEave = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.45, 4.6), frameMat);
        leftEave.position.set(-2.05, topY + 0.12, -1.25);
        targetGroup.add(leftEave);

        const rightEave = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.45, 4.6), frameMat);
        rightEave.position.set(4.20, topY + 0.12, -1.25);
        targetGroup.add(rightEave);

        // Upper windshield brow header & textured Overhead Switch Panel
        const topHeader = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.28, 0.65), frameMat);
        topHeader.position.set(1.08, topY + 0.04, -2.85);
        targetGroup.add(topHeader);

        const ceilingDeck = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.20, 4.6), darkMat);
        ceilingDeck.position.set(1.08, topY + 0.34, -1.0);
        targetGroup.add(ceilingDeck);

        const overheadMat = ohTex
          ? new THREE.MeshBasicMaterial({ map: ohTex })
          : darkMat;
        const overheadPanel = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 1.75), overheadMat);
        overheadPanel.position.set(1.10, topY + 0.08, -1.92);
        overheadPanel.rotation.x = Math.PI / 2 + 0.24;
        targetGroup.add(overheadPanel);

        // Floor deck & lower nose bulkhead (prevents seeing runway through dashboard gaps)
        const floorDeck = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.16, 4.8), darkMat);
        floorDeck.position.set(1.08, -2.42, -1.4);
        targetGroup.add(floorDeck);

        const lowerNoseBulkhead = new THREE.Mesh(new THREE.BoxGeometry(6.6, 1.65, 0.26), darkMat);
        lowerNoseBulkhead.position.set(1.08, -1.70, -3.38);
        targetGroup.add(lowerNoseBulkhead);

        // Classic Boeing 737-200 / MD-80 Signature Upper Eyebrow Windows (아이브로우 창문)
        if (profile.hasEyebrowWindows) {
          const browGlassMat = new THREE.MeshBasicMaterial({
            color: 0x38bdf8,
            transparent: true,
            opacity: 0.24
          });
          [-0.35, 2.55].forEach((bx, idx) => {
            const brow = new THREE.Mesh(new THREE.PlaneGeometry(1.18, 0.26), browGlassMat);
            brow.position.set(bx, topY + 0.16, -2.68);
            brow.rotation.x = 0.42;
            brow.rotation.z = idx === 0 ? 0.10 : -0.10;
            targetGroup.add(brow);
          });
        }

        // =====================================================================
        // 2. CONTOURED GLARESHIELD, TEXTURED MCP/FCU AUTOPILOT BAR & DASHBOARD
        // =====================================================================
        const glareshield = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.18, 1.25), coamingMat);
        glareshield.position.set(1.08, -0.80, -3.05);
        targetGroup.add(glareshield);

        // Overhanging padded brow lip
        const browLip = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.10, 0.42), coamingMat);
        browLip.position.set(1.08, -0.82, -2.55);
        targetGroup.add(browLip);

        // Textured MCP / FCU Autopilot Panel with glowing amber LEDs & green AP buttons
        const mcpFaceMat = mcpTex ? new THREE.MeshBasicMaterial({ map: mcpTex }) : panelMat;
        const mcpBody = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.34, 0.30), darkMat);
        mcpBody.position.set(1.12, -0.68, -2.92);
        targetGroup.add(mcpBody);
        const mcpFace = new THREE.Mesh(new THREE.PlaneGeometry(2.50, 0.32), mcpFaceMat);
        mcpFace.position.set(1.12, -0.68, -2.76);
        targetGroup.add(mcpFace);

        // MCP rotary knobs (SPD, HDG, ALT, V/S)
        [0.24, 0.84, 1.44, 2.02].forEach((kx) => {
          const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.10, 12), metalMat);
          knob.rotation.x = Math.PI / 2;
          knob.position.set(kx, -0.74, -2.72);
          targetGroup.add(knob);
        });

        // Master Warning light (flashes red during stall/emergency)
        const masterWarnMat = new THREE.MeshBasicMaterial({ color: 0x3b1212 });
        const masterWarn = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.10, 0.05), masterWarnMat);
        masterWarn.position.set(-0.42, -0.70, -2.74);
        targetGroup.add(masterWarn);
        state.masterWarnLight = masterWarn;

        // Main sloped instrument panel backing
        const mainDash = new THREE.Mesh(new THREE.BoxGeometry(6.3, 1.28, 0.34), panelMat);
        mainDash.position.set(1.08, -1.48, -3.08);
        mainDash.rotation.x = -0.16;
        targetGroup.add(mainDash);

        // Captain's left armrest & side console
        const leftConsole = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.72, 2.8), darkMat);
        leftConsole.position.set(-1.82, -1.42, -1.85);
        targetGroup.add(leftConsole);

        // =====================================================================
        // 3. LIVE GLASS DISPLAYS (CAPTAIN PFD/ND + CENTER EICAS + FO ND/PFD)
        // =====================================================================
        const addScreen = (screenObj, x, y, z, w, h) => {
          const bezel = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, h + 0.08, 0.06), gripMat);
          bezel.position.set(x, y, z - 0.02);
          bezel.rotation.x = -0.16;
          targetGroup.add(bezel);

          const screenMat = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            map: screenObj.texture || null
          });
          const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), screenMat);
          plane.position.set(x, y, z + 0.02);
          plane.rotation.x = -0.16;
          targetGroup.add(plane);
        };

        // Captain PFD & ND
        addScreen(state.screens.pfd, -0.58, -1.34, -2.86, 0.86, 0.80);
        addScreen(state.screens.nd,   0.36, -1.34, -2.86, 0.86, 0.80);
        // Center EICAS / ECAM
        addScreen(state.screens.eicas, 1.32, -1.34, -2.86, 0.84, 0.80);
        // First Officer ND & PFD (reuses live textures for authentic full-width airliner cockpit!)
        addScreen(state.screens.nd,   2.58, -1.34, -2.86, 0.84, 0.80);
        addScreen(state.screens.pfd,  3.50, -1.34, -2.86, 0.84, 0.80);

        // Dedicated live screen overlay group aligned to the real A320 CAD flightdeck screen bays
        const liveScreenGroup = new THREE.Group();
        liveScreenGroup.name = 'RealCAD_LiveScreens';
        liveScreenGroup.visible = false;
        const addCadScreen = (screenObj, x, y, z, w, h) => {
          const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, map: screenObj.texture || null });
          const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
          mesh.position.set(x, y, z);
          mesh.rotation.x = -0.22;
          liveScreenGroup.add(mesh);
        };
        addCadScreen(state.screens.pfd,   -0.38, -1.14, -2.60, 0.56, 0.54);
        addCadScreen(state.screens.nd,     0.28, -1.14, -2.60, 0.56, 0.54);
        addCadScreen(state.screens.eicas,  1.50, -1.14, -2.60, 0.54, 0.52);
        root.add(liveScreenGroup);
        state.liveScreenGroup = liveScreenGroup;

        // Landing Gear Handle + 3-Green Indicator between EICAS and FO ND
        const gearHousing = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.56, 0.10), darkMat);
        gearHousing.position.set(1.94, -1.26, -2.86);
        gearHousing.rotation.x = -0.16;
        targetGroup.add(gearHousing);

        const gearPivot = new THREE.Group();
        gearPivot.position.set(1.94, -1.32, -2.79);
        const gearShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.26, 8), metalMat);
        gearShaft.rotation.x = Math.PI / 2;
        gearShaft.position.set(0, 0, 0.13);
        gearPivot.add(gearShaft);
        const gearWheelKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.072, 0.06, 14), whiteMat);
        gearWheelKnob.rotation.z = Math.PI / 2;
        gearWheelKnob.position.set(0, 0, 0.26);
        gearPivot.add(gearWheelKnob);
        targetGroup.add(gearPivot);
        state.gearLeverPivot = gearPivot;

        [-0.075, 0, 0.075].forEach((gx) => {
          const glMat = new THREE.MeshBasicMaterial({ color: 0x22c55e });
          const gl = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.052, 0.04), glMat);
          gl.position.set(1.94 + gx, -1.06, -2.82);
          targetGroup.add(gl);
          state.gearLights.push(gl);
        });

        // =====================================================================
        // 4. FLIGHT CONTROLS: AIRBUS SIDESTICK vs BOEING / CONCORDE YOKE
        // =====================================================================
        if (profile.controlType === 'sidestick') {
          const stickBase = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.18, 14), gripMat);
          stickBase.position.set(-1.58, -1.16, -2.14);
          targetGroup.add(stickBase);

          const stickPivot = new THREE.Group();
          stickPivot.position.set(-1.58, -1.10, -2.14);
          const gripShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.050, 0.064, 0.44, 12), gripMat);
          gripShaft.position.set(0, 0.22, 0);
          stickPivot.add(gripShaft);
          const gripHead = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.14, 0.14), gripMat);
          gripHead.position.set(0, 0.44, -0.02);
          stickPivot.add(gripHead);
          const apBtn = new THREE.Mesh(
            new THREE.SphereGeometry(0.026, 8, 8),
            new THREE.MeshBasicMaterial({ color: 0xef4444 })
          );
          apBtn.position.set(0.055, 0.45, 0.02);
          stickPivot.add(apBtn);
          targetGroup.add(stickPivot);
          state.sidestickPivot = stickPivot;

          // Airbus Captain Folding Tray Table
          const tray = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.06, 0.56), panelMat);
          tray.position.set(-0.22, -1.82, -2.35);
          targetGroup.add(tray);
        } else {
          // BOEING / DOUGLAS / CONCORDE CENTER CONTROL YOKE
          const colPivot = new THREE.Group();
          colPivot.position.set(-0.22, -2.35, -2.32);

          const column = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.095, 1.05, 14), darkMat);
          column.position.set(0, 0.52, 0);
          colPivot.add(column);

          const wheelPivot = new THREE.Group();
          wheelPivot.position.set(0, 1.02, 0.06);

          const hub = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.22, 0.14), gripMat);
          wheelPivot.add(hub);
          const clipPlate = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.15, 0.03), panelMat);
          clipPlate.position.set(0, 0, 0.08);
          wheelPivot.add(clipPlate);

          if (profile.controlType === 'concorde_yoke') {
            [-1, 1].forEach((side) => {
              const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, 0.42, 10), gripMat);
              arm.position.set(side * 0.28, -0.02, 0);
              arm.rotation.z = side * 1.18;
              wheelPivot.add(arm);
              const horn = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.046, 0.44, 10), gripMat);
              horn.position.set(side * 0.46, 0.12, 0.02);
              horn.rotation.z = -side * 0.26;
              wheelPivot.add(horn);
            });
          } else {
            const crossBar = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.92, 12), gripMat);
            crossBar.rotation.z = Math.PI / 2;
            crossBar.position.set(0, -0.06, 0);
            wheelPivot.add(crossBar);
            [-0.46, 0.46].forEach((hx) => {
              const horn = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.052, 0.52, 12), gripMat);
              horn.position.set(hx, 0.18, 0.02);
              horn.rotation.z = hx < 0 ? 0.12 : -0.12;
              wheelPivot.add(horn);
              const tip = new THREE.Mesh(new THREE.SphereGeometry(0.052, 10, 8), gripMat);
              tip.position.set(hx * 1.06, 0.44, 0.02);
              wheelPivot.add(tip);
            });
          }

          colPivot.add(wheelPivot);
          targetGroup.add(colPivot);
          state.yokeColumnPivot = colPivot;
          state.yokeWheelPivot = wheelPivot;
        }

        // =====================================================================
        // 5. TEXTURED CENTER PEDESTAL (MCDU / RADIOS) & MOVING THROTTLE QUADRANT
        // =====================================================================
        const pedestal = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.85, 1.85), darkMat);
        pedestal.position.set(1.18, -2.04, -2.22);
        targetGroup.add(pedestal);

        if (pedTex) {
          const pedTop = new THREE.Mesh(
            new THREE.PlaneGeometry(1.52, 1.78),
            new THREE.MeshBasicMaterial({ map: pedTex })
          );
          pedTop.rotation.x = -Math.PI / 2;
          pedTop.position.set(1.18, -1.605, -2.22);
          targetGroup.add(pedTop);
        }

        // Boeing signature black/white striped Stabilizer Trim Wheels
        if (profile.manufacturer === 'boeing') {
          [-0.82, 0.82].forEach((tx) => {
            const trimWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.06, 20), gripMat);
            trimWheel.rotation.z = Math.PI / 2;
            trimWheel.position.set(1.18 + tx, -1.80, -2.25);
            targetGroup.add(trimWheel);
            const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.68, 0.08), whiteMat);
            stripe.position.set(1.18 + tx, -1.80, -2.25);
            targetGroup.add(stripe);
          });
        }

        // Throttle Levers (2, 3, or 4 engines)
        const numEngines = profile.numEngines || 2;
        const leverSpacing = numEngines >= 4 ? 0.17 : (numEngines === 3 ? 0.22 : 0.28);
        const startX = 1.18 - ((numEngines - 1) * leverSpacing) / 2;

        for (let e = 0; e < numEngines; e++) {
          const lx = startX + e * leverSpacing;
          const tPivot = new THREE.Group();
          tPivot.position.set(lx, -1.60, -2.25);

          const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.028, 0.46, 8), metalMat);
          stalk.position.set(0, 0.23, 0);
          tPivot.add(stalk);

          if (profile.manufacturer === 'airbus') {
            const handle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, 0.12), gripMat);
            handle.position.set(0, 0.46, 0);
            tPivot.add(handle);
            const cap = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.025, 0.10), metalMat);
            cap.position.set(0, 0.50, 0);
            tPivot.add(cap);
          } else {
            const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.15, 12), gripMat);
            knob.rotation.z = Math.PI / 2;
            knob.position.set(0, 0.46, 0);
            tPivot.add(knob);
          }

          const revPivot = new THREE.Group();
          revPivot.position.set(0, 0.32, -0.05);
          const revHandle = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.12, 0.035), metalMat);
          revHandle.position.set(0, 0.06, -0.02);
          revPivot.add(revHandle);
          tPivot.add(revPivot);

          targetGroup.add(tPivot);
          state.throttlePivots.push(tPivot);
          state.reverserPivots.push(revPivot);
        }

        // Speedbrake / Spoiler Lever
        const spPivot = new THREE.Group();
        spPivot.position.set(0.60, -1.60, -2.20);
        const spStalk = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.34, 8), metalMat);
        spStalk.position.set(0, 0.17, 0);
        spPivot.add(spStalk);
        const spKnob = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.06, 0.09), whiteMat);
        spKnob.position.set(0, 0.34, 0);
        spPivot.add(spKnob);
        targetGroup.add(spPivot);
        state.spoilerLeverPivot = spPivot;

        // Flap Lever
        const flPivot = new THREE.Group();
        flPivot.position.set(1.76, -1.60, -2.20);
        const flStalk = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.34, 8), metalMat);
        flStalk.position.set(0, 0.17, 0);
        flPivot.add(flStalk);
        const flKnob = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.04, 0.10), whiteMat);
        flKnob.position.set(0, 0.34, 0);
        flPivot.add(flKnob);
        targetGroup.add(flPivot);
        state.flapLeverPivot = flPivot;
      }

      this.scene.add(root);
      this.cockpit3dGroup = root;
      this._cockpit3d = state;
      this._cockpitBuiltType = type;
      this._drawCockpitScreens(state, 0);
      // If a real textured CAD cockpit GLB is bundled (e.g. Airbus A320), mount it cleanly
      // and hide the procedural shell so there is ZERO overlap!
      this._mountRealCockpitGLB(root, targetGroup, state, type);
      return root;
    },

    updateCockpit3D(currentKmh, dt) {
      const profile = getCockpitProfile(this.currentPlaneType);
      const usesNativeModelCockpit = Boolean(
        profile.usesNativeModelCockpit
        || (typeof this.isHelicopterPlane === 'function' && this.isHelicopterPlane(this.currentPlaneType))
      );
      const showCockpit = (
        this.cameraMode === '1st'
        && !this.isDestroyed
        && Boolean(this.planeGroup)
        && !usesNativeModelCockpit
      );
      if (!showCockpit) {
        if (this.cockpit3dGroup) this.cockpit3dGroup.visible = false;
        return;
      }

      const group = this.ensureCockpit3D(this.currentPlaneType);
      const state = this._cockpit3d;
      if (!group || !state) return;

      const eyeLocal = this.getCockpitCameraOffset(this.currentPlaneType, '1st');
      const planePos = this.planeGroup.position;
      const planeQuat = this.planeGroup.quaternion;
      group.position.copy(eyeLocal).applyQuaternion(planeQuat).add(planePos);
      group.quaternion.copy(planeQuat);
      group.visible = true;

      let pitchCmd = (this.stickNormPitch || 0) + (this.gyroNormPitch || 0);
      let rollCmd = (this.stickNormRoll || 0) + (this.gyroNormRoll || 0);
      if (this.keys) {
        if (this.keys.down) pitchCmd += 0.85;
        if (this.keys.up) pitchCmd -= 0.85;
        if (this.keys.left) rollCmd -= 0.85;
        if (this.keys.right) rollCmd += 0.85;
      }
      if (this.hotasState && this.hotasState.connected) {
        pitchCmd += this.hotasState.pitch || 0;
        rollCmd += this.hotasState.roll || 0;
      }
      pitchCmd = Math.max(-1, Math.min(1, pitchCmd));
      rollCmd = Math.max(-1, Math.min(1, rollCmd));

      const lerpFactor = Math.min(1.0, (dt || 0.016) * 12.0);
      state._smoothPitch = (state._smoothPitch || 0) + (pitchCmd - (state._smoothPitch || 0)) * lerpFactor;
      state._smoothRoll = (state._smoothRoll || 0) + (rollCmd - (state._smoothRoll || 0)) * lerpFactor;

      if (state.yokeColumnPivot) {
        state.yokeColumnPivot.rotation.x = state._smoothPitch * 0.24;
      }
      if (state.yokeWheelPivot) {
        state.yokeWheelPivot.rotation.z = -state._smoothRoll * 1.05;
      }
      if (state.sidestickPivot) {
        state.sidestickPivot.rotation.x = state._smoothPitch * 0.32;
        state.sidestickPivot.rotation.z = -state._smoothRoll * 0.32;
      }

      const thr = Math.max(0, Math.min(1, Number(this.throttle) || 0));
      const targetThrRot = 0.38 - thr * 0.90;
      const revRot = this.reverseThrustActive ? 0.65 : 0.0;
      for (let i = 0; i < state.throttlePivots.length; i++) {
        state.throttlePivots[i].rotation.x += (targetThrRot - state.throttlePivots[i].rotation.x) * lerpFactor;
      }
      for (let i = 0; i < state.reverserPivots.length; i++) {
        state.reverserPivots[i].rotation.x += (revRot - state.reverserPivots[i].rotation.x) * lerpFactor;
      }

      if (state.spoilerLeverPivot) {
        const spTarget = this.spoilerExtended ? 0.58 : -0.22;
        state.spoilerLeverPivot.rotation.x += (spTarget - state.spoilerLeverPivot.rotation.x) * lerpFactor;
      }
      if (state.flapLeverPivot) {
        const flapIdx = Math.max(0, Math.min(3, Number(this.flapIndex) || 0));
        const flTarget = -0.30 + (flapIdx / 3) * 0.85;
        state.flapLeverPivot.rotation.x += (flTarget - state.flapLeverPivot.rotation.x) * lerpFactor;
      }
      if (state.gearLeverPivot) {
        const isGearDown = (this.gearPhase === 'DOWN' || this.gearPhase === 'EXTENDING');
        const gTarget = isGearDown ? -0.35 : 0.42;
        state.gearLeverPivot.rotation.x += (gTarget - state.gearLeverPivot.rotation.x) * lerpFactor;
      }

      // Animate real CAD cockpit GLB control nodes when mounted
      const cad = state.cadControls;
      if (cad) {
        if (cad.sidestickL) {
          cad.sidestickL.rotation.x = state._smoothPitch * 0.28;
          cad.sidestickL.rotation.z = -state._smoothRoll * 0.28;
        }
        if (cad.sidestickR) {
          cad.sidestickR.rotation.x = state._smoothPitch * 0.28;
          cad.sidestickR.rotation.z = -state._smoothRoll * 0.28;
        }
        const targetCadThr = this.reverseThrustActive ? 0.30 : (-thr * 0.72);
        if (cad.throttleL) {
          cad.throttleL.rotation.x += (targetCadThr - cad.throttleL.rotation.x) * lerpFactor;
        }
        if (cad.throttleR) {
          cad.throttleR.rotation.x += (targetCadThr - cad.throttleR.rotation.x) * lerpFactor;
        }
        if (cad.flapLever) {
          const flapIdx = Math.max(0, Math.min(3, Number(this.flapIndex) || 0));
          const flCadTarget = (flapIdx / 3) * 0.65;
          cad.flapLever.rotation.x += (flCadTarget - cad.flapLever.rotation.x) * lerpFactor;
        }
        if (cad.speedbrakeLever) {
          const spCadTarget = this.spoilerExtended ? 0.65 : 0.0;
          cad.speedbrakeLever.rotation.x += (spCadTarget - cad.speedbrakeLever.rotation.x) * lerpFactor;
        }
        if (cad.gearLever) {
          const isGearDown = (this.gearPhase === 'DOWN' || this.gearPhase === 'EXTENDING');
          const gCadTarget = isGearDown ? 0.28 : -0.28;
          cad.gearLever.rotation.x += (gCadTarget - cad.gearLever.rotation.x) * lerpFactor;
        }
      }
      if (state.gearLights.length > 0) {
        const hex = this.gearPhase === 'DOWN'
          ? 0x22c55e
          : (this.gearPhase === 'UP' ? 0x1e293b : 0xef4444);
        for (let i = 0; i < state.gearLights.length; i++) {
          state.gearLights[i].material.color.setHex(hex);
        }
      }

      if (state.masterWarnLight) {
        const alertActive = Boolean(this.isStalling || this.currentEmergency || this.gpwsState);
        const blink = alertActive && (Math.floor(Date.now() / 220) % 2 === 0);
        state.masterWarnLight.material.color.setHex(blink ? 0xef4444 : 0x3b1212);
      }
      if (state.domeLight) {
        const isNight = (this.timeOfDay === 'night');
        state.domeLight.color.setHex(isNight ? 0xffb347 : 0xeef6ff);
        state.domeLight.intensity = isNight ? 1.0 : 0.60;
      }

      state.frameCount = (state.frameCount + 1) % 3;
      if (state.frameCount === 0) {
        this._drawCockpitScreens(state, currentKmh || 0);
      }
    },

    _drawCockpitScreens(state, currentKmh) {
      if (!state || !state.screens) return;
      const pitchRad = Number(this.pitch) || 0;
      const rollRad = Number(this.roll) || 0;
      const altM = Math.max(0, Math.round((this.planeGroup ? this.planeGroup.position.y : 0) - (this.groundY || 0)));
      const vsMs = Number(this.verticalSpeed) || 0;
      const hdgDeg = typeof this.getAircraftHeadingDeg === 'function'
        ? Math.round(this.getAircraftHeadingDeg())
        : 354;
      const n1Pct = Math.max(0, Math.min(105, Number(this.n1) || 0));
      const knots = Math.round((currentKmh || 0) / 1.852);

      // ---- 1) PFD ----
      const pfd = state.screens.pfd;
      if (pfd && pfd.ctx) {
        const ctx = pfd.ctx;
        const W = 256, H = 256, CX = 128, CY = 128;
        ctx.fillStyle = '#070b14';
        ctx.fillRect(0, 0, W, H);

        ctx.save();
        ctx.beginPath();
        ctx.rect(42, 34, 172, 184);
        ctx.clip();
        ctx.translate(CX, CY);
        ctx.rotate(-rollRad);
        const pitchPx = pitchRad * (180 / Math.PI) * 3.2;
        ctx.fillStyle = '#0284c7';
        ctx.fillRect(-180, -240 + pitchPx, 360, 240);
        ctx.fillStyle = '#78350f';
        ctx.fillRect(-180, pitchPx, 360, 240);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-140, pitchPx);
        ctx.lineTo(140, pitchPx);
        ctx.stroke();

        ctx.lineWidth = 1.5;
        for (let deg = -20; deg <= 20; deg += 10) {
          if (deg === 0) continue;
          const py = pitchPx - deg * 3.2;
          ctx.beginPath();
          ctx.moveTo(-26, py);
          ctx.lineTo(26, py);
          ctx.stroke();
        }
        ctx.restore();

        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(CX - 28, CY); ctx.lineTo(CX - 10, CY); ctx.lineTo(CX - 10, CY + 6);
        ctx.moveTo(CX + 28, CY); ctx.lineTo(CX + 10, CY); ctx.lineTo(CX + 10, CY + 6);
        ctx.stroke();

        ctx.fillStyle = 'rgba(15,23,42,0.88)';
        ctx.fillRect(4, 34, 38, 184);
        ctx.strokeStyle = '#38bdf8';
        ctx.strokeRect(4, 114, 38, 26);
        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 14px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(String(knots), 23, 132);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '10px monospace';
        ctx.fillText('KT', 23, 48);

        ctx.fillStyle = 'rgba(15,23,42,0.88)';
        ctx.fillRect(214, 34, 38, 184);
        ctx.strokeStyle = '#38bdf8';
        ctx.strokeRect(214, 114, 38, 26);
        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 12px monospace';
        ctx.fillText(String(altM), 233, 131);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '10px monospace';
        ctx.fillText('ALT', 233, 48);

        ctx.fillStyle = '#22c55e';
        ctx.font = 'bold 11px monospace';
        ctx.fillText(this.isStalling ? 'STALL' : (this.reverseThrustActive ? 'REV' : 'THR CLB'), CX, 20);
        ctx.fillStyle = '#e2e8f0';
        ctx.fillText(`HDG ${String(hdgDeg).padStart(3, '0')}°  VS ${vsMs >= 0 ? '+' : ''}${vsMs.toFixed(0)}`, CX, 242);
        if (pfd.texture) pfd.texture.needsUpdate = true;
      }

      // ---- 2) ND ----
      const nd = state.screens.nd;
      if (nd && nd.ctx) {
        const ctx = nd.ctx;
        const W = 256, H = 256, CX = 128, CY = 152;
        ctx.fillStyle = '#060a12';
        ctx.fillRect(0, 0, W, H);

        ctx.save();
        ctx.translate(CX, CY);
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, 86, Math.PI * 1.15, Math.PI * 1.85);
        ctx.stroke();

        ctx.rotate(-hdgDeg * Math.PI / 180);
        ctx.fillStyle = '#e2e8f0';
        ctx.font = 'bold 12px monospace';
        ctx.textAlign = 'center';
        const dirs = [[0, 'N'], [90, 'E'], [180, 'S'], [270, 'W']];
        for (const [deg, lbl] of dirs) {
          const rad = (deg - 90) * Math.PI / 180;
          ctx.fillText(lbl, Math.cos(rad) * 70, Math.sin(rad) * 70 + 4);
        }
        ctx.restore();

        ctx.strokeStyle = '#e879f9';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(CX, CY);
        ctx.lineTo(CX, 46);
        ctx.stroke();

        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.moveTo(CX, CY - 10);
        ctx.lineTo(CX - 8, CY + 8);
        ctx.lineTo(CX + 8, CY + 8);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#38bdf8';
        ctx.font = 'bold 13px monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`GS ${knots}KT`, 12, 22);
        ctx.textAlign = 'right';
        ctx.fillStyle = '#e879f9';
        ctx.fillText(this.selectedDestinationIcao || 'RKSI', W - 12, 22);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(`${String(hdgDeg).padStart(3, '0')}°`, CX, 24);
        if (nd.texture) nd.texture.needsUpdate = true;
      }

      // ---- 3) EICAS / ECAM ----
      const eicas = state.screens.eicas;
      if (eicas && eicas.ctx) {
        const ctx = eicas.ctx;
        const W = 256, H = 256;
        ctx.fillStyle = '#070b14';
        ctx.fillRect(0, 0, W, H);

        ctx.fillStyle = '#38bdf8';
        ctx.font = 'bold 11px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(state.profile.accentLabel, W / 2, 20);

        const numEng = state.profile.numEngines || 2;
        const spacing = numEng >= 4 ? 56 : (numEng === 3 ? 72 : 96);
        const startX = W / 2 - ((numEng - 1) * spacing) / 2;
        const r = numEng >= 4 ? 21 : 28;
        for (let e = 0; e < numEng; e++) {
          const ex = startX + e * spacing;
          const ey = 74;
          ctx.strokeStyle = '#1e293b';
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.arc(ex, ey, r, Math.PI * 0.75, Math.PI * 2.25);
          ctx.stroke();

          ctx.strokeStyle = n1Pct > 94 ? '#f59e0b' : '#22c55e';
          ctx.beginPath();
          ctx.arc(ex, ey, r, Math.PI * 0.75, Math.PI * (0.75 + (n1Pct / 100) * 1.5));
          ctx.stroke();

          ctx.fillStyle = '#f8fafc';
          ctx.font = 'bold 12px monospace';
          ctx.fillText(`${Math.round(n1Pct)}`, ex, ey + 5);
          ctx.fillStyle = '#94a3b8';
          ctx.font = '10px monospace';
          ctx.fillText(`N1#${e + 1}`, ex, ey + r + 14);
        }

        ctx.textAlign = 'left';
        ctx.font = 'bold 13px monospace';
        ctx.fillStyle = this.gearPhase === 'DOWN' ? '#22c55e' : (this.gearPhase === 'UP' ? '#64748b' : '#ef4444');
        ctx.fillText(`GEAR: ${this.gearPhase || 'DOWN'}`, 18, 156);

        ctx.fillStyle = '#38bdf8';
        ctx.fillText(`FLAP: ${['UP', '1', '2', 'FULL'][this.flapIndex || 0] || 'UP'}`, 18, 182);

        ctx.fillStyle = this.spoilerExtended ? '#f59e0b' : '#64748b';
        ctx.fillText(`SPD BRK: ${this.spoilerExtended ? 'EXT' : 'RET'}`, 18, 208);

        ctx.fillStyle = this.reverseThrustActive ? '#f59e0b' : '#64748b';
        ctx.fillText(`REV: ${this.reverseThrustActive ? 'ACTIVE' : 'STOW'}`, 18, 234);

        if (eicas.texture) eicas.texture.needsUpdate = true;
      }
    }
  });
})();
