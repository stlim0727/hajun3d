/**
 * Sky Jet Explorer 3D - Core Game Engine
 * Manages main loop, class definition, Three.js instance, and core properties.
 */

const fixedStepTimingMap = new WeakMap();

function getFixedStepTiming(game) {
  let state = fixedStepTimingMap.get(game);
  if (!state && typeof globalThis !== 'undefined' && globalThis.PhysicsTiming) {
    const { FixedStepClock, RenderPose } = globalThis.PhysicsTiming;
    state = {
      clock: new FixedStepClock({ fixedDt: 1 / 120, maxFrameDelta: 0.05, maxSubsteps: 8 }),
      renderPose: new RenderPose(),
    };
    fixedStepTimingMap.set(game, state);
  }
  return state || null;
}

function stepFixedActiveFlightPhysics(game, dt) {
  const timing = getFixedStepTiming(game);
  if (!timing || !game.planeGroup) {
    if (game.currentEmergency) game.updateEmergency(dt);
    game.updateFlightPhysics(dt);
    return;
  }
  if (timing.renderPose.initialized) {
    timing.renderPose.restoreAuthoritative(game.planeGroup);
  } else {
    timing.renderPose.reset(game.planeGroup.position, game.planeGroup.quaternion);
  }
  const { steps, alpha } = timing.clock.advance(dt, (fixedDt) => {
    timing.renderPose.capturePrevious(game.planeGroup.position, game.planeGroup.quaternion);
    if (game.currentEmergency) game.updateEmergency(fixedDt);
    game.updateFlightPhysics(fixedDt);
    timing.renderPose.captureAuthoritative(game.planeGroup.position, game.planeGroup.quaternion);
  });
  if (steps > 0) {
    timing.renderPose.applyInterpolated(game.planeGroup, alpha);
  }
}

function bindDomainEventSubscribers(game) {
  if (!game?.eventBus) return;
  game.eventBus.on('flight:liftoff', ({ aircraftName }) => {
    if (game.phaseDisplay) game.phaseDisplay.textContent = '상승 및 순항 비행';
    game.score += 500;
    game.triggerPassengerReaction?.('takeoff');
    game.showPopup?.(`🛫 Rotate! ${aircraftName || '항공기'} 이륙! G 키를 눌러 기어를 접으세요.`);
  });
  game.eventBus.on('flight:touchdown', ({ outcome, atDestination }) => {
    game.playTouchdownScreech?.();
    game.triggerPassengerReaction?.('touchdown');
    game.updateSpoilerUI?.();
    if (outcome?.scoreDelta) game.score += outcome.scoreDelta;
    if (outcome?.popup) game.showPopup?.(outcome.popup);
    if (atDestination) {
      if (game.phaseDisplay) game.phaseDisplay.textContent = '대륙 육지 공항 착륙 성공 (게이트 1번으로 주행)';
      game.score += 1500;
    }
  });
  game.eventBus.on('flight:rotorStrike', ({ strike }) => {
    game._md500Visual?.triggerCrashVisuals?.(strike);
    game.showPopup?.(`💥 로터 지상 충돌 (${strike.type}): ${strike.reason}`);
  });
}

function shouldEnableNadirProbe(game) {
  const planePos = game.planeGroup?.position;
  if (!planePos || game.isDestroyed) return false;
  const groundRefY = globalThis.GroundSurface
    ? globalThis.GroundSurface.resolveSurface(game, planePos.x, planePos.z).worldY
    : (game.groundY || 0);
  return (planePos.y - groundRefY) < 1500;
}

const LOBBY_RENDER_TICKS = new WeakMap();
const SKY_ENV_CACHE = new WeakMap();

function getOrCreateSkyEnvMap(renderer, hex) {
  if (!renderer || typeof THREE === 'undefined' || typeof THREE.PMREMGenerator !== 'function') return null;
  let byHex = SKY_ENV_CACHE.get(renderer);
  if (!byHex) {
    byHex = new Map();
    SKY_ENV_CACHE.set(renderer, byHex);
  }
  if (byHex.has(hex)) return byHex.get(hex);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const skyScene = new THREE.Scene();
  const skyGeo = new THREE.SphereGeometry(500, 32, 15);
  const skyMat = new THREE.MeshBasicMaterial({ color: hex, side: THREE.BackSide });
  skyScene.add(new THREE.Mesh(skyGeo, skyMat));
  const tex = pmrem.fromScene(skyScene, 0, 0.1, 1000, { size: 256 }).texture;
  skyGeo.dispose();
  skyMat.dispose();
  pmrem.dispose();
  byHex.set(hex, tex);
  return tex;
}

if (typeof globalThis !== 'undefined') {
  globalThis.__getOrCreateSkyEnvMap = getOrCreateSkyEnvMap;
}

function isLobbyCoveringViewport(game) {
  if (!game || game.isPlaying || game.isFixed || game.isDestroyed) return false;
  const flow = typeof window !== 'undefined' ? window.ScreenFlow : null;
  return Boolean(flow && flow.current === 'lobby');
}

function shouldRenderFrameInLobby(game) {
  const tick = (LOBBY_RENDER_TICKS.get(game) || 0) + 1;
  LOBBY_RENDER_TICKS.set(game, tick);
  return tick <= 6 || (tick % 4 === 0);
}

function updateWorldAndRenderFrame(game, dt, now) {
  const lobbyCovering = isLobbyCoveringViewport(game);
  if (game.geoLayer && !lobbyCovering) {
    game.geoLayer.update({ enableNadirProbe: shouldEnableNadirProbe(game) });
    game.applyGeoTilesFlattenZones();
    game.syncGeoTerrainFallbackVisibility(false);
    const bootPerfGeo = typeof globalThis !== 'undefined' ? globalThis.__HAJUN_BOOT_PERF__ : null;
    if (bootPerfGeo && bootPerfGeo.marks && bootPerfGeo.marks.firstGeoTileVisibleMs == null) {
      if ((game.geoLayer.stats?.tiles || 0) > 0) bootPerfGeo.mark?.('firstGeoTileVisibleMs');
    }
  }
  if (game.terrainProvider && game.planeGroup && !lobbyCovering) {
    game.terrainProvider.update(game.planeGroup.position);
  }
  if (window.LandmarkPins && typeof window.LandmarkPins.update === 'function') {
    window.LandmarkPins.update();
  }
  if (!lobbyCovering && window.LiveTraffic && typeof window.LiveTraffic.update === 'function') {
    window.LiveTraffic.update(dt);
  }
  if (lobbyCovering && !shouldRenderFrameInLobby(game)) return;
  const bootPerfFrame = typeof globalThis !== 'undefined' ? globalThis.__HAJUN_BOOT_PERF__ : null;
  const captureFrame = Boolean(bootPerfFrame && Array.isArray(bootPerfFrame.firstFramesMs) && bootPerfFrame.firstFramesMs.length < 12);
  const renderStart = captureFrame ? performance.now() : 0;
  game.renderer.render(game.scene, game.camera);
  if (captureFrame) {
    bootPerfFrame.recordFrame?.(performance.now() - now, performance.now() - renderStart);
  }
}

function measureBootStage(name, fn) {
  const perf = typeof globalThis !== 'undefined' ? globalThis.__HAJUN_BOOT_PERF__ : null;
  if (!perf || typeof performance === 'undefined' || typeof performance.now !== 'function') {
    return fn();
  }
  const t0 = performance.now();
  try {
    return fn();
  } finally {
    perf.stage?.(name, performance.now() - t0);
  }
}

function stepInactiveOrDestroyedFrame(game, dt) {
  if (!game.isDestroyed) {
    game.updateLandingGearAnimation(dt);
  } else {
    if (!game.screenPaused) game.updateCameraFromPhysics?.(0, dt);
    game._md500Visual?.updateRotorDebris?.(dt);
  }
  game.updateDebrisPhysics(dt);
  game.updateParticles(dt);
}

