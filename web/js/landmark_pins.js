/**
 * landmark_pins.js — clickable map pins at nearby landmark coordinates.
 *
 * Pins are pooled, share one geometry/material set, and are positioned in the
 * simulation's world frame. The scene's floating-origin shift handles the
 * camera-relative render transform, so no per-frame world rebuild is needed.
 */
(function (root) {
  'use strict';

  const MAX_PINS = 12;
  const MAX_RANGE_M = 15000;
  const SCALE_REF_M = 120;
  const LABEL_CANVAS_W = 512;
  const LABEL_CANVAS_H = 192;
  const LABEL_WIDTH = 22;
  const LABEL_HEIGHT = 8.25;

  let game = null;
  let group = null;
  let pins = [];
  let pickTargets = [];
  let selectedId = null;
  let anchorKey = '';
  let activePointers = 0;
  let press = null;

  const hasThree = typeof THREE !== 'undefined';
  const raycaster = hasThree ? new THREE.Raycaster() : null;
  const ndc = hasThree ? new THREE.Vector2() : null;

  function anchor() {
    return root.GEO_ANCHOR || { lat: 35.165199, lon: 128.938995, headingDeg: 353.9 };
  }

  function simBase() {
    return (game && game.geoSimAnchorBase) || root.GEO_SIM_ANCHOR || { x: 160, z: 0 };
  }

  function anchorSignature() {
    const a = anchor();
    const b = simBase();
    return `${a.lat}|${a.lon}|${a.headingDeg}|${b.x}|${b.z || 0}`;
  }

  function worldFromLatLon(lat, lon) {
    const geodesy = root.Geodesy;
    if (!geodesy || typeof geodesy.wgs84ToGame !== 'function') return null;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const local = geodesy.wgs84ToGame(lat, lon, anchor());
    const base = simBase();
    return { x: local.x + base.x, z: local.z + (base.z || 0) };
  }

  function strokeArrowPath(ctx, cx, topY, tipY, headLen, headHalfW) {
    ctx.beginPath();
    ctx.moveTo(cx, topY);
    ctx.lineTo(cx, tipY);
    ctx.moveTo(cx - headHalfW, tipY - headLen);
    ctx.lineTo(cx, tipY);
    ctx.lineTo(cx + headHalfW, tipY - headLen);
    ctx.stroke();
  }

  function drawLabel(pin, selected) {
    if (!pin.labelCtx) return;
    const ctx = pin.labelCtx;
    const canvas = pin.labelCanvas;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!pin.item || !pin.item.title) {
      pin.labelTexture.needsUpdate = true;
      return;
    }

    const cx = canvas.width / 2;
    const maxWidth = canvas.width - 36;
    ctx.font = '700 42px system-ui, -apple-system, "Noto Sans KR", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    let text = String(pin.item.title);
    if (ctx.measureText(text).width > maxWidth) {
      while (text.length > 1 && ctx.measureText(`${text}…`).width > maxWidth) text = text.slice(0, -1);
      text += '…';
    }

    const accent = selected ? '#fbbf24' : '#f8fafc';
    const textY = 44;

    // Transparent background: use crisp dark outline + soft shadow for legibility over sky/terrain
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 2;

    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(8, 15, 30, 0.85)';
    ctx.strokeText(text, cx, textY, maxWidth);
    ctx.fillStyle = accent;
    ctx.fillText(text, cx, textY, maxWidth);

    // Thin downward arrow pointing directly to the landmark ground coordinate
    const arrowTopY = 78;
    const arrowTipY = canvas.height - 6;
    ctx.lineWidth = 7;
    ctx.strokeStyle = 'rgba(8, 15, 30, 0.8)';
    strokeArrowPath(ctx, cx, arrowTopY, arrowTipY, 16, 9);

    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 3;
    ctx.strokeStyle = selected ? '#fbbf24' : 'rgba(248, 250, 252, 0.94)';
    strokeArrowPath(ctx, cx, arrowTopY, arrowTipY, 16, 9);
    ctx.restore();

    pin.labelTexture.needsUpdate = true;
  }

  function createPin() {
    const node = new THREE.Group();

    let label = null;
    let labelCanvas = null;
    let labelCtx = null;
    let labelTexture = null;
    if (typeof document !== 'undefined') {
      labelCanvas = document.createElement('canvas');
      labelCanvas.width = LABEL_CANVAS_W;
      labelCanvas.height = LABEL_CANVAS_H;
      labelCtx = labelCanvas.getContext('2d');
      labelTexture = new THREE.CanvasTexture(labelCanvas);
      if (THREE.SRGBColorSpace) labelTexture.colorSpace = THREE.SRGBColorSpace;
      label = new THREE.Sprite(new THREE.SpriteMaterial({
        map: labelTexture, transparent: true, depthTest: false, depthWrite: false
      }));
      // Anchor bottom-center of sprite at (0, 0, 0) so the arrow tip sits on the landmark point
      if (label.center && typeof label.center.set === 'function') label.center.set(0.5, 0);
      label.scale.set(LABEL_WIDTH, LABEL_HEIGHT, 1);
      label.position.set(0, 0, 0);
      label.renderOrder = 10;
      node.add(label);
    }

    node.visible = false;
    const pin = { node, label, labelCanvas, labelCtx, labelTexture,
      item: null, world: null, grounded: false };
    if (label) label.userData.pin = pin;
    return pin;
  }

  function applySelection() {
    for (const pin of pins) {
      const selected = Boolean(pin.item && selectedId != null && String(pin.item.id) === String(selectedId));
      drawLabel(pin, selected);
    }
  }

  function refreshPositions() {
    for (const pin of pins) {
      if (!pin.item) continue;
      pin.world = worldFromLatLon(pin.item.lat, pin.item.lon);
      pin.grounded = false;
    }
  }

  function pick(clientX, clientY) {
    if (!initialized() || !game || !game.isPlaying || game.screenPaused) return;
    const canvas = game.renderer && game.renderer.domElement;
    if (!canvas || !raycaster) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, game.camera);
    const hits = raycaster.intersectObjects(pickTargets, false);
    const hit = hits.find((h) => h.object.userData.pin && h.object.userData.pin.node.visible);
    if (!hit) return;
    const pin = hit.object.userData.pin;
    if (pin && pin.item && typeof game.showLandmarkDetail === 'function') {
      game.showLandmarkDetail(pin.item);
    }
  }

  function initialized() {
    return Boolean(group);
  }

  function bindPicking() {
    const canvas = game.renderer && game.renderer.domElement;
    if (!canvas || canvas.__landmarkPinPicking) return;
    canvas.__landmarkPinPicking = true;

    canvas.addEventListener('pointerdown', (event) => {
      activePointers++;
      if (activePointers > 1 || event.button !== 0) {
        press = null;
        return;
      }
      press = { id: event.pointerId, x: event.clientX, y: event.clientY, at: performance.now() };
    });

    window.addEventListener('pointerup', (event) => {
      activePointers = Math.max(0, activePointers - 1);
      if (!press || event.pointerId !== press.id || activePointers > 0) {
        press = null;
        return;
      }
      const moved = Math.hypot(event.clientX - press.x, event.clientY - press.y);
      const elapsed = performance.now() - press.at;
      press = null;
      if (moved <= 6 && elapsed <= 700) pick(event.clientX, event.clientY);
    });

    window.addEventListener('pointercancel', () => {
      activePointers = 0;
      press = null;
    });
  }

  function init(instance) {
    if (initialized() || !hasThree || !instance || !instance.scene) return;
    game = instance;
    group = new THREE.Group();
    group.name = 'LandmarkPins';
    for (let i = 0; i < MAX_PINS; i++) {
      const pin = createPin();
      group.add(pin.node);
      pins.push(pin);
      if (pin.label) pickTargets.push(pin.label);
    }
    game.scene.add(group);
    anchorKey = anchorSignature();
    bindPicking();
  }

  function setItems(items) {
    if (!initialized()) return;
    const list = Array.isArray(items) ? items.slice(0, MAX_PINS) : [];
    for (let i = 0; i < pins.length; i++) {
      const pin = pins[i];
      pin.item = list[i] || null;
      pin.grounded = false;
      pin.node.visible = Boolean(pin.item && worldFromLatLon(pin.item.lat, pin.item.lon));
    }
    refreshPositions();
    applySelection();
  }

  function select(id) {
    selectedId = id == null ? null : String(id);
    if (initialized()) applySelection();
  }

  function clear() {
    if (!initialized()) return;
    for (const pin of pins) {
      pin.item = null;
      pin.world = null;
      pin.grounded = false;
      pin.node.visible = false;
    }
    selectedId = null;
    applySelection();
  }

  function update() {
    if (!initialized() || !game || !game.camera) return;
    const camera = game.camera.position;
    const origin = game.renderOrigin || { x: 0, y: 0, z: 0 };
    const provider = game.terrainProvider;
    const fallbackY = Number.isFinite(game.groundY) ? game.groundY : 0;
    let anyVisible = false;

    if (anchorSignature() !== anchorKey) {
      anchorKey = anchorSignature();
      refreshPositions();
    }

    for (const pin of pins) {
      if (!pin.item || !pin.world) {
        pin.node.visible = false;
        continue;
      }
      if (!pin.grounded) {
        let height = fallbackY;
        if (provider && typeof provider.isReady === 'function' && provider.isReady(pin.world.x, pin.world.z)
            && typeof provider.getHeight === 'function') {
          height = provider.getHeight(pin.world.x, pin.world.z);
          pin.grounded = true;
        } else if (!provider) {
          pin.grounded = true;
        }
        pin.node.position.set(pin.world.x, height, pin.world.z);
      }

      const dx = pin.world.x - origin.x - camera.x;
      const dy = pin.node.position.y - origin.y - camera.y;
      const dz = pin.world.z - origin.z - camera.z;
      const distance = Math.hypot(dx, dy, dz);
      pin.node.visible = distance > 25 && distance < MAX_RANGE_M;
      if (pin.node.visible) {
        anyVisible = true;
        pin.node.scale.setScalar(Math.max(2, Math.min(100, distance / SCALE_REF_M)));
      }
    }
    group.visible = Boolean(game.isPlaying && !game.screenPaused && anyVisible);
  }

  const api = { init, setItems, select, clear, update };
  root.LandmarkPins = api;
})(typeof window !== 'undefined' ? window : globalThis);
