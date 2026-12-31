/**
 * Sky Jet Explorer 3D - Problem Report Archive
 * Captures a screenshot, geodetic/flight state, console history and environment
 * details into a dependency-free ZIP downloaded from the browser.
 */
(function () {
  'use strict';

  const MAX_LOG_ENTRIES = 300;
  const logs = [];

  function formatValue(value) {
    if (value instanceof Error) return `${value.name}: ${value.message}\n${value.stack || ''}`;
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean' || value == null) return String(value);
    try {
      const seen = new WeakSet();
      return JSON.stringify(value, (_key, item) => {
        if (item && typeof item === 'object') {
          if (seen.has(item)) return '[circular]';
          seen.add(item);
        }
        return item;
      });
    } catch (err) {
      return `[unserializable] ${err}`;
    }
  }

  function pushLog(entry) {
    logs.push(entry);
    if (logs.length > MAX_LOG_ENTRIES) logs.shift();
  }

  ['log', 'info', 'warn', 'error'].forEach((level) => {
    const original = console[level];
    if (typeof original !== 'function') return;
    console[level] = function () {
      const args = Array.prototype.slice.call(arguments);
      pushLog({
        time: new Date().toISOString(),
        level,
        message: args.map(formatValue).join(' ').slice(0, 4000),
        stack: level === 'error' ? new Error().stack : undefined
      });
      return original.apply(console, args);
    };
  });

  window.addEventListener('error', (event) => {
    const target = event.target;
    if (target && target !== window && (target.src || target.href)) {
      pushLog({
        time: new Date().toISOString(),
        level: 'error',
        message: `Resource load failed: <${(target.tagName || 'element').toLowerCase()}> ${target.src || target.href}`
      });
      return;
    }
    pushLog({
      time: new Date().toISOString(),
      level: 'error',
      message: `${event.message} @ ${event.filename}:${event.lineno}:${event.colno}`,
      stack: event.error && event.error.stack
    });
  }, true);

  window.addEventListener('unhandledrejection', (event) => {
    pushLog({
      time: new Date().toISOString(),
      level: 'error',
      message: `Unhandled rejection: ${formatValue(event.reason)}`
    });
  });

  window.problemReportLogs = logs;

  const FDR_SAMPLE_HZ = 5;
  const FDR_SAMPLE_INTERVAL_S = 1 / FDR_SAMPLE_HZ;
  const FDR_MAX_SAMPLES = 300; // 60 seconds at 5 Hz
  const FDR_MAX_EVENTS = 80;
  const RAD_TO_DEG = 180 / Math.PI;
  const blackboxByGame = new WeakMap();

  function roundTo(val, digits) {
    if (typeof val !== 'number' || !Number.isFinite(val)) return null;
    const p = Math.pow(10, digits);
    return Math.round(val * p) / p;
  }

  function extractAttitudeDeg(quat, rot, headingBaseDeg = 0) {
    let pitchRad = null;
    let yawRad = null;
    let rollRad = null;
    const EulerCtor = globalThis.THREE?.Euler;
    if (quat && EulerCtor && Number.isFinite(quat.w)) {
      const euler = new EulerCtor(0, 0, 0, 'YXZ').setFromQuaternion(quat, 'YXZ');
      pitchRad = euler.x;
      yawRad = euler.y;
      rollRad = euler.z;
    } else if (rot) {
      pitchRad = rot.x;
      yawRad = rot.y;
      rollRad = rot.z;
    }
    const pitchDeg = pitchRad != null ? roundTo(pitchRad * RAD_TO_DEG, 2) : null;
    const rollDeg = rollRad != null ? roundTo(rollRad * RAD_TO_DEG, 2) : null;
    const yawDeg = yawRad != null ? roundTo(yawRad * RAD_TO_DEG, 2) : null;
    const headingDeg = yawRad != null
      ? roundTo((((headingBaseDeg - yawRad * RAD_TO_DEG) % 360) + 360) % 360, 2)
      : null;
    return { pitchDeg, rollDeg, yawDeg, headingDeg };
  }

  function createBlackboxState() {
    return {
      elapsedS: 0,
      accumS: FDR_SAMPLE_INTERVAL_S,
      frozen: false,
      prevEngineOn: null,
      prevThrottle: null,
      prevOnGround: null,
      prevOnWater: null,
      prevDestroyed: false,
      samples: [],
      events: [],
    };
  }

  function getBlackboxState(game) {
    if (!game || typeof game !== 'object') return null;
    let st = blackboxByGame.get(game);
    if (!st) {
      st = createBlackboxState();
      blackboxByGame.set(game, st);
    }
    return st;
  }

  function resolveWaterTelemetry(game) {
    const heliTel = game._helicopterTelemetry;
    const waterDitch = game._flight3dCore?.waterDitching;
    const onWater = Boolean(heliTel?.onWater || waterDitch?.onWater);
    const submersion = heliTel?.waterSubmersion ?? waterDitch?.submersion ?? 0;
    const flooding = heliTel?.waterFlooding ?? waterDitch?.flooding ?? 0;
    return { onWater, submersion, flooding };
  }

  function buildBlackboxSample(game, tSec, inputs) {
    const pos = game.planeGroup?.position || null;
    const quat = game.planeGroup?.quaternion || null;
    const rot = game.planeGroup?.rotation || null;
    const headingBaseDeg = Number.isFinite(game.geoAnchor?.headingDeg) ? game.geoAnchor.headingDeg : 0;
    const att = extractAttitudeDeg(quat, rot, headingBaseDeg);
    const water = resolveWaterTelemetry(game);
    const heliTel = game._helicopterTelemetry;
    const sample = {
      t: roundTo(tSec, 2),
      agl: roundTo(Number.isFinite(game.agl) ? game.agl : (pos ? pos.y - (game.groundY || 0) : null), 2),
      alt: pos ? roundTo(pos.y, 2) : null,
      gs: roundTo(game.groundSpeed ?? 0, 2),
      vsi: roundTo(game.verticalSpeed ?? 0, 2),
      pitch: roundTo(att.pitchDeg, 1),
      roll: roundTo(att.rollDeg, 1),
      hdg: roundTo(att.headingDeg, 1),
      thr: roundTo(game.throttle ?? 0, 2),
      eng: game.isEngineOff ? 0 : 1,
      nr: roundTo(game.n1 ?? 0, 1),
      onG: game.isOnGround ? 1 : 0,
      onW: water.onWater ? 1 : 0,
    };
    if (heliTel && Number.isFinite(heliTel.torquePct)) sample.tq = roundTo(heliTel.torquePct, 1);
    if (inputs) {
      sample.elev = roundTo(inputs.elevator ?? 0, 2);
      sample.ail = roundTo(inputs.aileron ?? 0, 2);
      sample.rud = roundTo(inputs.rudder ?? 0, 2);
    }
    if (water.submersion > 0.01) sample.sub = roundTo(water.submersion, 2);
    if (water.flooding > 0.005) sample.flood = roundTo(water.flooding, 2);
    return sample;
  }

  function pushBlackboxSample(st, sample) {
    st.samples.push(sample);
    if (st.samples.length > FDR_MAX_SAMPLES) st.samples.shift();
  }

  function pushBlackboxEvent(st, type, detail) {
    const entry = { t: roundTo(st.elapsedS, 2), type };
    if (detail && typeof detail === 'object') Object.assign(entry, detail);
    st.events.push(entry);
    if (st.events.length > FDR_MAX_EVENTS) st.events.shift();
  }

  function detectBlackboxTransitions(st, game, water) {
    const engOn = !game.isEngineOff;
    const thr = Number.isFinite(game.throttle) ? game.throttle : 0;
    const onG = Boolean(game.isOnGround);

    if (st.prevEngineOn !== null && st.prevEngineOn !== engOn) {
      pushBlackboxEvent(st, engOn ? 'engine_on' : 'engine_off', { thr: roundTo(thr, 2), nr: roundTo(game.n1 ?? 0, 1) });
    }
    if (st.prevThrottle !== null && st.prevThrottle > 0.05 && thr <= 0.02) {
      pushBlackboxEvent(st, 'throttle_zero', { eng: engOn ? 1 : 0, agl: roundTo(game.agl ?? 0, 2), gs: roundTo(game.groundSpeed ?? 0, 1) });
    }
    if (st.prevOnWater !== null && !st.prevOnWater && water.onWater) {
      pushBlackboxEvent(st, 'water_contact', { gs: roundTo(game.groundSpeed ?? 0, 1), vsi: roundTo(game.verticalSpeed ?? 0, 2) });
    } else if (st.prevOnGround !== null && st.prevOnGround !== onG && !water.onWater) {
      pushBlackboxEvent(st, onG ? 'touchdown' : 'liftoff', { gs: roundTo(game.groundSpeed ?? 0, 1), vsi: roundTo(game.verticalSpeed ?? 0, 2) });
    }

    st.prevEngineOn = engOn;
    st.prevThrottle = thr;
    st.prevOnGround = onG;
    st.prevOnWater = water.onWater;
  }

  const FlightBlackbox = Object.freeze({
    SAMPLE_HZ: FDR_SAMPLE_HZ,
    MAX_SAMPLES: FDR_MAX_SAMPLES,

    reset(game) {
      if (!game || typeof game !== 'object') return;
      blackboxByGame.set(game, createBlackboxState());
    },

    recordEvent(game, type, detail) {
      const st = getBlackboxState(game);
      if (!st || !type) return;
      if (st.frozen && type !== 'crash' && type !== 'waterCrash') return;
      pushBlackboxEvent(st, type, detail);
      if (type === 'crash' || type === 'waterCrash') {
        pushBlackboxSample(st, buildBlackboxSample(game, st.elapsedS, null));
        st.frozen = true;
      }
    },

    recordFrame(game, dt, inputs) {
      const st = getBlackboxState(game);
      if (!st || !Number.isFinite(dt) || dt <= 0) return;
      if (st.prevDestroyed && !game.isDestroyed) {
        this.reset(game);
        return;
      }
      if (st.frozen) return;

      st.elapsedS += dt;
      st.accumS += dt;
      const water = resolveWaterTelemetry(game);
      detectBlackboxTransitions(st, game, water);

      const justDestroyed = Boolean(game.isDestroyed && !st.prevDestroyed);
      st.prevDestroyed = Boolean(game.isDestroyed);
      if (st.accumS >= FDR_SAMPLE_INTERVAL_S || justDestroyed) {
        st.accumS = 0;
        pushBlackboxSample(st, buildBlackboxSample(game, st.elapsedS, inputs));
      }
      if (justDestroyed) {
        st.frozen = true;
      }
    },

    exportHistory(game) {
      const st = game ? blackboxByGame.get(game) : null;
      if (!st) {
        return {
          sampleRateHz: FDR_SAMPLE_HZ,
          durationSec: 0,
          sampleCount: 0,
          frozen: false,
          events: [],
          samples: [],
        };
      }
      const firstT = st.samples.length ? st.samples[0].t : 0;
      const lastT = st.samples.length ? st.samples[st.samples.length - 1].t : 0;
      return {
        sampleRateHz: FDR_SAMPLE_HZ,
        durationSec: roundTo(Math.max(0, lastT - firstT), 2),
        sampleCount: st.samples.length,
        frozen: Boolean(st.frozen),
        events: st.events.slice(),
        samples: st.samples.slice(),
      };
    },
  });

  globalThis.FlightBlackbox = FlightBlackbox;
  if (typeof window !== 'undefined') window.FlightBlackbox = FlightBlackbox;

  const encoder = new TextEncoder();
  let crcTable = null;

  function getCrcTable() {
    if (crcTable) return crcTable;
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      crcTable[i] = c >>> 0;
    }
    return crcTable;
  }

  function crc32(bytes) {
    const table = getCrcTable();
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  function dosDateTime(date) {
    return {
      time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
      day: ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
    };
  }

  function asBytes(data) {
    if (data instanceof Uint8Array) return data;
    if (typeof data === 'string') return encoder.encode(data);
    throw new TypeError('ZIP entry must be a string or Uint8Array');
  }

  // Store-only ZIP (no compression dependency); PNG screenshots are already compressed.
  function createZip(files) {
    const { time, day } = dosDateTime(new Date());
    const parts = [];
    const central = [];
    let offset = 0;

    files.forEach((file) => {
      const name = encoder.encode(file.name);
      const data = asBytes(file.data);
      const crc = crc32(data);

      const local = new Uint8Array(30 + name.length);
      const localView = new DataView(local.buffer);
      localView.setUint32(0, 0x04034b50, true);
      localView.setUint16(4, 20, true);
      localView.setUint16(6, 0x0800, true);
      localView.setUint16(8, 0, true);
      localView.setUint16(10, time, true);
      localView.setUint16(12, day, true);
      localView.setUint32(14, crc, true);
      localView.setUint32(18, data.length, true);
      localView.setUint32(22, data.length, true);
      localView.setUint16(26, name.length, true);
      localView.setUint16(28, 0, true);
      local.set(name, 30);
      parts.push(local, data);

      const directory = new Uint8Array(46 + name.length);
      const dirView = new DataView(directory.buffer);
      dirView.setUint32(0, 0x02014b50, true);
      dirView.setUint16(4, 20, true);
      dirView.setUint16(6, 20, true);
      dirView.setUint16(8, 0x0800, true);
      dirView.setUint16(10, 0, true);
      dirView.setUint16(12, time, true);
      dirView.setUint16(14, day, true);
      dirView.setUint32(16, crc, true);
      dirView.setUint32(20, data.length, true);
      dirView.setUint32(24, data.length, true);
      dirView.setUint16(28, name.length, true);
      dirView.setUint16(30, 0, true);
      dirView.setUint16(32, 0, true);
      dirView.setUint16(34, 0, true);
      dirView.setUint16(36, 0, true);
      dirView.setUint32(38, 0, true);
      dirView.setUint32(42, offset, true);
      directory.set(name, 46);
      central.push(directory);
      offset += local.length + data.length;
    });

    const centralSize = central.reduce((sum, part) => sum + part.length, 0);
    const end = new Uint8Array(22);
    const endView = new DataView(end.buffer);
    endView.setUint32(0, 0x06054b50, true);
    endView.setUint16(4, 0, true);
    endView.setUint16(6, 0, true);
    endView.setUint16(8, files.length, true);
    endView.setUint16(10, files.length, true);
    endView.setUint32(12, centralSize, true);
    endView.setUint32(16, offset, true);
    endView.setUint16(20, 0, true);

    const chunks = parts.concat(central, [end]);
    const total = chunks.reduce((sum, part) => sum + part.length, 0);
    const output = new Uint8Array(total);
    let cursor = 0;
    chunks.forEach((part) => {
      output.set(part, cursor);
      cursor += part.length;
    });
    return output;
  }

  function base64ToBytes(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function encodeScreenshotCanvas(canvas) {
    try {
      const webp = canvas.toDataURL('image/webp', 0.85);
      if (typeof webp === 'string' && webp.startsWith('data:image/webp;base64,')) {
        return webp;
      }
    } catch (_err) { /* fall back to PNG */ }
    return canvas.toDataURL('image/png');
  }

  function sanitizeResourceUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl) return '';
    try {
      const base = (typeof location !== 'undefined' && location.href) ? location.href : 'https://local.invalid/';
      const parsed = new URL(rawUrl, base);
      const safePath = parsed.pathname.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted-jwt]');
      const sameOrigin = typeof location !== 'undefined' && parsed.origin === location.origin;
      if (sameOrigin) return safePath;
      return `${parsed.origin}${safePath}`;
    } catch (_err) {
      return rawUrl.split('?')[0].slice(0, 200);
    }
  }

  function getHostOfUrl(rawUrl) {
    try {
      const base = (typeof location !== 'undefined' && location.href) ? location.href : 'https://local.invalid/';
      return new URL(rawUrl, base).host || 'local';
    } catch (_err) {
      return 'unknown';
    }
  }

  function collectNavigationTiming(round2) {
    try {
      if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') return null;
      const entries = performance.getEntriesByType('navigation');
      const nav = entries && entries[0];
      if (!nav) return null;
      const delta = (end, start) => (Number.isFinite(end) && Number.isFinite(start) && end >= start)
        ? round2(end - start)
        : null;
      return {
        type: nav.type || null,
        protocol: nav.nextHopProtocol || null,
        transferBytes: Number.isFinite(nav.transferSize) ? nav.transferSize : null,
        encodedBytes: Number.isFinite(nav.encodedBodySize) ? nav.encodedBodySize : null,
        decodedBytes: Number.isFinite(nav.decodedBodySize) ? nav.decodedBodySize : null,
        redirectMs: delta(nav.redirectEnd, nav.redirectStart),
        dnsMs: delta(nav.domainLookupEnd, nav.domainLookupStart),
        tcpMs: delta(nav.connectEnd, nav.connectStart),
        tlsMs: nav.secureConnectionStart > 0 ? delta(nav.connectEnd, nav.secureConnectionStart) : 0,
        ttfbMs: delta(nav.responseStart, nav.requestStart),
        responseMs: delta(nav.responseEnd, nav.responseStart),
        domInteractiveMs: round2(nav.domInteractive),
        domContentLoadedStartMs: round2(nav.domContentLoadedEventStart),
        domContentLoadedEndMs: round2(nav.domContentLoadedEventEnd),
        domCompleteMs: round2(nav.domComplete),
        loadEventStartMs: round2(nav.loadEventStart),
        loadEventEndMs: round2(nav.loadEventEnd),
        durationMs: round2(nav.duration)
      };
    } catch (_err) {
      return null;
    }
  }

  function collectPaintTiming(round2) {
    try {
      if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') return null;
      const entries = performance.getEntriesByType('paint') || [];
      if (!entries.length) return null;
      const out = {};
      for (const e of entries) {
        if (e && e.name) out[e.name] = round2(e.startTime);
      }
      return out;
    } catch (_err) {
      return null;
    }
  }

  function bumpBucket(map, key, transfer, duration) {
    let bucket = map[key];
    if (!bucket) {
      bucket = { count: 0, transferBytes: 0, totalDurationMs: 0, maxDurationMs: 0 };
      map[key] = bucket;
    }
    bucket.count++;
    bucket.transferBytes += transfer;
    bucket.totalDurationMs += duration;
    if (duration > bucket.maxDurationMs) bucket.maxDurationMs = duration;
  }

  function finalizeBuckets(map, round2) {
    const out = {};
    for (const key of Object.keys(map)) {
      const b = map[key];
      out[key] = {
        count: b.count,
        transferBytes: b.transferBytes,
        totalDurationMs: round2(b.totalDurationMs),
        maxDurationMs: round2(b.maxDurationMs)
      };
    }
    return out;
  }

  function mapResourceEntry(e, round2) {
    const transfer = Number.isFinite(e.transferSize) ? e.transferSize : 0;
    const encoded = Number.isFinite(e.encodedBodySize) ? e.encodedBodySize : 0;
    const decoded = Number.isFinite(e.decodedBodySize) ? e.decodedBodySize : 0;
    return {
      name: sanitizeResourceUrl(e.name),
      host: getHostOfUrl(e.name),
      initiatorType: e.initiatorType || 'other',
      protocol: e.nextHopProtocol || null,
      startMs: round2(e.startTime),
      responseStartMs: round2(e.responseStart),
      durationMs: round2(e.duration),
      transferBytes: transfer,
      encodedBytes: encoded,
      decodedBytes: decoded,
      cached: transfer === 0 && decoded > 0
    };
  }

  function collectResourceSummary(round2) {
    try {
      if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') return null;
      const entries = performance.getEntriesByType('resource') || [];
      const byType = {};
      const byHost = {};
      const byName = new Map();
      let totalTransferBytes = 0;
      let totalEncodedBytes = 0;
      let totalDecodedBytes = 0;
      let cachedCount = 0;
      let crossOriginOpaqueCount = 0;

      const mapped = [];
      for (const e of entries) {
        if (!e || !e.name) continue;
        const item = mapResourceEntry(e, round2);
        mapped.push(item);
        totalTransferBytes += item.transferBytes;
        totalEncodedBytes += item.encodedBytes;
        totalDecodedBytes += item.decodedBytes;
        if (item.cached) cachedCount++;
        else if (item.transferBytes === 0 && item.decodedBytes === 0) crossOriginOpaqueCount++;
        const dur = Number.isFinite(item.durationMs) ? item.durationMs : 0;
        bumpBucket(byType, item.initiatorType, item.transferBytes, dur);
        bumpBucket(byHost, item.host, item.transferBytes, dur);

        let dup = byName.get(item.name);
        if (!dup) {
          dup = { name: item.name, count: 0, totalTransferBytes: 0, durationsMs: [] };
          byName.set(item.name, dup);
        }
        dup.count++;
        dup.totalTransferBytes += item.transferBytes;
        if (dup.durationsMs.length < 10) dup.durationsMs.push(item.durationMs);
      }

      const slowest = mapped
        .slice()
        .sort((a, b) => (b.durationMs || 0) - (a.durationMs || 0))
        .slice(0, 25);
      const largest = mapped
        .slice()
        .sort((a, b) => Math.max(b.transferBytes, b.decodedBytes) - Math.max(a.transferBytes, a.decodedBytes))
        .slice(0, 15);
      const duplicates = Array.from(byName.values())
        .filter((d) => d.count > 1)
        .sort((a, b) => b.count - a.count || b.totalTransferBytes - a.totalTransferBytes)
        .slice(0, 15);

      return {
        count: mapped.length,
        totalTransferBytes,
        totalEncodedBytes,
        totalDecodedBytes,
        cachedCount,
        crossOriginOpaqueCount,
        byType: finalizeBuckets(byType, round2),
        byHost: finalizeBuckets(byHost, round2),
        slowest,
        largest,
        duplicates
      };
    } catch (_err) {
      return null;
    }
  }

  function collectNetworkInfo(round2) {
    try {
      const conn = typeof navigator !== 'undefined'
        ? (navigator.connection || navigator.mozConnection || navigator.webkitConnection)
        : null;
      if (!conn) return null;
      return {
        effectiveType: conn.effectiveType || null,
        type: conn.type || null,
        downlinkMbps: round2(conn.downlink),
        rttMs: round2(conn.rtt),
        saveData: Boolean(conn.saveData)
      };
    } catch (_err) {
      return null;
    }
  }

  function countGroupGeometry(group) {
    let meshes = 0;
    let visibleMeshes = 0;
    let instancedMeshes = 0;
    let triangles = 0;
    if (!group || typeof group.traverse !== 'function') return null;
    group.traverse((obj) => {
      if (!obj || !obj.isMesh) return;
      meshes++;
      if (obj.isInstancedMesh) instancedMeshes++;
      if (obj.visible !== false) visibleMeshes++;
      const geom = obj.geometry;
      if (!geom) return;
      const count = geom.index ? geom.index.count : (geom.attributes?.position?.count || 0);
      const instances = obj.isInstancedMesh && Number.isFinite(obj.count) ? obj.count : 1;
      triangles += Math.floor((count / 3) * instances);
    });
    return {
      visible: Boolean(group.visible),
      meshes,
      visibleMeshes,
      instancedMeshes,
      triangles
    };
  }

  function collectSceneBreakdown(game) {
    const groups = [
      'airportGroup', 'incheonAirportGroup', 'gimpoAirportGroup', 'jejuAirportGroup',
      'terrainGroup', 'cityGroup', 'cloudsGroup', 'planeGroup', '_geoTilesGroup'
    ];
    const breakdown = {};
    for (const name of groups) {
      const stats = countGroupGeometry(game[name]);
      if (stats) breakdown[name] = stats;
    }
    return breakdown;
  }

  function collectBootPerfSnapshot() {
    const boot = typeof window !== 'undefined' ? window.__HAJUN_BOOT_PERF__ : null;
    if (!boot || typeof boot !== 'object') return null;
    return {
      headStartMs: boot.headStartMs ?? null,
      marks: boot.marks ? { ...boot.marks } : {},
      stages: boot.stages ? { ...boot.stages } : {},
      glbEvents: Array.isArray(boot.glbEvents) ? boot.glbEvents.slice(-80) : [],
      firstFramesMs: Array.isArray(boot.firstFramesMs) ? boot.firstFramesMs.slice(0, 12) : [],
      longTaskCount: Number.isFinite(boot.longTaskCount) ? boot.longTaskCount : 0,
      longTaskTotalMs: Number.isFinite(boot.longTaskTotalMs) ? boot.longTaskTotalMs : 0,
      longTasks: Array.isArray(boot.longTasks) ? boot.longTasks.slice(0, 40) : []
    };
  }

  function collectLoadingDiagnostics(game, round2) {
    const uptimeMs = (typeof performance !== 'undefined' && typeof performance.now === 'function')
      ? round2(performance.now())
      : null;
    const glbBundleKeys = (typeof window !== 'undefined' && window.GLB_BUNDLE && typeof window.GLB_BUNDLE === 'object')
      ? Object.keys(window.GLB_BUNDLE)
      : [];
    const glbBuffers = game && game.glbBuffers && typeof game.glbBuffers === 'object'
      ? Object.keys(game.glbBuffers).reduce((acc, k) => {
          const buf = game.glbBuffers[k];
          acc[k] = buf && Number.isFinite(buf.byteLength) ? buf.byteLength : 0;
          return acc;
        }, {})
      : {};
    return {
      uptimeMs,
      documentReadyState: typeof document !== 'undefined' ? document.readyState : null,
      network: collectNetworkInfo(round2),
      navigation: collectNavigationTiming(round2),
      paint: collectPaintTiming(round2),
      boot: collectBootPerfSnapshot(),
      resources: collectResourceSummary(round2),
      glbBundleLoaded: Boolean(typeof window !== 'undefined' && window.GLB_BUNDLE),
      glbBundleRemainingKeys: glbBundleKeys.length,
      glbBuffersBytes: glbBuffers,
      sceneBreakdown: collectSceneBreakdown(game)
    };
  }

  Object.assign(AirplaneGame.prototype, {
    captureProblemScreenshot() {
      if (!this.renderer || !this.scene || !this.camera) return null;
      try {
        if (this.renderer.xr && this.renderer.xr.isPresenting) return null;
        // Draw immediately so the WebGL drawing buffer still contains this frame.
        this.renderer.render(this.scene, this.camera);
        const glCanvas = this.renderer.domElement;
        if (!glCanvas) return null;

        // Overlay visible DOM UI controls on top of 3D frame for rich diagnosis
        try {
          const compCanvas = document.createElement('canvas');
          compCanvas.width = glCanvas.width;
          compCanvas.height = glCanvas.height;
          const ctx = compCanvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(glCanvas, 0, 0);

            const scaleX = glCanvas.width / (window.innerWidth || glCanvas.clientWidth || 1);
            const scaleY = glCanvas.height / (window.innerHeight || glCanvas.clientHeight || 1);

            const selectors = [
              '#hud-top .hud-card',
              '#target-indicator',
              '.flight-instruments',
              '.hud-top-right .icon-btn',
              '#problem-report-float-btn',
              '.touch-throttle-card',
              '#touch-btn-brake',
              '#touch-rudder-card',
              '#touch-rudder-thumb',
              '.touch-quick-actions .mini-action-btn',
              '.touch-stick-card',
              '#joystick-zone',
              '#joystick-stick',
              '#gpws-banner:not(.hidden)',
              '#passenger-reaction-box:not(.hidden)',
              '.emergency-panel:not(.hidden)',
              '.mobile-menu-modal:not(.hidden)',
              '.modal-card'
            ];

            const drawnRects = [];
            const seen = new Set();
            document.querySelectorAll(selectors.join(', ')).forEach((el) => {
              if (seen.has(el)) return;
              seen.add(el);
              const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
              if (style && (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0)) return;

              const r = el.getBoundingClientRect();
              if (r.width <= 0 || r.height <= 0) return;

              const x = r.left * scaleX;
              const y = r.top * scaleY;
              const w = r.width * scaleX;
              const h = r.height * scaleY;

              ctx.save();
              ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
              ctx.strokeStyle = el.id === 'problem-report-float-btn'
                ? 'rgba(250, 204, 21, 0.9)'
                : 'rgba(56, 189, 248, 0.75)';
              ctx.lineWidth = Math.max(1, 1.5 * scaleX);

              const radius = Math.min(6 * scaleX, w / 2, h / 2);
              if (typeof ctx.roundRect === 'function') {
                ctx.beginPath();
                ctx.roundRect(x, y, w, h, radius);
                ctx.fill();
                ctx.stroke();
              } else {
                ctx.fillRect(x, y, w, h);
                ctx.strokeRect(x, y, w, h);
              }

              const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
              if (text && w > 14 * scaleX && h > 8 * scaleY) {
                const fontSize = Math.max(7, Math.min(12 * scaleX, h * 0.5));
                ctx.font = `bold ${fontSize}px sans-serif`;
                ctx.fillStyle = '#f8fafc';
                ctx.textBaseline = 'middle';
                ctx.textAlign = 'center';

                let displayText = text;
                if (displayText.length > 24) displayText = displayText.slice(0, 22) + '…';
                ctx.fillText(displayText, x + w / 2, y + h / 2, Math.max(0, w - 4 * scaleX));
              }
              ctx.restore();

              drawnRects.push({
                id: el.id || null,
                className: el.className || null,
                left: Math.round(r.left),
                top: Math.round(r.top),
                width: Math.round(r.width),
                height: Math.round(r.height),
                text: text.slice(0, 60)
              });
            });

            this._lastCapturedUIRects = drawnRects;
            return encodeScreenshotCanvas(compCanvas);
          }
        } catch (uiErr) {
          pushLog({ time: new Date().toISOString(), level: 'warn', message: `UI overlay composite failed, falling back to WebGL: ${formatValue(uiErr)}` });
        }

        return encodeScreenshotCanvas(glCanvas);
      } catch (err) {
        pushLog({ time: new Date().toISOString(), level: 'error', message: `Screenshot failed: ${formatValue(err)}` });
        return null;
      }
    },

    collectProblemReportData() {
      const pos = this.planeGroup ? this.planeGroup.position : null;
      const rot = this.planeGroup ? this.planeGroup.rotation : null;
      const quat = this.planeGroup ? this.planeGroup.quaternion : null;
      const cam = this.camera || null;
      const vel = this.velocity || null;
      const nav = window.AirportIndicators || null;
      const destination = nav && nav.byIcao ? nav.byIcao[this.selectedDestinationIcao] : null;
      const jeju = typeof this.getJejuLocalPosition === 'function' ? this.getJejuLocalPosition() : null;
      const anchorBase = this.geoSimAnchorBase || (typeof window !== 'undefined' && window.GEO_SIM_ANCHOR) || { x: 160, z: 0 };
      const latLon = (pos && typeof window.geoLocalToLatLon === 'function')
        ? window.geoLocalToLatLon(pos.x - anchorBase.x, pos.z - (anchorBase.z || 0))
        : null;
      const providerReady = Boolean(pos && this.terrainProvider && typeof this.terrainProvider.isReady === 'function'
        && this.terrainProvider.isReady(pos.x, pos.z));
      const providerHeight = providerReady ? this.terrainProvider.getHeight(pos.x, pos.z) : null;
      const radToDeg = 180 / Math.PI;
      const round2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
      const vec3Obj = (v) => (v ? { x: round2(v.x), y: round2(v.y), z: round2(v.z) } : null);

      const cameraDiag = cam ? {
        position: vec3Obj(cam.position),
        matrixWorldPosition: cam.matrixWorld && cam.matrixWorld.elements
          ? {
            x: round2(cam.matrixWorld.elements[12]),
            y: round2(cam.matrixWorld.elements[13]),
            z: round2(cam.matrixWorld.elements[14])
          }
          : null,
        rotationDeg: cam.rotation
          ? { x: round2(cam.rotation.x * radToDeg), y: round2(cam.rotation.y * radToDeg), z: round2(cam.rotation.z * radToDeg) }
          : null,
        quaternion: cam.quaternion && typeof cam.quaternion.toArray === 'function'
          ? cam.quaternion.toArray().map(round2)
          : null,
        fov: round2(cam.fov),
        aspect: round2(cam.aspect),
        near: round2(cam.near),
        far: round2(cam.far),
        zoom: round2(cam.zoom)
      } : null;

      let webgl = null;
      try {
        const gl = this.renderer && this.renderer.getContext ? this.renderer.getContext() : null;
        if (gl) {
          const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
          webgl = {
            version: gl.getParameter(gl.VERSION),
            vendor: debugInfo ? gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
            renderer: debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
            maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE)
          };
        }
      } catch (err) {
        webgl = { error: formatValue(err) };
      }

      const rendererInfo = (this.renderer && this.renderer.info) ? {
        calls: this.renderer.info.render ? this.renderer.info.render.calls : null,
        triangles: this.renderer.info.render ? this.renderer.info.render.triangles : null,
        lines: this.renderer.info.render ? this.renderer.info.render.lines : null,
        points: this.renderer.info.render ? this.renderer.info.render.points : null,
        geometries: this.renderer.info.memory ? this.renderer.info.memory.geometries : null,
        textures: this.renderer.info.memory ? this.renderer.info.memory.textures : null,
        programs: Array.isArray(this.renderer.info.programs) ? this.renderer.info.programs.length : null,
        pixelRatio: typeof this.renderer.getPixelRatio === 'function' ? round2(this.renderer.getPixelRatio()) : null
      } : null;

      const glbStatus = {};
      document.querySelectorAll('[id^="glb-status-"]').forEach((el) => {
        glbStatus[el.id] = el.textContent.trim();
      });

      // Include only safe non-PII app preference values to aid reproduction.
      const SAFE_SETTING_PREFIXES = ['flight3d.', 'hajun-airline-skin', 'hajun3d_gyro_enabled', 'hajun_terrain_header_collapsed', 'flight3d_camera_strip_collapsed'];
      const EXCLUDED_SETTING_PATTERN = /client_id|token|auth|secret|posthog|bookmarks/i;
      const allKeys = (() => {
        try { return Object.keys(localStorage); } catch (_err) { return []; }
      })();
      const localStorageKeys = allKeys.filter((key) => !EXCLUDED_SETTING_PATTERN.test(key));
      const settings = {};
      localStorageKeys.forEach((key) => {
        if (!SAFE_SETTING_PREFIXES.some((prefix) => key === prefix || key.startsWith(prefix))) return;
        try {
          let raw = localStorage.getItem(key);
          if (typeof raw === 'string') {
            if (key === 'flight3d.multiplayer.preferences.v1') {
              raw = raw.replace(/"name"\s*:\s*"[^"]*"/, '"name":"[redacted]"');
            }
            raw = raw.slice(0, 1000);
          }
          settings[key] = raw;
        } catch (_err) { /* ignore storage access error */ }
      });

      const sceneVisibility = {};
      [
        'airportGroup', 'destAirportGroup', 'jejuAirportGroup',
        'terrainGroup', 'islandsGroup', 'mountainsGroup',
        'treesGroup', 'cityGroup', '_geoTilesGroup'
      ].forEach((name) => {
        if (this[name]) sceneVisibility[name] = Boolean(this[name].visible);
      });
      if (this.scene && Array.isArray(this.scene.children)) {
        this.scene.children.forEach((child) => {
          if (child && (child.name === 'GeoFallbackGround' || child.name === 'GeoFallbackWater')) {
            sceneVisibility[child.name] = Boolean(child.visible);
          }
        });
      }

      const headingBaseDeg = (this.geoAnchor && Number.isFinite(this.geoAnchor.headingDeg)) ? this.geoAnchor.headingDeg : 0;
      const attitude = extractAttitudeDeg(quat, rot, headingBaseDeg);
      const waterTel = resolveWaterTelemetry(this);
      const heliTel = this._helicopterTelemetry || null;
      const groundYM = typeof this.groundY === 'number' ? round2(this.groundY) : null;
      const tileCache = this._geoTilesSurfaceCache;
      const geoTilesSurfaceY = (
        tileCache && tileCache.valid && Number.isFinite(tileCache.surfaceY) &&
        pos && Math.hypot(pos.x - tileCache.x, pos.z - tileCache.z) <= 80
      ) ? round2(tileCache.surfaceY) : null;
      const resolvedSurface = (pos && globalThis.GroundSurface?.resolveSurface)
        ? globalThis.GroundSurface.resolveSurface(this, pos.x, pos.z, { ignoreCustomHook: true, fallbackMode: 'none' })
        : null;
      const resolvedGroundYM = resolvedSurface && Number.isFinite(resolvedSurface.worldY)
        ? round2(resolvedSurface.worldY)
        : null;
      const demBiasM = Number.isFinite(tileCache?.demBias) ? round2(tileCache.demBias) : null;
      const refGroundY = geoTilesSurfaceY != null ? geoTilesSurfaceY : (resolvedGroundYM != null ? resolvedGroundYM : groundYM);

      return {
        generatedAt: new Date().toISOString(),
        build: globalThis.__BUILD_INFO__ || null,
        geo: {
          url: location.href,
          anchor: this.geoAnchor || null,
          azimuthDeg: this.geoAzimuth,
          geoPoints: window.GEO_POINTS || null,
          jejuLocal: jeju,
          aircraftLatLon: latLon,
          position: pos ? { x: pos.x, y: pos.y, z: pos.z } : null,
          renderOrigin: vec3Obj(this.renderOrigin),
          scenePosition: this.scene ? vec3Obj(this.scene.position) : null,
          camera: cameraDiag,
          destination: destination || null,
          selectedDestinationIcao: this.selectedDestinationIcao || null,
          geoTilesEnabled: Boolean(this.geoLayer),
          geoTilesStats: this.geoLayer ? this.geoLayer.stats : null,
          geoTilesDebug: this.geoLayer && typeof this.geoLayer.debug === 'function' ? this.geoLayer.debug() : null,
          floatingOrigin: this.floatingOrigin && typeof this.floatingOrigin.debug === 'function'
            ? this.floatingOrigin.debug() : null,
          terrainProviderReady: providerReady,
          terrainProviderHeightM: providerHeight,
          geoTilesSurfaceY,
          resolvedGroundYM,
          groundSurfaceSource: resolvedSurface ? resolvedSurface.source : null,
          demBiasM,
          terrainProviderWater: providerReady && typeof this.terrainProvider.isWater === 'function'
            ? this.terrainProvider.isWater(pos.x, pos.z)
            : null
        },
        flight: {
          phase: this.flightPhase,
          phaseLabel: this.phaseDisplay ? this.phaseDisplay.textContent : null,
          aircraft: this.currentPlaneType,
          isPlaying: this.isPlaying,
          isDestroyed: this.isDestroyed,
          isOnGround: this.isOnGround,
          isJejuFlyover: Boolean(this.isJejuFlyover),
          speed: this.speed,
          iasKmh: typeof this.speed === 'number' ? round2(this.speed * 280) : null,
          groundSpeed: this.groundSpeed,
          verticalSpeed: this.verticalSpeed,
          altitudeM: pos ? round2(pos.y) : null,
          groundYM,
          aglM: (pos && refGroundY != null) ? round2(pos.y - refGroundY) : null,
          pitchDeg: attitude.pitchDeg,
          rollDeg: attitude.rollDeg,
          yawDeg: attitude.yawDeg,
          headingDeg: attitude.headingDeg,
          quaternion: quat && typeof quat.toArray === 'function' ? quat.toArray().map(round2) : null,
          velocity: vel ? { x: vel.x, y: vel.y, z: vel.z } : null,
          throttle: this.throttle,
          engineOn: !this.isEngineOff,
          n1: this.n1,
          torquePct: heliTel && Number.isFinite(heliTel.torquePct) ? round2(heliTel.torquePct) : null,
          onWater: waterTel.onWater,
          waterSubmersion: waterTel.submersion > 0 ? round2(waterTel.submersion) : 0,
          waterFlooding: waterTel.flooding > 0 ? round2(waterTel.flooding) : 0,
          gear: this.gearPhase,
          flapsIndex: this.flapIndex,
          spoilers: this.spoilerExtended,
          reverseThrust: this.reverseThrustActive,
          cameraMode: this.cameraMode,
          timeOfDay: this.timeOfDay,
          cruiseMultiplier: this.cruiseMultiplier,
          emergency: this.currentEmergency,
          soundEnabled: this.soundEnabled,
          micActive: this.isMicActive,
          gyroActive: this.gyroActive,
          hotasConnected: this.hotasState ? this.hotasState.connected : null
        },
        environment: {
          userAgent: navigator.userAgent,
          platform: navigator.platform,
          language: navigator.language,
          screen: { width: screen.width, height: screen.height, pixelRatio: window.devicePixelRatio },
          viewport: { width: window.innerWidth, height: window.innerHeight },
          hardwareConcurrency: navigator.hardwareConcurrency || null,
          deviceMemory: navigator.deviceMemory || null,
          onLine: navigator.onLine,
          webgl,
          rendererInfo,
          memory: performance.memory ? {
            usedJSHeapSize: performance.memory.usedJSHeapSize,
            totalJSHeapSize: performance.memory.totalJSHeapSize,
            jsHeapSizeLimit: performance.memory.jsHeapSizeLimit
          } : null,
          localStorageKeys,
          settings,
          sceneVisibility,
          glbStatus,
          buildInfoText: (() => {
            const el = document.querySelector('[data-build-info]');
            return el ? el.textContent.replace(/\s+/g, ' ').trim() : null;
          })()
        },
        loading: collectLoadingDiagnostics(this, round2),
        blackbox: FlightBlackbox.exportHistory(this),
        logs: logs.slice(-MAX_LOG_ENTRIES)
      };
    },

    downloadProblemReport() {
      try {
        // Capture structured diagnostics BEFORE screenshot render so matrix/renderer state is untouched,
        // then capture screenshot (which populates _lastCapturedUIRects) before assembling ui-layout.json.
        const report = this.collectProblemReportData();
        const screenshot = this.captureProblemScreenshot();
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const files = [
          { name: 'README.txt', data: 'Hajun Plane 3D problem report\n\n' +
            'screenshot.webp (or .png) - composite screenshot including 3D world + on-screen UI overlay\n' +
            'ui-layout.json - on-screen DOM UI layout bounds, coordinates and text\n' +
            'report.json - full structured diagnostics (geo, flight, blackbox FDR history, environment, loading, sceneVisibility)\n' +
            'logs.txt - recent console messages and errors\n\n' +
            'Review the files before sharing: they can include your browser details and local URLs.\n' },
          { name: 'ui-layout.json', data: JSON.stringify(this._lastCapturedUIRects || [], null, 2) },
          { name: 'report.json', data: JSON.stringify(report, null, 2) },
          { name: 'logs.txt', data: report.logs.map((entry) =>
            `${entry.time} [${entry.level}] ${entry.message}${entry.stack ? `\n${entry.stack}` : ''}`).join('\n') || '(no console activity captured)' }
        ];

        const screenshotMatch = typeof screenshot === 'string'
          ? screenshot.match(/^data:image\/(webp|png|jpeg);base64,(.+)$/)
          : null;
        if (screenshotMatch) {
          const ext = screenshotMatch[1] === 'jpeg' ? 'jpg' : screenshotMatch[1];
          files.push({ name: `screenshot.${ext}`, data: base64ToBytes(screenshotMatch[2]) });
        } else {
          files.push({ name: 'screenshot.txt', data: 'Screenshot unavailable (WebGL context or renderer missing).\n' });
        }

        const archive = createZip(files);
        const blob = new Blob([archive], { type: 'application/zip' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `hajun3d-problem-${stamp}.zip`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        this.showPopup(`🧾 문제 보고서 아카이브를 저장했습니다 (${files.length}개 파일, ${Math.round(archive.length / 1024)}KB)`);
        return { files: files.length, bytes: archive.length, screenshot: Boolean(screenshot) };
      } catch (err) {
        pushLog({ time: new Date().toISOString(), level: 'error', message: `Problem report failed: ${formatValue(err)}` });
        this.showPopup('❌ 문제 보고서를 만들지 못했습니다. 콘솔 로그를 확인하세요.');
        return null;
      }
    }
  });
})();
