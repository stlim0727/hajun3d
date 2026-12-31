/**
 * Sky Jet Explorer 3D - Contrails, Touchdown Smokes, Vapor Particles, Airframe Debris & Damage Physics
 * Subsystem: effects (22 methods)
 */

(function() {
  'use strict';

  const DEFAULT_SPEED_EFFECT_INTENSITY = 0.35;
  const SPEED_EFFECT_STORAGE_KEY = 'hajun3d_speed_effect_intensity';
  let proxForwardVec = null;
  let proxRightVec = null;
  const crashSiteRuntime = new WeakMap();

  function clearCrashSiteRuntime(game) {
    const rt = crashSiteRuntime.get(game);
    if (rt?.resultTimer) clearTimeout(rt.resultTimer);
    crashSiteRuntime.delete(game);
    if (game.cameraState) {
      game.cameraState.crashOverviewActive = false;
      game.cameraState.crashElapsed = 0;
    }
    if (typeof document !== 'undefined') {
      document.body?.classList?.remove('crash-overview-mode');
      document.getElementById('crash-report-reopen-btn')?.classList?.add('hidden');
    }
  }

  function beginCrashSiteOverview(game, isWater, modalPayload) {
    clearCrashSiteRuntime(game);
    if (typeof document !== 'undefined') {
      document.body?.classList?.add('crash-overview-mode');
    }
    const pos = game.planeGroup.position.clone();
    const minY = Number.isFinite(game._lastCrashGroundY)
      ? game._lastCrashGroundY + 0.5
      : (isWater ? 0.5 : -Infinity);
    if (pos.y < minY) pos.y = minY;
    const rt = { pos, isWater, elapsed: 0, acc: 0, resultTimer: null };
    rt.resultTimer = setTimeout(() => {
      rt.resultTimer = null;
      if (!game.isDestroyed) return;
      game.showLobbyResult({ ...modalPayload, crashReport: true });
    }, 3200);
    crashSiteRuntime.set(game, rt);
    game.updateCameraFromPhysics?.(0, 0.016);
  }

  function isCompactCrashAircraft(game) {
    const reg = game.aircraftRegistry || globalThis.DEFAULT_AIRCRAFT_REGISTRY;
    const caps = reg?.get?.(game.currentPlaneType)?.capabilities;
    return Boolean(caps?.isHelicopter || caps?.isVintage || game.isHelicopterPlane?.(game.currentPlaneType));
  }

  function emitCrashPlumeSprite(game, pos, kind, cfg, spread, vyBase, vyRange) {
    const sprite = game.createSoftParticleSprite?.(kind, cfg);
    if (!sprite) return;
    sprite.position.set(
      pos.x + (Math.random() - 0.5) * spread,
      pos.y + (kind === 'fire' ? 0.8 : 1.0),
      pos.z + (Math.random() - 0.5) * spread
    );
    sprite.velocity = new THREE.Vector3(
      (Math.random() - 0.5) * 1.4,
      vyBase + Math.random() * vyRange,
      (Math.random() - 0.5) * 1.4
    );
    game.particles.push(sprite);
    game.scene.add(sprite);
  }

  function updateCrashSiteEffects(game, dt) {
    const rt = crashSiteRuntime.get(game);
    if (!game.isDestroyed || !rt || !game.scene || !Array.isArray(game.particles)) return;
    const safeDt = Math.max(0, Math.min(0.1, dt || 0.016));
    rt.elapsed += safeDt;
    if (rt.elapsed > 20.0) return;
    rt.acc += safeDt;
    if (rt.acc < (rt.isWater ? 0.18 : 0.11)) return;
    rt.acc = 0;
    if (game.particles.length > 180) return;

    const compact = isCompactCrashAircraft(game);
    const spread = compact ? 3.5 : 8.5;
    const scaleMul = compact ? 0.65 : 1.0;

    if (rt.isWater) {
      emitCrashPlumeSprite(game, rt.pos, 'smoke', {
        color: 0xe0f2fe, opacity: 0.48, scale: (7 + Math.random() * 6) * scaleMul, growRate: 2.2, life: 1.2 + Math.random() * 0.5
      }, spread * 1.4, 1.4, 1.6);
      return;
    }

    const smokeColors = [0x0f172a, 0x1e293b, 0x334155];
    emitCrashPlumeSprite(game, rt.pos, 'smoke', {
      color: smokeColors[Math.floor(Math.random() * smokeColors.length)],
      opacity: 0.68, scale: (9 + Math.random() * 8) * scaleMul, growRate: 2.8, life: 1.7 + Math.random() * 0.8
    }, spread, 3.8, 3.2);

    if (rt.elapsed < 12.0 && Math.random() < 0.72) {
      const fireColors = [0xfbbf24, 0xf97316, 0xef4444];
      emitCrashPlumeSprite(game, rt.pos, 'fire', {
        color: fireColors[Math.floor(Math.random() * fireColors.length)],
        opacity: 0.82, scale: (5.5 + Math.random() * 4.5) * scaleMul, growRate: 1.6, life: 0.55 + Math.random() * 0.35
      }, spread * 0.7, 2.2, 2.4);
    }
  }

  function resolveEffectSurface(game, x, z, opts) {
    if (globalThis.GroundSurface?.resolveSurface) {
      return globalThis.GroundSurface.resolveSurface(game, x, z, opts);
    }
    const tileCache = game?._geoTilesSurfaceCache;
    const planeY = game?.planeGroup?.position?.y ?? Infinity;
    const tileUsable = Boolean(
      tileCache?.valid && Number.isFinite(tileCache.surfaceY)
      && Math.hypot(x - tileCache.x, z - tileCache.z) <= 80
      && !(game?.getGeoTilesFlattenFactor?.(x, z) > 0.05)
      && !(tileCache.isBelowSurface && tileCache.surfaceY > planeY + 6.0)
    );
    const tp = game?.terrainProvider;
    const providerReady = Boolean(tp?.isReady?.(x, z));
    const providerWater = providerReady && Boolean(tp.isWater?.(x, z));
    if (tileUsable) {
      return { worldY: tileCache.surfaceY, isWater: Boolean(providerWater && tileCache.surfaceY <= 4.0) };
    }
    if (providerReady) {
      const simH = tp.getHeight?.(x, z);
      if (providerWater) return { worldY: Number.isFinite(simH) ? Math.min(-1.5, simH) : -1.5, isWater: true };
      if (Number.isFinite(simH)) {
        const bias = Number.isFinite(tileCache?.demBias) ? tileCache.demBias : 0;
        return { worldY: 2.12 + simH + bias, isWater: false };
      }
    }
    if (opts?.fallbackMode === 'none') return null;
    if (x >= -700 && x <= 700 && z >= -2200 && z <= 2200) return { worldY: 2.0, isWater: false };
    if (z <= -42800 && z >= -47200 && x >= -700 && x <= 700) return { worldY: 2.0, isWater: false };
    if (z <= -28000 && x >= -25000 && x <= 25000) return { worldY: 0.0, isWater: false };
    return { worldY: -1.5, isWater: true };
  }

  Object.assign(AirplaneGame.prototype, {
  // 공용 소프트 연기·화염 텍스처 (1회 생성 캐시, Zero-GC)
  getSoftSmokeTexture() {
    if (this._softSmokeTex !== undefined) return this._softSmokeTex;
    if (typeof document === 'undefined' || typeof THREE === 'undefined' || typeof THREE.CanvasTexture !== 'function') {
      this._softSmokeTex = null;
      return null;
    }
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      this._softSmokeTex = null;
      return null;
    }
    ctx.clearRect(0, 0, size, size);
    // 여러 겹의 방사형 퍼프를 중첩해 부드럽고 불규칙한 실제 연기 실루엣 생성
    const puffs = [
      { x: 64, y: 64, r: 44, a: 0.42 },
      { x: 46, y: 58, r: 34, a: 0.34 },
      { x: 82, y: 60, r: 32, a: 0.32 },
      { x: 58, y: 46, r: 30, a: 0.28 },
      { x: 70, y: 78, r: 30, a: 0.26 },
      { x: 48, y: 76, r: 24, a: 0.22 },
      { x: 80, y: 74, r: 24, a: 0.22 }
    ];
    for (let i = 0; i < puffs.length; i++) {
      const pf = puffs[i];
      const g = ctx.createRadialGradient(pf.x, pf.y, pf.r * 0.08, pf.x, pf.y, pf.r);
      g.addColorStop(0.0, `rgba(255, 255, 255, ${pf.a})`);
      g.addColorStop(0.55, `rgba(235, 238, 244, ${pf.a * 0.55})`);
      g.addColorStop(1.0, 'rgba(220, 224, 232, 0.0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(pf.x, pf.y, pf.r, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    this._softSmokeTex = tex;
    return tex;
  },

  getSoftFireTexture() {
    if (this._softFireTex !== undefined) return this._softFireTex;
    if (typeof document === 'undefined' || typeof THREE === 'undefined' || typeof THREE.CanvasTexture !== 'function') {
      this._softFireTex = null;
      return null;
    }
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      this._softFireTex = null;
      return null;
    }
    ctx.clearRect(0, 0, size, size);
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 58);
    g.addColorStop(0.0, 'rgba(255, 250, 220, 0.95)');
    g.addColorStop(0.28, 'rgba(255, 190, 70, 0.85)');
    g.addColorStop(0.58, 'rgba(239, 68, 68, 0.52)');
    g.addColorStop(1.0, 'rgba(153, 27, 27, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(64, 64, 58, 0, Math.PI * 2);
    ctx.fill();
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    this._softFireTex = tex;
    return tex;
  },

  createSoftParticleSprite(kind, options = {}) {
    if (typeof THREE === 'undefined' || typeof THREE.Sprite !== 'function' || typeof THREE.SpriteMaterial !== 'function') {
      return null;
    }
    const isFire = kind === 'fire';
    const tex = isFire ? this.getSoftFireTexture() : this.getSoftSmokeTexture();
    const color = options.color !== undefined ? options.color : (isFire ? 0xff7b29 : 0x334155);
    const baseOpacity = options.opacity !== undefined ? options.opacity : (isFire ? 0.88 : 0.65);
    const mat = new THREE.SpriteMaterial({
      map: tex || undefined,
      color,
      transparent: true,
      opacity: baseOpacity,
      depthWrite: false,
      blending: (isFire && THREE.AdditiveBlending !== undefined) ? THREE.AdditiveBlending : THREE.NormalBlending
    });
    if (mat.rotation !== undefined) mat.rotation = Math.random() * Math.PI * 2;
    const sprite = new THREE.Sprite(mat);
    const baseScale = options.scale !== undefined ? options.scale : (isFire ? 2.8 : 3.2);
    sprite.scale.set(baseScale, baseScale, 1);
    sprite.isSoftSmoke = !isFire;
    sprite.isSoftFire = isFire;
    sprite.baseScale = baseScale;
    sprite.growRate = options.growRate !== undefined ? options.growRate : (isFire ? 1.6 : 2.8);
    sprite.baseOpacity = baseOpacity;
    sprite.spinSpeed = (Math.random() - 0.5) * (isFire ? 2.2 : 1.1);
    sprite.maxLife = options.life !== undefined ? options.life : (isFire ? 0.45 : 1.0);
    sprite.life = sprite.maxLife;
    sprite.disposeMaterial = true;
    return sprite;
  },

  // AI 항공기 굵고 웅장한 선명한 제트 비행운 파티클 (하늘에 뚜렷이 남음)
  createContrailParticle(pos, quat, sideOffset = 0) {
    if (!this.scene) return;
    const p = this.createSoftParticleSprite('smoke', {
      color: 0xffffff,
      opacity: 0.48,
      scale: 9.5,
      growRate: 2.2,
      life: 1.0
    });
    if (!p) return;
    const offset = new THREE.Vector3(sideOffset, 0, 16).applyQuaternion(quat);
    p.position.copy(pos).add(offset);
    p.isContrail = true;
    this.scene.add(p);
    this.particles.push(p);
  },

  // 활주로 착륙 타이어 백색 접지 연기
  createTouchdownSmoke(pos) {
    if (!this.scene) return;
    for (let i = 0; i < 14; i++) {
      const p = this.createSoftParticleSprite('smoke', {
        color: 0xf1f5f9,
        opacity: 0.58,
        scale: 3.4 + Math.random() * 2.8,
        growRate: 2.6,
        life: 0.9 + Math.random() * 0.35
      });
      if (!p) continue;
      p.position.set(
        pos.x + (Math.random() - 0.5) * 8,
        pos.y + 0.8 + Math.random() * 1.5,
        pos.z + (Math.random() - 0.5) * 14
      );
      p.velocity = new THREE.Vector3(
        (Math.random() - 0.5) * 3,
        1.5 + Math.random() * 2.5,
        (Math.random() - 0.5) * 3
      );
      this.scene.add(p);
      this.particles.push(p);
    }
  },

  registerObstacle(mesh, name, offset = new THREE.Vector3(0, 0, 0)) {
    mesh.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(mesh);
    box.translate(offset);
    this.obstacles.push({ box, name, mesh });
  },

  // ----------------------------------------------------------------
  // 속도감 시각 효과 (High-Speed Streamlines & Wingtip Trails)
  // ----------------------------------------------------------------
  loadSpeedEffectIntensity() {
    try {
      if (typeof localStorage !== 'undefined') {
        const saved = localStorage.getItem(SPEED_EFFECT_STORAGE_KEY);
        if (saved !== null && saved !== '') {
          const parsed = parseFloat(saved);
          if (Number.isFinite(parsed)) {
            return Math.min(1.0, Math.max(0.0, parsed));
          }
        }
      }
    } catch (_) {
      // ignore storage errors in restricted environments
    }
    return DEFAULT_SPEED_EFFECT_INTENSITY;
  },

  setSpeedEffectIntensity(value, options = {}) {
    const num = Number(value);
    const clamped = Number.isFinite(num) ? Math.min(1.0, Math.max(0.0, num)) : DEFAULT_SPEED_EFFECT_INTENSITY;
    this.speedEffectIntensity = clamped;

    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SPEED_EFFECT_STORAGE_KEY, clamped.toFixed(2));
      }
    } catch (_) {
      // ignore storage errors in restricted environments
    }

    if (clamped <= 0.005 && this.speedVignetteEl) {
      this.speedVignetteEl.style.opacity = '0';
    }

    if (typeof this.updateSpeedEffectUI === 'function') {
      this.updateSpeedEffectUI();
    }

    if (options.announce && typeof this.showPopup === 'function') {
      const pct = Math.round(clamped * 100);
      this.showPopup(pct === 0
        ? '💨 속도감 이펙트: 끄기 (0%)'
        : `💨 속도감 이펙트 강도: ${pct}%`);
    }
  },

  initSpeedEffects() {
    this.speedEffectIntensity = this.loadSpeedEffectIntensity();

    this.speedVignetteEl = document.getElementById('speed-vignette');
    if (typeof this.updateSpeedEffectUI === 'function') {
      this.updateSpeedEffectUI();
    }

    this.initProximityEffects();
  },

  /**
   * Returns local surface elevation and whether the aircraft is over water.
   */
  getSurfaceUnderPlane(x, z) {
    const resolved = resolveEffectSurface(this, x, z, {
      ignoreCustomHook: true,
      fallbackMode: 'legacy-world',
    });
    return { surfaceY: resolved.worldY, isWater: resolved.isWater };
  },

  initProximityEffects() {
    if (
      !this.scene ||
      typeof THREE === 'undefined' ||
      typeof THREE.PlaneGeometry !== 'function' ||
      typeof THREE.IcosahedronGeometry !== 'function' ||
      typeof THREE.MeshBasicMaterial !== 'function' ||
      typeof THREE.Mesh !== 'function'
    ) {
      return;
    }

    // 1. 저고도 지면/수면 근접 투영 그림자 (Contact / Proximity Shadow)
    let shadowTex = null;
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 128;
      const ctx = canvas.getContext && canvas.getContext('2d');
      if (ctx) {
        const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
        grad.addColorStop(0.0, 'rgba(0, 0, 0, 0.72)');
        grad.addColorStop(0.45, 'rgba(0, 0, 0, 0.36)');
        grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 128, 128);
        shadowTex = new THREE.CanvasTexture(canvas);
      }
    }

    const shadowGeo = new THREE.PlaneGeometry(1, 1);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      map: shadowTex,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    });
    this.proximityShadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    this.proximityShadowMesh.rotation.x = -Math.PI / 2;
    this.proximityShadowMesh.visible = false;
    this.proximityShadowMesh.renderOrder = 1;
    this.scene.add(this.proximityShadowMesh);

    // 2. 저고도 수면 다운워시 & 동심원 물결 파문 링 (Multi-Crest Concentric Water Ripple Texture)
    let ringTex = null;
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const rCanvas = document.createElement('canvas');
      rCanvas.width = 128;
      rCanvas.height = 128;
      const rCtx = rCanvas.getContext && rCanvas.getContext('2d');
      if (rCtx) {
        const rGrad = rCtx.createRadialGradient(64, 64, 14, 64, 64, 63);
        rGrad.addColorStop(0.0, 'rgba(224, 242, 254, 0.0)');
        rGrad.addColorStop(0.28, 'rgba(186, 230, 253, 0.22)');
        rGrad.addColorStop(0.42, 'rgba(14, 165, 233, 0.05)');
        rGrad.addColorStop(0.58, 'rgba(224, 242, 254, 0.45)');
        rGrad.addColorStop(0.70, 'rgba(14, 165, 233, 0.08)');
        rGrad.addColorStop(0.84, 'rgba(255, 255, 255, 0.72)');
        rGrad.addColorStop(0.94, 'rgba(186, 230, 253, 0.28)');
        rGrad.addColorStop(1.0, 'rgba(224, 242, 254, 0.0)');
        rCtx.fillStyle = rGrad;
        rCtx.fillRect(0, 0, 128, 128);
        ringTex = new THREE.CanvasTexture(rCanvas);
      }
    }

    const wakeMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      map: ringTex,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.waterWakeRingMesh = new THREE.Mesh(shadowGeo, wakeMat);
    this.waterWakeRingMesh.rotation.x = -Math.PI / 2;
    this.waterWakeRingMesh.visible = false;
    this.waterWakeRingMesh.renderOrder = 2;
    this.scene.add(this.waterWakeRingMesh);

    // 2-B. 켈빈 V자형 함수파 및 활주 포말 항적 (Kelvin V-Bow Wave & Stepped-Hull Foam Wake)
    let bowWakeTex = null;
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const wCanvas = document.createElement('canvas');
      wCanvas.width = 128;
      wCanvas.height = 128;
      const wCtx = wCanvas.getContext && wCanvas.getContext('2d');
      if (wCtx) {
        const coreGrad = wCtx.createRadialGradient(64, 54, 4, 64, 64, 58);
        coreGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.65)');
        coreGrad.addColorStop(0.35, 'rgba(224, 242, 254, 0.35)');
        coreGrad.addColorStop(0.75, 'rgba(186, 230, 253, 0.10)');
        coreGrad.addColorStop(1.0, 'rgba(186, 230, 253, 0.0)');
        wCtx.fillStyle = coreGrad;
        wCtx.fillRect(0, 0, 128, 128);

        wCtx.lineCap = 'round';
        // 주 V자 함수파(Outer Kelvin Bow Wave Arms) + 2차 내부 파랑(Feathered Wavelets)
        const wakeArms = [
          { tipY: 14, endX: 12, endY: 118, ctrlX: 34, ctrlY: 56, width: 5.5, color: 'rgba(255, 255, 255, 0.78)' },
          { tipY: 18, endX: 24, endY: 118, ctrlX: 44, ctrlY: 62, width: 3.5, color: 'rgba(224, 242, 254, 0.55)' },
          { tipY: 26, endX: 36, endY: 116, ctrlX: 52, ctrlY: 70, width: 2.4, color: 'rgba(186, 230, 253, 0.40)' }
        ];
        for (let i = 0; i < wakeArms.length; i++) {
          const arm = wakeArms[i];
          wCtx.strokeStyle = arm.color;
          wCtx.lineWidth = arm.width;
          // 좌현 함수파
          wCtx.beginPath();
          wCtx.lineTo(64, arm.tipY);
          wCtx.bezierCurveTo(arm.ctrlX, arm.ctrlY, arm.endX + 10, arm.endY - 18, arm.endX, arm.endY);
          wCtx.stroke();
          // 우현 함수파
          const rCtrlX = 128 - arm.ctrlX;
          const rEndX = 128 - arm.endX;
          wCtx.beginPath();
          wCtx.lineTo(64, arm.tipY);
          wCtx.bezierCurveTo(rCtrlX, arm.ctrlY, rEndX - 10, arm.endY - 18, rEndX, arm.endY);
          wCtx.stroke();
        }

        // 중앙 선체 스텝 후류 포말(Turbulent Centerline Foam Trail)
        const trailGrad = wCtx.createLinearGradient(64, 18, 64, 124);
        trailGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.72)');
        trailGrad.addColorStop(0.5, 'rgba(224, 242, 254, 0.42)');
        trailGrad.addColorStop(1.0, 'rgba(186, 230, 253, 0.0)');
        wCtx.strokeStyle = trailGrad;
        wCtx.lineWidth = 10;
        wCtx.beginPath();
        wCtx.lineTo(64, 20);
        wCtx.lineTo(64, 122);
        wCtx.stroke();

        bowWakeTex = new THREE.CanvasTexture(wCanvas);
      }
    }

    const bowWakeMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      map: bowWakeTex,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.waterBowWakeMesh = new THREE.Mesh(shadowGeo, bowWakeMat);
    this.waterBowWakeMesh.rotation.x = -Math.PI / 2;
    this.waterBowWakeMesh.visible = false;
    this.waterBowWakeMesh.renderOrder = 3;
    this.scene.add(this.waterBowWakeMesh);

    // 2-C. Zero-GC 확산 동심원 물결 풀 (Expanding Concentric Water Ripple Pool, 16개 재사용)
    const ripplePoolSize = 16;
    this.waterRipplePool = [];
    this._waterRippleCursor = 0;
    this._waterRippleSpawnAccum = 0;
    for (let i = 0; i < ripplePoolSize; i++) {
      const rMat = new THREE.MeshBasicMaterial({
        color: 0xe0f2fe,
        map: ringTex,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const rMesh = new THREE.Mesh(shadowGeo, rMat);
      rMesh.rotation.x = -Math.PI / 2;
      rMesh.visible = false;
      rMesh.renderOrder = 2;
      this.scene.add(rMesh);
      this.waterRipplePool.push({
        mesh: rMesh,
        mat: rMat,
        active: false,
        life: 0,
        maxLife: 1.35,
        baseScale: 12,
        growRate: 28,
        maxOpacity: 0.62,
        aspect: 1.3
      });
    }

    // 3. Zero-GC 수면 물보라 파티클 풀 (36개 고정 재사용)
    const poolSize = 36;
    const puffGeo = new THREE.IcosahedronGeometry(1.0, 0);
    this.proximityParticlePool = [];
    this._proximityPoolCursor = 0;
    this._proximitySpawnAccum = 0;

    for (let i = 0; i < poolSize; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xe0f2fe,
        transparent: true,
        opacity: 0.0,
        depthWrite: false
      });
      const mesh = new THREE.Mesh(puffGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.proximityParticlePool.push({
        mesh,
        mat,
        active: false,
        life: 0,
        maxLife: 1,
        vx: 0,
        vy: 0,
        vz: 0,
        baseScale: 1,
        growRate: 1,
        maxOpacity: 0.5
      });
    }
  },

  spawnWaterRippleRing(x, z, surfaceY, opts = {}) {
    const pool = this.waterRipplePool;
    if (!pool || pool.length === 0) return;

    const r = pool[this._waterRippleCursor];
    this._waterRippleCursor = (this._waterRippleCursor + 1) % pool.length;

    r.active = true;
    r.maxLife = opts.maxLife ?? 1.35;
    r.life = r.maxLife;
    r.baseScale = opts.baseScale ?? 12;
    r.growRate = opts.growRate ?? 28;
    r.maxOpacity = opts.maxOpacity ?? 0.62;
    r.aspect = opts.aspect ?? 1.3;

    r.mesh.position.set(x, surfaceY + 0.11, z);
    r.mesh.rotation.z = opts.heading || 0;
    r.mesh.scale.set(r.baseScale, r.baseScale * r.aspect, 1);
    r.mat.opacity = r.maxOpacity * 0.35;
    r.mesh.visible = true;
  },

  triggerWaterTouchdownSplash(sinkRate = 2.0) {
    if (!this.planeGroup) return;
    const pos = this.planeGroup.position;
    const { surfaceY, isWater } = this.getSurfaceUnderPlane(pos.x, pos.z);
    if (!isWater) return;

    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.planeGroup.quaternion);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.planeGroup.quaternion);
    const heading = typeof this.yaw === 'number'
      ? this.yaw
      : (this.planeGroup.rotation ? this.planeGroup.rotation.y : Math.atan2(-forward.x, -forward.z));
    const impactSeverity = Math.min(1.5, Math.max(0.6, Math.abs(sinkRate || 2.0) / 2.6));

    // 착수 순간 4중 동심원 충격 파문 생성
    for (let i = 0; i < 4; i++) {
      const aft = -3 + i * 4.5;
      this.spawnWaterRippleRing(
        pos.x - forward.x * aft,
        pos.z - forward.z * aft,
        surfaceY,
        {
          heading,
          baseScale: 10 + i * 5.5,
          growRate: (26 + i * 8) * impactSeverity,
          maxLife: 1.25 + i * 0.28,
          maxOpacity: Math.min(0.85, (0.72 - i * 0.1) * impactSeverity),
          aspect: 1.35
        }
      );
    }

    // 선체 차인 양옆으로 솟구치는 대형 착수 물보라 커튼 (최대 12개)
    const pool = this.proximityParticlePool;
    if (!pool || pool.length === 0) return;
    const burstCount = Math.min(12, pool.length);
    for (let i = 0; i < burstCount; i++) {
      const p = pool[this._proximityPoolCursor];
      this._proximityPoolCursor = (this._proximityPoolCursor + 1) % pool.length;

      const sideSign = i % 2 === 0 ? -1 : 1;
      const sideOffset = sideSign * (2.4 + Math.random() * 3.4);
      const foreAft = (Math.random() - 0.35) * 10.0;
      p.active = true;
      p.maxLife = 0.7 + Math.random() * 0.45;
      p.life = p.maxLife;
      p.baseScale = 1.8 + impactSeverity * 1.4;
      p.growRate = 11.0;
      p.maxOpacity = Math.min(0.82, 0.65 * impactSeverity);

      p.mat.color.setHex(i % 3 === 0 ? 0xffffff : 0xe0f2fe);
      p.mesh.position.set(
        pos.x + right.x * sideOffset - forward.x * foreAft,
        surfaceY + 0.4 + Math.random() * 0.5,
        pos.z + right.z * sideOffset - forward.z * foreAft
      );
      p.vx = right.x * sideSign * (7.5 + Math.random() * 6.5) - forward.x * (3.0 + Math.random() * 5.0);
      p.vy = (5.0 + Math.random() * 4.8) * impactSeverity;
      p.vz = right.z * sideSign * (7.5 + Math.random() * 6.5) - forward.z * (3.0 + Math.random() * 5.0);
      p.mesh.scale.setScalar(p.baseScale);
      p.mat.opacity = p.maxOpacity;
      p.mesh.visible = true;
    }
  },

  updateProximitySurfaceEffects(dt, currentKmh) {
    if (!this.planeGroup) return;

    const pos = this.planeGroup.position;
    const { surfaceY, isWater } = this.getSurfaceUnderPlane(pos.x, pos.z);
    const isHeli = typeof this.isHelicopterPlane === 'function' && this.isHelicopterPlane(this.currentPlaneType);
    const heliSkidOffset = Math.abs(this._helicopterConfig?.model?.skidBottomY ?? 1.378);
    const gearOffset = isHeli ? heliSkidOffset : Math.max(1.5, (this.groundY || 6.84) - 2.0);
    const clearance = Math.max(0, pos.y - surfaceY - gearOffset);
    this._surfaceClearance = clearance;
    this._isOverWaterSurface = isWater;

    const onWaterSurface = isWater && (
      Boolean(this.isOnGround) ||
      Boolean(this._flight3dCore?.telemetry?.onWater) ||
      pos.y <= surfaceY + 2.4
    );
    const forward = (proxForwardVec || (proxForwardVec = new THREE.Vector3())).set(0, 0, -1).applyQuaternion(this.planeGroup.quaternion);
    const right = (proxRightVec || (proxRightVec = new THREE.Vector3())).set(1, 0, 0).applyQuaternion(this.planeGroup.quaternion);
    const heading = typeof this.yaw === 'number'
      ? this.yaw
      : (this.planeGroup.rotation ? this.planeGroup.rotation.y : Math.atan2(-forward.x, -forward.z));

    // 1. 근접 투영 그림자 업데이트
    // - 수면 초저고도: 부드러운 수면 투영 그림자 유지
    // - 헬리콥터 육상/3D 타일 저고도: 태양 방향 그림자(고해상도 섀도우 맵)와 함께 직하방 로터/접지 기준 그림자를 투영해 하강 중 지면 높이를 명확히 인지할 수 있도록 유지
    // - 고정익 육상/활주로: 정밀 2048 섀도우 맵의 선명한 실루엣을 위해 원형 블러 메쉬 숨김
    if (this.proximityShadowMesh) {
      if (isWater && clearance < 180) {
        const prox = 1.0 - clearance / 180;
        const registry = this.aircraftRegistry || (typeof globalThis !== 'undefined' ? globalThis.DEFAULT_AIRCRAFT_REGISTRY : null);
        const descriptor = registry ? registry.get(this.currentPlaneType) : null;
        const span = descriptor?.geometry?.waterShadowSpanM ?? (isHeli ? 9.5 : 34);
        const spread = span * (0.85 + (clearance / 180) * 1.45);
        this.proximityShadowMesh.visible = true;
        this.proximityShadowMesh.position.set(pos.x, surfaceY + 0.08, pos.z);
        this.proximityShadowMesh.scale.set(spread, spread * 1.15, 1);
        this.proximityShadowMesh.material.opacity = 0.38 * Math.pow(prox, 1.35);
      } else if (isHeli && !isWater && this.timeOfDay !== 'night' && clearance < 120) {
        const maxAlt = 120;
        const prox = 1.0 - clearance / maxAlt;
        const baseSpan = 7.8;
        const spread = baseSpan * (0.95 + (clearance / maxAlt) * 1.15);
        const shadowY = (!this._geoTilesSurfaceCache?.valid && surfaceY === 2.0)
          ? 2.20
          : (surfaceY + 0.14);
        this.proximityShadowMesh.visible = true;
        this.proximityShadowMesh.position.set(pos.x, shadowY, pos.z);
        this.proximityShadowMesh.scale.set(spread, spread * 1.08, 1);
        this.proximityShadowMesh.material.opacity = 0.48 * Math.pow(prox, 1.15);
      } else {
        this.proximityShadowMesh.visible = false;
      }
    }

    // 2. 저고도 수면 다운워시 파문 링 (수면 위 28m 이하 60km/h 이상, 또는 수상 활주 12km/h 이상)
    if (this.waterWakeRingMesh) {
      if (isWater && ((clearance < 28 && currentKmh > 60) || (onWaterSurface && currentKmh > 12))) {
        const waterProx = onWaterSurface ? 1.0 : (1.0 - clearance / 28);
        const speedFactor = Math.min(1.0, currentKmh / 240);
        const pulse = 1.0 + Math.sin(performance.now() * 0.012) * 0.08;
        const ringScale = (20 + (1.0 - waterProx) * 18 + speedFactor * 8) * pulse;
        this.waterWakeRingMesh.visible = true;
        this.waterWakeRingMesh.position.set(pos.x, surfaceY + 0.12, pos.z);
        this.waterWakeRingMesh.scale.set(ringScale, ringScale * 1.55, 1);
        this.waterWakeRingMesh.rotation.z = heading;
        this.waterWakeRingMesh.material.opacity = Math.min(0.65, waterProx * (0.25 + speedFactor * 0.48));
      } else {
        this.waterWakeRingMesh.visible = false;
      }
    }

    // 2-B. 켈빈 V자형 함수파 및 활주 포말 항적 업데이트
    if (this.waterBowWakeMesh) {
      if (isWater && (onWaterSurface || clearance < 12) && currentKmh > 12) {
        const wakeProx = onWaterSurface ? 1.0 : (1.0 - clearance / 12);
        const speedFactor = Math.min(1.0, currentKmh / 180);
        const wakeWidth = 18 + speedFactor * 18;
        const wakeLength = 26 + speedFactor * 52;
        const aftOffset = 6.0 + speedFactor * 10.0;
        this.waterBowWakeMesh.visible = true;
        this.waterBowWakeMesh.position.set(
          pos.x - forward.x * aftOffset,
          surfaceY + 0.14,
          pos.z - forward.z * aftOffset
        );
        this.waterBowWakeMesh.scale.set(wakeWidth, wakeLength, 1);
        this.waterBowWakeMesh.rotation.z = heading;
        this.waterBowWakeMesh.material.opacity = Math.min(0.85, wakeProx * (0.28 + speedFactor * 0.57));
      } else {
        this.waterBowWakeMesh.visible = false;
      }
    }

    // 2-C. 확산 동심원 물결 스폰 & 업데이트 (Zero-GC)
    const ripplePool = this.waterRipplePool;
    if (ripplePool && ripplePool.length > 0) {
      if (isWater && (onWaterSurface || (clearance < 16 && currentKmh > 55))) {
        const rippleRate = onWaterSurface
          ? (currentKmh > 20 ? 4.5 + Math.min(6.5, currentKmh / 32) : 1.6)
          : 3.5 * (1.0 - clearance / 16);
        this._waterRippleSpawnAccum += dt * rippleRate;

        while (this._waterRippleSpawnAccum >= 1.0) {
          this._waterRippleSpawnAccum -= 1.0;
          const speedRatio = Math.min(1.0, currentKmh / 200);
          const aftDist = onWaterSurface ? (2.0 + speedRatio * 5.0) : 0.0;
          this.spawnWaterRippleRing(
            pos.x - forward.x * aftDist,
            pos.z - forward.z * aftDist,
            surfaceY,
            {
              heading,
              baseScale: onWaterSurface ? (11 + speedRatio * 5) : 16,
              growRate: onWaterSurface ? (22 + speedRatio * 24) : 26,
              maxLife: onWaterSurface ? (1.25 + (1.0 - speedRatio) * 0.45) : 0.95,
              maxOpacity: onWaterSurface ? (0.45 + speedRatio * 0.25) : 0.40 * (1.0 - clearance / 16),
              aspect: 1.2 + speedRatio * 0.35
            }
          );
        }
      }

      for (let i = 0; i < ripplePool.length; i++) {
        const r = ripplePool[i];
        if (!r.active) continue;
        r.life -= dt;
        if (r.life <= 0) {
          r.active = false;
          r.mesh.visible = false;
          continue;
        }
        const t = 1.0 - r.life / r.maxLife;
        const s = r.baseScale + t * r.growRate;
        r.mesh.scale.set(s, s * r.aspect, 1);
        r.mat.opacity = r.maxOpacity * Math.sin(t * Math.PI) * (1.0 - t * 0.45);
      }
    }

    // 3. 저고도 수면 물보라 / 선체 차인 스프레이 파티클 스폰 & 업데이트 (Zero-GC, 수면 위에서만 발생)
    const pool = this.proximityParticlePool;
    if (!pool || pool.length === 0) return;

    const maxSpawnClearance = 34;
    const shouldSpawn = isWater && ((onWaterSurface && currentKmh > 18) || (currentKmh > 65 && clearance < maxSpawnClearance));

    if (shouldSpawn) {
      const prox = onWaterSurface ? 1.0 : (1.0 - clearance / maxSpawnClearance);
      const speedNorm = onWaterSurface ? Math.min(1.2, Math.max(0.35, currentKmh / 150)) : Math.min(1.2, currentKmh / 220);
      const spawnRate = (onWaterSurface ? 56 : 42) * prox * speedNorm;
      this._proximitySpawnAccum += dt * spawnRate;

      while (this._proximitySpawnAccum >= 1.0) {
        this._proximitySpawnAccum -= 1.0;
        const p = pool[this._proximityPoolCursor];
        this._proximityPoolCursor = (this._proximityPoolCursor + 1) % pool.length;

        if (onWaterSurface) {
          const isFloatTip = Math.random() < 0.25;
          const sideSign = Math.random() < 0.5 ? -1 : 1;
          const side = sideSign * (isFloatTip ? (12.0 + Math.random() * 1.5) : (2.2 + Math.random() * 3.2));
          const backOffset = isFloatTip ? (Math.random() * 3.0) : (1.5 + Math.random() * 8.5);
          p.active = true;
          p.maxLife = 0.55 + Math.random() * 0.42;
          p.life = p.maxLife;
          p.baseScale = (isFloatTip ? 1.0 : 1.5) + speedNorm * 1.3;
          p.growRate = isFloatTip ? 6.5 : 10.5;
          p.maxOpacity = Math.min(0.80, (isFloatTip ? 0.48 : 0.68) * (0.45 + speedNorm * 0.55));

          p.mat.color.setHex(Math.random() > 0.35 ? 0xffffff : 0xe0f2fe);
          p.mesh.position.set(
            pos.x + right.x * side - forward.x * backOffset,
            surfaceY + 0.35 + Math.random() * 0.45,
            pos.z + right.z * side - forward.z * backOffset
          );
          const outSpeed = (isFloatTip ? 4.0 : 6.0) + Math.random() * 7.0 * speedNorm;
          const aftSpeed = 5.0 + Math.random() * 7.0;
          p.vx = right.x * sideSign * outSpeed - forward.x * aftSpeed;
          p.vy = (3.5 + Math.random() * 5.0) * (0.5 + 0.5 * speedNorm);
          p.vz = right.z * sideSign * outSpeed - forward.z * aftSpeed;
          p.mesh.scale.setScalar(p.baseScale);
          p.mat.opacity = p.maxOpacity;
          p.mesh.visible = true;
        } else {
          const side = (Math.random() - 0.5) * 26;
          const backOffset = 4 + Math.random() * 10;
          p.active = true;
          p.maxLife = 0.45 + Math.random() * 0.35;
          p.life = p.maxLife;
          p.baseScale = 1.4 + prox * 1.8;
          p.growRate = 9.5;
          p.maxOpacity = 0.58 * prox;

          p.mat.color.setHex(Math.random() > 0.35 ? 0xe0f2fe : 0xffffff);
          p.mesh.position.set(
            pos.x + right.x * side - forward.x * backOffset,
            surfaceY + 0.35 + Math.random() * 0.6,
            pos.z + right.z * side - forward.z * backOffset
          );
          p.vx = right.x * (side > 0 ? 1 : -1) * (4 + Math.random() * 6) - forward.x * (6 + Math.random() * 8);
          p.vy = 3.2 + prox * 3.5 + Math.random() * 2.0;
          p.vz = right.z * (side > 0 ? 1 : -1) * (4 + Math.random() * 6) - forward.z * (6 + Math.random() * 8);
          p.mesh.scale.setScalar(p.baseScale);
          p.mat.opacity = p.maxOpacity;
          p.mesh.visible = true;
        }
      }
    }

    for (let i = 0; i < pool.length; i++) {
      const p = pool[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      const t = 1.0 - p.life / p.maxLife;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.vy -= (isWater ? 7.5 : 4.5) * dt;
      if (isWater && p.mesh.position.y < surfaceY + 0.15) {
        p.mesh.position.y = surfaceY + 0.15;
        if (p.vy < 0) p.vy = 0;
      }
      const s = p.baseScale + t * p.growRate;
      p.mesh.scale.set(s, s * 0.65, s);
      p.mat.opacity = p.maxOpacity * (1.0 - t);
    }
  },

  updateSpeedEffects(dt, currentKmh) {
    const intensity = typeof this.speedEffectIntensity === 'number'
      ? Math.min(1.0, Math.max(0.0, this.speedEffectIntensity))
      : DEFAULT_SPEED_EFFECT_INTENSITY;

    // 1. 고속/고뱅크 윙팁 베이퍼 트레일 (연속 부드러운 리본 응축운)
    this.updateWingtipVaporTrails(dt, currentKmh);

    // 2. 화면 테두리 스피드 비네트 효과
    if (this.speedVignetteEl) {
      if (intensity > 0.01 && currentKmh > 420) {
        const vigOpacity = Math.min(0.85, (currentKmh - 420) / 400) * intensity;
        this.speedVignetteEl.style.opacity = vigOpacity.toFixed(2);
      } else {
        this.speedVignetteEl.style.opacity = '0';
      }
    }
    // 3. 바다 텍스처 미세 너울 애니메이션 (실제 이동에 의한 광학 흐름과 조화)
    if (this.oceanTexture) {
      this.oceanTexture.offset.y -= dt * 0.035;
    }
    if (this.oceanNormalTexture) {
      this.oceanNormalTexture.offset.x -= dt * 0.018;
      this.oceanNormalTexture.offset.y += dt * 0.01;
    }
  },

  _ensureWingtipVaporTrails() {
    if (this._wingtipTrails) return this._wingtipTrails;
    if (!this.scene || typeof THREE === 'undefined') return null;

    if (!this._wingtipVaporTex && typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 16;
      const ctx = canvas.getContext && canvas.getContext('2d');
      if (ctx) {
        const img = ctx.createImageData(64, 16);
        const data = img.data;
        for (let y = 0; y < 16; y++) {
          const v = y / 15;
          const cross = Math.pow(Math.sin(Math.PI * v), 2);
          for (let x = 0; x < 64; x++) {
            const u = x / 63;
            const headIn = Math.min(1.0, u / 0.08);
            const tailOut = Math.pow(1.0 - u, 1.6);
            const alpha = Math.round(255 * cross * headIn * tailOut);
            const idx = (y * 64 + x) * 4;
            data[idx] = 255;
            data[idx + 1] = 255;
            data[idx + 2] = 255;
            data[idx + 3] = alpha;
          }
        }
        ctx.putImageData(img, 0, 0);
        this._wingtipVaporTex = new THREE.CanvasTexture(canvas);
        this._wingtipVaporTex.wrapS = THREE.ClampToEdgeWrapping;
        this._wingtipVaporTex.wrapT = THREE.ClampToEdgeWrapping;
      }
    }

    const MAX_PTS = 40;
    const vertsPerTrail = MAX_PTS * 4; // 2 crossed ribbon strips * 2 vertices per sample
    const makeTrail = () => {
      const positions = new Float32Array(vertsPerTrail * 3);
      const uvs = new Float32Array(vertsPerTrail * 2);
      const indices = [];
      for (let strip = 0; strip < 2; strip++) {
        const offset = strip * MAX_PTS * 2;
        for (let i = 0; i < MAX_PTS - 1; i++) {
          const b = offset + i * 2;
          indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      const mat = new THREE.MeshBasicMaterial({
        color: 0xf8fafc,
        map: this._wingtipVaporTex || null,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.scene.add(mesh);
      const points = [];
      for (let i = 0; i < MAX_PTS; i++) {
        points.push({ x: 0, y: 0, z: 0, rx: 1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0 });
      }
      return { mesh, geo, mat, positions, uvs, points, count: 0, maxPoints: MAX_PTS, fade: 0 };
    };

    this._wingtipTrails = [makeTrail(), makeTrail()];
    this._wingtipScratchTip = new THREE.Vector3();
    this._wingtipScratchRight = new THREE.Vector3();
    this._wingtipScratchUp = new THREE.Vector3();
    return this._wingtipTrails;
  },

  resetWingtipVaporTrails() {
    if (!this._wingtipTrails) return;
    for (let t = 0; t < this._wingtipTrails.length; t++) {
      const trail = this._wingtipTrails[t];
      trail.count = 0;
      trail.fade = 0;
      if (trail.mesh) trail.mesh.visible = false;
    }
  },

  updateWingtipVaporTrails(dt, currentKmh) {
    const trails = this._ensureWingtipVaporTrails();
    if (!trails || !this.planeGroup) return;

    const absRoll = Math.abs(this.roll || 0);
    const shouldEmit = !this.isOnGround
      && !this.isDestroyed
      && (currentKmh > 520 || (currentKmh > 320 && absRoll > 0.35));

    const wingSpanByType = {
      dc10: 24.5,
      a350: 32.0,
      b747: 31.8,
      md80: 16.4,
      a320: 17.6,
      b737_200: 14.2,
      b737_max8: 18.0,
      concorde: 12.8,
      amphibian: 16.2,
      atr72: 13.5,
      ancestor: 7.4
    };
    const wingSpan = wingSpanByType[this.currentPlaneType] || 17.5;
    const quat = this.planeGroup.quaternion;
    const planePos = this.planeGroup.position;
    const rightVec = this._wingtipScratchRight.set(1, 0, 0).applyQuaternion(quat).normalize();
    const upVec = this._wingtipScratchUp.set(0, 1, 0).applyQuaternion(quat).normalize();
    const isNight = (this.timeOfDay === 'night');
    const speedFactor = Math.max(0, Math.min(1, (currentKmh - 300) / 380));
    const bankFactor = Math.max(0, Math.min(1, (absRoll - 0.30) / 0.55));
    const targetOpacity = (0.18 + 0.30 * Math.max(speedFactor, bankFactor)) * (isNight ? 0.42 : 1.0);

    for (let s = 0; s < 2; s++) {
      const trail = trails[s];
      const sideX = s === 0 ? -wingSpan : wingSpan;

      if (shouldEmit) {
        const tip = this._wingtipScratchTip.set(sideX, 0.2, 3.2).applyQuaternion(quat).add(planePos);
        if (trail.count > 0) {
          const head = trail.points[0];
          const dx = tip.x - head.x;
          const dy = tip.y - head.y;
          const dz = tip.z - head.z;
          const distSq = dx * dx + dy * dy + dz * dz;
          if (distSq > 250 * 250) {
            trail.count = 0;
          } else if (distSq < 0.25) {
            // Skip duplicate point when paused/stationary
            continue;
          }
        }
        const nextCount = Math.min(trail.maxPoints, trail.count + 1);
        for (let i = nextCount - 1; i > 0; i--) {
          const dst = trail.points[i];
          const src = trail.points[i - 1];
          dst.x = src.x; dst.y = src.y; dst.z = src.z;
          dst.rx = src.rx; dst.ry = src.ry; dst.rz = src.rz;
          dst.ux = src.ux; dst.uy = src.uy; dst.uz = src.uz;
        }
        const h = trail.points[0];
        h.x = tip.x; h.y = tip.y; h.z = tip.z;
        h.rx = rightVec.x; h.ry = rightVec.y; h.rz = rightVec.z;
        h.ux = upVec.x; h.uy = upVec.y; h.uz = upVec.z;
        trail.count = nextCount;
        trail.fade = Math.min(1.0, trail.fade + (dt || 0.016) * 5.0);
      } else {
        trail.fade = Math.max(0.0, trail.fade - (dt || 0.016) * 3.0);
        if (trail.fade <= 0.01) {
          trail.count = 0;
          trail.mesh.visible = false;
          continue;
        }
      }

      if (trail.count < 2) {
        trail.mesh.visible = false;
        continue;
      }

      const n = trail.count;
      const posArr = trail.positions;
      const uvArr = trail.uvs;
      const maxPts = trail.maxPoints;
      const denom = Math.max(1, n - 1);

      for (let i = 0; i < maxPts; i++) {
        const sampleIdx = i < n ? i : (n - 1);
        const pt = trail.points[sampleIdx];
        const t = i < n ? (i / denom) : 1.0;
        const hw = i < n ? (0.16 + t * 0.58) : 0.0;

        // Strip 0: horizontal ribbon (along wing right vector)
        const v0 = i * 2;
        const p0 = v0 * 3;
        posArr[p0]     = pt.x - pt.rx * hw;
        posArr[p0 + 1] = pt.y - pt.ry * hw;
        posArr[p0 + 2] = pt.z - pt.rz * hw;
        posArr[p0 + 3] = pt.x + pt.rx * hw;
        posArr[p0 + 4] = pt.y + pt.ry * hw;
        posArr[p0 + 5] = pt.z + pt.rz * hw;
        const u0 = v0 * 2;
        uvArr[u0] = t; uvArr[u0 + 1] = 0;
        uvArr[u0 + 2] = t; uvArr[u0 + 3] = 1;

        // Strip 1: vertical ribbon (along wing up vector)
        const v1 = (maxPts + i) * 2;
        const p1 = v1 * 3;
        posArr[p1]     = pt.x - pt.ux * hw;
        posArr[p1 + 1] = pt.y - pt.uy * hw;
        posArr[p1 + 2] = pt.z - pt.uz * hw;
        posArr[p1 + 3] = pt.x + pt.ux * hw;
        posArr[p1 + 4] = pt.y + pt.uy * hw;
        posArr[p1 + 5] = pt.z + pt.uz * hw;
        const u1 = v1 * 2;
        uvArr[u1] = t; uvArr[u1 + 1] = 0;
        uvArr[u1 + 2] = t; uvArr[u1 + 3] = 1;
      }

      trail.geo.attributes.position.needsUpdate = true;
      trail.geo.attributes.uv.needsUpdate = true;
      trail.mat.color.setHex(isNight ? 0x64748b : 0xf8fafc);
      trail.mat.opacity = targetOpacity * trail.fade;
      trail.mesh.visible = true;
    }
  },

  createVaporParticle(pos, currentKmh) {
    // Legacy compatibility hook; continuous wingtip vapor ribbons are updated in updateWingtipVaporTrails().
    if (!this._wingtipTrails) this.updateWingtipVaporTrails(0.016, currentKmh || 450);
  },

  // ----------------------------------------------------------------
  // 7. 다단계 파손 & 대폭발 분해 물리 엔진 (Damage System)
  // ----------------------------------------------------------------

  // 1. 노즈 찌그러짐 (저속 건물 접촉 시)
  applyNoseDent() {
    if (this.isNoseDented) return;
    this.isNoseDented = true;
    this.hullIntegrity = Math.max(30, this.hullIntegrity - 30);
    this.playMetalCrunchSound();

    if (this.noseMesh) {
      this.noseMesh.scale.set(1.4, 0.7, 0.4);
      this.noseMesh.position.z += 1.8;
      this.noseMesh.rotation.z += 0.25;
    }
    this.createDentSparks(this.planeGroup.position);
    this.showPopup('💥 쾅! 기수가 찌그러졌습니다! (저속 충돌 손상)');
  },

  resetPartialDamageState() {
    this.isGearCollapsed = false;
    this.isBellySliding = false;
    this.isNoseDented = false;
    this.gearDamageState = { nose: 'normal', mainLeft: 'normal', mainRight: 'normal' };
    this.partDamage = {
      nose: 'normal',
      belly: 'normal',
      tail: 'normal',
      wingL: 'normal',
      wingR: 'normal',
      engineL: 'normal',
      engineR: 'normal'
    };
    this._partSparkFrame = 0;
    this._partSmokeFrame = 0;
    clearCrashSiteRuntime(this);
    if (typeof this.clearAirframeDebris === 'function') this.clearAirframeDebris();
  },

  _collapseGearAssembly(gear, idx) {
    if (!gear) return;
    const u = gear.userData;
    if (u && u.damageState === 'collapsed') return;
    if (u) u.damageState = 'collapsed';
    gear.rotation.x = Math.PI / 2.3;
    gear.rotation.z = idx % 2 === 0 ? 0.45 : -0.45;
    gear.position.y += 1.3;
    if (u) {
      if (u.doorL) u.doorL.rotation.z = -1.2;
      if (u.doorR) u.doorR.rotation.z = 1.2;
      if (u.strutPivot) {
        u.strutPivot.rotation.x = Math.PI / 3.0;
        u.strutPivot.rotation.z = idx % 2 === 0 ? 0.5 : -0.5;
      }
    }
  },

  // 2. 랜딩 기어 파손 & 동체 착륙 (거친 착륙 접지 시)
  collapseLandingGears() {
    if (this.isGearCollapsed) return;
    this.isGearCollapsed = true;
    this.gearPhase = 'COLLAPSED';
    this.hullIntegrity = Math.max(20, this.hullIntegrity - 45);
    this.playGearSnapSound();

    if (this.gearDamageState) {
      this.gearDamageState.nose = 'collapsed';
      this.gearDamageState.mainLeft = 'collapsed';
      this.gearDamageState.mainRight = 'collapsed';
    }

    this.landingGears.forEach((gear, idx) => {
      this._collapseGearAssembly(gear, idx);
    });

    if (this.glbGearAction && this.glbMixer) {
      this.glbGearAction.time = 0;
      this.glbMixer.update(0);
    }

    this.groundY = 5.02; // 동체 접지 고도 (동체 하단 Y=-2.9, 활주로 표면 Y=2.12)
    this.isBellySliding = true;
    this.updateGearUI('파손 (FAIL)', 'gear-transit');
    this.showPopup('⚠️ 랜딩 기어 파손! 동체 활주(Belly Landing) 중입니다!');
  },

  applyGearDamageEvent(gearId, state) {
    if (!gearId || !state) return;
    const labels = { nose: '노즈', mainLeft: '좌측 메인', mainRight: '우측 메인' };
    const label = labels[gearId] || gearId;
    this.gearDamageState = this.gearDamageState || { nose: 'normal', mainLeft: 'normal', mainRight: 'normal' };

    const rank = { normal: 0, damaged: 1, collapsed: 2 };
    if ((rank[state] ?? 0) <= (rank[this.gearDamageState[gearId]] ?? 0)) return;
    this.gearDamageState[gearId] = state;

    const sparkPart = gearId === 'nose' ? 'nose' : 'belly';
    if (state === 'damaged') {
      this.hullIntegrity = Math.max(25, this.hullIntegrity - 10);
      this.landingGears.forEach((gear, idx) => {
        const u = gear.userData;
        if (u && u.gearId === gearId && u.damageState !== 'collapsed') {
          u.damageState = 'damaged';
          gear.rotation.z = idx % 2 === 0 ? 0.14 : -0.14;
          if (u.strutPivot) u.strutPivot.rotation.z = idx % 2 === 0 ? 0.16 : -0.16;
        }
      });
      this.emitPartParticles(sparkPart, 'spark', 6);
      if (typeof this.playCautionChime === 'function') this.playCautionChime();
      this.showPopup(`⚠️ [기어 손상] ${label} 랜딩 기어에 충격 손상 발생!`);
      return;
    }

    if (state === 'collapsed') {
      this.hullIntegrity = Math.max(20, this.hullIntegrity - 20);
      this.playGearSnapSound();
      this.landingGears.forEach((gear, idx) => {
        if (gear.userData && gear.userData.gearId === gearId) {
          this._collapseGearAssembly(gear, idx);
        }
      });
      this.emitPartParticles(sparkPart, 'spark', 10);

      const allCollapsed = Object.values(this.gearDamageState).every(s => s === 'collapsed');
      if (allCollapsed) {
        this.isGearCollapsed = true;
        this.gearPhase = 'COLLAPSED';
        this.isBellySliding = true;
        if (this.glbGearAction && this.glbMixer) {
          this.glbGearAction.time = 0;
          this.glbMixer.update(0);
        }
        this.updateGearUI('파손 (FAIL)', 'gear-transit');
        this.showPopup('⚠️ 전 랜딩 기어 파손! 동체 활주(Belly Landing) 중입니다!');
      } else {
        this.updateGearUI('부분 파손 (PARTIAL)', 'gear-transit');
        this.showPopup(`💥 [부분 파손] ${label} 랜딩 기어 붕괴!`);
      }
    }
  },

  getPartLocalOffset(partId) {
    if (!this._partOffsetCache) {
      this._partOffsetCache = new THREE.Vector3();
    }
    const out = this._partOffsetCache;
    if ((partId === 'engineL' || partId === 'engineR') && Array.isArray(this.engineExhaustPoints) && this.engineExhaustPoints.length > 0) {
      const targetLeft = partId === 'engineL';
      let match = this.engineExhaustPoints.find(p => (targetLeft ? p.x < -0.5 : p.x > 0.5));
      if (!match) match = this.engineExhaustPoints[targetLeft ? 0 : this.engineExhaustPoints.length - 1];
      return out.copy(match);
    }
    const defaults = {
      engineL: [-5.06, -1.5, -2.0],
      engineR: [5.06, -1.5, -2.0],
      wingL: [-14.0, 0.0, 2.0],
      wingR: [14.0, 0.0, 2.0],
      tail: [0.0, 0.0, 12.0],
      nose: [0.0, -1.0, -12.0],
      belly: [0.0, -2.2, 0.0]
    };
    const coords = defaults[partId] || defaults.belly;
    return out.set(coords[0], coords[1], coords[2]);
  },

  emitPartParticles(partId, kind, count = 2) {
    if (!this.planeGroup || !this.scene || !this.particles) return;
    if (this.particles.length >= 50) return;

    const offset = this.getPartLocalOffset(partId);
    const worldPos = offset.clone().applyQuaternion(this.planeGroup.quaternion).add(this.planeGroup.position);
    const backward = new THREE.Vector3(0, 0, 1).applyQuaternion(this.planeGroup.quaternion);

    if (!this._dmgSparkMat) {
      this._dmgSparkMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });
      this._dmgSparkGeo = new THREE.BoxGeometry(0.14, 0.14, 0.85);
    }

    const limit = Math.min(count, 50 - this.particles.length);

    for (let i = 0; i < limit; i++) {
      let p = null;
      if (kind === 'fire' || kind === 'smoke') {
        const isFire = kind === 'fire';
        const smokeColors = [0x1e293b, 0x334155, 0x475569];
        const fireColors = [0xf97316, 0xef4444, 0xfbbf24];
        p = this.createSoftParticleSprite(kind, {
          color: isFire
            ? fireColors[Math.floor(Math.random() * fireColors.length)]
            : smokeColors[Math.floor(Math.random() * smokeColors.length)],
          opacity: isFire ? 0.85 : 0.62,
          scale: isFire ? (2.0 + Math.random() * 1.2) : (2.6 + Math.random() * 1.8),
          growRate: isFire ? 1.8 : 3.4,
          life: isFire ? (0.35 + Math.random() * 0.18) : (0.95 + Math.random() * 0.45)
        });
      }
      if (!p) {
        p = new THREE.Mesh(this._dmgSparkGeo, this._dmgSparkMat);
        p.life = 0.25 + Math.random() * 0.15;
      }
      p.position.copy(worldPos).add(new THREE.Vector3(
        (Math.random() - 0.5) * 0.8,
        (Math.random() - 0.5) * 0.5,
        (Math.random() - 0.5) * 0.8
      ));
      if (kind === 'spark') {
        p.velocity = new THREE.Vector3(
          (Math.random() - 0.5) * 4.0,
          Math.random() * 2.5 + 0.5,
          (Math.random() - 0.5) * 4.0
        ).addScaledVector(backward, Math.max(2, (this.speed || 0) * 0.4));
      } else {
        p.velocity = backward.clone().multiplyScalar(Math.max(4, (this.speed || 0) * 0.65)).add(new THREE.Vector3(
          (Math.random() - 0.5) * 1.6,
          Math.random() * 2.0 + 0.5,
          (Math.random() - 0.5) * 1.6
        ));
      }
      this.particles.push(p);
      this.scene.add(p);
    }
  },

  applyBodyDamageEvent(partId, state) {
    if (!partId || !state) return;
    this.partDamage = this.partDamage || {
      nose: 'normal', belly: 'normal', tail: 'normal',
      wingL: 'normal', wingR: 'normal', engineL: 'normal', engineR: 'normal'
    };
    const rank = { normal: 0, damaged: 1, failed: 2 };
    if ((rank[state] ?? 0) <= (rank[this.partDamage[partId]] ?? 0)) return;
    this.partDamage[partId] = state;

    const dmgDelta = state === 'failed' ? 20 : 10;
    this.hullIntegrity = Math.max(15, this.hullIntegrity - dmgDelta);
    this.playGearSnapSound();

    if (partId === 'nose') this.isNoseDented = true;
    if (partId === 'belly') this.isBellySliding = true;

    const kind = (state === 'failed' && (partId === 'engineL' || partId === 'engineR')) ? 'fire' : 'spark';
    this.emitPartParticles(partId, kind, state === 'failed' ? 10 : 6);

    const messages = {
      engineL: state === 'failed' ? '🔥 [엔진 파손] 좌측 엔진 파손! 추력 상실 및 화재!' : '⚠️ [엔진 손상] 좌측 엔진 지면 접촉 손상!',
      engineR: state === 'failed' ? '🔥 [엔진 파손] 우측 엔진 파손! 추력 상실 및 화재!' : '⚠️ [엔진 손상] 우측 엔진 지면 접촉 손상!',
      wingL: state === 'failed' ? '💥 [날개 파손] 좌측 주익 심각한 손상! 비대칭 양력 주의!' : '⚠️ [날개 손상] 좌측 날개 끝 지면 접촉 손상!',
      wingR: state === 'failed' ? '💥 [날개 파손] 우측 주익 심각한 손상! 비대칭 양력 주의!' : '⚠️ [날개 손상] 우측 날개 끝 지면 접촉 손상!',
      tail: state === 'failed' ? '💥 [테일 스트라이크] 꼬리 날개/후방 동체 심각한 손상!' : '⚠️ [테일 스트라이크] 후방 동체 지면 마찰 손상!',
      nose: state === 'failed' ? '💥 [기수 파손] 기수 충격 파손!' : '⚠️ [기수 손상] 기수 경미한 충격 손상!',
      belly: state === 'failed' ? '💥 [동체 파손] 하부 동체 마찰 파손!' : '⚠️ [동체 접촉] 동체 하부 활주 마찰!'
    };
    if (messages[partId]) {
      this.showPopup(messages[partId]);
    }
  },

  applyBodyContactSparks(partId, speed) {
    if (!partId || (speed || 0) < 1.5) return;
    this._partSparkFrame = (this._partSparkFrame || 0) + 1;
    if (this._partSparkFrame % 3 !== 0) return;
    this.emitPartParticles(partId, 'spark', 2);
  },

  updatePartialDamageEffects(dt) {
    if (!this.partDamage || this.isDestroyed || !this.isPlaying) return;
    this._partSmokeFrame = (this._partSmokeFrame || 0) + 1;
    if (this._partSmokeFrame % 4 !== 0) return;

    const parts = ['engineL', 'engineR', 'wingL', 'wingR', 'tail'];
    for (let i = 0; i < parts.length; i++) {
      const id = parts[i];
      const st = this.partDamage[id];
      if (!st || st === 'normal') continue;
      if ((id === 'engineL' || id === 'engineR') && st === 'failed') {
        this.emitPartParticles(id, 'fire', 1);
        this.emitPartParticles(id, 'smoke', 1);
      } else {
        this.emitPartParticles(id, 'smoke', 1);
      }
    }
  },

  // ----------------------------------------------------------------
  // 사고 강도 정밀 분석 및 인명 피해 집계 시스템 (Crash Severity & Casualty Analyzer)
  // - 충돌 당시 속도, 수직 강하율, 충격 대상 및 추정 충격 가속도(G-Force) 분석
  // - 탑승객 285명의 피해(사망, 중상, 경상, 무사 구조)를 정밀 산출
  // ----------------------------------------------------------------
  analyzeCrashSeverity(cause, impactKmh, sinkRate) {
    const totalPassengers = 285;
    const isObstacle = cause.includes('건물') || cause.includes('충돌') || cause.includes('정면');
    const isWater = cause.includes('바다') || cause.includes('수면') || cause.includes('해상');

    // 충격 가속도 (G-Force) 정밀 추정 공식
    let estimatedG = (impactKmh * 0.125) + (sinkRate * 2.1);
    if (isObstacle) estimatedG *= 1.4; // 강성 건물 충돌 충격 증폭
    if (isWater && impactKmh > 200) estimatedG *= 1.25; // 고속 수면 충돌 표면장력 충격 증폭
    estimatedG = parseFloat(Math.max(4.5, estimatedG).toFixed(1));

    // 충격 운동에너지 (MJ, 약 150톤 제트 여객기 기준)
    const velocityMs = impactKmh / 3.6;
    const kineticEnergy = Math.max(12, Math.round(0.5 * 150000 * (velocityMs * velocityMs) / 1000000));

    let severityGrade = 1;
    let gradeTitle = 'GRADE 1 (파국적 전파 파괴)';
    let severityPercent = 100;
    let severityColor = '#ef4444';
    let finding = '';

    let fatalities = 0;
    let seriousInjuries = 0;
    let minorInjuries = 0;
    let unharmed = 0;

    if (estimatedG >= 40 || impactKmh >= 320 || (isObstacle && impactKmh >= 160)) {
      // 1등급: 파국적 전파 파괴 (Catastrophic Obliteration)
      severityGrade = 1;
      gradeTitle = 'GRADE 1: 파국적 전파 파괴 (Catastrophic Obliteration)';
      severityPercent = Math.min(100, Math.round(92 + (estimatedG - 40) * 0.35));
      severityColor = '#ef4444';

      fatalities = Math.min(285, 276 + Math.floor(Math.random() * 10)); // 276~285명
      seriousInjuries = Math.min(285 - fatalities, Math.floor(Math.random() * 8));
      minorInjuries = Math.min(285 - fatalities - seriousInjuries, Math.floor(Math.random() * 3));
      unharmed = totalPassengers - (fatalities + seriousInjuries + minorInjuries);
      finding = `시속 ${impactKmh}km/h(충격 ${estimatedG}G, 충격에너지 ${kineticEnergy}MJ)의 극단적 충격력으로 기체 프레임과 객실 룸이 산산조각 분해되며 대폭발이 일어났습니다.`;

    } else if (estimatedG >= 25 || impactKmh >= 210) {
      // 2등급: 대형 기체 분쇄 참사 (Severe Airframe Breakup)
      severityGrade = 2;
      gradeTitle = 'GRADE 2: 대형 기체 분쇄 (Severe Airframe Breakup)';
      severityPercent = Math.round(72 + ((estimatedG - 25) / 15) * 18);
      severityColor = '#f97316';

      fatalities = 175 + Math.floor(Math.random() * 45); // 175~219명
      seriousInjuries = 40 + Math.floor(Math.random() * 25); // 40~64명
      minorInjuries = Math.min(285 - fatalities - seriousInjuries, 15 + Math.floor(Math.random() * 20));
      unharmed = totalPassengers - (fatalities + seriousInjuries + minorInjuries);
      finding = `고속 격돌로 주익 연료 탱크가 파열되고 중앙 동체가 두 동강 났습니다. 기체 후미 일부 좌석에서 소수의 생존자가 기적적으로 구조되었습니다.`;

    } else if (estimatedG >= 13 || impactKmh >= 130) {
      // 3등급: 중형 구조 파손 (Heavy Structural Damage)
      severityGrade = 3;
      gradeTitle = 'GRADE 3: 중형 구조 파손 (Heavy Structural Damage)';
      severityPercent = Math.round(42 + ((estimatedG - 13) / 12) * 26);
      severityColor = '#f59e0b';

      fatalities = 25 + Math.floor(Math.random() * 40); // 25~64명
      seriousInjuries = 75 + Math.floor(Math.random() * 45); // 75~119명
      minorInjuries = 65 + Math.floor(Math.random() * 35); // 65~99명
      unharmed = totalPassengers - (fatalities + seriousInjuries + minorInjuries);
      finding = `강한 하강 강하율(${sinkRate.toFixed(1)}m/s)과 지면 충돌로 동체 하부가 압착되었으나, 캐빈 내 안전벨트 및 완충 시트 덕분에 과반수 승객이 생존했습니다.`;

    } else {
      // 4등급: 저속 경질 불시착 (Survivable Hard Impact)
      severityGrade = 4;
      gradeTitle = 'GRADE 4: 연성 충돌 및 경질 불시착 (Survivable Hard Impact)';
      severityPercent = Math.max(18, Math.round(18 + (estimatedG / 13) * 22));
      severityColor = '#eab308';

      fatalities = Math.floor(Math.random() * 6); // 0~5명
      seriousInjuries = 25 + Math.floor(Math.random() * 30); // 25~54명
      minorInjuries = 110 + Math.floor(Math.random() * 40); // 110~149명
      unharmed = totalPassengers - (fatalities + seriousInjuries + minorInjuries);
      finding = `비교적 저속(시속 ${impactKmh}km/h)에서 충돌하여 기체 외피 파손에 그쳤으며, 신속한 비상탈출 슬라이드 전개로 대부분의 승객이 안전하게 대피했습니다.`;
    }

    // 승객 285명 오차 보정
    if (fatalities + seriousInjuries + minorInjuries + unharmed !== totalPassengers) {
      unharmed = Math.max(0, totalPassengers - (fatalities + seriousInjuries + minorInjuries));
    }

    return {
      cause,
      impactKmh,
      sinkRate: sinkRate.toFixed(1),
      estimatedG,
      kineticEnergy,
      severityGrade,
      gradeTitle,
      severityPercent,
      severityColor,
      finding,
      fatalities,
      seriousInjuries,
      minorInjuries,
      unharmed,
      totalPassengers
    };
  },

  renderCrashReportHTML(report) {
    return `
      <div class="crash-report-card">
        <div class="crash-header">
          <div class="crash-badge" style="background:${report.severityColor}22; border-color:${report.severityColor}; color:${report.severityColor};">
            ⚠️ 항공사고 조사 보고서 (ARAIB OFFICIAL REPORT)
          </div>
          <div class="crash-cause-title">${report.cause}</div>
          <div style="font-size:12px; font-weight:800; color:${report.severityColor}; margin-top:3px;">
            ${report.gradeTitle}
          </div>
        </div>

        <div class="crash-metrics-grid">
          <div class="crash-metric-box">
            <span class="m-lbl">충돌 속도</span>
            <span class="m-val" style="color:#ef4444;">${report.impactKmh} km/h</span>
          </div>
          <div class="crash-metric-box">
            <span class="m-lbl">수직 강하율</span>
            <span class="m-val" style="color:#f59e0b;">${report.sinkRate} m/s</span>
          </div>
          <div class="crash-metric-box">
            <span class="m-lbl">충격 가속도</span>
            <span class="m-val" style="color:#ef4444;">${report.estimatedG} G</span>
          </div>
          <div class="crash-metric-box">
            <span class="m-lbl">충격 운동에너지</span>
            <span class="m-val" style="color:#38bdf8;">${report.kineticEnergy} MJ</span>
          </div>
        </div>

        <div class="crash-sev-bar-wrap">
          <div class="sev-bar-text">
            <span>사고 충격 강도 지수</span>
            <strong style="color:${report.severityColor};">${report.severityPercent}%</strong>
          </div>
          <div class="sev-bar-bg">
            <div class="sev-bar-fill" style="width:${report.severityPercent}%; background:${report.severityColor};"></div>
          </div>
        </div>

        <div class="casualty-box">
          <div class="cas-header">
            <span>👥 탑승객 285명 피해자 집계 현황</span>
            <small>긴급 인명 구조 현황</small>
          </div>
          <div class="cas-cards-grid">
            <div class="cas-card fatal">
              <div class="cas-count">${report.fatalities}명</div>
              <div class="cas-label">사망 (Fatal)</div>
            </div>
            <div class="cas-card serious">
              <div class="cas-count">${report.seriousInjuries}명</div>
              <div class="cas-label">중상 (Serious)</div>
            </div>
            <div class="cas-card minor">
              <div class="cas-count">${report.minorInjuries}명</div>
              <div class="cas-label">경상 (Minor)</div>
            </div>
            <div class="cas-card unharmed">
              <div class="cas-count">${report.unharmed}명</div>
              <div class="cas-label">무사 구조 (Unharmed)</div>
            </div>
          </div>
        </div>

        <div class="crash-analysis-desc">
          <strong>📋 사고 원인 및 기체 손상 분석:</strong><br>
          ${report.finding}
        </div>
      </div>
      <div style="font-size:12.5px; color:#94a3b8; text-align:center; line-height:1.5;">
        다음 비행에서는 안전한 접근 속도와 적정 강하율을 유지해 보세요!
      </div>
    `;
  },

  // 3. 다단계 대폭발 & 기체 파쇄 분해 (Catastrophic Explosion Breakup)
  triggerExplosion(cause = '추락 폭발', options = {}) {
    if (this.isDestroyed) return;
    this.isDestroyed = true;
    this.isPlaying = false;
    if (options && Number.isFinite(options.crashGroundY)) {
      this._lastCrashGroundY = options.crashGroundY;
    } else if (this.planeGroup) {
      const surf = resolveEffectSurface(this, this.planeGroup.position.x, this.planeGroup.position.z, {
        ignoreCustomHook: true,
        fallbackMode: 'none',
      });
      if (surf && Number.isFinite(surf.worldY)) {
        this._lastCrashGroundY = surf.worldY;
      }
    }
    this.clearGPWS();
    this.stopJetSound();
    this.isStalling = false;

    // 충돌 직전 속도와 강하율로 정밀 사고 강도 및 피해자 분석
    const impactKmh = Math.max(35, Math.round(this.speed * 280));
    const sinkRate = Math.abs(this.verticalSpeed);
    const report = this.analyzeCrashSeverity(cause, impactKmh, sinkRate);
    if (options && options.finding) report.finding = options.finding;

    this.hullIntegrity = 0;
    this.speed = 0;
    this.screenShake = 1.8; // 강한 카메라 흔들림
    if (this.speedLineMaterial) this.speedLineMaterial.opacity = 0;
    if (this.speedVignetteEl) this.speedVignetteEl.style.opacity = '0';
    this.playExplosionSound();

    // 기체 본체는 숨기고 파쇄된 개별 잔해 파츠 생성
    this.planeGroup.visible = false;
    this.spawnAirframeDebris(this.planeGroup.position, this.planeGroup.rotation);

    // 거대한 다단계 화염구 & 충격파 & 짙은 연기 기둥 분출
    this.createMassiveExplosion(this.planeGroup.position);

    // 긴급 속보 팝업 및 승객 절규 표출
    this.showPopup(`🚨 [사고 분석] 충격 ${report.estimatedG}G! 사망 ${report.fatalities}명, 부상 ${report.seriousInjuries + report.minorInjuries}명, 무사 ${report.unharmed}명`);
    this.displayPassengerDialogue(`💥 [객실 탑승객 285명] "쿵!! (충격 ${report.estimatedG}G로 기체 대폭발! 사망 ${report.fatalities}명, 부상 ${report.seriousInjuries + report.minorInjuries}명 발생!)"`);

    beginCrashSiteOverview(this, false, {
      title: '🚨 CRASH INVESTIGATION REPORT',
      html: this.renderCrashReportHTML(report),
      primaryLabel: '게이트에서 다시 시작 🔄',
      phaseLabel: '다시 이륙'
    });
  },

  // 공항 및 육지 대륙 영역 판정 (바다 vs 육지 지면)
  isOverAirport(x, z) {
    // 0. 동적 글로벌 공항 활주로 구역 (Procedural global runway zone)
    const rz = this.activeRunwayZone;
    if (rz && Number.isFinite(rz.halfW) && Number.isFinite(rz.halfL)) {
      const cx = rz.cx || 0;
      const cz = rz.cz || 0;
      if (Math.abs(x - cx) <= rz.halfW && Math.abs(z - cz) <= rz.halfL) return true;
    }
    // Outside the default Korea anchor, skip hardcoded Gimhae/Incheon/Jeju boxes.
    if (typeof this.isDefaultGeoAnchor === 'function' && !this.isDefaultGeoAnchor()) {
      return false;
    }
    // 1. 출발 초대형 해상 공항 섬: X [-700, 700], Z [-2200, 2200]
    if (x >= -700 && x <= 700 && z >= -2200 && z <= 2200) return true;
    // 2. 목적지 거대 대륙 육지 전체 (Z <= -28000): 드넓은 대륙 평야 및 육지 공항
    if (z <= -28000 && x >= -25000 && x <= 25000) return true;
    // 3. 제주공항 섬 (Flying over Jeju Airport)
    const jeju = this.getJejuLocalPosition ? this.getJejuLocalPosition() : null;
    if (jeju && Math.hypot(x - jeju.x, z - jeju.z) <= this.JEJU_AIRPORT.islandRadius) return true;
    return false;
  },

  // 바다 고속 격돌 추락 (Sky-high Water Geyser & Ocean Crash)
  triggerWaterCrash(cause = '해상 고속 격돌 추락', options = {}) {
    if (this.isDestroyed) return;
    this.isDestroyed = true;
    this.isPlaying = false;
    if (options && Number.isFinite(options.crashGroundY)) {
      this._lastCrashGroundY = options.crashGroundY;
    } else if (this.planeGroup) {
      const surf = resolveEffectSurface(this, this.planeGroup.position.x, this.planeGroup.position.z, {
        ignoreCustomHook: true,
        fallbackMode: 'none',
      });
      this._lastCrashGroundY = (surf && Number.isFinite(surf.worldY)) ? surf.worldY : 0.0;
    } else {
      this._lastCrashGroundY = 0.0;
    }
    this.clearGPWS();
    this.stopJetSound();
    this.isStalling = false;

    // 충돌 직전 속도와 강하율로 정밀 사고 강도 및 피해자 분석
    const impactKmh = Math.max(35, Math.round(this.speed * 280));
    const sinkRate = Math.abs(this.verticalSpeed);
    const report = this.analyzeCrashSeverity(cause, impactKmh, sinkRate);

    this.hullIntegrity = 0;
    this.speed = 0;
    this.screenShake = 2.2;
    if (this.speedLineMaterial) this.speedLineMaterial.opacity = 0;
    if (this.speedVignetteEl) this.speedVignetteEl.style.opacity = '0';
    this.playExplosionSound();

    this.planeGroup.visible = false;
    this.spawnAirframeDebris(this.planeGroup.position, this.planeGroup.rotation);
    this.createMassiveWaterGeyser(this.planeGroup.position);

    // 긴급 속보 팝업 및 승객 절규 표출
    this.showPopup(`🚨 [해상 사고 분석] 충격 ${report.estimatedG}G! 사망 ${report.fatalities}명, 부상 ${report.seriousInjuries + report.minorInjuries}명, 무사 ${report.unharmed}명`);
    this.displayPassengerDialogue(`🌊 [객실 탑승객 285명] "바다로 격돌!! (충격 ${report.estimatedG}G! 사망 ${report.fatalities}명, 부상 ${report.seriousInjuries + report.minorInjuries}명 발생!)"`);

    beginCrashSiteOverview(this, true, {
      title: '🌊 SEA IMPACT & CASUALTY REPORT',
      html: this.renderCrashReportHTML(report),
      primaryLabel: '게이트에서 다시 시작 🔄',
      phaseLabel: '다시 이륙'
    });
  },

  // 바다 비상착수 물보라 스프레이
  createWaterSpray(pos) {
    const surf = this.getSurfaceUnderPlane ? this.getSurfaceUnderPlane(pos.x, pos.z) : null;
    const baseY = (surf && Number.isFinite(surf.surfaceY)) ? surf.surfaceY : 0.0;
    const geo = new THREE.DodecahedronGeometry(1.2, 1);
    const mat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.85 });
    for (let i = 0; i < 4; i++) {
      const p = new THREE.Mesh(geo, mat);
      const offsetX = (Math.random() - 0.5) * 8;
      const offsetZ = (Math.random() - 0.5) * 5;
      p.position.set(pos.x + offsetX, baseY + 0.4, pos.z + offsetZ);
      p.velocity = new THREE.Vector3(
        (Math.random() - 0.5) * 4,
        2.0 + Math.random() * 3.5,
        3.0 + Math.random() * 4.0
      );
      p.life = 0.6 + Math.random() * 0.3;
      this.scene.add(p);
      this.particles.push(p);
    }
  },

  // 거대한 물기둥 & 수면 파동 충격파 (Massive Water Geyser)
  createMassiveWaterGeyser(pos) {
    const surf = this.getSurfaceUnderPlane ? this.getSurfaceUnderPlane(pos.x, pos.z) : null;
    const waterY = Number.isFinite(this._lastCrashGroundY)
      ? this._lastCrashGroundY
      : ((surf && Number.isFinite(surf.surfaceY)) ? surf.surfaceY : 0.0);
    const ringGeo = new THREE.RingGeometry(2, 8, 32);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.95, side: THREE.DoubleSide });
    const shockRing = new THREE.Mesh(ringGeo, ringMat);
    shockRing.rotation.x = -Math.PI / 2;
    shockRing.position.set(pos.x, waterY + 0.2, pos.z);
    shockRing.isShockwave = true;
    shockRing.life = 1.2;
    this.scene.add(shockRing);
    this.particles.push(shockRing);

    const dropGeo = new THREE.DodecahedronGeometry(2.8, 1);
    const dropColors = [0xffffff, 0xe0f2fe, 0xbae6fd, 0x7dd3fc, 0x38bdf8];
    for (let i = 0; i < 85; i++) {
      const color = dropColors[Math.floor(Math.random() * dropColors.length)];
      const p = new THREE.Mesh(dropGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 }));
      p.position.copy(pos);
      p.position.y = waterY + 0.5;
      const angle = Math.random() * Math.PI * 2;
      const radius = Math.random() * 10.0;
      p.position.x += Math.cos(angle) * radius;
      p.position.z += Math.sin(angle) * radius;

      const vHoriz = 3.0 + Math.random() * 7.0;
      p.velocity = new THREE.Vector3(
        Math.cos(angle) * vHoriz,
        10.0 + Math.random() * 16.0,
        Math.sin(angle) * vHoriz
      );
      p.life = 1.3 + Math.random() * 0.5;
      this.scene.add(p);
      this.particles.push(p);
    }
  },

  clearAirframeDebris() {
    if (!Array.isArray(this.debrisPieces)) {
      this.debrisPieces = [];
      return;
    }
    for (const piece of this.debrisPieces) {
      if (this.scene && typeof this.scene.remove === 'function') {
        this.scene.remove(piece);
      }
      if (piece && typeof piece.traverse === 'function') {
        piece.traverse((obj) => {
          if (obj && obj.userData && obj.userData._disposeGeometryOnClear && obj.geometry && typeof obj.geometry.dispose === 'function') {
            obj.geometry.dispose();
          }
        });
      }
    }
    this.debrisPieces = [];
  },

  // 현재 탑승 중인 비행기(GLB / 프로시저럴) 메쉬 자체를 1:1 실물 크기 6개 구조 파편으로 절단·생성
  // (좌주익, 우주익, 기수/조종석, 중앙동체, 수직꼬리날개, 후방동체/수평꼬리날개)
  buildAirframeMeshDebrisChunks(pos) {
    if (!this.planeGroup || !this.scene || typeof THREE === 'undefined') return [];
    if (!THREE.Box3 || !THREE.Matrix4 || !THREE.BufferGeometry || !THREE.Group || !THREE.Mesh) return [];

    if (typeof this.planeGroup.updateMatrixWorld === 'function') {
      this.planeGroup.updateMatrixWorld(true);
    }
    if (!this.planeGroup.matrixWorld) return [];

    const planeInv = new THREE.Matrix4().copy(this.planeGroup.matrixWorld).invert();
    const localBox = new THREE.Box3();
    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const vC = new THREE.Vector3();
    const meshToPlane = new THREE.Matrix4();

    const sourceMeshes = [];
    if (typeof this.planeGroup.traverse === 'function') {
      this.planeGroup.traverse((obj) => {
        if (!obj || !obj.isMesh || !obj.geometry) return;
        const posAttr = obj.geometry.attributes && obj.geometry.attributes.position;
        if (!posAttr || posAttr.count < 3) return;
        sourceMeshes.push(obj);
        meshToPlane.multiplyMatrices(planeInv, obj.matrixWorld);
        for (let i = 0; i < posAttr.count; i++) {
          vA.fromBufferAttribute(posAttr, i).applyMatrix4(meshToPlane);
          localBox.expandByPoint(vA);
        }
      });
    }

    if (sourceMeshes.length === 0 || localBox.isEmpty()) return [];

    const length = Math.max(1, localBox.max.z - localBox.min.z);
    const span = Math.max(1, localBox.max.x - localBox.min.x);
    const height = Math.max(1, localBox.max.y - localBox.min.y);
    const fuselageHalfW = Math.max(1.8, span * 0.085);
    const noseMaxZ = localBox.min.z + length * 0.28;
    const tailMinZ = localBox.max.z - length * 0.28;
    const finMinY = localBox.max.y - height * 0.52;

    const sectionSpecs = {
      leftWing:       { impulse: [-1.8, 1.4, -0.3], ang: [0.035, 0.045, 0.03] },
      rightWing:      { impulse: [1.8, 1.4, -0.3],  ang: [-0.035, -0.045, 0.03] },
      nose:           { impulse: [0.0, 1.3, -2.0],  ang: [0.04, 0.025, 0.035] },
      centerFuselage: { impulse: [0.0, 0.9, -0.5],  ang: [0.02, 0.015, 0.025] },
      tailFin:        { impulse: [0.5, 1.9, 1.7],   ang: [0.05, 0.04, 0.055] },
      aftTail:        { impulse: [-0.5, 1.1, 1.5],  ang: [-0.03, 0.025, -0.035] }
    };

    const buckets = {};
    for (const key of Object.keys(sectionSpecs)) {
      buckets[key] = { pieces: [], box: new THREE.Box3(), triCount: 0 };
    }

    const classifyCentroid = (cx, cy, cz) => {
      if (cx < -fuselageHalfW && cz > noseMaxZ * 0.9 && cz < tailMinZ) return 'leftWing';
      if (cx > fuselageHalfW && cz > noseMaxZ * 0.9 && cz < tailMinZ) return 'rightWing';
      if (cz < noseMaxZ) return 'nose';
      if (cz > tailMinZ) return (cy > finMinY && Math.abs(cx) <= Math.max(1.8, span * 0.06)) ? 'tailFin' : 'aftTail';
      return 'centerFuselage';
    };

    for (const mesh of sourceMeshes) {
      const geom = mesh.geometry;
      const posAttr = geom.attributes.position;
      const origIndex = geom.index;
      const indexCount = origIndex ? origIndex.count : posAttr.count;
      if (Math.floor(indexCount / 3) <= 0) continue;

      meshToPlane.multiplyMatrices(planeInv, mesh.matrixWorld);
      const localIndices = {
        leftWing: [], rightWing: [], nose: [], centerFuselage: [], tailFin: [], aftTail: []
      };

      for (let i = 0; i + 2 < indexCount; i += 3) {
        const ia = origIndex ? origIndex.getX(i) : i;
        const ib = origIndex ? origIndex.getX(i + 1) : i + 1;
        const ic = origIndex ? origIndex.getX(i + 2) : i + 2;
        vA.fromBufferAttribute(posAttr, ia).applyMatrix4(meshToPlane);
        vB.fromBufferAttribute(posAttr, ib).applyMatrix4(meshToPlane);
        vC.fromBufferAttribute(posAttr, ic).applyMatrix4(meshToPlane);
        const cx = (vA.x + vB.x + vC.x) / 3;
        const cy = (vA.y + vB.y + vC.y) / 3;
        const cz = (vA.z + vB.z + vC.z) / 3;
        const key = classifyCentroid(cx, cy, cz);
        localIndices[key].push(ia, ib, ic);
        buckets[key].box.expandByPoint(vA);
        buckets[key].box.expandByPoint(vB);
        buckets[key].box.expandByPoint(vC);
        buckets[key].triCount += 1;
      }

      for (const key of Object.keys(localIndices)) {
        const idxArr = localIndices[key];
        if (idxArr.length === 0) continue;
        const pieceGeom = new THREE.BufferGeometry();
        for (const attrName of Object.keys(geom.attributes)) {
          pieceGeom.setAttribute(attrName, geom.attributes[attrName]);
        }
        pieceGeom.setIndex(idxArr);
        const pieceMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        buckets[key].pieces.push({ geom: pieceGeom, mat: pieceMat, matrix: meshToPlane.clone() });
      }
    }

    const planeQuat = this.planeGroup.quaternion ? this.planeGroup.quaternion.clone() : new THREE.Quaternion();
    const basePos = pos ? pos.clone() : this.planeGroup.position.clone();
    const carryVel = this.velocity ? this.velocity.clone().multiplyScalar(0.008) : new THREE.Vector3();
    const spawned = [];

    for (const [key, bucket] of Object.entries(buckets)) {
      if (bucket.pieces.length === 0 || bucket.box.isEmpty()) continue;
      const chunkCenter = bucket.box.getCenter(new THREE.Vector3());
      const chunkGroup = new THREE.Group();
      chunkGroup.name = `Debris_${key}`;
      chunkGroup.userData = { debrisSection: key, sourceAircraft: this.currentPlaneType || 'a320', triCount: bucket.triCount };

      const innerOffset = new THREE.Group();
      innerOffset.position.set(-chunkCenter.x, -chunkCenter.y, -chunkCenter.z);
      for (const p of bucket.pieces) {
        const pieceMesh = new THREE.Mesh(p.geom, p.mat);
        pieceMesh.userData = { _disposeGeometryOnClear: true };
        pieceMesh.applyMatrix4(p.matrix);
        innerOffset.add(pieceMesh);
      }
      chunkGroup.add(innerOffset);

      // 정확히 원래 비행기의 해당 부위 위치에서 분리되어 튕겨 나가도록 배치
      const worldCenterOffset = chunkCenter.clone().applyQuaternion(planeQuat);
      chunkGroup.position.copy(basePos).add(worldCenterOffset);
      chunkGroup.quaternion.copy(planeQuat);

      const spec = sectionSpecs[key];
      const jitter = (s) => (Math.random() - 0.5) * s;
      const localImpulse = new THREE.Vector3(
        spec.impulse[0] + jitter(0.6),
        spec.impulse[1] + Math.random() * 0.7,
        spec.impulse[2] + jitter(0.6)
      ).applyQuaternion(planeQuat);
      localImpulse.y = Math.max(0.6, localImpulse.y);
      chunkGroup.velocity = localImpulse.add(carryVel);
      chunkGroup.angularVel = new THREE.Vector3(
        spec.ang[0] + jitter(0.015),
        spec.ang[1] + jitter(0.015),
        spec.ang[2] + jitter(0.015)
      );

      this.scene.add(chunkGroup);
      this.debrisPieces.push(chunkGroup);
      spawned.push(chunkGroup);
    }

    return spawned;
  },

  // 기체 구조 분해 잔해 조각 생성 (Debris Physics)
  spawnAirframeDebris(pos, rot) {
    // 1. 실제 비행기 3D 메쉬에서 1:1 크기 구조 파편 직접 생성
    const realChunks = this.buildAirframeMeshDebrisChunks(pos);
    if (realChunks.length > 0) return realChunks;

    // 2. 메쉬가 없는 폴백 환경에서도 기종 실제 전장(m)에 비례한 크기로 잔해 생성
    const lengthByType = {
      a320: 37.6, a320_detailed: 37.6, a320_simplified: 37.6,
      b737_200: 30.5, b737_max8: 39.5,
      a350: 66.8, b747: 70.6, dc10: 55.5, md80: 45.1,
      concorde: 61.7, amphibian: 19.8, ancestor: 12.3, md500: 9.4
    };
    const scale = (lengthByType[(this.currentPlaneType || 'a320').toLowerCase()] || 37.6) / 37.6;

    const scorchedMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.9,
      metalness: 0.2
    });
    const burningWingMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.7
    });

    // 1. 기수/조종석 잔해
    const noseDebris = new THREE.Mesh(new THREE.ConeGeometry(2.6 * scale, 9 * scale, 12), scorchedMat);
    noseDebris.position.copy(pos).add(new THREE.Vector3(0, 2, -11 * scale));
    noseDebris.velocity = new THREE.Vector3((Math.random() - 0.5) * 6, 4 + Math.random() * 4, -8 - Math.random() * 6);
    noseDebris.angularVel = new THREE.Vector3(0.08, 0.05, 0.12);
    this.scene.add(noseDebris);
    this.debrisPieces.push(noseDebris);

    // 2. 좌측 주익 잔해
    const leftWingDebris = new THREE.Mesh(new THREE.BoxGeometry(16 * scale, 0.5 * scale, 5 * scale), burningWingMat);
    leftWingDebris.position.copy(pos).add(new THREE.Vector3(-9 * scale, 1, 0));
    leftWingDebris.velocity = new THREE.Vector3(-7 - Math.random() * 5, 5 + Math.random() * 5, (Math.random() - 0.5) * 5);
    leftWingDebris.angularVel = new THREE.Vector3(0.1, 0.15, 0.06);
    this.scene.add(leftWingDebris);
    this.debrisPieces.push(leftWingDebris);

    // 3. 우측 주익 잔해
    const rightWingDebris = new THREE.Mesh(new THREE.BoxGeometry(16 * scale, 0.5 * scale, 5 * scale), burningWingMat);
    rightWingDebris.position.copy(pos).add(new THREE.Vector3(9 * scale, 1, 0));
    rightWingDebris.velocity = new THREE.Vector3(7 + Math.random() * 5, 5 + Math.random() * 5, (Math.random() - 0.5) * 5);
    rightWingDebris.angularVel = new THREE.Vector3(-0.1, -0.15, 0.06);
    this.scene.add(rightWingDebris);
    this.debrisPieces.push(rightWingDebris);

    // 4. 동체 중앙 잔해
    const fuselageDebris = new THREE.Mesh(new THREE.CylinderGeometry(2.8 * scale, 2.8 * scale, 18 * scale, 16), scorchedMat);
    fuselageDebris.rotation.x = Math.PI / 2;
    fuselageDebris.position.copy(pos).add(new THREE.Vector3(0, 2, 2 * scale));
    fuselageDebris.velocity = new THREE.Vector3((Math.random() - 0.5) * 4, 3 + Math.random() * 3, -3);
    fuselageDebris.angularVel = new THREE.Vector3(0.04, 0.02, 0.08);
    this.scene.add(fuselageDebris);
    this.debrisPieces.push(fuselageDebris);

    // 5. 엔진 잔해들 (구르고 튕김)
    for (let e = 0; e < 2; e++) {
      const engDebris = new THREE.Mesh(new THREE.CylinderGeometry(1.4 * scale, 1.4 * scale, 5 * scale, 12), scorchedMat);
      engDebris.rotation.x = Math.PI / 2;
      engDebris.position.copy(pos).add(new THREE.Vector3((e === 0 ? -7 : 7) * scale, 1, 0));
      engDebris.velocity = new THREE.Vector3((e === 0 ? -9 : 9), 6, -5 + Math.random() * 3);
      engDebris.angularVel = new THREE.Vector3(0.2, 0.1, 0.15);
      this.scene.add(engDebris);
      this.debrisPieces.push(engDebris);
    }
    return this.debrisPieces;
  },

  // 거대한 다단계 붉은 화염구, 이중 충격파, 방사형 스파크 스트릭 & 검은 항공유 연기 기둥
  createMassiveExplosion(pos) {
    // 1-A. 지면 방사형 충격파 링 (Ground Shockwave Ring - 먼지/열기 링)
    const shockRing = new THREE.Mesh(
      new THREE.RingGeometry(1.2, 4.4, 36),
      new THREE.MeshBasicMaterial({ color: 0xffedd5, transparent: true, opacity: 0.9, side: THREE.DoubleSide })
    );
    shockRing.rotation.x = -Math.PI / 2;
    shockRing.position.copy(pos);
    const shockFloorY = Number.isFinite(this._lastCrashGroundY) ? this._lastCrashGroundY + 0.4 : 1.2;
    shockRing.position.y = Math.max(shockFloorY, pos.y - 2.0);
    shockRing.isShockwave = true;
    shockRing.life = 0.92;
    this.particles.push(shockRing);
    this.scene.add(shockRing);

    // 1-B. 입체 경사 충격파 링 (3D Pressure Wave Ring - 붉은 열파)
    const blastRing = new THREE.Mesh(
      new THREE.RingGeometry(0.8, 3.0, 32),
      new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.75, side: THREE.DoubleSide })
    );
    blastRing.rotation.set(Math.PI / 3.2, 0, Math.PI / 6);
    blastRing.position.copy(pos);
    blastRing.position.y += 1.5;
    blastRing.isShockwave = true;
    blastRing.life = 0.72;
    this.particles.push(blastRing);
    this.scene.add(blastRing);

    // 1-C. 중심부 섬광 코어 (Incandescent Flash Core)
    const flashCore = new THREE.Mesh(
      new THREE.SphereGeometry(5.2, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xfef3c7, transparent: true, opacity: 0.92 })
    );
    flashCore.position.copy(pos);
    flashCore.position.y += 1.0;
    flashCore.isShockwave = true;
    flashCore.life = 0.48;
    this.particles.push(flashCore);
    this.scene.add(flashCore);

    // 2. 다단계 실제 항공유 화염구 (Soft Volumetric Fireball Sprites)
    const fireColors = [0xffedd5, 0xfbbf24, 0xf97316, 0xef4444, 0xdc2626];
    for (let i = 0; i < 48; i++) {
      const color = fireColors[Math.floor(Math.random() * fireColors.length)];
      const p = this.createSoftParticleSprite('fire', {
        color,
        opacity: 0.88,
        scale: 8 + Math.random() * 10,
        growRate: 2.4,
        life: 0.85 + Math.random() * 0.45
      });
      if (!p) continue;
      p.position.copy(pos);
      const angle = Math.random() * Math.PI * 2;
      const spd = 3.2 + Math.random() * 6.8;
      p.velocity = new THREE.Vector3(Math.cos(angle) * spd, 2.5 + Math.random() * 6.0, Math.sin(angle) * spd);
      this.particles.push(p);
      this.scene.add(p);
    }

    // 3. 방사형 충격 불꽃 스트릭 (High-Velocity Red-Orange Ember Streaks)
    const streakGeo = new THREE.BoxGeometry(0.18, 0.18, 2.1);
    const streakColors = [0xdc2626, 0xef4444, 0xf97316, 0xfbbf24];
    for (let k = 0; k < 32; k++) {
      const color = streakColors[Math.floor(Math.random() * streakColors.length)];
      const streak = new THREE.Mesh(streakGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 }));
      streak.position.copy(pos);
      streak.position.y += 1.0;
      const theta = Math.random() * Math.PI * 2;
      const elev = 0.15 + Math.random() * 0.95;
      const spd = 8.5 + Math.random() * 9.5;
      const vx = Math.cos(theta) * Math.cos(elev) * spd;
      const vy = Math.sin(elev) * spd;
      const vz = Math.sin(theta) * Math.cos(elev) * spd;
      streak.velocity = new THREE.Vector3(vx, vy, vz);
      if (typeof streak.lookAt === 'function') {
        streak.lookAt(pos.x + vx, pos.y + 1.0 + vy, pos.z + vz);
      }
      streak.life = 0.55 + Math.random() * 0.35;
      this.particles.push(streak);
      this.scene.add(streak);
    }

    // 4. 하늘로 치솟는 짙은 검은 항공유 연기 기둥 (Soft Billowing Jet-Fuel Smoke Column)
    const smokeColors = [0x0f172a, 0x1e293b, 0x334155, 0x3f3f46];
    for (let s = 0; s < 42; s++) {
      const color = smokeColors[Math.floor(Math.random() * smokeColors.length)];
      const smoke = this.createSoftParticleSprite('smoke', {
        color,
        opacity: 0.72,
        scale: 12 + Math.random() * 14,
        growRate: 3.1,
        life: 1.9 + Math.random() * 1.1
      });
      if (!smoke) continue;
      smoke.position.copy(pos);
      smoke.position.x += (Math.random() - 0.5) * 10;
      smoke.position.z += (Math.random() - 0.5) * 10;
      smoke.velocity = new THREE.Vector3((Math.random() - 0.5) * 2.2, 4.5 + Math.random() * 6.0, (Math.random() - 0.5) * 2.2);
      this.particles.push(smoke);
      this.scene.add(smoke);
    }
  },

  createDentSparks(pos) {
    // 충격 지점 미니 펄스 링 + 방사형 금속 불꽃 스트릭
    const pulseRing = new THREE.Mesh(
      new THREE.RingGeometry(0.4, 1.4, 24),
      new THREE.MeshBasicMaterial({ color: 0xfed7aa, transparent: true, opacity: 0.82, side: THREE.DoubleSide })
    );
    pulseRing.rotation.x = -Math.PI / 2;
    pulseRing.position.copy(pos);
    pulseRing.position.y += 1.2;
    pulseRing.isShockwave = true;
    pulseRing.life = 0.45;
    this.particles.push(pulseRing);
    this.scene.add(pulseRing);

    const pGeo = new THREE.BoxGeometry(0.18, 0.18, 1.1);
    const sparkColors = [0xef4444, 0xf97316, 0xfbbf24];
    for (let i = 0; i < 24; i++) {
      const color = sparkColors[i % sparkColors.length];
      const p = new THREE.Mesh(pGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 }));
      p.position.copy(pos);
      p.position.y += 1.2;
      const vx = (Math.random() - 0.5) * 5.0;
      const vy = 0.8 + Math.random() * 3.8;
      const vz = (Math.random() - 0.5) * 5.0;
      p.velocity = new THREE.Vector3(vx, vy, vz);
      if (typeof p.lookAt === 'function') p.lookAt(pos.x + vx, pos.y + 1.2 + vy, pos.z + vz);
      p.life = 0.48 + Math.random() * 0.18;
      this.particles.push(p);
      this.scene.add(p);
    }
  },

  createBellySparks() {
    if (!this.isBellySliding || this.speed < 0.2) return;
    if (this.particles.length > 50) return;
    const pGeo = this.sharedExhaustGeo || new THREE.BoxGeometry(0.4, 0.4, 0.8);
    const pMat = this.exhaustMatFull || new THREE.MeshBasicMaterial({ color: 0xffedd5 });
    for (let i = 0; i < 2; i++) {
      const p = new THREE.Mesh(pGeo, pMat);
      p.position.copy(this.planeGroup.position);
      p.position.y = 0.5;
      p.velocity = new THREE.Vector3((Math.random() - 0.5) * 2, Math.random() * 1.2, (Math.random() - 0.5) * 2);
      p.life = 0.25;
      this.particles.push(p);
      this.scene.add(p);
    }
  },

  createJetExhaustParticles() {
    // 정상 이륙 및 비행 시 비현실적인 사각형 화염/배기 큐브 파티클 방출 비활성화
    // (실제 엔진 화재 비상 상황은 emergency.js의 createEngineFireParticles 및 damage emitPartParticles에서 처리)
    return;
  },

  // ----------------------------------------------------------------
  // 11. 공항 건물 및 산악·언덕 지형 충돌 검사 (고도별 스킵 및 성능 최적화)
  // ----------------------------------------------------------------
  checkObstacleCollisions() {
    if (this.isDestroyed || !this.planeGroup) return;

    const planePos = this.planeGroup.position;
    const currentKmh = this.speed * 280;

    // 0) 3D Tiles 실제 건물·구조물·지면 메쉬 정밀 충돌 검사 (도쿄/전세계 포토그래메트리 빌딩 및 지면 투과 방지)
    if (this.geoLayer && typeof this.getGeoTilesSurfaceHit === 'function') {
      const tileHit = this.getGeoTilesSurfaceHit(planePos, this.planeGroup.quaternion);
      if (tileHit) {
        if (currentKmh > 55 || tileHit.isBelowSurface) {
          this.triggerExplosion(`${tileHit.collider.name} 정면 충돌 폭발`, { crashGroundY: tileHit.terrainY });
          return;
        } else {
          this.applyNoseDent();
          this.speed = -0.15;
          const backward = new THREE.Vector3(0, 0, 1).applyQuaternion(this.planeGroup.quaternion);
          this.planeGroup.position.addScaledVector(backward, 4.0);
          return;
        }
      }
    }

    // 1) 산악·언덕 지형 충돌 검사 (최고봉 ~2,050m 이하 구간, 기체 중심+기수+미부+양날개+동체하부 다점 검사)
    if (planePos.y <= 2500 && typeof this.getTerrainColliderHit === 'function') {
      const isHeli = typeof this.isHelicopterPlane === 'function' && this.isHelicopterPlane(this.currentPlaneType);
      if (!this._terrainProbeVec) this._terrainProbeVec = new THREE.Vector3();
      if (!this._terrainProbeOffsets) {
        this._terrainProbeOffsets = [
          { x: 0, y: 0, z: 0, clearance: 6.0 },
          { x: 0, y: -3.2, z: 0, clearance: 2.5 },
          { x: 0, y: 0, z: -20, clearance: 4.0 },
          { x: 0, y: 2.5, z: 20, clearance: 4.0 },
          { x: -20, y: 0, z: 2, clearance: 4.0 },
          { x: 20, y: 0, z: 2, clearance: 4.0 }
        ];
      }
      if (!this._heliTerrainProbeOffsets) {
        this._heliTerrainProbeOffsets = [
          { x: 0, y: 0, z: 0, clearance: 1.2 },
          { x: 0, y: 0, z: -4.2, clearance: 1.0 },
          { x: 0, y: 0.4, z: 4.8, clearance: 1.0 },
          { x: -4.0, y: 1.2, z: 0, clearance: 0.8 },
          { x: 4.0, y: 1.2, z: 0, clearance: 0.8 }
        ];
      }
      const q = this.planeGroup.quaternion;
      const probe = this._terrainProbeVec;
      const offsets = isHeli ? this._heliTerrainProbeOffsets : this._terrainProbeOffsets;
      for (let i = 0; i < offsets.length; i++) {
        const o = offsets[i];
        probe.set(o.x, o.y, o.z).applyQuaternion(q).add(planePos);
        const terrainHit = this.getTerrainColliderHit(probe.x, probe.y, probe.z, o.clearance);
        if (terrainHit) {
          if (currentKmh > 55) {
            this.triggerExplosion(`${terrainHit.collider.name} 정면 충돌 폭발`);
            return;
          } else {
            this.applyNoseDent();
            this.speed = -0.15;
            const backward = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
            this.planeGroup.position.addScaledVector(backward, 4.0);
            return;
          }
        }
      }
    }

    this.collisionFrameCount = (this.collisionFrameCount || 0) + 1;
    if (this.collisionFrameCount % 2 !== 0) return; // 건물 충돌은 2프레임에 1회 검사

    // 2) 공항/도심 건물 충돌 검사 (최고층 엘시티 411m 이상이면 스킵)
    if (planePos.y > 450) return;

    // 비행기 중심 기준 충돌 스피어
    const planeSphere = new THREE.Sphere(planePos, 8.0);

    for (let i = 0; i < this.obstacles.length; i++) {
      const obs = this.obstacles[i];
      if (obs.box.intersectsSphere(planeSphere)) {
        if (currentKmh > 55) {
          // 시속 55km 이상 고속 격돌: 대폭발!
          this.triggerExplosion(`${obs.name} 건물 정면 충돌 폭발`);
          return;
        } else {
          // 시속 55km 이하 천천히 부딪힘: 앞쪽 찌그러짐 & 뒤로 튕김!
          this.applyNoseDent();
          this.speed = -0.15;
          const backward = new THREE.Vector3(0, 0, 1).applyQuaternion(this.planeGroup.quaternion);
          this.planeGroup.position.addScaledVector(backward, 4.0);
          break;
        }
      }
    }
  },

  // 잔해 조각 물리 (Debris Gravity, Air Drag & Ground Settle)
  updateDebrisPhysics(dt) {
    if (this.isDestroyed) updateCrashSiteEffects(this, dt);
    const airDrag = Math.max(0.0, 1.0 - dt * 1.1);
    this.debrisPieces.forEach(p => {
      if (p.velocity) {
        p.position.add(p.velocity.clone().multiplyScalar(dt * 15));
        p.velocity.x *= airDrag;
        p.velocity.z *= airDrag;
        p.velocity.y -= 9.8 * dt * 2.2; // 중력

        // 지면 바운스 및 마찰 정착 (과도한 분산 방지)
        const debrisFloorY = Number.isFinite(this._lastCrashGroundY)
          ? this._lastCrashGroundY + 0.4
          : 1.0;
        if (p.position.y <= debrisFloorY) {
          p.position.y = debrisFloorY;
          p.velocity.y = Math.abs(p.velocity.y) > 0.35 ? -p.velocity.y * 0.25 : 0;
          p.velocity.x *= 0.62;
          p.velocity.z *= 0.62;
          if (p.angularVel) p.angularVel.multiplyScalar(0.75);
        }
      }
      if (p.angularVel) {
        p.rotation.x += p.angularVel.x;
        p.rotation.y += p.angularVel.y;
        p.rotation.z += p.angularVel.z;
      }
    });
  },

  // 파티클 & 충격파 업데이트
  updateParticles(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= (p.isContrail ? 0.012 : (p.isSoftSmoke ? 0.018 : 0.02));

      if (p.isShockwave) {
        p.scale.multiplyScalar(1.08);
        p.material.opacity = p.life;
      } else if (p.isSoftSmoke || p.isSoftFire) {
        if (p.velocity) p.position.addScaledVector(p.velocity, dt * 12);
        const progress = 1 - Math.max(0, p.life / (p.maxLife || 1));
        const scale = (p.baseScale || 3) * (1 + progress * ((p.growRate || 2.5) - 1));
        p.scale.set(scale, scale, 1);
        if (p.material) {
          p.material.opacity = (p.baseOpacity || 0.65) * Math.max(0, 1 - progress * progress);
          if (p.material.rotation !== undefined && p.spinSpeed) {
            p.material.rotation += p.spinSpeed * dt;
          }
        }
      } else if (p.isContrail) {
        p.scale.multiplyScalar(1.02);
        p.material.opacity = p.life * 0.45;
      } else {
        if (p.velocity) p.position.add(p.velocity.clone().multiplyScalar(dt * 12));
        p.scale.setScalar(Math.max(0.01, p.life));
      }

      if (p.life <= 0) {
        this.scene.remove(p);
        if (p.disposeMaterial && p.material && typeof p.material.dispose === 'function') {
          p.material.dispose();
        }
        this.particles.splice(i, 1);
      }
    }
  }

  });
})();

