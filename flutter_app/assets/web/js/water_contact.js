/**
 * Sky Jet Explorer 3D - Water Surface Adapter & Event Router (SSOT / OCP)
 *
 * Pure universal water contact hydrodynamics, buoyancy, flooding, impact limits,
 * and G/kinetic-energy calibration live in `@stlim0727/flightsim-core` (`FlightSimCore`).
 *
 * This browser adapter owns:
 *   - `GroundSurface` / 3D-Tiles sea-level coordinate sampling
 *   - Korean crash-cause labeling
 *   - Game UI / sound / blackbox / rescue-modal event routing
 */
(function (root) {
  'use strict';

  function coreApi() {
    const api = root?.FlightSimCore || root?.Flight3dPhysics;
    if (!api) {
      throw new Error('FlightSimCore bundle must be loaded before water_contact.js');
    }
    return api;
  }

  function getDefaultLimits() {
    return coreApi().WATER_CONTACT_LIMITS;
  }

  function getSeabedOffsetM() {
    return coreApi().WATER_SEABED_OFFSET_M ?? 45.0;
  }

  function resolveProfile(descriptor, specs) {
    return coreApi().resolveWaterContactProfile(descriptor, specs);
  }

  function createState() {
    return coreApi().createWaterContactState();
  }

  function stepBodyWaterContact(state, body, surface, profile, dt) {
    return coreApi().stepBodyWaterContact(state, body, surface, profile, dt);
  }

  function adjustCrashImpactMetrics(cause, impactKmh, sinkRate, options = {}) {
    return coreApi().computeWaterCrashImpactMetrics(cause, impactKmh, sinkRate, options);
  }

  function sampleWaterSurface(ctx, x, z) {
    const seabedOffset = getSeabedOffsetM();
    const gs = root.GroundSurface;
    const surf = gs?.resolveSurface
      ? gs.resolveSurface(ctx, x, z, { ignoreCustomHook: true, fallbackMode: 'legacy-world' })
      : null;
    if (surf) {
      return {
        isWater: Boolean(surf.isWater),
        waterY: surf.isWater ? surf.worldY : -Infinity,
        surfaceY: surf.worldY,
        seabedY: surf.isWater ? (surf.worldY - seabedOffset) : surf.worldY,
        source: surf.source,
      };
    }
    const seaY = gs?.SEA_SURFACE_Y ?? -1.5;
    const overAirport = typeof ctx?.isOverAirport === 'function' ? ctx.isOverAirport(x, z) : false;
    const isWater = !overAirport;
    return {
      isWater,
      waterY: isWater ? seaY : -Infinity,
      surfaceY: isWater ? seaY : 2.12,
      seabedY: isWater ? (seaY - seabedOffset) : 2.12,
      source: isWater ? 'sea-fallback' : 'airport-flat',
    };
  }

  /**
   * Resolves canonical water level in FlightPhysicsCore simulation Y coordinates so
   * fixed-wing aircraft over live 3D Tiles bays match the exact visual sea level.
   */
  function resolveFlight3dWaterLevelSimY(ctx, sx, sz, tileSurf, overWater, isOverAirportFn) {
    if (tileSurf && tileSurf.surfaceY > 5.0) return -100.0;
    const groundY = ctx?.groundY || 6.84;
    const groundOffset = ctx?._flight3dGroundOffset ?? 3.5;
    if (overWater === true) {
      if (tileSurf && Number.isFinite(tileSurf.surfaceY) && tileSurf.surfaceY <= 4.0) {
        return tileSurf.surfaceY - groundY + groundOffset;
      }
      return ctx._terrainSurfaceSeaSimY;
    }
    if (overWater === false) return -100.0;
    return isOverAirportFn(sx, sz) ? -100.0 : ctx._terrainSurfaceSeaSimY;
  }

  function classifyWaterCrashCause(ev) {
    if (!ev) return '해상 기수 급강하 격돌 추락';
    if (ev.cause) return ev.cause;
    if (ev.strikePart === 'tail-rotor') return '해상 테일 로터 수면 충돌 추락';
    if (ev.strikePart === 'main-rotor') return '해상 메인 로터 수면 충돌 추락';
    if (ev.strikePart === 'rollover') return '해상 수면 전복 추락';

    const allLimits = getDefaultLimits();
    const limits = ev.isAmphibious
      ? allLimits.amphibian
      : (ev.isHelicopter
        ? (ev.hasFloats ? allLimits.helicopterFloats : allLimits.helicopter)
        : allLimits.landplane);
    if ((ev.sinkRate || 0) > limits.maxSinkRate) return '해상 과속 강하 격돌 추락';
    if ((ev.speedMs || 0) > limits.maxSpeedMs) return '해상 고속 격돌 추락';
    if (Math.abs(ev.rollDeg || 0) > limits.maxRollDeg) {
      return ev.isHelicopter ? '해상 수면 전복 추락' : '해상 주익 접촉 전복 추락';
    }
    return '해상 기수 급강하 격돌 추락';
  }

  function buildWaterDitchRescueLine(game) {
    const reg = game.aircraftRegistry || root.DEFAULT_AIRCRAFT_REGISTRY;
    const paxCapacity = reg?.getPassengerCapacity?.(game.currentPlaneType);
    const rescuedPax = Number.isFinite(paxCapacity)
      ? (paxCapacity <= 0 ? 0 : Math.min(game.passengers ?? paxCapacity, paxCapacity))
      : (game.passengers ?? 180);
    return rescuedPax > 0
      ? `${rescuedPax}명의 승객 전원이 구명정으로 안전하게 구조되었습니다!`
      : '조종사가 구명정으로 안전하게 구조되었습니다!';
  }

  function handleWaterCrashEvent(game, ev) {
    game.clearGPWS?.();
    const cause = classifyWaterCrashCause(ev);
    root.FlightBlackbox?.recordEvent?.(game, 'waterCrash', {
      cause,
      strikePart: ev.strikePart || null,
      sinkRate: Number.isFinite(ev.sinkRate) ? Math.round(ev.sinkRate * 100) / 100 : null,
      speedMs: Number.isFinite(ev.speedMs) ? Math.round(ev.speedMs * 10) / 10 : null,
    });
    const p = game.planeGroup?.position;
    const crashGroundY = Number.isFinite(ev.waterY)
      ? ev.waterY
      : (p ? sampleWaterSurface(game, p.x, p.z).surfaceY : undefined);
    game.triggerWaterCrash?.(cause, {
      crashGroundY,
      strikePart: ev.strikePart || null,
      isHelicopter: Boolean(ev.isHelicopter),
      isWater: true,
      sinkRate: ev.sinkRate,
      speedMs: ev.speedMs,
    });
    return true;
  }

  function handleWaterTouchdownEvent(game, ev) {
    const isAmphib = ev.type === 'amphibianWaterTouchdown';
    root.FlightBlackbox?.recordEvent?.(game, ev.type, {
      sinkRate: Number.isFinite(ev.sinkRate) ? Math.round(ev.sinkRate * 100) / 100 : null,
      speedMs: Number.isFinite(ev.speedMs) ? Math.round(ev.speedMs * 10) / 10 : null,
    });
    if (isAmphib) game.clearGPWS?.();
    else game.isWaterLanding = true;
    game.triggerWaterTouchdownSplash?.(ev.sinkRate || 2.0);
    game.playWaterSplashSound?.(game.groundSpeed || 25, ev.sinkRate || 2.0);
    game.flightPhase = 'TOUCHDOWN';
    if (game.phaseDisplay) {
      game.phaseDisplay.textContent = isAmphib
        ? '수상 착수 완료 (수상 활주 / 이수 가능)'
        : '해상 비상착수 안전 부유 중';
    }
    game.showPopup?.(isAmphib
      ? '🌊 [수상 착수 완료] 안정적인 수상 안착! 출력을 올리면 수면에서 다시 이륙할 수 있습니다.'
      : '🌊 [비상착수 성공] 수면 비상착수 완료! (허드슨강의 기적)');
    game.score = (game.score || 0) + (isAmphib ? 1500 : 2000);
    game.checkEmergencyLandingSuccess?.(isAmphib ? 'amphibian_water' : 'water_landing');
    return true;
  }

  function handleWaterStoppedEvent(game) {
    if (!game.isWaterLanding || game.waterSuccessShown) return false;
    game.waterSuccessShown = true;
    root.FlightBlackbox?.recordEvent?.(game, 'landingStopped', { onWater: true });
    const rescueLine = buildWaterDitchRescueLine(game);
    setTimeout(() => {
      game.showLobbyResult?.({
        title: '🌊 MIRACLE DITCHING SUCCESS!',
        html: `
          <span style="color:#0284c7; font-weight:800; font-size:16px;">🌊 성공적인 해상 비상착수 (Water Ditching)</span><br>
          완벽한 강하율과 기수 각도로 수면에 부드럽게 안착했습니다.<br>
          ${rescueLine}
        `,
        primaryLabel: '게이트에서 다시 시작 🔄',
        phaseLabel: '다시 이륙',
      });
    }, 1800);
    return true;
  }

  function handleWaterEvent(game, ev) {
    if (!game || !ev) return false;
    if (ev.type === 'waterCrash') return handleWaterCrashEvent(game, ev);
    if (ev.type === 'waterSpray') {
      const p = game.planeGroup?.position;
      if (p && ev.intensity > 0.25 && Math.random() < Math.min(0.6, ev.intensity * 0.45)) {
        game.createWaterSpray?.(p);
      }
      return true;
    }
    if (ev.type === 'amphibianWaterTouchdown' || ev.type === 'waterDitching') {
      return handleWaterTouchdownEvent(game, ev);
    }
    if (ev.type === 'landingStopped') return handleWaterStoppedEvent(game);
    return false;
  }

  const exported = Object.freeze({
    get DEFAULT_LIMITS() { return getDefaultLimits(); },
    get SEABED_OFFSET_M() { return getSeabedOffsetM(); },
    resolveProfile,
    sampleWaterSurface,
    resolveFlight3dWaterLevelSimY,
    createState,
    stepBodyWaterContact,
    classifyWaterCrashCause,
    adjustCrashImpactMetrics,
    handleWaterEvent,
  });

  if (root) {
    root.WaterContact = exported;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
