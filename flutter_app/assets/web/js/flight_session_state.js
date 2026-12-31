/**
 * Sky Jet Explorer 3D - Single-Source Flight Session State Reset (SRP)
 *
 * Borrowed from flight3d's flightSessionState.js pattern:
 * centralizes per-flight mutable state resets and default Gimhae geo retargeting
 * so every lobby/phase/place entry point resets identically without copy-paste drift.
 */
(function (root) {
  'use strict';

  const GIMHAE_FLAT_ZONES = Object.freeze([
    Object.freeze({ minX: -900, maxX: 900, minZ: -2600, maxZ: 2600, height: 0, blendMargin: 500 }),
    Object.freeze({ minX: -2400, maxX: 2200, minZ: -49500, maxZ: -40500, height: 0, blendMargin: 1400 }),
  ]);

  function resetEngineButtonUi() {
    if (typeof document === 'undefined') return;
    const engBtnText = document.getElementById('engine-status-text');
    const engBtn = document.getElementById('engine-shutdown-btn');
    if (engBtnText) engBtnText.textContent = '엔진 ON';
    if (engBtn) engBtn.classList.remove('engine-off-btn');
  }

  function resolveGroundY(game) {
    const registry = game?.aircraftRegistry || root.DEFAULT_AIRCRAFT_REGISTRY || null;
    const isVintage = Boolean(registry && registry.get(game?.currentPlaneType)?.capabilities?.isVintage);
    return isVintage ? 1.65 : 6.84;
  }

  function clearFlightCrashAndDamageState(game) {
    if (!game) return;
    game.isDestroyed = false;
    game.isBellySliding = false;
    game.resetPartialDamageState?.();
    game.isWaterLanding = false;
    game.waterSuccessShown = false;
    game.currentEmergency = null;
    game.resetTailstrikeState?.();
    game.emergencyBonusGiven = false;
    game.hullIntegrity = 100;
  }

  function applyGearAndOptionalResets(game, opts) {
    const gearDown = opts.gearDown !== false;
    if (opts.updateGroundY) game.groundY = resolveGroundY(game);
    game.gearExtended = gearDown;
    game.gearPhase = gearDown ? 'DOWN' : 'UP';
    game.gearPhaseTimer = 0.0;
    game.updateGearUI?.(game.gearPhase, gearDown ? 'gear-down' : 'gear-up');
    if (opts.resetFlapsAndDrag) {
      game.flapIndex = 0;
      game.spoilerExtended = false;
      game.reverseThrustActive = false;
    }
    if (opts.resetStartTime) game.startTime = Date.now();
    if (opts.clearGpws) {
      game.isStalling = false;
      game.clearGPWS?.();
    }
  }

  function resetFlightSessionState(game, options = {}) {
    if (!game) return;
    game.placePickerPanel?.classList.add('hidden');
    game.overlay?.classList.add('hidden');
    game.showGateActionPrompt?.(false);
    game.isJejuFlyover = Boolean(options.isJejuFlyover);
    game.isPlaying = true;
    clearFlightCrashAndDamageState(game);
    game.isEngineOff = false;
    game.isJetwayDocked = false;
    resetEngineButtonUi();
    applyGearAndOptionalResets(game, options);
  }

  function retargetDefaultGimhaeIfNeeded(game) {
    if (!game?.defaultGeoAnchor || !game.geoAnchor) return false;
    const anchorMismatch =
      game.geoAnchor.lat !== game.defaultGeoAnchor.lat ||
      game.geoAnchor.lon !== game.defaultGeoAnchor.lon;
    const glbUnaligned = typeof game.isGimhaeGlbAligned === 'function' && !game.isGimhaeGlbAligned();
    if (!anchorMismatch && !glbUnaligned) return false;

    if (typeof game.retargetGeo === 'function' && (game.geoLayer || game.geoIonToken)) {
      game.retargetGeo(game.defaultGeoAnchor, {
        simAnchor: { x: 160, y: 0, z: 1600 },
        flatZones: GIMHAE_FLAT_ZONES.map((z) => ({ ...z })),
      });
      return true;
    }

    Object.assign(game.geoAnchor, game.defaultGeoAnchor);
    if (typeof window !== 'undefined') {
      if (window.GEO_ANCHOR) Object.assign(window.GEO_ANCHOR, game.defaultGeoAnchor);
      if (window.GEO_SIM_ANCHOR) {
        window.GEO_SIM_ANCHOR.x = 160;
        window.GEO_SIM_ANCHOR.z = 0;
      }
    }
    return true;
  }

  const exported = {
    clearFlightCrashAndDamageState,
    resetFlightSessionState,
    retargetDefaultGimhaeIfNeeded,
    resolveGroundY,
  };

  root.FlightSessionState = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