class AirplaneGame {
  constructor(deps = {}) {
    this.container = document.getElementById('game-container');
    this.aircraftRegistry = deps.aircraftRegistry || (typeof globalThis !== 'undefined' ? globalThis.DEFAULT_AIRCRAFT_REGISTRY : null);
    this.eventBus = deps.eventBus || (typeof globalThis !== 'undefined' && typeof globalThis.DomainEventBus === 'function'
      ? new globalThis.DomainEventBus()
      : null);

    // 비행기 기본 기종 ('a320' 현대 최신 제트 여객기)
    this.currentPlaneType = 'a320';
    this._aircraftLoadSeq = 0;
    this._mountedPlaneType = null;
    this._aircraftModelPending = false;

    // 운항 상태 (FLIGHT PHASES)
    this.flightPhase = 'BOARDING'; // BOARDING, TAXI_OUT, TAKEOFF_RUN, CLIMB_CRUISE, APPROACH, TOUCHDOWN, TAXI_IN
    this.passengers = this.aircraftRegistry?.getPassengerCapacity?.(this.currentPlaneType) ?? 180;
    this.score = 0;
    this.startTime = 0;
    this.isPlaying = false;
    this.screenPaused = false;
    this.cameraMode = '3rd';
    this.cameraState = {
      chaseYaw: 0,
      chasePitch: 0,
      chasePos: new THREE.Vector3(),
      chaseTarget: new THREE.Vector3(),
      chaseTargetInitialized: false,
      lookYaw: 0,
      lookPitch: -0.06,
      cockpitOffsetX: 0,
      cockpitOffsetY: 0,
      cockpitOffsetZ: 0,
      headGForceOffset: 0,
      touchJoltOffset: 0,
      wasOnGround: true,
      wingLookYaw: 0,
      wingLookPitch: 0,
      gearLookYaw: 0,
      gearLookPitch: 0,
      droneOrbitAngle: 1.8,
      droneOrbitSpeed: 0.28,
      dronePitch: 0.28,
      dronePos: new THREE.Vector3(),
      droneInitialized: false,
      flybyPos: new THREE.Vector3(),
      flybySet: false,
      flybyRegime: null,
      crashOverviewActive: false,
      crashCenter: new THREE.Vector3(),
      crashCamPos: new THREE.Vector3(),
      crashOrbitAngle: 0.75,
      crashElapsed: 0,
      isDraggingLook: false,
      dragPointerId: null,
      dragLastX: 0,
      dragLastY: 0
    };
    this.soundEnabled = true;

    // 기체 내구도 및 파손 상태 (Damage System)
    this.hullIntegrity = 100;
    this.isDestroyed = false;
    this.isNoseDented = false;
    this.isGearCollapsed = false;
    this.isBellySliding = false;
    this.gearDamageState = { nose: 'normal', mainLeft: 'normal', mainRight: 'normal' };
    this.partDamage = {
      nose: 'normal',
      belly: 'normal',
      tail: 'normal',
      wingL: 'normal',
      wingR: 'normal',
      engineL: 'normal',
      engineR: 'normal'
    };
    this.isWaterLanding = false; // 바다 비상착수 수면 활주/부유 상태
    this.waterBobPhase = 0.0;
    this.hasTakeoffTailstrike = false; // 이륙 중 테일스트라이크 발생 여부
    this.tailFinDetached = false;      // 고고도 압력 격벽 파열로 수직꼬리날개 이탈 여부
    this.tailBulkheadTriggerAltM = 1600;
    this._detachedTailNodes = [];

    // 비행 물리 및 항공역학 변수 (True 3D Vector Newtonian & Aerodynamic Mechanics)
    this.speed = 0.0;            // 전진 속도 단위 (1.0 = ~280 km/h)
    this.groundSpeed = 0.0;      // 지상 활주 속도 (m/s)
    this.throttle = 0.0;         // 스로틀 레버 (0.0 ~ 1.0)
    this.n1 = 20.0;              // 터보팬 엔진 N1 회전수 (%) - Idle 20% ~ Full TOGA 100% (관성 스풀업 지연 적용)
    this.targetN1 = 20.0;
    this.velocity = new THREE.Vector3(0, 0, 0);     // 3차원 물리 속도 벡터 (m/s)
    this.acceleration = new THREE.Vector3(0, 0, 0); // 3차원 알짜 가속도 벡터 (m/s²)
    this.aoa = 0.0;              // 받음각 (Angle of Attack, rad)
    this.sideslip = 0.0;         // 미끄러짐각 (Sideslip, rad)
    this.currentG = 1.0;         // 기체 작용 하중 배수 (Load Factor, G)
    this.flaps = ['UP', '1', '2', 'FULL']; // 고양력 플랩 단계
    this.flapIndex = 0;          // 0: UP, 1: 1, 2: 2, 3: FULL
    this.spoilerExtended = false;// 비행 스포일러 / 스피드브레이크 (EXT / RET)
    this.reverseThrustActive = false; // 엔진 역추진 장치 (REV)
    this.groundSpoilersActive = false;// 터치다운 시 자동 전개 지상 스포일러
    this.pitch = 0.0;            // 피치 각도 (라디안)
    this.roll = 0.0;             // 롤 각도 (라디안)
    this.yaw = 0.0;              // 요 각도 (라디안)
    this.verticalSpeed = 0.0;    // 수직 상승/하강 속도 (m/s)
    this.prevY = 6.84;
    this.isOnGround = true;      // 지상 접지 여부
    this.groundY = 6.84;         // 지상 고도 (활주로 Y=2.12에 타이어 접지)
    this.gearExtended = true;    // 기어 다운 여부
    this.gearPhase = 'DOWN';     // 기어 동작 상태 ('DOWN' | 'EXTENDING' | 'RETRACTING' | 'UP' | 'COLLAPSED')
    this.gearPhaseTimer = 0.0;   // 기어 개폐 시퀀스 경과 시간(s)
    this.gearPhaseDuration = 2.4;// 기어 개폐 시퀀스 풀 타임(s: 도어열림 0.7s + 기어회전 1.0s + 도어닫힘 0.7s)
    this.screenShake = 0.0;      // 화면 흔들림 강도

    // 실속 및 GPWS 경보 시스템 (Stall & EGPWS Warning System)
    this.isStalling = false;
    this.stallSeverity = 0.0;
    this.gpwsState = null;
    this.lastSpokenPhrase = null;
    this.lastSpokenTime = 0;
    this.lastWhoopTime = 0;
    this.lastChimeTime = 0;
    this.lastStickShakerTime = 0;

    // 입력 상태
    this.keys = {
      up: false,          // ↑: 기수 하강 (Pitch Down)
      down: false,        // ↓: 기수 상승 (Pitch Up)
      left: false,        // A / ←: 좌측 롤/조향
      right: false,       // D / →: 우측 롤/조향
      fastForward: false, // W: 가속
      brake: false,       // S: 감속 / 역추진
      rudderLeft: false,  // ,: 좌 안티토크 페달
      rudderRight: false  // .: 우 안티토크 페달
    };

    // 모바일 조이스틱 & 터치 제어 상태
    this.joystickData = { x: 0, y: 0, active: false, rawX: 0, rawY: 0 };
    this.smoothedTouchStick = { x: 0, y: 0 };
    this.isTouchStickReleasing = false;
    this.isTouchRudderReleasing = false;
    this.touchRudder = 0.0;

    // 기기 기울기(틸트 / 자이로 센서) 제어 상태 (Flight3d 표준: 737 감도 25°/30°)
    this.gyroEnabled = true;       // 기본 활성화 (기본 지원)
    this.gyroActive = false;
    this.gyroCalibration = null;   // { pitch, roll } 영점 기준각
    this.gyroNormPitch = 0.0;      // [-1.0, 1.0] (737 엘리베이터 기준 ±25° 트래블)
    this.gyroNormRoll = 0.0;       // [-1.0, 1.0] (737 에일러론 기준 ±30° 트래블)
    this.gyroScreen = { angle: 0, type: 'landscape' };
    this.stickNormPitch = 0.0;
    this.stickNormRoll = 0.0;
    this.isStickActive = false;
    this.stickCurrentX = 0;
    this.stickCurrentY = 0;
    this.stickRadius = 50;

    // HOTAS 1 & 비행 조이스틱 컨트롤러 상태 (Thrustmaster T.Flight HOTAS One / Airbus TCA FBW)
    this.hotasState = {
      connected: false,
      id: '',
      rawName: '',
      mode: 'tca_airbus', // 'tca_airbus' (사이드스틱: 롤/피치, 스크롤: 스로틀, 비틀기: 러더)
      pitch: 0,
      roll: 0,
      yaw: 0,
      throttle: 0,
      hasThrottleAxis: false,
      lastThrottleRaw: null,
      throttleAxisIndex: 2, // 기본: TCA 에어버스 사이드스틱 스크롤 슬라이더 = Axis 2
      rudderAxisIndex: 3,  // 기본: TCA 에어버스 사이드스틱 손잡이 좌우 비틀기 = Axis 3
      useTwistRudder: true,// 기본: 스틱 손잡이 좌우 비틀기 러더 활성화 (스마트 영점 & 데드존으로 쏠림 방지)
      invertThrottle: false,// 기본: 밀면 100%, 당기면 0% (정방향)
      rollCenter: 0,
      pitchCenter: 0,
      yawCenter: 0,
      calibrationFrames: 0,
      rawAxes: [],
      buttons: {},
      prevButtons: {}
    };
    this.hotasDeadzone = 0.065;
    this.hotasExpo = 1.25;

    // 가동 조종면 참조 (Ailerons, Elevators, Rudder, Nose Wheel)
    this.controlSurfaces = {
      leftAileron: null,
      rightAileron: null,
      leftElevator: null,
      rightElevator: null,
      rudder: null,
      noseWheelGroup: null
    };

    // 씬 객체 및 컬렉션
    this.landingGears = [];
    this.wheels = [];       // 활주로 굴림 바퀴
    this.turbofans = [];    // 제트 엔진 회전 터보팬 블레이드 그룹
    this.engineExhaustPoints = [];
    this.particles = [];
    this.debrisPieces = []; // 파쇄된 기체 잔해 조각들
    this.obstacles = [];    // 건물 등 충돌 박스
    this.papiLights = [];   // PAPI 진입각 지시등

    // 사운드 시스템
    this.audioCtx = null;
    this.jetNoiseSrc = null;
    this.jetNoiseFilter = null;
    this.jetNoiseGain = null;
    this.jetRumble = null;
    this.turbineWhine = null;
    this.gpwsSirenGain = null;

    // 속도감 및 동적 시각/오디오 효과 (Sense of Speed & Dynamic Camera Effects)
    this.speedEffectIntensity = this.loadSpeedEffectIntensity ? this.loadSpeedEffectIntensity() : 0.35;
    this.oceanTexture = null;
    this.speedVignetteEl = null;
    this.jetWindSrc = null;
    this.cockpitWindFilter = null;
    this.cockpitWindGain = null;

    // 비상 상황 시스템 (In-Flight Emergency System)
    this.currentEmergency = null; // 'engine_fire' | 'bird_strike' | 'windshear' | 'gear_failure'
    this.emergencyTimer = 0;
    this.emergencyPanel = null;
    this.emergencyBonusGiven = false;

    // 낮/밤 시간대 시스템 (Day / Night Cycle)
    this.timeOfDay = 'day'; // 'day' | 'night'
    this.ambientLight = null;
    this.hemiLight = null;
    this.sunLight = null;
    this.moonLight = null;
    this.stars = null;
    this.aircraftNavLights = [];
    this.beaconStrobes = [];
    this.cabinWindowMat = null;
    this.timeToggleBtn = null;
    this.timeModeText = null;

    // 프로시저럴 항공사 그래픽 텍스처 시스템 (Procedural Livery & Wing Graphics)
    this.fuselageCanvas = null;
    this.fuselageCtx = null;
    this.fuselageTexture = null;
    this.wingCanvas = null;
    this.wingCtx = null;
    this.wingTexture = null;

    // 대륙 도시, 도로, 움직이는 자동차 및 사람 시스템 (Living Continental City & Beach)
    this.cityGroup = null;
    this.movingVehicles = [];
    this.movingPedestrians = [];
    this.beachPeople = [];
    this.beachSwimmers = [];
    this.cityNightLights = [];

    // 인천공항 스타일 메가 허브 공항, 터미널 버스 및 주기 항공기 시스템
    this.incheonAirportGroup = null;
    this.jejuAirportGroup = null;
    this.aiAircraft = [];
    this.airportBuses = [];
    this.cruiseMultiplier = 1;

    // 엔진 상태 및 게이트 도착/탑승교 도킹 & 지상 요원 및 토잉카 시스템
    this.isEngineOff = false;
    this.isJetwayDocked = false;
    this.animatedJetways = [];
    this.marshallerCrew = [];
    this.movingGroundCrew = [];
    this.movingTugs = [];
    this.dockingTriggered = false;
    this.deplaningTriggered = false;
    this.activeDockingJetway = null;

    // 마이크 및 조종석 안내 방송(Captain PA) & 승객 반응 시스템
    this.micStream = null;
    this.micAudioContext = null;
    this.micAnalyser = null;
    this.micDataArray = null;
    this.isMicActive = false;
    this.speechRecognition = null;
    this.passengerReactionTimer = null;
    this.captainPAIndex = 0;

    const bootPerf = typeof globalThis !== 'undefined' ? globalThis.__HAJUN_BOOT_PERF__ : null;
    const ctorStart = (bootPerf && typeof performance !== 'undefined' && performance.now) ? performance.now() : null;
    bootPerf?.mark?.('constructorStartMs');
    this.restoreUserSettings();
    try {
      measureBootStage('initThreeMs', () => this.initThree());
      measureBootStage('initLightsMs', () => this.initLights());
      measureBootStage('initStarsMs', () => this.initStars());
      measureBootStage('initGLBSystemMs', () => this.initGLBSystem());
      measureBootStage('initEnvironmentsMs', () => this.initEnvironments());
      measureBootStage('applyGeodeticPlacementMs', () => {
        if (typeof this.applyGeodeticPlacement === 'function') this.applyGeodeticPlacement();
      });
      if (this.geoLayer) {
        ['terrainGroup', 'islandsGroup', 'mountainsGroup', 'treesGroup'].forEach(name => {
          if (this[name]) this[name].visible = false;
        });
      }
    } catch (e) {
      console.error('Scene init error:', e);
    }

    try {
      measureBootStage('initUIMs', () => this.initUI());
      measureBootStage('setupEventsMs', () => this.setupEvents());
    } catch (e) {
      console.error('UI/Events init error:', e);
    }

    try {
      measureBootStage('buildAircraftMs', () => this.buildAircraft(this.currentPlaneType));
    } catch (e) {
      console.error('Aircraft build error:', e);
    }
    try {
      if (this.timeOfDay === 'night' && typeof this.setTimeOfDay === 'function') {
        this.setTimeOfDay('night', { announce: false });
      }
    } catch (e) {
      console.error('Restore night mode error:', e);
    }

    try {
      measureBootStage('initAuxMs', () => {
        this.initSpeedEffects();
        this.initAudio();
        this.initHOTAS();
        bindDomainEventSubscribers(this);
      });
    } catch (e) {
      console.error('Audio/SpeedFX/HOTAS init error:', e);
    }

    if (ctorStart !== null) {
      bootPerf.stage?.('constructorTotalMs', performance.now() - ctorStart);
      bootPerf.mark?.('constructorEndMs');
    }
    this.lastTime = performance.now();
    this.animate = this.animate.bind(this);
    requestAnimationFrame(this.animate);
  }

