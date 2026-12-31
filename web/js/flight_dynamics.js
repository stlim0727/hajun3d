/**
 * Sky Jet Explorer 3D - Flight Dynamics, Propulsion Audio & Landing Outcome Strategies (OCP / DIP)
 *
 * Extracts aircraft-category branching and pure landing/crash evaluation out of physics.js / audio.js
 * into cohesive, constructor-injected strategy classes.
 */
(function (root) {
  'use strict';

  const DEFAULT_LANDING_TOLERANCE = Object.freeze({
    maxSafeSinkMs: 4.5,
    maxSafeG: 3.2,
    ruggedLandingMessage: null,
  });

  function mapHelicopterInputs(inputs, axes, fallbackThrottle) {
    const rawCollective = inputs[axes.collective || 'throttle'] ?? fallbackThrottle ?? 0;
    return {
      collective: Math.max(0, Math.min(1, rawCollective)),
      elevator: inputs[axes.cyclicPitch || 'elevator'] ?? 0,
      aileron: inputs[axes.cyclicRoll || 'aileron'] ?? 0,
      rudder: inputs[axes.antiTorque || 'rudder'] ?? 0,
    };
  }

  function createHeliRealismState(realism, core) {
    if (!realism || typeof realism.createRealismState !== 'function') return null;
    const initCol = core && Number.isFinite(core.collectiveInput) ? core.collectiveInput : 0.1;
    return realism.createRealismState(initCol);
  }

  /**
   * Strategy for stepping helicopter flight dynamics via injected physics core & specs.
   */
  class HelicopterDynamicsStrategy {
    constructor(opts = {}) {
      this.core = opts.core;
      this.config = opts.config || {};
      this.specs = opts.specs || (opts.core ? opts.core.specs : null);
      this.descriptor = opts.descriptor || null;
      this.detectRotorStrike = typeof opts.detectRotorStrike === 'function' ? opts.detectRotorStrike : null;
      this.realism = opts.realism || root.HelicopterRealism || null;
      this.realismState = createHeliRealismState(this.realism, this.core);
      this._initWaterContact(opts);
    }

    _initWaterContact(opts) {
      this.waterContact = opts.waterContact || root.WaterContact || null;
      this.waterState = this.waterContact?.createState ? this.waterContact.createState() : null;
      const fallbackDesc = { capabilities: { isHelicopter: true } };
      this.waterProfile = this.waterContact?.resolveProfile
        ? this.waterContact.resolveProfile(this.descriptor || fallbackDesc, this.specs)
        : null;
    }

    _prepareInputs(dt, inputs, context) {
      const axes = this.config.controls ? (this.config.controls.axes || {}) : {};
      const rawInputs = mapHelicopterInputs(inputs, axes, context.throttle);
      if (!this.realism) return { heliInputs: rawInputs, mode: null };
      const mode = context.realismMode || this.realism.getMode();
      this.realism.applyModeToCore(this.core, mode);
      if (this.realismState?.tailRotorFailed) this.core.yawAssist = false;
      const heliInputs = this.realismState
        ? this.realism.filterInputs(this.realismState, rawInputs, dt, mode)
        : rawInputs;
      return { heliInputs, mode };
    }

    _computeAgl(telemetry, surfaceAt) {
      const surf = surfaceAt(telemetry.position[0], telemetry.position[2]);
      const surfY = Number.isFinite(surf?.surfaceY) ? surf.surfaceY : 0;
      const skidBottomY = this.specs && Number.isFinite(this.specs.skidBottomY) ? this.specs.skidBottomY : -1.378;
      return Math.max(0, telemetry.position[1] + skidBottomY - surfY);
    }

    _resolveSurfaceSampler(context) {
      if (typeof context.surfaceAt === 'function') return context.surfaceAt;
      const groundAt = context.groundAt || (() => 0);
      return (x, z) => {
        const y = groundAt(x, z);
        return { isWater: false, waterY: -Infinity, surfaceY: y, seabedY: y };
      };
    }

    _stepWaterContact(dt, telemetry, surfaceAt) {
      if (!this.waterContact || !this.waterState || !this.waterProfile) {
        return { onWater: false, events: [], submersion: 0, flooding: 0, sprayIntensity: 0 };
      }
      const surf = surfaceAt(this.core.position[0], this.core.position[2]);
      const body = {
        position: this.core.position,
        velocity: this.core.velocity,
        quaternion: this.core.quaternion,
        angularVelocity: this.core.angularVelocity,
        ixx: this.specs?.ixx,
        iyy: this.specs?.iyy,
        izz: this.specs?.izz,
      };
      const out = this.waterContact.stepBodyWaterContact(this.waterState, body, surf, this.waterProfile, dt);
      if (out.onWater) {
        telemetry.velocity = [...this.core.velocity];
        telemetry.angularVelocity = [...this.core.angularVelocity];
        telemetry.vsi = this.core.velocity[1];
        telemetry.ias = Math.hypot(this.core.velocity[0], this.core.velocity[2]);
      }
      telemetry.onWater = Boolean(out.onWater);
      telemetry.waterSubmersion = out.submersion || 0;
      telemetry.waterFlooding = out.flooding || 0;
      telemetry.waterSprayIntensity = out.sprayIntensity || 0;
      return { ...out, waterSurface: surf };
    }

    _buildRotorWaterCrashEvent(strike, telemetry, waterSurface) {
      const strikePart = strike.reason === 'tail-rotor-strike'
        ? 'tail-rotor'
        : (strike.reason === 'rollover' ? 'rollover' : 'main-rotor');
      return {
        type: 'waterCrash',
        strikePart,
        isHelicopter: true,
        isAmphibious: false,
        hasFloats: Boolean(this.waterProfile?.hasFloats),
        sinkRate: Math.max(0, -(telemetry.vsi ?? telemetry.velocity?.[1] ?? 0)),
        speedMs: Math.hypot(telemetry.velocity?.[0] || 0, telemetry.velocity?.[2] || 0),
        waterY: waterSurface?.waterY,
      };
    }

    _isControlledWaterSettling(telemetry) {
      if (!this.waterState?.ditchingContact) return false;
      return !this.core.engineOn || (telemetry.rotorRpmPct || 0) < 70;
    }

    _handleGrazingTailStrike(strike, telemetry, isWater) {
      const sinkRate = Math.max(0, -(telemetry.vsi ?? telemetry.velocity?.[1] ?? 0));
      if (strike.reason !== 'tail-rotor-strike' || sinkRate >= 5.5 || (strike.tiltDeg || 0) >= 45) {
        return null;
      }
      // Tail stinger skips off the surface, gently nudging the nose back toward level instead of exploding.
      if (Array.isArray(this.core.angularVelocity)) {
        this.core.angularVelocity[0] = Math.max(-2.2, Math.min(this.core.angularVelocity[0], -0.25) - 0.35);
        telemetry.angularVelocity = [...this.core.angularVelocity];
      }
      if (Array.isArray(this.core.position)) {
        this.core.position[1] += 0.06;
        telemetry.position = [...this.core.position];
      }
      const firstFailure = Boolean(this.realismState && !this.realismState.tailRotorFailed);
      if (this.realismState) this.realismState.tailRotorFailed = true;
      this.core.yawAssist = false;
      return { reason: 'tail-rotor-strike', isWater, firstFailure, sinkRate, point: strike.point };
    }

    _resolveWaterRotorStrike(strike, telemetry, waterOut, waterEvents) {
      if (this._isControlledWaterSettling(telemetry)) {
        this.core.rotorOmega = Math.max(0, (this.core.rotorOmega || 0) * 0.72);
        telemetry.rotorRpmPct = (this.core.rotorOmega / (this.core.omegaNominal || 51.52)) * 100;
        return;
      }
      waterEvents.push(this._buildRotorWaterCrashEvent(strike, telemetry, waterOut.waterSurface));
    }

    _evaluateRotorContact(telemetry, waterOut, waterEvents, visualSurfaceAt, isDestroyed) {
      const empty = { rotorStrike: null, tailStrike: null };
      if (isDestroyed || !this.detectRotorStrike || waterEvents.some((ev) => ev.type === 'waterCrash')) {
        return empty;
      }
      const isWater = Boolean(waterOut.waterSurface?.isWater);
      if (isWater && this.waterState?.stoppedEmitted) return empty;

      const strike = this.detectRotorStrike(telemetry, visualSurfaceAt, this.specs);
      if (!strike) return empty;

      const tailStrike = this._handleGrazingTailStrike(strike, telemetry, isWater);
      if (tailStrike) return { rotorStrike: null, tailStrike };

      strike.lowEnergy = Math.max(0, -(telemetry.vsi ?? telemetry.velocity?.[1] ?? 0)) < 5.5;
      if (!isWater) return { rotorStrike: strike, tailStrike: null };

      this._resolveWaterRotorStrike(strike, telemetry, waterOut, waterEvents);
      return empty;
    }

    _stepRealism(telemetry, heliInputs, dt, mode, opts) {
      if (!this.realism || !this.realismState) return null;
      return this.realism.applyRealismPostStep(
        this.core, telemetry, this.realismState, heliInputs, dt, this.specs, mode, opts
      );
    }

    step(dt, inputs, context) {
      const { heliInputs, mode } = this._prepareInputs(dt, inputs, context);
      this.core.engineOn = Boolean(context.engineOn);

      const surfaceAt = this._resolveSurfaceSampler(context);
      const solidGroundAt = (x, z) => {
        const s = surfaceAt(x, z);
        return s.isWater ? s.seabedY : s.surfaceY;
      };
      const visualSurfaceAt = (x, z) => surfaceAt(x, z).surfaceY;

      const preStep = this.realism?.capturePreStepSnapshot ? this.realism.capturePreStepSnapshot(this.core) : null;
      const telemetry = this.core.step(dt, heliInputs, solidGroundAt);
      const agl = this._computeAgl(telemetry, surfaceAt);
      this.core.agl = agl;
      const pos = this.core.position || telemetry.position || [0, 0, 0];
      const currentSurf = surfaceAt(pos[0], pos[2]);
      const realismOut = this._stepRealism(telemetry, heliInputs, dt, mode, {
        preStep,
        onWater: Boolean(this.waterState?.onWater || currentSurf?.isWater),
        overWater: Boolean(currentSurf?.isWater),
        visualAgl: agl,
      });
      const waterOut = this._stepWaterContact(dt, telemetry, surfaceAt);

      const waterEvents = [...(waterOut.events || [])];
      const { rotorStrike, tailStrike } = this._evaluateRotorContact(
        telemetry, waterOut, waterEvents, visualSurfaceAt, context.isDestroyed
      );

      telemetry.agl = agl;
      return {
        telemetry,
        realism: realismOut,
        water: waterOut,
        waterEvents,
        agl,
        groundSpeed: Math.hypot(telemetry.velocity[0], telemetry.velocity[2]),
        speed: (telemetry.ias || 0) / 77.777,
        verticalSpeed: Number.isFinite(telemetry.vsi) ? telemetry.vsi : (telemetry.velocity[1] || 0),
        n1: Number.isFinite(telemetry.rotorRpmPct) ? telemetry.rotorRpmPct : 100,
        isOnGround: Boolean(telemetry.onGround || waterOut.onWater),
        rotorStrike,
        tailStrike,
      };
    }
  }

  const TOUCHDOWN_SCORED_OUTCOMES = Object.freeze({
    butter: Object.freeze({
      kind: 'scored',
      scoreDelta: 2000,
      popup: '🧈 [BUTTER LANDING] 환상적인 소프트 터치다운! 승객들이 기립 박수를 보냅니다!',
    }),
    normal: Object.freeze({
      kind: 'scored',
      scoreDelta: 1000,
      popup: '🛬 정상 착륙 성공! 스포일러가 자동 전개되었습니다. S 또는 R 키로 역추진 제동하세요.',
    }),
    smooth: Object.freeze({
      kind: 'scored',
      scoreDelta: 1000,
      popup: '🛬 정상 착륙 성공! 스포일러가 자동 전개되었습니다. S 또는 R 키로 역추진 제동하세요.',
    }),
    soft: Object.freeze({
      kind: 'scored',
      scoreDelta: 1000,
      popup: '🛬 정상 착륙 성공! 스포일러가 자동 전개되었습니다. S 또는 R 키로 역추진 제동하세요.',
    }),
    firm: Object.freeze({
      kind: 'scored',
      scoreDelta: 500,
      popup: '⚠️ 다소 강한 접지 (FIRM TOUCHDOWN)! 안전하게 감속하십시오.',
    }),
    severeHard: Object.freeze({
      kind: 'scored',
      scoreDelta: 200,
      popup: '🚨 하드 랜딩 경고 (HARD LANDING)! 기체 및 랜딩 기어 점검이 필요합니다.',
    }),
  });

  function evaluateCrashSeverity({ sinkRate, contactG, gearPhase, currentEmergency, pitch, roll, tolerance }) {
    const tol = tolerance || DEFAULT_LANDING_TOLERANCE;
    const gearUpImpact = gearPhase === 'UP' && currentEmergency !== 'gear_failure' && sinkRate > 2.8;
    const isCatastrophic =
      sinkRate > tol.maxSafeSinkMs ||
      contactG >= tol.maxSafeG ||
      gearUpImpact ||
      pitch < -0.15 ||
      Math.abs(roll) > 0.55;

    if (isCatastrophic) {
      return {
        kind: 'explosion',
        cause: sinkRate > tol.maxSafeSinkMs ? '과도한 강하율 지면 격돌 추락' : '지면 과충격 파쇄 추락',
      };
    }
    return {
      kind: 'survivedCrash',
      scoreDelta: 0,
      popup: tol.ruggedLandingMessage || '💥 과도한 충격 접지 (CRASH LANDING)!',
    };
  }

  /**
   * Pure landing touchdown outcome evaluator (eliminates hardcoded aircraft ID checks in physics.js).
   */
  function evaluateTouchdownOutcome(params) {
    const scored = TOUCHDOWN_SCORED_OUTCOMES[params.rating];
    if (scored) return scored;
    if (params.rating === 'crash') return evaluateCrashSeverity(params);
    return { kind: 'none', scoreDelta: 0, popup: null };
  }

  function classifyWaterCrashCause(ev) {
    if (root.WaterContact?.classifyWaterCrashCause) {
      return root.WaterContact.classifyWaterCrashCause(ev);
    }
    const maxSink = ev.isAmphibious ? 5.5 : 4.5;
    const maxSpeed = ev.isAmphibious ? 85 : 115;
    const maxRoll = ev.isAmphibious ? 18 : 16;
    if ((ev.sinkRate || 0) > maxSink) return '해상 과속 강하 격돌 추락';
    if ((ev.speedMs || 0) > maxSpeed) return '해상 고속 격돌 추락';
    if (Math.abs(ev.rollDeg || 0) > maxRoll) return '해상 주익 접촉 전복 추락';
    return '해상 기수 급강하 격돌 추락';
  }

  function evaluateBodyImpactExplosion(ev, speedKmh, verticalSpeed, pitch, roll) {
    const noseSpeedLimit = ev.type === 'bodyDamage' ? 55 : 70;
    const noseSinkLimit = ev.type === 'bodyDamage' ? 3.0 : 4.0;
    const nosePitchLimit = ev.type === 'bodyDamage' ? -0.15 : -0.20;

    if (ev.id === 'nose') {
      if (speedKmh > noseSpeedLimit || Math.abs(verticalSpeed) > noseSinkLimit || pitch < nosePitchLimit) {
        return '기수 지면 급강하 격돌 추락';
      }
    }
    if (ev.type === 'bodyDamage' && (ev.id === 'wingL' || ev.id === 'wingR')) {
      if (speedKmh > 100 && Math.abs(roll) > 0.45) {
        return '주익 지면 접촉 전복 추락';
      }
    }
    return null;
  }

  /**
   * Resolves propulsion audio update via injected strategy handlers rather than aircraft ID branching.
   */
  class PropulsionAudioRouter {
    constructor({ createHelicopterSynth = null } = {}) {
      this._createHelicopterSynth = createHelicopterSynth;
      this._helicopterSynth = null;
    }

    update(mode, state) {
      if (mode === 'helicopter') {
        return this._updateHelicopter(state);
      }
      if (this._helicopterSynth) {
        this._helicopterSynth.silence(state.now, 0.08);
      }
      if (mode === 'piston') {
        state.silenceJet(state.now);
        state.updatePiston(state.now, state.isRunning, state.pistonVariant);
        return 'piston';
      }
      state.silencePiston(state.now);
      state.updateJet(state.now, state.isRunning);
      return 'jet';
    }

    _buildHelicopterAudioArgs(state) {
      const tel = state.helicopterTelemetry || {};
      const audioCfg = state.helicopterConfig?.audio || {};
      return {
        tel: {
          rotorRpmPct: tel.rotorRpmPct ?? 100,
          torquePct: tel.torquePct ?? (40 + (state.throttle || 0) * 50),
          engineOn: state.isRunning,
          lowRpmAlarm: Boolean(tel.realism?.lowRpmAlarm),
          vrsIntensity: tel.realism?.vrsIntensity || 0,
          rbsIntensity: tel.realism?.rbsIntensity || 0,
        },
        opts: {
          rotorBlades: audioCfg.rotorBlades ?? 5,
          nominalRpm: audioCfg.nominalRpm ?? 492,
        },
      };
    }

    _updateHelicopter(state) {
      state.silenceJet(state.now);
      state.silencePiston(state.now);
      if (!this._helicopterSynth && typeof this._createHelicopterSynth === 'function') {
        this._helicopterSynth = this._createHelicopterSynth(state.audioCtx, state.engineBus, state.engineNoiseBuffer);
      }
      if (!this._helicopterSynth) return 'helicopter';
      if (!state.soundEnabled || state.isDestroyed) {
        this._helicopterSynth.silence(state.now, 0.08);
        return 'helicopter';
      }
      const { tel, opts } = this._buildHelicopterAudioArgs(state);
      this._helicopterSynth.update(tel, state.now, opts, 1);
      return 'helicopter';
    }

    getHelicopterSynth() {
      return this._helicopterSynth;
    }
  }

  const exported = {
    HelicopterDynamicsStrategy,
    PropulsionAudioRouter,
    evaluateTouchdownOutcome,
    classifyWaterCrashCause,
    evaluateBodyImpactExplosion,
  };

  root.FlightDynamics = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
