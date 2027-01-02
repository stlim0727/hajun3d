/**
 * Sky Jet Explorer 3D - Global Action Dispatcher & Bootstrap Controller
 * Handles DOM buttons, keyboard debouncing, and game lifecycle initialization.
 */

// 전역 헬퍼 함수 및 디바운스 보호 시스템 (모든 버튼 광클 및 이중 발화 100% 원천 차단)
const _actionDebounceTimers = {};
function debounceAction(actionKey, delayMs = 180) {
  const now = Date.now();
  if (_actionDebounceTimers[actionKey] && (now - _actionDebounceTimers[actionKey] < delayMs)) {
    return false; // 광클 또는 중복 발화 무시
  }
  _actionDebounceTimers[actionKey] = now;
  return true;
}

const hajunCommands = typeof globalThis !== 'undefined' && typeof globalThis.createCommandBus === 'function'
  ? globalThis.createCommandBus({
      onError: (commandId, err) => console.error(`Command "${commandId}" failed:`, err),
    })
  : null;
if (typeof window !== 'undefined' && hajunCommands) {
  window.hajunCommands = hajunCommands;
}

function bindGameCommand(commandId, methodName, { delayMs = 200, keyOf = null } = {}) {
  const exec = (payload) => {
    const key = keyOf ? keyOf(payload) : commandId;
    if (delayMs > 0 && !debounceAction(key, delayMs)) return;
    if (!window.airplaneGame) initGame();
    const fn = window.airplaneGame && window.airplaneGame[methodName];
    if (typeof fn === 'function') return fn.call(window.airplaneGame, payload);
    return undefined;
  };
  if (hajunCommands) {
    hajunCommands.register(commandId, exec, { owner: 'core', replace: true });
    return (payload) => hajunCommands.execute(commandId, payload).value;
  }
  return exec;
}

// Top-level screen state. Every lobby / game / settings transition goes through here.
const SCREEN_PANELS = {
  lobby: 'overlay-screen',
  settings: 'settings-screen'
};
const SCREEN_SUBPANELS = [
  'mobile-menu-modal', 'cam-mode-menu', 'effect-settings-menu',
  'emergency-panel', 'glb-modal', 'hotas-modal', 'place-picker-panel', 'landmark-panel', 'landmark-detail'
];

function showScreenPanel(id, visible) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.toggle('hidden', !visible);
  el.style.display = visible ? 'flex' : 'none';
}

function syncCrashReportUI(flow) {
  const showWindow = Boolean(flow.crashReportActive && !flow.crashReportDismissed && flow.current === 'lobby');
  const showReopen = Boolean(flow.crashReportActive && flow.crashReportDismissed && flow.current === 'game');
  const overlayEl = document.getElementById(SCREEN_PANELS.lobby);
  if (overlayEl) {
    overlayEl.classList.toggle('crash-report-mode', showWindow);
    if (showWindow) {
      const card = overlayEl.querySelector?.('.modal-card');
      if (card) card.scrollTop = 0;
    }
  }
  const closeBtn = document.getElementById('crash-report-close-btn');
  if (closeBtn) closeBtn.classList.toggle('hidden', !showWindow);
  const reopenBtn = document.getElementById('crash-report-reopen-btn');
  if (reopenBtn) reopenBtn.classList.toggle('hidden', !showReopen);
  const isOverview = Boolean(flow.crashReportActive || window.airplaneGame?.isDestroyed);
  document.body?.classList?.toggle('crash-overview-mode', isOverview);
}

