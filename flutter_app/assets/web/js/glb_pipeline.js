/**
 * Sky Jet Explorer 3D - GLTF/GLB Binary Pipeline, Bundle Unpacker, Exporter & Model Swapper
 * Subsystem: glb_pipeline (17 methods)
 */

(function() {
  'use strict';

  // Ensure AirplaneGame namespace exists for standalone viewer compatibility
  if (typeof window !== 'undefined') {
    window.AirplaneGame = window.AirplaneGame || function() {};
    window.AirplaneGame.prototype = window.AirplaneGame.prototype || {};
  }

  // ================================================================
  // ★ GLBMovingPartsController: 비행 시뮬레이터와 3D 모델 갤러리 공유 통합 컨트롤러
  // GPU 버텍스 셰이더 디포메이션(제어평면) + 착륙장치 수납/전개 + 터보팬/프로펠러 회전
  // 중복 코드 없이 게임 비행 모드와 갤러리 연속 가동(데모 루프) 모드를 단일 클래스로 제공
  // ================================================================
  class GLBMovingPartsController {
    constructor(options = {}) {
      this.scene = options.scene;
      this.planeType = (options.planeType || 'a320').toLowerCase();
      this.planeGroup = options.planeGroup || options.scene;
      this.demoLoop = !!options.demoLoop;
      this.animations = options.animations || [];
      this.demoTime = 0;
      this.enabled = true;

      // Moving parts collections
      this.parts = { fans: [], rudder: null, elevators: [], aileronL: null, aileronR: null, flaps: [], landingGear: null };
      this.fans = [];
      this.landingGears = [];
      this.gearNodes = [];
      this.builtInGear = [];
      this.gearRotation = new THREE.Matrix4();
      this.controlPanels = [];
      this.controlPanelRestorations = [];
      this.gearDoors = [];
      this.builtInGearRestorations = [];
      this.gearMaterials = [];
      this.mixer = null;
      this.gearAction = null;
      this.gearDuration = 1.0;
      this.gearState = 'DOWN'; // 'DOWN' | 'UP' | 'TRANSIT'
      this.gearProgress = 1.0; // 0 = UP, 1 = DOWN

      // Shader uniforms & state
      this.shaderUniforms = null;
      this.hasMovingParts = false;

      this.init();
    }

    static get AIRCRAFT_DEFS() {
      // The three A320 GLBs share one airframe and material layout.
      const a320 = {
        rudderParams: [21.84, 24.6, 1.88, 0.30],
        elevParams:   [21.85, 24.5, 0.62, 0.40],
        wingParams:   [2.6, 13.05, 16.1, 7.55],
        wingProfile:  [0.255, 0.22, -1.85, 0.9],
        rigidPanels: true,
        surfaceMaterials: {
          rudder: /^Material\.033$/,
          elevator: /^Material\.033$/,
          wing: /^Material\.(016|019|051|052)$/
        },
        hasBuiltInGear: true,
        gearMaterialRegex: /^Material\.(034|036|037|040|042|044|045|049|050|056)$/,
        sharedGearMaterials: /^(Material\.016|material_0)$/,
        fans: [{ radius: 0.80, blades: 24, leftX: -5.72, rightX: 5.72, y: -2.27, z: -0.45 }]
      };
      return {
        a320,
        a320_simplified: a320,
        a320_detailed: a320,
        a350: {
          // The A350 GLB shares one material across the fixed and moving tail.
          tailPanels: [
            {
              control: 'rudder', material: /^07___Default$/,
              pivot: [0, 5.78, 24.8], axis: [0, 1, 0.84],
              planes: [[0, 1, 0, -5.78], [0, -1, 0, 13.23],
                [0, -0.84, 1, 5.78 * 0.84 - 24.8], [1, 0, 0, 0.95], [-1, 0, 0, 0.95]]
            },
            ...[-1, 1].map(side => ({
              control: 'elevator', material: /^07___Default$/,
              // Negative deflection must raise the trailing edge, matching the
              // procedural and rigid A320 elevator pivots.
              pivot: [side * 2.5, 3.08, 27.7], axis: [1, side * 0.11, side * 0.66],
              planes: [[side, 0, 0, -2.5], [-side, 0, 0, 9.39],
                [-side * 0.66, 0, 1, 2.5 * 0.66 - 27.7],
                [-side * 0.11, 1, 0, -2.35], [side * 0.11, -1, 0, 3.20]]
            }))
          ],
          wingParams:   [4.0, 16.0, 32.0, 5.15],
          wingProfile:  [0.34, 0.31, -1.5, 5.0],
          hasBuiltInGear: false,
          fans: [{ radius: 0.50, blades: 24, leftX: -10.57, rightX: 10.57, y: -0.89, z: -4.10 }],
          gearDefs: {
            // Main gear pivots sit below the thin wing skin, with fixed mounts reaching into it.
            nose: { x: 0, y: -1.0, z: -22.0, isNose: true, is4Wheel: false, strutLength: 2.77 },
            mainL: { x: -5.4, y: 0.39, z: 2.1, isNose: false, is4Wheel: true, strutLength: 3.65, mountHeight: 0.20 },
            mainR: { x: 5.4, y: 0.39, z: 2.1, isNose: false, is4Wheel: true, strutLength: 3.65, mountHeight: 0.20 }
          }
        },
        b737_200: {
          hasBuiltInGear: true,
          hasGravelKit: true
        },
        b737_max8: {
          rudderParams: [14.8, 20.5, 1.0, 0.55],
          elevParams:   [15.6, 20.2, 1.3, 0.54],
          wingParams:   [2.6, 10.5, 16.8, 2.75],
          wingProfile:  [0.33, 0.40, -3.3, -1.2],
          hasBuiltInGear: false,
          hasMaxSplitWinglets: true,
          gearDefs: {
            // Normalized B737 MAX 8 engine bottom sits at y = -5.00; place gear pivots under belly/wing
            // so all tires reach y = -6.05 (~1.05 m ground clearance under nacelles).
            nose:  { x: 0,     y: -3.85, z: -13.6, isNose: true,  is4Wheel: false, strutLength: 1.55 },
            mainL: { x: -3.35, y: -3.55, z:   1.4, isNose: false, is4Wheel: false, strutLength: 1.72, mountHeight: 0.25 },
            mainR: { x:  3.35, y: -3.55, z:   1.4, isNose: false, is4Wheel: false, strutLength: 1.72, mountHeight: 0.25 }
          }
        },
        b747: {
          fans: [
            { radius: 1.25, blades: 24, leftX: -20.03, rightX: 20.03, y: -6.04, z: 2.30 },
            { radius: 1.25, blades: 24, leftX: -11.52, rightX: 11.52, y: -6.04, z: -1.70 }
          ]
        },
        dc10: {
          rudderParams: [22.45, 26.6, 6.05, 0.43],
          elevParams:   [20.0, 26.0, 2.0, 0.43],
          wingParams:   [2.7, 12.7, 25.4, 7.1],
          wingProfile:  [0.34, 0.46, -3.5, 0.0],
          surfaceMaterials: { rudder: /^Body_Purple$/, elevator: /^Metal_Rear_Wings$/, wing: /^Metal_Wings$/ },
          hasBuiltInGear: true,
          hasRiggedAnimation: true
        },
        md80: {
          fans: [{ radius: 0.78, blades: 20, leftX: -2.40, rightX: 2.40, y: -1.74, z: 10.75 }]
        },
        amphibian: {
          rudderParams: [5.3, 6.6, -4.5, 0.10],
          elevParams:   [5.8, 6.6, 2.0, 0.15],
          wingParams:   [2.8, 6.3, 9.95, -0.76],
          wingProfile:  [0.0, 0.19, -2.1, -1.55],
          hasBuiltInGear: true
        }
      };
    }

    static get TARGET_LENGTHS() {
      return {
        a320: 37.6,
        a320_detailed: 37.6,
        a320_simplified: 37.6,
        b737_200: 30.53,
        b737_max8: 39.52,
        a350: 66.8,
        b747: 70.6,
        dc10: 55.5,
        md80: 45.1,
        concorde: 61.7,
        amphibian: 19.8,
        atr72: 27.17,
        ancestor: 12.3
      };
    }

    static normalizeAircraftScene(scene, planeType, options = {}) {
      if (!scene || typeof THREE === 'undefined') return { scale: 1, size: new THREE.Vector3() };
      const type = (planeType || 'a320').toLowerCase();
      const registry = options.registry || (typeof globalThis !== 'undefined' ? globalThis.DEFAULT_AIRCRAFT_REGISTRY : null);
      const norm = registry ? registry.get(type).glbNormalize : null;
      const targetLengths = GLBMovingPartsController.TARGET_LENGTHS;
      const targetLength = targetLengths[type] || norm?.targetLengthM || 38.0;

      const box = new THREE.Box3().setFromObject(scene);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z);
      const scale = targetLength / (maxDim || 1.0);
      scene.scale.set(scale, scale, scale);

      scene.position.x = 0;
      const alignMode = norm?.alignMode || 'center';
      const yOffset = norm?.yOffset ?? 1.2;
      scene.position.y = alignMode === 'bottom'
        ? (-box.min.y * scale + yOffset)
        : (-center.y * scale + yOffset);
      scene.position.z = -center.z * scale;

      const yawRad = norm ? norm.yawRad : (type.startsWith('a320') ? Math.PI : 0);
      if (Math.abs(yawRad - Math.PI) < 1e-6) {
        scene.rotation.set(0, Math.PI, 0);
      } else {
        scene.rotation.set(0, yawRad, 0);
      }

      scene.updateMatrixWorld(true);
      const finalBox = new THREE.Box3().setFromObject(scene);
      scene.userData = scene.userData || {};
      scene.userData.normalizedMinY = finalBox.min.y;
      const finalSize = finalBox.getSize(new THREE.Vector3());
      return { scale, size: finalSize, box: finalBox };
    }

    static createTurbofanFan(radius, bladeCount = 20, chromeMat) {
      if (typeof THREE === 'undefined') return null;
      const fanGroup = new THREE.Group();
      const spinnerMat = new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        roughness: 0.25,
        metalness: 0.75
      });
      const spinner = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.26, radius * 0.58, 18), spinnerMat);
      spinner.rotation.x = -Math.PI / 2;
      fanGroup.add(spinner);

      const spiral = new THREE.Mesh(
        new THREE.CylinderGeometry(radius * 0.04, radius * 0.08, radius * 0.35, 8),
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2, metalness: 0.9 })
      );
      spiral.rotation.x = -Math.PI / 2;
      spiral.position.z = radius * 0.18;
      fanGroup.add(spiral);

      const bladeMat = chromeMat || new THREE.MeshStandardMaterial({ color: 0xd4d4d8, metalness: 0.92, roughness: 0.18 });
      const bladeGeo = new THREE.BoxGeometry(radius * 0.11, radius * 0.74, radius * 0.035);
      bladeGeo.translate(0, radius * 0.52, 0);

      for (let i = 0; i < bladeCount; i++) {
        const angle = (i / bladeCount) * Math.PI * 2;
        const blade = new THREE.Mesh(bladeGeo, bladeMat);
        blade.rotation.z = angle;
        blade.rotation.y = 0.48;
        fanGroup.add(blade);
      }
      return fanGroup;
    }

    static createGLBLandingGear(x, y, z, isNose, is4WheelBogie, chromeMat, tireMat, strutLength = 2.6, mountHeight = 0) {
      if (typeof THREE === 'undefined') return null;
      const gearAssembly = new THREE.Group();
      gearAssembly.position.set(x, y, z);

      const doorLGroup = new THREE.Group();
      const doorRGroup = new THREE.Group();
      gearAssembly.add(doorLGroup);
      gearAssembly.add(doorRGroup);

      const strutPivot = new THREE.Group();
      strutPivot.position.set(0, 0, 0);

      const mainStrut = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, strutLength, 12), chromeMat);
      mainStrut.position.y = -strutLength / 2;
      mainStrut.castShadow = true;
      strutPivot.add(mainStrut);

      let fixedMount = null;
      if (mountHeight > 0) {
        const pivotOverlap = 0.06;
        fixedMount = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, mountHeight + pivotOverlap, 12), chromeMat);
        fixedMount.position.y = (mountHeight - pivotOverlap) / 2;
        fixedMount.castShadow = true;
        gearAssembly.add(fixedMount);
      }

      let bogieBeamGroup = null;

      if (is4WheelBogie) {
        bogieBeamGroup = new THREE.Group();
        bogieBeamGroup.position.y = -strutLength;

        const beam = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.35, 2.2), chromeMat);
        beam.castShadow = true;
        bogieBeamGroup.add(beam);

        [-0.85, 0.85].forEach(axleZ => {
          const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 2.0, 10), chromeMat);
          axle.rotation.z = Math.PI / 2;
          axle.position.set(0, 0, axleZ);
          bogieBeamGroup.add(axle);

          [-0.85, 0.85].forEach(wheelX => {
            if (typeof window !== 'undefined' && typeof window.createRealisticAircraftWheel === 'function') {
              const wheelGroup = window.createRealisticAircraftWheel(0.75, 0.48, { name: 'glbBogieWheel' });
              wheelGroup.position.set(wheelX, 0, axleZ);
              bogieBeamGroup.add(wheelGroup);
            } else {
              const wheelGroup = new THREE.Group();
              wheelGroup.position.set(wheelX, 0, axleZ);
              const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 0.48, 20), tireMat);
              tire.rotation.z = Math.PI / 2;
              tire.castShadow = true;
              wheelGroup.add(tire);
              const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.34, 14), chromeMat);
              hub.rotation.z = Math.PI / 2;
              wheelGroup.add(hub);
              bogieBeamGroup.add(wheelGroup);
            }
          });
        });

        strutPivot.add(bogieBeamGroup);
      } else {
        const axleGroup = new THREE.Group();
        axleGroup.position.y = -strutLength;

        const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, isNose ? 1.4 : 1.8, 10), chromeMat);
        axle.rotation.z = Math.PI / 2;
        axleGroup.add(axle);

        const wheelOffset = isNose ? 0.55 : 0.75;
        [-wheelOffset, wheelOffset].forEach(wheelX => {
          if (typeof window !== 'undefined' && typeof window.createRealisticAircraftWheel === 'function') {
            const wheelGroup = window.createRealisticAircraftWheel(isNose ? 0.65 : 0.78, isNose ? 0.40 : 0.48, { name: isNose ? 'glbNoseWheel' : 'glbMainWheel' });
            wheelGroup.position.set(wheelX, 0, 0);
            axleGroup.add(wheelGroup);
          } else {
            const wheel = new THREE.Mesh(
              new THREE.CylinderGeometry(isNose ? 0.65 : 0.78, isNose ? 0.65 : 0.78, isNose ? 0.40 : 0.48, 20),
              tireMat
            );
            wheel.rotation.z = Math.PI / 2;
            wheel.position.set(wheelX, 0, 0);
            wheel.castShadow = true;
            axleGroup.add(wheel);
            const hub = new THREE.Mesh(
              new THREE.CylinderGeometry(isNose ? 0.31 : 0.38, isNose ? 0.31 : 0.38, isNose ? 0.28 : 0.34, 14),
              chromeMat
            );
            hub.rotation.z = Math.PI / 2;
            hub.position.set(wheelX, 0, 0);
            axleGroup.add(hub);
          }
        });

        strutPivot.add(axleGroup);
      }

      gearAssembly.add(strutPivot);

      const wheelRadius = is4WheelBogie ? 0.75 : (isNose ? 0.65 : 0.78);
      gearAssembly.userData = {
        gearId: isNose ? 'nose' : (x < 0 ? 'mainLeft' : 'mainRight'),
        strutPivot,
        fixedMount,
        doorL: doorLGroup,
        doorR: doorRGroup,
        bogieBeam: bogieBeamGroup,
        isNose,
        is4WheelBogie,
        localBottomY: y - strutLength - wheelRadius,
        origPos: new THREE.Vector3(x, y, z)
      };

      return gearAssembly;
    }

    init() {
      if (!this.scene) return;
      const def = GLBMovingPartsController.AIRCRAFT_DEFS[this.planeType];
      const chromeMat = new THREE.MeshStandardMaterial({ color: 0xd4d4d8, metalness: 0.95, roughness: 0.15 });
      const tireMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.9, metalness: 0.1 });

      // 1. 노드 기반 가동 파츠 탐색
      this.scene.traverse((node) => {
        if (node.name) {
          if (/^Fan[_ ]?Blades/i.test(node.name)) {
            this.parts.fans.push(node);
            this.hasMovingParts = true;
          } else if (/^Rudder/i.test(node.name)) {
            node.userData.baseRotY = node.rotation.y;
            this.parts.rudder = node;
            this.hasMovingParts = true;
          } else if (/^Elevator/i.test(node.name)) {
            node.userData.baseRotX = node.rotation.x;
            this.parts.elevators.push(node);
            this.hasMovingParts = true;
          } else if (/^Aileron[_ ]?L/i.test(node.name)) {
            node.userData.baseRotX = node.rotation.x;
            this.parts.aileronL = node;
            this.hasMovingParts = true;
          } else if (/^Aileron[_ ]?R/i.test(node.name)) {
            node.userData.baseRotX = node.rotation.x;
            this.parts.aileronR = node;
            this.hasMovingParts = true;
          } else if (/^Flaps[_ ]?(Inner|Outer)/i.test(node.name)) {
            node.userData.baseRotX = node.rotation.x;
            this.parts.flaps.push(node);
            this.hasMovingParts = true;
          } else if (/^Landing[_ ]?Gear/i.test(node.name)) {
            node.userData.basePosY = node.position.y;
            this.parts.landingGear = node;
            this.hasMovingParts = true;
          }
        }
      });

      if (def?.gearMaterialRegex) {
        this.setupBuiltInGear(def);
        if (this.builtInGear.length) this.setupBuiltInGearDoors();
      }

      // 3. 엔진 터보팬 블레이드 장착 (A320, A350)
      if (def && def.fans && Array.isArray(def.fans)) {
        def.fans.forEach(f => {
          [f.leftX, f.rightX].forEach(x => {
            const fan = GLBMovingPartsController.createTurbofanFan(f.radius, f.blades, chromeMat);
            fan.position.set(x, f.y, f.z);
            this.planeGroup.add(fan);
            this.fans.push(fan);
            this.hasMovingParts = true;
          });
        });
      }

      // 4. 전용 랜딩기어 장착 (A350 등)
      if (def && def.gearDefs) {
        const g = def.gearDefs;
        [g.nose, g.mainL, g.mainR].forEach(gearSpec => {
          const gearObj = GLBMovingPartsController.createGLBLandingGear(
            gearSpec.x, gearSpec.y, gearSpec.z,
            gearSpec.isNose, gearSpec.is4Wheel,
            chromeMat, tireMat, gearSpec.strutLength, gearSpec.mountHeight
          );
          this.planeGroup.add(gearObj);
          this.landingGears.push(gearObj);
          this.hasMovingParts = true;
        });
      }

      // 4-B. 보잉 737-200 비포장 자갈 활주로 개조(Gravel Kit) 전용 파츠 장착
      if (def && def.hasGravelKit) {
        this.attachGravelKit();
      }
      // 4-C. 보잉 737 MAX 8 시그니처 하향 스플릿 시미터(AT) 윙렛 장착
      if (def && def.hasMaxSplitWinglets) {
        this.attachB737MaxWinglets();
      }

      // 5. 키프레임 애니메이션 믹서 연결 (DC-10 등)
      if (this.animations && this.animations.length > 0 && typeof THREE.AnimationMixer !== 'undefined') {
        this.mixer = new THREE.AnimationMixer(this.scene);
        this.gearAction = this.mixer.clipAction(this.animations[0]);
        this.gearDuration = this.animations[0].duration || 1.0;
        this.gearAction.play();
        this.gearAction.paused = true;
        this.gearAction.time = this.gearDuration;
        this.mixer.update(0);
        this.hasMovingParts = true;
      }

      // 6. 버텍스 셰이더 디포메이션 셋업 (제어평면)
      if (def?.wingParams && (def.tailPanels || (def.rudderParams && def.elevParams))) {
        this.setupShaders(def);
        this.hasMovingParts = true;
      }
    }

    // 보잉 737-200 비포장 자갈길 이착륙 개조형 (Unpaved Strip / Gravel Kit):
    // 1) 노즈기어 자갈 방어 스키(Gravel Deflector Ski) + 메인기어 머드가드 (Landing_Gear 연동 수납)
    // 2) 좌·우 JT8D 엔진 하단 전방 돌출 볼텍스 디시페이트 블로우파이프(Vortex Dissipator Probes)
    // 3) 동체 하부 강화 자갈 방호판(Belly Abrasion Shield)
    attachGravelKit() {
      if (!this.scene || typeof THREE === 'undefined') return;
      const armorMat = new THREE.MeshStandardMaterial({
        color: 0x334155,
        metalness: 0.65,
        roughness: 0.42
      });
      const probeMat = new THREE.MeshStandardMaterial({
        color: 0xe2e8f0,
        metalness: 0.92,
        roughness: 0.16
      });
      const nozzleMat = new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        metalness: 0.5,
        roughness: 0.7
      });

      // 1. 노즈기어 그래블 디플렉터 스키 + 메인기어 머드가드 (기어 수납/전개와 함께 이동)
      const gearParent = this.parts.landingGear || this.scene;
      const noseSkiGroup = new THREE.Group();
      noseSkiGroup.name = 'GravelKit_NoseDeflectorSki';

      // 메인 하부 스키 방호판 (노즈 타이어 하부·후방을 감싸 자갈 튐 차단)
      const skiPlate = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.08, 1.55), armorMat);
      skiPlate.position.set(0, -5.24, -11.72);
      skiPlate.rotation.x = 0.18;
      skiPlate.castShadow = true;
      noseSkiGroup.add(skiPlate);

      // 전방 들린 스키 팁 (자갈밭 주행 시 파고듦 방지)
      const skiLip = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.08, 0.52), armorMat);
      skiLip.position.set(0, -5.08, -12.64);
      skiLip.rotation.x = -0.52;
      noseSkiGroup.add(skiLip);

      // 스키 좌·우 지지 스트럿
      [-0.46, 0.46].forEach(sx => {
        const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.78, 8), probeMat);
        strut.position.set(sx, -4.85, -11.95);
        strut.rotation.x = -0.25;
        noseSkiGroup.add(strut);
      });

      // 메인기어 후방 자갈 머드가드(좌·우)
      [-2.85, 2.85].forEach(mx => {
        const guard = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.72, 0.08), armorMat);
        guard.position.set(mx, -4.96, 0.72);
        guard.rotation.x = -0.22;
        noseSkiGroup.add(guard);
      });

      gearParent.add(noseSkiGroup);

      // 2. 좌·우 JT8D 엔진 볼텍스 디시페이트 블로우파이프 (6시 방향 전방 돌출 프로브)
      const airframeKit = new THREE.Group();
      airframeKit.name = 'GravelKit_VortexDissipators';
      [-5.07, 5.07].forEach(ex => {
        const probeGroup = new THREE.Group();
        // 수평 전방 돌출 블리드에어 파이프 (z: -2.35 -> -3.95)
        const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 1.62, 12), probeMat);
        pipe.rotation.x = Math.PI / 2;
        pipe.position.set(ex, -4.78, -3.16);
        pipe.castShadow = true;
        probeGroup.add(pipe);

        // 끝단 하향 블로우 노즐 팁 (지상 와류 파괴 분사구)
        const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.052, 0.24, 10), nozzleMat);
        tip.position.set(ex, -4.84, -3.96);
        tip.rotation.x = 0.65;
        probeGroup.add(tip);

        // 나셀 하부 연결 파일런 스트럿
        const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.34, 0.58), armorMat);
        pylon.position.set(ex, -4.62, -2.72);
        probeGroup.add(pylon);

        airframeKit.add(probeGroup);
      });

      // 3. 동체 하부 강화 자갈 방호판 (Forward Belly Abrasion Shield)
      const bellyShield = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.07, 6.8), armorMat);
      bellyShield.position.set(0, -4.22, -6.5);
      airframeKit.add(bellyShield);

      this.scene.add(airframeKit);
    }

    // 보잉 737 MAX 8 시그니처 AT(Advanced Technology) 스플릿 시미터 하향 윙렛
    attachB737MaxWinglets() {
      if (!this.scene || typeof THREE === 'undefined') return;
      const wingletGroup = new THREE.Group();
      wingletGroup.name = 'B737MAX_LowerSplitWinglets';

      const bladeMat = new THREE.MeshStandardMaterial({
        color: 0xd9e0e6,
        metalness: 0.10,
        roughness: 0.42,
        side: THREE.DoubleSide
      });
      const tipTrimMat = new THREE.MeshStandardMaterial({
        color: 0x14532d,
        metalness: 0.16,
        roughness: 0.34,
        side: THREE.DoubleSide
      });

      const makeLoftedBlade = (sections, closeCap = true) => {
        const positions = [];
        const indices = [];
        const ringLen = sections[0].length;
        for (let r = 0; r < sections.length; r++) {
          for (let k = 0; k < ringLen; k++) {
            const p = sections[r][k];
            positions.push(p[0], p[1], p[2]);
          }
        }
        for (let r = 0; r < sections.length - 1; r++) {
          const baseA = r * ringLen;
          const baseB = (r + 1) * ringLen;
          for (let k = 0; k < ringLen; k++) {
            const kn = (k + 1) % ringLen;
            indices.push(baseA + k, baseB + k, baseB + kn);
            indices.push(baseA + k, baseB + kn, baseA + kn);
          }
        }
        if (closeCap) {
          const tipBase = (sections.length - 1) * ringLen;
          indices.push(tipBase, tipBase + 1, tipBase + 2, tipBase, tipBase + 2, tipBase + 3);
        }

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geo.setIndex(indices);
        geo.computeVertexNormals();
        return geo;
      };

      [-1, 1].forEach((s) => {
        // 5-ring seamless curved transition fillet tucked into the wingtip underside
        // so the lower AT blade flows organically out of the wingtip without a hard seam.
        const mainSections = [
          [
            [s * 1618,  30, 545],
            [s * 1618,  36, 595],
            [s * 1618,  30, 662],
            [s * 1618,  24, 595]
          ],
          [
            [s * 1656,  28, 566],
            [s * 1656,  35, 608],
            [s * 1656,  28, 668],
            [s * 1656,  21, 608]
          ],
          [
            [s * 1680,  10, 590],
            [s * 1685,  14, 622],
            [s * 1680,  10, 672],
            [s * 1675,   6, 622]
          ],
          [
            [s * 1705, -20, 616],
            [s * 1709, -18, 640],
            [s * 1705, -20, 676],
            [s * 1701, -22, 640]
          ],
          [
            [s * 1726, -46, 638],
            [s * 1729, -45, 652],
            [s * 1726, -46, 678],
            [s * 1723, -47, 652]
          ]
        ];
        const bladeMesh = new THREE.Mesh(makeLoftedBlade(mainSections, false), bladeMat);
        bladeMesh.castShadow = true;
        wingletGroup.add(bladeMesh);

        // Sleek dark-green scimitar tip accent
        const tipSections = [
          mainSections[4],
          [
            [s * 1734, -56, 648],
            [s * 1736, -55, 658],
            [s * 1734, -56, 680],
            [s * 1732, -57, 658]
          ]
        ];
        const tipMesh = new THREE.Mesh(makeLoftedBlade(tipSections, true), tipTrimMat);
        wingletGroup.add(tipMesh);
      });

      const targetParent = (typeof this.scene.getObjectByName === 'function' && this.scene.getObjectByName('B737')) || this.scene;
      targetParent.add(wingletGroup);
    }

    setupBuiltInGear(def) {
      this.planeGroup.updateMatrixWorld(true);
      const planeInverse = this.planeGroup.matrixWorld.clone().invert();
      const point = new THREE.Vector3();
      // A320 gear attachment points in aircraft coordinates. Nose folds forward,
      // while each main strut folds toward the centerline.
      const hinges = [
        { pivot: [0, -1.95, -7.35], axis: new THREE.Vector3(1, 0, 0) },
        { pivot: [-3.78, -1.18, 5.32], axis: new THREE.Vector3(0, 0, 1) },
        { pivot: [3.78, -1.18, 5.32], axis: new THREE.Vector3(0, 0, -1) }
      ];
      this.scene.traverse(node => {
        if (!node.isMesh || !node.material || Array.isArray(node.material) || node.userData.builtInGear) return;
        const name = node.material.name;
        const shared = def.sharedGearMaterials.test(name);
        if (!shared && !def.gearMaterialRegex.test(name)) return;

        const geometry = node.geometry;
        const index = geometry.index;
        if (!index) return;
        const position = geometry.attributes.position;
        const meshToPlane = new THREE.Matrix4().multiplyMatrices(planeInverse, node.matrixWorld);
        const planeToMesh = meshToPlane.clone().invert();
        const gearVertices = new Int8Array(position.count).fill(-1);
        for (let i = 0; i < position.count; i++) {
          point.fromBufferAttribute(position, i).applyMatrix4(meshToPlane);
          const x = Math.abs(point.x);
          const nose = x < 0.65 && point.z > -8.1 && point.z < -6.7;
          const main = x > 2.25 && x < 4.7 && point.z > 4.1 && point.z < 6.2;
          if (shared && (point.y >= -1 || !(nose || main))) continue;
          gearVertices[i] = (shared ? nose : point.z < 0) ? 0 : (point.x < 0 ? 1 : 2);
        }

        const fixedIndices = [];
        const gearIndices = hinges.map(() => []);
        for (let i = 0; i < index.count; i += 3) {
          const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
          const leg = gearVertices[a];
          const indices = leg >= 0 && leg === gearVertices[b] && leg === gearVertices[c]
            ? gearIndices[leg] : fixedIndices;
          indices.push(a, b, c);
        }
        if (!gearIndices.some(indices => indices.length)) return;

        // Keep wing, engine and fuselage triangles on the original mesh.
        geometry.setIndex(fixedIndices);
        const gearMeshes = [];
        gearIndices.forEach((indices, leg) => {
          if (!indices.length) return;
          const gearGeometry = new THREE.BufferGeometry();
          for (const [attribute, buffer] of Object.entries(geometry.attributes)) {
            gearGeometry.setAttribute(attribute, buffer);
          }
          gearGeometry.setIndex(indices);
          const gear = new THREE.Mesh(gearGeometry, node.material.clone());
          gear.userData.builtInGear = true;
          gear.castShadow = node.castShadow;
          gear.receiveShadow = node.receiveShadow;
          gear.matrixAutoUpdate = false;
          node.add(gear);
          gearMeshes.push(gear);

          const { pivot: [x, y, z], axis } = hinges[leg];
          const fromPivot = planeToMesh.clone().multiply(new THREE.Matrix4().makeTranslation(x, y, z));
          const toPivot = fromPivot.clone().invert();
          this.builtInGear.push({ node: gear, axis, fromPivot, toPivot });
          this.gearNodes.push(gear);
        });
        this.builtInGearRestorations.push(() => {
          geometry.setIndex(index);
          for (const gear of gearMeshes) {
            node.remove(gear);
            gear.geometry.dispose();
            gear.material.dispose();
          }
        });
        this.hasMovingParts = true;
      });
    }

    setupBuiltInGearDoors() {
      const material = new THREE.MeshStandardMaterial({ color: 0xdedede, roughness: 0.42 });
      for (const side of [-1, 1]) {
        for (const [x, y, z, width, length, openAngle] of [
          [0.58, -1.98, -8.72, 0.57, 2.15, Math.PI / 2],
          [3.05, -1.90, 5.24, 1.45, 1.55, THREE.MathUtils.degToRad(82.5)]
        ]) {
          const door = new THREE.Mesh(new THREE.BoxGeometry(width, 0.035, length), material);
          const pivot = new THREE.Group();
          pivot.position.set(side * x, y, z);
          door.position.x = -side * width / 2;
          door.castShadow = true;
          pivot.add(door);
          this.planeGroup.add(pivot);
          this.gearDoors.push({ pivot, door, openAngle: side * openAngle });
        }
      }
    }

    getRigidControlPanels(def) {
      // Planes use aircraft coordinates and are positive inside a movable panel.
      const panels = [];
      for (const side of [-1, 1]) {
        const [start, split, end, hinge] = def.wingParams;
        for (const [control, min, max, slope, z, y] of [
          ['flap', start, 6.33, def.wingProfile[0], hinge - 0.10, -0.47],
          ['flap', 6.37, split - 0.02, def.wingProfile[0], hinge - 0.10, -0.47],
          [side < 0 ? 'left' : 'right', split + 0.22, end, def.wingProfile[1], hinge + 0.05, -0.26]
        ]) {
          panels.push({
            control, material: def.surfaceMaterials.wing,
            pivot: [side * split, y, z], axis: [1, 0, side * slope],
            planes: [[side, 0, 0, -min], [-side, 0, 0, max],
              [-side * slope, 0, 1, split * slope - z],
              [-0.095 * side, 1, 0, 1.7]]
          });
        }
        const [z, zMax, root, slope] = def.elevParams;
        panels.push({
          control: 'elevator', material: def.surfaceMaterials.elevator,
          pivot: [side * root, 0.85, z], axis: [1, 0, side * slope],
          planes: [[side, 0, 0, -root], [0, -1, 0, 1.42],
            [-side * slope, 0, 1, root * slope - z], [0, 0, -1, zMax]]
        });
      }
      const [z, zMax, root, slope] = def.rudderParams;
      panels.push({
        control: 'rudder', material: def.surfaceMaterials.rudder,
        pivot: [0, root, z], axis: [0, 1, slope],
        planes: [[0, 1, 0, -root], [0, -slope, 1, root * slope - z], [0, 0, -1, zMax]]
      });

      return panels;
    }

    setupRigidControlPanels(panels) {
      this.planeGroup.updateMatrixWorld(true);
      const planeInverse = this.planeGroup.matrixWorld.clone().invert();
      this.scene.traverse(node => {
        if (!node.isMesh || node.userData.builtInGear || node.userData.controlPanel) return;
        const candidates = panels.filter(panel => panel.material.test(node.material?.name))
          .map(panel => ({
            ...panel,
            distances: panel.planes.map(([x, y, z, d]) => vertex => x * vertex[0] + y * vertex[1] + z * vertex[2] + d)
          }));
        const geometry = node.geometry;
        if (!candidates.length || !geometry.index) return;
        const attributes = Object.entries(geometry.attributes);
        const position = geometry.attributes.position;
        const toPlane = planeInverse.clone().multiply(node.matrixWorld);
        const toMesh = toPlane.clone().invert();
        const point = new THREE.Vector3();
        // Vertices carry source triangle interpolation weights, preserving seams and UVs.
        const fixed = [];
        const moving = candidates.map(() => []);
        const append = (output, polygon, indices) => {
          for (let i = 1; i + 1 < polygon.length; i++) {
            output.push([indices, polygon[0]], [indices, polygon[i]], [indices, polygon[i + 1]]);
          }
        };
        for (let i = 0; i < geometry.index.count; i += 3) {
          const indices = [geometry.index.getX(i), geometry.index.getX(i + 1), geometry.index.getX(i + 2)];
          const triangle = indices.map((index, j) => {
            const vertex = point.fromBufferAttribute(position, index).applyMatrix4(toPlane).toArray();
            return vertex.concat([Number(j === 0), Number(j === 1), Number(j === 2)]);
          });
          let remaining = [triangle];
          candidates.forEach(({ distances: planes }, panelIndex) => {
            if (planes.some(distance => triangle.every(vertex => distance(vertex) < -1e-7))) return;
            const outside = [];
            for (let polygon of remaining) {
              for (const distance of planes) {
                const distances = polygon.map(distance);
                if (distances.every(value => value >= -1e-7)) continue;
                if (distances.every(value => value <= 1e-7)) {
                  outside.push(polygon);
                  polygon = [];
                  break;
                }
                const inside = [], rejected = [];
                polygon.forEach((v, j) => {
                  const k = (j + 1) % polygon.length;
                  const a = distances[j], b = distances[k];
                  if (a >= 0) inside.push(v);
                  if (a <= 0) rejected.push(v);
                  if (a * b < 0) {
                    const edge = v.map((value, axis) => value + (polygon[k][axis] - value) * a / (a - b));
                    inside.push(edge);
                    rejected.push(edge);
                  }
                });
                outside.push(rejected);
                polygon = inside;
              }
              append(moving[panelIndex], polygon, indices);
            }
            remaining = outside;
          });
          for (const polygon of remaining) append(fixed, polygon, indices);
        }
        if (!moving.some(vertices => vertices.length)) return;
        const makeGeometry = vertices => {
          const result = new THREE.BufferGeometry();
          for (const [name, attribute] of attributes) {
            const { array, itemSize, normalized } = attribute;
            const stride = attribute.isInterleavedBufferAttribute ? attribute.data.stride : itemSize;
            const offset = attribute.isInterleavedBufferAttribute ? attribute.offset : 0;
            const values = new array.constructor(vertices.length * itemSize);
            vertices.forEach(([indices, weights], i) => {
              for (let component = 0; component < itemSize; component++) {
                values[i * itemSize + component] = indices.reduce((sum, index, j) =>
                  sum + array[index * stride + offset + component] * weights[j + 3], 0);
              }
            });
            result.setAttribute(name, new THREE.BufferAttribute(values, itemSize, normalized));
          }
          return result;
        };
        const fixedGeometry = makeGeometry(fixed);
        node.geometry = fixedGeometry;
        const meshes = [];
        moving.forEach((vertices, index) => {
          if (!vertices.length) return;
          const { control, pivot, axis } = candidates[index];
          const panel = new THREE.Mesh(makeGeometry(vertices), node.material.clone());
          panel.userData.controlPanel = control;
          panel.matrixAutoUpdate = false;
          panel.castShadow = node.castShadow;
          panel.receiveShadow = node.receiveShadow;
          node.add(panel);
          meshes.push(panel);
          const fromPivot = toMesh.clone().multiply(new THREE.Matrix4().makeTranslation(...pivot));
          this.controlPanels.push({
            node: panel, control, axis: new THREE.Vector3(...axis).normalize(),
            fromPivot, toPivot: fromPivot.clone().invert()
          });
        });
        this.controlPanelRestorations.push(() => {
          node.geometry = geometry;
          fixedGeometry.dispose();
          for (const panel of meshes) {
            node.remove(panel);
            panel.geometry.dispose();
            panel.material.dispose();
          }
        });
      });
    }

    updateRigidControlPanels() {
      if (!this.controlPanels.length) return;
      const u = this.shaderUniforms;
      const angles = {
        left: -u.uAileronL.value, right: -u.uAileronR.value,
        flap: u.uFlap.value, elevator: u.uElevator.value, rudder: u.uRudder.value
      };
      for (const { node, control, axis, fromPivot, toPivot } of this.controlPanels) {
        this.gearRotation.makeRotationAxis(axis, angles[control]);
        node.matrix.copy(fromPivot).multiply(this.gearRotation).multiply(toPivot);
        node.matrixWorldNeedsUpdate = true;
      }
    }

    setupShaders(def) {
      if (this.planeGroup) {
        this.planeGroup.updateMatrixWorld(true);
      }
      const planeGroupInv = new THREE.Matrix4();
      if (this.planeGroup && this.planeGroup.matrixWorld) {
        planeGroupInv.copy(this.planeGroup.matrixWorld).invert();
      }

      this.shaderUniforms = {
        uMeshToPlane: { value: new THREE.Matrix4() },
        uPlaneToMesh: { value: new THREE.Matrix4() },
        uAileronL: { value: 0.0 },
        uAileronR: { value: 0.0 },
        uElevator: { value: 0.0 },
        uRudder:   { value: 0.0 },
        uFlap:     { value: 0.0 },
        uRudderParams: { value: new THREE.Vector4(...(def.rudderParams || [])) },
        uElevParams:   { value: new THREE.Vector4(...(def.elevParams || [])) },
        uWingParams:   { value: new THREE.Vector4(...def.wingParams) },
        uWingProfile:  { value: new THREE.Vector4(...def.wingProfile) }
      };

      if (def.rigidPanels) {
        this.setupRigidControlPanels(this.getRigidControlPanels(def));
        if (this.controlPanels.length) return;
      }

      if (def.tailPanels) this.setupRigidControlPanels(def.tailPanels);

      const meshToPlaneMat = new THREE.Matrix4();
      const planeToMeshMat = new THREE.Matrix4();
      const self = this;

      this.scene.traverse((node) => {
        if (!node.isMesh || !node.material || node.userData.builtInGear || node.userData.controlPanel) return;
        const mats = Array.isArray(node.material) ? node.material : [node.material];

        // 0번 프레임 사전 연산 (렌더링 시작 전 유효한 행렬 보장)
        if (self.planeGroup && self.planeGroup.matrixWorld) {
          node.updateMatrixWorld(true);
          meshToPlaneMat.multiplyMatrices(planeGroupInv, node.matrixWorld);
          planeToMeshMat.copy(meshToPlaneMat).invert();
          self.shaderUniforms.uMeshToPlane.value.copy(meshToPlaneMat);
          self.shaderUniforms.uPlaneToMesh.value.copy(planeToMeshMat);
        }

        const origOnBeforeRender = node.onBeforeRender;
        node.onBeforeRender = function(renderer, renderScene, camera, geometry, material, group) {
          if (origOnBeforeRender) {
            try {
              origOnBeforeRender.call(this, renderer, renderScene, camera, geometry, material, group);
            } catch (e) {}
          }
          if (self.planeGroup && self.planeGroup.matrixWorld && self.shaderUniforms) {
            try {
              planeGroupInv.copy(self.planeGroup.matrixWorld).invert();
              meshToPlaneMat.multiplyMatrices(planeGroupInv, node.matrixWorld);
              planeToMeshMat.copy(meshToPlaneMat).invert();
              self.shaderUniforms.uMeshToPlane.value.copy(meshToPlaneMat);
              self.shaderUniforms.uPlaneToMesh.value.copy(planeToMeshMat);
            } catch (e) {}
          }
        };

        mats.forEach((m) => {
          if (def.gearMaterialRegex && def.gearMaterialRegex.test(m.name || '')) return;

          const surfaces = def.surfaceMaterials;
          const surfaceMask = new THREE.Vector3(
            Number(!def.tailPanels && (!surfaces || surfaces.rudder.test(m.name))),
            Number(!def.tailPanels && (!surfaces || surfaces.elevator.test(m.name))),
            Number(!surfaces || surfaces.wing.test(m.name))
          );
          if (surfaceMask.lengthSq() === 0) return;

          m.onBeforeCompile = (shader) => {
            Object.assign(shader.uniforms, self.shaderUniforms);
            shader.uniforms.uSurfaceMask = { value: surfaceMask };

            shader.vertexShader = shader.vertexShader.replace(
              '#include <common>',
              `#include <common>
              uniform mat4 uMeshToPlane;
              uniform mat4 uPlaneToMesh;
              uniform float uAileronL;
              uniform float uAileronR;
              uniform float uElevator;
              uniform float uRudder;
              uniform float uFlap;
              uniform vec4 uRudderParams;
              uniform vec4 uElevParams;
              uniform vec4 uWingParams;
              uniform vec4 uWingProfile;
              uniform vec3 uSurfaceMask;
              `
            );

            shader.vertexShader = shader.vertexShader.replace(
              '#include <begin_vertex>',
              `#include <begin_vertex>
              vec4 _planeP = uMeshToPlane * vec4( position, 1.0 );
              bool _deflected = false;

              // 1. Rudder Deflection (Swept Hinge Rigid Planar Rotation)
              // uRudderParams: [zBase, zMax, yBase, sweepSlope]
              float _rZBase = uRudderParams.x;
              float _rZMax = uRudderParams.y;
              float _rYBase = uRudderParams.z;
              float _rSweep = uRudderParams.w;
              float _zRudderHinge = _rZBase + max(0.0, _planeP.y - _rYBase) * _rSweep;

              if (uSurfaceMask.x > 0.5 && _planeP.z > _zRudderHinge && _planeP.z <= _rZMax &&
                  _planeP.y >= _rYBase && abs(_planeP.x) < 0.95) {
                float dist = _planeP.z - _zRudderHinge;
                // Narrow blend across hinge line to prevent skin tearing; rigid rotation across panel
                float weight = smoothstep(0.0, 0.12, dist);
                float angle = uRudder * weight;
                float arm = dist;
                _planeP.x += arm * sin(angle);
                _planeP.z = _zRudderHinge + arm * cos(angle);
                _deflected = true;
              }

              // 2. Elevator Deflection (Swept Hinge Rigid Planar Rotation)
              // uElevParams: [zBase, zMax, xBase, sweepSlope]
              float _eZBase = uElevParams.x;
              float _eZMax = uElevParams.y;
              float _eXBase = uElevParams.z;
              float _eSweep = uElevParams.w;
              float _absX = abs(_planeP.x);
              float _zElevHinge = _eZBase + max(0.0, _absX - _eXBase) * _eSweep;

              if (!_deflected && uSurfaceMask.y > 0.5 && _planeP.z > _zElevHinge && _planeP.z <= _eZMax &&
                  _absX >= _eXBase && _absX <= (_eXBase + 8.5) &&
                  _planeP.y < 8.0 && _planeP.y > -3.5) {
                float dist = _planeP.z - _zElevHinge;
                float weight = smoothstep(0.0, 0.12, dist);
                float angle = uElevator * weight;
                float arm = dist;
                // Negative elevator raises the trailing edge (nose up), matching
                // the procedural pivots and the A350/A320 rigid panels.
                _planeP.y -= arm * sin(angle);
                _planeP.z = _zElevHinge + arm * cos(angle);
                _deflected = true;
              }

              // 3. Wing trailing edge: [flapStart, split, aileronEnd, zAtSplit]
              // Profile: [inboardSweep, outboardSweep, yMin, yMax]
              if (!_deflected && uSurfaceMask.z > 0.5 &&
                  _absX >= uWingParams.x && _absX <= uWingParams.z &&
                  _planeP.y > uWingProfile.z && _planeP.y < uWingProfile.w) {
                float fromSplit = _absX - uWingParams.y;
                float sweep = fromSplit < 0.0 ? uWingProfile.x : uWingProfile.y;
                float zHinge = uWingParams.w + fromSplit * sweep;
                float chord = _planeP.z - zHinge;
                if (chord > 0.0 && chord < 3.0) {
                  // Keep a 0.4 m neutral strip and taper both panels into the shared skin.
                  float spanWeight = smoothstep(0.20, 0.75, abs(fromSplit));
                  float deflection = fromSplit < 0.0 ? -uFlap :
                    (_planeP.x < 0.0 ? uAileronL : uAileronR);
                  float angle = deflection * spanWeight * smoothstep(0.0, 0.12, chord);
                  _planeP.y += chord * sin(angle);
                  _planeP.z = zHinge + chord * cos(angle);
                  _deflected = true;
                }
              }

              if (_deflected) {
                transformed = (uPlaneToMesh * _planeP).xyz;
              }
              `
            );
          };
          m.needsUpdate = true;
        });
      });
    }

    setGearProgress(progress, phase) {
      this.gearProgress = Math.max(0.0, Math.min(1.0, progress));
      this.gearState = phase || (progress >= 0.99 ? 'DOWN' : (progress <= 0.01 ? 'UP' : 'TRANSIT'));

      if (this.builtInGear.length) {
        const travel = THREE.MathUtils.smoothstep(this.gearProgress, 0.25, 0.75);
        const doorTravel = THREE.MathUtils.smoothstep(Math.min(this.gearProgress, 1 - this.gearProgress), 0, 0.25);
        for (const { pivot, openAngle } of this.gearDoors) pivot.rotation.z = openAngle * doorTravel;
        for (const { node, axis, fromPivot, toPivot } of this.builtInGear) {
          const foldAngle = THREE.MathUtils.degToRad(axis.x ? 92 : 80.5);
          this.gearRotation.makeRotationAxis(axis, (1 - travel) * foldAngle);
          node.matrix.copy(fromPivot).multiply(this.gearRotation).multiply(toPivot);
          node.matrixWorldNeedsUpdate = true;
          node.visible = travel > 0 || doorTravel > 0;
        }
      }

      // A350 정밀 착륙장치 스트럿/도어 회전
      if (this.landingGears.length > 0) {
        const isVis = progress > 0.15;
        this.landingGears.forEach(gear => {
          const u = gear.userData;
          if (!u) return;
          if (u.strutPivot) {
            u.strutPivot.rotation.x = -(1.0 - progress) * (Math.PI / 2);
            u.strutPivot.visible = isVis;
          }
          if (u.fixedMount) u.fixedMount.visible = isVis;
          if (u.doorL) u.doorL.rotation.z = (1.0 - progress) * 0.8;
          if (u.doorR) u.doorR.rotation.z = -(1.0 - progress) * 0.8;
          if (u.bogieBeam) u.bogieBeam.rotation.x = -(1.0 - progress) * 0.45;
        });
      }

      // DC-10 리깅 키프레임 기어 애니메이션
      if (this.mixer && this.gearAction) {
        this.gearAction.time = progress * this.gearDuration;
        this.mixer.update(0);
      }

      // CL-215 (Amphibian) 네임드 기어 노드
      if (this.parts.landingGear) {
        const node = this.parts.landingGear;
        node.visible = progress > 0.15;
        node.position.y = (node.userData.basePosY || 0) + (1.0 - progress) * 1.8;
      }
    }

    setDeflections(ailL, ailR, elev, rud, flap) {
      if (this.shaderUniforms) {
        this.shaderUniforms.uAileronL.value = ailL;
        this.shaderUniforms.uAileronR.value = ailR;
        this.shaderUniforms.uElevator.value = elev;
        this.shaderUniforms.uRudder.value = rud;
        this.shaderUniforms.uFlap.value = flap;
        this.updateRigidControlPanels();
      }
      if (this.parts.rudder) {
        this.parts.rudder.rotation.y = (this.parts.rudder.userData.baseRotY || 0) + rud;
      }
      if (this.parts.elevators && this.parts.elevators.length > 0) {
        for (const el of this.parts.elevators) {
          el.rotation.x = (el.userData.baseRotX || 0) + elev;
        }
      }
      if (this.parts.aileronL) {
        this.parts.aileronL.rotation.x = (this.parts.aileronL.userData.baseRotX || 0) - ailL;
      }
      if (this.parts.aileronR) {
        this.parts.aileronR.rotation.x = (this.parts.aileronR.userData.baseRotX || 0) - ailR;
      }
      if (this.parts.flaps && this.parts.flaps.length > 0) {
        for (const f of this.parts.flaps) {
          f.rotation.x = (f.userData.baseRotX || 0) + flap;
        }
      }
    }

    rotateFans(fanDelta) {
      for (let i = 0; i < this.fans.length; i++) {
        this.fans[i].rotation.z += fanDelta;
      }
      for (let i = 0; i < this.parts.fans.length; i++) {
        this.parts.fans[i].rotation.z += fanDelta;
      }
    }

    update(dt) {
      if (!this.enabled) return;
      dt = Math.max(0.001, Math.min(dt || 0.016, 0.1));

      if (this.demoLoop) {
        this.demoTime += dt;
        const t = this.demoTime;

        // 1. 연속 제어평면 시험 가동 (에일러론 롤, 승강타 피치, 방향타 요)
        const elev = 0.32 * Math.sin(1.4 * t + 0.8);
        const rud = 0.30 * Math.sin(1.1 * t + 1.5);

        // 플랩 전개 주기 (16초 주기: 전개 -> 풀 플랩 유지 -> 수납)
        const flapPhase = t % 16.0;
        // Complete one roll cycle before the flaps begin to extend.
        const ail = flapPhase < 4.0 ? 0.35 * Math.sin(flapPhase * Math.PI / 2) : 0.0;
        let flap = 0.0;
        if (flapPhase >= 4.0 && flapPhase < 8.0) {
          flap = ((flapPhase - 4.0) / 4.0) * 0.56;
        } else if (flapPhase >= 8.0 && flapPhase < 12.0) {
          flap = 0.56;
        } else if (flapPhase >= 12.0 && flapPhase < 16.0) {
          flap = (1.0 - (flapPhase - 12.0) / 4.0) * 0.56;
        }

        this.setDeflections(-ail, ail, elev, rud, flap);

        // 2. 착륙장치 수납/전개 주기 (18초 주기: 전개 5초 -> 수납 3초 -> 수납 유지 5초 -> 전개 3초 -> 락)
        const gearCycle = (t % 18.0);
        let progress = 1.0;
        let phase = 'DOWN';
        if (gearCycle < 5.0) {
          progress = 1.0; phase = 'DOWN';
        } else if (gearCycle < 8.0) {
          progress = 1.0 - (gearCycle - 5.0) / 3.0; phase = 'TRANSIT';
        } else if (gearCycle < 13.0) {
          progress = 0.0; phase = 'UP';
        } else if (gearCycle < 16.0) {
          progress = (gearCycle - 13.0) / 3.0; phase = 'TRANSIT';
        } else {
          progress = 1.0; phase = 'DOWN';
        }
        this.setGearProgress(progress, phase);

        // 3. 엔진 터보팬 및 프로펠러 고속 연속 회전
        const fanDelta = 25.0 * dt;
        this.rotateFans(fanDelta);
      }
    }

    updateFlightControls(dt, flightState) {
      if (!this.enabled) return;
      const { targetAileron = 0, targetElevator = 0, targetRudder = 0, targetFlap = 0, rpmRatio = 0 } = flightState || {};

      if (this.shaderUniforms) {
        this.shaderUniforms.uAileronL.value = THREE.MathUtils.lerp(this.shaderUniforms.uAileronL.value, -targetAileron, 0.20);
        this.shaderUniforms.uAileronR.value = THREE.MathUtils.lerp(this.shaderUniforms.uAileronR.value, targetAileron, 0.20);
        this.shaderUniforms.uElevator.value = THREE.MathUtils.lerp(this.shaderUniforms.uElevator.value, targetElevator, 0.20);
        this.shaderUniforms.uRudder.value = THREE.MathUtils.lerp(this.shaderUniforms.uRudder.value, targetRudder, 0.22);
        this.shaderUniforms.uFlap.value = THREE.MathUtils.lerp(this.shaderUniforms.uFlap.value, targetFlap, 0.15);
        this.updateRigidControlPanels();
      }
      if (this.parts.rudder) {
        const baseY = this.parts.rudder.userData.baseRotY || 0;
        this.parts.rudder.rotation.y = THREE.MathUtils.lerp(this.parts.rudder.rotation.y, baseY + targetRudder, 0.22);
      }
      if (this.parts.elevators && this.parts.elevators.length > 0) {
        for (const el of this.parts.elevators) {
          const baseX = el.userData.baseRotX || 0;
          el.rotation.x = THREE.MathUtils.lerp(el.rotation.x, baseX + targetElevator, 0.20);
        }
      }
      if (this.parts.aileronL) {
        const baseX = this.parts.aileronL.userData.baseRotX || 0;
        this.parts.aileronL.rotation.x = THREE.MathUtils.lerp(this.parts.aileronL.rotation.x, baseX + targetAileron, 0.20);
      }
      if (this.parts.aileronR) {
        const baseX = this.parts.aileronR.userData.baseRotX || 0;
        this.parts.aileronR.rotation.x = THREE.MathUtils.lerp(this.parts.aileronR.rotation.x, baseX - targetAileron, 0.20);
      }
      if (this.parts.flaps && this.parts.flaps.length > 0) {
        for (const flap of this.parts.flaps) {
          const baseX = flap.userData.baseRotX || 0;
          flap.rotation.x = THREE.MathUtils.lerp(flap.rotation.x, baseX + targetFlap, 0.12);
        }
      }

      const fanDelta = rpmRatio * 30.0 * dt;
      this.rotateFans(fanDelta);
    }

    updateGear(progress, isExtending, phase) {
      this.setGearProgress(progress, phase);
    }

    dispose() {
      if (this.mixer) {
        this.mixer.stopAllAction();
        this.mixer = null;
      }
      this.fans.forEach(fan => {
        if (fan.parent) fan.parent.remove(fan);
        if (fan.geometry) fan.geometry.dispose();
        if (fan.material) fan.material.dispose();
      });
      this.fans = [];
      this.landingGears.forEach(gear => {
        if (gear.parent) gear.parent.remove(gear);
        gear.traverse(child => {
          if (child.geometry) child.geometry.dispose();
          if (child.material) {
            if (Array.isArray(child.material)) child.material.forEach(m => m.dispose());
            else child.material.dispose();
          }
        });
      });
      this.landingGears = [];
      for (const { pivot, door } of this.gearDoors) {
        this.planeGroup.remove(pivot);
        door.geometry.dispose();
      }
      this.gearDoors[0]?.door.material.dispose();
      this.gearDoors = [];
      this.controlPanelRestorations.forEach(restore => restore());
      this.controlPanelRestorations = [];
      this.controlPanels = [];
      this.builtInGearRestorations.forEach(restore => restore());
      this.builtInGearRestorations = [];
      this.gearNodes = [];
      this.builtInGear = [];
      this.gearMaterials = [];
      this.parts = { fans: [], rudder: null, flaps: [], landingGear: null };
    }
  }

  const glbFetchStateByGame = new WeakMap();

  function getGlbFetchState(game) {
    let state = glbFetchStateByGame.get(game);
    if (!state) {
      state = { promises: {}, progress: {}, listeners: {} };
      glbFetchStateByGame.set(game, state);
    }
    return state;
  }

  function formatModelByteSize(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    if (n >= 1024) return `${Math.round(n / 1024)} KB`;
    return `${Math.max(0, Math.round(n))} B`;
  }

  function updateModelLoadingUI({ label, progress, detail, indeterminate } = {}) {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
    const overlay = document.getElementById('model-loading-overlay');
    if (!overlay) return;
    overlay.classList?.remove('hidden');

    const labelEl = document.getElementById('model-loading-label');
    const percentEl = document.getElementById('model-loading-percent');
    const progressEl = document.getElementById('model-loading-progress');
    const detailEl = document.getElementById('model-loading-detail');

    if (labelEl && label) labelEl.textContent = label;
    if (detailEl && detail !== undefined) detailEl.textContent = detail;

    const isIndeterminate = Boolean(indeterminate || !Number.isFinite(progress));
    const pct = isIndeterminate ? null : Math.round(Math.max(0, Math.min(100, progress * 100)));
    if (progressEl) {
      if (isIndeterminate) {
        progressEl.removeAttribute?.('value');
      } else {
        progressEl.value = pct;
        progressEl.setAttribute?.('value', String(pct));
      }
    }
    if (percentEl) {
      percentEl.textContent = isIndeterminate ? '…' : `${pct}%`;
    }
  }

  function hideModelLoadingUI() {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
    document.getElementById('model-loading-overlay')?.classList?.add('hidden');
  }

  function readResponseWithProgress(res, onProgress) {
    const rawLen = res?.headers?.get?.('content-length');
    const total = Number(rawLen) > 0 ? Number(rawLen) : null;
    if (res?.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks = [];
      let loaded = 0;
      const pump = () => reader.read().then(({ done, value }) => {
        if (done) {
          const combined = new Uint8Array(loaded);
          let offset = 0;
          for (const chunk of chunks) {
            combined.set(chunk, offset);
            offset += chunk.byteLength;
          }
          return combined.buffer;
        }
        if (value) {
          chunks.push(value);
          loaded += value.byteLength;
          onProgress?.(loaded, total);
        }
        return pump();
      });
      return pump();
    }
    return res.arrayBuffer();
  }

  function getAircraftGLBCandidatePaths(game, type) {
    const t = String(type || game.currentPlaneType || 'a320').toLowerCase();
    const isHeli = typeof game.isHelicopterPlane === 'function'
      ? game.isHelicopterPlane(t)
      : (t === 'md500');
    if (isHeli || t === 'atr72' || t === 'amphibian' || t === 'ancestor') {
      return [`models/${t}.glb`, `assets/models/${t}.glb`];
    }
    return [`models/${t}.glb`, `assets/models/${t}.glb`, 'models/airplane.glb'];
  }

  function readBlobWithProgress(blob, { showProgress, displayName, isStale, onLoad, onError }) {
    const reader = new FileReader();
    if (showProgress) {
      updateModelLoadingUI({
        label: `${displayName} 읽는 중...`,
        progress: 0,
        detail: blob.size ? `0 B / ${formatModelByteSize(blob.size)}` : '로컬 파일 읽는 중...'
      });
    }
    reader.onprogress = (ev) => {
      if (!showProgress || isStale()) return;
      if (ev.lengthComputable && ev.total > 0) {
        updateModelLoadingUI({
          label: `${displayName} 읽는 중...`,
          progress: Math.min(0.88, (ev.loaded / ev.total) * 0.88),
          detail: `${formatModelByteSize(ev.loaded)} / ${formatModelByteSize(ev.total)}`
        });
      } else {
        updateModelLoadingUI({
          label: `${displayName} 읽는 중...`,
          indeterminate: true,
          detail: `${formatModelByteSize(ev.loaded)} 읽음`
        });
      }
    };
    reader.onload = (e) => onLoad(e.target.result);
    reader.onerror = () => onError();
    reader.readAsArrayBuffer(blob);
  }

  const ModelLoadingUI = {
    update: updateModelLoadingUI,
    hide: hideModelLoadingUI,
    formatByteSize: formatModelByteSize
  };

  const DEFERRED_ENV_LOADERS = new WeakMap();

  function glbPerfNow() {
    return (typeof performance !== 'undefined' && typeof performance.now === 'function') ? performance.now() : 0;
  }

  function recordGlbPerf(entry) {
    const perf = typeof globalThis !== 'undefined' ? globalThis.__HAJUN_BOOT_PERF__ : null;
    if (perf && typeof perf.recordGlb === 'function') perf.recordGlb(entry);
  }

  function markFirstAircraftMounted() {
    const perf = typeof globalThis !== 'undefined' ? globalThis.__HAJUN_BOOT_PERF__ : null;
    if (perf && perf.marks && perf.marks.firstAircraftMountedMs == null) {
      perf.mark?.('firstAircraftMountedMs');
    }
  }

  function registerDeferredEnvLoader(game, key, loaderFn) {
    let map = DEFERRED_ENV_LOADERS.get(game);
    if (!map) {
      map = new Map();
      DEFERRED_ENV_LOADERS.set(game, map);
    }
    map.set(key, loaderFn);
  }

  function triggerDeferredEnvLoader(game, key) {
    const map = DEFERRED_ENV_LOADERS.get(game);
    if (!map || !map.has(key)) return false;
    const loaderFn = map.get(key);
    map.delete(key);
    try { loaderFn(); } catch (err) { console.warn(`Deferred GLB load error for ${key}:`, err); }
    return true;
  }

  function isGeoAnchorNear(anchor, lat, lon, maxDegLat, maxDegLon) {
    if (!anchor || !Number.isFinite(anchor.lat) || !Number.isFinite(anchor.lon)) return false;
    return Math.abs(anchor.lat - lat) <= maxDegLat && Math.abs(anchor.lon - lon) <= maxDegLon;
  }

  function unpackSingleBundleKey(game, key) {
    if (!key || typeof window === 'undefined' || !window.GLB_BUNDLE) return false;
    game.glbBuffers = game.glbBuffers || {};
    if (game.glbBuffers[key]) return true;
    const b64 = window.GLB_BUNDLE[key];
    if (typeof b64 !== 'string' || !b64) return false;
    const t0 = glbPerfNow();
    try {
      const binStr = atob(b64);
      const len = binStr.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) bytes[i] = binStr.charCodeAt(i);
      game.glbBuffers[key] = bytes.buffer;
      delete window.GLB_BUNDLE[key];
      recordGlbPerf({
        key,
        source: 'bundle-unpack',
        bytes: len,
        durationMs: Math.round((glbPerfNow() - t0) * 100) / 100
      });
      return true;
    } catch (err) {
      console.warn('Failed to unpack GLB for ' + key, err);
      return false;
    }
  }

  // Global export for gallery viewer and subsystems
  if (typeof window !== 'undefined') {
    window.GLBMovingParts = GLBMovingPartsController;
    window.ModelLoadingUI = ModelLoadingUI;
    window.__ensureDeferredEnvGLB = triggerDeferredEnvLoader;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.ModelLoadingUI = ModelLoadingUI;
    globalThis.__ensureDeferredEnvGLB = triggerDeferredEnvLoader;
  }

  Object.assign(AirplaneGame.prototype, {
  GLBMovingParts: GLBMovingPartsController,
  // ----------------------------------------------------------------
  // ★ GLB 3D 모델 시스템 (glTF 2.0 / GLB 3D Pipeline: 비행기 & 배경 전체 자동 지원)
  // ----------------------------------------------------------------
  initGLBSystem() {
    this.customGLBModel = null;
    if (typeof THREE !== 'undefined' && typeof THREE.GLTFLoader !== 'undefined') {
      this.glbLoader = new THREE.GLTFLoader();
    }
    this.glbBuffers = this.glbBuffers || {};
    this.glbEnvironmentsLoaded = false;

    // Fullscreen Drag & Drop 리스너
    const dragOverlay = document.getElementById('glb-drag-overlay');
    let dragCounter = 0;

    window.addEventListener('dragenter', (e) => {
      e.preventDefault();
      dragCounter++;
      if (dragOverlay) dragOverlay.classList.add('active');
    });

    window.addEventListener('dragleave', (e) => {
      e.preventDefault();
      dragCounter--;
      if (dragCounter <= 0 && dragOverlay) {
        dragOverlay.classList.remove('active');
        dragCounter = 0;
      }
    });

    window.addEventListener('dragover', (e) => {
      e.preventDefault();
    });

    window.addEventListener('drop', (e) => {
      e.preventDefault();
      dragCounter = 0;
      if (dragOverlay) dragOverlay.classList.remove('active');

      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        const file = e.dataTransfer.files[0];
        const lowerName = file.name.toLowerCase();
        if (lowerName.endsWith('.glb') || lowerName.endsWith('.gltf')) {
          this.loadGLBFile(file, file.name);
        } else {
          this.showPopup('⚠️ .glb 또는 .gltf 형식의 3D 파일만 지원됩니다.');
        }
      }
    });
  },

  unpackGLBBundle(onlyKey) {
    this.glbBuffers = this.glbBuffers || {};
    if (typeof window === 'undefined' || !window.GLB_BUNDLE) return;
    if (typeof onlyKey === 'string' && onlyKey) {
      unpackSingleBundleKey(this, onlyKey);
      return;
    }
    for (const key of Object.keys(window.GLB_BUNDLE)) {
      unpackSingleBundleKey(this, key);
    }
  },

  // 화면의 비행기 및 필요한 공항/도시/지형 배경을 바이너리 GLB 파일에서 로드
  loadAllRealGLBModels(options = {}) {
    if (!this.glbLoader) {
      if (typeof THREE !== 'undefined' && typeof THREE.GLTFLoader !== 'undefined') {
        this.glbLoader = new THREE.GLTFLoader();
      } else {
        return;
      }
    }

    const parseAndMountGLB = (key, paths, onMount) => {
      this.unpackGLBBundle(key);
      // 1. 메모리 번들(window.GLB_BUNDLE) 또는 캐시 버퍼에서 즉시 파싱
      if (this.glbBuffers && this.glbBuffers[key]) {
        const parseStart = glbPerfNow();
        try {
          this.glbLoader.parse(this.glbBuffers[key], '', (gltf) => {
            const parseMs = Math.round((glbPerfNow() - parseStart) * 100) / 100;
            recordGlbPerf({
              key,
              source: 'cache',
              bytes: this.glbBuffers[key]?.byteLength || 0,
              parseMs
            });
            onMount(gltf.scene, this.glbBuffers[key], gltf.animations);
            this.updateGLBStatusUI();
          });
          return;
        } catch (e) {
          console.warn(`Memory GLB parse error for ${key}:`, e);
        }
      }

      // 2. 웹 서버 / 파일 시스템 fetch 시도
      const fetchStart = glbPerfNow();
      const tryFetch = (idx) => {
        if (idx >= paths.length) return;
        fetch(paths[idx])
          .then(res => {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.arrayBuffer();
          })
          .then(buf => {
            const fetchMs = Math.round((glbPerfNow() - fetchStart) * 100) / 100;
            const parseStart = glbPerfNow();
            this.glbBuffers = this.glbBuffers || {};
            this.glbBuffers[key] = buf;
            this.glbLoader.parse(buf, '', (gltf) => {
              const parseMs = Math.round((glbPerfNow() - parseStart) * 100) / 100;
              recordGlbPerf({
                key,
                source: 'fetch',
                path: paths[idx],
                bytes: buf?.byteLength || 0,
                fetchMs,
                parseMs
              });
              onMount(gltf.scene, buf, gltf.animations);
              this.updateGLBStatusUI();
            });
          })
          .catch(() => tryFetch(idx + 1));
      };
      tryFetch(0);
    };

    // 1. 비행기 로드 (initEnvironments 직후 buildAircraft가 호출될 때는 중복 fetch/parse 생략)
    if (!options || !options.skipAircraft) {
      const planeName = this.currentPlaneType || 'a320';
      const planeLoadSeq = (this._aircraftLoadSeq = (this._aircraftLoadSeq || 0) + 1);
      this.fetchAircraftGLBBuffer(planeName).then((buf) => {
        if (!buf || planeLoadSeq !== this._aircraftLoadSeq || planeName !== this.currentPlaneType) return;
        this.glbLoader.parse(buf, '', (gltf) => {
          if (planeLoadSeq !== this._aircraftLoadSeq || planeName !== this.currentPlaneType) return;
          this.applyGLBScene(gltf.scene, `${planeName}.glb`, gltf.animations, { loadSeq: planeLoadSeq, planeType: planeName });
          this.glbPlaneBuffer = buf;
          this.updateGLBStatusUI();
        });
      });
    }

    // 2. 출발 공항 (36L 활주로, 관제탑, 터미널, 유도로)
    parseAndMountGLB('airport', ['models/airport.glb', 'assets/models/airport.glb'], (scene, buf) => {
      if (this.airportGroup) {
        while (this.airportGroup.children.length > 0) this.airportGroup.remove(this.airportGroup.children[0]);
        if (typeof this.applyEnvironmentTexturesToGLB === 'function' && !scene.getObjectByName('Gimhae_RKPK_Airport')) {
          this.applyEnvironmentTexturesToGLB(scene, 'airport');
        }
        scene.traverse((c) => {
          if (c.isMesh) {
            c.castShadow = true;
            c.receiveShadow = true;
          }
        });
        scene.name = 'DepartureAirfieldGLB';
        this.airportGroup.add(scene);
        this.glbAirportBuffer = buf;
        if (typeof this.addRunwayVisualDetails === 'function') {
          const whiteMat = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            polygonOffset: true,
            polygonOffsetFactor: -4,
            polygonOffsetUnits: -4
          });
          const runway = new THREE.Group();
          runway.name = 'DepartureRunway';
          this.addRunwayVisualDetails(runway, 160, 0, 3200, whiteMat);
          this.airportGroup.add(runway);
        }
        if (this.geoLayer && typeof this.applyAirfieldMinimalism === 'function') this.applyAirfieldMinimalism();
        this.initPAPILights();
      }
    });

    // 3. 인천국제공항 메가 허브 (복수 4,000m 평행 활주로, 랜드마크 타워, T1/T2, 콘코스)
    parseAndMountGLB('incheon_airport', ['models/incheon_airport.glb', 'assets/models/incheon_airport.glb'], (scene, buf) => {
      if (this.incheonAirportGroup) {
        while (this.incheonAirportGroup.children.length > 0) this.incheonAirportGroup.remove(this.incheonAirportGroup.children[0]);
        if (typeof this.applyEnvironmentTexturesToGLB === 'function') {
          this.applyEnvironmentTexturesToGLB(scene, 'incheon_airport');
        }
        scene.traverse((c) => { if (c.isMesh) c.receiveShadow = true; });
        this.incheonAirportGroup.add(scene);
        this.glbIncheonBuffer = buf;
        if (this.geoLayer && typeof this.applyAirfieldMinimalism === 'function') this.applyAirfieldMinimalism();
        if (typeof this.addRunwayVisualDetails === 'function') {
          const whiteMat = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            polygonOffset: true,
            polygonOffsetFactor: -4,
            polygonOffsetUnits: -4
          });
          this.addRunwayVisualDetails(this.incheonAirportGroup, 160, -45000, 4000, whiteMat);
          this.addRunwayVisualDetails(this.incheonAirportGroup, 820, -45000, 4000, whiteMat);
        }
      }
    });

    // 3-B. 김포국제공항 (RKSS: 1.7MB / 339개 건물) — 수도권 앵커이거나 오프라인 시 즉시 로드, 김해 등 원거리 출발 시 지연 로드
    const loadGimpoAirportGLB = () => {
      parseAndMountGLB('gimpo_airport', ['models/gimpo_airport.glb', 'assets/models/gimpo_airport.glb'], (scene, buf) => {
        const group = (typeof this.initGimpoAirport === 'function') ? this.initGimpoAirport() : this.gimpoAirportGroup;
        if (group) {
          while (group.children.length > 0) group.remove(group.children[0]);
          scene.traverse((c) => {
            if (c.isMesh) {
              c.castShadow = true;
              c.receiveShadow = true;
            }
          });
          scene.name = 'GimpoAirportGLB';
          group.add(scene);
          this.glbGimpoBuffer = buf;
          if (typeof this.alignGimpoAirportToActiveGeo === 'function') {
            this.alignGimpoAirportToActiveGeo();
          }
        }
      });
    };
    if (!this.geoLayer || isGeoAnchorNear(this.geoAnchor, 37.5583, 126.7910, 0.85, 0.95)) {
      loadGimpoAirportGLB();
    } else {
      registerDeferredEnvLoader(this, 'gimpo_airport', loadGimpoAirportGLB);
    }

    // 4. 지형, 산맥, 해양, 대륙, 섬, 선박 — 3D Tiles 활성 시 terrainGroup이 숨겨지므로 초기 다운로드/파싱 생략
    if (!this.geoLayer) {
      parseAndMountGLB('terrain', ['models/terrain.glb', 'assets/models/terrain.glb', 'models/mountains_terrain.glb'], (scene, buf) => {
        if (this.terrainGroup) {
          while (this.terrainGroup.children.length > 0) this.terrainGroup.remove(this.terrainGroup.children[0]);
          if (typeof this.applyEnvironmentTexturesToGLB === 'function') {
            this.applyEnvironmentTexturesToGLB(scene, 'terrain');
          }
          scene.traverse((c) => { if (c.isMesh) c.receiveShadow = true; });
          this.terrainGroup.add(scene);
          this.glbNatureBuffer = buf;
        }
      });
    }

    // 5. 해운대 해변 및 대도시 (LCT 411m 마천루, 광안대교 현수교, 백사장)
    parseAndMountGLB('haeundae', ['models/haeundae.glb', 'models/city_beach.glb', 'models/haeundae_beach_city.glb', 'assets/models/haeundae.glb'], (scene, buf) => {
      if (this.cityGroup) {
        while (this.cityGroup.children.length > 0) this.cityGroup.remove(this.cityGroup.children[0]);
        if (typeof this.applyEnvironmentTexturesToGLB === 'function') {
          this.applyEnvironmentTexturesToGLB(scene, 'haeundae');
        }
        scene.traverse((c) => { if (c.isMesh) c.receiveShadow = true; });
        this.cityGroup.add(scene);
        this.glbCityBuffer = buf;
      }
    });

    this.glbEnvironmentsLoaded = true;
    this.updateGLBStatusUI();
  },

  convertAllToGLBPipeline() {
    this.loadAllRealGLBModels();
  },

  updateGLBStatusUI() {
    const ids = [
      'glb-status-plane',
      'glb-status-airport',
      'glb-status-incheon',
      'glb-status-terrain',
      'glb-status-city'
    ];
    ids.forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.textContent = 'GLB 바이너리 적용됨';
        el.className = 'text-green';
      }
    });
  },

  clearMountedAircraft() {
    if (this.glbMovingPartsController) {
      this.glbMovingPartsController.dispose();
      this.glbMovingPartsController = null;
    }
    this._md500Visual = null;
    this.customGLBModel = null;
    this.glbMovingParts = null;
    this.glbShaderUniforms = null;
    this.glbGearNodes = null;
    this.glbGearMaterials = null;
    this.glbMixer = null;
    this.glbGearAction = null;
    this.landingGears = [];
    this.wheels = [];
    this.turbofans = [];
    this.propellerBlades = [];
    this.propellerDisks = [];
    this.aircraftNavLights = [];
    this.beaconStrobes = [];
    if (this.planeGroup && Array.isArray(this.planeGroup.children)) {
      while (this.planeGroup.children.length > 0) {
        this.planeGroup.remove(this.planeGroup.children[0]);
      }
    }
    this._mountedPlaneType = null;
  },

  fetchAircraftGLBBuffer(type, onProgress) {
    const t = String(type || this.currentPlaneType || 'a320').toLowerCase();
    this.glbBuffers = this.glbBuffers || {};
    this.unpackGLBBundle?.(t);
    if (this.glbBuffers[t]) {
      const byteLen = this.glbBuffers[t].byteLength || 0;
      onProgress?.({ loaded: byteLen, total: byteLen || null, ratio: 1 });
      return Promise.resolve(this.glbBuffers[t]);
    }
    const fetchState = getGlbFetchState(this);
    if (typeof onProgress === 'function') {
      if (!fetchState.listeners[t]) fetchState.listeners[t] = new Set();
      fetchState.listeners[t].add(onProgress);
      if (fetchState.progress[t]) onProgress(fetchState.progress[t]);
    }
    if (fetchState.promises[t]) return fetchState.promises[t];
    if (typeof fetch !== 'function') {
      delete fetchState.listeners[t];
      return Promise.resolve(null);
    }

    const emitProgress = (loaded, total) => {
      const snapshot = {
        loaded,
        total,
        ratio: total && total > 0 ? Math.max(0, Math.min(1, loaded / total)) : null
      };
      fetchState.progress[t] = snapshot;
      fetchState.listeners[t]?.forEach((fn) => {
        try { fn(snapshot); } catch (_) { /* ignore listener errors */ }
      });
    };

    const candidatePaths = getAircraftGLBCandidatePaths(this, t);
    const fetchStart = glbPerfNow();
    const tryFetch = (idx) => {
      if (idx >= candidatePaths.length) return Promise.resolve(null);
      return fetch(candidatePaths[idx])
        .then((res) => {
          if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 'unknown'));
          return readResponseWithProgress(res, emitProgress);
        })
        .then((buffer) => {
          if (!buffer) throw new Error('Empty GLB buffer');
          this.glbBuffers[t] = buffer;
          const byteLen = buffer.byteLength || 0;
          recordGlbPerf({
            key: t,
            source: 'aircraft-fetch',
            path: candidatePaths[idx],
            bytes: byteLen,
            fetchMs: Math.round((glbPerfNow() - fetchStart) * 100) / 100
          });
          emitProgress(byteLen, byteLen || null);
          return buffer;
        })
        .catch(() => tryFetch(idx + 1));
    };

    const promise = tryFetch(0).finally(() => {
      if (fetchState.promises[t] === promise) delete fetchState.promises[t];
      delete fetchState.progress[t];
      delete fetchState.listeners[t];
    });
    fetchState.promises[t] = promise;
    return promise;
  },

  prefetchAircraftGLB(type) {
    if (!type || typeof fetch !== 'function') return null;
    return this.fetchAircraftGLBBuffer(type).catch(() => null);
  },

  loadGLBFile(fileOrBuffer, customName, targetType = 'plane', loadOptions = null) {
    const isPlaneTarget = targetType !== 'background';
    const loadSeq = isPlaneTarget
      ? (Number.isFinite(loadOptions?.loadSeq)
          ? loadOptions.loadSeq
          : (this._aircraftLoadSeq = (this._aircraftLoadSeq || 0) + 1))
      : null;
    const expectedPlaneType = isPlaneTarget ? (loadOptions?.planeType || null) : null;
    const showProgress = Boolean(loadOptions?.showProgress ?? (this.isPlaying || !loadOptions));
    const fileName = customName || fileOrBuffer?.name || 'model.glb';
    const displayName = loadOptions?.displayName || fileName;

    const isStale = () => isPlaneTarget && (
      loadSeq !== this._aircraftLoadSeq
      || (expectedPlaneType && expectedPlaneType !== this.currentPlaneType)
    );
    const handleFailure = (popupMsg) => {
      if (!isPlaneTarget || loadSeq === this._aircraftLoadSeq) {
        if (isPlaneTarget) this._aircraftModelPending = false;
        hideModelLoadingUI();
      }
      this.showPopup(popupMsg);
    };

    if (typeof THREE.GLTFLoader === 'undefined') {
      handleFailure('⚠️ GLTFLoader 모듈이 준비되지 않았습니다.');
      return;
    }
    if (!this.glbLoader) this.glbLoader = new THREE.GLTFLoader();

    const parseBuffer = (buffer) => {
      if (isStale()) return;
      if (showProgress) {
        updateModelLoadingUI({
          label: `${displayName} 불러오는 중...`,
          progress: 0.94,
          detail: '3D 모델 파싱 및 조립 중...'
        });
      }
      const parseStart = glbPerfNow();
      this.glbLoader.parse(
        buffer,
        '',
        (gltf) => {
          const parseMs = Math.round((glbPerfNow() - parseStart) * 100) / 100;
          if (targetType === 'background') {
            recordGlbPerf({ key: fileName, source: 'background-parse', bytes: buffer?.byteLength || 0, parseMs });
            this.applyGLBBackground(gltf.scene, fileName);
            hideModelLoadingUI();
            return;
          }
          if (isStale()) {
            recordGlbPerf({ key: expectedPlaneType || fileName, source: 'aircraft-parse-stale', bytes: buffer?.byteLength || 0, parseMs });
            return;
          }
          recordGlbPerf({ key: expectedPlaneType || fileName, source: 'aircraft-parse', bytes: buffer?.byteLength || 0, parseMs });
          this.applyGLBScene(gltf.scene, fileName, gltf.animations, {
            loadSeq,
            planeType: expectedPlaneType || this.currentPlaneType
          });
        },
        (error) => {
          console.error('GLB parse error:', error);
          handleFailure('❌ GLB 파일을 읽는 중 오류가 발생했습니다.');
        }
      );
    };

    const isArrayBuffer = (fileOrBuffer instanceof ArrayBuffer)
      || Object.prototype.toString.call(fileOrBuffer) === '[object ArrayBuffer]';
    if (isArrayBuffer) {
      parseBuffer(fileOrBuffer);
      return;
    }
    const isBlob = (typeof Blob !== 'undefined' && fileOrBuffer instanceof Blob)
      || (typeof File !== 'undefined' && fileOrBuffer instanceof File);
    if (isBlob) {
      readBlobWithProgress(fileOrBuffer, {
        showProgress,
        displayName,
        isStale,
        onLoad: parseBuffer,
        onError: () => handleFailure('❌ GLB 파일을 읽는 데 실패했습니다.')
      });
    }
  },

  // Align the lowest extended-gear point with the airport runway surface.
  // Per-type normalisation offsets were calibrated on the A320; the B747 and
  // DC-10 gear hangs much lower, so those models used to spawn underground.
  alignGLBToRunway(scene) {
    if (!scene || typeof THREE === 'undefined') return;
    const runwaySurfaceY = 2.12;
    const groundY = Number.isFinite(this.groundY) ? this.groundY : 6.84;
    // Prefer the parent-free bound captured during normalization. A live Box3
    // can mix floating-origin and simulation frames when a GLB finishes loading
    // after the aircraft has already been repositioned for a new phase.
    const storedMinY = scene.userData?.normalizedMinY;
    const groupWorldY = this.planeGroup && typeof this.planeGroup.getWorldPosition === 'function'
      ? this.planeGroup.getWorldPosition(new THREE.Vector3()).y
      : 0;
    const bounds = Number.isFinite(storedMinY) ? null : new THREE.Box3().setFromObject(scene);
    let localMinY = Number.isFinite(storedMinY) ? storedMinY : bounds.min.y - groupWorldY;
    // Include procedural/attached landing gear (e.g. A350) whose tires extend lower than
    // the bare GLB fuselage/engines captured during normalizeAircraftScene().
    if (Array.isArray(this.landingGears) && this.landingGears.length > 0) {
      for (const gear of this.landingGears) {
        if (!gear) continue;
        if (Number.isFinite(gear.userData?.localBottomY)) {
          localMinY = Math.min(localMinY, gear.userData.localBottomY);
        } else if (typeof THREE.Box3 === 'function') {
          const gb = new THREE.Box3().setFromObject(gear);
          if (Number.isFinite(gb.min?.y)) {
            localMinY = Math.min(localMinY, gb.min.y - groupWorldY);
          }
        }
      }
    }
    const correction = (runwaySurfaceY - groundY) - localMinY;
    if (!Number.isFinite(correction) || Math.abs(correction) < 1e-3) return;
    // Attached fans, gear and nav lights are calibrated against the unaligned
    // model, so move them together with the GLB scene.
    for (const child of (this.planeGroup?.children || [scene])) {
      child.position.y += correction;
    }
    if (typeof scene.updateMatrixWorld === 'function') scene.updateMatrixWorld(true);
  },

  // ATR 72 GLB(AT75.glb) 전용 후처리:
  // 1) alphaMode:BLEND로 exported된 불투명 재질을 불투명 DoubleSide로 교정 (나셀·동체 가시성 복구)
  // 2) lprop1..6 / rprop1..6을 각 허브 피벗으로 묶어 turbofans·propellerBlades·propellerDisks에 연결 (회전 + H 페더링)
  // 3) 어긋난 원본 FlightGear 기어 메쉬를 숨기고 실측 스폰슨·노즈 3점 랜딩기어를 부착해 활주로에 정확히 안착
  setupATR72GLBDetails(scene) {
    if (!scene || !this.planeGroup || typeof THREE === 'undefined') return;
    // AT75.glb의 조종면(elevator0/1, rudder, aileron, flap)은 기체 원점 기준 변환을 가지므로
    // GLBMovingPartsController가 임의로 rotation.x/y를 덮어써서 꼬리에서 분리되지 않도록 보호
    if (this.glbMovingPartsController && this.glbMovingPartsController.parts) {
      const p = this.glbMovingPartsController.parts;
      p.rudder = null;
      p.elevators = [];
      p.aileronL = null;
      p.aileronR = null;
      p.flaps = [];
    }
    this.propellerBlades = [];
    this.propellerDisks = [];
    const lBlades = [];
    const rBlades = [];
    const propDisks = [];
    const hideGears = [];

    scene.traverse((node) => {
      const name = String(node.name || '').toLowerCase();
      if (node.isMesh && node.material) {
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        mats.forEach((m) => {
          const isGlass = /glass|windshield|window/.test(name) || /glass|window/i.test(m.name || '');
          const isBlur = /propblur/.test(name);
          const isNav = /nav\d/.test(name);
          if (isBlur) {
            m.transparent = true;
            m.opacity = 0.20;
            m.depthWrite = false;
            m.side = THREE.DoubleSide;
          } else if (isGlass) {
            m.transparent = true;
            m.opacity = Math.min(0.62, m.opacity || 0.55);
            m.depthWrite = false;
          } else if (!isNav) {
            m.transparent = false;
            m.opacity = 1.0;
            m.depthWrite = true;
            m.side = THREE.DoubleSide;
          }
          m.needsUpdate = true;
        });
      }
      if (/^lprop[1-6]$/.test(name)) lBlades.push(node);
      else if (/^rprop[1-6]$/.test(name)) rBlades.push(node);
      else if (/^[lr]propblur$/.test(name)) propDisks.push(node);
      else if (/^(lgear|rgear|ngear)$/.test(name)) hideGears.push(node);
    });

    // 어긋난 원본 FlightGear 기어 노드는 숨김
    hideGears.forEach((g) => { g.visible = false; });

    // 프로펠러 블러 디스크 등록 (좌/우 사이드 태그 포함)
    propDisks.forEach((disk) => {
      const dn = String(disk.name || '').toLowerCase();
      disk.userData.side = dn.startsWith('r') ? 'R' : 'L';
      disk.userData.baseOpacity = 0.20;
      this.propellerDisks.push(disk);
    });

    // 좌/우 6엽 프로펠러 허브 피벗 생성 (정확히 각 propblur 디스크 중심에 정렬)
    const buildPropHub = (blades, blurDisk, label, side) => {
      if (!blades || blades.length === 0) return null;
      this.planeGroup.updateMatrixWorld(true);
      const centerWorld = new THREE.Vector3();
      const box = new THREE.Box3();
      if (blurDisk) {
        box.setFromObject(blurDisk);
      } else {
        blades.forEach((b) => box.expandByObject(b));
      }
      box.getCenter(centerWorld);

      const hub = new THREE.Group();
      hub.name = label;
      hub.userData.side = side;
      const localCenter = this.planeGroup.worldToLocal(centerWorld.clone());
      hub.position.copy(localCenter);
      this.planeGroup.add(hub);
      this.planeGroup.updateMatrixWorld(true);

      blades.forEach((b) => {
        if (typeof hub.attach === 'function') hub.attach(b);
        hub.updateMatrixWorld(true);
        // 허브 원점(0,0,0)에서 블레이드 중심을 향하는 방사형 스팬 축을 계산해 페더링 시에만 제자리에서 피치 회전
        const bBox = new THREE.Box3().setFromObject(b);
        const bCenterWorld = new THREE.Vector3();
        bBox.getCenter(bCenterWorld);
        const bCenterLocal = hub.worldToLocal(bCenterWorld.clone());
        const featherAxis = new THREE.Vector3(bCenterLocal.x, bCenterLocal.y, 0);
        if (featherAxis.lengthSq() > 1e-6) {
          featherAxis.normalize();
        } else {
          featherAxis.set(1, 0, 0);
        }
        b.userData.isGlbBlade = true;
        b.userData.side = side;
        b.userData.baseRotX = b.rotation.x;
        b.userData.baseRotY = b.rotation.y;
        b.userData.baseRotZ = b.rotation.z;
        b.userData.basePos = b.position.clone();
        b.userData.baseQuat = b.quaternion.clone();
        b.userData.featherAxis = featherAxis;
        this.propellerBlades.push(b);
      });
      return hub;
    };

    const lBlur = propDisks.find((d) => String(d.name || '').toLowerCase() === 'lpropblur') || null;
    const rBlur = propDisks.find((d) => String(d.name || '').toLowerCase() === 'rpropblur') || null;
    const lHub = buildPropHub(lBlades, lBlur, 'atr72LeftPropHub', 'L');
    const rHub = buildPropHub(rBlades, rBlur, 'atr72RightPropHub', 'R');
    this.turbofans = [];
    if (lHub) this.turbofans.push(lHub);
    if (rHub) this.turbofans.push(rHub);

    // 실측 ATR 72-600 3점 랜딩기어 부착 (노즈 2륜 + 스폰슨 좌/우 메인 2륜, 동체 중심 기준 좌우 대칭)
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.92, metalness: 0.05 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.35, metalness: 0.78 });
    const strutMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.42, metalness: 0.6 });

    this.planeGroup.updateMatrixWorld(true);
    const bodyBox = new THREE.Box3();
    scene.traverse((obj) => {
      if (!obj.isMesh || !obj.visible) return;
      const nm = String(obj.name || '').toLowerCase();
      if (/gear|prop/.test(nm)) return;
      bodyBox.expandByObject(obj);
    });
    const bodyCenterWorld = new THREE.Vector3();
    if (Number.isFinite(bodyBox.min.x) && Number.isFinite(bodyBox.max.x)) {
      bodyBox.getCenter(bodyCenterWorld);
    }
    const bodyCenterLocal = this.planeGroup.worldToLocal(bodyCenterWorld.clone());
    const bodyCenterX = Number.isFinite(bodyCenterLocal.x) ? bodyCenterLocal.x : 0;
    const fuselageBottomLocalY = Number.isFinite(bodyBox.min.y)
      ? this.planeGroup.worldToLocal(new THREE.Vector3(0, bodyBox.min.y, 0)).y
      : -1.4;
    const gearDrop = 1.25;
    const wheelY = fuselageBottomLocalY - gearDrop + 0.38;

    const addGearLeg = (gx, gz, isNose) => {
      const leg = new THREE.Group();
      leg.name = isNose ? 'atr72NoseGear' : (gx < bodyCenterX ? 'atr72LeftMainGear' : 'atr72RightMainGear');
      const bayY = fuselageBottomLocalY + 0.36;
      leg.position.set(gx, bayY, gz);

      // 수납 베이 도어 (동체 배면에 슬림하게 밀착, 기어 수납 시 함께 닫혀 숨겨짐)
      const doorMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.42, metalness: 0.25, side: THREE.DoubleSide });
      const doorW = isNose ? 0.32 : 0.42;
      const doorL = isNose ? 1.15 : 1.25;
      const doorLPivot = new THREE.Group();
      doorLPivot.position.set(-doorW * 0.06, 0.08, 0);
      const doorLMesh = new THREE.Mesh(new THREE.BoxGeometry(doorW, 0.035, doorL), doorMat);
      doorLMesh.position.set(-doorW / 2, 0, 0);
      doorLPivot.add(doorLMesh);
      leg.add(doorLPivot);

      const doorRPivot = new THREE.Group();
      doorRPivot.position.set(doorW * 0.06, 0.08, 0);
      const doorRMesh = new THREE.Mesh(new THREE.BoxGeometry(doorW, 0.035, doorL), doorMat);
      doorRMesh.position.set(doorW / 2, 0, 0);
      doorRPivot.add(doorRMesh);
      leg.add(doorRPivot);

      // 접이식 스트럿 피벗 (G 키로 -90° 스윙 수납/전개)
      const strutPivot = new THREE.Group();
      strutPivot.name = `${leg.name}StrutPivot`;
      const strutLen = gearDrop + 0.08;

      // 상부 메인 실린더 (화이트 도장) + 하부 올레오 크롬 피스톤
      const upperLen = strutLen * 0.62;
      const lowerLen = strutLen * 0.44;
      const upperStrut = new THREE.Mesh(
        new THREE.CylinderGeometry(isNose ? 0.085 : 0.115, isNose ? 0.08 : 0.105, upperLen, 12),
        strutMat
      );
      upperStrut.position.set(0, -upperLen / 2, 0);
      upperStrut.castShadow = true;
      strutPivot.add(upperStrut);

      const lowerPiston = new THREE.Mesh(
        new THREE.CylinderGeometry(isNose ? 0.055 : 0.075, isNose ? 0.055 : 0.075, lowerLen, 12),
        rimMat
      );
      lowerPiston.position.set(0, -upperLen - lowerLen * 0.42, 0);
      strutPivot.add(lowerPiston);

      // 시저스 토크 링크 (실제 여객기 유압 링크 형상)
      const linkTop = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.24, 0.06), rimMat);
      linkTop.position.set(0, -upperLen + 0.04, isNose ? 0.13 : -0.15);
      linkTop.rotation.x = isNose ? 0.55 : -0.55;
      strutPivot.add(linkTop);
      const linkBot = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.24, 0.06), rimMat);
      linkBot.position.set(0, -upperLen - 0.14, isNose ? 0.13 : -0.15);
      linkBot.rotation.x = isNose ? -0.55 : 0.55;
      strutPivot.add(linkBot);

      // 대각선 드래그 브레이스 (측면/전방 지지대)
      const brace = new THREE.Mesh(
        new THREE.CylinderGeometry(0.028, 0.028, strutLen * 0.78, 8),
        strutMat
      );
      brace.position.set(0, -strutLen * 0.34, isNose ? 0.24 : -0.24);
      brace.rotation.x = isNose ? -0.42 : 0.42;
      strutPivot.add(brace);

      // 노즈 기어 전용 소형 착륙/택시등
      if (isNose) {
        const taxiLamp = new THREE.Mesh(
          new THREE.CircleGeometry(0.07, 10),
          new THREE.MeshBasicMaterial({ color: 0xfef9c3 })
        );
        taxiLamp.position.set(0, -upperLen * 0.55, -0.095);
        taxiLamp.rotation.y = Math.PI;
        strutPivot.add(taxiLamp);
      }

      // 듀얼 휠 어셈블리 (둥근 항공기 타이어 + 안으로 파인 어두운 합금 림 + 볼트 링)
      const axleGroup = new THREE.Group();
      axleGroup.position.set(0, wheelY - bayY, 0);
      const wheelRadius = isNose ? 0.29 : 0.41;
      const wheelWidth = isNose ? 0.20 : 0.28;
      const wheelOffset = isNose ? 0.19 : 0.31;

      const axle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.045, 0.045, wheelOffset * 2 + 0.04, 10),
        rimMat
      );
      axle.rotation.z = Math.PI / 2;
      axleGroup.add(axle);

      [-wheelOffset, wheelOffset].forEach((wx) => {
        if (typeof window !== 'undefined' && typeof window.createRealisticAircraftWheel === 'function') {
          const wheelGroup = window.createRealisticAircraftWheel(wheelRadius, wheelWidth, { name: isNose ? 'atr72NoseWheel' : 'atr72MainWheel' });
          wheelGroup.position.set(wx, 0, 0);
          axleGroup.add(wheelGroup);
          if (this.wheels) this.wheels.push(wheelGroup);
        } else {
          const tire = new THREE.Mesh(
            new THREE.CylinderGeometry(wheelRadius, wheelRadius, wheelWidth, 20),
            tireMat
          );
          tire.rotation.z = Math.PI / 2;
          tire.position.set(wx, 0, 0);
          tire.castShadow = true;
          axleGroup.add(tire);
          const hubCap = new THREE.Mesh(
            new THREE.CylinderGeometry(wheelRadius * 0.44, wheelRadius * 0.44, wheelWidth * 0.72, 12),
            rimMat
          );
          hubCap.rotation.z = Math.PI / 2;
          hubCap.position.set(wx, 0, 0);
          axleGroup.add(hubCap);
          if (this.wheels) this.wheels.push(tire);
        }
      });
      strutPivot.add(axleGroup);
      leg.add(strutPivot);

      // 초기 접힘/전개 상태 동기화 (UP이면 도어·스트럿 모두 깔끔하게 닫고 숨김)
      const isDown = this.gearExtended !== false;
      strutPivot.rotation.x = isDown ? 0 : -Math.PI / 2;
      strutPivot.visible = isDown;
      doorLPivot.visible = isDown;
      doorRPivot.visible = isDown;

      leg.userData = {
        strutPivot,
        doorL: doorLPivot,
        doorR: doorRPivot,
        isNose,
        hideDoorsWhenUp: true,
        localBottomY: bayY + (wheelY - bayY) - wheelRadius
      };

      if (isNose && this.controlSurfaces) {
        this.controlSurfaces.noseWheelGroup = axleGroup;
      }
      this.planeGroup.add(leg);
      if (Array.isArray(this.landingGears)) this.landingGears.push(leg);
      return leg;
    };

    // 기존 절차적 기어 참조 초기화 후 실제 동체 Z 범위 기준 대칭 3점 기어 장착
    // (노즈 기어: 기수 끝에서 전장의 ~18% 뒤 = 조종석 바로 아래, 메인 기어: ~54% = 스폰슨 중앙)
    const bodyMinZ = Number.isFinite(bodyBox.min.z)
      ? this.planeGroup.worldToLocal(new THREE.Vector3(0, 0, bodyBox.min.z)).z
      : -12.0;
    const bodyMaxZ = Number.isFinite(bodyBox.max.z)
      ? this.planeGroup.worldToLocal(new THREE.Vector3(0, 0, bodyBox.max.z)).z
      : 12.0;
    const zFront = Math.min(bodyMinZ, bodyMaxZ);
    const zBack = Math.max(bodyMinZ, bodyMaxZ);
    const bodyLen = Math.max(10, zBack - zFront);
    const noseGearZ = zFront + bodyLen * 0.18;
    const mainGearZ = zFront + bodyLen * 0.54;

    this.landingGears = [];
    this.wheels = [];
    addGearLeg(bodyCenterX, noseGearZ, true);
    addGearLeg(bodyCenterX - 1.95, mainGearZ, false);
    addGearLeg(bodyCenterX + 1.95, mainGearZ, false);
  },

  applyGLBScene(scene, fileName, animations, options) {
    if (!scene) return;
    const expectedLoadSeq = options && Number.isFinite(options.loadSeq) ? options.loadSeq : null;
    const expectedPlaneType = options && options.planeType ? options.planeType : null;
    if (expectedLoadSeq !== null && expectedLoadSeq !== this._aircraftLoadSeq) return;
    if (expectedPlaneType && expectedPlaneType !== this.currentPlaneType) return;

    if (!this.planeGroup) {
      this.planeGroup = new THREE.Group();
      this.scene.add(this.planeGroup);
    }

    // 기존 비행기 자식 오브젝트 및 이전 컨트롤러 정리
    this.clearMountedAircraft();

    const activePlaneType = expectedPlaneType || this.currentPlaneType;

    // ★ 헬리콥터: flight3d 디커플링 비주얼 모델 사용 (AircraftRegistry를 통해 스펙 주입)
    const heliCfg = typeof this.getHelicopterConfig === 'function' ? this.getHelicopterConfig(activePlaneType) : null;
    if (heliCfg && typeof window !== 'undefined' && typeof window.MD500 === 'function') {
      const f3d = globalThis.FlightSimCore || globalThis.Flight3dPhysics;
      const registry = this.aircraftRegistry || (typeof globalThis !== 'undefined' ? globalThis.DEFAULT_AIRCRAFT_REGISTRY : null);
      const heliSpecs = (registry && registry.resolveHelicopterSpecs(activePlaneType, f3d)) || f3d?.MD500_SPECS;
      const heli = new window.MD500({
        gltf: { scene, animations },
        config: heliCfg,
        specs: heliSpecs,
      });
      this._md500Visual = heli;
      this._mountedPlaneType = activePlaneType;
      this._aircraftModelPending = false;
      markFirstAircraftMounted();
      hideModelLoadingUI();
      this.planeGroup.add(heli.group);
      if (this.cameraMode === '1st') {
        heli.setCockpitMode(true);
      }
      const needsHeliPhysicsInit = !this._helicopterCore || this._flight3dPlaneType !== activePlaneType;
      if (needsHeliPhysicsInit && typeof this.resetFlight3dPhysics === 'function') {
        this.resetFlight3dPhysics();
      }
      const planeNameText = document.getElementById('plane-name-text');
      if (planeNameText && heliCfg.name) {
        planeNameText.textContent = `${heliCfg.name} 헬리콥터`;
      }
      return;
    }

    // ★ 실물 스케일 정규화 및 기우뚱 방지 중심점 정렬 (GLBMovingPartsController 공유 메서드)
    GLBMovingPartsController.normalizeAircraftScene(scene, activePlaneType, { isViewer: false });

    // PBR 머티리얼 최적화 및 창문/데칼 z-fighting 방지
    scene.traverse((node) => {
      if (node.isMesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        if (node.material) {
          const mats = Array.isArray(node.material) ? node.material : [node.material];
          mats.forEach((m) => {
            m.roughness = Math.max(0.15, Math.min(0.35, m.roughness || 0.28));
            m.metalness = Math.min(0.85, m.metalness || 0.25);
            m.side = THREE.DoubleSide;
            const nameLower = (m.name || '').toLowerCase();
            const isWindowOrDecal = /window|glass|cockpit|windshield|decal|strip/i.test(nameLower) ||
              /Material\.(005|007|008|010|016|027|051|052)$/i.test(m.name || '');
            if (isWindowOrDecal) {
              m.polygonOffset = true;
              m.polygonOffsetFactor = -2.0;
              m.polygonOffsetUnits = -4.0;
            }
            if (m.transparent) m.depthWrite = true;
            if (m.transmission > 0) m.transmission = 0;
            m.needsUpdate = true;
          });
        }
      }
    });
    // 선택한 항공사 스킨을 GLB 외피/ACCENT 머티리얼에 적용
    if (typeof this.applyAirlineSkin === 'function') {
      this.applyAirlineSkin(scene);
    }

    this.customGLBModel = scene;
    this._mountedPlaneType = activePlaneType;
    this._aircraftModelPending = false;
    markFirstAircraftMounted();
    hideModelLoadingUI();
    this.planeGroup.add(scene);
    this.planeGroup.updateMatrixWorld(true);

    // ★ 통합 무빙 파츠 컨트롤러 장착 (제어평면 셰이더, 기어 수납/전개, 터보팬 팬 회전)
    this.glbMovingPartsController = new GLBMovingPartsController({
      scene: scene,
      planeType: activePlaneType,
      planeGroup: this.planeGroup,
      demoLoop: false,
      animations: animations
    });

    // 하위 호환성 프로퍼티 매핑
    this.glbMovingParts = this.glbMovingPartsController.parts;
    this.glbShaderUniforms = this.glbMovingPartsController.shaderUniforms;
    this.glbGearNodes = this.glbMovingPartsController.gearNodes;
    this.glbGearMaterials = this.glbMovingPartsController.gearMaterials;
    this.landingGears = this.glbMovingPartsController.landingGears;
    this.turbofans = this.glbMovingPartsController.fans;
    this.glbMixer = this.glbMovingPartsController.mixer;
    this.glbGearAction = this.glbMovingPartsController.gearAction;
    this.glbGearDuration = this.glbMovingPartsController.gearDuration;

    // 초기 기어 상태 동기화
    this.glbMovingPartsController.setGearProgress(
      (this.gearExtended === false) ? 0.0 : 1.0,
      this.gearPhase || (this.gearExtended === false ? 'UP' : 'DOWN')
    );

    if (typeof this.attachAircraftNavLights === 'function') {
      this.attachAircraftNavLights(this.currentPlaneType || 'dc10');
    }

    if (typeof this.attachGLBMovingParts === 'function') {
      this.attachGLBMovingParts(this.currentPlaneType || 'a320');
    }

    this.setupGLBControlSurfaceShaders(scene, this.currentPlaneType);
    if ((this.currentPlaneType || '').toLowerCase() === 'atr72') {
      this.setupATR72GLBDetails(scene);
    }
    this.alignGLBToRunway(scene);

    this.planeGroup.updateMatrixWorld(true);
    const fanExhaustPoints = [];
    const allFans = (this.glbMovingPartsController.fans || []).concat(this.glbMovingPartsController.parts.fans || []);
    if (allFans.length > 0) {
      const nozzleOffset = new THREE.Vector3(0, 0, 3.2);
      for (const fan of allFans) {
        if (typeof fan.getWorldPosition !== 'function') continue;
        const worldPos = fan.getWorldPosition(new THREE.Vector3());
        const localPos = this.planeGroup.worldToLocal(worldPos).add(nozzleOffset);
        fanExhaustPoints.push(localPos);
      }
      fanExhaustPoints.sort((a, b) => a.x - b.x);
    }

    if (fanExhaustPoints.length > 0) {
      this.engineExhaustPoints = fanExhaustPoints;
    } else {
      const fallbackByType = {
        a320: [[-5.72, -2.27, 2.98], [5.72, -2.27, 2.98]],
        a350: [[-10.57, 1.22, 2.53], [10.57, 1.22, 2.53]],
        b747: [[-20.03, -6.04, 6.50], [-11.52, -6.04, 2.50], [11.52, -6.04, 2.50], [20.03, -6.04, 6.50]],
        dc10: [[-8.21, -3.30, 3.50], [0, 4.25, 24.50], [8.21, -3.30, 3.50]],
        md80: [[-2.40, -1.74, 14.80], [2.40, -1.74, 14.80]],
        concorde: [[-4.30, -3.40, 14.90], [4.30, -3.40, 14.90]],
        amphibian: [[-2.58, -1.41, 0.50], [2.58, -1.41, 0.50]],
        ancestor: [[0.8, 1.2, 0.6]]
      };
      const coords = fallbackByType[this.currentPlaneType] || fallbackByType.a320;
      this.engineExhaustPoints = coords.map(([x, y, z]) => new THREE.Vector3(x, y, z));
    }

    const cleanName = fileName.replace(/\.[^/.]+$/, "");
    const planeNameText = document.getElementById('plane-name-text');
    if (planeNameText) {
      planeNameText.textContent = cleanName.slice(0, 12);
    }

    this.showPopup(`🎉 GLB 3D 기체 [${cleanName}] 장착 완료!`);
  },

  setupGLBControlSurfaceShaders(scene, planeType) {
    if (this.glbMovingPartsController && this.glbMovingPartsController.shaderUniforms) {
      this.glbShaderUniforms = this.glbMovingPartsController.shaderUniforms;
    }
  },

  applyGLBBackground(scene, fileName) {
    if (!scene) return;
    const box = new THREE.Box3().setFromObject(scene);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    const scale = 1200.0 / (maxDim || 1.0);
    scene.scale.set(scale, scale, scale);
    scene.position.set(-center.x * scale, 0.5, -center.z * scale - 6000);
    scene.traverse((node) => {
      if (node.isMesh) node.receiveShadow = true;
    });
    this.scene.add(scene);
    this.showPopup(`🌍 커스텀 배경 GLB [${fileName}] 맵이 장착되었습니다!`);
  },

  loadGLBPreset(type) {
    if (window.closeGLBMenu) window.closeGLBMenu();
    type = type || this.currentPlaneType || 'a320';
    this.currentPlaneType = type;
    globalThis.CockpitPov?.applySavedToGame(this, type);
    this.groundY = (type === 'ancestor') ? 1.65 : 6.84;

    const loadSeq = (this._aircraftLoadSeq = (this._aircraftLoadSeq || 0) + 1);
    const switchingType = this._mountedPlaneType !== type;
    if (switchingType) {
      this.clearMountedAircraft();
      this._aircraftModelPending = true;
    }

    const names = {
      dc10: 'DC-10 삼발기',
      md80: 'MD-80 쌍발기',
      a320: 'A320 제트기',
      a320_detailed: 'A320-200 실물 고정밀',
      a320_simplified: 'A320-200 경량 최적화',
      b737_200: 'B737-200 그래블킷',
      b737_max8: 'B737 MAX 8',
      a350: 'A350-900 XWB',
      b747: 'B747-400 점보',
      concorde: '콩코드 초음속기',
      amphibian: 'CL-215 수륙양용기',
      atr72: 'ATR 72-600 터보프롭',
      ancestor: '1903 조상 비행기',
      md500: 'MD 500 헬리콥터'
    };
    const planeName = names[type] || type.toUpperCase();

    // UI 버튼 상태 갱신
    document.querySelectorAll('.plane-choice-btn').forEach(btn => btn.classList.remove('active'));
    const activeBtn = document.getElementById(`select-${type}`);
    if (activeBtn) activeBtn.classList.add('active');
    const planeNameText = document.getElementById('plane-name-text');
    if (planeNameText) planeNameText.textContent = planeName;
    if (typeof this.updatePropFeatherUI === 'function') this.updatePropFeatherUI();

    // 캐시된 버퍼가 있으면 즉시 바이너리 파싱 & 장착
    const showProgress = Boolean(
      this.isPlaying
      || (this.overlay && this.overlay.classList && typeof this.overlay.classList.contains === 'function' && this.overlay.classList.contains('hidden'))
    );
    this.glbBuffers = this.glbBuffers || {};
    this.unpackGLBBundle(type);
    if (this.glbBuffers[type]) {
      this.loadGLBFile(this.glbBuffers[type], `${type.toUpperCase()}.glb`, 'plane', {
        loadSeq,
        planeType: type,
        showProgress: showProgress && switchingType,
        displayName: planeName
      });
      this.showPopup(`✈️ [${planeName}] 100% 바이너리 GLB 모델 장착!`);
      return;
    }

    if (showProgress) {
      updateModelLoadingUI({
        label: `${planeName} 모델 불러오는 중...`,
        indeterminate: true,
        detail: '모델 다운로드 준비 중...'
      });
    }

    const isHeli = typeof this.isHelicopterPlane === 'function'
      ? this.isHelicopterPlane(type)
      : (type === 'md500');

    const handleDownloadProgress = showProgress
      ? (info) => {
          if (loadSeq !== this._aircraftLoadSeq || type !== this.currentPlaneType) return;
          if (info && Number.isFinite(info.ratio)) {
            updateModelLoadingUI({
              label: `${planeName} 다운로드 중...`,
              progress: Math.min(0.88, info.ratio * 0.88),
              detail: `${formatModelByteSize(info.loaded)} / ${formatModelByteSize(info.total)}`
            });
          } else if (info && info.loaded > 0) {
            updateModelLoadingUI({
              label: `${planeName} 다운로드 중...`,
              indeterminate: true,
              detail: `${formatModelByteSize(info.loaded)} 수신됨`
            });
          }
        }
      : null;

    this.fetchAircraftGLBBuffer(type, handleDownloadProgress).then((buffer) => {
      if (loadSeq !== this._aircraftLoadSeq || type !== this.currentPlaneType) return;
      if (buffer) {
        this.loadGLBFile(buffer, `${type.toUpperCase()}.glb`, 'plane', {
          loadSeq,
          planeType: type,
          showProgress,
          displayName: planeName
        });
        this.showPopup(`✈️ [${planeName}] 100% 바이너리 GLB 모델 로드 완료!`);
        return;
      }
      if (!isHeli && typeof this.buildProceduralAircraft === 'function') {
        this.buildProceduralAircraft(type);
        this.showPopup(`✈️ [${planeName}] 3D 비행기로 전환되었습니다!`);
        return;
      }
      this._aircraftModelPending = false;
      hideModelLoadingUI();
      if (typeof this.showPopup === 'function') {
        this.showPopup(`⚠️ [${planeName}] 3D 모델 파일을 불러오지 못했습니다.`);
      }
    });
  },

  exportCurrentPlaneToGLB() {
    if (window.closeGLBMenu) window.closeGLBMenu();
    if (typeof THREE.GLTFExporter === 'undefined') {
      this.showPopup('⚠️ GLTFExporter 모듈을 사용할 수 없습니다.');
      return;
    }
    const exporter = new THREE.GLTFExporter();
    exporter.parse(
      this.planeGroup,
      (result) => {
        this.downloadGLBBuffer(result, `airplane_${this.currentPlaneType || 'model'}.glb`);
      },
      (err) => {
        console.error('Plane GLB export error:', err);
        this.showPopup('❌ 비행기 GLB 파일 추출 중 오류가 발생했습니다.');
      },
      { binary: true }
    );
  },

  exportAirportToGLB() {
    if (window.closeGLBMenu) window.closeGLBMenu();
    if (typeof THREE.GLTFExporter === 'undefined') {
      this.showPopup('⚠️ GLTFExporter 모듈을 사용할 수 없습니다.');
      return;
    }
    const exporter = new THREE.GLTFExporter();
    exporter.parse(
      this.airportGroup,
      (result) => {
        this.downloadGLBBuffer(result, `departure_airport_36L.glb`);
      },
      (err) => {
        console.error('Airport GLB export error:', err);
        this.showPopup('❌ 출발 공항 GLB 추출 중 오류가 발생했습니다.');
      },
      { binary: true }
    );
  },

  exportIncheonAirportToGLB() {
    if (window.closeGLBMenu) window.closeGLBMenu();
    if (typeof THREE.GLTFExporter === 'undefined') {
      this.showPopup('⚠️ GLTFExporter 모듈을 사용할 수 없습니다.');
      return;
    }
    const exporter = new THREE.GLTFExporter();
    exporter.parse(
      this.incheonAirportGroup,
      (result) => {
        this.downloadGLBBuffer(result, `incheon_airport_hub.glb`);
      },
      (err) => {
        console.error('Incheon Airport GLB export error:', err);
        this.showPopup('❌ 인천공항 허브 GLB 추출 중 오류가 발생했습니다.');
      },
      { binary: true }
    );
  },

  exportTerrainToGLB() {
    if (window.closeGLBMenu) window.closeGLBMenu();
    if (typeof THREE.GLTFExporter === 'undefined') {
      this.showPopup('⚠️ GLTFExporter 모듈을 사용할 수 없습니다.');
      return;
    }
    const natureGroup = new THREE.Group();
    if (this.mountainsGroup) natureGroup.add(this.mountainsGroup.clone());
    if (this.islandsGroup) natureGroup.add(this.islandsGroup.clone());
    if (this.shipsGroup) natureGroup.add(this.shipsGroup.clone());

    const exporter = new THREE.GLTFExporter();
    exporter.parse(
      natureGroup,
      (result) => {
        this.downloadGLBBuffer(result, `continental_terrain_and_nature.glb`);
      },
      (err) => {
        console.error('Terrain GLB export error:', err);
        this.showPopup('❌ 지형·산맥 GLB 추출 중 오류가 발생했습니다.');
      },
      { binary: true }
    );
  },

  exportCityBeachToGLB() {
    if (window.closeGLBMenu) window.closeGLBMenu();
    if (typeof THREE.GLTFExporter === 'undefined') {
      this.showPopup('⚠️ GLTFExporter 모듈을 사용할 수 없습니다.');
      return;
    }
    const exporter = new THREE.GLTFExporter();
    exporter.parse(
      this.cityGroup,
      (result) => {
        this.downloadGLBBuffer(result, `haeundae_beach_city_background.glb`);
      },
      (err) => {
        console.error('City/Beach GLB export error:', err);
        this.showPopup('❌ 해운대·도시 배경 GLB 추출 중 오류가 발생했습니다.');
      },
      { binary: true }
    );
  },

  exportFullWorldToGLB() {
    if (window.closeGLBMenu) window.closeGLBMenu();
    if (typeof THREE.GLTFExporter === 'undefined') {
      this.showPopup('⚠️ GLTFExporter 모듈을 사용할 수 없습니다.');
      return;
    }
    const worldGroup = new THREE.Group();
    if (this.planeGroup) worldGroup.add(this.planeGroup.clone());
    if (this.airportGroup) worldGroup.add(this.airportGroup.clone());
    if (this.incheonAirportGroup) worldGroup.add(this.incheonAirportGroup.clone());
    if (this.mountainsGroup) worldGroup.add(this.mountainsGroup.clone());
    if (this.islandsGroup) worldGroup.add(this.islandsGroup.clone());
    if (this.shipsGroup) worldGroup.add(this.shipsGroup.clone());
    if (this.cityGroup) worldGroup.add(this.cityGroup.clone());

    const exporter = new THREE.GLTFExporter();
    exporter.parse(
      worldGroup,
      (result) => {
        this.downloadGLBBuffer(result, `full_airplane_and_world.glb`);
      },
      (err) => {
        console.error('World GLB export error:', err);
        this.showPopup('❌ 전체 월드 GLB 추출 중 오류가 발생했습니다.');
      },
      { binary: true }
    );
  },

  downloadGLBBuffer(buffer, filename) {
    try {
      const blob = new Blob([buffer], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.showPopup(`💾 [${filename}] 다운로드가 시작되었습니다!`);
    } catch (e) {
      console.error('Download error:', e);
    }
  },

  reloadGLBPlane() {
    if (window.closeGLBMenu) window.closeGLBMenu();
    this.convertAllToGLBPipeline();
    this.showPopup('🔄 비행기 및 공항/해운대 배경이 GLB 모드로 즉시 재생성되었습니다!');
  }

  });
})();

