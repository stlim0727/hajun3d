/**
 * Sky Jet Explorer 3D - Helicopter Realism Mode, HUD Alerts & Controls Adapter
 *
 * Pure helicopter aerodynamic realism (input lag, VRS, ETL, RBS, hover drift,
 * dynamic rollover, low-RPM stall, over-torque failure, water IGE, grazing tail
 * strike) lives in `@stlim0727/flightsim-core` (`FlightSimCore`).
 *
 * This browser adapter owns:
 *   - Persisted realistic/assisted mode preference (localStorage)
 *   - Korean HUD readouts, cockpit warning labels & touch/HOTAS control mappings
 *   - Thin delegation to `FlightSimCore` realism functions
 */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'hajun3d_heli_realism_mode';
  const MODES = Object.freeze({
    REALISTIC: 'realistic',
    ASSISTED: 'assisted',
  });
  const DEFAULT_MODE = MODES.REALISTIC;

  let cachedMode = null;
  let sasOverride = null;
  let yawAssistOverride = null;

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function coreApi() {
    const api = root?.FlightSimCore || root?.Flight3dPhysics;
    if (!api) {
      throw new Error('FlightSimCore bundle must be loaded before helicopter_realism.js');
    }
    return api;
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
    sasOverride = null;
    yawAssistOverride = null;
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

  function getEffectiveAssistState(mode, core) {
    const flags = getAssistFlags(mode);
    const sasEnabled = sasOverride === null ? flags.sasEnabled : sasOverride;
    const requestedYaw = yawAssistOverride === null ? flags.yawAssist : yawAssistOverride;
    const yawAssist = core?.tailRotorFailed ? false : requestedYaw;
    return { ...flags, sasEnabled, yawAssist };
  }

  function applyModeToCore(core, mode) {
    if (!core) return getEffectiveAssistState(mode, null);
    const flags = getEffectiveAssistState(mode, core);
    core.sasEnabled = flags.sasEnabled;
    core.yawAssist = flags.yawAssist;
    return flags;
  }

  function createRealismState(initialCollective = 0.1) {
    return coreApi().createHelicopterRealismState(initialCollective);
  }

  function filterInputs(state, rawInputs, dt, mode) {
    return coreApi().filterHelicopterInputs(state, rawInputs, dt, isRealisticMode(mode));
  }

  function computeVrsIntensity(vDesc, vHover, vTangential, agl, collective) {
    return coreApi().computeVrsIntensity(vDesc, vHover, vTangential, agl, collective);
  }

  function computeRetreatingBladeStall(vForward, tipSpeed, loadFactor, airborne) {
    return coreApi().computeRetreatingBladeStall(vForward, tipSpeed, loadFactor, airborne);
  }

  function selectPrimaryAlert(flags) {
    if (flags.overTorqueFailure) return '엔진/변속기 과토크 고장! 오토로테이션';
    if (flags.tailRotorFailed) return '테일 로터 손상! 안티토크 상실 · 출력 줄여 착륙';
    if (flags.lowRpmAlarm) return 'LOW RPM! 콜렉티브 내려';
    if (flags.vrsIntensity > 0.25) return 'VRS! 전진 탈출';
    if (flags.rbsIntensity > 0.25) return '후퇴익 실속! 감속';
    if (flags.dynamicRolloverRisk > 0.35) return '전복 위험! 콜렉티브 내려';
    if (flags.overTorqueCaution) return 'OVER-TQ! 출력 감소';
    if (flags.etlIntensity > 0.45) return 'ETL 전이양력';
    return null;
  }

  function applyRealismPostStep(core, telemetry, state, filtered, dt, specs, mode, opts = {}) {
    const flags = getAssistFlags(mode);
    const coreResult = coreApi().applyHelicopterRealismStep(
      core, telemetry, state, filtered, dt, specs, { ...opts, realismScale: flags.realismScale }
    );
    const realism = {
      mode: flags.mode,
      ...coreResult,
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

  function syncSettingsButton(mode, core) {
    if (typeof document === 'undefined') return;
    const realistic = isRealisticMode(mode);
    const effective = getEffectiveAssistState(mode, core);
    const settingsBtn = document.getElementById('settings-heli-mode-btn');
    if (settingsBtn) {
      settingsBtn.textContent = realistic
        ? `🚁 헬기: 현실 모드 (${effective.sasEnabled ? 'SAS ON' : 'SAS OFF'})`
        : `🚁 헬기: 보조 모드 (${effective.sasEnabled ? 'SAS ON' : 'SAS OFF'})`;
    }
    const touchModeBtn = document.getElementById('btn-touch-heli-mode');
    if (touchModeBtn) {
      touchModeBtn.classList.toggle('active', realistic);
      const label = touchModeBtn.querySelector('small');
      if (label) label.textContent = realistic ? '현실' : '보조';
    }
    const touchSasBtn = document.getElementById('btn-touch-heli-sas');
    if (touchSasBtn) {
      touchSasBtn.classList.toggle('active', Boolean(effective.sasEnabled));
      touchSasBtn.setAttribute('aria-pressed', String(Boolean(effective.sasEnabled)));
    }
    const touchYawBtn = document.getElementById('btn-touch-heli-yaw');
    if (touchYawBtn) {
      touchYawBtn.classList.toggle('active', Boolean(effective.yawAssist));
      touchYawBtn.setAttribute('aria-pressed', String(Boolean(effective.yawAssist)));
    }
    const settingsSasBtn = document.getElementById('settings-heli-sas-btn');
    if (settingsSasBtn) {
      settingsSasBtn.textContent = `🧭 SAS: ${effective.sasEnabled ? 'ON' : 'OFF'}`;
    }
    const settingsYawBtn = document.getElementById('settings-heli-yaw-btn');
    if (settingsYawBtn) {
      settingsYawBtn.textContent = `🦶 YAW-A: ${effective.yawAssist ? 'ON' : 'OFF'}`;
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
    syncSettingsButton(mode, game?._helicopterCore);
    if (typeof document === 'undefined') return;

    const isHeli = isHelicopterActive(game);
    const hoverEst = game?._helicopterTelemetry?.hoverCollectiveEst;
    syncTouchThrottleLabels(isHeli, hoverEst);

    const rudderLeft = document.querySelector('#touch-rudder-card .rudder-label-strip span:first-child');
    const rudderRight = document.querySelector('#touch-rudder-card .rudder-label-strip span:last-child');
    if (rudderLeft) rudderLeft.textContent = isHeli ? '◄ L PED' : '◄ L';
    if (rudderRight) rudderRight.textContent = isHeli ? 'R PED ►' : 'R ►';

    for (const id of ['btn-touch-heli-trim', 'btn-touch-heli-sas', 'btn-touch-heli-yaw', 'btn-touch-heli-mode']) {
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

  function toggleSasForGame(game) {
    const core = game?._helicopterCore;
    const current = getEffectiveAssistState(getMode(), core).sasEnabled;
    sasOverride = !current;
    if (core) applyModeToCore(core, getMode());
    syncControlsUI(game);
    game?.showPopup?.(sasOverride ? '🧭 헬기 SAS 자세 안정화 ON' : '🧭 헬기 SAS 자세 안정화 OFF');
    return sasOverride;
  }

  function toggleYawAssistForGame(game) {
    const core = game?._helicopterCore;
    if (core?.tailRotorFailed) {
      yawAssistOverride = false;
      applyModeToCore(core, getMode());
      syncControlsUI(game);
      game?.showPopup?.('⚠️ 테일 로터 손상 상태에서는 YAW-A를 켤 수 없습니다.');
      return false;
    }
    const current = getEffectiveAssistState(getMode(), core).yawAssist;
    yawAssistOverride = !current;
    if (core) applyModeToCore(core, getMode());
    syncControlsUI(game);
    game?.showPopup?.(yawAssistOverride ? '🦶 헬기 자동 안티토크(YAW-A) ON' : '🦶 헬기 자동 안티토크(YAW-A) OFF (수동 페달)');
    return yawAssistOverride;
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
    getEffectiveAssistState,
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
    toggleSasForGame,
    toggleYawAssistForGame,
    toggleModeForGame,
  });

  if (root) {
    root.HelicopterRealism = exported;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