window.ScreenFlow = {
  current: 'lobby',
  returnTo: 'lobby',
  lobbyDefaults: null,
  crashReportActive: false,
  crashReportDismissed: false,

  captureLobbyDefaults() {
    if (this.lobbyDefaults) return;
    const title = document.getElementById('modal-title');
    const desc = document.getElementById('modal-desc');
    const primary = document.getElementById('start-btn');
    const takeoffBtn = document.getElementById('takeoff-direct-btn');
    const phaseLabel = takeoffBtn && takeoffBtn.querySelector('.phase-label');
    this.lobbyDefaults = {
      title: title ? title.textContent : '',
      desc: desc ? desc.innerHTML : '',
      primary: primary ? primary.textContent : '',
      phaseLabel: phaseLabel ? phaseLabel.textContent : ''
    };
  },

  restoreLobby() {
    this.captureLobbyDefaults();
    const defaults = this.lobbyDefaults;
    const title = document.getElementById('modal-title');
    const desc = document.getElementById('modal-desc');
    const primary = document.getElementById('start-btn');
    if (title) title.textContent = defaults.title;
    if (desc) desc.innerHTML = defaults.desc;
    if (primary) primary.textContent = defaults.primary;
    const takeoffBtn = document.getElementById('takeoff-direct-btn');
    const phaseLabel = takeoffBtn && takeoffBtn.querySelector('.phase-label');
    if (phaseLabel) phaseLabel.textContent = defaults.phaseLabel;
  },

  go(target, options) {
    if (target !== 'lobby' && target !== 'game' && target !== 'settings') return;
    const opts = options || {};
    if (target === 'settings' && this.current !== 'settings') this.returnTo = this.current;

    showScreenPanel(SCREEN_PANELS.lobby, target === 'lobby');
    showScreenPanel(SCREEN_PANELS.settings, target === 'settings');
    SCREEN_SUBPANELS.forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.classList.add('hidden');
    });

    const game = window.airplaneGame;
    if (target === 'lobby') {
      if (!opts.result) this.restoreLobby();
      this.crashReportActive = Boolean(opts.result && opts.crashReport);
      this.crashReportDismissed = false;
      if (game) {
        game.isPlaying = false;
        if (typeof game.stopJetSound === 'function') game.stopJetSound();
      }
      if (typeof window.speechSynthesis !== 'undefined' && window.speechSynthesis) window.speechSynthesis.cancel();
      this.returnTo = 'lobby';
    } else if (target === 'game') {
      if (!opts.keepCrashReport) {
        this.crashReportActive = false;
        this.crashReportDismissed = false;
      }
      this.returnTo = 'game';
    }

    const paused = target === 'settings' && this.returnTo === 'game';
    if (game) {
      game.screenPaused = paused;
      if (paused && typeof game.resetHeldControls === 'function') game.resetHeldControls();
    }
    const doneBtn = document.getElementById('settings-done-btn');
    if (doneBtn) doneBtn.textContent = this.returnTo === 'game' ? '비행으로 돌아가기' : '로비로 돌아가기';
    const newFlightBtn = document.getElementById('settings-new-flight-btn');
    if (newFlightBtn) newFlightBtn.classList.toggle('hidden', this.returnTo !== 'game');
    window.syncSettingsUI();
    this.current = target;
    syncCrashReportUI(this);
  },

  beginGame() { this.go('game'); },
  openSettings() { this.go('settings'); },
  closeSettings() {
    if (this.returnTo === 'lobby' && this.crashReportActive) {
      this.go('lobby', { result: true, crashReport: true });
      return;
    }
    this.go(this.returnTo, this.returnTo === 'game' && this.crashReportDismissed ? { keepCrashReport: true } : undefined);
  },
  dismissCrashReport() {
    if (!this.crashReportActive) return;
    this.crashReportDismissed = true;
    this.go('game', { keepCrashReport: true });
  },
  reopenCrashReport() {
    if (!this.crashReportActive) return;
    this.crashReportDismissed = false;
    this.go('lobby', { result: true, crashReport: true });
  },
  endFlight() {
    globalThis.ModelLoadingUI?.hide();
    this.go('lobby');
  }
};

window.syncSettingsUI = function() {
  const game = window.airplaneGame;
  if (game && typeof game.syncSettingsUI === 'function') game.syncSettingsUI();
};

window.toggleHeliRealismMode = function() {
  if (!debounceAction('toggleHeliRealismMode', 220)) return;
  if (!window.airplaneGame) initGame();
  globalThis.HelicopterRealism?.toggleModeForGame?.(window.airplaneGame);
};

window.toggleHeliSas = function() {
  if (!debounceAction('toggleHeliSas', 220)) return;
  if (!window.airplaneGame) initGame();
  globalThis.HelicopterRealism?.toggleSasForGame?.(window.airplaneGame);
};

window.toggleHeliYawAssist = function() {
  if (!debounceAction('toggleHeliYawAssist', 220)) return;
  if (!window.airplaneGame) initGame();
  globalThis.HelicopterRealism?.toggleYawAssistForGame?.(window.airplaneGame);
};

window.triggerHeliForceTrim = function() {
  if (!debounceAction('triggerHeliForceTrim', 220)) return;
  if (!window.airplaneGame) initGame();
  globalThis.HelicopterRealism?.toggleForceTrimForGame?.(window.airplaneGame);
};

window.ScreenFlow.captureLobbyDefaults();

window.syncLobbySelectors = function(type) {
  const planeSelect = document.getElementById('plane-select');
  if (planeSelect && type && planeSelect.value !== type) planeSelect.value = type;
  const skinSelect = document.getElementById('skin-select');
  const skin = window.airplaneGame && typeof window.airplaneGame.getActiveAirlineSkin === 'function'
    ? window.airplaneGame.getActiveAirlineSkin() : null;
  if (skinSelect && skin && skinSelect.value !== skin.id) skinSelect.value = skin.id;
};

window.switchPlane = function(type) {
  if (!type) return;
  // 로비에서는 상태만 변경하고, GLB 로드는 비행 시작 시 buildAircraft에서 수행
  try {
    if (!window.airplaneGame) initGame();
    if (window.airplaneGame) {
      window.airplaneGame.switchAircraft(type, { deferLoad: true });
      window.syncLobbySelectors(type);
    }
  } catch (err) {
    console.error('switchPlane error:', err);
  }
};


window.setAirlineSkin = function(id) {
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame && typeof window.airplaneGame.setAirlineSkin === 'function') {
    window.airplaneGame.setAirlineSkin(id);
  }
  window.syncLobbySelectors();
};


window.nextPlane = function() {
  if (!debounceAction('nextPlane', 200)) return;
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame) {
    const aircraftTypes = ['dc10', 'md80', 'a320', 'a350', 'b737_max8', 'b737_200', 'b747', 'concorde', 'amphibian', 'atr72', 'ancestor', 'md500'];
    const curIdx = aircraftTypes.indexOf(window.airplaneGame.currentPlaneType);
    const nextIdx = (curIdx + 1) % aircraftTypes.length;
    window.airplaneGame.switchAircraft(aircraftTypes[nextIdx]);
    window.syncLobbySelectors(aircraftTypes[nextIdx]);
  }
};

