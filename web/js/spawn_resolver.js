/**
 * Sky Jet Explorer 3D - Airport & Place Spawn Resolver (SRP / OCP / DIP)
 *
 * Pure domain service extracted from ui.js:startAtPlace().
 * Encapsulates declarative special airport spawn descriptors (RKPK, RKSS, RKSI),
 * geodesy coordinate mapping, runway zone geometry, and Cesium Ion token resolution.
 */
(function (root) {
  'use strict';

  const KOREA_BOUNDS = Object.freeze({ minLat: 32, maxLat: 39, minLon: 124, maxLon: 132 });

  const AIRPORT_SPAWN_DESCRIPTORS = Object.freeze({
    RKPK: Object.freeze({
      icao: 'RKPK',
      kind: 'gimhae',
      isGlbAirport: true,
      defaultRunwayLengthM: 3200,
      simAnchor: Object.freeze({ x: 160, y: 0, z: 1600 }),
      localPos: Object.freeze({ x: 160, z: 0 }),
      takeoffStartZ: 1400,
      heightIsMsl: false,
      matchProximity: 0.03,
    }),
    RKSS: Object.freeze({
      icao: 'RKSS',
      kind: 'gimpo',
      isGlbAirport: true,
      defaultRunwayLengthM: 3600,
      lat: 37.5583,
      lon: 126.7910,
      matchProximity: 0.05,
      primaryHeadingDeg: 134.59,
      oppositeHeadingDeg: 314.59,
      lateralOffsetX: -179.1,
      defaultName: '김포국제공항',
      skipProceduralRunway: true,
      flatZoneHalfExtent: 2400,
      flatZoneBlendMargin: 600,
    }),
    RKSI: Object.freeze({
      icao: 'RKSI',
      kind: 'incheon',
      isGlbAirport: true,
      defaultRunwayLengthM: 4000,
      lat: 37.4690,
      lon: 126.4510,
      matchProximity: 0.04,
      runwayRefLat: 37.45809,
      runwayRefLon: 126.42866,
      runwaySnapProximity: 0.008,
      defaultHeadingDeg: 145,
      alwaysBuildRunwayZoneOnRunwaySpawn: true,
    }),
  });

  function isWithinDelta(latA, lonA, latB, lonB, delta) {
    return Math.abs(latA - latB) < delta && Math.abs(lonA - lonB) < delta;
  }

  function normalizeHeading(deg) {
    return Number.isFinite(deg) ? ((deg % 360) + 360) % 360 : undefined;
  }

  function identifyAirportDescriptor(place, baseAnchor) {
    if (place.id && AIRPORT_SPAWN_DESCRIPTORS[place.id]) {
      return AIRPORT_SPAWN_DESCRIPTORS[place.id];
    }
    const pk = AIRPORT_SPAWN_DESCRIPTORS.RKPK;
    if (baseAnchor && isWithinDelta(place.lat, place.lon, baseAnchor.lat, baseAnchor.lon, pk.matchProximity)) {
      return pk;
    }
    const ss = AIRPORT_SPAWN_DESCRIPTORS.RKSS;
    if (isWithinDelta(place.lat, place.lon, ss.lat, ss.lon, ss.matchProximity)) {
      return ss;
    }
    const si = AIRPORT_SPAWN_DESCRIPTORS.RKSI;
    if (isWithinDelta(place.lat, place.lon, si.lat, si.lon, si.matchProximity)) {
      return si;
    }
    return null;
  }

  function resolveEffectiveCoords(place, descriptor, spawnMode, globalAirports) {
    if (!descriptor || descriptor.kind !== 'incheon' || spawnMode !== 'runway') {
      return { lat: place.lat, lon: place.lon, incheonRef: null };
    }
    const incheonRef = Array.isArray(globalAirports?.airports)
      ? globalAirports.airports.find((a) => a.icao === descriptor.icao) || null
      : null;

    if (!isWithinDelta(place.lat, place.lon, descriptor.lat, descriptor.lon, descriptor.runwaySnapProximity)) {
      return { lat: place.lat, lon: place.lon, incheonRef };
    }
    return {
      lat: Number.isFinite(incheonRef?.lat) ? incheonRef.lat : descriptor.runwayRefLat,
      lon: Number.isFinite(incheonRef?.lon) ? incheonRef.lon : descriptor.runwayRefLon,
      incheonRef,
    };
  }

  function resolveLocalPosition({ lat, lon, descriptor, baseAnchor, geodesy, geoLocalDelta }) {
    if (descriptor?.kind === 'gimhae') {
      return { ...descriptor.localPos };
    }
    const inKorea =
      lat >= KOREA_BOUNDS.minLat &&
      lat <= KOREA_BOUNDS.maxLat &&
      lon >= KOREA_BOUNDS.minLon &&
      lon <= KOREA_BOUNDS.maxLon;

    if (!inKorea) return { x: 0, z: 0 };
    if (geodesy && typeof geodesy.wgs84ToGame === 'function' && baseAnchor) {
      return geodesy.wgs84ToGame(lat, lon, baseAnchor);
    }
    if (typeof geoLocalDelta === 'function') {
      return geoLocalDelta({ lat, lon, old: { x: 0, z: 0 } }).local;
    }
    return { x: 0, z: 0 };
  }

  function resolveGimpoHeading(descriptor, headingNorm) {
    const useOpp = Boolean(
      headingNorm !== undefined &&
      Math.abs((((headingNorm - descriptor.oppositeHeadingDeg) + 540) % 360) - 180) < 45
    );
    return {
      headingDeg: useOpp ? descriptor.oppositeHeadingDeg : descriptor.primaryHeadingDeg,
      gimpoUseOpposite: useOpp,
    };
  }

  function resolveHeading({ descriptor, spawnMode, place, baseAnchor, airportMeta, incheonRef }) {
    const headingNorm = normalizeHeading(place.headingDeg);
    const kind = descriptor?.kind;
    if (kind === 'gimhae' && Number.isFinite(baseAnchor?.headingDeg)) {
      return { headingDeg: baseAnchor.headingDeg, gimpoUseOpposite: false };
    }
    if (kind === 'gimpo' && spawnMode === 'runway') {
      return resolveGimpoHeading(descriptor, headingNorm);
    }
    if (kind === 'incheon' && spawnMode === 'runway' && !headingNorm) {
      return {
        headingDeg: Number.isFinite(incheonRef?.headingDeg) ? incheonRef.headingDeg : descriptor.defaultHeadingDeg,
        gimpoUseOpposite: false,
      };
    }
    return { headingDeg: headingNorm ?? normalizeHeading(airportMeta?.headingDeg), gimpoUseOpposite: false };
  }

  function buildGimpoRunwayZone(place, descriptor, local) {
    return {
      cx: local.x,
      cz: local.z,
      halfW: descriptor.flatZoneHalfExtent,
      halfL: descriptor.flatZoneHalfExtent,
      length: descriptor.defaultRunwayLengthM,
      width: 60,
      targetY: -1.2,
      icao: descriptor.icao,
      name: place.name || descriptor.defaultName,
      skipProceduralRunway: true,
    };
  }

  function shouldBuildGenericRunwayZone(descriptor, spawnMode, resolvedRwyLen) {
    const isGlb = Boolean(descriptor && descriptor.isGlbAirport);
    const forceIncheon = Boolean(descriptor && descriptor.alwaysBuildRunwayZoneOnRunwaySpawn && spawnMode === 'runway');
    return (!isGlb && resolvedRwyLen > 0) || forceIncheon;
  }

  function buildRunwayZone({ place, descriptor, spawnMode, local, airportMeta, resolvedRwyLen }) {
    if (descriptor && descriptor.kind === 'gimpo' && spawnMode === 'runway') {
      return buildGimpoRunwayZone(place, descriptor, local);
    }
    if (!shouldBuildGenericRunwayZone(descriptor, spawnMode, resolvedRwyLen)) return null;

    const meta = airportMeta || {};
    const width = place.runwayWidthM || meta.runwayWidthM || 60;
    return {
      cx: local.x,
      cz: local.z,
      halfW: Math.max(250, width * 4),
      halfL: Math.max(1200, resolvedRwyLen * 0.65),
      length: resolvedRwyLen,
      width: meta.runwayWidthM || 46,
      targetY: -1.2,
      icao: meta.icao || place.id || '',
      name: meta.name || place.name || '',
    };
  }

  function resolveIonToken(deps) {
    let token = deps.ionToken || '';
    if (!token && deps.storage && typeof deps.storage.getItem === 'function') {
      try {
        token = deps.storage.getItem('hajun3d.ionToken') || '';
      } catch {
        token = '';
      }
    }
    return token;
  }

  function resolveElevation(place, airportMeta) {
    const placeHasKnown = Number.isFinite(place.elevationM) && !place.elevationUnknown;
    const metaHasKnown = Boolean(airportMeta && Number.isFinite(airportMeta.elevationM) && airportMeta.elevationM > 0);
    let groundElevM = 0;
    if (placeHasKnown) groundElevM = Number(place.elevationM);
    else if (metaHasKnown) groundElevM = Number(airportMeta.elevationM);
    return { hasKnownElev: placeHasKnown || metaHasKnown, groundElevM };
  }

  function buildRetargetOptions({ descriptor, local, runwayZone, deps }) {
    const isGimhae = descriptor?.kind === 'gimhae';
    const isGimpo = descriptor?.kind === 'gimpo';
    const opts = {
      ionToken: resolveIonToken(deps),
      simAnchor: isGimhae ? { ...descriptor.simAnchor } : { x: local.x, y: 0, z: local.z },
      runwayZone,
      heightIsMsl: !isGimhae,
    };
    if (isGimpo) {
      const ext = descriptor.flatZoneHalfExtent;
      opts.flatZones = [{
        minX: local.x - ext,
        maxX: local.x + ext,
        minZ: local.z - ext,
        maxZ: local.z + ext,
        height: 0,
        blendMargin: descriptor.flatZoneBlendMargin,
      }];
    } else if (!isGimhae && !runwayZone) {
      opts.flatZones = [];
    }
    return opts;
  }

  function resolveRunwayLength(place, airportMeta, descriptor) {
    if (Number.isFinite(place.runwayLengthM) && place.runwayLengthM > 0) return place.runwayLengthM;
    return airportMeta?.runwayLengthM || descriptor?.defaultRunwayLengthM || 0;
  }

  function resolveTakeoffPosition({ descriptor, local, effectiveRwyLen, gimpoUseOpposite }) {
    const isGimpo = descriptor?.kind === 'gimpo';
    const isGimhae = descriptor?.kind === 'gimhae';
    const offsetX = isGimpo
      ? (gimpoUseOpposite ? -descriptor.lateralOffsetX : descriptor.lateralOffsetX)
      : 0;
    return {
      startTakeoffX: isGimpo ? local.x + offsetX : local.x,
      startTakeoffZ: isGimhae ? descriptor.takeoffStartZ : local.z + Math.max(400, effectiveRwyLen / 2 - 180),
    };
  }

  function buildAnchorNext({ isGimhae, baseAnchor, lat, lon, groundElevM, headingDeg }) {
    if (isGimhae && baseAnchor) return { ...baseAnchor };
    const next = { lat, lon, height: groundElevM };
    if (headingDeg !== undefined) next.headingDeg = headingDeg;
    return next;
  }

  function resolveSpawnPlan(place, deps = {}) {
    const baseAnchor = deps.baseAnchor || null;
    const spawnMode = place.spawnMode || 'cruise';
    const descriptor = identifyAirportDescriptor(place, baseAnchor);
    const kind = descriptor ? descriptor.kind : null;
    const isGimhae = kind === 'gimhae';
    const isGimpo = kind === 'gimpo';

    const { lat, lon, incheonRef } = resolveEffectiveCoords(place, descriptor, spawnMode, deps.globalAirports);
    const local = resolveLocalPosition({
      lat, lon, descriptor, baseAnchor, geodesy: deps.geodesy, geoLocalDelta: deps.geoLocalDelta,
    });
    const airportMeta = (!isGimhae && !isGimpo && deps.resolveAirportRunwayMeta)
      ? deps.resolveAirportRunwayMeta(place)
      : null;
    const { hasKnownElev, groundElevM } = resolveElevation(place, airportMeta);
    const { headingDeg, gimpoUseOpposite } = resolveHeading({
      descriptor, spawnMode, place, baseAnchor, airportMeta, incheonRef,
    });

    const resolvedRwyLen = resolveRunwayLength(place, airportMeta, descriptor);
    const runwayZone = buildRunwayZone({ place, descriptor, spawnMode, local, airportMeta, resolvedRwyLen });
    const canRunwayTakeoff = spawnMode === 'runway' && Boolean(runwayZone || isGimhae);
    const effectiveRwyLen = Math.max(1800, Math.min(4800, resolvedRwyLen || 3000));
    const { startTakeoffX, startTakeoffZ } = resolveTakeoffPosition({
      descriptor, local, effectiveRwyLen, gimpoUseOpposite,
    });

    return {
      spawnMode,
      descriptor,
      isGimhae,
      isGimpo,
      local,
      aglM: spawnMode === 'scenic' ? 350 : 1100,
      hasKnownElev,
      groundElevM,
      headingDeg,
      runwayZone,
      canRunwayTakeoff,
      effectiveRwyLen,
      startTakeoffX,
      startTakeoffZ,
      anchorNext: buildAnchorNext({ isGimhae, baseAnchor, lat, lon, groundElevM, headingDeg }),
      retargetOptions: buildRetargetOptions({ descriptor, local, runwayZone, deps }),
      needsElevationCheck: !isGimhae && !isGimpo && (!hasKnownElev || groundElevM === 0),
    };
  }

  const exported = {
    AIRPORT_SPAWN_DESCRIPTORS,
    identifyAirportDescriptor,
    resolveSpawnPlan,
  };

  root.SpawnResolver = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
