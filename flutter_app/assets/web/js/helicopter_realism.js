/**
 * Sky Jet Explorer 3D - Realistic Helicopter Aerodynamics, Flight Mode & Controls Layer
 *
 * Defaults to REALISTIC mode (SAS OFF, manual anti-torque pedals) and augments
 * HelicopterPhysics with continuous real-world helicopter phenomena:
 *   - Rotor flapping / inflow lag (prevents drone-like instant response)
 *   - Vortex Ring State (VRS / Settling with Power): lift collapse & turbulent buffeting
 *   - Effective Translational Lift (ETL) shudder & transverse-flow roll/pitch coupling
 *   - Retreating Blade Stall (RBS) near high advance ratio (pitch-up + retreating-side roll)
 *   - Unstabilized hover drift, micro-turbulence & collective-rate cross-coupling
 *   - Dynamic Rollover hazard on tilted skid contact & hard-landing skid damage
 *   - Low Rotor RPM aerodynamic stall acceleration & Over-Torque gearbox failure
 */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'hajun3d_heli_realism_mode';
  const MODES = Object.freeze({
    REALISTIC: 'realistic',
    ASSISTED: 'assisted',
  });
  const DEFAULT_MODE = MODES.REALISTIC;
  const G = 9.80665;
  const RHO0 = 1.225;

  let cachedMode = null;

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function smoothstep(edge0, edge1, x) {
    if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function quatRotate(q, v) {
    const [qx, qy, qz, qw] = q;
    const [vx, vy, vz] = v;
    const tx = 2 * (qy * vz - qz * vy);
    const ty = 2 * (qz * vx - qx * vz);
    const tz = 2 * (qx * vy - qy * vx);
    return [
      vx + qw * tx + (qy * tz - qz * ty),
      vy + qw * ty + (qz * tx - qx * tz),
      vz + qw * tz + (qx * ty - qy * tx),
    ];
  }

  function quatInvRotate(q, v) {
    return quatRotate([-q[0], -q[1], -q[2], q[3]], v);
  }

  function getStorage() {
    try {
      if (root?.localStorage) return root.localStorage;
      if (typeof localStorage !== 'undefined') return localStorage;
    } catch (_) {
      // Storage unavailable in restricted WebView contexts.
    }
    return null;
  }

  function normalizeMode(raw) {
    return raw === MODES.ASSISTED ? MODES.ASSISTED : MODES.REALISTIC;
  }

  function getMode() {
    if (cachedMode) return cachedMode;
    const store = getStorage();
    const saved = store ? store.getItem(STORAGE_KEY) : null;
    cachedMode = saved ? normalizeMode(saved) : DEFAULT_MODE;
    return cachedMode;
  }

  function setMode(mode) {
    const normalized = normalizeMode(mode);
    cachedMode = normalized;
    const store = getStorage();
    try {
      if (store) store.setItem(STORAGE_KEY, normalized);
    } catch (_) {
      // Ignore storage write failure.
    }
    return normalized;
  }

  function toggleMode() {
    return setMode(getMode() === MODES.REALISTIC ? MODES.ASSISTED : MODES.REALISTIC);
  }

  function isRealisticMode(mode) {
    return normalizeMode(mode ?? getMode()) === MODES.REALISTIC;
  }

  function getAssistFlags(mode) {
    const realistic = isRealisticMode(mode);
    return {
      mode: realistic ? MODES.REALISTIC : MODES.ASSISTED,
      sasEnabled: !realistic,
      yawAssist: !realistic,
      realismScale: realistic ? 1.0 : 0.25,
    };
  }

  function applyModeToCore(core, mode) {
    if (!core) return getAssistFlags(mode);
    const flags = getAssistFlags(mode);
    core.sasEnabled = flags.sasEnabled;
    core.yawAssist = flags.yawAssist;
    return flags;
  }

  function createRealismState(initialCollective = 0.1) {
    return {
      simTime: 0,
      filteredCollective: clamp(initialCollective, 0, 1),
      filteredElevator: 0,
      filteredAileron: 0,
      filteredRudder: 0,
      collectiveRate: 0,
      prevOnGround: true,
      prevVsi: 0,
      overTorqueStress: 0,
      overTorqueWarned: false,
      overTorqueFailed: false,
    };
  }

  function lowPass(prev, target, dt, tau) {
    if (tau <= 0 || dt <= 0) return target;
    const alpha = 1 - Math.exp(-dt / tau);
    return prev + (target - prev) * alpha;
  }

  function filterInputs(state, rawInputs, dt, mode) {
    const realistic = isRealisticMode(mode);
    const tauCol = realistic ? 0.105 : 0.045;
    const tauCyc = realistic ? 0.085 : 0.035;
    const tauPed = realistic ? 0.045 : 0.025;

    const prevCol = state.filteredCollective;
    const col = lowPass(prevCol, clamp(rawInputs.collective ?? 0, 0, 1), dt, tauCol);
    const elev = lowPass(state.filteredElevator, clamp(rawInputs.elevator ?? 0, -1, 1), dt, tauCyc);
    const ail = lowPass(state.filteredAileron, clamp(rawInputs.aileron ?? 0, -1, 1), dt, tauCyc);
    const rud = lowPass(state.filteredRudder, clamp(rawInputs.rudder ?? 0, -1, 1), dt, tauPed);

    state.filteredCollective = col;
    state.filteredElevator = elev;
    state.filteredAileron = ail;
    state.filteredRudder = rud;
    state.collectiveRate = dt > 1e-4 ? clamp((col - prevCol) / dt, -2.5, 2.5) : 0;

    return { collective: col, elevator: elev, aileron: ail, rudder: rud };
  }

  function computeVrsIntensity(vDesc, vHover, vTangential, agl, collective) {
    const ratio = vDesc / Math.max(1.5, vHover);
    const onset = smoothstep(0.28, 0.56, ratio);
    const bell = Math.exp(-Math.pow((ratio - 0.82) / 0.38, 2));
    const airspeedRelief = 1 - smoothstep(4.0, 14.5, vTangential);
    const aglFactor = smoothstep(2.5, 8.0, agl);
    const powerFactor = smoothstep(0.14, 0.44, collective);
    return clamp(onset * bell * airspeedRelief * aglFactor * powerFactor, 0, 1);
  }

  function computeRetreatingBladeStall(vForward, tipSpeed, loadFactor, airborne) {
    if (!airborne || vForward <= 20) return 0;
    const mu = vForward / Math.max(10, tipSpeed);
    const effectiveMu = mu * (1 + 0.30 * Math.max(0, loadFactor - 1));
    return smoothstep(0.285, 0.385, effectiveMu);
  }

  function evaluateHardLanding(state, core, telemetry) {
    const wasAirborne = !state.prevOnGround;
    const nowOnGround = Boolean(core.onGround);
    const impactSink = Math.max(0, -state.prevVsi);
    state.prevOnGround = nowOnGround;
    state.prevVsi = telemetry.vsi ?? core.velocity?.[1] ?? 0;

    if (!wasAirborne || !nowOnGround || impactSink < 3.6) return null;
    if (impactSink >= 5.8) {
      return { severity: 'crash', sinkRate: impactSink };
    }
    return { severity: 'hard', sinkRate: impactSink };
  }

  function selectPrimaryAlert(flags) {
    if (flags.overTorqueFailure) return '엔진/변속기 과토크 고장! 오토로테이션';
    if (flags.lowRpmAlarm) return 'LOW RPM! 콜렉티브 내려';
    if (flags.vrsIntensity > 0.25) return 'VRS! 전진 탈출';
    if (flags.rbsIntensity > 0.25) return '후퇴익 실속! 감속';
    if (flags.dynamicRolloverRisk > 0.35) return '전복 위험! 콜렉티브 내려';
    if (flags.overTorqueCaution) return 'OVER-TQ! 출력 감소';
    if (flags.etlIntensity > 0.45) return 'ETL 전이양력';
    return null;
  }

  function computeAerodynamicTerms(core, state, filtered, specs, flags) {
    const q = core.quaternion || [0, 0, 0, 1];
    const vBody = quatInvRotate(q, core.velocity || [0, 0, 0]);
    const vForward = -vBody[2];
    const vRight = vBody[0];
    const vUp = vBody[1];
    const vTangential = Math.hypot(vForward, vRight);

    const massKg = specs?.massKg || 1150;
    const radius = specs?.rotorRadiusM || 4.025;
    const discArea = Math.PI * radius * radius;
    const weightN = massKg * G;
    const vHover = Math.sqrt(weightN / (2 * RHO0 * discArea));
    const tipSpeed = (core.rotorOmega || 0) * radius;
    const loadFactor = clamp((core.thrustN || 0) / weightN, 0, 2.5);
    const airborne = !core.onGround && (core.agl || 0) > 0.25;
    const scale = flags.realismScale;

    const vrsIntensity = airborne
      ? computeVrsIntensity(-vUp, vHover, vTangential, core.agl || 0, filtered.collective)
      : 0;
    const etlIntensity = airborne
      ? Math.exp(-Math.pow((vTangential - 9.2) / 3.1, 2))
      : 0;
    const rbsIntensity = computeRetreatingBladeStall(vForward, tipSpeed, loadFactor, airborne);

    const rightWorld = quatRotate(q, [1, 0, 0]);
    const bankRightRad = -Math.asin(clamp(rightWorld[1], -1, 1));
    const thrustRatio = (core.thrustN || 0) / weightN;
    const dynamicRolloverRisk = (core.onGround && thrustRatio > 0.55)
      ? clamp((thrustRatio - 0.55) * Math.max(0, Math.abs(bankRightRad) - 0.10) * 6.0, 0, 1)
      : 0;

    return {
      vForward, vRight, vUp, vTangential, loadFactor, airborne, scale,
      vrsIntensity, etlIntensity, rbsIntensity, bankRightRad, dynamicRolloverRisk,
    };
  }

  function applyBodyPerturbations(core, state, filtered, terms, dt) {
    if (!Array.isArray(core.velocity) || !Array.isArray(core.angularVelocity)) return;
    const t = state.simTime;
    const s = terms.scale;

    // 1. VRS lift collapse (pulling more collective worsens sink rate!) + violent buffeting
    if (terms.vrsIntensity > 0.01) {
      const sinkAccel = terms.vrsIntensity * (0.48 + 0.92 * filtered.collective) * G * s;
      core.velocity[1] -= sinkAccel * dt;
      const buffet = terms.vrsIntensity * s;
      core.angularVelocity[0] += Math.sin(t * 7.3) * 0.95 * buffet * dt;
      core.angularVelocity[1] += Math.cos(t * 5.1) * 0.55 * buffet * dt;
      core.angularVelocity[2] += Math.sin(t * 8.9 + 1.2) * 1.15 * buffet * dt;
    }

    // 2. ETL transverse-flow right roll + blowback pitch-up + shudder
    if (terms.etlIntensity > 0.02) {
      const etl = terms.etlIntensity * s;
      core.angularVelocity[0] += (0.20 + Math.sin(t * 16.5) * 0.14) * etl * dt;
      core.angularVelocity[2] += (-0.24 + Math.cos(t * 19.0) * 0.14) * etl * dt;
    }

    // 3. Retreating blade stall: nose-up pitch + retreating-side (left, +Z) roll + heavy shudder
    if (terms.rbsIntensity > 0.01) {
      const rbs = terms.rbsIntensity * s;
      core.angularVelocity[0] += (1.15 + Math.sin(t * 21.0) * 0.35) * rbs * dt;
      core.angularVelocity[2] += (1.35 + Math.cos(t * 23.5) * 0.40) * rbs * dt;
    }

    // 4. Unstabilized hover micro-turbulence & collective-rate cross-coupling (SAS OFF realism)
    if (terms.airborne && s > 0.5) {
      const hoverWeight = 1 - smoothstep(10, 26, terms.vTangential);
      const gustP = (Math.sin(t * 0.73) * 0.55 + Math.sin(t * 1.91 + 0.8) * 0.45) * 0.13 * hoverWeight;
      const gustR = (Math.cos(t * 0.61 + 1.4) * 0.55 + Math.sin(t * 2.17) * 0.45) * 0.16 * hoverWeight;
      const gustY = Math.sin(t * 0.89 + 2.1) * 0.10 * hoverWeight;
      const colKick = state.collectiveRate * 0.16;
      core.angularVelocity[0] += (gustP + colKick * 0.45) * dt;
      core.angularVelocity[1] += (gustY - colKick * 0.90) * dt;
      core.angularVelocity[2] += (gustR + colKick * 0.65) * dt;
    }

    // 5. Dynamic rollover pivot torque on tilted skid under high collective
    if (terms.dynamicRolloverRisk > 0.01) {
      const rollSign = Math.sign(terms.bankRightRad) || 1;
      core.angularVelocity[2] -= rollSign * terms.dynamicRolloverRisk * 2.4 * s * dt;
    }

    core.angularVelocity[0] = clamp(core.angularVelocity[0], -3.0, 3.0);
    core.angularVelocity[1] = clamp(core.angularVelocity[1], -3.0, 3.0);
    core.angularVelocity[2] = clamp(core.angularVelocity[2], -3.0, 3.0);
  }

  function updateRotorAndEngineLimits(core, state, filtered, terms, dt) {
    const omegaNom = core.omegaNominal || 51.52;
    const rpmPct = (core.rotorOmega / omegaNom) * 100;
    const torquePct = core.torquePct || 0;

    // Low-RPM aerodynamic blade stall: drag spikes rapidly if pilot keeps pulling collective
    if (terms.airborne && rpmPct < 90 && filtered.collective > 0.30 && terms.scale > 0.5) {
      const droopSeverity = smoothstep(90, 72, rpmPct) * (filtered.collective - 0.30);
      core.rotorOmega = Math.max(0, core.rotorOmega - droopSeverity * 9.5 * dt);
    }

    // Over-torque (>102%) cumulative transmission/engine stress
    if (torquePct > 102 && core.engineOn) {
      const excess = (torquePct - 102) / 18;
      state.overTorqueStress = clamp(state.overTorqueStress + (0.14 + excess * 0.22) * terms.scale * dt, 0, 1);
    } else {
      state.overTorqueStress = Math.max(0, state.overTorqueStress - 0.16 * dt);
    }

    let overTorqueFailure = false;
    if (state.overTorqueStress >= 1.0 && core.engineOn && terms.scale > 0.5) {
      core.engineOn = false;
      state.overTorqueFailed = true;
      overTorqueFailure = true;
    }

    const updatedRpmPct = (core.rotorOmega / omegaNom) * 100;
    return {
      rpmPct: updatedRpmPct,
      lowRpmAlarm: terms.airborne && updatedRpmPct < 93.5,
      overTorqueCaution: torquePct > 101.5,
      overTorqueStress: state.overTorqueStress,
      overTorqueFailure,
    };
  }

  function applyRealismPostStep(core, telemetry, state, filtered, dt, specs, mode) {
    const flags = getAssistFlags(mode);
    state.simTime += dt;

    const terms = computeAerodynamicTerms(core, state, filtered, specs, flags);
    applyBodyPerturbations(core, state, filtered, terms, dt);
    const limits = updateRotorAndEngineLimits(core, state, filtered, terms, dt);
    const hardLanding = evaluateHardLanding(state, core, telemetry);

    if (Array.isArray(core.velocity)) {
      telemetry.velocity = [...core.velocity];
      telemetry.vsi = core.velocity[1];
      telemetry.ias = Math.hypot(core.velocity[0], core.velocity[2]);
    }
    if (Array.isArray(core.angularVelocity)) {
      telemetry.angularVelocity = [...core.angularVelocity];
    }
    if (Number.isFinite(limits.rpmPct)) {
      telemetry.rotorRpmPct = limits.rpmPct;
    }
    telemetry.collectiveInput = filtered.collective;
    telemetry.engineOn = Boolean(core.engineOn);

    const realism = {
      mode: flags.mode,
      sasEnabled: Boolean(core.sasEnabled),
      yawAssist: Boolean(core.yawAssist),
      vrsIntensity: terms.vrsIntensity,
      etlIntensity: terms.etlIntensity,
      rbsIntensity: terms.rbsIntensity,
      dynamicRolloverRisk: terms.dynamicRolloverRisk,
      lowRpmAlarm: limits.lowRpmAlarm,
      overTorqueCaution: limits.overTorqueCaution,
      overTorqueStress: limits.overTorqueStress,
      overTorqueFailure: limits.overTorqueFailure,
      pedalInput: core.pedalInput ?? filtered.rudder ?? 0,
      trimPitch: core.trimPitch ?? 0,
      trimRoll: core.trimRoll ?? 0,
      hardLanding,
      primaryAlert: null,
    };
    realism.primaryAlert = selectPrimaryAlert(realism);
    telemetry.realism = realism;
    return realism;
  }

  function formatHudReadout(tel, hudState) {
    const r = tel?.realism || null;
    const modeTag = (r ? r.mode === MODES.REALISTIC : isRealisticMode()) ? '현실' : '보조';
    const nrPct = Math.round(tel?.rotorRpmPct ?? 100);
    const tqPct = Math.round(tel?.torquePct ?? 40);
    const title = `ROTOR (NR: ${nrPct}% | TQ: ${tqPct}%) [${modeTag}]`;

    let statusTag = tel?.onGround ? '[지상]' : '[비행]';
    let isDanger = false;
    if (r?.primaryAlert) {
      statusTag = `[${r.primaryAlert}]`;
      isDanger = Boolean(r.lowRpmAlarm || r.vrsIntensity > 0.25 || r.rbsIntensity > 0.25 || r.overTorqueFailure || r.dynamicRolloverRisk > 0.35);
    } else if (hudState?.vrsCaution?.active) {
      statusTag = '[VRS 주의]';
      isDanger = true;
    }

    const colPct = Math.round((tel?.collectiveInput ?? 0) * 100);
    const ped = r?.pedalInput ?? 0;
    const pedPct = Math.round(Math.abs(ped) * 100);
    const pedDir = pedPct < 2 ? 'C' : (ped < 0 ? 'L' : 'R');
    const hovPct = Number.isFinite(tel?.hoverCollectiveEst) ? Math.round(tel.hoverCollectiveEst * 100) : 57;
    const collectiveLine = `COL ${colPct}% | PED ${pedDir}${pedPct}% | HOV ${hovPct}%`;

    return { title, statusTag, isDanger, modeTag, collectiveLine };
  }

  function isHelicopterActive(game) {
    if (!game) return false;
    if (game._helicopterCore) return true;
    if (typeof game.isHelicopterPlane === 'function') return Boolean(game.isHelicopterPlane());
    return false;
  }

  function syncSettingsButton(mode) {
    if (typeof document === 'undefined') return;
    const realistic = isRealisticMode(mode);
    const settingsBtn = document.getElementById('settings-heli-mode-btn');
    if (settingsBtn) {
      settingsBtn.textContent = realistic ? '🚁 헬기: 현실 모드 (SAS OFF)' : '🚁 헬기: 보조 모드 (SAS ON)';
    }
    const touchModeBtn = document.getElementById('btn-touch-heli-mode');
    if (touchModeBtn) {
      touchModeBtn.classList.toggle('active', realistic);
      const label = touchModeBtn.querySelector('small');
      if (label) label.textContent = realistic ? '현실' : '보조';
    }
  }

  function syncTouchThrottleLabels(isHeli, hoverEst) {
    const labelEl = document.querySelector('#touch-throttle-card .touch-label');
    if (labelEl) labelEl.textContent = isHeli ? 'COLLECTIVE' : 'THROTTLE';
    const presets = document.querySelectorAll('#touch-throttle-card .btn-touch-preset');
    const hovStr = Number.isFinite(hoverEst) ? hoverEst.toFixed(2) : '0.57';
    const heliSpec = [
      { thr: '1.0', text: 'MAX', title: '최대 콜렉티브 100%' },
      { thr: hovStr, text: 'HOV', title: `호버 기준 ${Math.round(Number(hovStr) * 100)}%` },
      { thr: '0.40', text: '40%', title: '강하 콜렉티브 40%' },
      { thr: '0.0', text: 'FLAT', title: '플랫 피치 0%' },
    ];
    const jetSpec = [
      { thr: '1.0', text: 'TOGA', title: 'TOGA 100%' },
      { thr: '0.70', text: '70%', title: 'CLIMB 70%' },
      { thr: '0.40', text: '40%', title: 'APPROACH 40%' },
      { thr: '0.0', text: 'IDLE', title: 'IDLE 0%' },
    ];
    const spec = isHeli ? heliSpec : jetSpec;
    presets.forEach((btn, idx) => {
      const item = spec[idx];
      if (!item) return;
      btn.setAttribute('data-thr', item.thr);
      btn.textContent = item.text;
      btn.title = item.title;
    });
  }

  function syncControlsUI(game) {
    const mode = getMode();
    syncSettingsButton(mode);
    if (typeof document === 'undefined') return;

    const isHeli = isHelicopterActive(game);
    const hoverEst = game?._helicopterTelemetry?.hoverCollectiveEst;
    syncTouchThrottleLabels(isHeli, hoverEst);

    const rudderLeft = document.querySelector('#touch-rudder-card .rudder-label-strip span:first-child');
    const rudderRight = document.querySelector('#touch-rudder-card .rudder-label-strip span:last-child');
    if (rudderLeft) rudderLeft.textContent = isHeli ? '◄ L PED' : '◄ L';
    if (rudderRight) rudderRight.textContent = isHeli ? 'R PED ►' : 'R ►';

    for (const id of ['btn-touch-heli-trim', 'btn-touch-heli-mode']) {
      const el = document.getElementById(id);
      if (el) el.classList.toggle('hidden', !isHeli);
    }
  }

  function captureForceTrim(game, elev = 0, ail = 0) {
    const core = game?._helicopterCore;
    if (!core || typeof core.captureForceTrim !== 'function') return false;
    core.captureForceTrim(elev, ail);
    game.showPopup?.('🎯 헬기 Force Trim 적용 (현재 사이클릭 자세 고정)');
    return true;
  }

  function clearForceTrim(game) {
    const core = game?._helicopterCore;
    if (!core || typeof core.clearForceTrim !== 'function') return false;
    core.clearForceTrim();
    game.showPopup?.('🔄 헬기 Force Trim 초기화');
    return true;
  }

  function isFrictionPedalActive(game) {
    return isHelicopterActive(game) && isRealisticMode();
  }

  function formatRudderReadout(game, normRudder) {
    if (isHelicopterActive(game)) {
      const pct = Math.round(Math.abs(normRudder) * 100);
      if (pct < 2) return '0%';
      return `${normRudder < 0 ? 'L' : 'R'} ${pct}%`;
    }
    const deg = Math.round(normRudder * 30);
    return `${deg > 0 ? '+' : ''}${deg}°`;
  }

  function getThrottleDetents(game) {
    if (isHelicopterActive(game)) {
      return [
        { val: 0.0, range: 0.03 },
        { val: 1.0, range: 0.03 },
      ];
    }
    return [
      { val: 0.0, range: 0.04 },
      { val: 0.40, range: 0.035 },
      { val: 0.70, range: 0.035 },
      { val: 1.0, range: 0.04 },
    ];
  }

  function getHotasRudderTuning(game) {
    return isHelicopterActive(game)
      ? { deadzone: 0.05, exponent: 1.08, stepThrottle: 0.02 }
      : { deadzone: 0.10, exponent: 1.15, stepThrottle: 0.05 };
  }

  function mapHotasRudderValue(game, offsetYaw) {
    const { deadzone, exponent } = getHotasRudderTuning(game);
    if (Math.abs(offsetYaw) <= deadzone) return 0;
    const norm = clamp((Math.abs(offsetYaw) - deadzone) / (1.0 - deadzone), 0, 1);
    return Math.sign(offsetYaw) * Math.pow(norm, exponent);
  }

  function handleHotasSecondaryButton(game) {
    if (isHelicopterActive(game)) {
      clearForceTrim(game);
      return;
    }
    game?.toggleLandingGear?.();
  }

  function handleHotasThrottleStep(game, dir, label) {
    const { stepThrottle } = getHotasRudderTuning(game);
    game.throttle = clamp((game.throttle || 0) + dir * stepThrottle, 0, 1);
    game.syncTouchThrottleUI?.(game.throttle);
    const kind = isHelicopterActive(game) ? '콜렉티브' : '엔진 출력';
    game.showPopup?.(`${kind}: ${Math.round(game.throttle * 100)}% (${label})`);
  }

  function handleHotasTrimButton(game) {
    if (isHelicopterActive(game)) {
      toggleForceTrimForGame(game);
      return;
    }
    game?.showPopup?.('✈️ 에어버스 FBW 수평 비행 자동 트림(Auto-Trim) 적용');
  }

  function toggleForceTrimForGame(game) {
    const core = game?._helicopterCore;
    if (!core) return false;
    const stickY = game.hotasState?.connected ? (game.hotasState.pitch || 0) : (game.joystickData?.y || 0);
    const stickX = game.hotasState?.connected ? (game.hotasState.roll || 0) : (game.joystickData?.x || 0);
    const hasTrim = Math.abs(core.trimPitch || 0) > 0.02 || Math.abs(core.trimRoll || 0) > 0.02;
    const stickCentered = Math.hypot(stickX, stickY) < 0.08;
    if (hasTrim && stickCentered) {
      return clearForceTrim(game);
    }
    return captureForceTrim(game, stickY, stickX);
  }

  function toggleModeForGame(game) {
    const next = toggleMode();
    if (game?._helicopterCore) {
      applyModeToCore(game._helicopterCore, next);
    }
    syncControlsUI(game);
    const msg = next === MODES.REALISTIC
      ? '🚁 헬기 현실 모드 ON (SAS OFF · 안티토크 페달 수동 · VRS/후퇴익 실속 활성)'
      : '🛟 헬기 보조 모드 ON (SAS ON · 자동 안티토크 보정)';
    game?.showPopup?.(msg);
    return next;
  }

  const exported = Object.freeze({
    STORAGE_KEY,
    MODES,
    DEFAULT_MODE,
    getMode,
    setMode,
    toggleMode,
    isRealisticMode,
    getAssistFlags,
    applyModeToCore,
    createRealismState,
    filterInputs,
    computeVrsIntensity,
    computeRetreatingBladeStall,
    applyRealismPostStep,
    formatHudReadout,
    isHelicopterActive,
    isFrictionPedalActive,
    formatRudderReadout,
    getThrottleDetents,
    getHotasRudderTuning,
    mapHotasRudderValue,
    handleHotasSecondaryButton,
    handleHotasThrottleStep,
    handleHotasTrimButton,
    syncControlsUI,
    captureForceTrim,
    clearForceTrim,
    toggleForceTrimForGame,
    toggleModeForGame,
  });

  if (root) {
    root.HelicopterRealism = exported;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