function launchPhase(method) {
  window.ScreenFlow.beginGame();

  try {
    if (!window.airplaneGame) initGame();
    if (window.airplaneGame) {
      if (window.airplaneGame.gyroEnabled && !window.airplaneGame.gyroActive && typeof window.airplaneGame.enableGyro === 'function') {
        window.airplaneGame.enableGyro(true);
      }
      window.airplaneGame[method]();
    }
  } catch (err) {
    console.error(`${method} error:`, err);
  }
}

window.startTakeoffPhase = function() { launchPhase('startTakeoffPhase'); };
window.startCruisePhase = function() { launchPhase('startCruisePhase'); };
window.startApproachPhase = function() { launchPhase('startApproachPhase'); };
window.startDirectTakeoff = function() { launchPhase('startDirectTakeoff'); };

window.startGateDeparture = function() {
  window.ScreenFlow.beginGame();

  try {
    if (!window.airplaneGame) initGame();
    if (window.airplaneGame) {
      if (window.airplaneGame.gyroEnabled && !window.airplaneGame.gyroActive && typeof window.airplaneGame.enableGyro === 'function') {
        window.airplaneGame.enableGyro(true);
      }
      window.airplaneGame.startGateDeparture();
    }
  } catch (err) {
    console.error('startGateDeparture error:', err);
  }
};


window.startHaeundaeFlight = function() {
  window.ScreenFlow.beginGame();

  try {
    if (!window.airplaneGame) initGame();
    if (window.airplaneGame) {
      if (window.airplaneGame.gyroEnabled && !window.airplaneGame.gyroActive && typeof window.airplaneGame.enableGyro === 'function') {
        window.airplaneGame.enableGyro(true);
      }
      window.airplaneGame.startHaeundaeFlight();
    }
  } catch (err) {
    console.error('startHaeundaeFlight error:', err);
  }
};

window.startJejuFlyover = function() {
  window.ScreenFlow.beginGame();

  try {
    if (!window.airplaneGame) initGame();
    if (window.airplaneGame) {
      if (window.airplaneGame.gyroEnabled && !window.airplaneGame.gyroActive && typeof window.airplaneGame.enableGyro === 'function') {
        window.airplaneGame.enableGyro(true);
      }
      window.airplaneGame.startJejuFlyover();
    }
  } catch (err) {
    console.error('startJejuFlyover error:', err);
  }
};

window.openPlacePicker = function() {
  if (!window.airplaneGame) initGame();
  if (window.LocationPicker && typeof window.LocationPicker.open === 'function') {
    const current = window.airplaneGame && typeof window.airplaneGame.getSelectedPlace === 'function'
      ? window.airplaneGame.getSelectedPlace()
      : null;
    window.LocationPicker.open(current);
    return;
  }
  const panel = document.getElementById('place-picker-panel');
  if (panel) panel.classList.remove('hidden');
};

window.closePlacePicker = function() {
  if (window.LocationPicker && typeof window.LocationPicker.close === 'function') {
    window.LocationPicker.close();
  }
  const panel = document.getElementById('place-picker-panel');
  if (panel) panel.classList.add('hidden');
};

window.startAtSelectedPlace = function() {
  const panel = document.getElementById('place-picker-panel');
  if (panel) panel.classList.add('hidden');
  window.ScreenFlow.beginGame();

  try {
    if (!window.airplaneGame) initGame();
    if (window.airplaneGame && typeof window.airplaneGame.startAtPlace === 'function') {
      if (window.airplaneGame.gyroEnabled && !window.airplaneGame.gyroActive && typeof window.airplaneGame.enableGyro === 'function') {
        window.airplaneGame.enableGyro(true);
      }
      window.airplaneGame.startAtPlace(
        typeof window.airplaneGame.getSelectedPlace === 'function' ? window.airplaneGame.getSelectedPlace() : null
      );
    }
  } catch (err) {
    console.error('startAtSelectedPlace error:', err);
  }
};

window.downloadProblemReport = function() {
  try {
    if (!window.airplaneGame) initGame();
    if (window.airplaneGame && typeof window.airplaneGame.downloadProblemReport === 'function') {
      window.airplaneGame.downloadProblemReport();
    }
  } catch (err) {
    console.error('Problem report error:', err);
  }
};

window.toggleEmergencyPanel = function() {
  if (!debounceAction('toggleEmergencyPanel', 180)) return;
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame) {
    window.airplaneGame.toggleEmergencyPanel();
  } else {
    const p = document.getElementById('emergency-panel');
    if (p) p.classList.toggle('hidden');
  }
};

window.triggerEmergency = bindGameCommand('emergency.trigger', 'triggerEmergency', { delayMs: 200 });
window.startDeplaning = bindGameCommand('session.deplaning', 'startDeplaning', { delayMs: 250 });
window.toggleTimeOfDay = bindGameCommand('environment.toggleTimeOfDay', 'toggleTimeOfDay', { delayMs: 200 });
window.toggleLandingGear = bindGameCommand('flight.toggleGear', 'toggleLandingGear', { delayMs: 250 });
window.toggleFlaps = bindGameCommand('flight.toggleFlaps', 'toggleFlaps', { delayMs: 200 });
window.toggleSpoilers = bindGameCommand('flight.toggleSpoilers', 'toggleSpoilers', { delayMs: 200 });
window.toggleReverseThrust = bindGameCommand('flight.toggleReverser', 'toggleReverseThrust', { delayMs: 200 });
window.togglePropFeather = bindGameCommand('flight.togglePropFeather', 'togglePropFeather', {
  delayMs: 160,
  keyOf: (mode) => `togglePropFeather_${mode || 'cycle'}`,
});
window.toggleCruiseSpeed = bindGameCommand('flight.toggleCruiseSpeed', 'toggleCruiseSpeed', { delayMs: 180 });

