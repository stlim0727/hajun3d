/**
 * Sky Jet Explorer 3D - Cockpit Two-Finger POV XYZ Adjustment & Per-Aircraft Persistence
 *
 * Keeps cockpit eye-position bounds, two-finger gesture math (2-finger pan for X/Y,
 * pinch/spread for forward/backward Z), and per-aircraft localStorage persistence
 * decoupled from AirplaneGame.prototype.
 */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'hajun3d_cockpit_pov_offsets';
  const ZERO_EPS = 1e-4;

  const HELICOPTER_BOUNDS = Object.freeze({
    minX: -0.45,
    maxX: 0.45,
    minY: -0.25,
    maxY: 0.30,
    minZ: -0.40,
    maxZ: 0.45,
    panScale: 0.0022,
    pinchScale: 0.0030,
  });

  const VINTAGE_BOUNDS = Object.freeze({
    minX: -0.90,
    maxX: 0.90,
    minY: -0.55,
    maxY: 0.75,
    minZ: -0.85,
    maxZ: 0.95,
    panScale: 0.0045,
    pinchScale: 0.0060,
  });

  const AIRLINER_BOUNDS = Object.freeze({
    minX: -0.85,
    maxX: 2.45,
    minY: -0.55,
    maxY: 0.75,
    minZ: -1.15,
    maxZ: 1.15,
    panScale: 0.0055,
    pinchScale: 0.0075,
  });

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function round4(value) {
    const rounded = Math.round(value * 10000) / 10000;
    return Object.is(rounded, -0) ? 0 : rounded;
  }

  function normalizePlaneKey(planeType, game) {
    const raw = planeType || game?.currentPlaneType || '';
    const key = String(raw).trim().toLowerCase();
    return key || 'default';
  }

  function getStorage() {
    try {
      if (root?.localStorage) return root.localStorage;
      if (typeof localStorage !== 'undefined') return localStorage;
    } catch (_) {
      // Storage may be unavailable in restricted WebView contexts.
    }
    return null;
  }

  function getBounds(planeType, game) {
    const key = normalizePlaneKey(planeType, game);
    const registry = game?.aircraftRegistry || root?.DEFAULT_AIRCRAFT_REGISTRY || null;
    const desc = registry?.get?.(key) || null;
    const isHelicopter = Boolean(
      desc?.capabilities?.isHelicopter
      || game?.isHelicopterPlane?.(key)
      || game?.getHelicopterConfig?.(key)
    );
    if (isHelicopter) return HELICOPTER_BOUNDS;
    if (desc?.capabilities?.isVintage) return VINTAGE_BOUNDS;
    return AIRLINER_BOUNDS;
  }

  function sanitizeOffset(raw, planeType, game) {
    const bounds = getBounds(planeType, game);
    const finite = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    return {
      x: round4(clamp(finite(raw?.x), bounds.minX, bounds.maxX)),
      y: round4(clamp(finite(raw?.y), bounds.minY, bounds.maxY)),
      z: round4(clamp(finite(raw?.z), bounds.minZ, bounds.maxZ)),
    };
  }

  function isZeroOffset(offset, eps = ZERO_EPS) {
    return Math.abs(offset.x) < eps
      && Math.abs(offset.y) < eps
      && Math.abs(offset.z) < eps;
  }

  function readAllSaved() {
    const store = getStorage();
    if (!store) return {};
    try {
      const raw = store.getItem(STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function writeAllSaved(map) {
    const store = getStorage();
    if (!store) return;
    try {
      store.setItem(STORAGE_KEY, JSON.stringify(map));
    } catch (_) {
      // Storage may be unavailable or full in restricted WebView contexts.
    }
  }

  function loadOffsetForPlane(planeType, game) {
    const key = normalizePlaneKey(planeType, game);
    const map = readAllSaved();
    return sanitizeOffset(map[key] || { x: 0, y: 0, z: 0 }, key, game);
  }

  function saveOffsetForPlane(planeType, offset, game) {
    const key = normalizePlaneKey(planeType, game);
    const clean = sanitizeOffset(offset, key, game);
    const map = readAllSaved();
    if (isZeroOffset(clean)) {
      delete map[key];
    } else {
      map[key] = clean;
    }
    writeAllSaved(map);
    return clean;
  }

  function readFromCameraState(cs, planeType, game) {
    if (!cs) return { x: 0, y: 0, z: 0 };
    return sanitizeOffset(
      { x: cs.cockpitOffsetX, y: cs.cockpitOffsetY, z: cs.cockpitOffsetZ },
      planeType,
      game
    );
  }

  function writeToCameraState(cs, offset) {
    if (!cs) return;
    cs.cockpitOffsetX = offset.x;
    cs.cockpitOffsetY = offset.y;
    cs.cockpitOffsetZ = offset.z;
    cs.cockpitPovNonce = (cs.cockpitPovNonce || 0) + 1;
  }

  function applySavedToGame(game, planeType) {
    if (!game) return { x: 0, y: 0, z: 0 };
    const key = normalizePlaneKey(planeType, game);
    const offset = loadOffsetForPlane(key, game);
    const cs = game.cameraState || game.ensureCameraState?.() || null;
    writeToCameraState(cs, offset);
    game.updatePovResetButton?.();
    return offset;
  }

  function getTouchPairMetrics(touches) {
    const [first, second] = touches.values();
    return {
      centerX: (first.x + second.x) * 0.5,
      centerY: (first.y + second.y) * 0.5,
      distance: Math.max(1, Math.hypot(first.x - second.x, first.y - second.y)),
    };
  }

  function beginGesture(touches, cs, planeType, game) {
    if (!touches || touches.size !== 2 || !cs) return null;
    const metrics = getTouchPairMetrics(touches);
    const start = readFromCameraState(cs, planeType, game);
    return {
      centerX: metrics.centerX,
      centerY: metrics.centerY,
      distance: metrics.distance,
      offsetX: start.x,
      offsetY: start.y,
      offsetZ: start.z,
      nonce: cs.cockpitPovNonce || 0,
      dirty: false,
    };
  }

  function updateGesture(gesture, touches, cs, planeType, game) {
    if (!touches || touches.size !== 2 || !cs) return gesture;
    const active = (!gesture || gesture.nonce !== (cs.cockpitPovNonce || 0))
      ? beginGesture(touches, cs, planeType, game)
      : gesture;
    if (!active) return null;

    const bounds = getBounds(planeType, game);
    const now = getTouchPairMetrics(touches);
    const totalDx = now.centerX - active.centerX;
    const totalDy = now.centerY - active.centerY;
    const totalDDist = now.distance - active.distance;

    // Grab-world two-finger pan for X/Y and pinch-to-move forward (-Z) / backward (+Z).
    cs.cockpitOffsetX = clamp(active.offsetX - totalDx * bounds.panScale, bounds.minX, bounds.maxX);
    cs.cockpitOffsetY = clamp(active.offsetY + totalDy * bounds.panScale, bounds.minY, bounds.maxY);
    cs.cockpitOffsetZ = clamp(active.offsetZ - totalDDist * bounds.pinchScale, bounds.minZ, bounds.maxZ);
    active.dirty = true;
    return active;
  }

  function endGesture(gesture, cs, planeType, game) {
    if (!gesture?.dirty || !cs) return null;
    gesture.dirty = false;
    return saveOffsetForPlane(
      planeType,
      { x: cs.cockpitOffsetX, y: cs.cockpitOffsetY, z: cs.cockpitOffsetZ },
      game
    );
  }

  function beginPointerPan(pointerId, clientX, clientY, cs, planeType, game) {
    if (!cs) return null;
    const start = readFromCameraState(cs, planeType, game);
    return {
      pointerId,
      startX: clientX,
      startY: clientY,
      offsetX: start.x,
      offsetY: start.y,
      nonce: cs.cockpitPovNonce || 0,
      dirty: false,
    };
  }

  function updatePointerPan(panState, clientX, clientY, cs, planeType, game) {
    if (!panState || !cs) return panState;
    const active = panState.nonce !== (cs.cockpitPovNonce || 0)
      ? beginPointerPan(panState.pointerId, clientX, clientY, cs, planeType, game)
      : panState;
    const bounds = getBounds(planeType, game);
    const totalDx = clientX - active.startX;
    const totalDy = clientY - active.startY;
    cs.cockpitOffsetX = clamp(active.offsetX - totalDx * bounds.panScale, bounds.minX, bounds.maxX);
    cs.cockpitOffsetY = clamp(active.offsetY + totalDy * bounds.panScale, bounds.minY, bounds.maxY);
    active.dirty = true;
    return active;
  }

  function adjustDepthByWheel(deltaY, unit, cs, planeType, game) {
    if (!cs || !Number.isFinite(deltaY) || deltaY === 0) return null;
    const bounds = getBounds(planeType, game);
    const current = readFromCameraState(cs, planeType, game);
    // Scroll up (deltaY < 0) moves forward (-Z); scroll down (deltaY > 0) moves backward (+Z).
    const nextZ = clamp(current.z + deltaY * (unit || 1) * bounds.pinchScale * 0.25, bounds.minZ, bounds.maxZ);
    cs.cockpitOffsetZ = nextZ;
    cs.cockpitPovNonce = (cs.cockpitPovNonce || 0) + 1;
    return saveOffsetForPlane(
      planeType,
      { x: cs.cockpitOffsetX, y: cs.cockpitOffsetY, z: nextZ },
      game
    );
  }

  function reset(cs, planeType, game) {
    const zero = { x: 0, y: 0, z: 0 };
    writeToCameraState(cs, zero);
    saveOffsetForPlane(planeType, zero, game);
    return zero;
  }

  function isOffset(cs, eps = 0.005) {
    if (!cs) return false;
    return Math.abs(cs.cockpitOffsetX || 0) > eps
      || Math.abs(cs.cockpitOffsetY || 0) > eps
      || Math.abs(cs.cockpitOffsetZ || 0) > eps;
  }

  const CockpitPov = Object.freeze({
    STORAGE_KEY,
    getBounds,
    sanitizeOffset,
    loadOffsetForPlane,
    saveOffsetForPlane,
    getEffectiveOffset: readFromCameraState,
    applySavedToGame,
    beginGesture,
    updateGesture,
    endGesture,
    beginPointerPan,
    updatePointerPan,
    endPointerPan: endGesture,
    adjustDepthByWheel,
    reset,
    isOffset,
  });

  if (root) {
    root.CockpitPov = CockpitPov;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