  restoreUserSettings() {
    try {
      if (typeof localStorage === 'undefined') return;
      const savedSound = localStorage.getItem('hajun3d_sound_enabled');
      if (savedSound !== null) this.soundEnabled = savedSound === 'true';
      const savedTime = localStorage.getItem('hajun3d_time_of_day');
      if (savedTime === 'day' || savedTime === 'night') this.timeOfDay = savedTime;
      const savedPlane = localStorage.getItem('hajun3d_plane_type');
      const allowedPlanes = [
        'dc10', 'md80', 'a320', 'a320_detailed', 'a320_simplified',
        'b737_200', 'b737_max8', 'a350', 'b747', 'concorde',
        'amphibian', 'atr72', 'ancestor', 'md500'
      ];
      if (savedPlane && allowedPlanes.includes(savedPlane)) {
        this.currentPlaneType = savedPlane;
      }
      this.passengers = this.aircraftRegistry?.getPassengerCapacity?.(this.currentPlaneType) ?? 180;
      globalThis.CockpitPov?.applySavedToGame(this, this.currentPlaneType);
    } catch (_) {
      // Storage may be unavailable in restricted WebView contexts.
    }
  }

  persistSoundEnabled() {
    this.saveUserSetting('hajun3d_sound_enabled', this.soundEnabled);
  }

  persistTimeOfDay() {
    this.saveUserSetting('hajun3d_time_of_day', this.timeOfDay);
  }

  persistPlaneType() {
    this.saveUserSetting('hajun3d_plane_type', this.currentPlaneType);
  }