window.toggleMicrophone = function() {
  if (!debounceAction('toggleMicrophone', 250)) return;
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame) {
    window.airplaneGame.toggleMicrophone();
  }
};

window.toggleCamera = function() {
  if (!debounceAction('toggleCamera', 180)) return;
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame) {
    window.airplaneGame.toggleCamera();
  }
};

window.setCameraMode = function(mode) {
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame) {
    window.airplaneGame.setCameraMode(mode);
    window.airplaneGame.toggleCameraMenu(true);
  }
};

window.setDestinationAirport = function(icao) {
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame && typeof window.airplaneGame.setDestinationAirport === 'function') {
    window.airplaneGame.setDestinationAirport(icao);
  }
};

window.toggleCameraMenu = function() {
  if (!debounceAction('toggleCameraMenu', 140)) return;
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame) {
    window.airplaneGame.toggleCameraMenu();
  }
};

window.toggleEffectMenu = function() {
  if (!debounceAction('toggleEffectMenu', 140)) return;
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame && typeof window.airplaneGame.toggleEffectMenu === 'function') {
    window.airplaneGame.toggleEffectMenu();
  }
};

window.setSpeedEffectIntensityPercent = function(percent, announce = false) {
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame && typeof window.airplaneGame.setSpeedEffectIntensity === 'function') {
    const val = Math.min(100, Math.max(0, Number(percent) || 0)) / 100;
    window.airplaneGame.setSpeedEffectIntensity(val, { announce: Boolean(announce) });
  }
  window.syncSettingsUI();
};

window.resetCameraLook = function() {
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame && typeof window.airplaneGame.resetCameraLook === 'function') {
    window.airplaneGame.resetCameraLook();
  }
};

window.toggleGyroTilt = function() {
  if (!debounceAction('toggleGyroTilt', 200)) return;
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame && typeof window.airplaneGame.toggleGyroTilt === 'function') {
    window.airplaneGame.toggleGyroTilt(true);
  }
};

window.recenterGyro = function() {
  if (!debounceAction('recenterGyro', 200)) return;
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame && typeof window.airplaneGame.recenterGyro === 'function') {
    window.airplaneGame.recenterGyro();
  }
};

window.toggleSound = function() {
  if (!debounceAction('toggleSound', 180)) return;
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame) {
    if (typeof window.airplaneGame.toggleSound === 'function') {
      window.airplaneGame.toggleSound();
    } else {
      window.airplaneGame.soundEnabled = !window.airplaneGame.soundEnabled;
    }
    const soundBtn = document.getElementById('sound-btn');
    if (soundBtn) {
      soundBtn.textContent = window.airplaneGame.soundEnabled ? '🔊' : '🔇';
    }
    if (window.ScreenFlow.current === 'settings') window.syncSettingsUI();
    if (window.airplaneGame.showPopup) {
      window.airplaneGame.showPopup(window.airplaneGame.soundEnabled ? '🔊 사운드 ON' : '🔇 사운드 OFF');
    }
  }
};

window.openSettings = function() {
  window.ScreenFlow.openSettings();
};

window.closeSettings = function() {
  window.ScreenFlow.closeSettings();
};

window.openLobby = function() {
  window.ScreenFlow.endFlight();
};

window.dismissCrashReport = function() {
  window.ScreenFlow.dismissCrashReport();
};

window.reopenCrashReport = function() {
  window.ScreenFlow.reopenCrashReport();
};

document.addEventListener('keydown', function(event) {
  if (event.key !== 'Escape') return;
  if (window.ScreenFlow.current === 'settings') window.ScreenFlow.closeSettings();
  else if (window.ScreenFlow.current === 'lobby' && window.ScreenFlow.crashReportActive && !window.ScreenFlow.crashReportDismissed) {
    window.ScreenFlow.dismissCrashReport();
  } else if (window.ScreenFlow.current === 'game') window.openSettings();
});


window.toggleFullscreen = function() {
  if (!debounceAction('toggleFullscreen', 250)) return;
  try {
    const doc = document;
    const activeEl = doc.fullscreenElement || doc.webkitFullscreenElement || doc.mozFullScreenElement || doc.msFullscreenElement;
    if (activeEl) {
      const exitFn = doc.exitFullscreen || doc.webkitExitFullscreen || doc.mozCancelFullScreen || doc.msExitFullscreen;
      if (typeof exitFn === 'function') {
        const result = exitFn.call(doc);
        if (result && typeof result.catch === 'function') result.catch(function() {});
      }
    } else {
      const el = doc.documentElement;
      const requestFn = el.requestFullscreen || el.webkitRequestFullscreen || el.mozRequestFullScreen || el.msRequestFullscreen;
      if (typeof requestFn === 'function') {
        const result = requestFn.call(el);
        if (result && typeof result.catch === 'function') result.catch(function() {});
      }
    }
  } catch (err) {
    console.warn('toggleFullscreen error:', err);
  }
};

function syncFullscreenButton() {
  const btn = document.getElementById('fullscreen-btn');
  if (!btn) return;
  const doc = document;
  const isFullscreen = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement || doc.mozFullScreenElement || doc.msFullscreenElement);
  btn.classList.toggle('active', isFullscreen);
  const label = document.getElementById('fullscreen-text');
  if (label) label.textContent = isFullscreen ? '화면 종료' : '전체 화면';
}

