/**
 * Sky Jet Explorer 3D - Canonical Ground & Water Surface Service (SSOT / DIP)
 *
 * Single source of truth for resolving visual/physical ground and sea elevation
 * across helicopter physics, fixed-wing physics, GPWS, obstacle/terrain collision,
 * proximity shadows/water effects, crash overview floors, and problem reports.
 */
(function (root) {
  'use strict';

  const RUNWAY_SURFACE_Y = 2.12;
  const SEA_SURFACE_Y = -1.5;
  const TILE_CACHE_MAX_DIST_M = 80;
  const WATER_SURFACE_MAX_Y = 4.0;
  const ROOFTOP_SPIKE_THRESHOLD_M = 4.0;
  const MAX_NEGATIVE_DEM_BIAS_M = -80;

  function isGlobalLiveTilesAnchor(ctx) {
    if (!ctx?.geoLayer || typeof ctx.isDefaultGeoAnchor !== 'function') return false;
    if (ctx.isDefaultGeoAnchor()) return false;
    if (ctx.globalRunwayGroup && ctx.globalRunwayGroup.visible) return false;
    return true;
  }

  function resolveLandBaseY(ctx) {
    return isGlobalLiveTilesAnchor(ctx) ? 0.0 : RUNWAY_SURFACE_Y;
  }

  function getDemBias(ctx) {
    const bias = ctx?._geoTilesSurfaceCache?.demBias;
    return Number.isFinite(bias) ? bias : 0;
  }

  function isFlattenZoneActive(ctx, x, z) {
    return typeof ctx?.getGeoTilesFlattenFactor === 'function'
      && ctx.getGeoTilesFlattenFactor(x, z) > 0.05;
  }

  function isTileAboveAircraftCeiling(ctx, cache) {
    if (!cache.isBelowSurface) return false;
    const pos = ctx && ctx.planeGroup ? ctx.planeGroup.position : null;
    const refY = pos && Number.isFinite(pos.y) ? pos.y : Infinity;
    return cache.surfaceY > refY + 6.0;
  }

  function getUsableTileCache(ctx, x, z, opts) {
    const cache = ctx ? ctx._geoTilesSurfaceCache : null;
    if (!cache || !cache.valid || !Number.isFinite(cache.surfaceY)) return null;
    const maxDist = opts && Number.isFinite(opts.maxTileDistM) ? opts.maxTileDistM : TILE_CACHE_MAX_DIST_M;
    if (Math.hypot(x - cache.x, z - cache.z) > maxDist) return null;
    if (isFlattenZoneActive(ctx, x, z)) return null;
    if (opts && opts.allowBelowSurface) return cache;
    return isTileAboveAircraftCeiling(ctx, cache) ? null : cache;
  }

  function readProviderSample(ctx, x, z) {
    const tp = ctx?.terrainProvider;
    const ready = Boolean(tp && typeof tp.isReady === 'function' && tp.isReady(x, z));
    if (!ready) return { ready: false, isWater: false, simH: NaN };
    const isWater = Boolean(typeof tp.isWater === 'function' && tp.isWater(x, z));
    const simH = typeof tp.getHeight === 'function' ? tp.getHeight(x, z) : NaN;
    return { ready: true, isWater, simH };
  }

  function buildResult(worldY, isWater, source, extras) {
    return {
      worldY,
      flight3dSimY: worldY - RUNWAY_SURFACE_Y,
      isWater: Boolean(isWater),
      source,
      normal: extras?.normal || null,
      isBelowSurface: Boolean(extras?.isBelowSurface),
    };
  }

  function resolveLegacyWorldFallback(x, z) {
    if (x >= -700 && x <= 700 && z >= -2200 && z <= 2200) {
      return buildResult(2.0, false, 'airport-flat');
    }
    if (z <= -42800 && z >= -47200 && x >= -700 && x <= 700) {
      return buildResult(2.0, false, 'airport-flat');
    }
    if (z <= -28000 && x >= -25000 && x <= 25000) {
      return buildResult(0.0, false, 'airport-flat');
    }
    return buildResult(SEA_SURFACE_Y, true, 'sea-fallback');
  }

  function resolveTileNormal(cache) {
    if (!Number.isFinite(cache.normalY)) return null;
    return { x: cache.normalX || 0, y: cache.normalY, z: cache.normalZ || 0 };
  }

  function resolveSurface(ctx, x, z, opts = {}) {
    if (!opts.ignoreCustomHook && typeof ctx?.getGroundHeightAt === 'function') {
      const customY = ctx.getGroundHeightAt(x, z);
      if (Number.isFinite(customY)) return buildResult(customY, false, 'custom');
    }

    const tile = getUsableTileCache(ctx, x, z, opts);
    const dem = readProviderSample(ctx, x, z);

    if (tile) {
      const isTileWater = Boolean(dem.isWater && tile.surfaceY <= WATER_SURFACE_MAX_Y);
      return buildResult(tile.surfaceY, isTileWater, 'geo-tiles', {
        normal: resolveTileNormal(tile),
        isBelowSurface: tile.isBelowSurface,
      });
    }

    if (dem.ready) {
      if (dem.isWater) {
        const waterY = Number.isFinite(dem.simH) ? Math.min(SEA_SURFACE_Y, dem.simH) : SEA_SURFACE_Y;
        return buildResult(waterY, true, 'terrain-dem');
      }
      if (Number.isFinite(dem.simH)) {
        const worldY = resolveLandBaseY(ctx) + dem.simH + getDemBias(ctx);
        return buildResult(worldY, false, 'terrain-dem');
      }
    }

    if (opts.fallbackMode === 'legacy-world') {
      return resolveLegacyWorldFallback(x, z);
    }
    if (opts.fallbackMode === 'none') {
      return null;
    }
    return buildResult(resolveLandBaseY(ctx), false, 'airport-flat');
  }

  function updateDemBias(ctx, cache, sample) {
    if (!cache || !sample || sample.isBelowSurface || sample.normalY < 0.75) return;
    const dem = readProviderSample(ctx, sample.simX, sample.simZ);
    if (!dem.ready || dem.isWater || !Number.isFinite(dem.simH)) return;
    const landBaseY = resolveLandBaseY(ctx);
    const delta = sample.surfaceY - (landBaseY + dem.simH);
    // Ignore positive spikes (rooftops/bridges above bare-earth DEM) so DEM fallback never floats upward.
    if (delta > ROOFTOP_SPIKE_THRESHOLD_M) return;
    const clamped = Math.min(0, Math.max(MAX_NEGATIVE_DEM_BIAS_M, delta));
    cache.demBias = Number.isFinite(cache.demBias)
      ? (cache.demBias * 0.8 + clamped * 0.2)
      : clamped;
  }

  function resolveTerrainColliderY(ctx, worldX, worldZ) {
    const dem = readProviderSample(ctx, worldX, worldZ);
    if (!dem.ready || dem.isWater || !Number.isFinite(dem.simH)) return null;
    const landBaseY = resolveLandBaseY(ctx);
    const demBias = getDemBias(ctx);
    const adjustedSimH = dem.simH + demBias;
    if (adjustedSimH <= 10.0) return null;
    const demWorldY = landBaseY + adjustedSimH;
    const tile = getUsableTileCache(ctx, worldX, worldZ, {});
    if (tile && !tile.isBelowSurface) {
      return Math.min(demWorldY, tile.surfaceY);
    }
    return demWorldY;
  }

  const exported = Object.freeze({
    RUNWAY_SURFACE_Y,
    SEA_SURFACE_Y,
    TILE_CACHE_MAX_DIST_M,
    WATER_SURFACE_MAX_Y,
    isGlobalLiveTilesAnchor,
    resolveLandBaseY,
    getDemBias,
    getUsableTileCache,
    resolveSurface,
    updateDemBias,
    resolveTerrainColliderY,
  });

  root.GroundSurface = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