  saveUserSetting(key, value) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(key, String(value));
    } catch (_) {
      // Storage may be unavailable in restricted WebView contexts.
    }
  }

  // ----------------------------------------------------------------
  // 1. 고해상도 Three.js 씬 & 초고속 60FPS 렌더러 (Early-Z 하드웨어 가속)
  // ----------------------------------------------------------------
  initThree() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x7ec8e3);
    this.scene.fog = new THREE.FogExp2(0xa3d5ed, 0.000028);

    // near 1.2m, far 70000m로 설정하여 표준 깊이 버퍼로도 Z-Fighting 0% 보장 및 45km 초대형 대륙 횡단 시야 확보
    this.camera = new THREE.PerspectiveCamera(
      60,
      window.innerWidth / window.innerHeight,
      1.2,
      70000
    );
    this.camera.position.set(0, 15, 65);

    // Opt-in streamed terrain layer (?geoTiles=1&ionToken=...).
    // Disabled by default: the offline file:// WebView path is unchanged.
    const geoParams = new URLSearchParams(window.location.search);
    const hosted = location.protocol === 'https:' && /stlim0727\.github\.io/.test(location.hostname);
    const geoEnabled = (hosted || geoParams.get('geoTiles') === '1')
      && Boolean(window.GEO_ION_TOKEN || geoParams.get('ionToken'))
      && Boolean(window.HajunGeoTiles);
    const baseAnchor = window.GEO_ANCHOR || { lat: 35.165199279785156, lon: 128.93899536132812, headingDeg: 353.9, height: 33.25 };
    const hasUrlGeo = geoParams.has('geoLat') || geoParams.has('geoLon');
    const initLat = Number(geoParams.get('geoLat') ?? baseAnchor.lat);
    const initLon = Number(geoParams.get('geoLon') ?? baseAnchor.lon);
    let urlFallbackElevM = 0;
    if (hasUrlGeo && !geoParams.has('geoHeight') && window.GlobalAirports && typeof window.GlobalAirports.nearestAirport === 'function') {
      try {
        const near = window.GlobalAirports.nearestAirport(initLat, initLon);
        if (near && near.airport && near.distanceKm <= 6 && Number.isFinite(near.airport.elevationM)) {
          urlFallbackElevM = Number(near.airport.elevationM);
        }
      } catch (_) { /* optional global directory */ }
    }
    const defaultInitHeight = hasUrlGeo && window.Geodesy && typeof window.Geodesy.mslToEllipsoid === 'function'
      ? window.Geodesy.mslToEllipsoid(initLat, initLon, urlFallbackElevM)
      : (baseAnchor.height ?? 0);
    this.geoAnchor = {
      lat: initLat,
      lon: initLon,
      headingDeg: Number(geoParams.get('geoHeading') ?? baseAnchor.headingDeg),
      height: Number(geoParams.get('geoHeight') ?? defaultInitHeight)
    };
    this.defaultGeoAnchor = { ...baseAnchor };
    if (hasUrlGeo) {
      if (window.GEO_ANCHOR) Object.assign(window.GEO_ANCHOR, this.geoAnchor);
      else window.GEO_ANCHOR = { ...this.geoAnchor };
    }
    this.geoAzimuth = Number(geoParams.get('geoAzimuth') ?? ((this.geoAnchor.headingDeg + 180) % 360));
    this.floatingOrigin = window.FloatingOrigin ? window.FloatingOrigin.create() : null;
    this.renderOrigin = new THREE.Vector3();
    this.renderOriginApplied = new THREE.Vector3();
    this.geoSimAnchorBase = { x: 160, y: 0, z: 0 };
    this.geoRenderSimAnchor = null;
    this.geoFocusBases = null;
    this.geoRenderFocusAnchors = null;
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5)); // 고해상도 디스플레이 필레이트 병목 제거
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap; // 고성능 부드러운 그림자
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    // 파티클 메모리 재사용 (가비지 컬렉터 멈칫 현상 영구 제거)
    this.sharedExhaustGeo = new THREE.BoxGeometry(0.8, 0.8, 1.8);
    this.exhaustMatFull = new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.8 });
    this.exhaustMatNormal = new THREE.MeshBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.35 });
    this.exhaustFrameCount = 0;
    this.hudFrameCount = 0;
    this.collisionFrameCount = 0;

    this.container.appendChild(this.renderer.domElement);

    if (geoEnabled) this.enableGeoTiles(geoParams.get('ionToken') || window.GEO_ION_TOKEN || '');

    // Lazy PMREM sky environment maps: build only active mode at boot, defer the other until toggled
    if (this.timeOfDay === 'night') {
      this.nightEnvMap = getOrCreateSkyEnvMap(this.renderer, 0x0b152b);
      this.dayEnvMap = null;
      this.scene.environment = this.nightEnvMap;
    } else {
      this.dayEnvMap = getOrCreateSkyEnvMap(this.renderer, 0x7ec8e3);
      this.nightEnvMap = null;
      this.scene.environment = this.dayEnvMap;
    }

    // 비행기 최상위 3D 그룹 초기화 & 씬 추가
    this.planeGroup = new THREE.Group();
    this.scene.add(this.planeGroup);

    if (window.LandmarkPins && typeof window.LandmarkPins.init === 'function') {
      window.LandmarkPins.init(this);
    }
    if (window.LiveTraffic && typeof window.LiveTraffic.init === 'function') {
      window.LiveTraffic.init(this);
    }
  }

  // True when the active 3D Tiles frame matches the calibrated Gimhae OSM GLB frame
  // (anchor lat/lon, 353.9° 36L heading, and {x:160, z:1600} simAnchor).
  isGimhaeGlbAligned() {
    if (!this.geoLayer) return true;
    if (!this.isDefaultGeoAnchor()) return false;
    if (this.geoAnchor && this.defaultGeoAnchor
      && Number.isFinite(this.geoAnchor.headingDeg) && Number.isFinite(this.defaultGeoAnchor.headingDeg)) {
      const diff = Math.abs((((this.geoAnchor.headingDeg - this.defaultGeoAnchor.headingDeg) + 540) % 360) - 180);
      if (diff > 1.5) return false;
    }
    if (this.geoSimAnchorBase) {
      const dx = (this.geoSimAnchorBase.x || 0) - 160;
      const dz = (this.geoSimAnchorBase.z || 0) - 1600;
      if (Math.hypot(dx, dz) > 50) return false;
    }
    return true;
  }

  applyAirfieldMinimalism() {
    const hideMatching = (group, patterns) => {
      if (!group) return;
      group.traverse(object => {
        if (patterns.some(pattern => pattern.test(object.name || ''))) object.visible = false;
      });
    };
    const showGimhaeGlb = this.isGimhaeGlbAligned();
    if (this.airportGroup) this.airportGroup.visible = showGimhaeGlb;
    if (this.incheonAirportGroup) this.incheonAirportGroup.visible = showGimhaeGlb;
    if (this.cityGroup) this.cityGroup.visible = showGimhaeGlb;
    // Keep DepartureAirfieldGLB (real OSM 2-runway + 212-building Gimhae RKPK airport) visible over 3D Tiles
    // only when aligned with the calibrated Gimhae geo frame!
    hideMatching(this.airportGroup, [/^RunwayShoulder$/]);
    const pavement = this.airportGroup?.getObjectByName('RunwayPavement');
    if (pavement) pavement.scale.x = 60 / pavement.geometry.parameters.width;

    if (this.obstacles) {
      this.obstacles = this.obstacles.filter(o =>
        !['제1여객터미널', '항공정비 격납고', '관제탑'].includes(o.name)
      );
    }
  }

  applyGeodeticPlacement() {
    if (!window.geoLocalDelta || !window.GEO_POINTS) return;
    const haeundae = window.geoLocalDelta(window.GEO_POINTS.haeundae);
    if (this.cityGroup) this.cityGroup.position.set(haeundae.x, haeundae.y, haeundae.z);
    if (typeof this.alignGimpoAirportToActiveGeo === 'function') this.alignGimpoAirportToActiveGeo();
  }

  // Physics ground height from Terrarium elevation tiles (visual layer is 3D Tiles only).
  // Falls back to the legacy flat model while tiles load or if they fail.
  enableTerrainProvider(options = {}) {
    const TP = window.TerrainProvider;
    if (!TP || (this.terrainProvider && !options.force)) return false;
    const simOffset = options.simOffset || { x: 160, z: 1600 };
    const contractPoints = [[simOffset.x, simOffset.z], [simOffset.x, simOffset.z - 8000]];
    if (options.provider !== undefined) {
      TP.assertTerrainProviderContract(options.provider, contractPoints);
      this.terrainProvider = options.provider;
      return true;
    }
    const geo = window.Geodesy;
    if (!geo || typeof geo.gameToWgs84 !== 'function') {
      throw new Error('enableTerrainProvider requires geodesy.js');
    }
    const anchor = this.geoAnchor;
    const flatZones = options.flatZones ?? [
      { minX: -900, maxX: 900, minZ: -2600, maxZ: 2600, height: 0, blendMargin: 500 },
      { minX: -2400, maxX: 2200, minZ: -49500, maxZ: -40500, height: 0, blendMargin: 1400 }
    ];
    const provider = TP.createTerrariumProvider({
      anchor,
      simOffset,
      loadTile: TP.createBrowserTileLoader(),
      flatZones,
      toWgs84: (x, z) => geo.gameToWgs84(x - simOffset.x, z - simOffset.z, anchor),
    });
    TP.assertTerrainProviderContract(provider, contractPoints);
    this.terrainProvider = provider;
    return true;
  }

  getGeoTilesErrorTarget() {
    if (typeof window !== 'undefined') {
      const geoParams = new URLSearchParams(window.location?.search || '');
      const param = geoParams.get('geoErrorTarget');
      if (param && Number.isFinite(Number(param))) return Number(param);
      if (Number.isFinite(window.GEO_TILES_ERROR_TARGET)) return window.GEO_TILES_ERROR_TARGET;
    }
    const quality = (typeof localStorage !== 'undefined' && localStorage.getItem('flight3d.renderQuality')) || 'high';
    if (quality === 'ultra') return 12;
    if (quality === 'high') return 16;
    if (quality === 'medium') return 24;
    if (quality === 'low') return 36;
    return 16;
  }

  enableGeoTiles(ionToken) {
    if (this.geoLayer || !ionToken || !window.HajunGeoTiles || !this.scene) return false;
    this.geoIonToken = ionToken;
    const worldSimAnchor = { x: 160, y: 0, z: 1600 };
    const renderSimAnchor = { ...worldSimAnchor };
    // Use unlimited 3D Tiles depth (maxDepth = 0) globally across all altitudes and airports
    // without Korea/airport-specific depth clamps; runway overlap is handled by GPU flatten zones.
    const focusBase = [];
    const nearAnchorMaxDepth = 0;
    this.geoSimAnchorBase = { ...worldSimAnchor };
    this.geoRenderSimAnchor = renderSimAnchor;
    this._geoTilesTangentAnchor = { x: worldSimAnchor.x, y: worldSimAnchor.y || 0, z: worldSimAnchor.z };
    if (typeof window !== 'undefined') {
      window.GEO_SIM_ANCHOR = { x: worldSimAnchor.x, z: worldSimAnchor.z };
    }
    this.geoFocusBases = focusBase.map(anchor => ({ ...anchor }));
    const renderFocusAnchors = focusBase.map(anchor => ({ ...anchor }));
    this.geoRenderFocusAnchors = renderFocusAnchors;
    const prevSceneChildren = Array.isArray(this.scene.children) ? this.scene.children.length : 0;
    this.geoLayer = window.HajunGeoTiles.create({
      ionToken,
      lat: this.geoAnchor.lat,
      lon: this.geoAnchor.lon,
      height: this.geoAnchor.height,
      azimuth: this.geoAzimuth,
      simAnchor: worldSimAnchor,
      worldAnchor: worldSimAnchor,
      simAnchorBase: this.geoSimAnchorBase,
      simAnchorRender: renderSimAnchor,
      // Deeper tiles around Gimhae leave holes and intersect the runway; overseas 3D cities need depth 19+.
      nearAnchorMaxDepth,
      errorTarget: this.getGeoTilesErrorTarget(),
      onLoadModel: (modelScene) => this.patchGeoTileObject(modelScene),
      focusAnchors: focusBase,
      focusAnchorsRender: renderFocusAnchors,
      scene: this.scene,
      camera: this.camera,
      renderer: this.renderer,
      container: this.container
    });
    if (this.geoLayer) {
      this._captureGeoTilesGroup(prevSceneChildren);
      this.enableTerrainProvider();
      // 3D 타일이 아직 로드되지 않은 동안에는 김해 산·지형 GLB를 유지하고, 타일 도착 시 자동 숨김
      this.syncGeoTerrainFallbackVisibility(true);
      if (this.jejuAirportGroup) this.jejuAirportGroup.visible = false;
      this.applyAirfieldMinimalism();
    }
    return Boolean(this.geoLayer);
  }

  _captureGeoTilesGroup(prevChildCount) {
    this._geoTilesGroup = null;
    this._geoFallbackPlanes = [];
    if (!this.scene || !Array.isArray(this.scene.children)) return null;
    for (let i = prevChildCount; i < this.scene.children.length; i++) {
      const child = this.scene.children[i];
      if (!child) continue;
      if (child.name === 'GeoFallbackGround' || child.name === 'GeoFallbackWater') {
        this._curveGeoFallbackPlane(child);
        if (child.material && child.material.color && child.material.userData) {
          if (child.material.userData._dayColorHex === undefined) {
            child.material.userData._dayColorHex = child.material.color.getHex();
          }
        }
        this._geoFallbackPlanes.push(child);
        continue;
      }
      if (!this._geoTilesGroup) this._geoTilesGroup = child;
    }
    this.syncGeoFallbackLighting();
    return this._geoTilesGroup;
  }

  syncGeoTerrainFallbackVisibility(force = false) {
    if (!this.geoLayer) return;
    if (!force) {
      this._geoFallbackVisFrame = (this._geoFallbackVisFrame || 0) + 1;
      if (this._geoFallbackVisFrame % 30 !== 1) return;
    }
    let tileCount = 0;
    try {
      const st = typeof this.geoLayer.stats === 'function' ? this.geoLayer.stats() : this.geoLayer.stats;
      tileCount = Number(st && st.tiles) || 0;
    } catch (_) {
      tileCount = 0;
    }
    const isDefault = typeof this.isDefaultGeoAnchor === 'function' ? this.isDefaultGeoAnchor() : true;
    // 기본 김해 앵커에서 3D 타일이 아직 도착하지 않았으면 원래 GLB 산·지형을 표시해 초록색 빈 평지 방지
    const showLegacyTerrain = isDefault && tileCount === 0;
    ['terrainGroup', 'islandsGroup', 'mountainsGroup', 'treesGroup'].forEach(name => {
      if (this[name]) this[name].visible = showLegacyTerrain;
    });
    // Hide the thick procedural runway deck overlay once real photorealistic 3D Tiles have loaded.
    if (this.globalRunwayGroup) this.globalRunwayGroup.visible = (tileCount === 0);
    // Hide flat fallback ground/water planes once 3D Tiles load so they never slice through
    // valleys or slopes that sit below the anchor elevation (e.g. high-altitude mountain terrain).
    if (Array.isArray(this._geoFallbackPlanes)) {
      const showFallbackPlanes = (tileCount === 0);
      for (let i = 0; i < this._geoFallbackPlanes.length; i++) {
        const plane = this._geoFallbackPlanes[i];
        if (plane) plane.visible = showFallbackPlanes;
      }
    }
  }

  syncGeoFallbackLighting() {
    const isNight = (this.timeOfDay === 'night');
    if (Array.isArray(this._geoFallbackPlanes)) {
      for (let i = 0; i < this._geoFallbackPlanes.length; i++) {
        const plane = this._geoFallbackPlanes[i];
        const mat = plane && plane.material;
        if (!mat || !mat.color) continue;
        if (isNight) {
          mat.color.setHex(plane.name === 'GeoFallbackWater' ? 0x040d1c : 0x0a111f);
        } else if (mat.userData && mat.userData._dayColorHex !== undefined) {
          mat.color.setHex(mat.userData._dayColorHex);
        }
      }
    }
    if (this._geoFlattenUniforms && this._geoFlattenUniforms.uGeoDaylightTint) {
      if (isNight) {
        this._geoFlattenUniforms.uGeoDaylightTint.value.set(0.16, 0.20, 0.30);
      } else {
        this._geoFlattenUniforms.uGeoDaylightTint.value.set(1.0, 1.0, 1.0);
      }
    }
    if (this._geoFlattenUniforms && this._geoFlattenUniforms.uGeoShadowStrength) {
      this._geoFlattenUniforms.uGeoShadowStrength.value = isNight ? 0.0 : 0.45;
    }
  }

  // Curve the GeoFallbackGround / GeoFallbackWater backing planes downward with Earth's
  // WGS84 radius so they never float above and bury curved 3D Tiles at 20-300+ km from anchor.
  _curveGeoFallbackPlane(mesh) {
    if (!mesh || !mesh.geometry || typeof THREE === 'undefined' || typeof THREE.PlaneGeometry !== 'function') return;
    const width = (mesh.geometry.parameters && mesh.geometry.parameters.width) || 1200000;
    const height = (mesh.geometry.parameters && mesh.geometry.parameters.height) || 1200000;
    const curvedGeo = new THREE.PlaneGeometry(width, height, 64, 64);
    const pos = curvedGeo.attributes && curvedGeo.attributes.position;
    if (pos) {
      const twoR = 2 * 6371000;
      const baseDrop = mesh.name === 'GeoFallbackWater' ? 45 : 35;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vy = pos.getY(i);
        const drop = (vx * vx + vy * vy) / twoR + baseDrop;
        // Plane is rotated -PI/2 around X, so local +Z maps to world +Y.
        pos.setZ(i, -drop);
      }
      pos.needsUpdate = true;
      if (typeof curvedGeo.computeVertexNormals === 'function') curvedGeo.computeVertexNormals();
    }
    if (typeof mesh.geometry.dispose === 'function') mesh.geometry.dispose();
    mesh.geometry = curvedGeo;
  }

  // True when the active geo anchor matches the default Gimhae/Korea anchor.
  isDefaultGeoAnchor() {
    if (!this.defaultGeoAnchor || !this.geoAnchor) return true;
    return Math.abs(this.geoAnchor.lat - this.defaultGeoAnchor.lat) < 1e-4
      && Math.abs(this.geoAnchor.lon - this.defaultGeoAnchor.lon) < 1e-4;
  }

  _ensureGeoFlattenUniforms() {
    if (this._geoFlattenUniforms || typeof THREE === 'undefined') return this._geoFlattenUniforms;
    this._geoFlattenUniforms = {
      uSceneOffset: { value: new THREE.Vector3() },
      uGeoDaylightTint: { value: new THREE.Vector3(1.0, 1.0, 1.0) },
      uGeoShadowStrength: { value: this.timeOfDay === 'night' ? 0.0 : 0.45 },
      uGeoKoreaFlattenEnabled: { value: 1.0 },
      uGeoCustomFlattenEnabled: { value: 0.0 },
      uGeoCustomFlattenCenter: { value: new THREE.Vector2(0, 0) },
      uGeoCustomFlattenHalfSize: { value: new THREE.Vector2(300, 1800) },
      uGeoCustomFlattenY: { value: -1.2 }
    };
    return this._geoFlattenUniforms;
  }

  patchGeoTileObject(rootObj) {
    if (!rootObj || typeof THREE === 'undefined') return;
    const uniformsRef = this._ensureGeoFlattenUniforms();
    if (!uniformsRef) return;
    const patchMaterial = (origMat) => {
      if (!origMat || !origMat.userData || origMat.userData._geoFlattenPatched) return origMat;
      let mat = origMat;
      let isShadowReceiver = false;
      // Google 3D Tiles GLBs use KHR_materials_unlit -> MeshBasicMaterial, which ignores
      // Three.js directional shadow maps. Upgrade to MeshLambertMaterial and override
      // outgoingLight so tiles keep their exact baked appearance while receiving aircraft shadows.
      if (origMat.isMeshBasicMaterial && typeof THREE.MeshLambertMaterial === 'function') {
        mat = new THREE.MeshLambertMaterial({
          name: origMat.name || '',
          color: origMat.color ? origMat.color.clone() : 0xffffff,
          map: origMat.map || null,
          side: origMat.side !== undefined ? origMat.side : THREE.FrontSide,
          transparent: Boolean(origMat.transparent),
          opacity: origMat.opacity !== undefined ? origMat.opacity : 1.0,
          vertexColors: Boolean(origMat.vertexColors),
          alphaTest: origMat.alphaTest || 0,
          depthWrite: origMat.depthWrite !== undefined ? origMat.depthWrite : true,
          depthTest: origMat.depthTest !== undefined ? origMat.depthTest : true,
          polygonOffset: Boolean(origMat.polygonOffset),
          polygonOffsetFactor: origMat.polygonOffsetFactor || 0,
          polygonOffsetUnits: origMat.polygonOffsetUnits || 0,
          fog: origMat.fog !== undefined ? origMat.fog : true,
          toneMapped: origMat.toneMapped !== undefined ? origMat.toneMapped : true
        });
        mat.userData = { ...(origMat.userData || {}) };
        isShadowReceiver = true;
      }
      const prevCompile = origMat.onBeforeCompile;
      mat.userData._geoShadowReceiver = isShadowReceiver;
      mat.customProgramCacheKey = () => (
        isShadowReceiver ? 'hajun-geo-tile-shadow-v1' : 'hajun-geo-tile-flatten-v1'
      );
      mat.onBeforeCompile = (shader, renderer) => {
        if (typeof prevCompile === 'function') prevCompile(shader, renderer);
        shader.uniforms.uGeoFlattenSceneOffset = uniformsRef.uSceneOffset;
        shader.uniforms.uGeoDaylightTint = uniformsRef.uGeoDaylightTint;
        shader.uniforms.uGeoShadowStrength = uniformsRef.uGeoShadowStrength;
        shader.uniforms.uGeoKoreaFlattenEnabled = uniformsRef.uGeoKoreaFlattenEnabled;
        shader.uniforms.uGeoCustomFlattenEnabled = uniformsRef.uGeoCustomFlattenEnabled;
        shader.uniforms.uGeoCustomFlattenCenter = uniformsRef.uGeoCustomFlattenCenter;
        shader.uniforms.uGeoCustomFlattenHalfSize = uniformsRef.uGeoCustomFlattenHalfSize;
        shader.uniforms.uGeoCustomFlattenY = uniformsRef.uGeoCustomFlattenY;
        shader.vertexShader =
          'uniform vec3 uGeoFlattenSceneOffset;\n' +
          'uniform float uGeoKoreaFlattenEnabled;\n' +
          'uniform float uGeoCustomFlattenEnabled;\n' +
          'uniform vec2 uGeoCustomFlattenCenter;\n' +
          'uniform vec2 uGeoCustomFlattenHalfSize;\n' +
          'uniform float uGeoCustomFlattenY;\n' +
          shader.vertexShader
            .replace(
              '#include <project_vertex>',
              `vec4 wpGeoFlat = modelMatrix * vec4( transformed, 1.0 );
              vec3 simPosGeoFlat = wpGeoFlat.xyz - uGeoFlattenSceneOffset;
              if (uGeoKoreaFlattenEnabled > 0.5) {
                // Incheon Airport + 2.5km approach corridor (x: -2400..2200, z: -49500..-40500)
                float icnDx = max(max(-2400.0 - simPosGeoFlat.x, simPosGeoFlat.x - 2200.0), 0.0);
                float icnDz = max(max(-49500.0 - simPosGeoFlat.z, simPosGeoFlat.z - (-40500.0)), 0.0);
                float icnFactor = 1.0 - smoothstep(0.0, 1400.0, length(vec2(icnDx, icnDz)));
                if (icnFactor > 0.0) {
                  float targetWorldY = -1.5 + uGeoFlattenSceneOffset.y;
                  wpGeoFlat.y = mix(wpGeoFlat.y, min(wpGeoFlat.y, targetWorldY), icnFactor);
                }
                // Gimhae Airport runway corridor (x: -900..900, z: -2600..2600)
                float pusDx = max(max(-900.0 - simPosGeoFlat.x, simPosGeoFlat.x - 900.0), 0.0);
                float pusDz = max(max(-2600.0 - simPosGeoFlat.z, simPosGeoFlat.z - 2600.0), 0.0);
                float pusFactor = 1.0 - smoothstep(0.0, 500.0, length(vec2(pusDx, pusDz)));
                if (pusFactor > 0.0) {
                  float targetWorldY = -1.2 + uGeoFlattenSceneOffset.y;
                  wpGeoFlat.y = mix(wpGeoFlat.y, min(wpGeoFlat.y, targetWorldY), pusFactor);
                }
              }
              if (uGeoCustomFlattenEnabled > 0.5) {
                float cDx = max(abs(simPosGeoFlat.x - uGeoCustomFlattenCenter.x) - uGeoCustomFlattenHalfSize.x, 0.0);
                float cDz = max(abs(simPosGeoFlat.z - uGeoCustomFlattenCenter.y) - uGeoCustomFlattenHalfSize.y, 0.0);
                float cFactor = 1.0 - smoothstep(0.0, 450.0, length(vec2(cDx, cDz)));
                if (cFactor > 0.0) {
                  float targetWorldY = uGeoCustomFlattenY + uGeoFlattenSceneOffset.y;
                  wpGeoFlat.y = mix(wpGeoFlat.y, min(wpGeoFlat.y, targetWorldY), cFactor);
                }
              }
              vec4 mvPosition = viewMatrix * wpGeoFlat;
              gl_Position = projectionMatrix * mvPosition;`
            )
            .replace(
              '#include <worldpos_vertex>',
              `#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined( USE_SHADOWMAP ) || defined( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
                vec4 worldPosition = wpGeoFlat;
              #endif`
            );
        if (typeof shader.fragmentShader === 'string') {
          let fs = shader.fragmentShader;
          if (isShadowReceiver) {
            fs = 'uniform float uGeoShadowStrength;\n' + fs;
            fs = fs.replace(
              '#include <shadowmap_pars_fragment>',
              '#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>'
            );
            fs = fs.replace(
              'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
              'vec3 outgoingLight = diffuseColor.rgb * mix( 1.0 - uGeoShadowStrength, 1.0, getShadowMask() );'
            );
          }
          const tintChunk = 'gl_FragColor.rgb *= uGeoDaylightTint;\n';
          if (fs.includes('#include <fog_fragment>')) {
            fs =
              'uniform vec3 uGeoDaylightTint;\n' +
              fs.replace('#include <fog_fragment>', tintChunk + '#include <fog_fragment>');
          } else if (fs.includes('#include <dithering_fragment>')) {
            fs =
              'uniform vec3 uGeoDaylightTint;\n' +
              fs.replace('#include <dithering_fragment>', tintChunk + '#include <dithering_fragment>');
          }
          shader.fragmentShader = fs;
        }
      };
      mat.userData._geoFlattenPatched = true;
      mat.needsUpdate = true;
      return mat;
    };

    if (typeof rootObj.traverse === 'function') {
      rootObj.traverse((obj) => {
        if (!obj || !obj.isMesh || !obj.material) return;
        obj.receiveShadow = true;
        if (Array.isArray(obj.material)) {
          obj.material = obj.material.map(patchMaterial);
        } else {
          obj.material = patchMaterial(obj.material);
        }
      });
    }
  }

  // GPU vertex-shader flatten + day/night tint for streamed 3D Tiles over Gimhae & Incheon Airport
  // (or an active global procedural runway zone) so real-world terrain never pokes through runways
  // and unlit photogrammetry darkens at night.
  applyGeoTilesFlattenZones() {
    if (!this._geoTilesGroup || typeof THREE === 'undefined') return;
    this._ensureGeoFlattenUniforms();
    if (this.scene && this.scene.position) {
      this._geoFlattenUniforms.uSceneOffset.value.copy(this.scene.position);
    }
    if (this.timeOfDay === 'night') {
      this._geoFlattenUniforms.uGeoDaylightTint.value.set(0.16, 0.20, 0.30);
      this._geoFlattenUniforms.uGeoShadowStrength.value = 0.0;
    } else {
      this._geoFlattenUniforms.uGeoDaylightTint.value.set(1.0, 1.0, 1.0);
      this._geoFlattenUniforms.uGeoShadowStrength.value = 0.45;
    }
    const useKoreaFlatten = this.isGimhaeGlbAligned();
    this._geoFlattenUniforms.uGeoKoreaFlattenEnabled.value = useKoreaFlatten ? 1.0 : 0.0;
    const rz = this.activeRunwayZone;
    const proceduralDeckHidden = Boolean(
      this.globalRunwayGroup &&
      !this.globalRunwayGroup.visible &&
      !(rz && rz.skipProceduralRunway)
    );
    if (rz && Number.isFinite(rz.halfW) && Number.isFinite(rz.halfL) && !proceduralDeckHidden) {
      this._geoFlattenUniforms.uGeoCustomFlattenEnabled.value = 1.0;
      this._geoFlattenUniforms.uGeoCustomFlattenCenter.value.set(rz.cx || 0, rz.cz || 0);
      this._geoFlattenUniforms.uGeoCustomFlattenHalfSize.value.set(rz.halfW, rz.halfL);
      this._geoFlattenUniforms.uGeoCustomFlattenY.value = Number.isFinite(rz.targetY) ? rz.targetY : -1.2;
    } else {
      this._geoFlattenUniforms.uGeoCustomFlattenEnabled.value = 0.0;
    }

    this._geoFlattenFrame = (this._geoFlattenFrame || 0) + 1;
    if (this._geoFlattenFrame % 10 !== 1) return;

    this.patchGeoTileObject(this._geoTilesGroup);
  }

  // Re-anchor streamed tiles and terrain physics to an arbitrary place spawn.
  // Legacy GLB scenery keeps its original coordinates; at 70 km far clipping
  // it stays outside the new local view.
  retargetGeo(anchor, options = {}) {
    const token = options.ionToken || this.geoIonToken || window.GEO_ION_TOKEN || '';
    if (!token || !window.HajunGeoTiles || !this.scene) return false;
    const nextLat = Number(anchor && anchor.lat);
    const nextLon = Number(anchor && anchor.lon);
    const geo = typeof window !== 'undefined' ? window.Geodesy : null;
    const mslToEllipsoid = (msl) => (
      geo && typeof geo.mslToEllipsoid === 'function' && Number.isFinite(nextLat) && Number.isFinite(nextLon)
        ? geo.mslToEllipsoid(nextLat, nextLon, msl)
        : msl
    );
    let nextHeight;
    if (options.heightIsMsl === true) {
      const msl = Number.isFinite(anchor && anchor.height)
        ? Number(anchor.height)
        : (Number(anchor && anchor.elevationM) || 0);
      nextHeight = mslToEllipsoid(msl);
    } else if (Number.isFinite(anchor && anchor.height)) {
      nextHeight = Number(anchor.height);
    } else {
      nextHeight = mslToEllipsoid(Number(anchor && anchor.elevationM) || 0);
    }
    const next = {
      lat: nextLat,
      lon: nextLon,
      headingDeg: Number.isFinite(anchor && anchor.headingDeg)
        ? anchor.headingDeg : this.geoAnchor.headingDeg,
      height: nextHeight
    };
    if (![next.lat, next.lon, next.headingDeg, next.height].every(Number.isFinite)) return false;
    this._geoTilesSurfaceCache = null;
    this._prevGeoCollisionPos = null;

    const pos = this.planeGroup && this.planeGroup.position;
    const worldSimAnchor = options.simAnchor || { x: pos ? pos.x : 0, y: 0, z: pos ? pos.z : 0 };
    const renderSimAnchor = { ...worldSimAnchor };
    this.geoSimAnchorBase = { ...worldSimAnchor };
    this.geoRenderSimAnchor = renderSimAnchor;
    this._geoTilesTangentAnchor = { x: worldSimAnchor.x, y: worldSimAnchor.y || 0, z: worldSimAnchor.z };
    if (typeof window !== 'undefined') {
      window.GEO_SIM_ANCHOR = { x: worldSimAnchor.x, z: worldSimAnchor.z };
    }

    if (this.geoLayer && typeof this.geoLayer.dispose === 'function') this.geoLayer.dispose();
    this.geoLayer = null;
    if (this.terrainProvider && typeof this.terrainProvider.dispose === 'function') {
      this.terrainProvider.dispose();
    }
    this.terrainProvider = null;

    Object.assign(this.geoAnchor, next);
    if (window.GEO_ANCHOR) Object.assign(window.GEO_ANCHOR, next);
    else window.GEO_ANCHOR = { ...next };
    this.geoAzimuth = (next.headingDeg + 180) % 360;
    this.geoIonToken = token;

    const focusSource = Array.isArray(options.focusAnchors) && options.focusAnchors.length
      ? options.focusAnchors
      : [];
    const focusBase = focusSource.map(anchor => ({ ...anchor }));
    this.geoFocusBases = focusBase.map(anchor => ({ ...anchor }));
    const renderFocusAnchors = focusBase.map(anchor => ({ ...anchor }));
    this.geoRenderFocusAnchors = renderFocusAnchors;
    const prevSceneChildren = Array.isArray(this.scene.children) ? this.scene.children.length : 0;
    const nearAnchorMaxDepth = Number.isFinite(options.nearAnchorMaxDepth)
      ? options.nearAnchorMaxDepth
      : 0;
    this.geoLayer = window.HajunGeoTiles.create({
      ionToken: token,
      lat: next.lat,
      lon: next.lon,
      height: next.height,
      azimuth: this.geoAzimuth,
      simAnchor: worldSimAnchor,
      worldAnchor: worldSimAnchor,
      simAnchorBase: this.geoSimAnchorBase,
      simAnchorRender: renderSimAnchor,
      nearAnchorMaxDepth,
      errorTarget: options.errorTarget !== undefined ? options.errorTarget : this.getGeoTilesErrorTarget(),
      onLoadModel: (modelScene) => this.patchGeoTileObject(modelScene),
      focusAnchors: focusBase,
      focusAnchorsRender: renderFocusAnchors,
      scene: this.scene,
      camera: this.camera,
      renderer: this.renderer,
      container: this.container
    });
    if (!this.geoLayer) return false;
    this._captureGeoTilesGroup(prevSceneChildren);

    this.activeRunwayZone = options.runwayZone ? { ...options.runwayZone } : null;
    const isDefaultAnchor = this.defaultGeoAnchor
      && Math.abs(next.lat - this.defaultGeoAnchor.lat) < 1e-4
      && Math.abs(next.lon - this.defaultGeoAnchor.lon) < 1e-4;
    let flatZones;
    if (options.flatZones !== undefined) {
      flatZones = options.flatZones;
    } else if (isDefaultAnchor) {
      flatZones = undefined;
    } else if (this.activeRunwayZone && Number.isFinite(this.activeRunwayZone.halfW) && Number.isFinite(this.activeRunwayZone.halfL)) {
      const cx = this.activeRunwayZone.cx || worldSimAnchor.x;
      const cz = this.activeRunwayZone.cz || worldSimAnchor.z;
      flatZones = [{
        minX: cx - this.activeRunwayZone.halfW,
        maxX: cx + this.activeRunwayZone.halfW,
        minZ: cz - this.activeRunwayZone.halfL,
        maxZ: cz + this.activeRunwayZone.halfL,
        height: 0,
        blendMargin: 450
      }];
    } else {
      flatZones = [];
    }
    this.enableTerrainProvider({ simOffset: worldSimAnchor, flatZones });
    this.syncGeoTerrainFallbackVisibility(true);
    this.applyAirfieldMinimalism();
    if (typeof this.alignGimpoAirportToActiveGeo === 'function') this.alignGimpoAirportToActiveGeo();
    if (this.activeRunwayZone && Number.isFinite(this.activeRunwayZone.halfL) && !this.activeRunwayZone.skipProceduralRunway) {
      if (typeof this.buildProceduralAirportRunway === 'function') {
        const rz = this.activeRunwayZone;
        const rwyLen = Number.isFinite(rz.length) && rz.length > 0
          ? rz.length
          : Math.round((rz.halfL * 2) / 1.3);
        this.buildProceduralAirportRunway({
          cx: rz.cx || worldSimAnchor.x,
          cz: rz.cz || worldSimAnchor.z,
          length: rwyLen,
          width: rz.width || 46,
          icao: rz.icao || '',
          name: rz.name || '',
          headingDeg: next.headingDeg
        });
      }
    } else if (typeof this.clearProceduralAirportRunway === 'function') {
      this.clearProceduralAirportRunway();
    }
    this.syncGeoTerrainFallbackVisibility(true);
    return true;
  }

  // Sample real Terrarium terrain elevation (metres MSL) at any WGS84 lat/lon.
  async sampleSpawnElevationM(lat, lon, fallbackElevM = 0, timeoutMs = 1800) {
    const TP = typeof window !== 'undefined' ? window.TerrainProvider : null;
    if (!TP || typeof TP.lonLatToTilePixel !== 'function') {
      return { elevationM: fallbackElevM, sampled: false };
    }
    try {
      if (!this._spawnElevationLoader) {
        if (typeof TP.createBrowserTileLoader === 'function') {
          this._spawnElevationLoader = TP.createBrowserTileLoader(undefined, {
            maxBytes: 8 * 1024 * 1024,
            maxConcurrent: 2,
            timeoutMs
          });
        } else {
          const TE = typeof window !== 'undefined' ? window.TileEngine : null;
          if (!TE || typeof TE.create !== 'function') {
            return { elevationM: fallbackElevM, sampled: false };
          }
          const engine = TE.create({
            urlTemplate: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
            maxBytes: 8 * 1024 * 1024,
            maxConcurrent: 2,
            timeoutMs
          });
          this._spawnElevationLoader = (z, x, y) => engine.loadTile(z, x, y);
        }
      }
      const zoom = 11;
      const tp = TP.lonLatToTilePixel(lat, lon, zoom);
      const n = 2 ** zoom;
      const fx = Number.isFinite(tp.fx) ? tp.fx : (tp.x + (tp.px || 0) / 256);
      const fy = Number.isFinite(tp.fy) ? tp.fy : (tp.y + (tp.py || 0) / 256);
      const tx = ((Math.floor(fx) % n) + n) % n;
      const ty = Math.max(0, Math.min(n - 1, Math.floor(fy)));
      const px = Math.max(0, Math.min(255, Math.floor((fx - Math.floor(fx)) * 256)));
      const py = Math.max(0, Math.min(255, Math.floor((fy - Math.floor(fy)) * 256)));
      const timer = new Promise((_, reject) => setTimeout(() => reject(new Error('elev timeout')), timeoutMs));
      const pixels = await Promise.race([
        this._spawnElevationLoader(zoom, tx, ty),
        timer
      ]);
      const idx = (py * 256 + px) * 4;
      const elev = (pixels && pixels.length > idx + 2)
        ? (pixels[idx] * 256 + pixels[idx + 1] + pixels[idx + 2] / 256 - 32768)
        : NaN;
      if (Number.isFinite(elev)) {
        return { elevationM: Math.max(0, Math.round(elev)), sampled: true };
      }
    } catch (_) {
      // Offline or tile timeout: fall back cleanly.
    }
    return { elevationM: fallbackElevM, sampled: false };
  }

  /** Keep the 3D Tiles tangent plane centered near the aircraft during long-distance cruise. */
  syncGeoTilesTangentPlane() {
    if (
      !this.geoLayer ||
      typeof this.geoLayer.reorient !== 'function' ||
      !this.planeGroup ||
      !this.geoAnchor ||
      !this.geoSimAnchorBase ||
      this.isOnGround ||
      this.isDestroyed ||
      this.isFixed
    ) {
      return false;
    }
    const geo = typeof window !== 'undefined' ? window.Geodesy : null;
    if (!geo || typeof geo.gameToWgs84 !== 'function' || typeof geo.wgs84ToEnu !== 'function') {
      return false;
    }

    const pos = this.planeGroup.position;
    const base = this.geoSimAnchorBase;
    const baseY = base.y || 0;
    const baseZ = base.z || 0;
    const tangent = this._geoTilesTangentAnchor || { x: base.x, y: baseY, z: baseZ };
    const tangentZ = tangent.z || 0;

    if (
      Math.hypot(pos.x - base.x, pos.z - baseZ) < 6000 &&
      Math.hypot(tangent.x - base.x, tangentZ - baseZ) > 1
    ) {
      const baseAzimuth = Number.isFinite(this.geoAzimuth)
        ? this.geoAzimuth
        : (((this.geoAnchor.headingDeg || 0) + 180) % 360);
      this.geoLayer.reorient({
        lat: this.geoAnchor.lat,
        lon: this.geoAnchor.lon,
        height: this.geoAnchor.height,
        azimuth: baseAzimuth,
        worldAnchor: { x: base.x, y: baseY, z: baseZ }
      });
      this._geoTilesTangentAnchor = { x: base.x, y: baseY, z: baseZ };
      return true;
    }

    const distFromTangent = Math.hypot(pos.x - tangent.x, pos.z - tangentZ);
    const altitudeM = pos.y - (this.groundY || 6.84);
    const thresholdM = altitudeM < 120 ? 20000 : 10000;
    if (distFromTangent < thresholdM) return false;

    const dx = pos.x - base.x;
    const dz = pos.z - baseZ;
    const curLL = geo.gameToWgs84(dx, dz, this.geoAnchor);
    const fwdLL = geo.gameToWgs84(dx, dz - 1000, this.geoAnchor);
    if (!curLL || !fwdLL || ![curLL.lat, curLL.lon, fwdLL.lat, fwdLL.lon].every(Number.isFinite)) {
      return false;
    }
    const enuFwd = geo.wgs84ToEnu(fwdLL.lat, fwdLL.lon, { lat: curLL.lat, lon: curLL.lon, height: 0 });
    const localHeadingDeg = ((Math.atan2(enuFwd.east, enuFwd.north) * (180 / Math.PI)) + 360) % 360;
    const localAzimuthDeg = (localHeadingDeg + 180) % 360;

    this.geoLayer.reorient({
      lat: curLL.lat,
      lon: curLL.lon,
      height: this.geoAnchor.height,
      azimuth: localAzimuthDeg,
      worldAnchor: { x: pos.x, y: baseY, z: pos.z }
    });
    this._geoTilesTangentAnchor = { x: pos.x, y: baseY, z: pos.z };
    return true;
  }

  // Translate the scene/camera into a camera-relative render frame while all
  // simulation, provider and HUD math keeps using world metres.
  applyFloatingOrigin() {
    if (!this.renderOrigin || !this.planeGroup) return;
    if (this.camera && this.renderOriginApplied) this.camera.position.add(this.renderOriginApplied);
    this.renderOrigin.copy(this.planeGroup.position);
    if (this.scene) this.scene.position.set(-this.renderOrigin.x, -this.renderOrigin.y, -this.renderOrigin.z);
    if (this.camera && this.renderOriginApplied) {
      this.camera.position.sub(this.renderOrigin);
      this.renderOriginApplied.copy(this.renderOrigin);
    }
    if (this.geoSimAnchorBase && this.geoRenderSimAnchor) {
      this.geoRenderSimAnchor.x = this.geoSimAnchorBase.x - this.renderOrigin.x;
      this.geoRenderSimAnchor.y = this.geoSimAnchorBase.y - this.renderOrigin.y;
      this.geoRenderSimAnchor.z = this.geoSimAnchorBase.z - this.renderOrigin.z;
    }
    if (this.geoFocusBases && this.geoRenderFocusAnchors) {
      for (let i = 0; i < this.geoFocusBases.length; i++) {
        const base = this.geoFocusBases[i];
        const render = this.geoRenderFocusAnchors[i];
        render.x = base.x - this.renderOrigin.x;
        render.z = base.z - this.renderOrigin.z;
      }
    }
    // Sync scene & camera world matrices immediately after floating-origin shift.
    // updateCameraFromPhysics() calls camera.lookAt() in world space, which bakes
    // world-space coordinates into camera.matrixWorld / matrixWorldInverse; without
    // refreshing here, TilesRenderer.prepareForTraversal() sees a 2x-shifted frustum
    // and culls foreground 3D tiles prematurely.
    if (this.scene && typeof this.scene.updateMatrixWorld === 'function') {
      this.scene.updateMatrixWorld();
    }
    if (this.camera && typeof this.camera.updateMatrixWorld === 'function') {
      this.camera.updateMatrixWorld();
    }
  }

  // ----------------------------------------------------------------
  // 10. 메인 루프 & 공기역학 물리 (이륙 버그 완전 해결)
  // ----------------------------------------------------------------
  animate(now) {
    requestAnimationFrame(this.animate);

    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    // HOTAS 1 & 비행 조이스틱 실시간 폴링
    this.pollHOTAS(dt);

    // 대륙 메트로폴리스 도시 자동차, 버스, 트럭 및 움직이는 사람 시뮬레이션
    if (this.movingVehicles && this.movingVehicles.length > 0) this.updateCityLife(dt);
    if (this.airportBuses && this.airportBuses.length > 0) this.updateAirportBuses(dt);
    if ((this.aiAircraft && this.aiAircraft.length > 0) || (this.aiAircraftList && this.aiAircraftList.length > 0) || (this.isPlaying && typeof this.updateDynamicSkyTraffic === 'function')) {
      if (typeof this.updateAIAircraft === 'function') this.updateAIAircraft(dt);
    }
    if (this.movingGroundCrew && this.movingGroundCrew.length > 0) this.updateAirportGSE(dt);
    if (this.animatedJetways && this.animatedJetways.length > 0) this.updateAnimatedJetways(dt);
    if (typeof this.updateRunwayLightingSystem === 'function') {
      this.updateRunwayLightingSystem(dt);
    }

    // 오디오 시스템 실시간 보간 및 신디사이저 갱신
    if (this.audioCtx && typeof this.updateAudio === 'function') {
      this.updateAudio(dt);
    }

    if (this.isFixed) {
      getFixedStepTiming(this)?.clock.reset();
      if (this.planeGroup) getFixedStepTiming(this)?.renderPose.reset(this.planeGroup.position, this.planeGroup.quaternion);
      this.updateControlSurfaces(dt);
      this.updateLandingGearAnimation(dt);
      this.updateHUD();
      this.updateCameraFromPhysics(0, dt);
    } else if (this.isPlaying && !this.isDestroyed && !this.screenPaused) {
      if (this._aircraftModelPending) {
        getFixedStepTiming(this)?.clock.reset();
        this.updateHUD();
        this.updateCameraFromPhysics((this.speed || 0) * 280, dt);
      } else {
        stepFixedActiveFlightPhysics(this, dt);
        this.updateControlSurfaces(dt);
        this.updateLandingGearAnimation(dt);
        const currentKmh = this.speed * 280;
        this.updateSpeedEffects(dt, currentKmh);
        if (typeof this.updateProximitySurfaceEffects === 'function') {
          this.updateProximitySurfaceEffects(dt, currentKmh);
        }
        this.checkObstacleCollisions();
        this.updateHUD();
        this.updateParticles(dt);
        this.createJetExhaustParticles();
        this.createBellySparks();
        if (typeof this.updatePartialDamageEffects === 'function') {
          this.updatePartialDamageEffects(dt);
        }
      }
    } else {
      getFixedStepTiming(this)?.clock.reset();
      if (this.planeGroup) getFixedStepTiming(this)?.renderPose.reset(this.planeGroup.position, this.planeGroup.quaternion);
      stepInactiveOrDestroyedFrame(this, dt);
    }

    if (typeof this.updateSunShadowTarget === 'function') {
      this.updateSunShadowTarget();
    }

    // 제트 엔진 터보팬 / 프로펠러 블레이드 실시간 회전 (관성 스풀다운 + 좌·우 페더링 + 리버스 피치 역추진)
    const isProp = typeof this.isPropellerAircraft === 'function' && this.isPropellerAircraft();
    const featL = Boolean(isProp && (this.isPropFeatheredL || this.isPropFeathered));
    const featR = Boolean(isProp && (this.isPropFeatheredR || this.isPropFeathered));
    const isReversePitch = Boolean(isProp && this.reverseThrustActive && this.isOnGround && !this.isEngineOff);
    const activeFanTarget = this.isEngineOff ? 0 : (0.22 + this.throttle * 1.15 + (this.isOnGround ? 0 : this.speed * 0.25));

    if (isProp) {
      // 실제 프로펠러 회전 관성: 엔진 정지/페더링 시 즉시 멈추지 않고 몇 초에 걸쳐 부드럽게 감속 후 정지
      const targetSpinL = (this.isEngineOff || featL) ? 0 : activeFanTarget;
      const targetSpinR = (this.isEngineOff || featR) ? 0 : activeFanTarget;
      const curSpinL = Number.isFinite(this._propSpinL) ? this._propSpinL : targetSpinL;
      const curSpinR = Number.isFinite(this._propSpinR) ? this._propSpinR : targetSpinR;
      const accelL = targetSpinL > curSpinL ? 2.4 : (featL ? 1.6 : 0.85);
      const accelR = targetSpinR > curSpinR ? 2.4 : (featR ? 1.6 : 0.85);
      this._propSpinL = curSpinL + (targetSpinL - curSpinL) * Math.min(1, dt * accelL);
      this._propSpinR = curSpinR + (targetSpinR - curSpinR) * Math.min(1, dt * accelR);
      if (Math.abs(this._propSpinL) < 0.004 && targetSpinL === 0) this._propSpinL = 0;
      if (Math.abs(this._propSpinR) < 0.004 && targetSpinR === 0) this._propSpinR = 0;
    }

    if (this.turbofans && this.turbofans.length > 0) {
      for (let i = 0; i < this.turbofans.length; i++) {
        const fan = this.turbofans[i];
        if (isProp) {
          // 프로펠러는 역추진 시에도 절대 반대로 돌지 않고 정방향 회전 + 블레이드 피치 각도만 변경
          const side = fan?.userData?.side || (i % 2 === 0 ? 'L' : 'R');
          fan.rotation.z += Math.max(0, side === 'L' ? this._propSpinL : this._propSpinR);
        } else {
          fan.rotation.z += activeFanTarget;
        }
      }
    }
    if (this.propellerBlades && this.propellerBlades.length > 0) {
      // 페더링 시 블레이드 피치각이 천천히 돌아가는 모습이 육안으로 보이도록 부드럽게 보간
      const pitchRate = Math.min(1, dt * 2.2);
      const targetPitchL = featL ? 1.45 : (isReversePitch ? -0.38 : 0.25); // 페더 +83° / 역추진 -22° / 정상 +14°
      const targetPitchR = featR ? 1.45 : (isReversePitch ? -0.38 : 0.25);
      const curL = Number.isFinite(this._propPitchAngleL) ? this._propPitchAngleL : 0.25;
      const curR = Number.isFinite(this._propPitchAngleR) ? this._propPitchAngleR : 0.25;
      this._propPitchAngleL = curL + (targetPitchL - curL) * pitchRate;
      this._propPitchAngleR = curR + (targetPitchR - curR) * pitchRate;

      // GLB 블레이드는 오직 페더링(featL/featR)할 때만 스팬 축 기준으로 피치각을 변경 (평소 0° 원본 유지)
      const targetFeatherDeltaL = featL ? 1.22 : 0; // 약 +70° 페더링 각도
      const targetFeatherDeltaR = featR ? 1.22 : 0;
      const curDeltaL = Number.isFinite(this._propFeatherDeltaL) ? this._propFeatherDeltaL : 0;
      const curDeltaR = Number.isFinite(this._propFeatherDeltaR) ? this._propFeatherDeltaR : 0;
      this._propFeatherDeltaL = curDeltaL + (targetFeatherDeltaL - curDeltaL) * pitchRate;
      this._propFeatherDeltaR = curDeltaR + (targetFeatherDeltaR - curDeltaR) * pitchRate;
      if (Math.abs(this._propFeatherDeltaL) < 0.001 && !featL) this._propFeatherDeltaL = 0;
      if (Math.abs(this._propFeatherDeltaR) < 0.001 && !featR) this._propFeatherDeltaR = 0;

      if (!this._tmpFeatherQuat && typeof THREE !== 'undefined' && typeof THREE.Quaternion === 'function') {
        this._tmpFeatherQuat = new THREE.Quaternion();
      }

      for (let i = 0; i < this.propellerBlades.length; i++) {
        const blade = this.propellerBlades[i];
        const side = blade?.userData?.side || (i % 2 === 0 ? 'L' : 'R');
        if (blade?.userData?.isGlbBlade) {
          const basePos = blade.userData.basePos;
          const baseQuat = blade.userData.baseQuat;
          const axis = blade.userData.featherAxis;
          const delta = (side === 'L') ? this._propFeatherDeltaL : this._propFeatherDeltaR;
          if (basePos && baseQuat && axis && this._tmpFeatherQuat) {
            if (Math.abs(delta) > 0.0005) {
              this._tmpFeatherQuat.setFromAxisAngle(axis, delta);
              blade.position.copy(basePos).applyQuaternion(this._tmpFeatherQuat);
              blade.quaternion.copy(this._tmpFeatherQuat).multiply(baseQuat);
            } else {
              blade.position.copy(basePos);
              blade.quaternion.copy(baseQuat);
            }
          }
          continue;
        }
        blade.rotation.y = (side === 'L') ? this._propPitchAngleL : this._propPitchAngleR;
      }
    }
    if (this.propellerDisks && this.propellerDisks.length > 0) {
      const dRate = Math.min(1, dt * 5.0);
      for (let i = 0; i < this.propellerDisks.length; i++) {
        const disk = this.propellerDisks[i];
        if (!disk.material) continue;
        const side = disk?.userData?.side || (i % 2 === 0 ? 'L' : 'R');
        const spinVal = isProp ? (side === 'L' ? this._propSpinL : this._propSpinR) : activeFanTarget;
        const spinRatio = Math.max(0, Math.min(1, spinVal / 0.35));
        const baseOp = Number.isFinite(disk.userData?.baseOpacity) ? disk.userData.baseOpacity : 0.16;
        const targetOp = baseOp * spinRatio;
        disk.material.opacity += (targetOp - disk.material.opacity) * dRate;
      }
    }

    // 지상 주행 시 바퀴 회전 애니메이션
    if (this.isOnGround && Math.abs(this.speed) > 0.01 && this.wheels.length > 0) {
      const rollDelta = this.speed * 0.45;
      this.wheels.forEach(w => {
        w.rotation.x += rollDelta;
      });
    }

    // 관제탑 비콘 라이트 점멸
    if (this.beaconLight) {
      const baseInt = (this.timeOfDay === 'night' ? 3.5 : 1.0);
      this.beaconLight.intensity = baseInt + Math.sin(Date.now() * 0.008) * (this.timeOfDay === 'night' ? 3.0 : 1.5);
    }

    // 야간 기체 적색 비콘 스트로브 점멸
    if (this.timeOfDay === 'night' && this.beaconStrobes && this.beaconStrobes.length > 0) {
      const flash = (Math.sin(now * 0.008) > 0.65);
      this.beaconStrobes.forEach(b => b.visible = flash);
    }

    // PAPI 라이트 각도 가이던스 (활주로 고도에 따른 색상 변화)
    if (this.papiLights.length > 0 && this.planeGroup) {
      const alt = this.planeGroup.position.y;
      this.papiLights.forEach((lamp, idx) => {
        // 이상적인 3도 글라이드 슬로프 기준 램프 색상 변환 (백색: 높음, 적색: 낮음)
        if (alt > 40 + idx * 15) {
          lamp.color.setHex(0xffffff); // 화이트
        } else {
          lamp.color.setHex(0xef4444); // 레드
        }
      });
    }

    // 화면 흔들림 감쇠
    if (this.screenShake > 0.01) {
      this.camera.position.x += (Math.random() - 0.5) * this.screenShake;
      this.camera.position.y += (Math.random() - 0.5) * this.screenShake;
      this.screenShake *= 0.92;
    }

    if (this.floatingOrigin && this.planeGroup && typeof window.geoLocalToLatLon === 'function') {
      const anchorBase = this.geoSimAnchorBase || (typeof window !== 'undefined' && window.GEO_SIM_ANCHOR) || { x: 160, z: 0 };
      const camLatLon = window.geoLocalToLatLon(
        this.planeGroup.position.x - anchorBase.x,
        this.planeGroup.position.z - (anchorBase.z || 0)
      );
      this.floatingOrigin.rebase(camLatLon.lat, camLatLon.lon);
    }
    this.syncGeoTilesTangentPlane();
    this.applyFloatingOrigin();
    updateWorldAndRenderFrame(this, dt, now);
  }
}