['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange', 'MSFullscreenChange'].forEach(function(evt) {
  document.addEventListener(evt, syncFullscreenButton);
});

window.speakCaptainPreset = function(phrase) {
  if (!debounceAction('speakCaptainPreset', 300)) return;
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame) {
    if (typeof window.airplaneGame.setMicMode === 'function') {
      window.airplaneGame.setMicMode('pa');
    }
    const paBanner = document.getElementById('pa-broadcast-banner');
    if (paBanner && paBanner.classList.contains('hidden')) {
      paBanner.classList.remove('hidden');
    }
    window.airplaneGame.playPAChime();
    window.airplaneGame.handleCaptainSpeechAI(phrase);
  }
};

window.toggleATCRadio = function() {
  if (!debounceAction('toggleATCRadio', 220)) return;
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame && typeof window.airplaneGame.toggleATCRadio === 'function') {
    window.airplaneGame.toggleATCRadio();
  }
};

window.setMicMode = function(mode) {
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame && typeof window.airplaneGame.setMicMode === 'function') {
    window.airplaneGame.setMicMode(mode);
  }
};

window.sendATCPreset = function(phrase) {
  if (!debounceAction('sendATCPreset', 250)) return;
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame) {
    if (typeof window.airplaneGame.setMicMode === 'function') {
      window.airplaneGame.setMicMode('atc');
    }
    const paBanner = document.getElementById('pa-broadcast-banner');
    if (paBanner && paBanner.classList.contains('hidden')) {
      paBanner.classList.remove('hidden');
    }
    if (typeof window.airplaneGame.handleATCRadioTransmission === 'function') {
      window.airplaneGame.handleATCRadioTransmission(phrase, { force: true });
    }
  }
};

window.replayLastATC = function() {
  if (!debounceAction('replayLastATC', 250)) return;
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame && window.airplaneGame.lastATCSpokenText && typeof window.airplaneGame.speakATCRadio === 'function') {
    window.airplaneGame.speakATCRadio(window.airplaneGame.lastATCSpokenText);
  }
};

window.toggleEngineShutdown = function() {
  if (!debounceAction('toggleEngineShutdown', 250)) return;
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame) {
    window.airplaneGame.toggleEngineShutdown();
  }
};

window.shutdownEngines = function() {
  if (!debounceAction('shutdownEngines', 250)) return;
  if (!window.airplaneGame) initGame();
  if (window.airplaneGame) {
    window.airplaneGame.shutdownEngines();
  }
};

// -------------------------------------------------------------
// GLB 3D Pipeline Global UI Handlers
// -------------------------------------------------------------
window.closeGLBMenu = function() {
  const modal = document.getElementById('glb-modal');
  if (modal) {
    modal.classList.add('hidden');
    modal.style.display = 'none';
  }
};

window.toggleGLBMenu = function() {
  const modal = document.getElementById('glb-modal');
  if (modal) {
    const isHidden = modal.classList.contains('hidden') || modal.style.display === 'none';
    if (isHidden) {
      modal.classList.remove('hidden');
      modal.style.display = 'block';
    } else {
      modal.classList.add('hidden');
      modal.style.display = 'none';
    }
  }
};

window.openGLBViewer = function(modelId) {
  const query = modelId ? `?model=${encodeURIComponent(modelId)}` : '';
  window.location.href = `glb-viewer.html${query}`;
};

window.triggerGLBFileSelect = function(targetType = 'plane') {
  window.glbSelectTargetType = targetType;
  const input = document.getElementById('glb-file-input');
  if (input) {
    input.click();
  }
};

window.handleGLBFileSelect = function(event) {
  const file = event.target.files && event.target.files[0];
  if (file && window.airplaneGame) {
    window.airplaneGame.loadGLBFile(file, file.name, window.glbSelectTargetType || 'plane');
    window.closeGLBMenu();
    const overlay = document.getElementById('overlay-screen');
    if (overlay) overlay.style.display = 'none';
  }
  event.target.value = '';
};

window.loadGLBPreset = function(type) {
  if (window.airplaneGame) {
    window.airplaneGame.loadGLBPreset(type);
    window.syncLobbySelectors(type);
  }
  window.closeGLBMenu();
};

window.exportCurrentPlaneToGLB = function() {
  window.closeGLBMenu();
  if (window.airplaneGame) {
    window.airplaneGame.exportCurrentPlaneToGLB();
  }
};

window.exportAirportToGLB = function() {
  window.closeGLBMenu();
  if (window.airplaneGame) {
    window.airplaneGame.exportAirportToGLB();
  }
};

window.exportIncheonAirportToGLB = function() {
  window.closeGLBMenu();
  if (window.airplaneGame) {
    window.airplaneGame.exportIncheonAirportToGLB();
  }
};

window.exportTerrainToGLB = function() {
  window.closeGLBMenu();
  if (window.airplaneGame) {
    window.airplaneGame.exportTerrainToGLB();
  }
};

window.exportCityBeachToGLB = function() {
  window.closeGLBMenu();
  if (window.airplaneGame) {
    window.airplaneGame.exportCityBeachToGLB();
  }
};

window.exportFullWorldToGLB = function() {
  window.closeGLBMenu();
  if (window.airplaneGame) {
    window.airplaneGame.exportFullWorldToGLB();
  }
};

