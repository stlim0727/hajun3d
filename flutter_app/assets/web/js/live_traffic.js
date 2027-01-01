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

  const DEFAULT_API_URL = 'https://hajun3d-live-traffic.stlim0727.workers.dev/api/live-traffic';
  const MAX_AIRCRAFT = 20;
  const MAX_RENDER_DIST_M = 68_000;
  const DEFAULT_DIST_NM = 45;
  const POLL_INTERVAL_MS = 20_000;
  const MAX_BACKOFF_MS = 60_000;
  const STALE_REMOVE_MS = 90_000;
  const LABEL_CANVAS_W = 512;
  const LABEL_CANVAS_H = 144;
  const LABEL_Y_OFFSET = 10;
  const LABEL_REFRESH_SEC = 0.5;
  const MAX_TRAIL_POINTS = 64;
  const TRAIL_SAMPLE_DIST_SQ = 180 * 180;
  const TRAIL_SEED_POINTS = 10;
  const TRAIL_SEED_STEP_SEC = 4;
  const D2R = Math.PI / 180;

  let game = null;
  let group = null;
  let enabled = false;
  let status = 'off'; // 'off' | 'connecting' | 'live' | 'empty' | 'offline'
  let lastSource = '';
  let lastCount = 0;
  let lastError = '';
  let lastUpdatedAt = 0;
  let pollTimer = null;
  let pollInFlight = false;
  let consecutiveFailures = 0;
  let contrailTimer = 0;
  let labelRefreshTimer = 0;
  let activeAnchorKey = '';

  /** @type {Map<string, object>} keyed by icao24 */
  const tracks = new Map();
  let sharedGlowTexture = null;

  function getGlowTexture() {
    if (sharedGlowTexture || typeof document === 'undefined' || typeof THREE === 'undefined') {
      return sharedGlowTexture;
    }
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const half = size / 2;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.18, 'rgba(255, 255, 255, 0.92)');
    grad.addColorStop(0.42, 'rgba(255, 255, 255, 0.36)');
    grad.addColorStop(0.82, 'rgba(255, 255, 255, 0.0)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
    sharedGlowTexture = tex;
    return tex;
  }

  function createNavLightSprite(colorHex, x, y, z) {
    const tex = getGlowTexture();
    if (!tex || typeof THREE === 'undefined') return null;
    const mat = new THREE.SpriteMaterial({
      map: tex,
      color: colorHex,
      transparent: true,
      opacity: 0.85,
      blending: THREE.NormalBlending,
      depthWrite: false,
      depthTest: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(x, y, z);
    sprite.renderOrder = 10;
    return sprite;
  }

  function createNavLights(seed) {
    if (typeof THREE === 'undefined') return null;
    const tex = getGlowTexture();
    if (!tex) return null;
    const lightGroup = new THREE.Group();
    lightGroup.name = 'live_nav_lights';

    // Aircraft local frame: -Z forward, +X right, +Y up
    const portRed = createNavLightSprite(0xff2b2b, -16, 1.5, 1);
    const stbdGreen = createNavLightSprite(0x22e066, 16, 1.5, 1);
    const beaconRed = createNavLightSprite(0xff1e1e, 0, 5.5, -1);
    const strobeWhite = createNavLightSprite(0xffffff, 0, 3.5, 15);

    const list = [portRed, stbdGreen, beaconRed, strobeWhite].filter(Boolean);
    for (const s of list) lightGroup.add(s);

    return {
      group: lightGroup,
      portRed,
      stbdGreen,
      beaconRed,
      strobeWhite,
      phase: (Math.abs(seed || 0) % 1000) / 1000,
    };
  }

  function updateNavLights(lights, nowSec, distToCam) {
    if (!lights) return;
    // Constant ~0.6% vertical FOV size using TRUE world-space camera distance.
    const d = Math.max(50, Number(distToCam) || 1000);
    const isNight = Boolean(game && game.timeOfDay === 'night');
    const baseScale = Math.max(1.4, Math.min(480, d * (isNight ? 0.0065 : 0.0055)));
    const navScale = baseScale * 0.9;
    const flashCycle = (nowSec + lights.phase * 1.3) % 1.3;
    const strobeOn =
      (flashCycle >= 0.0 && flashCycle < 0.09) ||
      (flashCycle >= 0.17 && flashCycle < 0.26);
    const beaconCycle = (nowSec + lights.phase * 1.1) % 1.1;
    const beaconOn = beaconCycle < 0.2;

    const navOp = isNight ? 0.9 : 0.72;

    if (lights.portRed) {
      lights.portRed.scale.set(navScale, navScale, 1);
      lights.portRed.material.opacity = navOp;
    }
    if (lights.stbdGreen) {
      lights.stbdGreen.scale.set(navScale, navScale, 1);
      lights.stbdGreen.material.opacity = navOp;
    }
    if (lights.beaconRed) {
      lights.beaconRed.visible = beaconOn;
      if (beaconOn) {
        const s = baseScale * 1.2;
        lights.beaconRed.scale.set(s, s, 1);
        lights.beaconRed.material.opacity = isNight ? 0.95 : 0.85;
      }
    }
    if (lights.strobeWhite) {
      lights.strobeWhite.visible = strobeOn;
      if (strobeOn) {
        const strobeScale = baseScale * 1.25;
        lights.strobeWhite.scale.set(strobeScale, strobeScale, 1);
        lights.strobeWhite.material.opacity = isNight ? 0.95 : 0.85;
      }
    }
  }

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
    return (game && game.geoAnchor) || root.GEO_ANCHOR || {
      lat: 35.165199279785156,
      lon: 128.93899536132812,
      headingDeg: 353.9,
      height: 33.25,
    };
  }

  function simBase() {
    return (game && game.geoSimAnchorBase) || root.GEO_SIM_ANCHOR || { x: 160, z: 0 };
  }

  function anchorKey() {
    const a = anchor();
    const b = simBase();
    const lat = Number(a.lat);
    const lon = Number(a.lon);
    const hdg = Number(a.headingDeg) || 0;
    const bx = Number(b.x) || 0;
    const bz = Number(b.z) || 0;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return '';
    return `${lat.toFixed(3)}|${lon.toFixed(3)}|${hdg.toFixed(1)}|${Math.round(bx)}|${Math.round(bz)}`;
  }

  function syncAnchor(triggerPoll = false) {
    const nextKey = anchorKey();
    if (!nextKey || nextKey === activeAnchorKey) return false;
    const hadKey = Boolean(activeAnchorKey);
    activeAnchorKey = nextKey;
    if (!hadKey) return false;
    clearTracks();
    lastCount = 0;
    lastSource = '';
    lastUpdatedAt = 0;
    lastError = '';
    consecutiveFailures = 0;
    if (enabled) {
      status = 'connecting';
      notifyUi();
      if (triggerPoll && !pollInFlight) {
        scheduleNextPoll(0);
      }
    }
    return true;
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

  function getGroundFloorY(x, z) {
    const gs = root.GroundSurface;
    if (gs && typeof gs.resolveSurface === 'function') {
      return gs.resolveSurface(game, x, z, { ignoreCustomHook: true }).worldY;
    }
    return 0.0;
  }

  function worldFromTrack(ac) {
    const geodesy = root.Geodesy;
    if (!geodesy || typeof geodesy.wgs84ToGame !== 'function') return null;
    const a = anchor();
    const base = simBase();
    const local = geodesy.wgs84ToGame(ac.lat, ac.lon, a);
    const x = local.x + base.x;
    const z = local.z + (base.z || 0);
    const groundRef = Number(a.height) || 0;
    const groundY = getGroundFloorY(x, z);
    const rawY = ac.onGround
      ? groundY
      : Math.max(groundY, (Number(ac.altM) || 0) - groundRef + groundY);
    return {
      x,
      y: rawY,
      z,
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

  function formatDistanceLabel(distM) {
    if (!Number.isFinite(distM) || distM < 0) return '';
    if (distM < 1000) return `${Math.round(distM)}m`;
    if (distM < 100_000) return `${(distM / 1000).toFixed(1)}km`;
    return `${Math.round(distM / 1000)}km`;
  }

  function formatAltitudeLabel(ac, elapsedSec = 0) {
    if (ac.onGround) return 'GND';
    const vpm = Number(ac.verticalRateFpm) || 0;
    const baseFt = Number(ac.altFt) || 0;
    const liveFt = Math.max(0, baseFt + (vpm * Math.max(0, Math.min(30, elapsedSec))) / 60);
    const arrow = vpm >= 120 ? ' ↑' : vpm <= -120 ? ' ↓' : '';
    const rounded = arrow ? Math.round(liveFt / 10) * 10 : Math.round(liveFt / 50) * 50;
    return `${rounded.toLocaleString('en-US')}ft${arrow}`;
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

  function drawLabel(labelObj, ac, distM = null, elapsedSec = 0) {
    if (!labelObj || !labelObj.ctx) return;
    const altText = formatAltitudeLabel(ac, elapsedSec);
    const title = String(ac.callsign || ac.icao24 || 'AC').slice(0, 10);
    const typeText = ac.type && ac.type !== 'UNK' ? ac.type : 'JET';
    const distText = formatDistanceLabel(distM);
    const spdText = ac.speedKt > 0 ? `${Math.round(ac.speedKt)}kt` : '';
    const parts = [typeText];
    if (distText) parts.push(distText);
    parts.push(altText);
    if (spdText) parts.push(spdText);
    const subtitle = parts.join(' · ');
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
    ctx.strokeText(title, cx, 36);
    ctx.fillStyle = ac.onGround ? '#fde68a' : '#7dd3fc';
    ctx.fillText(title, cx, 36);

    // Type · distance · altitude(arrow) · speed
    ctx.font = '600 24px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(7, 16, 30, 0.9)';
    ctx.strokeText(subtitle, cx, 78, canvas.width - 24);
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(subtitle, cx, 78, canvas.width - 24);

    // Subtle thin pointer tick pointing to the aircraft without overpowering lights
    const accent = ac.onGround ? 'rgba(253, 230, 138, 0.78)' : 'rgba(125, 211, 252, 0.85)';
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = 'rgba(7, 16, 30, 0.55)';
    ctx.beginPath();
    ctx.moveTo(cx, 102);
    ctx.lineTo(cx, 132);
    ctx.stroke();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = accent;
    ctx.beginPath();
    ctx.moveTo(cx, 102);
    ctx.lineTo(cx, 132);
    ctx.stroke();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(cx, 132, 2.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
    texture.needsUpdate = true;
  }

  function createTrail(ac, worldPos) {
    if (typeof THREE === 'undefined') return null;
    const positions = new Float32Array(MAX_TRAIL_POINTS * 3);
    const colors = new Float32Array(MAX_TRAIL_POINTS * 3);
    const history = [];
    const { vx, vz } = headingToWorldVelocity(ac.headingDeg, ac.onGround ? 0 : (ac.speedMs || 0));
    const vy = ac.onGround ? 0 : (ac.verticalRateMs || 0);

    // Seed past points behind current position so the fading glow trail is visible immediately.
    if (!ac.onGround && (ac.speedMs || 0) > 10) {
      for (let i = TRAIL_SEED_POINTS; i >= 1; i--) {
        const dtBack = i * TRAIL_SEED_STEP_SEC;
        history.push({
          x: worldPos.x - vx * dtBack,
          y: Math.max(0, worldPos.y - vy * dtBack),
          z: worldPos.z - vz * dtBack,
        });
      }
    }
    history.push({ x: worldPos.x, y: worldPos.y, z: worldPos.z });

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    // Soft glowing solid line using vertex-color fade to black + AdditiveBlending.
    const baseColor = ac.onGround
      ? { r: 0.99, g: 0.88, b: 0.54 }
      : { r: 0.56, g: 0.85, b: 1.0 };
    const material = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: ac.onGround ? 0.34 : 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const line = new THREE.Line(geometry, material);
    line.name = `live_trail_${ac.icao24}`;
    line.frustumCulled = false;
    line.renderOrder = 4;

    const trail = { line, geometry, material, positions, colors, baseColor, history };
    syncTrailGeometry(trail, worldPos);
    return trail;
  }

  function syncTrailGeometry(trail, headPos) {
    if (!trail || !trail.geometry) return;
    const hist = trail.history;
    const arr = trail.positions;
    const col = trail.colors;
    const bc = trail.baseColor || { r: 0.56, g: 0.85, b: 1.0 };
    const count = Math.min(hist.length, MAX_TRAIL_POINTS - 1);
    const total = count + 1;
    const denom = Math.max(1, total - 1);
    let idx = 0;
    const start = Math.max(0, hist.length - count);
    for (let i = start; i < hist.length; i++) {
      const pt = hist[i];
      const t = (i - start) / denom;
      // Smooth exponential fade: oldest segment -> 0 (invisible), tail -> full faint glow
      const fade = t * t;
      arr[idx] = pt.x;
      arr[idx + 1] = pt.y;
      arr[idx + 2] = pt.z;
      col[idx] = bc.r * fade;
      col[idx + 1] = bc.g * fade;
      col[idx + 2] = bc.b * fade;
      idx += 3;
    }
    arr[idx] = headPos.x;
    arr[idx + 1] = headPos.y;
    arr[idx + 2] = headPos.z;
    col[idx] = bc.r;
    col[idx + 1] = bc.g;
    col[idx + 2] = bc.b;
    trail.geometry.attributes.position.needsUpdate = true;
    trail.geometry.attributes.color.needsUpdate = true;
    trail.geometry.setDrawRange(0, total);
  }

  function recordTrailPoint(trail, pos) {
    if (!trail) return;
    const hist = trail.history;
    const last = hist[hist.length - 1];
    if (last) {
      const dx = pos.x - last.x;
      const dy = pos.y - last.y;
      const dz = pos.z - last.z;
      if (dx * dx + dy * dy + dz * dz < TRAIL_SAMPLE_DIST_SQ) return;
    }
    hist.push({ x: pos.x, y: pos.y, z: pos.z });
    if (hist.length > MAX_TRAIL_POINTS - 1) hist.shift();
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
    if (track.trail) {
      if (track.trail.line && track.trail.line.parent) track.trail.line.parent.remove(track.trail.line);
      if (track.trail.geometry) track.trail.geometry.dispose();
      if (track.trail.material) track.trail.material.dispose();
    }
    if (track.label && track.label.texture) track.label.texture.dispose();
    if (track.label && track.label.sprite && track.label.sprite.material) {
      track.label.sprite.material.dispose();
    }
    if (track.lights && track.lights.group) {
      for (const child of track.lights.group.children) {
        if (child && child.material) child.material.dispose();
      }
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

    let lightsSeed = 0;
    for (let i = 0; i < ac.icao24.length; i++) lightsSeed += ac.icao24.charCodeAt(i) * (i + 1);
    const lights = createNavLights(lightsSeed);
    if (lights) mesh.add(lights.group);

    const node = new THREE.Group();
    node.name = `live_${ac.icao24}`;
    node.add(mesh);

    const playerPos = game.planeGroup && game.planeGroup.position ? game.planeGroup.position : null;
    const initDist = playerPos
      ? Math.hypot(worldPos.x - playerPos.x, worldPos.y - playerPos.y, worldPos.z - playerPos.z)
      : null;

    const label = createLabelSprite();
    if (label) {
      drawLabel(label, ac, initDist, 0);
      node.add(label.sprite);
    }

    const trail = createTrail(ac, worldPos);
    if (trail) parent.add(trail.line);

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
      trail,
      lights,
      anchorPos: { ...worldPos },
      yaw,
      targetYaw: yaw,
      packetTs: nowMs,
      fetchedAt: nowMs,
      lastSeenAt: Date.now(),
    };
  }

  function applySnapshot(list, packetTsMs) {
    const nowWall = Date.now();
    const packetTs = Number.isFinite(packetTsMs)
      ? Math.min(nowWall, Math.max(nowWall - 120_000, packetTsMs))
      : nowWall;
    const playerPos = game && game.planeGroup ? game.planeGroup.position : { x: 0, y: 0, z: 0 };

    const candidates = [];
    for (const ac of list) {
      const worldPos = worldFromTrack(ac);
      if (!worldPos) continue;
      const dx = worldPos.x - (playerPos.x || 0);
      const dz = worldPos.z - (playerPos.z || 0);
      const distSq = dx * dx + dz * dz;
      if (distSq > MAX_RENDER_DIST_M * MAX_RENDER_DIST_M) continue;
      candidates.push({ ac, worldPos, distSq });
    }
    candidates.sort((a, b) => a.distSq - b.distSq);
    const selected = candidates.slice(0, MAX_AIRCRAFT);
    const keepIds = new Set();

    for (const item of selected) {
      const { ac, worldPos } = item;
      keepIds.add(ac.icao24);
      const existing = tracks.get(ac.icao24);
      if (existing) {
        existing.lastSeenAt = nowWall;
        // Skip resetting anchor/timestamp when Worker served the same cached snapshot.
        if (existing.packetTs === packetTs) continue;
        existing.ac = ac;
        existing.anchorPos = worldPos;
        existing.targetYaw = headingToSimYaw(ac.headingDeg);
        existing.packetTs = packetTs;
        existing.fetchedAt = packetTs;
      } else {
        const created = createTrack(ac, worldPos, packetTs);
        if (created) tracks.set(ac.icao24, created);
      }
    }

    for (const [id, track] of tracks.entries()) {
      if (!keepIds.has(id) && nowWall - track.lastSeenAt > STALE_REMOVE_MS) {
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

  const LOCAL_CACHE_KEY = 'hajun3d.ltCache';
  const LOCAL_CACHE_TTL_MS = 5 * 60 * 1000;

  function readLocalCache(lat, lon) {
    try {
      const raw = root.localStorage && root.localStorage.getItem(LOCAL_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.aircraft)) return null;
      if (Date.now() - (parsed.savedAt || 0) > LOCAL_CACHE_TTL_MS) return null;
      if (Math.hypot((parsed.lat || 0) - lat, (parsed.lon || 0) - lon) > 1.2) return null;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function writeLocalCache(lat, lon, source, timestamp, aircraft) {
    try {
      if (!root.localStorage) return;
      root.localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify({
        lat,
        lon,
        source,
        timestamp,
        savedAt: Date.now(),
        aircraft: aircraft.slice(0, 60),
      }));
    } catch (_) {
      // ignore storage quota errors
    }
  }

  async function pollOnce() {
    if (!enabled || pollInFlight) return;
    syncAnchor(false);
    const reqAnchorKey = anchorKey();
    pollInFlight = true;
    notifyUi();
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
      // Ignore responses started under a previous geoAnchor (e.g. before retargetGeo).
      if (anchorKey() !== reqAnchorKey) {
        syncAnchor(false);
        scheduleNextPoll(0);
        return;
      }
      consecutiveFailures = 0;
      lastSource = data.source || 'proxy';
      lastError = '';
      lastUpdatedAt = Date.now();
      const packetTs = Number.isFinite(data.timestamp) ? data.timestamp : lastUpdatedAt;
      applySnapshot(data.aircraft, packetTs);
      if (data.aircraft.length > 0) {
        writeLocalCache(center.lat, center.lon, lastSource, packetTs, data.aircraft);
      }
      status = lastCount > 0 ? 'live' : 'empty';
      scheduleNextPoll(POLL_INTERVAL_MS);
    } catch (err) {
      if (anchorKey() !== reqAnchorKey) {
        syncAnchor(false);
        scheduleNextPoll(0);
        return;
      }
      consecutiveFailures += 1;
      lastError = err && err.message ? err.message : String(err);
      if (tracks.size === 0) {
        const fallback = readLocalCache(center.lat, center.lon);
        if (fallback && fallback.aircraft.length > 0) {
          lastSource = `${fallback.source || 'cache'} (캐시)`;
          applySnapshot(fallback.aircraft, fallback.timestamp || fallback.savedAt);
          status = lastCount > 0 ? 'live' : 'offline';
        } else {
          status = 'offline';
        }
      } else if (consecutiveFailures >= 3) {
        status = 'offline';
      }
      // Fast retry on initial startup failures so transient 429 bursts recover quickly.
      const backoff = tracks.size === 0
        ? Math.min(20_000, 4_000 * Math.pow(1.45, consecutiveFailures - 1))
        : Math.min(MAX_BACKOFF_MS, POLL_INTERVAL_MS * Math.pow(1.4, consecutiveFailures));
      scheduleNextPoll(backoff);
    } finally {
      pollInFlight = false;
      notifyUi();
    }
  }

  function lerpAngle(current, target, alpha) {
    let diff = target - current;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return current + diff * alpha;
  }

  function update(dt) {
    if (!enabled || !game) return;
    if (syncAnchor(true)) return;
    if (tracks.size === 0) return;
    const nowMs = Date.now();
    const alpha = 1 - Math.exp(-Math.max(0.001, dt) * 1.4);
    const camPos = game.camera && game.camera.position ? game.camera.position : null;

    contrailTimer += dt;
    const spawnContrail = contrailTimer >= 0.08;
    if (spawnContrail) contrailTimer = 0;

    labelRefreshTimer += dt;
    const refreshLabels = labelRefreshTimer >= LABEL_REFRESH_SEC;
    if (refreshLabels) labelRefreshTimer = 0;

    const playerPos = game.planeGroup && game.planeGroup.position ? game.planeGroup.position : null;
    // Camera position is shifted into floating-origin render space; restore world space!
    const originShift = game.renderOriginApplied || null;
    const camWX = camPos ? camPos.x + (originShift ? originShift.x : 0) : (playerPos ? playerPos.x : 0);
    const camWY = camPos ? camPos.y + (originShift ? originShift.y : 0) : (playerPos ? playerPos.y : 0);
    const camWZ = camPos ? camPos.z + (originShift ? originShift.z : 0) : (playerPos ? playerPos.z : 0);

    for (const track of tracks.values()) {
      const ac = track.ac;
      const elapsedSec = Math.max(0, Math.min(60, (nowMs - track.fetchedAt) / 1000));
      const { vx, vz } = headingToWorldVelocity(ac.headingDeg, ac.onGround ? 0 : (ac.speedMs || 0));
      const targetX = track.anchorPos.x + vx * elapsedSec;
      const targetZ = track.anchorPos.z + vz * elapsedSec;
      const groundY = getGroundFloorY(targetX, targetZ);
      const targetY = ac.onGround
        ? groundY
        : Math.max(groundY, track.anchorPos.y + (ac.verticalRateMs || 0) * elapsedSec);

      const p = track.node.position;
      p.x += (targetX - p.x) * alpha;
      p.y += (targetY - p.y) * alpha;
      p.z += (targetZ - p.z) * alpha;

      if (track.trail) {
        recordTrailPoint(track.trail, p);
        syncTrailGeometry(track.trail, p);
      }

      track.yaw = lerpAngle(track.yaw, track.targetYaw, alpha);
      const pitch = ac.onGround
        ? 0
        : Math.max(-0.22, Math.min(0.22, Math.atan2(ac.verticalRateMs || 0, Math.max(20, ac.speedMs || 60))));
      track.mesh.rotation.set(pitch, track.yaw, 0);

      if (refreshLabels && track.label) {
        const distFromPlayer = playerPos
          ? Math.hypot(p.x - playerPos.x, p.y - playerPos.y, p.z - playerPos.z)
          : null;
        drawLabel(track.label, ac, distFromPlayer, elapsedSec);
      }

      if (track.label && track.label.sprite) {
        const dx = p.x - camWX;
        const dy = p.y - camWY;
        const dz = p.z - camWZ;
        const dist = Math.hypot(dx, dy, dz);
        // Constant ~3.2% vertical FOV label height using TRUE world-space camera distance.
        const isStaticGround = ac.onGround && ((ac.speedKt || 0) < 5 || /^TWR$/i.test(String(ac.type || '')));
        const showLabel = !isStaticGround && dist < MAX_RENDER_DIST_M;
        track.label.sprite.visible = showLabel;
        if (showLabel) {
          track.label.sprite.material.opacity = ac.onGround ? 0.65 : 0.92;
          const scaleH = Math.max(5, Math.min(2000, dist * 0.032));
          const scaleW = scaleH * (LABEL_CANVAS_W / LABEL_CANVAS_H);
          track.label.sprite.scale.set(scaleW, scaleH, 1);
          track.label.sprite.position.y = Math.max(6, Math.min(70, dist * 0.002));
        }
        if (track.lights) {
          updateNavLights(track.lights, nowMs / 1000, dist);
        }
      } else if (track.lights) {
        const dist = Math.hypot(p.x - camWX, p.y - camWY, p.z - camWZ);
        updateNavLights(track.lights, nowMs / 1000, dist);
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
    activeAnchorKey = anchorKey();
    if (enabled) ensureGroup();
    let shouldEnable = true;
    try {
      const qs = new URLSearchParams(root.location ? root.location.search : '');
      if (qs.get('liveTraffic') === '0') {
        shouldEnable = false;
      }
    } catch (_) {
      // ignore URL errors
    }
    if (shouldEnable) {
      setEnabled(true);
    }
    notifyUi();
  }

  function getState() {
    return {
      enabled,
      status,
      fetching: pollInFlight,
      count: lastCount,
      source: lastSource,
      error: lastError,
      lastUpdatedAt,
      apiUrl: getApiUrl(),
    };
  }

  function ensureStatusPill() {
    if (typeof document === 'undefined' || !document.body) return null;
    let pill = document.getElementById('live-traffic-status-pill');
    if (pill) return pill;
    pill = document.createElement('button');
    pill.id = 'live-traffic-status-pill';
    pill.type = 'button';
    pill.setAttribute('aria-live', 'polite');
    pill.style.cssText = [
      'position:fixed',
      'bottom:12px',
      'right:12px',
      'z-index:1200',
      'display:inline-flex',
      'align-items:center',
      'gap:6px',
      'padding:5px 10px',
      'border-radius:999px',
      'border:1px solid rgba(148,163,184,0.35)',
      'background:rgba(15,23,42,0.72)',
      'backdrop-filter:blur(8px)',
      '-webkit-backdrop-filter:blur(8px)',
      'color:#f1f5f9',
      'font:600 11px/1.2 system-ui,-apple-system,"Noto Sans KR",sans-serif',
      'cursor:pointer',
      'user-select:none',
      'box-shadow:0 2px 10px rgba(0,0,0,0.3)',
    ].join(';');
    pill.innerHTML = '<span id="lt-status-dot" style="width:7px;height:7px;border-radius:50%;background:#94a3b8;flex:none;"></span><span id="lt-status-text">실시간 OFF</span>';
    pill.addEventListener('click', () => {
      if (enabled && status === 'offline' && !pollInFlight) {
        pollOnce();
      } else {
        toggle();
      }
    });
    document.body.appendChild(pill);
    return pill;
  }

  const api = {
    init,
    update,
    toggle,
    setEnabled,
    retry: () => { if (enabled) pollOnce(); },
    getState,
    isEnabled: () => enabled,
    hasLiveAircraft: () => enabled && status === 'live' && tracks.size > 0,
    shouldSuppressSyntheticAI: () => enabled && status !== 'offline' && status !== 'empty',
    _internal: {
      mapAircraftModel,
      mapLivery,
      formatAltitudeLabel,
      formatDistanceLabel,
      headingToSimYaw,
    },
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.LiveTraffic = api;

  if (typeof root.updateLiveTrafficButtonUI !== 'function') {
    root.updateLiveTrafficButtonUI = function (state) {
      if (typeof document === 'undefined') return;
      const s = state || getState();
      const btn = document.getElementById('live-traffic-btn');
      const text = document.getElementById('live-traffic-btn-text');

      let dotColor = '#94a3b8';
      let borderColor = 'rgba(148,163,184,0.35)';
      let label = '실시간 OFF';
      let tip = '실시간 주변 항공기 표시 OFF — 클릭하여 켜기';

      if (s.enabled) {
        if (s.status === 'offline') {
          dotColor = '#f87171';
          borderColor = 'rgba(248,113,113,0.75)';
          label = s.fetching ? '재연결 중…' : '실시간 오류 · 재시도';
          tip = `실시간 항공기 수신 실패 (${s.error || 'offline'}). 클릭하여 즉시 재시도합니다.`;
        } else if (s.fetching && s.status === 'connecting') {
          dotColor = '#fbbf24';
          borderColor = 'rgba(251,191,36,0.7)';
          label = '실시간 가져오는 중…';
          tip = '실시간 항공기 데이터를 불러오는 중입니다…';
        } else if (s.status === 'live') {
          dotColor = s.fetching ? '#38bdf8' : '#22c55e';
          borderColor = s.fetching ? 'rgba(56,189,248,0.8)' : 'rgba(34,197,94,0.65)';
          const ageSec = s.lastUpdatedAt ? Math.max(0, Math.round((Date.now() - s.lastUpdatedAt) / 1000)) : 0;
          label = s.fetching ? `실시간 ${s.count}대 · 갱신 중…` : `실시간 ${s.count}대`;
          tip = `정상 수신 (${s.source || 'adsb'} · ${s.count}대 · ${ageSec}초 전 갱신) — 클릭하여 끄기`;
        } else if (s.status === 'empty') {
          dotColor = s.fetching ? '#38bdf8' : '#fbbf24';
          borderColor = 'rgba(251,191,36,0.7)';
          label = s.fetching ? '실시간 0대 · 갱신 중…' : '실시간 0대';
          tip = `현재 반경 내 운항 항공기가 없습니다 (${s.source || 'adsb'}).`;
        } else {
          dotColor = '#fbbf24';
          borderColor = 'rgba(251,191,36,0.65)';
          label = '실시간 연결 중…';
          tip = '실시간 항공기 데이터 조회 중…';
        }
      }

      if (btn && text) {
        btn.setAttribute('aria-pressed', s.enabled ? 'true' : 'false');
        text.textContent = label;
        btn.title = tip;
        btn.style.borderColor = s.enabled ? borderColor : '';
      }

      const pill = ensureStatusPill();
      if (pill) {
        const dot = document.getElementById('lt-status-dot');
        const pText = document.getElementById('lt-status-text');
        if (dot) dot.style.background = dotColor;
        if (pText) pText.textContent = label;
        pill.style.borderColor = borderColor;
        pill.title = tip;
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
