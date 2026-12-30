/**
 * Sky Jet Explorer 3D - In-Flight Emergency Scenarios, Bird Strikes, Engine Fires & Windshear
 * Subsystem: emergency (7 methods)
 */

(function() {
  'use strict';

  Object.assign(AirplaneGame.prototype, {
  // ----------------------------------------------------------------
  // 13. 비상 상황 시나리오 시스템 (In-Flight Emergency Scenarios)
  // ----------------------------------------------------------------
  toggleEmergencyPanel() {
    if (!this.emergencyPanel) this.emergencyPanel = document.getElementById('emergency-panel');
    if (this.emergencyPanel) {
      this.emergencyPanel.classList.toggle('hidden');
    }
  },

  triggerEmergency(type) {
    if (type === 'random') {
      const types = ['engine_fire', 'bird_strike', 'windshear', 'gear_failure'];
      type = types[Math.floor(Math.random() * types.length)];
    }

    if (type === 'none' || type === 'clear') {
      this.clearEmergency();
      return;
    }

    this.currentEmergency = type;
    this.emergencyTimer = 0;
    this.emergencyBonusGiven = false;

    // 패널 닫기
    if (this.emergencyPanel) {
      this.emergencyPanel.classList.add('hidden');
    }

    switch (type) {
      case 'engine_fire':
        this.throttle = Math.min(0.5, this.throttle);
        this.triggerGPWS('EMERGENCY', '🔥 ENGINE 1 FIRE!', '비대칭 추력 발생! D 키로 균형 유지 및 비상착륙하십시오', 'danger');
        this.speakGPWS('ENGINE FIRE');
        this.playGPWSWhoopSiren();
        this.showPopup('🚨 1번 엔진 화재 발생! 추력이 저하되고 기체가 좌측으로 쏠립니다!');
        this.triggerPassengerReaction('emergency_engine_fire');
        break;

      case 'bird_strike':
        this.createBirdStrikeEffect();
        this.throttle = 0;
        this.screenShake = 1.2;
        this.playMetalCrunchSound();
        this.triggerGPWS('EMERGENCY', '🦅 DUAL ENGINE FAILURE!', '버드 스트라이크로 전 엔진 정지! 무동력 활공 비상착륙하십시오', 'danger');
        this.speakGPWS('DUAL ENGINE FAILURE');
        this.playGPWSWhoopSiren();
        this.showPopup('🦅 버드 스트라이크! 조류 충돌로 전 엔진이 정지되었습니다. 무동력 활공으로 착륙하세요!');
        this.triggerPassengerReaction('emergency_bird_strike');
        break;

      case 'windshear':
        this.screenShake = 1.6;
        this.triggerGPWS('WINDSHEAR', '🌪️ WINDSHEAR AHEAD!', '급격한 하강 기류! 스페이스바로 최대 출력 및 기수 상승!', 'danger');
        this.speakGPWS('WINDSHEAR, WINDSHEAR');
        this.playGPWSWhoopSiren();
        this.showPopup('🌪️ 마이크로버스트 윈드시어 조우! 강력한 하강 기류에 맞서 출력을 최대로 올리세요!');
        this.triggerPassengerReaction('emergency_windshear');
        break;

      case 'gear_failure':
        this.gearExtended = false;
        this.isGearCollapsed = true;
        this.gearPhase = 'COLLAPSED';
        this.updateGearUI('고장 (FAIL)', 'gear-warn');
        this.landingGears.forEach(g => {
          if (g.userData && g.userData.strutPivot) g.userData.strutPivot.visible = false;
          else g.visible = false;
        });
        this.triggerGPWS('GEAR', '🛞 LANDING GEAR HYDRAULIC FAILURE!', '랜딩 기어 전개 불가! 동체 비상착륙(Belly Landing)을 준비하십시오', 'gear-warn');
        this.speakGPWS('GEAR FAILURE');
        this.playCautionChime();
        this.showPopup('🛞 유압 시스템 고장으로 랜딩 기어가 전개되지 않습니다! 동체 비상 착륙을 시도하세요!');
        this.triggerPassengerReaction('emergency_gear_failure');
        break;

      case 'tail_loss':
        this.triggerTailFinBreakoff();
        break;

      case 'in_flight_breakup':
        this.triggerInFlightBreakup();
        break;
    }
  },

  resetTailstrikeState() {
    this.hasTakeoffTailstrike = false;
    this.tailFinDetached = false;
    this.tailstrikeFailureMode = null;
    this.tailBulkheadTriggerAltM = 1600;
    if (Array.isArray(this._detachedTailNodes)) {
      for (const node of this._detachedTailNodes) {
        if (node) node.visible = true;
      }
    }
    this._detachedTailNodes = [];

    if (Array.isArray(this._detachedTailGeometryBackups)) {
      for (const entry of this._detachedTailGeometryBackups) {
        if (!entry || !entry.mesh || !entry.mesh.geometry) continue;
        const geom = entry.mesh.geometry;
        geom.setIndex(entry.origIndex || null);
        if (Array.isArray(entry.origGroups) && entry.origGroups.length > 0 && typeof geom.clearGroups === 'function') {
          geom.clearGroups();
          for (const g of entry.origGroups) {
            geom.addGroup(g.start, g.count, g.materialIndex);
          }
        }
      }
    }
    this._detachedTailGeometryBackups = [];

    if (this._detachedTailDebrisGroup) {
      if (this.scene && typeof this.scene.remove === 'function') {
        this.scene.remove(this._detachedTailDebrisGroup);
      }
      if (Array.isArray(this.debrisPieces)) {
        const idx = this.debrisPieces.indexOf(this._detachedTailDebrisGroup);
        if (idx >= 0) this.debrisPieces.splice(idx, 1);
      }
      this._detachedTailDebrisGroup = null;
    }
  },

  recordTakeoffTailstrike() {
    if (this.hasTakeoffTailstrike || this.tailFinDetached || this.isDestroyed) return false;
    this.hasTakeoffTailstrike = true;
    this.tailFinDetached = false;
    // 테일스트라이크 부실 수리/균열 진행 결과를 랜덤 결정 (플레이어에게는 비공개):
    //  - 'tail_loss': JAL 123편식 격벽 파열 → 꼬리날개 이탈, 유압 상실 (비상착륙 시도 가능)
    //  - 'breakup'  : CAL 611편식 금속 피로 균열 → 고고도에서 공중 분해 (생존 불가)
    this.tailstrikeFailureMode = Math.random() < 0.5 ? 'tail_loss' : 'breakup';
    this.tailBulkheadTriggerAltM = this.tailstrikeFailureMode === 'breakup'
      ? 2000 + Math.round(Math.random() * 500)
      : 1500 + Math.round(Math.random() * 400);
    if (typeof this.applyBodyDamageEvent === 'function') {
      this.applyBodyDamageEvent('tail', 'damaged');
    } else if (this.partDamage) {
      this.partDamage.tail = 'damaged';
    }
    if (typeof this.showPopup === 'function') {
      this.showPopup('⚠️ [테일 스트라이크] 이륙 중 꼬리 지면 접촉! 후방 압력 격벽 균열 — 고고도 상승 시 파손 위험!');
    }
    return true;
  },

  checkTailstrikeAltitudeFailure() {
    if (!this.hasTakeoffTailstrike || this.tailFinDetached || this.isDestroyed || this.isOnGround) return false;
    if (this.currentEmergency === 'in_flight_breakup') return false;
    if (!this.planeGroup) return false;
    const altM = Math.max(0, this.planeGroup.position.y - (this.groundY || 6.84));
    const triggerAlt = this.tailBulkheadTriggerAltM || 1600;
    if (altM >= triggerAlt) {
      if (this.tailstrikeFailureMode === 'breakup') this.triggerInFlightBreakup();
      else this.triggerTailFinBreakoff();
      return true;
    }
    return false;
  },

  // 중화항공(CAL 611)식 공중 분해: 부실 수리된 꼬리 부위 피로 균열이 한계에 도달해
  // 후방 동체가 떨어져 나간 뒤 기체가 연쇄 파괴된다. 짧은 분해 시퀀스 후 추락 처리.
  triggerInFlightBreakup() {
    if (this.isDestroyed || this.currentEmergency === 'in_flight_breakup') return false;
    this.currentEmergency = 'in_flight_breakup';
    this.emergencyTimer = 0;
    this.emergencyBonusGiven = true; // 비상착륙 보너스 대상 아님
    this.hasTakeoffTailstrike = true;
    this.partDamage = this.partDamage || {
      nose: 'normal', belly: 'normal', tail: 'normal',
      wingL: 'normal', wingR: 'normal', engineL: 'normal', engineR: 'normal'
    };
    this.partDamage.tail = 'failed';
    this.screenShake = Math.max(this.screenShake || 0, 1.8);

    // 꼬리 구조물 분리 연출 (수직꼬리날개 절단 + 파편)
    const detachResult = typeof this.detachVerticalTailFinGeometry === 'function'
      ? this.detachVerticalTailFinGeometry()
      : { removedTriangles: 0 };
    this.spawnDetachedTailFinDebris(detachResult.removedTriangles > 0);

    if (typeof this.playMetalCrunchSound === 'function') this.playMetalCrunchSound();
    if (typeof this.playGPWSWhoopSiren === 'function') this.playGPWSWhoopSiren();
    if (typeof this.triggerGPWS === 'function') {
      this.triggerGPWS(
        'EMERGENCY',
        '💥 STRUCTURAL FAILURE! AFT FUSELAGE BREAKING UP!',
        '꼬리 부위 피로 균열 파열! 기체가 공중 분해되고 있습니다!',
        'danger'
      );
    }
    if (typeof this.speakGPWS === 'function') this.speakGPWS('STRUCTURAL FAILURE');
    if (typeof this.showPopup === 'function') {
      this.showPopup('💥 [공중 분해] 부실 수리된 꼬리 부위 금속 피로 파단! 기체가 분해됩니다!');
    }
    if (typeof this.triggerPassengerReaction === 'function') {
      this.triggerPassengerReaction('emergency_engine_fire');
    }
    return true;
  },

  detachVerticalTailFinGeometry() {
    if (!this.planeGroup || typeof THREE === 'undefined' || !THREE.Box3 || !THREE.Matrix4) {
      return { removedTriangles: 0, detachedGroup: null };
    }
    this._detachedTailGeometryBackups = this._detachedTailGeometryBackups || [];
    if (typeof this.planeGroup.updateMatrixWorld === 'function') {
      this.planeGroup.updateMatrixWorld(true);
    }
    if (!this.planeGroup.matrixWorld) {
      return { removedTriangles: 0, detachedGroup: null };
    }

    const planeInv = new THREE.Matrix4().copy(this.planeGroup.matrixWorld).invert();
    const localBox = new THREE.Box3();
    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const vC = new THREE.Vector3();
    const meshToPlane = new THREE.Matrix4();

    const meshes = [];
    if (typeof this.planeGroup.traverse === 'function') {
      this.planeGroup.traverse((obj) => {
        if (!obj || !obj.isMesh || !obj.visible || !obj.geometry) return;
        const posAttr = obj.geometry.attributes && obj.geometry.attributes.position;
        if (!posAttr || posAttr.count < 3) return;
        meshes.push(obj);
        meshToPlane.multiplyMatrices(planeInv, obj.matrixWorld);
        for (let i = 0; i < posAttr.count; i++) {
          vA.fromBufferAttribute(posAttr, i).applyMatrix4(meshToPlane);
          localBox.expandByPoint(vA);
        }
      });
    }

    if (localBox.isEmpty()) return { removedTriangles: 0, detachedGroup: null };

    const length = localBox.max.z - localBox.min.z;
    const height = localBox.max.y - localBox.min.y;
    const span = localBox.max.x - localBox.min.x;

    // Plane-local vertical stabilizer clip box (+Z = tail, +Y = up, X = 0 centerline).
    // Slices off the entire vertical fin (like JAL 123) while keeping fuselage & horizontal stabilizers intact.
    const type = (this.currentPlaneType || 'a320').toLowerCase();
    const registry = this.aircraftRegistry || (typeof globalThis !== 'undefined' ? globalThis.DEFAULT_AIRCRAFT_REGISTRY : null);
    const yRatio = registry ? registry.get(type).damageProfile.tailClipYRatio : 0.52;
    const zMin = localBox.max.z - length * 0.28;
    const yBase = localBox.max.y - height * yRatio;
    const xMax = Math.max(1.6, span * 0.05);

    const detachedGroup = typeof THREE.Group === 'function' ? new THREE.Group() : null;
    let totalRemoved = 0;

    for (const mesh of meshes) {
      const geom = mesh.geometry;
      const posAttr = geom.attributes.position;
      const origIndex = geom.index;
      const origGroups = Array.isArray(geom.groups)
        ? geom.groups.map((g) => ({ start: g.start, count: g.count, materialIndex: g.materialIndex }))
        : [];
      const indexCount = origIndex ? origIndex.count : posAttr.count;
      if (Math.floor(indexCount / 3) <= 0) continue;

      meshToPlane.multiplyMatrices(planeInv, mesh.matrixWorld);
      const kept = [];
      const detached = [];
      const newGroups = [];

      const isFinTriangle = (ia, ib, ic) => {
        vA.fromBufferAttribute(posAttr, ia).applyMatrix4(meshToPlane);
        vB.fromBufferAttribute(posAttr, ib).applyMatrix4(meshToPlane);
        vC.fromBufferAttribute(posAttr, ic).applyMatrix4(meshToPlane);
        const cx = (vA.x + vB.x + vC.x) / 3;
        const cy = (vA.y + vB.y + vC.y) / 3;
        const cz = (vA.z + vB.z + vC.z) / 3;
        const jagged = Math.sin(cz * 1.3) * 0.35;
        return cz >= zMin && cy >= (yBase + jagged) && Math.abs(cx) <= xMax;
      };

      if (origGroups.length > 0 && Array.isArray(mesh.material)) {
        for (const g of origGroups) {
          const groupStart = kept.length;
          const end = Math.min(indexCount, g.start + g.count);
          for (let i = g.start; i + 2 < end; i += 3) {
            const ia = origIndex ? origIndex.getX(i) : i;
            const ib = origIndex ? origIndex.getX(i + 1) : i + 1;
            const ic = origIndex ? origIndex.getX(i + 2) : i + 2;
            if (isFinTriangle(ia, ib, ic)) detached.push(ia, ib, ic);
            else kept.push(ia, ib, ic);
          }
          const groupCount = kept.length - groupStart;
          if (groupCount > 0) {
            newGroups.push({ start: groupStart, count: groupCount, materialIndex: g.materialIndex });
          }
        }
      } else {
        for (let i = 0; i + 2 < indexCount; i += 3) {
          const ia = origIndex ? origIndex.getX(i) : i;
          const ib = origIndex ? origIndex.getX(i + 1) : i + 1;
          const ic = origIndex ? origIndex.getX(i + 2) : i + 2;
          if (isFinTriangle(ia, ib, ic)) detached.push(ia, ib, ic);
          else kept.push(ia, ib, ic);
        }
      }

      if (detached.length === 0) continue;

      totalRemoved += detached.length / 3;
      this._detachedTailGeometryBackups.push({ mesh, origIndex, origGroups });

      geom.setIndex(kept);
      if (origGroups.length > 0 && Array.isArray(mesh.material) && typeof geom.clearGroups === 'function') {
        geom.clearGroups();
        for (const g of newGroups) geom.addGroup(g.start, g.count, g.materialIndex);
      }

      if (detachedGroup && typeof THREE.BufferGeometry === 'function' && typeof THREE.Mesh === 'function') {
        const pieceGeom = new THREE.BufferGeometry();
        for (const attrName of Object.keys(geom.attributes)) {
          pieceGeom.setAttribute(attrName, geom.attributes[attrName]);
        }
        pieceGeom.setIndex(detached);
        const pieceMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        const pieceMesh = new THREE.Mesh(pieceGeom, pieceMat);
        pieceMesh.applyMatrix4(meshToPlane);
        detachedGroup.add(pieceMesh);
      }
    }

    if (totalRemoved > 0 && detachedGroup && this.scene) {
      detachedGroup.position.copy(this.planeGroup.position);
      detachedGroup.quaternion.copy(this.planeGroup.quaternion);
      const backward = new THREE.Vector3(0, 0, 1).applyQuaternion(this.planeGroup.quaternion);
      detachedGroup.velocity = backward.multiplyScalar(1.8).add(new THREE.Vector3((Math.random() - 0.5) * 0.6, 0.35, 0));
      detachedGroup.angularVel = new THREE.Vector3(0.06, 0.09, 0.11);
      if (Array.isArray(this.debrisPieces)) this.debrisPieces.push(detachedGroup);
      this.scene.add(detachedGroup);
      this._detachedTailDebrisGroup = detachedGroup;
    }

    return { removedTriangles: totalRemoved, detachedGroup: totalRemoved > 0 ? detachedGroup : null };
  },

  spawnDetachedTailFinDebris(skipBoxFallback = false) {
    if (!this.scene || !this.planeGroup || typeof THREE === 'undefined') return;
    const pos = this.planeGroup.position;
    const quat = this.planeGroup.quaternion;
    const tailOffset = new THREE.Vector3(0, 3.2, 16.0).applyQuaternion(quat);
    const tailWorld = pos.clone().add(tailOffset);
    const backward = new THREE.Vector3(0, 0, 1).applyQuaternion(quat);

    // 1. 지오메트리 추출 파편이 없을 때만 폴백 수직꼬리날개 파편 메쉬 생성
    if (!skipBoxFallback && typeof THREE.BoxGeometry === 'function' && typeof THREE.MeshStandardMaterial === 'function') {
      const finGeo = new THREE.BoxGeometry(0.65, 5.8, 4.6);
      const finMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35, metalness: 0.4 });
      const finMesh = new THREE.Mesh(finGeo, finMat);
      finMesh.position.copy(tailWorld);
      finMesh.quaternion.copy(quat);
      finMesh.velocity = backward.clone().multiplyScalar(1.8).add(new THREE.Vector3((Math.random() - 0.5) * 0.6, 0.35, 0));
      finMesh.angularVel = new THREE.Vector3(0.06, 0.09, 0.11);
      if (Array.isArray(this.debrisPieces)) this.debrisPieces.push(finMesh);
      this.scene.add(finMesh);
    }

    // 2. 고고도 급감압 백색 안개 & 기체 파편 파티클 분출
    if (typeof this.emitPartParticles === 'function') {
      this.emitPartParticles('tail', 'spark', 14);
      this.emitPartParticles('tail', 'smoke', 12);
    }
  },

  triggerTailFinBreakoff() {
    if (this.tailFinDetached || this.isDestroyed) return false;
    this.tailFinDetached = true;
    this.currentEmergency = 'tail_loss';
    this.emergencyTimer = 0;
    this.emergencyBonusGiven = false;
    this.partDamage = this.partDamage || {
      nose: 'normal', belly: 'normal', tail: 'normal',
      wingL: 'normal', wingR: 'normal', engineL: 'normal', engineR: 'normal'
    };
    this.partDamage.tail = 'failed';
    this.hullIntegrity = Math.max(20, (this.hullIntegrity || 100) - 35);
    this.screenShake = Math.max(this.screenShake || 0, 1.6);

    // 수직꼬리날개 / 방향타 메쉬를 시각적으로 이탈 처리 (종료하지 않고 비행 계속 가능)
    this._detachedTailNodes = this._detachedTailNodes || [];
    const hideNode = (node) => {
      if (!node || !node.visible) return;
      node.visible = false;
      this._detachedTailNodes.push(node);
    };
    if (this.glbMovingPartsController && Array.isArray(this.glbMovingPartsController.controlPanels)) {
      for (const panel of this.glbMovingPartsController.controlPanels) {
        if (panel && panel.control === 'rudder' && panel.pivot) hideNode(panel.pivot);
      }
    }
    if (this.controlSurfaces && this.controlSurfaces.rudder) {
      hideNode(this.controlSurfaces.rudder);
    }
    if (this.planeGroup && typeof this.planeGroup.traverse === 'function') {
      this.planeGroup.traverse((obj) => {
        if (obj && obj.isMesh && /rudder|vstab|vertical.*stab|tail.*fin/i.test(obj.name || '')) {
          hideNode(obj);
        }
      });
    }

    // GLB 통합 메쉬에서 수직꼬리날개 전체 삼각형을 완전히 절단·분리 (JAL 123 방식)
    const detachResult = this.detachVerticalTailFinGeometry();
    this.spawnDetachedTailFinDebris(detachResult.removedTriangles > 0);

    if (typeof this.playMetalCrunchSound === 'function') this.playMetalCrunchSound();
    if (typeof this.playGearSnapSound === 'function') this.playGearSnapSound();
    if (typeof this.playGPWSWhoopSiren === 'function') this.playGPWSWhoopSiren();
    if (typeof this.triggerGPWS === 'function') {
      this.triggerGPWS(
        'EMERGENCY',
        '💥 TOTAL HYDRAULIC LOSS! TAIL FIN GONE!',
        '전 유압 상실 & 꼬리날개 이탈! 좌우는 요크, 상하(피치/고도)는 엔진 출력으로 조종해 비상착륙하십시오!',
        'danger'
      );
    }
    if (typeof this.speakGPWS === 'function') this.speakGPWS('HYDRAULIC FAILURE, TAIL DAMAGED');
    if (typeof this.showPopup === 'function') {
      this.showPopup('💥 [전 유압 상실 · 꼬리날개 이탈] 요크 상하 불능! 좌우는 요크, 상하는 엔진 출력(스로틀)으로 조종하세요!');
    }
    if (typeof this.triggerPassengerReaction === 'function') {
      this.triggerPassengerReaction('emergency_engine_fire');
    }
    return true;
  },

  clearEmergency() {
    this.currentEmergency = null;
    this.emergencyTimer = 0;
    this.resetTailstrikeState();
    this.isGearCollapsed = false;
    this.gearExtended = true;
    this.gearPhase = 'DOWN';
    this.updateGearUI('DOWN', 'gear-down');
    this.landingGears.forEach(g => {
      g.visible = true;
      if (g.userData) {
        if (g.userData.strutPivot) {
          g.userData.strutPivot.visible = true;
          g.userData.strutPivot.rotation.set(0, 0, 0);
        }
        if (g.userData.doorL) g.userData.doorL.rotation.set(0, 0, 0);
        if (g.userData.doorR) g.userData.doorR.rotation.set(0, 0, 0);
        if (g.userData.bogieBeam) g.userData.bogieBeam.rotation.set(0, 0, 0);
      }
    });
    this.clearGPWS();
    if (this.emergencyPanel) this.emergencyPanel.classList.add('hidden');
    this.showPopup('✅ 비상 상황 해제: 기체 및 모든 시스템이 정상화되었습니다.');
    this.triggerPassengerReaction('emergency_cleared');
  },

  // 조류 충돌 이펙트 (새 모양 파편 & 깃털 파티클)
  createBirdStrikeEffect() {
    const geo = new THREE.DodecahedronGeometry(0.35, 0);
    const featherColors = [0x475569, 0x1e293b, 0xffffff, 0x94a3b8];
    for (let i = 0; i < 30; i++) {
      const color = featherColors[Math.floor(Math.random() * featherColors.length)];
      const p = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 }));
      p.position.copy(this.planeGroup.position).add(new THREE.Vector3((Math.random() - 0.5) * 6, (Math.random() - 0.5) * 3, -8));
      p.velocity = new THREE.Vector3((Math.random() - 0.5) * 8, 2 + Math.random() * 4, 6 + Math.random() * 8);
      p.life = 0.8 + Math.random() * 0.4;
      this.particles.push(p);
      this.scene.add(p);
    }
  },

  // 1번 엔진 화염 & 연기 파티클 생성 (부드러운 소프트 빌보드 스프라이트)
  createEngineFireParticles() {
    if (!this.engineExhaustPoints || this.engineExhaustPoints.length === 0) return;
    const leftEnginePos = this.engineExhaustPoints[0].clone().applyQuaternion(this.planeGroup.quaternion).add(this.planeGroup.position);
    const backward = new THREE.Vector3(0, 0, 1).applyQuaternion(this.planeGroup.quaternion);

    // 1. 실제 항공유 붉은-주황 화염
    const fireColors = [0xfbbf24, 0xf97316, 0xef4444, 0xdc2626];
    const fireColor = fireColors[Math.floor(Math.random() * fireColors.length)];
    const fireP = typeof this.createSoftParticleSprite === 'function'
      ? this.createSoftParticleSprite('fire', {
          color: fireColor,
          opacity: 0.85,
          scale: 3.4 + Math.random() * 1.4,
          growRate: 1.7,
          life: 0.42 + Math.random() * 0.14
        })
      : null;
    if (fireP) {
      fireP.position.copy(leftEnginePos).add(new THREE.Vector3((Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.8));
      fireP.velocity = backward.clone().multiplyScalar(this.speed * 0.6 + 2.0).add(new THREE.Vector3((Math.random() - 0.5) * 1.5, Math.random() * 2.0, 0));
      this.particles.push(fireP);
      this.scene.add(fireP);
    }

    // 2. 부드럽게 퍼지는 짙은 검은 연기
    const smokeColors = [0x1e293b, 0x334155, 0x475569];
    const smokeColor = smokeColors[Math.floor(Math.random() * smokeColors.length)];
    const smokeP = typeof this.createSoftParticleSprite === 'function'
      ? this.createSoftParticleSprite('smoke', {
          color: smokeColor,
          opacity: 0.64,
          scale: 4.5 + Math.random() * 2.4,
          growRate: 3.6,
          life: 1.2 + Math.random() * 0.4
        })
      : null;
    if (smokeP) {
      smokeP.position.copy(leftEnginePos).add(new THREE.Vector3((Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 1.2, 2.0));
      smokeP.velocity = backward.clone().multiplyScalar(this.speed * 0.4 + 1.0).add(new THREE.Vector3((Math.random() - 0.5) * 1.6, 1.5 + Math.random() * 1.8, 0));
      this.particles.push(smokeP);
      this.scene.add(smokeP);
    }
  },

  // 비상 상황 실시간 물리 업데이트
  updateEmergency(dt) {
    if (!this.currentEmergency || this.isDestroyed) return;
    this.emergencyTimer += dt;

    switch (this.currentEmergency) {
      case 'engine_fire':
        // 추력 최대 50% 제한
        if (this.throttle > 0.5) {
          this.throttle = 0.5;
        }
        // 6-DOF 물리 코어 미연동 시에만 수동 요 모멘트 적용 (연동 시 EngineModel의 비대칭 추력 모멘트가 물리적으로 작용)
        if (!this._flight3dCore) {
          this.planeGroup.rotateY(0.0032);
        }
        // 화염 및 연기 지속 분출
        this.createEngineFireParticles();
        // 기체 미세 진동
        this.screenShake = Math.max(this.screenShake, 0.08);
        break;

      case 'in_flight_breakup':
        // 공중 분해: 극심한 진동 후 약 1.6초 뒤 기체 완전 파괴 (폭발·잔해 분산)
        this.screenShake = Math.max(this.screenShake, 1.2 + Math.min(0.8, this.emergencyTimer * 0.5));
        if (typeof this.emitPartParticles === 'function') {
          this.emitPartParticles('tail', 'spark', 3);
          this.emitPartParticles('tail', 'smoke', 3);
        }
        if (this.emergencyTimer >= 1.6) {
          this.triggerExplosion('고고도 압력 격벽 파열 공중 분해', {
            finding: '이륙 중 꼬리 접촉 부위가 부실하게 수리되어 금속 피로 균열이 누적되었고, 고고도에서 후방 동체와 꼬리 구조가 떨어져 나가며 기체가 공중에서 연쇄 분해되었습니다. (중화항공 611편식 공중 분해)'
          });
        }
        break;

      case 'bird_strike':
        // 전 엔진 정지: 스로틀 0 강제 유지
        this.throttle = 0;
        break;

      case 'windshear':
        // 6-DOF 코어가 활성화된 경우 getWindWorld가 3D 마이크로버스트 하강기류(-14 m/s)와 돌풍 전단을 자연스럽게 가함
        if (!this._flight3dCore) {
          const shearOsc = Math.sin(Date.now() * 0.007);
          const downdraft = (11.0 + shearOsc * 6.0) * dt;
          this.planeGroup.position.y -= downdraft;
          this.planeGroup.rotateZ(shearOsc * 0.005);
          this.planeGroup.rotateX(Math.cos(Date.now() * 0.005) * 0.004);
        }
        this.screenShake = Math.max(this.screenShake, 0.35);
        break;

      case 'gear_failure':
        // 기어가 나오지 않음 보장
        if (this.gearExtended) {
          this.gearExtended = false;
          this.landingGears.forEach(g => g.visible = false);
        }
        break;

      case 'tail_loss':
        // 꼬리날개 이탈 후 기체 떨림 및 감압 연기 지속 (조종 불능 종료 없이 비상착륙 시도 가능)
        this.screenShake = Math.max(this.screenShake, 0.12);
        if (!this._flight3dCore && !this.isOnGround && this.planeGroup) {
          const osc = Math.sin(this.emergencyTimer * 1.45);
          this.planeGroup.rotateY(osc * 0.0028);
          this.planeGroup.rotateZ(Math.cos(this.emergencyTimer * 1.45) * 0.0022);
        }
        break;
    }
  },

  // 영웅적 비상착륙 성공 판정
  checkEmergencyLandingSuccess(landingType) {
    if (!this.currentEmergency || this.emergencyBonusGiven || this.isDestroyed) return;

    this.emergencyBonusGiven = true;
    this.score += 3000;

    const titles = {
      engine_fire: '🔥 1번 엔진 화재 극복 착륙',
      bird_strike: '🦅 버드 스트라이크 무동력 활공 착륙',
      windshear: '🌪️ 마이크로버스트 윈드시어 돌파 착륙',
      gear_failure: '🛞 기어 고장 동체 비상착륙 (Belly Landing)',
      tail_loss: '💥 꼬리날개 파손(테일스트라이크 격벽 파열) 기적의 비상착륙'
    };
    const emTitle = titles[this.currentEmergency] || '비상 상황 안전 착륙';

    const landingNames = {
      amphibian_water: '해상 안전 착수',
      water_ditching: '허드슨강의 기적! 해상 비상착수',
      belly_landing: '불꽃 튀는 동체 비상착륙',
      runway_landing: '활주로 비상착륙'
    };
    const landName = landingNames[landingType] || '안전 착륙';

    this.showPopup(`🏆 영웅적 착륙 성공! (+3,000점) [${emTitle}]`);
    this.playCautionChime();
    this.triggerPassengerReaction('emergency_landing_success');

    setTimeout(() => {
      this.showLobbyResult({
        title: '🏆 HEROIC EMERGENCY LANDING',
        html: `
          <span style="color:#f59e0b; font-weight:800; font-size:18px;">${emTitle} 성공!</span><br>
          방식: <strong style="color:#38bdf8;">${landName}</strong><br>
          비상 상황 속에서도 침착한 조종술로 승객 전원의 생명을 구했습니다.<br>
          <span style="color:#10b981; font-weight:700;">🎖️ 비상착륙 특별 보너스: +3,000점 획득!</span>
        `,
        primaryLabel: '게이트에서 다시 시작 🔄',
        phaseLabel: '다시 이륙'
      });
    }, 1800);
  }

  });
})();

