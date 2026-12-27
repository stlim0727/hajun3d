/**
 * live_traffic.js — real-time ADS-B aircraft overlay with floating labels.
 *
 * Fetches normalized live traffic from a local proxy (default
 * http://127.0.0.1:8787/api/live-traffic), projects WGS84 coordinates into
 * the active Hajun 3D world frame via Geodesy, smoothly extrapolates motion
 * between polls (dead reckoning + lerp), and renders pooled aircraft meshes
 * with lightweight CanvasTexture Sprite labels (callsign · type · altitude).
 *
 * Off by default so offline/CI sessions never emit failing network requests;
 * enable via the HUD button or `?liveTraffic=1`.
 */
(function (root) {
  'use strict';

  const DEFAULT_API_URL = 'http://127.0.0.1:8787/api/live-traffic';
  const MAX_AIRCRAFT = 20;
  const DEFAULT_DIST_NM = 45;
  const POLL_INTERVAL_MS = 12_000;
  const MAX_BACKOFF_MS = 60_000;
  const STALE_REMOVE_MS = 45_000;
  const LABEL_CANVAS_W = 384;
  const LABEL_CANVAS_H = 112;
  const LABEL_Y_OFFSET = 22;
  const D2R = Math.PI / 180;

  let game = null;
  let group = null;
  let enabled = false;
  let status = 'off'; // 'off' | 'connecting' | 'live' | 'empty' | 'offline'
  let lastSource = '';
  let lastCount = 0;
  let lastError = '';
  let pollTimer = null;
  let pollInFlight = false;
  let consecutiveFailures = 0;
  let contrailTimer = 0;

  /** @type {Map<string, object>} keyed by icao24 */
  const tracks = new Map();

  function getApiUrl() {
    try {
      const qs = new URLSearchParams(root.location ? root.location.search : '');
      const fromQuery = qs.get('liveTrafficUrl');
      if (fromQuery) return fromQuery;
    } catch (_) {
      // ignore invalid URL environments
    }
    if (typeof root.LIVE_TRAFFIC_API_URL === 'string' && root.LIVE_TRAFFIC_API_URL.trim()) {
      return root.LIVE_TRAFFIC_API_URL.trim();
    }
    return DEFAULT_API_URL;
  }

  function anchor() {
    return root.GEO_ANCHOR || {
      lat: 35.165199279785156,
      lon: 128.93899536132812,
      headingDeg: 353.9,
      height: 33.25,
    };
  }

  function simBase() {
    return (game && game.geoSimAnchorBase) || root.GEO_SIM_ANCHOR || { x: 160, z: 0 };
  }

  function getPlayerLatLon() {
    const a = anchor();
    const geodesy = root.Geodesy;
    if (!geodesy || typeof geodesy.gameToWgs84 !== 'function' || !game || !game.planeGroup) {
      return { lat: a.lat, lon: a.lon };
    }
    const base = simBase();
    const pos = game.planeGroup.position;
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)) {
      return { lat: a.lat, lon: a.lon };
    }
    const ll = geodesy.gameToWgs84(pos.x - base.x, pos.z - (base.z || 0), a);
    if (!ll || !Number.isFinite(ll.lat) || !Number.isFinite(ll.lon)) {
      return { lat: a.lat, lon: a.lon };
    }
    return ll;
  }

  function worldFromTrack(ac) {
    const geodesy = root.Geodesy;
    if (!geodesy || typeof geodesy.wgs84ToGame !== 'function') return null;
    const a = anchor();
    const base = simBase();
    const local = geodesy.wgs84ToGame(ac.lat, ac.lon, a);
    const groundRef = Number(a.height) || 0;
    const rawY = ac.onGround ? 0 : Math.max(0, (Number(ac.altM) || 0) - groundRef);
    return {
      x: local.x + base.x,
      y: Math.max(0, rawY),
      z: local.z + (base.z || 0),
    };
  }

  function mapAircraftModel(icaoType) {
    const t = String(icaoType || '').toUpperCase();
    if (/^(B74|A38)/.test(t)) return 'b747';
    if (/^(A35|B78|B77|A33|A34|B76)/.test(t)) return 'a350';
    if (/^(MD11|DC10)/.test(t)) return 'dc10';
    if (/^(MD8|MD9|B712)/.test(t)) return 'md80';
    if (/^(B73|B38M|B39M|B37M)/.test(t)) return 'b737_max8';
    return 'a320';
  }

  function mapLivery(callsign) {
    const cs = String(callsign || '').toUpperCase();
    if (/^(KAL|JNA|KOR)/.test(cs)) return 'korean';
    if (/^(AAR|ABV|ASV)/.test(cs)) return 'asiana';
    if (/^(FDX|UPS|GTI|CLX|PAC|QTR\d*F)/.test(cs)) return 'cargo';
    return 'sky';
  }

  function headingToSimYaw(headingDeg) {
    const a = anchor();
    const relDeg = (Number(headingDeg) || 0) - (Number(a.headingDeg) || 0);
    return -relDeg * D2R;
  }

  function headingToWorldVelocity(headingDeg, speedMs) {
    const yaw = headingToSimYaw(headingDeg);
    return {
      vx: -Math.sin(yaw) * speedMs,
      vz: -Math.cos(yaw) * speedMs,
    };
  }

  function formatAltitudeLabel(ac) {
    if (ac.onGround) return 'GND';
    const ft = Math.max(0, Math.round((Number(ac.altFt) || 0) / 100) * 100);
    return `${ft.toLocaleString('en-US')}ft`;
  }

  function createLabelSprite() {
    if (typeof document === 'undefined' || typeof THREE === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = LABEL_CANVAS_W;
    canvas.height = LABEL_CANVAS_H;
    const ctx = canvas.getContext('2d');
    const texture = new THREE.CanvasTexture(canvas);
    if (THREE.SRGBColorSpace) texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(material);
    if (sprite.center && typeof sprite.center.set === 'function') {
      sprite.center.set(0.5, 0);
    }
    sprite.renderOrder = 12;
    sprite.position.set(0, LABEL_Y_OFFSET, 0);
    return { sprite, canvas, ctx, texture, lastKey: '' };
  }

  function drawLabel(labelObj, ac) {
    if (!labelObj || !labelObj.ctx) return;
    const altText = formatAltitudeLabel(ac);
    const title = String(ac.callsign || ac.icao24 || 'AC').slice(0, 10);
    const typeText = ac.type && ac.type !== 'UNK' ? ac.type : 'JET';
    const spdText = ac.speedKt > 0 ? `${Math.round(ac.speedKt)}kt` : '';
    const subtitle = spdText ? `${typeText} · ${altText} · ${spdText}` : `${typeText} · ${altText}`;
    const key = `${title}|${subtitle}|${ac.onGround ? 1 : 0}`;
    if (labelObj.lastKey === key) return;
    labelObj.lastKey = key;

    const { ctx, canvas, texture } = labelObj;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const cx = canvas.width / 2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.78)';
    ctx.shadowBlur = 7;
    ctx.shadowOffsetY = 2;

    // Callsign
    ctx.font = '800 34px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(7, 16, 30, 0.92)';
    ctx.strokeText(title, cx, 34);
    ctx.fillStyle = ac.onGround ? '#fde68a' : '#7dd3fc';
    ctx.fillText(title, cx, 34);

    // Type · altitude · speed
    ctx.font = '600 24px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(7, 16, 30, 0.9)';
    ctx.strokeText(subtitle, cx, 74);
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(subtitle, cx, 74);

    ctx.restore();
    texture.needsUpdate = true;
  }

  function ensureGroup() {
    if (group || !game || !game.scene || typeof THREE === 'undefined') return group;
    group = new THREE.Group();
    group.name = 'LiveTrafficGroup';
    game.scene.add(group);
    return group;
  }

  function disposeTrack(track) {
    if (!track) return;
    if (track.node && track.node.parent) track.node.parent.remove(track.node);
    if (track.label && track.label.texture) track.label.texture.dispose();
    if (track.label && track.label.sprite && track.label.sprite.material) {
      track.label.sprite.material.dispose();
    }
  }

  function clearTracks() {
    for (const track of tracks.values()) disposeTrack(track);
    tracks.clear();
  }

  function createTrack(ac, worldPos, nowMs) {
    if (!game || typeof game.createParkedAircraft !== 'function' || typeof THREE === 'undefined') {
      return null;
    }
    const parent = ensureGroup();
    if (!parent) return null;

    const modelType = mapAircraftModel(ac.type);
    const livery = mapLivery(ac.callsign);
    const mesh = game.createParkedAircraft(modelType, livery);
    if (!mesh) return null;
    mesh.rotation.order = 'YXZ';

    const node = new THREE.Group();
    node.name = `live_${ac.icao24}`;
    node.add(mesh);

    const label = createLabelSprite();
    if (label) {
      drawLabel(label, ac);
      node.add(label.sprite);
    }

    const yaw = headingToSimYaw(ac.headingDeg);
    node.position.set(worldPos.x, worldPos.y, worldPos.z);
    mesh.rotation.set(0, yaw, 0);
    parent.add(node);

    return {
      icao24: ac.icao24,
      ac,
      node,
      mesh,
      label,
      anchorPos: { ...worldPos },
      yaw,
      targetYaw: yaw,
      fetchedAt: nowMs,
      lastSeenAt: nowMs,
    };
  }

  function applySnapshot(list, fetchedAtMs) {
    const nowMs = fetchedAtMs || Date.now();
    const playerPos = game && game.planeGroup ? game.planeGroup.position : { x: 0, y: 0, z: 0 };

    const candidates = [];
    for (const ac of list) {
      const worldPos = worldFromTrack(ac);
      if (!worldPos) continue;
      const dx = worldPos.x - (playerPos.x || 0);
      const dz = worldPos.z - (playerPos.z || 0);
      candidates.push({ ac, worldPos, distSq: dx * dx + dz * dz });
    }
    candidates.sort((a, b) => a.distSq - b.distSq);
    const selected = candidates.slice(0, MAX_AIRCRAFT);
    const keepIds = new Set();

    for (const item of selected) {
      const { ac, worldPos } = item;
      keepIds.add(ac.icao24);
      const existing = tracks.get(ac.icao24);
      if (existing) {
        existing.ac = ac;
        existing.anchorPos = worldPos;
        existing.targetYaw = headingToSimYaw(ac.headingDeg);
        existing.fetchedAt = nowMs;
        existing.lastSeenAt = nowMs;
        drawLabel(existing.label, ac);
      } else {
        const created = createTrack(ac, worldPos, nowMs);
        if (created) tracks.set(ac.icao24, created);
      }
    }

    for (const [id, track] of tracks.entries()) {
      if (!keepIds.has(id) && nowMs - track.lastSeenAt > STALE_REMOVE_MS) {
        disposeTrack(track);
        tracks.delete(id);
      }
    }

    lastCount = selected.length;
  }

  function notifyUi() {
    if (typeof root.updateLiveTrafficButtonUI === 'function') {
      root.updateLiveTrafficButtonUI(getState());
    }
  }

  function scheduleNextPoll(delayMs) {
    if (pollTimer) clearTimeout(pollTimer);
    if (!enabled) return;
    pollTimer = setTimeout(pollOnce, delayMs);
  }

  async function pollOnce() {
    if (!enabled || pollInFlight) return;
    pollInFlight = true;
    const center = getPlayerLatLon();
    const apiBase = getApiUrl();
    const url = `${apiBase}?lat=${center.lat.toFixed(4)}&lon=${center.lon.toFixed(4)}&distNm=${DEFAULT_DIST_NM}`;

    try {
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data || !Array.isArray(data.aircraft)) {
        throw new Error('Invalid payload');
      }
      consecutiveFailures = 0;
      lastSource = data.source || 'proxy';
      lastError = '';
      applySnapshot(data.aircraft, Date.now());
      status = lastCount > 0 ? 'live' : 'empty';
      notifyUi();
      scheduleNextPoll(POLL_INTERVAL_MS);
    } catch (err) {
      consecutiveFailures += 1;
      lastError = err && err.message ? err.message : String(err);
      status = 'offline';
      notifyUi();
      const backoff = Math.min(MAX_BACKOFF_MS, POLL_INTERVAL_MS * Math.pow(1.6, consecutiveFailures));
      scheduleNextPoll(backoff);
    } finally {
      pollInFlight = false;
    }
  }

  function lerpAngle(current, target, alpha) {
    let diff = target - current;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return current + diff * alpha;
  }

  function update(dt) {
    if (!enabled || !game || tracks.size === 0) return;
    const nowMs = Date.now();
    const alpha = 1 - Math.exp(-Math.max(0.001, dt) * 2.5);
    const camPos = game.camera && game.camera.position ? game.camera.position : null;

    contrailTimer += dt;
    const spawnContrail = contrailTimer >= 0.08;
    if (spawnContrail) contrailTimer = 0;

    for (const track of tracks.values()) {
      const ac = track.ac;
      const elapsedSec = Math.max(0, Math.min(30, (nowMs - track.fetchedAt) / 1000));
      const { vx, vz } = headingToWorldVelocity(ac.headingDeg, ac.onGround ? 0 : (ac.speedMs || 0));
      const targetX = track.anchorPos.x + vx * elapsedSec;
      const targetZ = track.anchorPos.z + vz * elapsedSec;
      const targetY = Math.max(0, track.anchorPos.y + (ac.onGround ? 0 : (ac.verticalRateMs || 0) * elapsedSec));

      const p = track.node.position;
      p.x += (targetX - p.x) * alpha;
      p.y += (targetY - p.y) * alpha;
      p.z += (targetZ - p.z) * alpha;

      track.yaw = lerpAngle(track.yaw, track.targetYaw, alpha);
      const pitch = ac.onGround
        ? 0
        : Math.max(-0.22, Math.min(0.22, Math.atan2(ac.verticalRateMs || 0, Math.max(20, ac.speedMs || 60))));
      track.mesh.rotation.set(pitch, track.yaw, 0);

      if (track.label && track.label.sprite && camPos) {
        const dx = p.x - camPos.x;
        const dy = p.y - camPos.y;
        const dz = p.z - camPos.z;
        const dist = Math.hypot(dx, dy, dz);
        // Keep labels readable across ~150m to 45km without flooding the horizon
        const scaleW = Math.max(48, Math.min(2400, dist * 0.068));
        const scaleH = scaleW * (LABEL_CANVAS_H / LABEL_CANVAS_W);
        track.label.sprite.scale.set(scaleW, scaleH, 1);
        track.label.sprite.position.y = Math.max(LABEL_Y_OFFSET, dist * 0.018);
      }

      if (
        spawnContrail &&
        !ac.onGround &&
        (ac.altFt || 0) >= 22000 &&
        typeof game.createContrailParticle === 'function'
      ) {
        game.createContrailParticle(p, track.mesh.quaternion, -6.5);
        game.createContrailParticle(p, track.mesh.quaternion, 6.5);
      }
    }
  }

  function setEnabled(nextEnabled) {
    const flag = Boolean(nextEnabled);
    if (flag === enabled) return getState();
    enabled = flag;
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (enabled) {
      ensureGroup();
      if (group) group.visible = true;
      status = 'connecting';
      consecutiveFailures = 0;
      notifyUi();
      pollOnce();
    } else {
      status = 'off';
      lastCount = 0;
      lastError = '';
      clearTracks();
      if (group) group.visible = false;
      notifyUi();
    }
    return getState();
  }

  function toggle() {
    return setEnabled(!enabled);
  }

  function init(gameInstance) {
    game = gameInstance || root.airplaneGame || null;
    if (enabled) ensureGroup();
    try {
      const qs = new URLSearchParams(root.location ? root.location.search : '');
      if (qs.get('liveTraffic') === '1') {
        setEnabled(true);
      }
    } catch (_) {
      // ignore URL errors
    }
    notifyUi();
  }

  function getState() {
    return {
      enabled,
      status,
      count: lastCount,
      source: lastSource,
      error: lastError,
      apiUrl: getApiUrl(),
    };
  }

  const api = {
    init,
    update,
    toggle,
    setEnabled,
    getState,
    isEnabled: () => enabled,
    hasLiveAircraft: () => enabled && status === 'live' && tracks.size > 0,
    _internal: {
      mapAircraftModel,
      mapLivery,
      formatAltitudeLabel,
      headingToSimYaw,
    },
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.LiveTraffic = api;

  if (typeof root.updateLiveTrafficButtonUI !== 'function') {
    root.updateLiveTrafficButtonUI = function (state) {
      if (typeof document === 'undefined') return;
      const btn = document.getElementById('live-traffic-btn');
      const text = document.getElementById('live-traffic-btn-text');
      if (!btn || !text) return;
      const s = state || getState();
      btn.setAttribute('aria-pressed', s.enabled ? 'true' : 'false');
      if (!s.enabled) {
        text.textContent = '실시간 항공';
        btn.title = '실시간 주변 항공기 + 라벨 ON/OFF (npm run proxy:live-traffic 실행 필요)';
        btn.style.borderColor = '';
      } else if (s.status === 'live') {
        text.textContent = `실시간 ${s.count}대`;
        btn.title = `실시간 항공기 수신 중 (${s.source || 'proxy'} · ${s.count}대) — 클릭하여 끄기`;
        btn.style.borderColor = 'rgba(56, 189, 248, 0.85)';
      } else if (s.status === 'empty') {
        text.textContent = '실시간 0대';
        btn.title = `현재 반경 내 운항 항공기가 없습니다 (${s.source || 'proxy'})`;
        btn.style.borderColor = 'rgba(251, 191, 36, 0.75)';
      } else if (s.status === 'offline') {
        text.textContent = '프록시 대기';
        btn.title = `로컬 프록시 연결 실패 (${s.error || 'offline'}). npm run proxy:live-traffic 실행 후 자동 재시도합니다.`;
        btn.style.borderColor = 'rgba(248, 113, 113, 0.8)';
      } else {
        text.textContent = '연결 중…';
        btn.title = '실시간 항공기 데이터 조회 중…';
        btn.style.borderColor = 'rgba(125, 211, 252, 0.65)';
      }
    };
  }

  if (typeof root.toggleLiveTraffic !== 'function') {
    root.toggleLiveTraffic = function () {
      const next = toggle();
      if (typeof root.updateLiveTrafficButtonUI === 'function') {
        root.updateLiveTrafficButtonUI(next);
      }
      return next;
    };
  }
})(typeof window !== 'undefined' ? window : globalThis);