window.reloadGLBPlane = function() {
  window.closeGLBMenu();
  if (window.airplaneGame) {
    window.airplaneGame.reloadGLBPlane();
  }
};

// -------------------------------------------------------------
// HOTAS 1 & Airbus Sidestick Global UI Handlers
// -------------------------------------------------------------
window.toggleHOTASModal = function() {
  const modal = document.getElementById('hotas-modal');
  if (modal) {
    const isHidden = modal.classList.contains('hidden') || modal.style.display === 'none';
    if (isHidden) {
      modal.classList.remove('hidden');
      modal.style.display = 'block';
      if (window.airplaneGame) window.airplaneGame.updateHOTASModalUI();
    } else {
      modal.classList.add('hidden');
      modal.style.display = 'none';
    }
  }
};

window.closeHOTASModal = function() {
  const modal = document.getElementById('hotas-modal');
  if (modal) {
    modal.classList.add('hidden');
    modal.style.display = 'none';
  }
};

window.toggleHOTASAxisMode = function() {
  if (window.airplaneGame) {
    window.airplaneGame.toggleHOTASAxisMode();
  }
};

window.toggleHOTASThrottleInvert = function() {
  if (window.airplaneGame) {
    window.airplaneGame.toggleHOTASThrottleInvert();
  }
};

window.calibrateHOTAS = function() {
  if (window.airplaneGame) {
    window.airplaneGame.calibrateHOTAS();
  }
};

window.toggleTwistRudder = function() {
  if (window.airplaneGame) {
    window.airplaneGame.toggleTwistRudder();
  }
};

// 브라우저 및 웹뷰(Flutter) 즉각 로딩 및 버튼 먹통 방지 초기화

window.toggleMobileMenu = function() {
  const m = document.getElementById('mobile-menu-modal');
  if (m) {
    m.classList.toggle('hidden');
    if (!m.classList.contains('hidden') && window.airplaneGame) {
      const planeMap = {
        'a320': 'A320 제트기', 'b747': 'B747-400 점보', 'dc10': 'DC-10 삼발기',
        'md80': 'MD-80 쌍발기', 'concorde': '콩코드 초음속기', 'amphibian': '수륙양용기', 'ancestor': '1903 조상 비행기'
      };
      const curPlane = window.airplaneGame.currentPlaneType || 'a320';
      const pName = document.getElementById('mobile-plane-name');
      if (pName) pName.textContent = planeMap[curPlane] || curPlane.toUpperCase();

      const gStat = document.getElementById('mobile-gear-status');
      if (gStat) gStat.textContent = window.airplaneGame.gearExtended ? 'DOWN (전개)' : 'UP (수납)';

      const fStat = document.getElementById('mobile-flaps-status');
      if (fStat) {
        const flapNames = ['UP (0°)', '1 (15°)', '2 (25°)', 'FULL (40°)'];
        fStat.textContent = flapNames[window.airplaneGame.flapIndex || 0] || 'UP';
      }

      const spStat = document.getElementById('mobile-spoiler-status');
      if (spStat) spStat.textContent = window.airplaneGame.spoilerExtended ? 'EXT (전개)' : 'RET (수납)';

      const revStat = document.getElementById('mobile-reverser-status');
      if (revStat) revStat.textContent = window.airplaneGame.reverseThrustActive ? 'ON (역추진)' : 'OFF';

      const engStat = document.getElementById('mobile-engine-status');
      if (engStat) engStat.textContent = window.airplaneGame.isEngineOff ? 'OFF (정지)' : 'ON (가동)';

      const gyroStat = document.getElementById('mobile-gyro-status');
      if (gyroStat) gyroStat.textContent = window.airplaneGame.gyroActive ? 'ON (737 감도)' : 'OFF';
    }
  }
};

window.toggleLandmarkPanel = function (forceClose) {
  if (window.airplaneGame && typeof window.airplaneGame.toggleLandmarkPanel === 'function') {
    window.airplaneGame.toggleLandmarkPanel(Boolean(forceClose));
  }
};

window.refreshLandmarkPanel = function () {
  if (window.airplaneGame && typeof window.airplaneGame.refreshLandmarkPanel === 'function') {
    window.airplaneGame.refreshLandmarkPanel();
  }
};

window.closeLandmarkDetail = function () {
  if (window.airplaneGame && typeof window.airplaneGame.closeLandmarkDetail === 'function') {
    window.airplaneGame.closeLandmarkDetail();
  }
};

// HUD 비필수 위젯 개별/전체 최소화 토글 (모바일 화면 가림 완화)
function _readHudPref(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === '1') return true;
    if (raw === '0') return false;
  } catch (_) {}
  return fallback;
}

function _writeHudPref(key, value) {
  try {
    window.localStorage.setItem(key, value ? '1' : '0');
  } catch (_) {}
}

function _applyCollapsibleState(containerId, btnId, collapsed, expandSymbol = '+', collapseSymbol = '−') {
  const el = document.getElementById(containerId);
  const btn = document.getElementById(btnId);
  if (el) el.classList.toggle('is-collapsed', collapsed);
  if (btn) {
    btn.textContent = collapsed ? expandSymbol : collapseSymbol;
    btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
  }
}

