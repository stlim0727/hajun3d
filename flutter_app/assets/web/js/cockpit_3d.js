/**
 * Sky Jet Explorer 3D - Interactive 3D 1st-Person Cockpit Interior
 * Subsystem: cockpit_3d
 *
 * Renders an authentic aircraft-specific 3D cockpit in '1st' camera mode:
 * - Airbus (A320 / A350): Left-hand Sidestick, tray table, Airbus detent throttles, wrap-around/panoramic windshield
 * - Boeing (B737 MAX 8 / B737-200 Gravel Kit / B747): Center Boeing Yoke, round-knob throttles (2 or 4),
 *   trim wheels, sharp V-windshield (+ classic upper eyebrow windows on B737-200 & MD-80)
 * - Concorde: M-shaped ram's-horn yoke, 4 throttles, narrow supersonic V-visor
 * - DC-10 / MD-80 / CL-215 / 1903 Wright Flyer: Tailored controls, throttle count, and frame geometry
 * - Live animated CanvasTexture glass displays (PFD, ND, EICAS/ECAM) + moving levers (Throttle, Reverse, Flaps, Spoilers, Gear)
 *
 * Geometry is scaled ~2.6x around the captain eye point so every mesh sits beyond camera.near (1.2m)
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
      panelColor: 0x334454,
      trimColor: 0x1e293b,
      accentLabel: 'AIRBUS A320'
    },
    a350: {
      manufacturer: 'airbus',
      controlType: 'sidestick',
      numEngines: 2,
      windowStyle: 'airbus_a350_panoramic',
      hasEyebrowWindows: false,
      panelColor: 0x222c38,
      trimColor: 0x111827,
      accentLabel: 'AIRBUS A350 XWB'
    },
    b737_max8: {
      manufacturer: 'boeing',
      controlType: 'yoke',
      numEngines: 2,
      windowStyle: 'boeing_v',
      hasEyebrowWindows: false,
      panelColor: 0x2f343c,
      trimColor: 0x1a1d24,
      accentLabel: 'BOEING 737 MAX 8'
    },
    b737_200: {
      manufacturer: 'boeing',
      controlType: 'yoke',
      numEngines: 2,
      windowStyle: 'boeing_classic',
      hasEyebrowWindows: true,
      gravelKit: true,
      panelColor: 0x3b3733,
      trimColor: 0x1f1d1b,
      accentLabel: 'B737-200 GRAVEL KIT'
    },
    b747: {
      manufacturer: 'boeing',
      controlType: 'yoke',
      numEngines: 4,
      windowStyle: 'boeing_v',
      hasEyebrowWindows: false,
      panelColor: 0x3d3630,
      trimColor: 0x1e1b18,
      accentLabel: 'BOEING 747-400'
    },
    dc10: {
      manufacturer: 'douglas',
      controlType: 'yoke',
      numEngines: 3,
      windowStyle: 'douglas_wide',
      hasEyebrowWindows: false,
      panelColor: 0x374151,
      trimColor: 0x1f2937,
      accentLabel: 'DC-10 TRI-JET'
    },
    md80: {
      manufacturer: 'douglas',
      controlType: 'yoke',
      numEngines: 2,
      windowStyle: 'boeing_classic',
      hasEyebrowWindows: true,
      panelColor: 0x334155,
      trimColor: 0x1e293b,
      accentLabel: 'MD-80 TWIN JET'
    },
    concorde: {
      manufacturer: 'concorde',
      controlType: 'concorde_yoke',
      numEngines: 4,
      windowStyle: 'concorde_visor',
      hasEyebrowWindows: false,
      panelColor: 0x262930,
      trimColor: 0x121418,
      accentLabel: 'CONCORDE SST'
    },
    amphibian: {
      manufacturer: 'utility',
      controlType: 'yoke',
      numEngines: 2,
      windowStyle: 'utility_flat',
      hasEyebrowWindows: false,
      panelColor: 0x333940,
      trimColor: 0x1b1f24,
      accentLabel: 'CL-215 AMPHIBIAN'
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
    }
  };

  function getCockpitProfile(planeType) {
    const key = String(planeType || 'a320').toLowerCase();
    if (key.startsWith('a320')) return COCKPIT_PROFILES.a320;
    return COCKPIT_PROFILES[key] || COCKPIT_PROFILES.a320;
  }

  Object.assign(AirplaneGame.prototype, {
    getCockpitProfile(planeType) {
      return getCockpitProfile(planeType || this.currentPlaneType);
    },

    getCockpitGLBKey(planeType) {
      const profile = getCockpitProfile(planeType || this.currentPlaneType);
      if (profile.windowStyle === 'open_biplane') return null;
      return profile.manufacturer === 'airbus' ? 'cockpit_airbus' : 'cockpit_boeing';
    },

    _mountCockpitCADModel(root, type) {
      const key = this.getCockpitGLBKey(type);
      if (!key || typeof THREE === 'undefined' || typeof THREE.GLTFLoader !== 'function') return;
      if (typeof this.unpackGLBBundle === 'function') this.unpackGLBBundle();
      const buf = this.glbBuffers && this.glbBuffers[key];
      if (!buf) return;

      this._cockpitParsedCache = this._cockpitParsedCache || {};
      const attachClone = (scene) => {
        if (!scene || !this.cockpit3dGroup || this.cockpit3dGroup !== root) return;
        const clone = scene.clone(true);
        clone.name = `CAD_${key}`;
        clone.traverse((c) => {
          if (c.isMesh) {
            c.castShadow = false;
            c.receiveShadow = false;
          }
        });
        root.add(clone);
      };

      if (this._cockpitParsedCache[key]) {
        attachClone(this._cockpitParsedCache[key]);
        return;
      }

      try {
        const loader = new THREE.GLTFLoader();
        loader.parse(
          buf.slice ? buf.slice(0) : buf,
          '',
          (gltf) => {
            if (gltf && gltf.scene) {
              this._cockpitParsedCache[key] = gltf.scene;
              attachClone(gltf.scene);
            }
          },
          () => {}
        );
      } catch (_) {
        // Fallback to procedural cockpit shell if GLB parse is unavailable
      }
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

    disposeCockpit3D() {
      if (this.cockpit3dGroup && this.scene) {
        this.scene.remove(this.cockpit3dGroup);
      }
      if (this._cockpit3d && this._cockpit3d.screens) {
        for (const s of Object.values(this._cockpit3d.screens)) {
          if (s && s.texture && typeof s.texture.dispose === 'function') s.texture.dispose();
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
        screens: {
          pfd: this._createCockpitScreenTexture(256, 256),
          nd: this._createCockpitScreenTexture(256, 256),
          eicas: this._createCockpitScreenTexture(256, 256)
        }
      };

      const panelMat = new THREE.MeshStandardMaterial({
        color: profile.panelColor,
        roughness: 0.72,
        metalness: 0.22
      });
      const darkMat = new THREE.MeshStandardMaterial({
        color: profile.trimColor,
        roughness: 0.80,
        metalness: 0.18
      });
      const frameMat = new THREE.MeshStandardMaterial({
        color: profile.windowStyle === 'airbus_a350_panoramic' ? 0x0f172a : 0x1e242c,
        roughness: 0.65,
        metalness: 0.30
      });
      const metalMat = new THREE.MeshStandardMaterial({
        color: 0xcbd5e1,
        roughness: 0.25,
        metalness: 0.88
      });
      const gripMat = new THREE.MeshStandardMaterial({
        color: 0x111318,
        roughness: 0.85,
        metalness: 0.10
      });
      const amberMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
      const greenMat = new THREE.MeshBasicMaterial({ color: 0x22c55e });
      const whiteMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.5, metalness: 0.1 });

      // Soft cockpit interior light (warmer & brighter at night for authentic instrument ambience)
      if (typeof THREE.PointLight === 'function') {
        const domeLight = new THREE.PointLight(0xffeedd, 0.65, 12);
        domeLight.position.set(0.5, 1.0, -1.6);
        root.add(domeLight);
        state.domeLight = domeLight;
      }

      if (profile.windowStyle === 'open_biplane') {
        // 1903 Wright Flyer: Open-air wooden wing struts & twin bamboo flight levers
        const woodMat = new THREE.MeshStandardMaterial({ color: 0x8b5a2b, roughness: 0.82, metalness: 0.05 });
        [-1.85, 1.85].forEach((sx) => {
          const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3.2, 8), woodMat);
          strut.position.set(sx, 0.2, -2.8);
          root.add(strut);
        });
        const topSpar = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.10, 0.22), woodMat);
        topSpar.position.set(0, 1.65, -2.8);
        root.add(topSpar);
        const cradleBar = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.12, 0.24), woodMat);
        cradleBar.position.set(0, -1.15, -2.4);
        root.add(cradleBar);

        const leverPivot = new THREE.Group();
        leverPivot.position.set(-0.95, -1.15, -2.1);
        const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 1.0, 8), woodMat);
        stick.position.set(0, 0.5, 0);
        leverPivot.add(stick);
        root.add(leverPivot);
        state.sidestickPivot = leverPivot;

        const thrPivot = new THREE.Group();
        thrPivot.position.set(0.95, -1.15, -2.1);
        const thr = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.85, 8), metalMat);
        thr.position.set(0, 0.42, 0);
        thrPivot.add(thr);
        root.add(thrPivot);
        state.throttlePivots.push(thrPivot);
      } else {
        // =====================================================================
        // 1. WINDSHIELD FRAME & AIRCRAFT-SPECIFIC WINDOW GEOMETRY
        // =====================================================================
        const isNarrowVisor = profile.windowStyle === 'concorde_visor';
        const isPanoramic = profile.windowStyle === 'airbus_a350_panoramic';
        const isBoeingV = profile.windowStyle === 'boeing_v' || profile.windowStyle === 'boeing_classic';
        const topY = isNarrowVisor ? 1.18 : 1.52;
        const sideX = isNarrowVisor ? 2.15 : 2.68;

        // Center windshield post (Captain sits slightly left of aircraft centerline; center post sits right of forward sightline!)
        const centerPostX = 1.05;
        const centerPost = new THREE.Mesh(
          new THREE.BoxGeometry(isPanoramic ? 0.11 : 0.14, topY + 1.1, 0.18),
          frameMat
        );
        centerPost.position.set(centerPostX, (topY - 0.82) * 0.5, -3.25);
        centerPost.rotation.x = isNarrowVisor ? -0.58 : -0.34;
        root.add(centerPost);

        // Left A-pillar (Captain's side window divider)
        const leftPillar = new THREE.Mesh(new THREE.BoxGeometry(0.16, topY + 1.15, 0.20), frameMat);
        leftPillar.position.set(-1.62, (topY - 0.82) * 0.5, -2.95);
        leftPillar.rotation.x = -0.30;
        leftPillar.rotation.z = isBoeingV ? -0.14 : -0.08;
        root.add(leftPillar);

        // Far-left side window frame
        const farLeftPillar = new THREE.Mesh(new THREE.BoxGeometry(0.16, topY + 1.1, 0.20), frameMat);
        farLeftPillar.position.set(-sideX, (topY - 0.82) * 0.5, -1.75);
        farLeftPillar.rotation.y = 0.55;
        root.add(farLeftPillar);

        // Right A-pillar (First Officer's side)
        const rightPillar = new THREE.Mesh(new THREE.BoxGeometry(0.16, topY + 1.15, 0.20), frameMat);
        rightPillar.position.set(3.45, (topY - 0.82) * 0.5, -2.85);
        rightPillar.rotation.x = -0.30;
        rightPillar.rotation.z = isBoeingV ? 0.14 : 0.08;
        root.add(rightPillar);

        // Upper windshield header & overhead switch panel
        const topHeader = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.22, 0.55), frameMat);
        topHeader.position.set(0.85, topY, -2.85);
        root.add(topHeader);

        const overheadPanel = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.18, 1.8), darkMat);
        overheadPanel.position.set(0.95, topY + 0.18, -1.95);
        overheadPanel.rotation.x = 0.22;
        root.add(overheadPanel);

        // Overhead indicator LEDs (subtle backlit switches)
        for (let r = 0; r < 2; r++) {
          for (let c = 0; c < 6; c++) {
            const led = new THREE.Mesh(
              new THREE.BoxGeometry(0.08, 0.03, 0.06),
              (c + r) % 3 === 0 ? amberMat : greenMat
            );
            led.position.set(-0.2 + c * 0.42, topY + 0.06 - r * 0.08, -2.25 + r * 0.35);
            root.add(led);
          }
        }

        // Classic Boeing 737-200 / MD-80 Signature Upper Eyebrow Windows (아이브로우 창문)
        if (profile.hasEyebrowWindows) {
          const browFrameMat = new THREE.MeshBasicMaterial({
            color: 0x38bdf8,
            transparent: true,
            opacity: 0.22
          });
          [-0.55, 2.45].forEach((bx, idx) => {
            const browGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.28), browFrameMat);
            browGlass.position.set(bx, topY + 0.18, -2.72);
            browGlass.rotation.x = 0.42;
            browGlass.rotation.z = idx === 0 ? 0.10 : -0.10;
            root.add(browGlass);
          });
        }

        // Concorde Supersonic V-Visor upper nose framing
        if (isNarrowVisor) {
          const visorNose = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.18, 1.4), frameMat);
          visorNose.position.set(centerPostX, -0.76, -3.9);
          root.add(visorNose);
        }

        // =====================================================================
        // 2. GLARESHIELD, MCP AUTOPILOT BAR & MAIN INSTRUMENT DASHBOARD
        // =====================================================================
        const glareshield = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.16, 1.25), darkMat);
        glareshield.position.set(0.85, -0.84, -3.05);
        root.add(glareshield);

        // MCP / FCU Autopilot bar on top of glareshield
        const mcpBox = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.22, 0.28), panelMat);
        mcpBox.position.set(1.05, -0.72, -2.85);
        root.add(mcpBox);

        // MCP rotary knobs (SPD, HDG, ALT, V/S)
        [0.25, 0.78, 1.32, 1.85].forEach((kx) => {
          const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.10, 12), metalMat);
          knob.rotation.x = Math.PI / 2;
          knob.position.set(kx, -0.72, -2.69);
          root.add(knob);
        });

        // Master Warning light (flashes red during stall/emergency)
        const masterWarnMat = new THREE.MeshBasicMaterial({ color: 0x331111 });
        const masterWarn = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.10, 0.05), masterWarnMat);
        masterWarn.position.set(-0.45, -0.74, -2.68);
        root.add(masterWarn);
        state.masterWarnLight = masterWarn;

        // Enclosed pressurized cockpit shell (side walls, curved upper brow, cockpit floor & ceiling)
        // so the 1st-person view feels firmly seated inside an enclosed flight deck, never a glass tower.
        const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.18, 3.2, 3.6), darkMat);
        leftWall.position.set(-2.35, -0.35, -1.55);
        root.add(leftWall);

        const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.18, 3.2, 3.6), darkMat);
        rightWall.position.set(4.10, -0.35, -1.55);
        root.add(rightWall);

        const ceilingDeck = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.20, 3.4), darkMat);
        ceilingDeck.position.set(0.90, topY + 0.32, -1.55);
        root.add(ceilingDeck);

        const floorDeck = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.16, 3.8), darkMat);
        floorDeck.position.set(0.90, -2.42, -2.05);
        root.add(floorDeck);

        const lowerNoseBulkhead = new THREE.Mesh(new THREE.BoxGeometry(6.4, 1.45, 0.24), darkMat);
        lowerNoseBulkhead.position.set(0.85, -1.78, -3.42);
        root.add(lowerNoseBulkhead);

        // Mount real CAD FlightDeck GLB (Airbus A320 or Boeing 737) right inside the enclosed shell
        this._mountCockpitCADModel(root, type);

        // Main sloped instrument panel backing
        const mainDash = new THREE.Mesh(new THREE.BoxGeometry(6.0, 1.25, 0.35), panelMat);
        mainDash.position.set(0.85, -1.48, -3.08);
        mainDash.rotation.x = -0.16;
        root.add(mainDash);

        // Side console ledges (left & right window sills)
        const leftSill = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.75, 2.6), darkMat);
        leftSill.position.set(-1.95, -1.25, -2.05);
        root.add(leftSill);

        // =====================================================================
        // 3. LIVE GLASS INSTRUMENT SCREENS (PFD, ND, EICAS / ECAM)
        // =====================================================================
        const addScreen = (screenObj, x, y, z, w, h) => {
          const bezel = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, h + 0.08, 0.06), gripMat);
          bezel.position.set(x, y, z - 0.02);
          bezel.rotation.x = -0.16;
          root.add(bezel);

          const screenMat = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            map: screenObj.texture || null
          });
          const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), screenMat);
          plane.position.set(x, y, z + 0.02);
          plane.rotation.x = -0.16;
          root.add(plane);
        };

        // Captain PFD (directly in front of left seat)
        addScreen(state.screens.pfd, -0.45, -1.32, -2.88, 0.88, 0.82);
        // Captain ND (Navigation Display right next to PFD)
        addScreen(state.screens.nd, 0.52, -1.32, -2.88, 0.88, 0.82);
        // Center EICAS / ECAM (Engine & Systems Display)
        addScreen(state.screens.eicas, 1.52, -1.32, -2.88, 0.86, 0.82);

        // Landing Gear Handle + 3-Green Indicator on main dash right of EICAS
        const gearHousing = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.56, 0.12), darkMat);
        gearHousing.position.set(2.18, -1.24, -2.86);
        gearHousing.rotation.x = -0.16;
        root.add(gearHousing);

        const gearPivot = new THREE.Group();
        gearPivot.position.set(2.18, -1.30, -2.79);
        const gearShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.28, 8), metalMat);
        gearShaft.rotation.x = Math.PI / 2;
        gearShaft.position.set(0, 0, 0.14);
        gearPivot.add(gearShaft);
        const gearWheelKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.06, 14), whiteMat);
        gearWheelKnob.rotation.z = Math.PI / 2;
        gearWheelKnob.position.set(0, 0, 0.28);
        gearPivot.add(gearWheelKnob);
        root.add(gearPivot);
        state.gearLeverPivot = gearPivot;

        // 3-Green landing gear status LEDs above handle
        [-0.08, 0, 0.08].forEach((gx) => {
          const glMat = new THREE.MeshBasicMaterial({ color: 0x22c55e });
          const gl = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.055, 0.04), glMat);
          gl.position.set(2.18 + gx, -1.04, -2.82);
          root.add(gl);
          state.gearLights.push(gl);
        });

        // =====================================================================
        // 4. FLIGHT CONTROLS: AIRBUS SIDESTICK vs BOEING / CONCORDE YOKE
        // =====================================================================
        if (profile.controlType === 'sidestick') {
          // AIRBUS SIDESTICK (Left Armrest Console) + Folding Captain Tray Table
          const stickBase = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.18, 14), gripMat);
          stickBase.position.set(-1.58, -1.28, -2.18);
          root.add(stickBase);

          const stickPivot = new THREE.Group();
          stickPivot.position.set(-1.58, -1.22, -2.18);
          const gripShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.065, 0.44, 12), gripMat);
          gripShaft.position.set(0, 0.22, 0);
          stickPivot.add(gripShaft);
          const gripHead = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.14, 0.14), gripMat);
          gripHead.position.set(0, 0.44, -0.02);
          stickPivot.add(gripHead);
          // Signature red AP disconnect thumb button
          const apBtn = new THREE.Mesh(
            new THREE.SphereGeometry(0.026, 8, 8),
            new THREE.MeshBasicMaterial({ color: 0xef4444 })
          );
          apBtn.position.set(0.055, 0.45, 0.02);
          stickPivot.add(apBtn);
          root.add(stickPivot);
          state.sidestickPivot = stickPivot;

          // Airbus Folding Tray Table in front of captain
          const tray = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.06, 0.58), panelMat);
          tray.position.set(-0.22, -1.78, -2.35);
          root.add(tray);
        } else {
          // BOEING / DOUGLAS / CONCORDE CENTER CONTROL YOKE
          const colPivot = new THREE.Group();
          colPivot.position.set(-0.22, -2.35, -2.32);

          const column = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.095, 1.05, 14), darkMat);
          column.position.set(0, 0.52, 0);
          colPivot.add(column);

          const wheelPivot = new THREE.Group();
          wheelPivot.position.set(0, 1.02, 0.06);

          // Center hub & Boeing clipboard plate
          const hub = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.22, 0.14), gripMat);
          wheelPivot.add(hub);
          const clipPlate = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.15, 0.03), panelMat);
          clipPlate.position.set(0, 0, 0.08);
          wheelPivot.add(clipPlate);

          if (profile.controlType === 'concorde_yoke') {
            // Concorde M-shaped Ram's-Horn Yoke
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
            // Classic Boeing / Douglas Dual-Horn W-Yoke
            const crossBar = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.92, 12), gripMat);
            crossBar.rotation.z = Math.PI / 2;
            crossBar.position.set(0, -0.06, 0);
            wheelPivot.add(crossBar);
            [-0.46, 0.46].forEach((hx) => {
              const horn = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.052, 0.52, 12), gripMat);
              horn.position.set(hx, 0.18, 0.02);
              horn.rotation.z = hx < 0 ? 0.12 : -0.12;
              wheelPivot.add(horn);
              // Red AP disconnect / trim rocker switch on left/right horn top
              const tip = new THREE.Mesh(new THREE.SphereGeometry(0.052, 10, 8), gripMat);
              tip.position.set(hx * 1.06, 0.44, 0.02);
              wheelPivot.add(tip);
            });
          }

          colPivot.add(wheelPivot);
          root.add(colPivot);
          state.yokeColumnPivot = colPivot;
          state.yokeWheelPivot = wheelPivot;
        }

        // =====================================================================
        // 5. CENTER PEDESTAL & MOVING THROTTLE / FLAP / SPOILER QUADRANT
        // =====================================================================
        const pedestal = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.85, 1.75), darkMat);
        pedestal.position.set(1.18, -2.02, -2.28);
        root.add(pedestal);

        // Boeing signature black/white striped Stabilizer Trim Wheels on pedestal sides
        if (profile.manufacturer === 'boeing') {
          [-0.78, 0.78].forEach((tx) => {
            const trimWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.06, 20), gripMat);
            trimWheel.rotation.z = Math.PI / 2;
            trimWheel.position.set(1.18 + tx, -1.78, -2.25);
            root.add(trimWheel);
            const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.68, 0.08), whiteMat);
            stripe.position.set(1.18 + tx, -1.78, -2.25);
            root.add(stripe);
          });
        }

        // Throttle Levers (2, 3, or 4 engines depending on aircraft!)
        const numEngines = profile.numEngines || 2;
        const leverSpacing = numEngines >= 4 ? 0.17 : (numEngines === 3 ? 0.22 : 0.28);
        const startX = 1.18 - ((numEngines - 1) * leverSpacing) / 2;

        for (let e = 0; e < numEngines; e++) {
          const lx = startX + e * leverSpacing;
          const tPivot = new THREE.Group();
          tPivot.position.set(lx, -1.62, -2.35);

          const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.028, 0.48, 8), metalMat);
          stalk.position.set(0, 0.24, 0);
          tPivot.add(stalk);

          if (profile.manufacturer === 'airbus') {
            // Airbus flat rectangular detent lever handle
            const handle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, 0.12), gripMat);
            handle.position.set(0, 0.48, 0);
            tPivot.add(handle);
            const cap = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.025, 0.10), metalMat);
            cap.position.set(0, 0.52, 0);
            tPivot.add(cap);
          } else {
            // Boeing / Douglas cylindrical round thrust knob
            const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.15, 12), gripMat);
            knob.rotation.z = Math.PI / 2;
            knob.position.set(0, 0.48, 0);
            tPivot.add(knob);
          }

          // Reverse thrust piggyback lever (flips up when reverseThrustActive!)
          const revPivot = new THREE.Group();
          revPivot.position.set(0, 0.34, -0.05);
          const revHandle = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.12, 0.035), metalMat);
          revHandle.position.set(0, 0.06, -0.02);
          revPivot.add(revHandle);
          tPivot.add(revPivot);

          root.add(tPivot);
          state.throttlePivots.push(tPivot);
          state.reverserPivots.push(revPivot);
        }

        // Speedbrake / Spoiler Lever (Left side of throttle quadrant)
        const spPivot = new THREE.Group();
        spPivot.position.set(0.62, -1.62, -2.30);
        const spStalk = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.36, 8), metalMat);
        spStalk.position.set(0, 0.18, 0);
        spPivot.add(spStalk);
        const spKnob = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.06, 0.09), whiteMat);
        spKnob.position.set(0, 0.36, 0);
        spPivot.add(spKnob);
        root.add(spPivot);
        state.spoilerLeverPivot = spPivot;

        // Flap Lever (Right side of throttle quadrant)
        const flPivot = new THREE.Group();
        flPivot.position.set(1.74, -1.62, -2.30);
        const flStalk = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.36, 8), metalMat);
        flStalk.position.set(0, 0.18, 0);
        flPivot.add(flStalk);
        const flKnob = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.04, 0.10), whiteMat);
        flKnob.position.set(0, 0.36, 0);
        flPivot.add(flKnob);
        root.add(flPivot);
        state.flapLeverPivot = flPivot;
      }

      this.scene.add(root);
      this.cockpit3dGroup = root;
      this._cockpit3d = state;
      this._cockpitBuiltType = type;
      this._drawCockpitScreens(state, 0);
      return root;
    },

    updateCockpit3D(currentKmh, dt) {
      const showCockpit = (this.cameraMode === '1st' && !this.isDestroyed && Boolean(this.planeGroup));
      if (!showCockpit) {
        if (this.cockpit3dGroup) this.cockpit3dGroup.visible = false;
        return;
      }

      const group = this.ensureCockpit3D(this.currentPlaneType);
      const state = this._cockpit3d;
      if (!group || !state) return;

      // Sync cockpit position & orientation to aircraft captain eye reference point
      const eyeLocal = this.getCockpitCameraOffset(this.currentPlaneType, '1st');
      const planePos = this.planeGroup.position;
      const planeQuat = this.planeGroup.quaternion;
      group.position.copy(eyeLocal).applyQuaternion(planeQuat).add(planePos);
      group.quaternion.copy(planeQuat);
      group.visible = true;

      // Read live pilot control deflections (keyboard / touch / HOTAS / gyro)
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

      // 1. Animate Yoke OR Sidestick
      if (state.yokeColumnPivot) {
        // Pull back (+pitchCmd) tilts column toward pilot (+rotation.x)
        state.yokeColumnPivot.rotation.x = state._smoothPitch * 0.24;
      }
      if (state.yokeWheelPivot) {
        // Right roll (+rollCmd) turns yoke clockwise (-rotation.z)
        state.yokeWheelPivot.rotation.z = -state._smoothRoll * 1.05;
      }
      if (state.sidestickPivot) {
        state.sidestickPivot.rotation.x = state._smoothPitch * 0.32;
        state.sidestickPivot.rotation.z = -state._smoothRoll * 0.32;
      }

      // 2. Animate Throttle Levers & Reverse Thrust Piggyback Levers
      const thr = Math.max(0, Math.min(1, Number(this.throttle) || 0));
      // Idle = tilted back (+0.38 rad), Full TOGA = pushed forward (-0.52 rad)
      const targetThrRot = 0.38 - thr * 0.90;
      const revRot = this.reverseThrustActive ? 0.65 : 0.0;
      for (let i = 0; i < state.throttlePivots.length; i++) {
        const tp = state.throttlePivots[i];
        tp.rotation.x += (targetThrRot - tp.rotation.x) * lerpFactor;
      }
      for (let i = 0; i < state.reverserPivots.length; i++) {
        const rp = state.reverserPivots[i];
        rp.rotation.x += (revRot - rp.rotation.x) * lerpFactor;
      }

      // 3. Animate Spoiler / Speedbrake Lever
      if (state.spoilerLeverPivot) {
        const spTarget = this.spoilerExtended ? 0.58 : -0.22;
        state.spoilerLeverPivot.rotation.x += (spTarget - state.spoilerLeverPivot.rotation.x) * lerpFactor;
      }

      // 4. Animate Flap Lever (detents 0..3)
      if (state.flapLeverPivot) {
        const flapIdx = Math.max(0, Math.min(3, Number(this.flapIndex) || 0));
        const flTarget = -0.30 + (flapIdx / 3) * 0.85;
        state.flapLeverPivot.rotation.x += (flTarget - state.flapLeverPivot.rotation.x) * lerpFactor;
      }

      // 5. Animate Landing Gear Lever & 3-Green / Red-Transit LEDs
      if (state.gearLeverPivot) {
        const isGearDown = (this.gearPhase === 'DOWN' || this.gearPhase === 'EXTENDING');
        const gTarget = isGearDown ? -0.35 : 0.42;
        state.gearLeverPivot.rotation.x += (gTarget - state.gearLeverPivot.rotation.x) * lerpFactor;
      }
      if (state.gearLights.length > 0) {
        const hex = this.gearPhase === 'DOWN'
          ? 0x22c55e
          : (this.gearPhase === 'UP' ? 0x1e293b : 0xef4444);
        for (let i = 0; i < state.gearLights.length; i++) {
          state.gearLights[i].material.color.setHex(hex);
        }
      }

      // 6. Master Warning flash & Night/Day dome light
      if (state.masterWarnLight) {
        const alertActive = Boolean(this.isStalling || this.currentEmergency || this.gpwsState);
        const blink = alertActive && (Math.floor(Date.now() / 220) % 2 === 0);
        state.masterWarnLight.material.color.setHex(blink ? 0xef4444 : 0x331111);
      }
      if (state.domeLight) {
        const isNight = (this.timeOfDay === 'night');
        state.domeLight.color.setHex(isNight ? 0xffb347 : 0xeef6ff);
        state.domeLight.intensity = isNight ? 0.95 : 0.55;
      }

      // 7. Throttled Live Glass Display Redraw (every 3 frames = 20 Hz, zero GC)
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

      // ---- 1) PFD (Primary Flight Display) ----
      const pfd = state.screens.pfd;
      if (pfd && pfd.ctx) {
        const ctx = pfd.ctx;
        const W = 256, H = 256, CX = 128, CY = 128;
        ctx.fillStyle = '#070b14';
        ctx.fillRect(0, 0, W, H);

        // Artificial Horizon (clipped center box)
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

        // Pitch ladder bars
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

        // Fixed aircraft boresight chevron
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(CX - 28, CY); ctx.lineTo(CX - 10, CY); ctx.lineTo(CX - 10, CY + 6);
        ctx.moveTo(CX + 28, CY); ctx.lineTo(CX + 10, CY); ctx.lineTo(CX + 10, CY + 6);
        ctx.stroke();

        // Airspeed tape (left)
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

        // Altitude tape (right)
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

        // Top FMA annunciator bar
        ctx.fillStyle = '#22c55e';
        ctx.font = 'bold 11px monospace';
        ctx.fillText(this.isStalling ? 'STALL' : (this.reverseThrustActive ? 'REV' : 'THR CLB'), CX, 20);
        // Bottom heading readout
        ctx.fillStyle = '#e2e8f0';
        ctx.fillText(`HDG ${String(hdgDeg).padStart(3, '0')}°  VS ${vsMs >= 0 ? '+' : ''}${vsMs.toFixed(0)}`, CX, 242);
        if (pfd.texture) pfd.texture.needsUpdate = true;
      }

      // ---- 2) ND (Navigation Display) ----
      const nd = state.screens.nd;
      if (nd && nd.ctx) {
        const ctx = nd.ctx;
        const W = 256, H = 256, CX = 128, CY = 152;
        ctx.fillStyle = '#060a12';
        ctx.fillRect(0, 0, W, H);

        // Compass rose arc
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

        // Magenta active route vector & aircraft triangle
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

      // ---- 3) EICAS / ECAM (Engine & Systems Display) ----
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

        // N1 Engine Arcs (1..4 engines)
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

        // Gear, Flaps, Spoilers, Reverse Status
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
