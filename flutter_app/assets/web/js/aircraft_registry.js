/**
 * Sky Jet Explorer 3D - Declarative Aircraft Descriptor & Plugin Registry (OCP / LSP / DIP)
 *
 * Single source of truth for aircraft metadata, unified geometry contract, capabilities,
 * landing tolerances, GLB normalization, avionics/propulsion audio profiles, and flight3d overrides.
 * New aircraft register once here without scattering `if (planeType === ...)` branches across subsystems.
 */
(function (root) {
  'use strict';

  const AVIONICS_PROFILES = Object.freeze({
    airbus: Object.freeze({
      cautionFreqs: [960], cautionStep: 0.14, cautionWave: 'sine', cautionVol: 0.28,
      whoopStart: 480, whoopEnd: 960, whoopStep: 0.23, whoopWave: 'sawtooth',
      stallFreq: 1200, stallWave: 'square', stallCount: 3, stallStep: 0.055, stallVol: 0.16,
    }),
    boeing: Object.freeze({
      cautionFreqs: [660, 440], cautionStep: 0.18, cautionWave: 'triangle', cautionVol: 0.26,
      whoopStart: 380, whoopEnd: 790, whoopStep: 0.28, whoopWave: 'sawtooth',
      stallFreq: 135, stallWave: 'square', stallCount: 4, stallStep: 0.04, stallVol: 0.22, stallJitter: 35,
    }),
    mcdonnell: Object.freeze({
      cautionFreqs: [520, 390], cautionStep: 0.20, cautionWave: 'sine', cautionVol: 0.27,
      whoopStart: 330, whoopEnd: 660, whoopStep: 0.30, whoopWave: 'sawtooth',
      stallFreq: 340, stallWave: 'triangle', stallCount: 3, stallStep: 0.07, stallVol: 0.24,
    }),
    atr: Object.freeze({
      cautionFreqs: [880, 1320, 880], cautionStep: 0.11, cautionWave: 'triangle', cautionVol: 0.24,
      whoopStart: 500, whoopEnd: 920, whoopStep: 0.25, whoopWave: 'triangle',
      stallFreq: 720, stallWave: 'triangle', stallCount: 3, stallStep: 0.065, stallVol: 0.22,
    }),
    concorde: Object.freeze({
      cautionFreqs: [1480, 1480], cautionStep: 0.10, cautionWave: 'square', cautionVol: 0.16,
      whoopStart: 620, whoopEnd: 1240, whoopStep: 0.20, whoopWave: 'sawtooth',
      stallFreq: 1620, stallWave: 'square', stallCount: 4, stallStep: 0.045, stallVol: 0.15,
    }),
    amphibian: Object.freeze({
      cautionFreqs: [340, 260], cautionStep: 0.19, cautionWave: 'sawtooth', cautionVol: 0.18,
      whoopStart: 280, whoopEnd: 560, whoopStep: 0.30, whoopWave: 'sawtooth',
      stallFreq: 220, stallWave: 'sawtooth', stallCount: 2, stallStep: 0.09, stallVol: 0.18,
    }),
    vintage: Object.freeze({
      cautionFreqs: [240], cautionStep: 0.22, cautionWave: 'sine', cautionVol: 0.08,
      whoopStart: 180, whoopEnd: 240, whoopStep: 0.32, whoopWave: 'sine',
      stallFreq: 190, stallWave: 'sine', stallCount: 2, stallStep: 0.12, stallVol: 0.07,
    }),
  });

  const DEFAULT_LANDING_TOLERANCE = Object.freeze({
    maxSafeSinkMs: 4.5,
    maxSafeG: 3.2,
    ruggedLandingMessage: null,
  });

  const AMPHIBIAN_BODY_SUPPORT = Object.freeze(
    [
      ['belly', [0, -1.8, -4.8], 1 / 3],
      ['belly', [0, -1.8, 0.0], 1 / 3],
      ['belly', [0, -1.6, 4.8], 1 / 3],
      ['nose', [0, -1.5, -8.8], 1],
      ['tail', [0, -0.8, 10.5], 1],
      ['wingL', [-13.5, -1.0, 0.5], 1],
      ['wingR', [13.5, -1.0, 0.5], 1],
    ].map(([id, position, weight], index) =>
      Object.freeze({ id, key: `${id}:${index}`, position: Object.freeze(position), weight })
    )
  );

  const DEFAULT_GLB_NORMALIZE = Object.freeze({
    targetLengthM: 38.0,
    alignMode: 'center',
    yOffset: 1.2,
    yawRad: 0,
  });

  const DEFAULT_FLIGHT3D_OVERRIDES = Object.freeze({
    gearY: -3.27,
    mainGearY: -3.30,
    gearDrag: 0.024,
    flapAngles: Object.freeze([0, 10, 25, 40]),
    idleN1Percent: 22.0,
    spoolUpTimeSec: 3.2,
    spoolDownTimeSec: 2.4,
    reverseThrustEfficiency: 0.45,
    cgGroundHeightM: 3.5,
    bodySupportPoints: undefined,
    configurationLimits: undefined,
  });

  function buildGeometry(rawGeom, isHelicopter) {
    const g = rawGeom || {};
    const wingspanM = g.wingspanM ?? 35.8;
    const defaultClearance = isHelicopter ? 1.26 : 4.35;
    const defaultUpClearance = isHelicopter ? 1.26 : 2.55;
    const defaultShadow = isHelicopter ? 9.5 : Math.max(24, Math.min(68, wingspanM));
    return Object.freeze({
      wingspanM,
      lengthM: g.lengthM ?? 37.6,
      gearDownClearanceM: g.gearDownClearanceM ?? defaultClearance,
      gearUpClearanceM: g.gearUpClearanceM ?? defaultUpClearance,
      waterShadowSpanM: g.waterShadowSpanM ?? defaultShadow,
      skidBottomY: g.skidBottomY ?? null,
    });
  }

  function buildCapabilities(rawCaps, category) {
    const c = rawCaps || {};
    const isHelicopter = category === 'helicopter';
    const isPropeller = category === 'turboprop' || category === 'piston' || category === 'amphibian';
    return Object.freeze({
      isHelicopter,
      isPropeller,
      isAmphibious: Boolean(c.isAmphibious),
      hasFloats: Boolean(c.hasFloats),
      isVintage: Boolean(c.isVintage),
      isFixedGear: Boolean(c.isFixedGear),
      hasFlaps: c.hasFlaps !== false,
      canFeatherProp: Boolean(c.canFeatherProp),
      hasGravelKit: Boolean(c.hasGravelKit),
    });
  }

  function buildAudioProfile(rawAudio, capabilities) {
    const a = rawAudio || {};
    const defaultType = capabilities.isHelicopter ? 'helicopter' : (capabilities.isPropeller ? 'piston' : 'jet');
    return Object.freeze({
      propulsionType: a.propulsionType || defaultType,
      pistonVariant: a.pistonVariant || null,
      avionicsProfile: AVIONICS_PROFILES[a.avionicsKey] || AVIONICS_PROFILES.airbus,
    });
  }

  const SPAWN_PRESETS = Object.freeze({
    helicopter: Object.freeze({ cruiseSpeedMs: 50, cruisePitchRad: 0.0, cruiseTrimDeg: 0.0, cruiseThrottle: 0.56, cruiseN1: 100.0 }),
    vintage: Object.freeze({ cruiseSpeedMs: 55, cruisePitchRad: 0.05, cruiseTrimDeg: 2.0, cruiseThrottle: 0.70, cruiseN1: 75.0 }),
    amphibious: Object.freeze({ cruiseSpeedMs: 75, cruisePitchRad: 0.09, cruiseTrimDeg: 6.0, cruiseThrottle: 0.65, cruiseN1: 72.0 }),
    default: Object.freeze({ cruiseSpeedMs: 118, cruisePitchRad: 0.078, cruiseTrimDeg: 4.0, cruiseThrottle: 0.58, cruiseN1: 70.0 }),
  });

  function resolveSpawnPreset(capabilities) {
    if (capabilities.isHelicopter) return SPAWN_PRESETS.helicopter;
    if (capabilities.isVintage) return SPAWN_PRESETS.vintage;
    if (capabilities.isAmphibious) return SPAWN_PRESETS.amphibious;
    return SPAWN_PRESETS.default;
  }

  function buildSpawnProfile(rawSpawn, capabilities) {
    return Object.freeze({
      ...resolveSpawnPreset(capabilities),
      runwayStartThrottle: 0,
      ...(rawSpawn || {}),
    });
  }

  function resolveDefaultCapacity(capabilities) {
    if (capabilities.isVintage) return 0;
    if (capabilities.isHelicopter) return 4;
    if (capabilities.isAmphibious) return 18;
    return 180;
  }

  function buildCabinProfile(rawCabin, capabilities) {
    const c = rawCabin || {};
    const defaultCap = resolveDefaultCapacity(capabilities);
    const capacity = Math.max(0, Math.round(Number.isFinite(c.capacity) ? c.capacity : defaultCap));
    const defaultMaxRow = capacity >= 30 ? Math.max(1, Math.ceil(capacity / 6)) : 0;
    const maxRow = Math.max(0, Math.round(Number.isFinite(c.maxRow) ? c.maxRow : defaultMaxRow));
    const fallbackLetters = maxRow > 0 ? 'ABCDEF' : '';
    const seatLetters = typeof c.seatLetters === 'string' ? c.seatLetters : fallbackLetters;
    return Object.freeze({
      capacity,
      maxRow,
      seatLetters,
      hasCabinCrew: typeof c.hasCabinCrew === 'boolean' ? c.hasCabinCrew : capacity >= 30,
      hasPremiumCabin: typeof c.hasPremiumCabin === 'boolean' ? c.hasPremiumCabin : capacity >= 200,
    });
  }

  function normalizeDescriptor(raw) {
    const id = String(raw.id).toLowerCase();
    const category = raw.category || 'jet';
    const capabilities = buildCapabilities(raw.capabilities, category);
    const meta = raw.metadata || {};

    return Object.freeze({
      id,
      flight3dId: raw.flight3dId || id.toUpperCase(),
      aliases: Object.freeze((raw.aliases || []).map((a) => String(a).toLowerCase())),
      category,
      metadata: Object.freeze({
        defaultRegCode: meta.defaultRegCode || 'RESCUE-01',
        displayTitle: meta.displayTitle || id.toUpperCase(),
      }),
      cabin: buildCabinProfile(raw.cabin, capabilities),
      geometry: buildGeometry(raw.geometry, capabilities.isHelicopter),
      capabilities,
      spawn: buildSpawnProfile(raw.spawn, capabilities),
      landingTolerance: Object.freeze({ ...DEFAULT_LANDING_TOLERANCE, ...raw.landingTolerance }),
      damageProfile: Object.freeze({ tailClipYRatio: raw.damageProfile?.tailClipYRatio ?? 0.52 }),
      glbNormalize: Object.freeze({ ...DEFAULT_GLB_NORMALIZE, ...raw.glbNormalize }),
      audio: buildAudioProfile(raw.audio, capabilities),
      flight3dOverrides: Object.freeze({ ...DEFAULT_FLIGHT3D_OVERRIDES, ...raw.flight3dOverrides }),
      helicopterConfigKey: raw.helicopterConfigKey || null,
      helicopterSpecsKey: raw.helicopterSpecsKey || null,
    });
  }

  class AircraftRegistry {
    constructor(initialDescriptors = []) {
      this._descriptors = new Map();
      this._aliases = new Map();
      this._order = [];
      for (const item of initialDescriptors) {
        this.register(item);
      }
    }

    register(rawDescriptor) {
      const descriptor = normalizeDescriptor(rawDescriptor);
      if (!this._descriptors.has(descriptor.id)) {
        this._order.push(descriptor.id);
      }
      this._descriptors.set(descriptor.id, descriptor);
      for (const alias of descriptor.aliases) {
        this._aliases.set(alias, descriptor.id);
      }
      return descriptor;
    }

    resolveId(type) {
      const key = String(type || 'a320').toLowerCase();
      if (this._descriptors.has(key)) return key;
      if (this._aliases.has(key)) return this._aliases.get(key);
      if (key.startsWith('a320')) return 'a320';
      if (key.startsWith('b737')) return 'b737';
      return 'a320';
    }

    get(type) {
      const id = this.resolveId(type);
      return this._descriptors.get(id) || this._descriptors.get('a320');
    }

    has(type) {
      const key = String(type || '').toLowerCase();
      return this._descriptors.has(key) || this._aliases.has(key);
    }

    listIds() {
      return [...this._order];
    }

    getBellyClearanceM(type, gearExtended) {
      const d = this.get(type);
      return gearExtended ? d.geometry.gearDownClearanceM : d.geometry.gearUpClearanceM;
    }

    getCollisionEnvelope(type, gearExtended) {
      const d = this.get(type);
      const maxHalfSpan = d.capabilities.isHelicopter ? 4.2 : 28;
      const minHalfSpan = d.capabilities.isHelicopter ? 0 : 5;
      const maxNose = d.capabilities.isHelicopter ? 4.8 : 24;
      const minNose = d.capabilities.isHelicopter ? 0 : 5;
      return {
        halfSpan: Math.min(maxHalfSpan, Math.max(minHalfSpan, d.geometry.wingspanM * 0.45)),
        noseReach: Math.min(maxNose, Math.max(minNose, d.geometry.lengthM * 0.45)),
        bellyOffset: this.getBellyClearanceM(type, gearExtended),
      };
    }

    getCabinProfile(type) {
      return this.get(type).cabin;
    }

    getPassengerCapacity(type) {
      return this.get(type).cabin.capacity;
    }

    resolveHelicopterConfig(type, f3dCore) {
      const d = this.get(type);
      if (!d.capabilities.isHelicopter || !f3dCore) return null;
      return (d.helicopterConfigKey && f3dCore[d.helicopterConfigKey]) || null;
    }

    resolveHelicopterSpecs(type, f3dCore) {
      const d = this.get(type);
      if (!d.capabilities.isHelicopter || !f3dCore) return null;
      return (d.helicopterSpecsKey && f3dCore[d.helicopterSpecsKey]) || null;
    }
  }

  const BUILTIN_DESCRIPTORS = [
    {
      id: 'a320',
      flight3dId: 'A320',
      aliases: ['a320_simplified', 'a320_detailed', 'airbus_a320'],
      category: 'jet',
      metadata: { defaultRegCode: 'HL8031', displayTitle: 'AIRBUS A320' },
      cabin: { capacity: 180, maxRow: 30, seatLetters: 'ABCDEF', hasCabinCrew: true, hasPremiumCabin: false },
      geometry: { wingspanM: 35.80, lengthM: 37.57, waterShadowSpanM: 34 },
      glbNormalize: { targetLengthM: 37.6, alignMode: 'center', yOffset: 1.83, yawRad: Math.PI },
      audio: { avionicsKey: 'airbus' },
      flight3dOverrides: { configurationLimits: { flap: [0, 230, 200, 177], gearOperating: 250, gearExtended: 280 } },
    },
    {
      id: 'a350',
      flight3dId: 'A350',
      aliases: ['airbus_a350'],
      category: 'jet',
      metadata: { defaultRegCode: 'HL8500', displayTitle: 'AIRBUS A350-900 XWB' },
      cabin: { capacity: 325, maxRow: 42, seatLetters: 'ABCDEFGHK', hasCabinCrew: true, hasPremiumCabin: true },
      geometry: { wingspanM: 64.75, lengthM: 66.80, waterShadowSpanM: 58 },
      glbNormalize: { targetLengthM: 66.8, alignMode: 'center', yOffset: 5.26, yawRad: Math.PI },
      audio: { avionicsKey: 'airbus' },
    },
    {
      id: 'b737',
      flight3dId: 'B738',
      aliases: ['b738', 'b737_800'],
      category: 'jet',
      metadata: { defaultRegCode: 'HL8378', displayTitle: 'BOEING 737-800' },
      cabin: { capacity: 189, maxRow: 32, seatLetters: 'ABCDEF', hasCabinCrew: true, hasPremiumCabin: false },
      geometry: { wingspanM: 35.80, lengthM: 39.47, waterShadowSpanM: 34 },
      glbNormalize: { targetLengthM: 39.5, alignMode: 'center', yOffset: 1.2, yawRad: 0 },
      audio: { avionicsKey: 'boeing' },
    },
    {
      id: 'b737_max8',
      flight3dId: 'B738',
      aliases: ['b737_max'],
      category: 'jet',
      metadata: { defaultRegCode: 'HL8378', displayTitle: 'BOEING 737 MAX 8' },
      cabin: { capacity: 189, maxRow: 32, seatLetters: 'ABCDEF', hasCabinCrew: true, hasPremiumCabin: false },
      geometry: { wingspanM: 35.92, lengthM: 39.52, waterShadowSpanM: 34 },
      glbNormalize: { targetLengthM: 39.5, alignMode: 'center', yOffset: 1.2, yawRad: 0 },
      audio: { avionicsKey: 'boeing' },
    },
    {
      id: 'b737_200',
      flight3dId: 'B738',
      category: 'jet',
      metadata: { defaultRegCode: 'HL7237', displayTitle: 'BOEING 737-200 ADV' },
      cabin: { capacity: 115, maxRow: 20, seatLetters: 'ABCDEF', hasCabinCrew: true, hasPremiumCabin: false },
      geometry: { wingspanM: 28.35, lengthM: 30.53, waterShadowSpanM: 34 },
      capabilities: { hasGravelKit: true },
      landingTolerance: {
        maxSafeSinkMs: 6.2,
        maxSafeG: 4.2,
        ruggedLandingMessage: '🪨 비포장 그래블킷 강화 착륙장치로 거친 충격을 버텨냈습니다!',
      },
      glbNormalize: { targetLengthM: 30.5, alignMode: 'center', yOffset: 1.2, yawRad: 0 },
      audio: { avionicsKey: 'boeing' },
    },
    {
      id: 'b747',
      flight3dId: 'B747',
      category: 'jet',
      metadata: { defaultRegCode: 'HL7472', displayTitle: 'BOEING 747-400' },
      cabin: { capacity: 416, maxRow: 55, seatLetters: 'ABCDEFGHK', hasCabinCrew: true, hasPremiumCabin: true },
      geometry: { wingspanM: 64.44, lengthM: 70.66, waterShadowSpanM: 58 },
      damageProfile: { tailClipYRatio: 0.46 },
      glbNormalize: { targetLengthM: 70.6, alignMode: 'center', yOffset: 1.2, yawRad: 0 },
      audio: { avionicsKey: 'boeing' },
      flight3dOverrides: { configurationLimits: { flap: [0, 250, 205, 180], gearOperating: 235, gearExtended: 320 } },
    },
    {
      id: 'dc10',
      flight3dId: 'DC10',
      category: 'jet',
      metadata: { defaultRegCode: 'HL7310', displayTitle: 'McDONNELL DOUGLAS DC-10' },
      cabin: { capacity: 285, maxRow: 38, seatLetters: 'ABCDEFGHJ', hasCabinCrew: true, hasPremiumCabin: true },
      geometry: { wingspanM: 50.40, lengthM: 55.35, waterShadowSpanM: 48 },
      damageProfile: { tailClipYRatio: 0.56 },
      glbNormalize: { targetLengthM: 55.5, alignMode: 'center', yOffset: 3.69, yawRad: 0 },
      audio: { avionicsKey: 'mcdonnell' },
      flight3dOverrides: { configurationLimits: { flap: [0, 250, 205, 180], gearOperating: 235, gearExtended: 270 } },
    },
    {
      id: 'md80',
      flight3dId: 'MD80',
      category: 'jet',
      metadata: { defaultRegCode: 'HL7204', displayTitle: 'MD-80 TWIN JET' },
      cabin: { capacity: 155, maxRow: 28, seatLetters: 'ABCDE', hasCabinCrew: true, hasPremiumCabin: false },
      geometry: { wingspanM: 32.82, lengthM: 45.06, waterShadowSpanM: 34 },
      glbNormalize: { targetLengthM: 45.1, alignMode: 'center', yOffset: 1.2, yawRad: 0 },
      audio: { avionicsKey: 'mcdonnell' },
      flight3dOverrides: { configurationLimits: { flap: [0, 240, 195, 180], gearOperating: 210, gearExtended: 250 } },
    },
    {
      id: 'concorde',
      flight3dId: 'CONCORDE',
      category: 'jet',
      metadata: { defaultRegCode: 'F-BTSC', displayTitle: 'CONCORDE SST' },
      cabin: { capacity: 100, maxRow: 25, seatLetters: 'ABCD', hasCabinCrew: true, hasPremiumCabin: true },
      geometry: { wingspanM: 25.60, lengthM: 61.66, waterShadowSpanM: 34 },
      capabilities: { hasFlaps: false },
      glbNormalize: { targetLengthM: 62.1, alignMode: 'center', yOffset: 1.2, yawRad: 0 },
      audio: { avionicsKey: 'concorde' },
      flight3dOverrides: {
        flapAngles: [0, 0, 0, 0],
        reverseThrustEfficiency: 0.25,
        configurationLimits: { flap: [], gearOperating: 270, gearExtended: 270 },
      },
    },
    {
      id: 'amphibian',
      flight3dId: 'CL215',
      aliases: ['cl215'],
      category: 'amphibian',
      metadata: { defaultRegCode: 'RESCUE-01', displayTitle: 'CANADAIR CL-215' },
      cabin: { capacity: 18, maxRow: 6, seatLetters: 'ABC', hasCabinCrew: false, hasPremiumCabin: false },
      geometry: { wingspanM: 28.60, lengthM: 19.82, waterShadowSpanM: 29 },
      capabilities: { isAmphibious: true, isFixedGear: true },
      spawn: { cruiseSpeedMs: 75 },
      glbNormalize: { targetLengthM: 20.0, alignMode: 'bottom', yOffset: -4.72, yawRad: 0 },
      audio: { propulsionType: 'piston', pistonVariant: 'radial', avionicsKey: 'amphibian' },
      flight3dOverrides: {
        bodySupportPoints: AMPHIBIAN_BODY_SUPPORT,
        configurationLimits: { flap: [0, 140, 120, 105] },
      },
    },
    {
      id: 'atr72',
      flight3dId: 'ATR72',
      category: 'turboprop',
      metadata: { defaultRegCode: 'HL5210', displayTitle: 'ATR 72-600' },
      cabin: { capacity: 72, maxRow: 18, seatLetters: 'ABCD', hasCabinCrew: true, hasPremiumCabin: false },
      geometry: { wingspanM: 27.05, lengthM: 27.17, waterShadowSpanM: 34 },
      capabilities: { canFeatherProp: true },
      glbNormalize: { targetLengthM: 27.2, alignMode: 'bottom', yOffset: -6.84, yawRad: Math.PI },
      audio: { propulsionType: 'piston', pistonVariant: 'turboprop', avionicsKey: 'atr' },
    },
    {
      id: 'ancestor',
      flight3dId: 'ANCESTOR',
      category: 'piston',
      metadata: { defaultRegCode: 'RESCUE-01', displayTitle: '1903 WRIGHT FLYER' },
      cabin: { capacity: 0, maxRow: 0, seatLetters: '', hasCabinCrew: false, hasPremiumCabin: false },
      geometry: { wingspanM: 12.29, lengthM: 6.43, gearDownClearanceM: 1.0, gearUpClearanceM: 1.0, waterShadowSpanM: 24 },
      capabilities: { isVintage: true, isFixedGear: true, hasFlaps: false },
      spawn: { cruiseSpeedMs: 55 },
      glbNormalize: { targetLengthM: 14.0, alignMode: 'center', yOffset: 0.35, yawRad: 0 },
      audio: { propulsionType: 'piston', pistonVariant: 'vintage', avionicsKey: 'vintage' },
      flight3dOverrides: {
        gearY: -1.45,
        mainGearY: -1.48,
        gearDrag: 0.01,
        flapAngles: [0, 0, 0, 0],
        idleN1Percent: 15.0,
        spoolUpTimeSec: 1.2,
        spoolDownTimeSec: 1.0,
        reverseThrustEfficiency: 0.25,
        cgGroundHeightM: 1.65,
      },
    },
    {
      id: 'md500',
      flight3dId: 'MD500',
      category: 'helicopter',
      metadata: { defaultRegCode: 'HL9500', displayTitle: 'MD 500 HELICOPTER' },
      cabin: { capacity: 4, maxRow: 0, seatLetters: '', hasCabinCrew: false, hasPremiumCabin: false },
      geometry: { wingspanM: 8.04, lengthM: 9.40, gearDownClearanceM: 1.26, gearUpClearanceM: 1.26, waterShadowSpanM: 9.5, skidBottomY: -1.378 },
      capabilities: { isFixedGear: true, hasFlaps: false },
      spawn: { cruiseSpeedMs: 50 },
      glbNormalize: { targetLengthM: 9.4, alignMode: 'center', yOffset: 0, yawRad: 0 },
      audio: { propulsionType: 'helicopter', avionicsKey: 'airbus' },
      helicopterConfigKey: 'MD500_CONFIG',
      helicopterSpecsKey: 'MD500_SPECS',
    },
  ];

  const defaultRegistry = new AircraftRegistry(BUILTIN_DESCRIPTORS);

  root.AircraftRegistry = AircraftRegistry;
  root.DEFAULT_AIRCRAFT_REGISTRY = defaultRegistry;
  root.AVIONICS_AUDIO_PROFILES = AVIONICS_PROFILES;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { AircraftRegistry, DEFAULT_AIRCRAFT_REGISTRY: defaultRegistry, AVIONICS_PROFILES };
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