window.toggleAirportIndicators = function (forceCollapsed) {
  const el = document.getElementById('airport-indicators');
  if (!el) return;
  const next = typeof forceCollapsed === 'boolean' ? forceCollapsed : !el.classList.contains('is-collapsed');
  _applyCollapsibleState('airport-indicators', 'airport-collapse-btn', next, '+', '−');
  _writeHudPref('hajun3d.airportsCollapsed', next);
};

window.toggleFlightInstruments = function (forceCollapsed) {
  const el = document.getElementById('flight-instruments');
  if (!el) return;
  const next = typeof forceCollapsed === 'boolean' ? forceCollapsed : !el.classList.contains('is-collapsed');
  _applyCollapsibleState('flight-instruments', 'instruments-collapse-btn', next, '+', '−');
  _writeHudPref('hajun3d.instrumentsCollapsed', next);
};

window.toggleQuickActions = function (forceCollapsed) {
  const el = document.getElementById('touch-quick-actions');
  if (!el) return;
  const next = typeof forceCollapsed === 'boolean' ? forceCollapsed : !el.classList.contains('is-collapsed');
  _applyCollapsibleState('touch-quick-actions', 'quick-actions-collapse-btn', next, '▸', '▾');
  _writeHudPref('hajun3d.quickActionsCollapsed', next);
};

window.toggleHudMinimal = function (forceMinimal) {
  const hud = document.getElementById('hud');
  const btn = document.getElementById('hud-minimal-toggle-btn');
  if (!hud) return;
  const next = typeof forceMinimal === 'boolean' ? forceMinimal : !hud.classList.contains('hud-minimal');
  hud.classList.toggle('hud-minimal', next);
  if (btn) {
    btn.classList.toggle('active', next);
    btn.setAttribute('aria-pressed', next ? 'true' : 'false');
    btn.textContent = next ? '⊞' : '👁️';
    btn.title = next ? '비필수 위젯 다시 보이기' : '비필수 위젯 숨기기';
  }
  _writeHudPref('hajun3d.hudMinimal', next);
};

(function initHudWidgetCollapseDefaults() {
  const isNarrowMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
  const apply = () => {
    _applyCollapsibleState(
      'airport-indicators',
      'airport-collapse-btn',
      _readHudPref('hajun3d.airportsCollapsed', isNarrowMobile),
      '+',
      '−'
    );
    _applyCollapsibleState(
      'flight-instruments',
      'instruments-collapse-btn',
      _readHudPref('hajun3d.instrumentsCollapsed', false),
      '+',
      '−'
    );
    _applyCollapsibleState(
      'touch-quick-actions',
      'quick-actions-collapse-btn',
      _readHudPref('hajun3d.quickActionsCollapsed', false),
      '▸',
      '▾'
    );
    if (_readHudPref('hajun3d.hudMinimal', false)) {
      window.toggleHudMinimal(true);
    }
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', apply, { once: true });
  } else {
    apply();
  }
})();

// Deep link from terrainprovider.html: spawn at a WGS84 point and preset the look direction.
const GEO_LOOK_PRESETS = {
  forward: { yaw: 0, pitch: -0.06 },
  right: { yaw: -Math.PI / 2, pitch: -0.06 },
  back: { yaw: Math.PI, pitch: -0.06 },
  left: { yaw: Math.PI / 2, pitch: -0.06 },
  up: { yaw: 0, pitch: 0.85 },
  down: { yaw: 0, pitch: -0.85 }
};

window.startGeoInspectFlight = function (options) {
  const o = options || {};
  const lat = Number(o.lat);
  const lon = Number(o.lon);
  const alt = Number(o.alt);
  if (![lat, lon].every(Number.isFinite)) return false;

  window.ScreenFlow.beginGame();

  if (!window.airplaneGame) initGame();
  const game = window.airplaneGame;
  if (!game || typeof game.startAtPlace !== 'function') return false;

  game.startAtPlace({ id: 'geo-inspect', name: 'Geo inspection', lat, lon, elevationM: 0 });
  if (Number.isFinite(alt) && alt >= 0 && game.planeGroup) {
    game.planeGroup.position.y = alt;
    game.verticalSpeed = 0;
    if (typeof game.resetFlight3dPhysics === 'function') game.resetFlight3dPhysics();
  }
  if (typeof game.retargetGeo === 'function' && game.planeGroup) {
    const pos = game.planeGroup.position;
    const inspectAlt = Number.isFinite(alt) ? alt : 1100;
    game.retargetGeo(
      { lat, lon, height: 0 },
      {
        ionToken: game.geoIonToken,
        simAnchor: { x: pos.x, y: 0, z: pos.z },
        focusAnchors: [{
          x: pos.x, y: 0, z: pos.z,
          radius: 12000,
          maxAltitude: Math.max(6000, inspectAlt + 2000)
        }]
      }
    );
  }

  const look = o.look || 'forward';
  if (look === 'orbit') {
    game.setCameraMode('drone');
  } else {
    game.setCameraMode('1st');
    const preset = GEO_LOOK_PRESETS[look] || GEO_LOOK_PRESETS.forward;
    const cs = typeof game.ensureCameraState === 'function' ? game.ensureCameraState() : game.cameraState;
    if (cs) {
      cs.lookYaw = preset.yaw;
      cs.lookPitch = preset.pitch;
    }
  }
  return true;
};

