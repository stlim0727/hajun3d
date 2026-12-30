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

  /**
   * Strategy for stepping helicopter flight dynamics via injected physics core & specs.
   */
  class HelicopterDynamicsStrategy {
    constructor({ core, config = {}, specs = null, detectRotorStrike = null } = {}) {
      this.core = core;
      this.config = config;
      this.specs = specs || core?.specs || null;
      this.detectRotorStrike = typeof detectRotorStrike === 'function' ? detectRotorStrike : null;
    }

    step(dt, inputs, context) {
      const axes = this.config.controls?.axes || {};
      const heliInputs = mapHelicopterInputs(inputs, axes, context.throttle);
      this.core.engineOn = Boolean(context.engineOn);

      const groundAt = context.groundAt;
      const telemetry = this.core.step(dt, heliInputs, groundAt);
      const fallbackGroundY = groundAt(telemetry.position[0], telemetry.position[2]);
      const skidBottomY = this.specs?.skidBottomY ?? -1.378;
      const agl = telemetry.agl ?? Math.max(0, telemetry.position[1] + skidBottomY - fallbackGroundY);

      let rotorStrike = null;
      if (!context.isDestroyed && this.detectRotorStrike) {
        rotorStrike = this.detectRotorStrike(telemetry, groundAt, this.specs);
      }

      return {
        telemetry,
        agl,
        groundSpeed: Math.hypot(telemetry.velocity[0], telemetry.velocity[2]),
        speed: (telemetry.ias || 0) / 77.777,
        verticalSpeed: telemetry.vsi ?? telemetry.velocity[1] ?? 0,
        n1: telemetry.rotorRpmPct ?? 100,
        isOnGround: Boolean(telemetry.onGround),
        rotorStrike,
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
