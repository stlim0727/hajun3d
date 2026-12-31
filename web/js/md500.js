/**
 * MD 500 light utility helicopter visual model.
 * Adapted from flight3d src/aircraft/MD500.js (PR #1615 decoupled version).
 *
 * Uses KHR_materials_clearcoat only (extensionsRequired: none; no DRACOLoader needed).
 * Reads node names, beacon position, clutter pattern, and specs from FlightSimCore.MD500_CONFIG / MD500_SPECS.
 */
(function (root) {
  'use strict';

  const NOOP_FLAT_SHADING = () => {};

  function getCore() {
    return root.FlightSimCore || root.Flight3dPhysics || null;
  }

  class MD500 {
    /**
     * @param {object} [options]
     * @param {string} [options.modelUrl] - Custom GLB URL (defaults to MD500_CONFIG.model.urlPath)
     * @param {{ loadAsync: (url: string) => Promise<any> }} [options.loader] - Custom glTF loader
     * @param {any} [options.gltf] - Pre-loaded glTF result (skips loadModel())
     * @param {(group: object, enabled: boolean) => void} [options.applyFlatShading] - Flat shading hook
     * @param {object} [options.specs] - Helicopter spec object (defaults to FlightSimCore.MD500_SPECS)
     * @param {object} [options.config] - Helicopter descriptor (defaults to FlightSimCore.MD500_CONFIG)
     */
    constructor({
      modelUrl = null,
      loader = null,
      gltf = null,
      applyFlatShading = NOOP_FLAT_SHADING,
      specs = null,
      config = null,
    } = {}) {
      const THREE = root.THREE;
      if (!THREE) {
        throw new Error('MD500 requires global THREE to be loaded first.');
      }

      const core = getCore();
      this.config = config || core?.MD500_CONFIG || {};
      const modelCfg = this.config.model || {};
      this.modelCfg = modelCfg;
      this.modelUrl = modelUrl || modelCfg.urlPath || 'models/md500.glb';
      this._loader = loader;
      this._applyFlatShading = typeof applyFlatShading === 'function' ? applyFlatShading : NOOP_FLAT_SHADING;
      this.specs = specs || core?.MD500_SPECS || {
        skidBottomY: modelCfg.skidBottomY ?? -1.378,
        rotorNominalRpm: this.config.audio?.nominalRpm ?? 492,
        tailRotorNominalRpm: (this.config.audio?.nominalRpm ?? 492) * 6,
        rotorBlades: this.config.audio?.rotorBlades ?? 5,
        rotorRadiusM: 4.02,
        rotorMastHeightM: 1.55,
      };

      this.group = new THREE.Group();
      this.group.name = 'MD500';
      this.gltfGroup = new THREE.Group();
      this.gltfGroup.name = 'MD500_gltf';
      this.group.add(this.gltfGroup);

      this.mainRotor = null;
      this.tailRotor = null;
      this.gltfModel = null;
      this.glassMeshes = [];
      this.interiorClutterMeshes = [];
      this.isCrashed = false;
      this.isCockpit = false;
      this.lightsOn = true;
      this.flatShading = false;
      this.rotorDebris = [];
      this.debrisGroup = new THREE.Group();
      this.debrisGroup.name = 'MD500_rotorDebris';
      this.group.add(this.debrisGroup);

      this.fallbackMainAngle = 0;
      this.fallbackTailAngle = 0;

      // Tail anti-collision beacon from MD500_CONFIG.model.tailBeaconPosition
      const beaconPos = modelCfg.tailBeaconPosition || [0, 1.32, 4.78];
      this.lightsGroup = new THREE.Group();
      this.lightsGroup.name = 'MD500_lights';
      const beaconGeo = new THREE.SphereGeometry(0.06, 8, 8);
      const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2222 });
      const tailBeacon = new THREE.Mesh(beaconGeo, beaconMat);
      tailBeacon.position.set(beaconPos[0], beaconPos[1], beaconPos[2]);
      this.lightsGroup.add(tailBeacon);
      this.group.add(this.lightsGroup);

      this.ready = gltf ? Promise.resolve(this.attachModel(gltf)) : this.loadModel();
    }

    attachModel(gltf) {
      const model = gltf.scene;
      model.name = 'MD500_model';
      const mainRotorName = this.modelCfg.mainRotorNode || 'MainRotor';
      const tailRotorName = this.modelCfg.tailRotorNode || 'TailRotor';
      const clutterPattern = this.modelCfg.interiorClutterPattern
        ? new RegExp(this.modelCfg.interiorClutterPattern)
        : /^Object_(12|13|14|15)$/;

      model.traverse((child) => {
        if (child.name === mainRotorName) this.mainRotor = child;
        if (child.name === tailRotorName) this.tailRotor = child;
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          const isGlass = mats.some((m) => m && m.transparent && m.opacity < 0.5);
          if (isGlass) {
            for (const m of mats) {
              if (!m || m.userData?.md500Saved) continue;
              m.userData = {
                ...m.userData,
                md500Saved: {
                  color: m.color ? m.color.clone() : null,
                  opacity: m.opacity,
                  depthWrite: m.depthWrite,
                  envMapIntensity: m.envMapIntensity,
                  side: m.side,
                },
              };
            }
            this.glassMeshes.push(child);
          }
          if (clutterPattern.test(child.name)) {
            this.interiorClutterMeshes.push(child);
          }
        }
      });

      this.gltfModel = model;
      this.gltfGroup.add(model);
      if (this.flatShading) {
        this._applyFlatShading(this.group, true);
      }
      if (this.isCockpit) {
        this.applyCockpitVisibility(true);
      }
      return this;
    }

    async loadModel() {
      const THREE = root.THREE;
      let loader = this._loader;
      if (!loader) {
        if (!THREE || !THREE.GLTFLoader) {
          throw new Error('MD500.loadModel requires a loader or THREE.GLTFLoader.');
        }
        loader = new THREE.GLTFLoader();
      }
      const gltf = typeof loader.loadAsync === 'function'
        ? await loader.loadAsync(this.modelUrl)
        : await new Promise((resolve, reject) => loader.load(this.modelUrl, resolve, undefined, reject));
      return this.attachModel(gltf);
    }

    applyCockpitVisibility(isCockpit) {
      const THREE = root.THREE;
      for (const mesh of this.glassMeshes) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          const saved = m?.userData?.md500Saved;
          if (!saved) continue;
          if (isCockpit) {
            if (m.color) m.color.setHex(0xf4f7fa);
            m.opacity = 0.03;
            m.depthWrite = false;
            m.envMapIntensity = 0.25;
            m.side = THREE.FrontSide;
          } else {
            if (saved.color && m.color) m.color.copy(saved.color);
            m.opacity = saved.opacity;
            m.depthWrite = saved.depthWrite;
            m.envMapIntensity = saved.envMapIntensity;
            m.side = saved.side;
          }
          m.needsUpdate = true;
        }
        mesh.castShadow = !isCockpit;
      }
      for (const mesh of this.interiorClutterMeshes) {
        mesh.visible = !isCockpit;
      }
    }

    update(dt, state = {}) {
      if (this.isCrashed) {
        this.updateRotorDebris(dt);
        return;
      }
      if (typeof state.mainRotorAngle === 'number') {
        if (this.mainRotor) this.mainRotor.rotation.y = state.mainRotorAngle;
      } else if (this.mainRotor) {
        const omega = (this.specs.rotorNominalRpm * 2 * Math.PI) / 60;
        this.fallbackMainAngle = (this.fallbackMainAngle + omega * dt) % (Math.PI * 2);
        this.mainRotor.rotation.y = this.fallbackMainAngle;
      }

      if (typeof state.tailRotorAngle === 'number') {
        if (this.tailRotor) this.tailRotor.rotation.x = state.tailRotorAngle;
      } else if (this.tailRotor) {
        const omega = (this.specs.tailRotorNominalRpm * 2 * Math.PI) / 60;
        this.fallbackTailAngle = (this.fallbackTailAngle + omega * dt) % (Math.PI * 2);
        this.tailRotor.rotation.x = this.fallbackTailAngle;
      }
    }

    setCockpitMode(isCockpit) {
      this.isCockpit = Boolean(isCockpit);
      this.applyCockpitVisibility(this.isCockpit);
    }

    setLights(on) {
      this.lightsOn = Boolean(on);
      this.lightsGroup.visible = this.lightsOn && !this.isCrashed;
    }

    updateRotorDebris(dt) {
      if (!this.rotorDebris.length || dt <= 0) return;
      const g = 9.80665;
      const floorY = (this.specs.skidBottomY ?? -1.378) + 0.06;
      for (const piece of this.rotorDebris) {
        piece.vy -= g * dt;
        piece.mesh.position.x += piece.vx * dt;
        piece.mesh.position.y += piece.vy * dt;
        piece.mesh.position.z += piece.vz * dt;
        piece.mesh.rotation.x += piece.rx * dt;
        piece.mesh.rotation.y += piece.ry * dt;
        piece.mesh.rotation.z += piece.rz * dt;
        if (piece.mesh.position.y < floorY) {
          piece.mesh.position.y = floorY;
          piece.vy = Math.abs(piece.vy) * 0.28;
          piece.vx *= 0.72;
          piece.vz *= 0.72;
          piece.rx *= 0.75;
          piece.ry *= 0.75;
          piece.rz *= 0.75;
        }
      }
    }

    triggerCrashVisuals(impact = {}) {
      if (this.isCrashed) return;
      const THREE = root.THREE;
      this.isCrashed = true;
      this.lightsGroup.visible = false;

      if (this.mainRotor) this.mainRotor.visible = false;
      if (this.tailRotor) this.tailRotor.visible = false;

      const baseAngle = typeof impact.mainRotorAngle === 'number'
        ? impact.mainRotorAngle
        : this.fallbackMainAngle;
      const rpmFrac = Math.max(0.2, Math.min(1.2, (impact.rotorRpmPct ?? 100) / 100));
      const releaseSpeed = 20 * rpmFrac;
      const blades = this.specs.rotorBlades ?? 5;
      const bladeGeo = new THREE.BoxGeometry(this.specs.rotorRadiusM * 0.72, 0.035, 0.17);
      const bladeMat = new THREE.MeshStandardMaterial({ color: 0x1f242b, roughness: 0.55, metalness: 0.35 });

      for (let i = 0; i < blades; i++) {
        const theta = baseAngle + (i * Math.PI * 2) / blades;
        const mesh = new THREE.Mesh(bladeGeo, bladeMat);
        mesh.castShadow = true;
        const rMid = this.specs.rotorRadiusM * 0.45;
        mesh.position.set(
          Math.cos(theta) * rMid,
          this.specs.rotorMastHeightM,
          -Math.sin(theta) * rMid,
        );
        mesh.rotation.y = theta;
        this.debrisGroup.add(mesh);
        this.rotorDebris.push({
          mesh,
          vx: Math.sin(theta) * releaseSpeed + (i - 2) * 1.4,
          vy: 4.5 + (i % 3) * 1.8,
          vz: Math.cos(theta) * releaseSpeed,
          rx: 6.0 + (i % 2) * 3.0,
          ry: 9.0,
          rz: 4.5 - i * 1.2,
        });
      }
    }

    triggerTailRotorDamage() {
      if (this.tailRotor) this.tailRotor.visible = false;
    }

    resetCrashVisuals() {
      this.isCrashed = false;
      this.lightsGroup.visible = this.lightsOn;
      if (this.mainRotor) this.mainRotor.visible = true;
      if (this.tailRotor) this.tailRotor.visible = true;
      while (this.debrisGroup.children.length > 0) {
        this.debrisGroup.remove(this.debrisGroup.children[0]);
      }
      this.rotorDebris = [];
    }

    setFlatShading(flatShading) {
      this.flatShading = Boolean(flatShading);
      this._applyFlatShading(this.group, this.flatShading);
    }
  }

  root.MD500 = MD500;
  if (typeof window !== 'undefined') {
    window.MD500 = MD500;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