function initGame() {
  if (!window.airplaneGame) {
    try {
      window.airplaneGame = new AirplaneGame();
    } catch (err) {
      console.error('AirplaneGame init error:', err);
    }
  }
  if (window.airplaneGame && typeof window.syncSettingsUI === 'function') window.syncSettingsUI();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initGame);
} else {
  initGame();
}
window.addEventListener('load', initGame);
window.applyFixedPose = function(pose) {
  if (!pose) return;
  if (!window.airplaneGame) initGame();
  const game = window.airplaneGame;
  if (!game) return;

  const ANCHOR_LAT = 35.165199;
  const ANCHOR_LON = 128.938995;
  const ANCHOR_X = 160;
  const ANCHOR_Z = 1400;
  const METERS_PER_LAT = 111132.95;
  const METERS_PER_LON = 111412.84 * Math.cos(ANCHOR_LAT * Math.PI / 180);

  let targetX = ANCHOR_X;
  let targetZ = ANCHOR_Z;

  if (Number.isFinite(pose.lat) && Number.isFinite(pose.lon)) {
    const dLat = pose.lat - ANCHOR_LAT;
    const dLon = pose.lon - ANCHOR_LON;
    targetX = ANCHOR_X + dLon * METERS_PER_LON;
    targetZ = ANCHOR_Z - dLat * METERS_PER_LAT;
  } else if (Number.isFinite(pose.x) && Number.isFinite(pose.z)) {
    targetX = pose.x;
    targetZ = pose.z;
  }

  const groundY = game.groundY || 6.84;
  const targetY = Number.isFinite(pose.alt) ? pose.alt : groundY;
  const heading = Number.isFinite(pose.heading) ? pose.heading : 0;
  const yaw = -((heading % 360) * Math.PI / 180);

  // Close overlay modal
  const overlay = document.getElementById('overlay-screen');
  if (overlay) {
    overlay.classList.add('hidden');
    overlay.style.display = 'none';
  }
  const gateAction = document.getElementById('gate-action-container');
  if (gateAction) gateAction.classList.add('hidden');

  const isAirborne = targetY > groundY + 2.0;
  game.isOnGround = !isAirborne;
  game.gearExtended = !isAirborne;
  game.gearPhase = isAirborne ? 'UP' : 'DOWN';
  game.gearPhaseTimer = 0.0;
  if (typeof game.updateGearUI === 'function') {
    game.updateGearUI(game.gearPhase, isAirborne ? 'gear-up' : 'gear-down');
  }
  if (game.glbMovingPartsController) {
    game.glbMovingPartsController.setGearProgress(isAirborne ? 0.0 : 1.0, game.gearPhase);
  }
  if (game.glbGearNodes) {
    game.glbGearNodes.forEach(n => { n.visible = !isAirborne; });
  }
  if (game.glbGearMaterials) {
    game.glbGearMaterials.forEach(m => { m.visible = !isAirborne; });
  }
  if (game.landingGears) {
    game.landingGears.forEach(gear => {
      const u = gear.userData;
      if (u) {
        if (u.doorL) u.doorL.rotation.z = 0;
        if (u.doorR) u.doorR.rotation.z = 0;
        if (u.strutPivot) {
          u.strutPivot.rotation.x = isAirborne ? -Math.PI / 2 : 0;
          u.strutPivot.visible = !isAirborne;
        }
        if (u.bogieBeam) u.bogieBeam.rotation.x = 0;
      }
    });
  }

  // Freeze state
  game.isDestroyed = false;
  game.isBellySliding = false;
  game.isWaterLanding = false;

  const freeze = Boolean(pose.freeze !== false);
  game.isFixed = freeze;
  game.isPlaying = !freeze;

  if (freeze) {
    game.speed = 0;
    game.groundSpeed = 0;
    game.throttle = 0;
    if (game.velocity) game.velocity.set(0, 0, 0);
  } else {
    game.flightPhase = isAirborne ? 'CLIMB_CRUISE' : 'TAKEOFF_RUN';
    if (isAirborne) {
      game.speed = 1.0;
      game.groundSpeed = 0;
      game.throttle = 0.8;
      game.n1 = 85;
      if (game.velocity) {
        const forwardVec = new THREE.Vector3(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
        game.velocity.copy(forwardVec.multiplyScalar(80));
      }
    } else {
      game.speed = 0;
      game.groundSpeed = 0;
      game.throttle = 1.0;
      game.n1 = 92;
      if (game.velocity) game.velocity.set(0, 0, 0);
    }
    if (typeof game.startJetSound === 'function') game.startJetSound();
  }

  // Build aircraft if not built
  if (!game.planeGroup) {
    game.buildAircraft(game.currentPlaneType || 'a320');
  }
  game.planeGroup.position.set(targetX, targetY, targetZ);
  game.yaw = yaw;
  game.pitch = 0;
  game.roll = 0;
  game.planeGroup.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  game.planeGroup.visible = true;

  if (typeof game.updateHUD === 'function') {
    game.updateHUD();
  }
  if (typeof game.updateCameraFromPhysics === 'function') {
    game.updateCameraFromPhysics(0, 0.016);
  }
  if (typeof game.updateSunShadowTarget === 'function') {
    game.updateSunShadowTarget();
  }
};

(function autoStartGeoInspect() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('flyHere') !== '1' || !params.has('geoLat') || !params.has('geoLon')) return;
  const flight = {
    lat: Number(params.get('geoLat')),
    lon: Number(params.get('geoLon')),
    alt: Number(params.get('flyAlt')),
    look: params.get('look') || 'forward'
  };
  requestAnimationFrame(() => window.startGeoInspectFlight(flight));
})();
