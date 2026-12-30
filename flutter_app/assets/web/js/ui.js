/**
 * Sky Jet Explorer 3D - PFD Attitude Horizon, Glassmorphism HUD, Gate Modals & Flight Missions
 * Subsystem: ui (21 methods)
 */

(function() {
  'use strict';

  Object.assign(AirplaneGame.prototype, {
  updateGearUI(statusText, stateClass) {
    const gearText = document.getElementById('gear-text');
    const gearBtn = document.getElementById('gear-btn');
    if (gearText) {
      gearText.textContent = `기어 ${statusText}`;
    }
    if (gearBtn) {
      gearBtn.className = `icon-btn glass ${stateClass}`;
    const touchGear = document.getElementById('btn-touch-gear');
    if (touchGear) {
      touchGear.className = `touch-btn mini-action-btn ${stateClass}`;
    }
    const mobGear = document.getElementById('mobile-gear-status');
    if (mobGear) {
      mobGear.textContent = statusText === 'DOWN' ? 'DOWN (전개)' : 'UP (수납)';
    }
    }
  },

  setTakeoffPhaseLabel(text) {
    if (!this.takeoffPhaseLabel && this.takeoffDirectBtn) {
      this.takeoffPhaseLabel = this.takeoffDirectBtn.querySelector('.phase-label');
    }
    if (this.takeoffPhaseLabel) this.takeoffPhaseLabel.textContent = text;
  },

  showLobbyResult(result) {
    const titleEl = document.getElementById('modal-title');
    const descEl = document.getElementById('modal-desc');
    if (titleEl) titleEl.textContent = result.title;
    if (descEl) descEl.innerHTML = result.html;
    if (result.primaryLabel && this.startBtn) this.startBtn.textContent = result.primaryLabel;
    if (result.phaseLabel && typeof this.setTakeoffPhaseLabel === 'function') this.setTakeoffPhaseLabel(result.phaseLabel);
    if (window.ScreenFlow) window.ScreenFlow.go('lobby', { result: true });
  },

  syncSettingsUI() {
    const slider = document.getElementById('settings-effect-slider');
    const value = document.getElementById('settings-effect-value');
    const intensity = Number.isFinite(this.speedEffectIntensity) ? this.speedEffectIntensity : 0.35;
    const pct = Math.round(intensity * 100);
    if (slider) slider.value = String(pct);
    if (value) value.textContent = `${pct}%`;
    const soundBtn = document.getElementById('settings-sound-btn');
    if (soundBtn) soundBtn.textContent = this.soundEnabled ? '🔊 사운드 ON' : '🔇 사운드 OFF';
    const timeBtn = document.getElementById('settings-time-btn');
    if (timeBtn) timeBtn.textContent = this.timeOfDay === 'night' ? '🌙 야간 모드' : '☀️ 주간 모드';
    const topSoundBtn = document.getElementById('sound-btn');
    if (topSoundBtn) topSoundBtn.textContent = this.soundEnabled ? '🔊' : '🔇';
  },

  switchAircraft(type, options) {
    if (!type) return;
    const names = {
      dc10: 'DC-10 삼발기',
      md80: 'MD-80 쌍발기',
      a320: 'A320 제트기',
      a320_detailed: 'A320-200 실물 고정밀',
      a320_simplified: 'A320-200 경량 최적화',
      b737_200: 'B737-200 그래블킷',
      b737_max8: 'B737 MAX 8',
      a350: 'A350-900 XWB',
      b747: 'B747-400 점보',
      concorde: '콩코드 초음속기',
      amphibian: 'CL-215 수륙양용기',
      atr72: 'ATR 72-600 터보프롭',
      ancestor: '1903 조상 비행기',
      md500: 'MD 500 헬리콥터'
    };
    const nameText = names[type] || type.toUpperCase();

    // 모달 버튼 활성화 상태 즉시 업데이트
    document.querySelectorAll('.plane-choice-btn').forEach(btn => btn.classList.remove('active'));
    const activeBtn = document.getElementById(`select-${type}`);
    if (activeBtn) activeBtn.classList.add('active');

    const prevPlaneType = this.currentPlaneType;
    this.currentPlaneType = type;
    if (!(options && options.skipPersist) && typeof this.persistPlaneType === 'function') {
      this.persistPlaneType();
    }
    this.isPropFeathered = false;
    this.isPropFeatheredL = false;
    this.isPropFeatheredR = false;
    this._propPitchAngle = 0.25;
    this._propPitchAngleL = 0.25;
    this._propPitchAngleR = 0.25;
    this._propFeatherDeltaL = 0;
    this._propFeatherDeltaR = 0;
    if (typeof this.updatePropFeatherUI === 'function') this.updatePropFeatherUI();
    this.groundY = (type === 'ancestor') ? 1.65 : 6.84;
    this.gearExtended = true;
    this.gearPhase = 'DOWN';
    this.gearPhaseTimer = 0.0;
    this.updateGearUI('DOWN', 'gear-down');

    // 로비 선택은 상태만 갱신하고 GLB 마운트는 비행 시작 시 buildAircraft에서 수행하되,
    // 이전 기종 비동기 로드 레이스를 무효화하고 구기체 메시를 비우며 선택 기종 GLB를 미리 받아둔다.
    if (options && options.deferLoad) {
      if (prevPlaneType !== type) {
        this._aircraftLoadSeq = (this._aircraftLoadSeq || 0) + 1;
      }
      if (this._mountedPlaneType && this._mountedPlaneType !== type && typeof this.clearMountedAircraft === 'function') {
        this.clearMountedAircraft();
      }
      if (typeof this.prefetchAircraftGLB === 'function') {
        this.prefetchAircraftGLB(type);
      }
    } else {
      this.loadGLBPreset(type);
    }

    const planeNameEl = document.getElementById('plane-name-text');
    if (planeNameEl) planeNameEl.textContent = nameText;
  },

  // ----------------------------------------------------------------
  // 8. UI 초기화 & 시작 모드 바인딩 (활주로 즉시 이륙 vs 게이트 탑승)
  // ----------------------------------------------------------------
  initUI() {
    this.scoreDisplay = document.getElementById('score-display');
    this.phaseDisplay = document.getElementById('flight-phase-display');
    this.paxDisplay = document.getElementById('pax-display');
    this.timeDisplay = document.getElementById('time-display');
    this.speedBar = document.getElementById('speed-bar');
    this.speedVal = document.getElementById('speed-val');
    this.speedTitle = document.getElementById('speed-title');
    this.altBar = document.getElementById('alt-bar');
    this.altVal = document.getElementById('alt-val');
    this.boostBar = document.getElementById('boost-bar');
    this.boostVal = document.getElementById('boost-val');
    this.hullBar = document.getElementById('hull-bar');
    this.hullVal = document.getElementById('hull-val');
    this.popupMsg = document.getElementById('popup-msg');
    this.overlay = document.getElementById('overlay-screen');

    // 플랩, 스포일러, 역추진 버튼 바인딩
    this.flapsBtn = document.getElementById('flaps-btn');
    this.flapsText = document.getElementById('flaps-text');
    this.spoilerBtn = document.getElementById('spoiler-btn');
    this.spoilerText = document.getElementById('spoiler-text');
    this.reverserBtn = document.getElementById('reverser-btn');
    this.reverserText = document.getElementById('reverser-text');
    this.featherBtn = document.getElementById('feather-btn');
    this.featherText = document.getElementById('feather-text');
    if (typeof this.updatePropFeatherUI === 'function') this.updatePropFeatherUI();

    // 자세계(인공수평의), 헤딩, VSI, 실속 뱃지, GPWS 배너 바인딩
    this.attitudeHorizon = document.getElementById('attitude-horizon');
    this.headingVal = document.getElementById('heading-val');
    this.headingCardinal = document.getElementById('heading-cardinal');
    this.hudTopHeading = document.getElementById('hud-top-heading');
    this.destinationSelect = document.getElementById('destination-select');
    this.selectedDestinationIcao = this.selectedDestinationIcao || 'RKSI';
    this.speedBadge = document.getElementById('speed-status-badge');
    this.vsiVal = document.getElementById('vsi-val');
    this.gpwsBanner = document.getElementById('gpws-banner');
    this.gpwsText = document.getElementById('gpws-text');
    this.gpwsSubtext = document.getElementById('gpws-subtext');
    this.gpwsIcon = document.getElementById('gpws-icon');

    // 승객 하선 액션 컨테이너 및 버튼 바인딩
    this.gateActionContainer = document.getElementById('gate-action-container');
    this.deplaneBtn = document.getElementById('deplane-btn');
    this.deplaneQuickBtn = document.getElementById('deplane-quick-btn');

    this.startBtn = document.getElementById('start-btn');
    this.takeoffDirectBtn = document.getElementById('takeoff-direct-btn');
    this.takeoffPhaseLabel = this.takeoffDirectBtn && this.takeoffDirectBtn.querySelector('.phase-label');
    this.gearBtn = document.getElementById('gear-btn');
    this.camToggleBtn = document.getElementById('cam-toggle-btn');
    this.camModeText = document.getElementById('cam-mode-text');
    this.soundBtn = document.getElementById('sound-btn');
    this.planeToggleBtn = document.getElementById('plane-toggle-btn');
    this.targetArrow = document.querySelector('.target-indicator .arrow');
    this.targetDist = document.getElementById('target-dist');
    this.airportIndicatorRows = [];
    const airportRows = document.getElementById('airport-indicator-rows');
    if (airportRows && window.AirportIndicators) {
      for (const airport of window.AirportIndicators.airports) {
        const row = document.createElement('div');
        row.className = 'airport-indicator-row';
        row.title = `${airport.name} · ${airport.runways.join(' / ')} · TWR ${airport.towerMHz} MHz · ELV ${airport.elevationM} m`;
        const code = document.createElement('span');
        code.className = 'apt-code';
        code.textContent = airport.icao;
        const name = document.createElement('span');
        name.textContent = `${airport.iata} ${airport.short}`;
        const dist = document.createElement('span');
        dist.className = 'apt-dist';
        const brg = document.createElement('span');
        brg.className = 'apt-brg';
        row.append(code, name, dist, brg);
        row.addEventListener('click', () => {
          this.setDestinationAirport(airport.icao);
        });
        airportRows.appendChild(row);
        this.airportIndicatorRows.push({ icao: airport.icao, airport, row, dist, brg });
      }
    }
    this.landmarkPanel = document.getElementById('landmark-panel');
    this.landmarkList = document.getElementById('landmark-list');
    this.landmarkStatus = document.getElementById('landmark-status');
    this.landmarkSource = document.getElementById('landmark-source');
    this.landmarkBtnText = document.getElementById('landmark-btn-text');
    this.landmarkPanelOpen = false;
    this.landmarkItems = [];
    this.landmarkRows = [];
    this.landmarkLoadSeq = 0;
    this.landmarkLastLoad = 0;
    this.landmarkLastAt = null;
    this.landmarkLanguage = (typeof navigator !== 'undefined' && /^en/i.test(navigator.language || '')) ? 'en' : 'ko';
    this.landmarkDetail = document.getElementById('landmark-detail');
    this.landmarkDetailTitle = document.getElementById('landmark-detail-title');
    this.landmarkDetailExtract = document.getElementById('landmark-detail-extract');
    this.landmarkDetailCoords = document.getElementById('landmark-detail-coords');
    this.landmarkDetailDistance = document.getElementById('landmark-detail-distance');
    this.landmarkDetailBearing = document.getElementById('landmark-detail-bearing');
    this.landmarkDetailLink = document.getElementById('landmark-detail-link');
    this.selectedLandmarkItem = null;
    this.selectedLandmarkId = null;
    if (typeof window !== 'undefined' && window.NearbyLandmarks && window.LandmarkPins) {
      window.LandmarkPins.setItems(window.NearbyLandmarks.localLandmarks());
    }
    if (this.destinationSelect && this.selectedDestinationIcao) {
      this.destinationSelect.value = this.selectedDestinationIcao;
    }
    this.emergencyPanel = document.getElementById('emergency-panel');
    this.timeToggleBtn = document.getElementById('time-toggle-btn');
    this.timeModeText = document.getElementById('time-mode-text');
    this.cruiseSpeedBtn = document.getElementById('cruise-speed-btn');
    this.cruiseSpeedText = document.getElementById('cruise-speed-text');
    this.micToggleBtn = document.getElementById('mic-toggle-btn');
    this.engineShutdownBtn = document.getElementById('engine-shutdown-btn');
    this.gateEngineShutdownBtn = document.getElementById('gate-engine-shutdown-btn');
    if (this.getActiveAirlineSkin) {
      const activeSkin = this.getActiveAirlineSkin();
      document.querySelectorAll('.skin-choice-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset && btn.dataset.skin === activeSkin.id);
      });
    }
    const planeSelect = document.getElementById('plane-select');
    if (planeSelect && this.currentPlaneType && planeSelect.value !== this.currentPlaneType) {
      const hasOpt = Array.from(planeSelect.options || []).some((o) => o.value === this.currentPlaneType);
      if (hasOpt) planeSelect.value = this.currentPlaneType;
    }
    if (this.currentPlaneType) {
      document.querySelectorAll('.plane-choice-btn').forEach(btn => btn.classList.remove('active'));
      const activePlaneBtn = document.getElementById(`select-${this.currentPlaneType}`);
      if (activePlaneBtn) activePlaneBtn.classList.add('active');
      const planeNameEl = document.getElementById('plane-name-text');
      if (planeNameEl) {
        const names = {
          dc10: 'DC-10 삼발기',
          md80: 'MD-80 쌍발기',
          a320: 'A320 제트기',
          a320_detailed: 'A320-200 실물 고정밀',
          a320_simplified: 'A320-200 경량 최적화',
          b737_200: 'B737-200 그래블킷',
          b737_max8: 'B737 MAX 8',
          a350: 'A350-900 XWB',
          b747: 'B747-400 점보',
          concorde: '콩코드 초음속기',
          amphibian: 'CL-215 수륙양용기',
          atr72: 'ATR 72-600 터보프롭',
          ancestor: '1903 조상 비행기',
          md500: 'MD 500 헬리콥터'
        };
        planeNameEl.textContent = names[this.currentPlaneType] || this.currentPlaneType.toUpperCase();
      }
    }
    this.placePickerPanel = document.getElementById('place-picker-panel');
    this.placeSelect = document.getElementById('place-select');
    this.placeCoords = document.getElementById('place-coords');
    if (this.placeSelect) {
      const prevValue = this.placeSelect.value;
      this.placeSelect.innerHTML = '';
      const recentList = (typeof window !== 'undefined' && window.LocationPicker && typeof window.LocationPicker.readRecent === 'function')
        ? window.LocationPicker.readRecent()
        : [];
      const lastPlace = (Array.isArray(recentList) && recentList.length > 0 && recentList[0]
        && Number.isFinite(Number(recentList[0].lat)) && Number.isFinite(Number(recentList[0].lon)))
        ? recentList[0]
        : null;
      const lastId = lastPlace
        ? (lastPlace.id || `PIN-${Number(lastPlace.lat).toFixed(3)},${Number(lastPlace.lon).toFixed(3)}`)
        : '';

      const createPlaceOption = (place, labelOverride) => {
        const option = document.createElement('option');
        option.value = place.id;
        option.textContent = labelOverride || place.name;
        option.dataset.name = place.name;
        option.dataset.lat = String(place.lat);
        option.dataset.lon = String(place.lon);
        option.dataset.elev = String(place.elevationM || 0);
        if (Number.isFinite(place.headingDeg)) option.dataset.heading = String(place.headingDeg);
        if (Number.isFinite(place.runwayLengthM) && place.runwayLengthM > 0) option.dataset.runway = String(place.runwayLengthM);
        if (place.tiles3d) option.dataset.tiles3d = '1';
        return option;
      };

      let topOption = null;
      if (lastPlace) {
        const cleanName = String(lastPlace.name || lastId).replace(/^최근:\s*/, '');
        topOption = createPlaceOption({ ...lastPlace, id: lastId, name: cleanName }, `최근: ${cleanName}`);
        this.placeSelect.appendChild(topOption);
      }

      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = '기본 공항 선택 (Gimhae)';
      this.placeSelect.appendChild(placeholder);

      const useOptGroups = typeof HTMLSelectElement !== 'undefined' && this.placeSelect instanceof HTMLSelectElement;
      const optGroupMap = new Map();
      for (const preset of this.getPlacePresets()) {
        if (lastId && preset.id === lastId) continue;
        const opt = createPlaceOption(preset);
        if (useOptGroups && preset.group) {
          let grp = optGroupMap.get(preset.group);
          if (!grp) {
            grp = document.createElement('optgroup');
            grp.label = preset.group;
            optGroupMap.set(preset.group, grp);
            this.placeSelect.appendChild(grp);
          }
          grp.appendChild(opt);
        } else {
          this.placeSelect.appendChild(opt);
        }
      }

      if (prevValue && Array.from(this.placeSelect.options).some((o) => o.value === prevValue)) {
        this.placeSelect.value = prevValue;
      } else if (topOption) {
        topOption.selected = true;
        this.placeSelect.value = topOption.value;
      } else {
        placeholder.selected = true;
      }
      this.placeSelect.addEventListener('change', () => this.updateSelectedPlaceReadout());
      this.updateSelectedPlaceReadout();
    }
    this.updateSpeedEffectUI();
  },

  // ----------------------------------------------------------------
  // 장거리 340km 항로 배속 순항 토글 시스템 (Fast Cruise 1x/2x/4x)
  // ----------------------------------------------------------------
  toggleCruiseSpeed() {
    this.cruiseMultiplier = this.cruiseMultiplier === 1 ? 2 : (this.cruiseMultiplier === 2 ? 4 : 1);
    if (!this.cruiseSpeedText) this.cruiseSpeedText = document.getElementById('cruise-speed-text');
    if (!this.cruiseSpeedBtn) this.cruiseSpeedBtn = document.getElementById('cruise-speed-btn');
    if (this.cruiseSpeedText) {
      this.cruiseSpeedText.textContent = `순항 ${this.cruiseMultiplier}x`;
    }
    if (this.cruiseSpeedBtn) {
      this.cruiseSpeedBtn.className = `icon-btn glass cruise-btn${this.cruiseMultiplier === 2 ? ' fast-2x' : (this.cruiseMultiplier === 4 ? ' fast-4x' : '')}`;
    }
    const nav = typeof window !== 'undefined' ? window.AirportIndicators : null;
    const routeKm = nav ? Math.round(nav.routeDistanceKm) : 340;
    this.showPopup(this.cruiseMultiplier > 1
      ? `🚀 [${this.cruiseMultiplier}x 배속 순항 활성화] ${routeKm}km 대륙 횡단 항로를 ${this.cruiseMultiplier}배 빠른 속도로 순항합니다!`
      : '✈️ [1x 표준 순항 복귀] 일반 속도로 순항합니다.');
  },

  // ----------------------------------------------------------------
  // 낮/밤 시간대 전환 시스템 (Day / Night Switcher)
  // ----------------------------------------------------------------
  setTimeOfDay(mode, options = {}) {
    this.timeOfDay = mode;
    if (typeof this.persistTimeOfDay === 'function') this.persistTimeOfDay();
    const isNight = (mode === 'night');

    // 1. 하늘 배경색, 안개 색상/밀도 및 PBR 환경광 맵 (주간 시안 반사 차단)
    if (this.scene) {
      if (this.scene.background) this.scene.background.setHex(isNight ? 0x050a18 : 0x7ec8e3);
      if (this.scene.fog) {
        this.scene.fog.color.setHex(isNight ? 0x060d1f : 0xa3d5ed);
        this.scene.fog.density = isNight ? 0.000032 : 0.000028;
      }
      if (isNight && this.nightEnvMap) {
        this.scene.environment = this.nightEnvMap;
      } else if (!isNight && this.dayEnvMap) {
        this.scene.environment = this.dayEnvMap;
      }
      if (typeof this.scene.environmentIntensity === 'number') {
        this.scene.environmentIntensity = isNight ? 0.35 : 1.0;
      }
    }

    // 2. 태양광 & 달빛 조명 조절 (주간 쨍한 직사광 + 난반사 억제)
    if (this.sunLight) {
      this.sunLight.intensity = isNight ? 0.05 : 2.15;
    }
    if (this.moonLight) {
      this.moonLight.intensity = isNight ? 0.45 : 0.0;
    }
    if (this.ambientLight) {
      this.ambientLight.color.setHex(isNight ? 0x1e293b : 0xffffff);
      this.ambientLight.intensity = isNight ? 0.22 : 0.28;
    }
    if (this.hemiLight) {
      this.hemiLight.color.setHex(isNight ? 0x1e3a8a : 0xdff2fd);
      this.hemiLight.groundColor.setHex(isNight ? 0x020617 : 0x1e293b);
      this.hemiLight.intensity = isNight ? 0.24 : 0.38;
    }

    // 2-B. Google 3D Tiles 및 폴백 지면/수면 야간 조도 동기화
    if (typeof this.syncGeoFallbackLighting === 'function') {
      this.syncGeoFallbackLighting();
    }

    // 3. 밤하늘 별무리 (Stars)
    if (this.stars) {
      this.stars.material.opacity = isNight ? 0.95 : 0.0;
    }

    // 4. 바다 재질 야간 색조
    if (this.oceanMaterial) {
      this.oceanMaterial.color.setHex(isNight ? 0x031526 : 0x0284c7);
      this.oceanMaterial.roughness = isNight ? 0.28 : 0.18;
    }

    // 5. 공항 야간 유도등 (Runway & Taxiway Edge Lights)
    const toggleNightGroup = (group) => {
      if (!group) return;
      group.traverse(c => {
        if (c.name === 'airportNightLights') {
          c.visible = isNight;
        }
      });
    };
    toggleNightGroup(this.airportGroup);
    toggleNightGroup(this.destAirportGroup);
    toggleNightGroup(this.jejuAirportGroup);

    // 6. 비행기 객실 창문 야간 골든 글로우 & 항법등 & 프로시저럴 그래픽 텍스처 업데이트
    if (this.updateFuselageTexture) {
      this.updateFuselageTexture(this.currentPlaneType, isNight);
    }
    if (this.updateWingTexture) {
      this.updateWingTexture(this.currentPlaneType, isNight);
    }
    if (this.cabinWindowMat) {
      if (isNight) {
        this.cabinWindowMat.color.setHex(0xfef08a);
        this.cabinWindowMat.emissive.setHex(0xf59e0b);
        this.cabinWindowMat.emissiveIntensity = 1.35;
      } else {
        this.cabinWindowMat.color.setHex(0x38bdf8);
        this.cabinWindowMat.emissive.setHex(0x0284c7);
        this.cabinWindowMat.emissiveIntensity = 0.4;
      }
    }
    if (this.aircraftNavLights) {
      this.aircraftNavLights.forEach(l => l.visible = isNight);
    }

    // 7. 대륙 고층 아파트 단지 창문 야간 조명 점등
    if (this.cityNightLights) {
      this.cityNightLights.forEach(mat => {
        if (mat.emissive) {
          mat.emissiveIntensity = isNight ? 1.45 : 0.08;
        }
      });
    }

    // 8. UI 버튼 갱신
    if (!this.timeModeText) this.timeModeText = document.getElementById('time-mode-text');
    if (!this.timeToggleBtn) this.timeToggleBtn = document.getElementById('time-toggle-btn');
    if (this.timeModeText) {
      this.timeModeText.textContent = isNight ? '밤' : '낮';
    }
    if (this.timeToggleBtn) {
      this.timeToggleBtn.innerHTML = isNight 
        ? '🌙 <span id="time-mode-text">밤</span>' 
        : '☀️ <span id="time-mode-text">낮</span>';
    }

    if (options.announce !== false) {
      this.showPopup(isNight 
        ? '🌙 야간 비행 모드: 밤하늘의 은하수 별빛, 활주로 유도등 및 기체 항법등이 점등되었습니다!' 
        : '☀️ 주간 비행 모드: 맑은 푸른 하늘과 쾌청한 태양광 아래를 비행합니다.');
    }
  },

  toggleTimeOfDay() {
    this.setTimeOfDay(this.timeOfDay === 'day' ? 'night' : 'day');
  },

  // 모드 1: 활주로 즉시 이륙 (Direct Runway Takeoff - 김해 또는 선택 공항 활주로 중앙 정렬)
  startDirectTakeoff() {
    this.overlay.classList.add('hidden');
    const selectedPlace = typeof this.getSelectedPlace === 'function' ? this.getSelectedPlace() : null;
    if (selectedPlace && selectedPlace.id !== 'RKPK') {
      this.startAtPlace({ ...selectedPlace, spawnMode: 'runway' });
      return;
    }
    if (selectedPlace && selectedPlace.id === 'RKPK' && typeof window !== 'undefined' && window.LocationPicker) {
      if (typeof window.LocationPicker.recordRecent === 'function') window.LocationPicker.recordRecent(selectedPlace);
      if (typeof window.LocationPicker.syncLobbyLabel === 'function') window.LocationPicker.syncLobbyLabel(selectedPlace);
    }
    const needsDefaultRetarget = this.defaultGeoAnchor && this.geoAnchor && (
      this.geoAnchor.lat !== this.defaultGeoAnchor.lat
      || this.geoAnchor.lon !== this.defaultGeoAnchor.lon
      || (typeof this.isGimhaeGlbAligned === 'function' && !this.isGimhaeGlbAligned())
    );
    if (needsDefaultRetarget) {
      if (typeof this.retargetGeo === 'function' && (this.geoLayer || this.geoIonToken)) {
        this.retargetGeo(this.defaultGeoAnchor, {
          simAnchor: { x: 160, y: 0, z: 1600 },
          flatZones: [
            { minX: -900, maxX: 900, minZ: -2600, maxZ: 2600, height: 0, blendMargin: 500 },
            { minX: -2400, maxX: 2200, minZ: -49500, maxZ: -40500, height: 0, blendMargin: 1400 }
          ]
        });
      } else {
        Object.assign(this.geoAnchor, this.defaultGeoAnchor);
        if (window.GEO_ANCHOR) Object.assign(window.GEO_ANCHOR, this.defaultGeoAnchor);
        if (window.GEO_SIM_ANCHOR) {
          window.GEO_SIM_ANCHOR.x = 160;
          window.GEO_SIM_ANCHOR.z = 0;
        }
      }
    }
    this.isJejuFlyover = false;
    this.showGateActionPrompt(false);
    this.isPlaying = true;
    this.isDestroyed = false;
    this.isBellySliding = false;
    if (typeof this.resetPartialDamageState === 'function') {
      this.resetPartialDamageState();
    }
    this.isWaterLanding = false;
    this.waterSuccessShown = false;
    this.currentEmergency = null;
    if (typeof this.resetTailstrikeState === 'function') this.resetTailstrikeState();
    this.emergencyBonusGiven = false;
    this.isEngineOff = false;
    this.isJetwayDocked = false;
    const engBtnText = document.getElementById('engine-status-text');
    const engBtn = document.getElementById('engine-shutdown-btn');
    if (engBtnText) engBtnText.textContent = '엔진 ON';
    if (engBtn) engBtn.classList.remove('engine-off-btn');
    this.hullIntegrity = 100;
    this.passengers = 285;
    this.groundY = (this.currentPlaneType === 'ancestor') ? 1.65 : 6.84;
    this.gearExtended = true;
    this.gearPhase = 'DOWN';
    this.gearPhaseTimer = 0.0;
    this.updateGearUI('DOWN', 'gear-down');
    this.startTime = Date.now();
    this.isStalling = false;
    this.clearGPWS();

    const isFromDest = (typeof window !== 'undefined' && window.RouteModel && this.planeGroup)
      ? window.RouteModel.isFromDestination(this.selectedDestinationIcao || 'RKSI', this.planeGroup.position.x, this.planeGroup.position.z, !this.geoLayer)
      : ((this.planeGroup && this.planeGroup.position.z < -25000) || (this.flightPhase === 'MISSION_COMPLETE'));
    this.flightPhase = 'TAKEOFF_RUN';
    this.phaseDisplay.textContent = isFromDest ? '대륙 활주로 이륙 활주' : '활주로 이륙 활주 (Takeoff)';

    this.buildAircraft(this.currentPlaneType);
    const startZ = isFromDest ? -43600 : 1400;
    this.planeGroup.position.set(160, this.groundY, startZ);
    this.yaw = 0.0;
    this.planeGroup.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw);
    this.planeGroup.visible = true;

    // 즉시 TOGA 100% 이륙 출력으로 올려 최대 가속 및 플랩 1(이륙 플랩) 설정
    this.throttle = 1.0;
    this.n1 = 92.0;
    if (typeof this.syncTouchThrottleUI === 'function') this.syncTouchThrottleUI(1.0);
    this.targetN1 = 100.0;
    this.flapIndex = 1; // 이륙 기본 플랩 1 (Takeoff Flaps 1)
    this.spoilerExtended = false;
    this.reverseThrustActive = false;
    this.groundSpeed = 0.0; // 정지 상태(0 km/h)에서 이륙 활주 시작
    this.velocity.set(0, 0, 0);
    this.speed = 0.0;
    if (typeof this.resetFlight3dPhysics === 'function') this.resetFlight3dPhysics();
    this.updateFlapsUI();
    this.updateSpoilerUI();
    this.updateReverserUI();
    this.showPopup(isFromDest
      ? '🛫 대륙 3,800m 메가 활주로 정렬! (플랩 1 전개 완료) 속도 200km/h 도달 시 ↓ 아래 화살표를 당겨 이륙하세요!'
      : '🛫 3,800m 초대형 활주로 정렬! (플랩 1 전개 완료) 속도 200km/h 도달 시 ↓ 아래 화살표를 당겨 이륙하세요!');
    this.startJetSound();
  },
  // Lobby phase action: runway takeoff (legacy name kept for URL hooks).
  startTakeoffPhase() {
    this.startDirectTakeoff();
  },

  // 모드 2: 게이트 탑승 & 유도로 주행 (Full Gate Departure - 1번 게이트 정지선)
  startGateDeparture() {
    this.overlay.classList.add('hidden');
    const selectedPlace = typeof this.getSelectedPlace === 'function' ? this.getSelectedPlace() : null;
    if (selectedPlace && selectedPlace.id !== 'RKPK') {
      this.startAtPlace({ ...selectedPlace, spawnMode: 'runway' });
      return;
    }
    const needsDefaultRetarget = this.defaultGeoAnchor && this.geoAnchor && (
      this.geoAnchor.lat !== this.defaultGeoAnchor.lat
      || this.geoAnchor.lon !== this.defaultGeoAnchor.lon
      || (typeof this.isGimhaeGlbAligned === 'function' && !this.isGimhaeGlbAligned())
    );
    if (needsDefaultRetarget) {
      if (typeof this.retargetGeo === 'function' && (this.geoLayer || this.geoIonToken)) {
        this.retargetGeo(this.defaultGeoAnchor, {
          simAnchor: { x: 160, y: 0, z: 1600 },
          flatZones: [
            { minX: -900, maxX: 900, minZ: -2600, maxZ: 2600, height: 0, blendMargin: 500 },
            { minX: -2400, maxX: 2200, minZ: -49500, maxZ: -40500, height: 0, blendMargin: 1400 }
          ]
        });
      } else {
        Object.assign(this.geoAnchor, this.defaultGeoAnchor);
        if (window.GEO_ANCHOR) Object.assign(window.GEO_ANCHOR, this.defaultGeoAnchor);
        if (window.GEO_SIM_ANCHOR) {
          window.GEO_SIM_ANCHOR.x = 160;
          window.GEO_SIM_ANCHOR.z = 0;
        }
      }
    }
    this.isJejuFlyover = false;
    this.showGateActionPrompt(false);
    this.isPlaying = true;
    this.isDestroyed = false;
    this.isBellySliding = false;
    if (typeof this.resetPartialDamageState === 'function') {
      this.resetPartialDamageState();
    }
    this.isWaterLanding = false;
    this.waterSuccessShown = false;
    this.currentEmergency = null;
    if (typeof this.resetTailstrikeState === 'function') this.resetTailstrikeState();
    this.emergencyBonusGiven = false;
    this.isEngineOff = false;
    this.isJetwayDocked = false;
    const engBtnText = document.getElementById('engine-status-text');
    const engBtn = document.getElementById('engine-shutdown-btn');
    if (engBtnText) engBtnText.textContent = '엔진 ON';
    if (engBtn) engBtn.classList.remove('engine-off-btn');
    this.hullIntegrity = 100;
    this.passengers = 285;
    this.groundY = (this.currentPlaneType === 'ancestor') ? 1.65 : 6.84;
    this.gearExtended = true;
    this.gearPhase = 'DOWN';
    this.gearPhaseTimer = 0.0;
    this.updateGearUI('DOWN', 'gear-down');
    this.startTime = Date.now();
    this.isStalling = false;
    this.clearGPWS();

    const isFromDest = (typeof window !== 'undefined' && window.RouteModel && this.planeGroup)
      ? window.RouteModel.isFromDestination(this.selectedDestinationIcao || 'RKSI', this.planeGroup.position.x, this.planeGroup.position.z, !this.geoLayer)
      : ((this.planeGroup && this.planeGroup.position.z < -25000) || (this.flightPhase === 'MISSION_COMPLETE'));
    this.flightPhase = 'TAXI_OUT';
    this.phaseDisplay.textContent = isFromDest ? '대륙 공항 유도로 주행' : '유도로 주행 (Taxiway)';

    this.buildAircraft(this.currentPlaneType);
    const startZ = isFromDest ? -45000 : 0;
    this.planeGroup.position.set(-155, this.groundY, startZ);
    this.yaw = Math.PI / 2;
    this.planeGroup.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw);
    this.planeGroup.visible = true;

    this.throttle = 0.2;
    this.n1 = 20.0; // 아이들 20%
    this.targetN1 = 20.0;
    this.flapIndex = 0; // 플랩 UP
    this.spoilerExtended = false;
    this.reverseThrustActive = false;
    this.groundSpeed = 0.0;
    this.velocity.set(0, 0, 0);
    this.speed = 0.0;
    if (typeof this.resetFlight3dPhysics === 'function') this.resetFlight3dPhysics();
    this.updateFlapsUI();
    this.updateSpoilerUI();
    this.updateReverserUI();
    this.showPopup(isFromDest 
      ? '📢 새 승객 285명 탑승 완료! 다음 비행 임무를 시작합니다. 0~9 키로 출력을 올려 이동하세요.' 
      : '📢 승객 285명 탑승 완료! 0~9 키로 출력을 올려 유도로(황색선)로 이동하세요.');
    this.startJetSound();
  },
  // 로비 페이즈 시작: 상공 순항 (Selected destination or place)
  startCruisePhase() {
    const place = typeof this.getSelectedPlace === 'function' ? this.getSelectedPlace() : null;
    if (place) {
      this.startAtPlace(place);
      return;
    }
    this.overlay.classList.add('hidden');
    if (this.defaultGeoAnchor && this.geoAnchor && (
      this.geoAnchor.lat !== this.defaultGeoAnchor.lat
      || this.geoAnchor.lon !== this.defaultGeoAnchor.lon
      || (typeof this.isGimhaeGlbAligned === 'function' && !this.isGimhaeGlbAligned())
    )) {
      if (typeof this.retargetGeo === 'function' && (this.geoLayer || this.geoIonToken)) {
        this.retargetGeo(this.defaultGeoAnchor, {
          simAnchor: { x: 160, y: 0, z: 1600 },
          flatZones: [
            { minX: -900, maxX: 900, minZ: -2600, maxZ: 2600, height: 0, blendMargin: 500 },
            { minX: -2400, maxX: 2200, minZ: -49500, maxZ: -40500, height: 0, blendMargin: 1400 }
          ]
        });
      } else {
        Object.assign(this.geoAnchor, this.defaultGeoAnchor);
        if (typeof window !== 'undefined' && window.GEO_ANCHOR) Object.assign(window.GEO_ANCHOR, this.defaultGeoAnchor);
        if (typeof window !== 'undefined' && window.GEO_SIM_ANCHOR) {
          window.GEO_SIM_ANCHOR.x = 160;
          window.GEO_SIM_ANCHOR.z = 0;
        }
      }
    }
    this.startAirbornePhase('CLIMB_CRUISE', '상공 순항 비행 (Cruise)');
    const dest = (window.AirportIndicators && window.AirportIndicators.byIcao && window.AirportIndicators.byIcao[this.selectedDestinationIcao])
      || (window.AirportIndicators && window.AirportIndicators.destination);
    this.showPopup(dest
      ? `✈️ ${dest.name} 방향 순항 비행 시작! 목적지까지 항법 유도선을 따르세요.`
      : '✈️ 상공 순항 비행 시작! 항법 유도선을 따라 목적지로 향하세요.');
  },

  // 로비 페이즈 시작: 착륙 접근 (Selected destination or place, 5 km final)
  startApproachPhase() {
    this.overlay.classList.add('hidden');
    const place = typeof this.getSelectedPlace === 'function' ? this.getSelectedPlace() : null;
    if (place && typeof window !== 'undefined' && window.LocationPicker) {
      if (typeof window.LocationPicker.recordRecent === 'function') window.LocationPicker.recordRecent(place);
      if (typeof window.LocationPicker.syncLobbyLabel === 'function') window.LocationPicker.syncLobbyLabel(place);
    }
    const nav = typeof window !== 'undefined' ? window.AirportIndicators : null;
    const icao = this.selectedDestinationIcao || 'RKSI';
    const airport = (nav && nav.byIcao && nav.byIcao[icao]) || (nav && nav.destination);
    const targetLat = place ? place.lat : (airport ? airport.lat : 37.4690);
    const targetLon = place ? place.lon : (airport ? airport.lon : 126.4510);
    const targetElev = place ? (Number(place.elevationM) || 0) : ((airport && airport.elevationM) || 0);
    const baseAnchor = this.defaultGeoAnchor
      || (typeof window !== 'undefined' ? (window.DEFAULT_GEO_ANCHOR || window.GEO_ANCHOR) : null);
    const isDefaultAirport = (!place || place.id === 'RKPK') && baseAnchor
      && Math.abs(targetLat - baseAnchor.lat) < 0.03
      && Math.abs(targetLon - baseAnchor.lon) < 0.03;

    let target = { x: 160, z: -45000 };
    if (isDefaultAirport) {
      target = { x: 160, z: 0 };
    } else if (typeof window !== 'undefined' && window.Geodesy && typeof window.Geodesy.wgs84ToGame === 'function' && baseAnchor) {
      target = window.Geodesy.wgs84ToGame(targetLat, targetLon, baseAnchor);
    } else if (typeof window !== 'undefined' && typeof window.geoLocalDelta === 'function') {
      target = window.geoLocalDelta({ lat: targetLat, lon: targetLon, old: { x: 0, z: 0 } }).local;
    }

    // Re-anchor 3D Tiles and terrain physics to the approach destination so the
    // WGS84 tangent plane sits under the aircraft instead of dropping kilometres
    // below due to Earth curvature over long distances from Gimhae.
    let token = this.geoIonToken || (typeof window !== 'undefined' ? (window.GEO_ION_TOKEN || '') : '');
    try { token = token || localStorage.getItem('hajun3d.ionToken') || ''; } catch (_) { /* storage disabled */ }
    let tilesActive = Boolean(this.geoLayer);
    if (typeof this.retargetGeo === 'function' && (token || this.geoLayer)) {
      const isGimpoTarget = (Math.abs(targetLat - 37.5583) < 0.05 && Math.abs(targetLon - 126.7910) < 0.05);
      const airportMeta = (!isDefaultAirport && !isGimpoTarget && typeof this.resolveAirportRunwayMeta === 'function')
        ? this.resolveAirportRunwayMeta({
            icao: place ? place.id : icao,
            lat: targetLat,
            lon: targetLon,
            elevationM: targetElev,
            headingDeg: place && Number.isFinite(place.headingDeg) ? place.headingDeg : undefined,
            runwayLengthM: place && Number.isFinite(place.runwayLengthM) ? place.runwayLengthM : undefined
          })
        : null;
      const runwayZone = airportMeta
        ? {
            cx: target.x,
            cz: target.z,
            halfW: Math.max(250, (airportMeta.runwayWidthM || 46) * 4),
            halfL: Math.max(1200, airportMeta.runwayLengthM * 0.65),
            length: airportMeta.runwayLengthM,
            width: airportMeta.runwayWidthM || 46,
            targetY: -1.2,
            icao: airportMeta.icao,
            name: airportMeta.name
          }
        : null;
      const targetAnchor = { lat: targetLat, lon: targetLon, height: targetElev };
      if (airportMeta && Number.isFinite(airportMeta.headingDeg)) {
        targetAnchor.headingDeg = airportMeta.headingDeg;
      }
      const targetOpts = {
        ionToken: token,
        simAnchor: { x: target.x, y: 0, z: target.z },
        runwayZone,
        heightIsMsl: true
      };
      if (isGimpoTarget) {
        targetOpts.flatZones = [{ minX: target.x - 2400, maxX: target.x + 2400, minZ: target.z - 2400, maxZ: target.z + 2400, height: 0, blendMargin: 600 }];
      } else if (!runwayZone) {
        targetOpts.flatZones = [];
      }
      const retargeted = isDefaultAirport
        ? this.retargetGeo(this.defaultGeoAnchor || baseAnchor, {
            ionToken: token,
            simAnchor: { x: 160, y: 0, z: 1600 },
            flatZones: [
              { minX: -900, maxX: 900, minZ: -2600, maxZ: 2600, height: 0, blendMargin: 500 },
              { minX: -2400, maxX: 2200, minZ: -49500, maxZ: -40500, height: 0, blendMargin: 1400 }
            ]
          })
        : this.retargetGeo(targetAnchor, targetOpts);
      tilesActive = Boolean(retargeted) || Boolean(this.geoLayer);
    }
    if (!tilesActive && !place && icao === 'RKSI') {
      target = { x: 160, z: -45000 };
    }

    this.startAirbornePhase('FINAL_APPROACH', '착륙 접근 (Final Approach)', {
      x: target.x,
      y: 450 + targetElev,
      z: target.z + 5000,
      gearDown: true,
      flapIndex: 3
    });
    this.showPopup(place
      ? `🛬 ${place.name} 착륙 접근 시작! 기어·플랩 FULL 전개, 활주로 정렬 후 접지하세요.`
      : `🛬 ${airport ? airport.name : '목적지'} 착륙 접근 시작! 기어·플랩 FULL 전개, 활주로 정렬 후 접지하세요.`);
  },

  // Shared reset for airborne lobby starts (cruise / final approach).
  startAirbornePhase(phase, label, options) {
    const opts = options || {};
    this.isJejuFlyover = false;
    this.showGateActionPrompt(false);
    this.isPlaying = true;
    this.isDestroyed = false;
    this.isBellySliding = false;
    if (typeof this.resetPartialDamageState === 'function') this.resetPartialDamageState();
    this.isWaterLanding = false;
    this.waterSuccessShown = false;
    this.currentEmergency = null;
    if (typeof this.resetTailstrikeState === 'function') this.resetTailstrikeState();
    this.emergencyBonusGiven = false;
    this.isEngineOff = false;
    this.isJetwayDocked = false;
    const engBtnText = document.getElementById('engine-status-text');
    const engBtn = document.getElementById('engine-shutdown-btn');
    if (engBtnText) engBtnText.textContent = '엔진 ON';
    if (engBtn) engBtn.classList.remove('engine-off-btn');
    this.hullIntegrity = 100;
    this.passengers = 285;
    this.gearExtended = opts.gearDown === true;
    this.gearPhase = this.gearExtended ? 'DOWN' : 'UP';
    this.gearPhaseTimer = 0.0;
    if (typeof this.updateGearUI === 'function') this.updateGearUI(this.gearPhase, this.gearPhase === 'DOWN' ? 'gear-down' : 'gear-up');
    this.flapIndex = opts.flapIndex || 0;
    this.spoilerExtended = false;
    this.reverseThrustActive = false;
    this.buildAircraft(this.currentPlaneType);
    const spawn = (typeof window !== 'undefined' && window.GEO_SIM_ANCHOR) || { x: 160, z: 0 };
    this.setupAirborneCruiseState(
      Number.isFinite(opts.x) ? opts.x : spawn.x,
      Number.isFinite(opts.y) ? opts.y : 1100,
      Number.isFinite(opts.z) ? opts.z : -15000
    );
    if (opts.gearDown) this.velocity.set(0, -12, -85);
    this.flightPhase = phase;
    this.phaseDisplay.textContent = label;
    this.startTime = Date.now();
    this.isStalling = false;
    this.clearGPWS();
    if (this.cameraState) this.cameraState.chaseTargetInitialized = false;
    if (typeof this.resetFlight3dPhysics === 'function') this.resetFlight3dPhysics();
    this.updateFlapsUI();
    this.updateSpoilerUI();
    this.updateReverserUI();
    this.startJetSound();
  },

  setupAirborneCruiseState(posX, posY, posZ) {
    const type = (this.currentPlaneType || 'a320').toLowerCase();
    const isHelicopter = typeof this.isHelicopterPlane === 'function'
      ? this.isHelicopterPlane(type)
      : (type === 'md500');
    const isSmallProp = (type === 'ancestor' || type === 'c172');
    const isAmphibian = (type === 'amphibian' || type === 'cl215');
    const cruiseSpeedMs = isHelicopter ? 50 : (isSmallProp ? 55 : (isAmphibian ? 75 : 118));
    const cruisePitchRad = isHelicopter ? 0.0 : (isSmallProp ? 0.05 : (isAmphibian ? 0.09 : 0.078));
    const cruiseTrimDeg = isHelicopter ? 0.0 : (isSmallProp ? 2.0 : (isAmphibian ? 6.0 : 4.0));
    const cruiseThrottle = isHelicopter ? 0.56 : (isSmallProp ? 0.70 : (isAmphibian ? 0.65 : 0.58));
    const cruiseN1 = isHelicopter ? 100.0 : (isSmallProp ? 75.0 : (isAmphibian ? 72.0 : 70.0));

    this.throttle = cruiseThrottle;
    this.n1 = cruiseN1;
    this.targetN1 = cruiseN1;
    if (typeof this.syncTouchThrottleUI === 'function') this.syncTouchThrottleUI(cruiseThrottle);

    this.planeGroup.position.set(posX, posY, posZ);
    this.yaw = 0;
    this.pitch = cruisePitchRad;
    this.roll = 0;
    this.pitchTrim = cruiseTrimDeg;

    const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw);
    const qPitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), this.pitch);
    this.planeGroup.quaternion.copy(qYaw).multiply(qPitch);
    this.planeGroup.visible = true;

    this.velocity.set(0, 0, -cruiseSpeedMs);
    this.speed = cruiseSpeedMs / 77.777;
    this.groundSpeed = cruiseSpeedMs;
    this.verticalSpeed = 0;
    this.isOnGround = false;
  },

  // 시나리오: 해운대 상공 비행 (Haeundae overhead flight)
  startHaeundaeFlight() {
    this.overlay.classList.add('hidden');
    if (this.defaultGeoAnchor && this.geoAnchor && (
      this.geoAnchor.lat !== this.defaultGeoAnchor.lat
      || this.geoAnchor.lon !== this.defaultGeoAnchor.lon
      || (typeof this.isGimhaeGlbAligned === 'function' && !this.isGimhaeGlbAligned())
    )) {
      if (typeof this.retargetGeo === 'function' && (this.geoLayer || this.geoIonToken)) {
        this.retargetGeo(this.defaultGeoAnchor, {
          simAnchor: { x: 160, y: 0, z: 1600 },
          flatZones: [
            { minX: -900, maxX: 900, minZ: -2600, maxZ: 2600, height: 0, blendMargin: 500 },
            { minX: -2400, maxX: 2200, minZ: -49500, maxZ: -40500, height: 0, blendMargin: 1400 }
          ]
        });
      } else {
        Object.assign(this.geoAnchor, this.defaultGeoAnchor);
        if (typeof window !== 'undefined' && window.GEO_ANCHOR) Object.assign(window.GEO_ANCHOR, this.defaultGeoAnchor);
        if (typeof window !== 'undefined' && window.GEO_SIM_ANCHOR) {
          window.GEO_SIM_ANCHOR.x = 160;
          window.GEO_SIM_ANCHOR.z = 0;
        }
      }
    }
    this.isJejuFlyover = false;
    this.showGateActionPrompt(false);
    this.isPlaying = true;
    this.isDestroyed = false;
    this.isBellySliding = false;
    if (typeof this.resetPartialDamageState === 'function') this.resetPartialDamageState();
    this.isWaterLanding = false;
    this.waterSuccessShown = false;
    this.currentEmergency = null;
    if (typeof this.resetTailstrikeState === 'function') this.resetTailstrikeState();
    this.emergencyBonusGiven = false;
    this.isEngineOff = false;
    this.isJetwayDocked = false;

    const engBtnText = document.getElementById('engine-status-text');
    const engBtn = document.getElementById('engine-shutdown-btn');
    if (engBtnText) engBtnText.textContent = '엔진 ON';
    if (engBtn) engBtn.classList.remove('engine-off-btn');

    this.hullIntegrity = 100;
    this.passengers = 285;
    this.gearExtended = false;
    this.gearPhase = 'UP';
    this.gearPhaseTimer = 0.0;
    if (typeof this.updateGearUI === 'function') this.updateGearUI('UP', 'gear-up');
    this.flapIndex = 0;
    this.spoilerExtended = false;
    this.reverseThrustActive = false;

    this.buildAircraft(this.currentPlaneType);
    // Haeundae LCT in the Gimhae-anchored frame; start 800 m south over the sea.
    const haeundaePoint = typeof window !== 'undefined' && window.GEO_POINTS ? window.GEO_POINTS.haeundae : null;
    const baseAnchor = this.defaultGeoAnchor
      || (typeof window !== 'undefined' ? (window.DEFAULT_GEO_ANCHOR || window.GEO_ANCHOR) : null);
    let haeundae = { x: -180, z: -28700 };
    if (haeundaePoint && typeof window !== 'undefined' && window.Geodesy && typeof window.Geodesy.wgs84ToGame === 'function' && baseAnchor) {
      haeundae = window.Geodesy.wgs84ToGame(haeundaePoint.lat, haeundaePoint.lon, baseAnchor);
    } else if (haeundaePoint && typeof window !== 'undefined' && typeof window.geoLocalDelta === 'function') {
      haeundae = window.geoLocalDelta(haeundaePoint).local;
    }
    this.setupAirborneCruiseState(haeundae.x, 1100, haeundae.z + 800);
    this.flightPhase = 'CLIMB_CRUISE';
    this.phaseDisplay.textContent = '해운대 상공 비행 (Haeundae)';
    this.startTime = Date.now();
    this.isStalling = false;
    this.clearGPWS();
    if (this.cameraState) this.cameraState.chaseTargetInitialized = false;
    if (typeof this.resetFlight3dPhysics === 'function') this.resetFlight3dPhysics();
    this.updateFlapsUI();
    this.updateSpoilerUI();
    this.updateReverserUI();

    let token = this.geoIonToken || (typeof window !== 'undefined' ? (window.GEO_ION_TOKEN || '') : '');
    try { token = token || localStorage.getItem('hajun3d.ionToken') || ''; } catch (_) { /* storage disabled */ }
    const tilesOn = Boolean(this.geoLayer) || (typeof this.enableGeoTiles === 'function' && this.enableGeoTiles(token));
    this.showPopup(tilesOn
      ? '🌊 해운대 상공 비행 시작! 실제 스트리밍 지형이 표시됩니다. (Flying over Haeundae)'
      : '🌊 해운대 상공 비행 시작! 이 빌드에는 지형 토큰이 없어 기존 절차적 경관이 표시됩니다. (Flying over Haeundae)');
    this.startJetSound();
  },

  // 시나리오: 제주공항 상공 비행 (Flying over Jeju Airport)
  startJejuFlyover() {
    this.overlay.classList.add('hidden');
    this.showGateActionPrompt(false);
    this.isJejuFlyover = true;
    this.isPlaying = true;
    this.isDestroyed = false;
    this.isBellySliding = false;
    if (typeof this.resetPartialDamageState === 'function') this.resetPartialDamageState();
    this.isWaterLanding = false;
    this.waterSuccessShown = false;
    this.currentEmergency = null;
    if (typeof this.resetTailstrikeState === 'function') this.resetTailstrikeState();
    this.emergencyBonusGiven = false;
    this.isEngineOff = false;
    this.isJetwayDocked = false;

    const engBtnText = document.getElementById('engine-status-text');
    const engBtn = document.getElementById('engine-shutdown-btn');
    if (engBtnText) engBtnText.textContent = '엔진 ON';
    if (engBtn) engBtn.classList.remove('engine-off-btn');

    this.hullIntegrity = 100;
    this.passengers = 285;
    this.gearExtended = false;
    this.gearPhase = 'UP';
    this.gearPhaseTimer = 0.0;
    if (typeof this.updateGearUI === 'function') this.updateGearUI('UP', 'gear-up');
    this.flapIndex = 0;
    this.spoilerExtended = false;
    this.reverseThrustActive = false;

    this.buildAircraft(this.currentPlaneType);
    const jejuPoint = (typeof window !== 'undefined' && window.GEO_POINTS && window.GEO_POINTS.jeju)
      || { lat: 33.5141, lon: 126.5117 };
    const nav = typeof window !== 'undefined' ? window.AirportIndicators : null;
    const jejuAirport = nav && nav.byIcao && nav.byIcao.RKPC;
    const jejuElev = (jejuAirport && Number.isFinite(jejuAirport.elevationM)) ? jejuAirport.elevationM : 36;
    const baseAnchor = this.defaultGeoAnchor
      || (typeof window !== 'undefined' ? (window.DEFAULT_GEO_ANCHOR || window.GEO_ANCHOR) : null);
    let jeju;
    if (typeof window !== 'undefined' && window.Geodesy && typeof window.Geodesy.wgs84ToGame === 'function' && baseAnchor) {
      jeju = window.Geodesy.wgs84ToGame(jejuPoint.lat, jejuPoint.lon, baseAnchor);
    } else if (typeof this.getJejuLocalPosition === 'function') {
      jeju = this.getJejuLocalPosition();
    } else {
      jeju = { x: -241243, z: 157770 };
    }
    this.setupAirborneCruiseState(jeju.x, 1100, jeju.z + 4200);
    this.flightPhase = 'CLIMB_CRUISE';
    this.phaseDisplay.textContent = '제주공항 상공 비행 (Jeju Flyover)';
    this.startTime = Date.now();
    this.isStalling = false;
    this.clearGPWS();
    if (this.cameraState) this.cameraState.chaseTargetInitialized = false;
    if (typeof this.resetFlight3dPhysics === 'function') this.resetFlight3dPhysics();
    this.updateFlapsUI();
    this.updateSpoilerUI();
    this.updateReverserUI();

    let token = this.geoIonToken || (typeof window !== 'undefined' ? (window.GEO_ION_TOKEN || '') : '');
    try { token = token || localStorage.getItem('hajun3d.ionToken') || ''; } catch (_) { /* storage disabled */ }
    const jejuMeta = typeof this.resolveAirportRunwayMeta === 'function'
      ? this.resolveAirportRunwayMeta({
          icao: 'RKPC',
          lat: jejuPoint.lat,
          lon: jejuPoint.lon,
          elevationM: jejuElev,
          runwayLengthM: 3180
        })
      : null;
    const jejuRwyLen = (jejuMeta && jejuMeta.runwayLengthM) || 3180;
    const jejuRunwayZone = {
      cx: jeju.x,
      cz: jeju.z,
      halfW: 250,
      halfL: Math.max(1200, jejuRwyLen * 0.65),
      length: jejuRwyLen,
      width: (jejuMeta && jejuMeta.runwayWidthM) || 46,
      targetY: -1.2,
      icao: 'RKPC',
      name: '제주국제공항 (Jeju)'
    };
    const jejuAnchorNext = { lat: jejuPoint.lat, lon: jejuPoint.lon, height: jejuElev };
    if (jejuMeta && Number.isFinite(jejuMeta.headingDeg)) {
      jejuAnchorNext.headingDeg = jejuMeta.headingDeg;
    }
    const tilesOn = (typeof this.retargetGeo === 'function' && (token || this.geoLayer))
      ? this.retargetGeo(
          jejuAnchorNext,
          { ionToken: token, simAnchor: { x: jeju.x, y: 0, z: jeju.z }, runwayZone: jejuRunwayZone, heightIsMsl: true }
        )
      : (typeof this.enableGeoTiles === 'function' && this.enableGeoTiles(token));
    if (this.jejuAirportGroup) this.jejuAirportGroup.visible = true;
    const streamReady = () => Boolean(this.geoLayer && this.geoLayer.stats && this.geoLayer.stats.tiles > 0);
    if (tilesOn || this.geoLayer) {
      const syncFallbackVisibility = () => {
        if (!this.isJejuFlyover || !this.jejuAirportGroup) return;
        if (streamReady()) {
          this.jejuAirportGroup.visible = false;
        } else {
          setTimeout(syncFallbackVisibility, 1000);
        }
      };
      syncFallbackVisibility();
    }
    this.showPopup('🏝️ 제주공항 상공 비행 시작! 제주도 경관과 3,000m 활주로를 조망하세요. (Flying over Jeju Airport)');
    this.startJetSound();
  },

  getPlacePresets() {
    const presets = [];
    const nav = typeof window !== 'undefined' ? window.AirportIndicators : null;
    if (nav && Array.isArray(nav.airports)) {
      for (const airport of nav.airports) {
        presets.push({
          id: airport.icao,
          name: `${airport.iata} ${airport.short} (${airport.icao})`,
          lat: airport.lat,
          lon: airport.lon,
          elevationM: airport.elevationM || 0,
          group: '🇰🇷 한국 주요 공항 · 명소'
        });
      }
    }
    const haeundae = (typeof window !== 'undefined' && window.GEO_POINTS) ? window.GEO_POINTS.haeundae : null;
    if (haeundae) {
      presets.push({
        id: 'HAEUNDAE',
        name: '해운대 LCT (Haeundae)',
        lat: haeundae.lat,
        lon: haeundae.lon,
        elevationM: 0,
        group: '🇰🇷 한국 주요 공항 · 명소'
      });
    }
    const globalApi = typeof window !== 'undefined' ? window.GlobalAirports : null;
    if (globalApi && Array.isArray(globalApi.featured3d)) {
      const seen = new Set(presets.map((p) => p.id));
      for (const airport of globalApi.featured3d) {
        if (!airport || seen.has(airport.icao)) continue;
        seen.add(airport.icao);
        const labelCity = airport.shortKo || airport.city || airport.name;
        presets.push({
          id: airport.icao,
          name: `${airport.iata || airport.icao} ${labelCity} (${airport.icao}) [3D]`,
          lat: airport.lat,
          lon: airport.lon,
          elevationM: airport.elevationM || 0,
          headingDeg: airport.headingDeg,
          runwayLengthM: airport.runwayLengthM,
          tiles3d: Boolean(airport.tiles3d),
          tiles3dDepth: airport.tiles3dDepth || 19,
          group: airport.categoryShortLabel || '🏙️ 3D 추천 공항'
        });
      }
    }
    return presets;
  },

  updateSelectedPlaceReadout() {
    if (!this.placeSelect || !this.placeCoords) return;
    const option = this.placeSelect.selectedOptions && this.placeSelect.selectedOptions[0];
    if (!option) return;
    const lat = Number(option.dataset.lat);
    const lon = Number(option.dataset.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      this.placeCoords.textContent = '—';
      return;
    }
    this.placeCoords.textContent = `${lat.toFixed(4)}°, ${lon.toFixed(4)}°`;
  },

  getSelectedPlace() {
    const option = this.placeSelect && this.placeSelect.selectedOptions && this.placeSelect.selectedOptions[0];
    if (!option) return null;
    const lat = Number(option.dataset.lat);
    const lon = Number(option.dataset.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const place = {
      id: option.value,
      name: (option.dataset && option.dataset.name) || option.textContent || option.value,
      lat,
      lon,
      elevationM: Number(option.dataset.elev) || 0
    };
    const hdg = Number(option.dataset.heading);
    if (Number.isFinite(hdg)) place.headingDeg = hdg;
    const rwyLen = Number(option.dataset.runway);
    if (Number.isFinite(rwyLen) && rwyLen > 0) place.runwayLengthM = rwyLen;
    if (option.dataset && option.dataset.tiles3d === '1') {
      place.tiles3d = true;
      place.tiles3dDepth = 19;
    }
    return place;
  },

  startAtPlace(place) {
    if (!place || !Number.isFinite(place.lat) || !Number.isFinite(place.lon)) return;
    if (this.placePickerPanel) this.placePickerPanel.classList.add('hidden');
    if (this.overlay) this.overlay.classList.add('hidden');
    this.showGateActionPrompt(false);
    this.isJejuFlyover = false;
    this.isPlaying = true;
    this.isDestroyed = false;
    this.isBellySliding = false;
    if (typeof this.resetPartialDamageState === 'function') this.resetPartialDamageState();
    this.isWaterLanding = false;
    this.waterSuccessShown = false;
    this.currentEmergency = null;
    if (typeof this.resetTailstrikeState === 'function') this.resetTailstrikeState();
    this.emergencyBonusGiven = false;
    this.isEngineOff = false;
    this.isJetwayDocked = false;
    const engBtnText = document.getElementById('engine-status-text');
    const engBtn = document.getElementById('engine-shutdown-btn');
    if (engBtnText) engBtnText.textContent = '엔진 ON';
    if (engBtn) engBtn.classList.remove('engine-off-btn');
    this.hullIntegrity = 100;
    this.passengers = 285;
    this.gearExtended = false;
    this.gearPhase = 'UP';
    this.gearPhaseTimer = 0.0;
    if (typeof this.updateGearUI === 'function') this.updateGearUI('UP', 'gear-up');
    this.flapIndex = 0;
    this.spoilerExtended = false;
    this.reverseThrustActive = false;

    this.buildAircraft(this.currentPlaneType);
    const baseAnchor = this.defaultGeoAnchor
      || (typeof window !== 'undefined' ? (window.DEFAULT_GEO_ANCHOR || window.GEO_ANCHOR) : null);
    const isKoreaRegion = place.lat >= 32 && place.lat <= 39 && place.lon >= 124 && place.lon <= 132;
    const isGimhaePlace = (place.id === 'RKPK')
      || Boolean(baseAnchor && Math.abs(place.lat - baseAnchor.lat) < 0.03 && Math.abs(place.lon - baseAnchor.lon) < 0.03);
    const isGimpoPlace = (place.id === 'RKSS') || (Math.abs(place.lat - 37.5583) < 0.05 && Math.abs(place.lon - 126.7910) < 0.05);
    const isIncheonPlace = (place.id === 'RKSI') || (Math.abs(place.lat - 37.4690) < 0.04 && Math.abs(place.lon - 126.4510) < 0.04);
    const spawnMode = place.spawnMode || 'cruise';
    const globalDir = (typeof window !== 'undefined' && window.GlobalAirports && Array.isArray(window.GlobalAirports.airports))
      ? window.GlobalAirports
      : null;
    const incheonRef = (isIncheonPlace && globalDir)
      ? globalDir.airports.find((a) => a.icao === 'RKSI') || null
      : null;
    const effectiveLat = (isIncheonPlace && spawnMode === 'runway' && Math.abs(place.lat - 37.4690) < 0.008 && Math.abs(place.lon - 126.4510) < 0.008)
      ? ((incheonRef && Number.isFinite(incheonRef.lat)) ? incheonRef.lat : 37.45809)
      : place.lat;
    const effectiveLon = (isIncheonPlace && spawnMode === 'runway' && Math.abs(place.lat - 37.4690) < 0.008 && Math.abs(place.lon - 126.4510) < 0.008)
      ? ((incheonRef && Number.isFinite(incheonRef.lon)) ? incheonRef.lon : 126.42866)
      : place.lon;
    let local = { x: 0, z: 0 };
    if (isGimhaePlace) {
      local = { x: 160, z: 0 };
    } else if (isKoreaRegion) {
      if (typeof window !== 'undefined' && window.Geodesy && typeof window.Geodesy.wgs84ToGame === 'function' && baseAnchor) {
        local = window.Geodesy.wgs84ToGame(effectiveLat, effectiveLon, baseAnchor);
      } else if (typeof window !== 'undefined' && typeof window.geoLocalDelta === 'function') {
        local = window.geoLocalDelta({ lat: effectiveLat, lon: effectiveLon, old: { x: 0, z: 0 } }).local;
      }
    }

    const aglM = spawnMode === 'scenic' ? 350 : 1100;
    const airportMeta = (!isGimhaePlace && !isGimpoPlace && typeof this.resolveAirportRunwayMeta === 'function')
      ? this.resolveAirportRunwayMeta(place)
      : null;
    const placeHasKnownElev = Number.isFinite(place.elevationM) && !place.elevationUnknown;
    const metaHasKnownElev = Boolean(airportMeta && Number.isFinite(airportMeta.elevationM) && airportMeta.elevationM > 0);
    const hasKnownElev = placeHasKnownElev || metaHasKnownElev;
    const groundElevM = placeHasKnownElev
      ? Number(place.elevationM)
      : (metaHasKnownElev ? Number(airportMeta.elevationM) : 0);
    // gimpo_airport.glb parallel runways (14L/32R, 14R/32L) align at 134.59° / 314.59°,
    // offset laterally by ±179.1m from the GLB origin median.
    const GIMPO_14L_HEADING_DEG = 134.59;
    const GIMPO_32R_HEADING_DEG = 314.59;
    const GIMPO_14L_OFFSET_X = -179.1;
    const headingNorm = Number.isFinite(place.headingDeg)
      ? ((place.headingDeg % 360) + 360) % 360
      : undefined;
    const gimpoUse32R = Boolean(
      isGimpoPlace && spawnMode === 'runway' && headingNorm !== undefined
      && Math.abs((((headingNorm - GIMPO_32R_HEADING_DEG) + 540) % 360) - 180) < 45
    );
    const gimpoHeadingDeg = gimpoUse32R ? GIMPO_32R_HEADING_DEG : GIMPO_14L_HEADING_DEG;
    const incheonHeadingDeg = (incheonRef && Number.isFinite(incheonRef.headingDeg)) ? incheonRef.headingDeg : 145;
    const headingDeg = isGimhaePlace && baseAnchor && Number.isFinite(baseAnchor.headingDeg)
      ? baseAnchor.headingDeg
      : ((isGimpoPlace && spawnMode === 'runway')
          ? gimpoHeadingDeg
          : ((isIncheonPlace && spawnMode === 'runway' && (headingNorm === undefined || headingNorm === 0))
              ? incheonHeadingDeg
              : (headingNorm !== undefined
                  ? headingNorm
                  : (airportMeta && Number.isFinite(airportMeta.headingDeg) ? ((airportMeta.headingDeg % 360) + 360) % 360 : undefined))));

    let token = typeof window !== 'undefined' ? (window.GEO_ION_TOKEN || '') : '';
    try { token = token || localStorage.getItem('hajun3d.ionToken') || ''; } catch (_) { /* storage disabled */ }

    const resolvedRwyLen = (Number.isFinite(place.runwayLengthM) && place.runwayLengthM > 0)
      ? place.runwayLengthM
      : (airportMeta ? airportMeta.runwayLengthM : (isGimhaePlace ? 3200 : (place.id === 'RKSI' ? 4000 : (isGimpoPlace ? 3600 : 0))));
    const isGlbAirport = (isGimhaePlace || place.id === 'RKPK' || place.id === 'RKSI' || place.id === 'RKSS');
    const needsRunwayZone = (!isGimpoPlace && !isGlbAirport && resolvedRwyLen > 0)
      || (spawnMode === 'runway' && place.id === 'RKSI');
    const runwayZone = needsRunwayZone
      ? {
          cx: local.x,
          cz: local.z,
          halfW: Math.max(250, ((place.runwayWidthM || (airportMeta && airportMeta.runwayWidthM) || 60)) * 4),
          halfL: Math.max(1200, resolvedRwyLen * 0.65),
          length: resolvedRwyLen,
          width: (airportMeta && airportMeta.runwayWidthM) || 46,
          targetY: -1.2,
          icao: (airportMeta && airportMeta.icao) || place.id || '',
          name: (airportMeta && airportMeta.name) || place.name || ''
        }
      : (isGimpoPlace && spawnMode === 'runway'
          ? {
              cx: local.x,
              cz: local.z,
              halfW: 2400,
              halfL: 2400,
              length: 3600,
              width: 60,
              targetY: -1.2,
              icao: 'RKSS',
              name: place.name || '김포국제공항',
              skipProceduralRunway: true
            }
          : null);

    const canRunwayTakeoff = spawnMode === 'runway' && (Boolean(runwayZone) || isGimhaePlace);
    const effectiveRwyLen = Math.max(1800, Math.min(4800, resolvedRwyLen || 3000));
    const startTakeoffX = isGimpoPlace
      ? (local.x + (gimpoUse32R ? -GIMPO_14L_OFFSET_X : GIMPO_14L_OFFSET_X))
      : local.x;
    const startTakeoffZ = isGimhaePlace ? 1400 : (local.z + Math.max(400, (effectiveRwyLen / 2) - 180));

    if (canRunwayTakeoff) {
      this.groundY = (this.currentPlaneType === 'ancestor') ? 1.65 : 6.84;
      this.gearExtended = true;
      this.gearPhase = 'DOWN';
      this.gearPhaseTimer = 0.0;
      if (typeof this.updateGearUI === 'function') this.updateGearUI('DOWN', 'gear-down');
      if (this.planeGroup && this.planeGroup.position) {
        this.planeGroup.position.set(startTakeoffX, this.groundY, startTakeoffZ);
      }
      this.yaw = 0.0;
      this.pitch = 0.0;
      this.roll = 0.0;
      if (typeof THREE !== 'undefined' && typeof THREE.Vector3 === 'function'
        && this.planeGroup && this.planeGroup.quaternion && typeof this.planeGroup.quaternion.setFromAxisAngle === 'function') {
        this.planeGroup.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.0);
      }
      if (this.planeGroup) this.planeGroup.visible = true;
      this.throttle = 1.0;
      this.n1 = 92.0;
      this.targetN1 = 100.0;
      if (typeof this.syncTouchThrottleUI === 'function') this.syncTouchThrottleUI(1.0);
      this.flapIndex = 1;
      this.spoilerExtended = false;
      this.reverseThrustActive = false;
      this.groundSpeed = 0.0;
      this.speed = 0.0;
      this.verticalSpeed = 0.0;
      this.isOnGround = true;
      if (this.velocity && typeof this.velocity.set === 'function') this.velocity.set(0, 0, 0);
      this.flightPhase = 'TAKEOFF_RUN';
      if (this.phaseDisplay) this.phaseDisplay.textContent = `${place.name} 활주로 이륙 활주 (Takeoff)`;
    } else {
      const spawnAlt = hasKnownElev ? groundElevM + aglM : Math.max(4500, aglM);
      this.setupAirborneCruiseState(local.x, spawnAlt, local.z);
      this.flightPhase = 'CLIMB_CRUISE';
      const modeLabel = spawnMode === 'scenic' ? '저고도 경관 비행' : '상공 비행';
      if (this.phaseDisplay) this.phaseDisplay.textContent = `${place.name} ${modeLabel} (Selected Place)`;
    }

    this.startTime = Date.now();
    this.isStalling = false;
    this.clearGPWS();
    if (this.cameraState) this.cameraState.chaseTargetInitialized = false;
    if (!canRunwayTakeoff && typeof this.resetFlight3dPhysics === 'function') {
      this.resetFlight3dPhysics();
    }
    this.updateFlapsUI();
    this.updateSpoilerUI();
    this.updateReverserUI();

    const anchorNext = isGimhaePlace && baseAnchor
      ? { ...baseAnchor }
      : { lat: effectiveLat, lon: effectiveLon, height: groundElevM };
    if (!isGimhaePlace && headingDeg !== undefined) anchorNext.headingDeg = headingDeg;

    const retargetOptions = {
      ionToken: token,
      simAnchor: isGimhaePlace ? { x: 160, y: 0, z: 1600 } : { x: local.x, y: 0, z: local.z },
      runwayZone,
      heightIsMsl: !isGimhaePlace
    };
    if (isGimpoPlace) {
      retargetOptions.flatZones = [
        { minX: local.x - 2400, maxX: local.x + 2400, minZ: local.z - 2400, maxZ: local.z + 2400, height: 0, blendMargin: 600 }
      ];
    } else if (!isGimhaePlace && !runwayZone) {
      retargetOptions.flatZones = [];
    }

    const tilesOn = typeof this.retargetGeo === 'function'
      && this.retargetGeo(anchorNext, retargetOptions);
    if (canRunwayTakeoff && runwayZone && !tilesOn) {
      this.activeRunwayZone = { ...runwayZone };
      if (!runwayZone.skipProceduralRunway && typeof this.buildProceduralAirportRunway === 'function') {
        this.buildProceduralAirportRunway({
          cx: runwayZone.cx,
          cz: runwayZone.cz,
          length: effectiveRwyLen,
          width: runwayZone.width || 46,
          icao: runwayZone.icao || '',
          name: runwayZone.name || '',
          headingDeg
        });
      }
    }
    if (typeof this.alignGimpoAirportToActiveGeo === 'function') {
      this.alignGimpoAirportToActiveGeo();
    }
    if (canRunwayTakeoff && typeof this.resetFlight3dPhysics === 'function') {
      this.resetFlight3dPhysics();
    }

    // Sync shareable URL query params without reloading.
    if (typeof window !== 'undefined' && window.history && typeof window.history.replaceState === 'function' && window.location) {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('geoLat', anchorNext.lat.toFixed(5));
        url.searchParams.set('geoLon', anchorNext.lon.toFixed(5));
        if (Number.isFinite(anchorNext.headingDeg)) url.searchParams.set('geoHeading', anchorNext.headingDeg.toFixed(1));
        else url.searchParams.delete('geoHeading');
        const resolvedAnchorHeight = (this.geoAnchor && Number.isFinite(this.geoAnchor.height))
          ? this.geoAnchor.height
          : NaN;
        if (Number.isFinite(resolvedAnchorHeight)) {
          url.searchParams.set('geoHeight', resolvedAnchorHeight.toFixed(1));
        } else {
          url.searchParams.delete('geoHeight');
        }
        window.history.replaceState(null, '', url.toString());
      } catch (_) { /* file:// or sandboxed iframe */ }
    }

    // If elevation was unknown or defaulted to 0 at launch (e.g. mountain pin or stale dropdown option
    // with elevationUnknown stripped), sample real Terrarium MSL asynchronously and re-anchor the globe
    // so terrain never sits above the plane.
    const needsElevationCheck = (!hasKnownElev || groundElevM === 0);
    if (needsElevationCheck && !isGimhaePlace && !isGimpoPlace && tilesOn && typeof this.sampleSpawnElevationM === 'function') {
      const targetLat = anchorNext.lat;
      const targetLon = anchorNext.lon;
      this.sampleSpawnElevationM(targetLat, targetLon, 0).then((res) => {
        if (!res || !res.sampled || !Number.isFinite(res.elevationM) || res.elevationM < 15) return;
        if (!this.geoAnchor || Math.abs(this.geoAnchor.lat - targetLat) > 1e-4 || Math.abs(this.geoAnchor.lon - targetLon) > 1e-4) return;
        if (typeof this.retargetGeo === 'function') {
          const updatedAnchor = { ...anchorNext, height: res.elevationM };
          this.retargetGeo(updatedAnchor, { ...retargetOptions, heightIsMsl: true });
          if (typeof window !== 'undefined' && window.history && typeof window.history.replaceState === 'function' && window.location) {
            try {
              const url = new URL(window.location.href);
              if (this.geoAnchor && Number.isFinite(this.geoAnchor.height)) {
                url.searchParams.set('geoHeight', this.geoAnchor.height.toFixed(1));
                window.history.replaceState(null, '', url.toString());
              }
            } catch (_) { /* ignore */ }
          }
        }
      }).catch(() => {});
    }

    if (typeof window !== 'undefined' && window.LocationPicker) {
      if (typeof window.LocationPicker.recordRecent === 'function') window.LocationPicker.recordRecent(place);
      if (typeof window.LocationPicker.syncLobbyLabel === 'function') window.LocationPicker.syncLobbyLabel(place);
    }

    const tilesActive = Boolean(this.geoLayer) || Boolean(tilesOn);
    if (canRunwayTakeoff) {
      this.showPopup(`🛫 ${place.name} ${Math.round(effectiveRwyLen)}m 활주로 정렬! (플랩 1 전개 완료) 속도 200km/h 도달 시 ↓ 아래 화살표를 당겨 이륙하세요!`);
    } else {
      const modeLabel = spawnMode === 'scenic' ? '저고도 경관 비행' : '상공 비행';
      this.showPopup(tilesActive
        ? `📍 ${place.name} ${modeLabel} 시작! (${place.lat.toFixed(4)}°, ${place.lon.toFixed(4)}°) · 선택 지점 기준 타일 프레임`
        : `📍 ${place.name} ${modeLabel} 시작! (${place.lat.toFixed(4)}°, ${place.lon.toFixed(4)}°) · 타일 프레임 사용 불가`);
    }
    this.startJetSound();
  },

  getCameraModeDefs() {
    return [
      { id: '3rd', icon: '🎥', short: '3인칭', label: '3인칭 후방 시점 (Chase)' },
      { id: '1st', icon: '🧑‍✈️', short: '1인칭', label: '1인칭 조종석 시점 (Cockpit)' },
      { id: 'wing', icon: '🪽', short: '날개', label: '승객 창가 날개 시점 (Wing)' },
      { id: 'drone', icon: '🛸', short: '드론', label: '드론 360° 오빗 시점 (Drone)' },
      { id: 'flyby', icon: '🎬', short: '플라이바이', label: '시네마틱 플라이바이 (Flyby)' },
      { id: 'tower', icon: '🗼', short: '관제탑', label: '공항 관제탑 시점 (Tower)' },
      { id: 'gear', icon: '🛞', short: '랜딩기어', label: '동체 하부 랜딩기어 시점 (Gear)' },
      { id: 'hud', icon: '🎯', short: 'HUD', label: '순수 HUD 전방 시점 (HUD)' }
    ];
  },

  setCameraMode(mode) {
    const defs = this.getCameraModeDefs();
    const def = defs.find((d) => d.id === mode) || defs[0];
    this.cameraMode = def.id;

    if (this.planeGroup) {
      const hideAirframeForInteriorView = (def.id === '1st' || def.id === 'hud');
      this.planeGroup.visible = !this.isDestroyed && !hideAirframeForInteriorView;
    }

    const cs = typeof this.ensureCameraState === 'function' ? this.ensureCameraState() : this.cameraState;
    if (cs) {
      cs.flybySet = false;
      cs.flybyRegime = null;
      cs.droneInitialized = false;
      cs.chaseTargetInitialized = false;
      if (def.id === '3rd') cs.chasePos.set(0, 0, 0);
    }

    if (this.camModeText) {
      this.camModeText.textContent = def.short;
    }
    this.updateCameraModeUI();
    if (typeof this.updatePovResetButton === 'function') this.updatePovResetButton();
    this.showPopup(`${def.icon} ${def.label}`);
  },

  updateCameraModeUI() {
    document.querySelectorAll('[data-cam-mode]').forEach((btn) => {
      if (btn.dataset.camMode === this.cameraMode) btn.classList.add('active');
      else btn.classList.remove('active');
    });
  },

  toggleCameraMenu(forceClose = false) {
    const menu = document.getElementById('cam-mode-menu');
    if (!menu) return;
    if (forceClose) {
      menu.classList.add('hidden');
      return;
    }
    this.toggleEffectMenu(true);
    menu.classList.toggle('hidden');
    this.updateCameraModeUI();
  },

  toggleEffectMenu(forceClose = false) {
    const menu = document.getElementById('effect-settings-menu');
    if (!menu) return;
    if (forceClose) {
      menu.classList.add('hidden');
      return;
    }
    const camMenu = document.getElementById('cam-mode-menu');
    if (camMenu) camMenu.classList.add('hidden');
    menu.classList.toggle('hidden');
    this.updateSpeedEffectUI();
  },

  updateSpeedEffectUI() {
    const intensity = typeof this.speedEffectIntensity === 'number'
      ? Math.min(1.0, Math.max(0.0, this.speedEffectIntensity))
      : 0.35;
    const pct = Math.round(intensity * 100);
    const labelText = pct === 0 ? '속도감 OFF' : `속도감 ${pct}%`;

    const btnText = document.getElementById('effect-intensity-text');
    if (btnText) btnText.textContent = labelText;

    const valPc = document.getElementById('effect-slider-val-pc');
    if (valPc) valPc.textContent = pct === 0 ? 'OFF (0%)' : `${pct}%`;

    const valMob = document.getElementById('effect-slider-val-mobile');
    if (valMob) valMob.textContent = pct === 0 ? 'OFF (0%)' : `${pct}%`;

    const sliderPc = document.getElementById('effect-intensity-slider-pc');
    if (sliderPc && Number(sliderPc.value) !== pct) sliderPc.value = String(pct);

    const sliderMob = document.getElementById('effect-intensity-slider-mobile');
    if (sliderMob && Number(sliderMob.value) !== pct) sliderMob.value = String(pct);

    document.querySelectorAll('[data-effect-preset]').forEach((btn) => {
      if (Number(btn.dataset.effectPreset) === pct) btn.classList.add('active');
      else btn.classList.remove('active');
    });
  },

  toggleCamera() {
    const defs = this.getCameraModeDefs();
    const curIdx = defs.findIndex((d) => d.id === this.cameraMode);
    const nextDef = defs[(curIdx + 1) % defs.length];
    this.setCameraMode(nextDef.id);
  },

  showPopup(text) {
    this.popupMsg.textContent = text;
    this.popupMsg.classList.add('show');
    clearTimeout(this.popupTimer);
    this.popupTimer = setTimeout(() => {
      this.popupMsg.classList.remove('show');
    }, 1800);
  },

  updateFlapsUI() {
    if (this.flapsText) this.flapsText.textContent = `플랩 ${this.flaps[this.flapIndex]}`;
    if (this.flapsBtn) {
      if (this.flapIndex > 0) this.flapsBtn.classList.add('flaps-active');
      else this.flapsBtn.classList.remove('flaps-active');
    }
  },

  updateSpoilerUI() {
    if (this.spoilerText) this.spoilerText.textContent = this.spoilerExtended ? '스포일러 EXT' : '스포일러 RET';
    if (this.spoilerBtn) {
      if (this.spoilerExtended) this.spoilerBtn.classList.add('spoiler-extended');
      else this.spoilerBtn.classList.remove('spoiler-extended');
    }
  },

  updateReverserUI() {
    if (this.reverserText) this.reverserText.textContent = this.reverseThrustActive ? '역추진 ACTIVE' : '역추진 OFF';
    if (this.reverserBtn) {
      if (this.reverseThrustActive) this.reverserBtn.classList.add('reverser-active');
      else this.reverserBtn.classList.remove('reverser-active');
    }
  },

  isPropellerAircraft(type) {
    const t = String(type || this.currentPlaneType || '').toLowerCase();
    return t === 'atr72' || t === 'amphibian' || t === 'cl215' || t === 'ancestor';
  },

  togglePropFeather(mode) {
    if (!this.isPropellerAircraft()) {
      this.showPopup('ℹ️ 제트기에는 프로펠러 페더링(Feathering) 기능이 없습니다. (ATR 72 · CL-215 · 1903 비행기 전용)');
      return false;
    }
    if (mode === 'left') {
      this.isPropFeatheredL = !this.isPropFeatheredL;
    } else if (mode === 'right') {
      this.isPropFeatheredR = !this.isPropFeatheredR;
    } else if (mode === 'both') {
      const next = !(this.isPropFeatheredL && this.isPropFeatheredR);
      this.isPropFeatheredL = next;
      this.isPropFeatheredR = next;
    } else {
      // H 키 순환: OFF → L만 → R만 → 양쪽 → OFF
      if (!this.isPropFeatheredL && !this.isPropFeatheredR) {
        this.isPropFeatheredL = true;
        this.isPropFeatheredR = false;
      } else if (this.isPropFeatheredL && !this.isPropFeatheredR) {
        this.isPropFeatheredL = false;
        this.isPropFeatheredR = true;
      } else if (!this.isPropFeatheredL && this.isPropFeatheredR) {
        this.isPropFeatheredL = true;
        this.isPropFeatheredR = true;
      } else {
        this.isPropFeatheredL = false;
        this.isPropFeatheredR = false;
      }
    }
    this.isPropFeathered = Boolean(this.isPropFeatheredL && this.isPropFeatheredR);
    this.updatePropFeatherUI();

    if (this.isPropFeatheredL && this.isPropFeatheredR) {
      this.showPopup('🪶 프로펠러 양쪽 모두 페더링 ON! (단축키 H: 순환)');
    } else if (this.isPropFeatheredL) {
      this.showPopup('🪶 좌측(L) 1번 프로펠러만 페더링 ON! (우측 가동 중 · 비대칭 추력 주의)');
    } else if (this.isPropFeatheredR) {
      this.showPopup('🪶 우측(R) 2번 프로펠러만 페더링 ON! (좌측 가동 중 · 비대칭 추력 주의)');
    } else {
      this.showPopup('🔄 프로펠러 양쪽 모두 정상 가동(UNFEATHER) 복귀!');
    }
    return this.isPropFeatheredL || this.isPropFeatheredR;
  },

  updatePropFeatherUI() {
    const isProp = this.isPropellerAircraft();
    const featL = Boolean(isProp && this.isPropFeatheredL);
    const featR = Boolean(isProp && this.isPropFeatheredR);
    const featBoth = featL && featR;

    const btn = document.getElementById('feather-btn');
    const txt = document.getElementById('feather-text');
    if (btn) {
      btn.classList.toggle('hidden', !isProp);
      btn.classList.toggle('reverser-active', featL || featR);
    }
    if (txt) {
      if (featBoth) txt.textContent = '페더링 양쪽 ON';
      else if (featL) txt.textContent = '페더링 L ON';
      else if (featR) txt.textContent = '페더링 R ON';
      else txt.textContent = '페더링 OFF';
    }

    const btnL = document.getElementById('feather-l-btn');
    const btnR = document.getElementById('feather-r-btn');
    const btnB = document.getElementById('feather-both-btn');
    if (btnL) {
      btnL.classList.toggle('hidden', !isProp);
      btnL.classList.toggle('reverser-active', featL);
    }
    if (btnR) {
      btnR.classList.toggle('hidden', !isProp);
      btnR.classList.toggle('reverser-active', featR);
    }
    if (btnB) {
      btnB.classList.toggle('hidden', !isProp);
      btnB.classList.toggle('reverser-active', featBoth);
    }

    const mobFeatherBtn = document.getElementById('mobile-feather-btn');
    const mobFeatherStatus = document.getElementById('mobile-feather-status');
    if (mobFeatherBtn) {
      mobFeatherBtn.classList.toggle('hidden', !isProp);
    }
    if (mobFeatherStatus) {
      if (featBoth) mobFeatherStatus.textContent = '양쪽 ON';
      else if (featL) mobFeatherStatus.textContent = 'L ON';
      else if (featR) mobFeatherStatus.textContent = 'R ON';
      else mobFeatherStatus.textContent = 'OFF';
    }
  },

  // ----------------------------------------------------------------
  // Nearby landmark panel — Wikipedia geosearch, bundled offline fallback
  // ----------------------------------------------------------------
  setLandmarkPanelVisible(visible) {
    const panel = this.landmarkPanel;
    if (!panel) return;
    this.landmarkPanelOpen = Boolean(visible);
    panel.classList.toggle('hidden', !this.landmarkPanelOpen);
    const button = document.getElementById('landmark-btn');
    if (button) button.classList.toggle('active', this.landmarkPanelOpen);
    if (this.landmarkBtnText) {
      this.landmarkBtnText.textContent = this.landmarkPanelOpen ? '닫기' : '주변 명소';
    }
    if (!this.landmarkPanelOpen) {
      if (this.landmarkDetail) this.landmarkDetail.classList.add('hidden');
      this.selectedLandmarkItem = null;
      this.selectedLandmarkId = null;
      const pins = typeof window !== 'undefined' ? window.LandmarkPins : null;
      if (pins && typeof pins.select === 'function') pins.select(null);
    }
  },

  toggleLandmarkPanel(forceClose = false) {
    const next = forceClose ? false : !this.landmarkPanelOpen;
    this.setLandmarkPanelVisible(next);
    if (next) this.loadLandmarks(true);
    else this.landmarkLoadSeq++;
  },

  refreshLandmarkPanel() {
    if (!this.landmarkPanelOpen) this.toggleLandmarkPanel();
    else this.loadLandmarks(true);
  },

  landmarkPosition() {
    const pos = this.planeGroup && this.planeGroup.position;
    if (!pos) return null;
    const route = typeof window !== 'undefined' ? window.RouteModel : null;
    if (route && typeof route.currentLatLon === 'function') {
      const at = route.currentLatLon(pos.x, pos.z, !this.geoLayer, this.selectedDestinationIcao);
      if (at && Number.isFinite(at.lat) && Number.isFinite(at.lon)) return at;
    }
    if (typeof window.geoLocalToLatLon === 'function') {
      const base = this.geoSimAnchorBase || window.GEO_SIM_ANCHOR || { x: 160, z: 0 };
      return window.geoLocalToLatLon(pos.x - base.x, pos.z - (base.z || 0));
    }
    return null;
  },

  setLandmarkStatus(text, kind) {
    if (!this.landmarkStatus) return;
    this.landmarkStatus.textContent = text;
    this.landmarkStatus.classList.toggle('online', kind === 'online');
    this.landmarkStatus.classList.toggle('local', kind === 'local');
  },

  loadLandmarks(force = false) {
    const service = typeof window !== 'undefined' ? window.NearbyLandmarks : null;
    if (!service) return;
    const at = this.landmarkPosition();
    if (!at) {
      this.setLandmarkStatus('위치 확인 중', 'local');
      return;
    }
    const now = Date.now();
    const nav = window.AirportIndicators;
    const moved = !this.landmarkLastAt || (nav && typeof nav.distanceKm === 'function'
      ? nav.distanceKm(at, this.landmarkLastAt)
      : 0) > 0.8;
    if (!force && now - (this.landmarkLastLoad || 0) < 8000 && !moved) return;
    this.landmarkLastLoad = now;
    this.landmarkLastAt = at;
    const seq = ++this.landmarkLoadSeq;
    this.setLandmarkStatus('온라인 검색 중…');
    service.load({
      lat: at.lat,
      lon: at.lon,
      radiusM: service.DEFAULT_RADIUS_M,
      limit: service.DEFAULT_LIMIT,
      language: this.landmarkLanguage,
      force
    }).then(result => {
      if (seq !== this.landmarkLoadSeq) return;
      this.landmarkItems = result.items || [];
      if (this.landmarkPanelOpen) this.renderLandmarkRows();
      const pins = typeof window !== 'undefined' ? window.LandmarkPins : null;
      if (pins && typeof pins.setItems === 'function') pins.setItems(this.landmarkItems);
      const online = result.source === 'online';
      this.setLandmarkStatus(online ? '온라인' : '오프라인', online ? 'online' : 'local');
      if (this.landmarkSource) {
        this.landmarkSource.textContent = online
          ? `Wikipedia · CC BY-SA · ${String(this.landmarkLanguage).toUpperCase()}`
          : '내장 랜드마크 · 오프라인';
      }
    }).catch(() => {
      if (seq === this.landmarkLoadSeq) {
        this.setLandmarkStatus('검색 실패', 'local');
      }
    });
  },

  renderLandmarkRows() {
    if (!this.landmarkList) return;
    this.landmarkList.replaceChildren();
    this.landmarkRows = [];
    const items = this.landmarkItems || [];
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'landmark-empty';
      empty.textContent = '주변 10 km 내 정보가 없습니다.';
      this.landmarkList.appendChild(empty);
      return;
    }
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'landmark-row';
      row.addEventListener('click', () => this.showLandmarkDetail(item));
      if (item.thumbnail) {
        const image = document.createElement('img');
        image.className = 'landmark-thumb';
        image.alt = '';
        image.loading = 'lazy';
        image.referrerPolicy = 'no-referrer';
        image.src = item.thumbnail;
        image.addEventListener('error', () => {
          const placeholder = document.createElement('div');
          placeholder.className = 'landmark-thumb-placeholder';
          placeholder.textContent = '🗺️';
          image.replaceWith(placeholder);
        });
        row.appendChild(image);
      } else {
        const placeholder = document.createElement('div');
        placeholder.className = 'landmark-thumb-placeholder';
        placeholder.textContent = '🗺️';
        row.appendChild(placeholder);
      }
      const info = document.createElement('div');
      info.className = 'landmark-info';
      const title = document.createElement(item.url ? 'a' : 'div');
      title.className = 'landmark-name';
      title.textContent = item.title;
      if (item.url) {
        title.href = item.url;
        title.target = '_blank';
        title.rel = 'noopener noreferrer';
      }
      const extract = document.createElement('div');
      extract.className = 'landmark-extract';
      extract.textContent = item.extract || '설명 없음';
      const metrics = document.createElement('div');
      metrics.className = 'landmark-metrics';
      const distance = document.createElement('span');
      distance.className = 'dist';
      distance.textContent = '--';
      const bearing = document.createElement('span');
      bearing.className = 'brg';
      bearing.textContent = '---°';
      metrics.append(distance, bearing);
      info.append(title, extract, metrics);
      row.appendChild(info);
      this.landmarkList.appendChild(row);
      this.landmarkRows.push({ item, row, distance, bearing });
    }
    this.updateLandmarkRows();
  },

  updateLandmarkRows() {
    const service = typeof window !== 'undefined' ? window.NearbyLandmarks : null;
    const at = this.landmarkPosition();
    if (!service || !at || !this.landmarkRows) return;
    const formatKm = (km) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`);
    for (const row of this.landmarkRows) {
      const km = service.distanceKm(at, row.item);
      const brg = service.bearingDeg(at, row.item);
      row.distance.textContent = formatKm(km);
      row.bearing.textContent = `${String(Math.round(brg) % 360).padStart(3, '0')}°`;
    }
    if (this.landmarkDetail && !this.landmarkDetail.classList.contains('hidden') && this.selectedLandmarkItem) {
      const km = service.distanceKm(at, this.selectedLandmarkItem);
      const brg = service.bearingDeg(at, this.selectedLandmarkItem);
      if (this.landmarkDetailDistance) this.landmarkDetailDistance.textContent = formatKm(km);
      if (this.landmarkDetailBearing) {
        this.landmarkDetailBearing.textContent = `${String(Math.round(brg) % 360).padStart(3, '0')}°`;
      }
    }
  },

  showLandmarkDetail(item) {
    if (!item) return;
    this.selectedLandmarkItem = item;
    this.selectedLandmarkId = item.id;
    this.setLandmarkPanelVisible(true);
    if (!this.landmarkRows.length && this.landmarkItems && this.landmarkItems.length) {
      this.renderLandmarkRows();
    }
    if (this.landmarkDetail) {
      if (this.landmarkDetailTitle) this.landmarkDetailTitle.textContent = item.title || '장소 정보';
      if (this.landmarkDetailExtract) {
        this.landmarkDetailExtract.textContent = item.extract || '설명이 없습니다.';
        this.landmarkDetailExtract.scrollTop = 0;
      }
      if (this.landmarkDetailCoords) {
        this.landmarkDetailCoords.textContent = Number.isFinite(item.lat) && Number.isFinite(item.lon)
          ? `${item.lat.toFixed(5)}°, ${item.lon.toFixed(5)}°`
          : '';
      }
      if (this.landmarkDetailLink) {
        if (item.url) {
          this.landmarkDetailLink.href = item.url;
          this.landmarkDetailLink.classList.remove('hidden');
        } else {
          this.landmarkDetailLink.removeAttribute('href');
          this.landmarkDetailLink.classList.add('hidden');
        }
      }
      this.landmarkDetail.classList.remove('hidden');
    }
    const pins = typeof window !== 'undefined' ? window.LandmarkPins : null;
    if (pins && typeof pins.select === 'function') pins.select(item.id);
    for (const row of this.landmarkRows || []) {
      if (row.row) row.row.classList.toggle('selected', String(row.item.id) === String(item.id));
    }
    this.updateLandmarkRows();
  },

  closeLandmarkDetail() {
    this.selectedLandmarkItem = null;
    this.selectedLandmarkId = null;
    if (this.landmarkDetail) this.landmarkDetail.classList.add('hidden');
    const pins = typeof window !== 'undefined' ? window.LandmarkPins : null;
    if (pins && typeof pins.select === 'function') pins.select(null);
    for (const row of this.landmarkRows || []) {
      if (row.row) row.row.classList.remove('selected');
    }
  },

  // ----------------------------------------------------------------
  // 12. HUD 계기판 수치 갱신 (Layout Reflow 최적화)
  // ----------------------------------------------------------------
  updateHUD() {
    // 1. 자세계 (인공수평의 PFD) 갱신: 매 프레임 즉각 회전
    if (this.attitudeHorizon) {
      const localRight = new THREE.Vector3(1, 0, 0).applyQuaternion(this.planeGroup.quaternion);
      const forwardVec = new THREE.Vector3(0, 0, -1).applyQuaternion(this.planeGroup.quaternion);
      const bankTilt = THREE.MathUtils.clamp(localRight.y, -1, 1);
      const bankAngle = Math.asin(bankTilt); // 우측 롤 시 음수 rad
      const pitchPixels = Math.max(-28, Math.min(28, forwardVec.y * 50));
      this.attitudeHorizon.style.transform = `rotate(${bankAngle}rad) translateY(${pitchPixels}px)`;
    }

    // 2. DOM 텍스트 및 게이지 바: 2프레임에 1회 갱신 (브라우저 Layout Reflow/끊김 제거)
    this.hudFrameCount = (this.hudFrameCount || 0) + 1;
    if (this.hudFrameCount % 2 !== 0) return;

    if (typeof this.updatePovResetButton === 'function') {
      this.updatePovResetButton();
    }

    const specs = this.getAircraftSpecs(this.currentPlaneType);
    const heliCfg = typeof this.getHelicopterConfig === 'function' ? this.getHelicopterConfig(this.currentPlaneType) : null;
    if (heliCfg?.hud?.mode === 'helicopter') {
      const f3d = globalThis.FlightSimCore || globalThis.Flight3dPhysics;
      const tel = this._helicopterTelemetry || {};
      const hudState = typeof f3d?.computeHelicopterHudState === 'function'
        ? f3d.computeHelicopterHudState({
            linearVelocity: tel.velocity || [this.velocity?.x || 0, this.velocity?.y || 0, this.velocity?.z || 0],
            quaternion: tel.quaternion || [this.planeGroup.quaternion.x, this.planeGroup.quaternion.y, this.planeGroup.quaternion.z, this.planeGroup.quaternion.w],
            rotorRpmPct: tel.rotorRpmPct ?? 100,
            torquePct: tel.torquePct ?? 40,
            aglM: tel.agl ?? Math.max(0, this.planeGroup.position.y - (this.groundY || 6.84)),
            vsiMps: tel.vsi ?? this.verticalSpeed ?? 0,
            engineOn: tel.engineOn !== false && !this.isEngineOff,
          }, {
            aircraftId: 'MD500',
            aircraftConfig: heliCfg,
          })
        : null;
      this._helicopterHudState = hudState;

      const nrPct = Math.round(tel.rotorRpmPct ?? 100);
      const tqPct = Math.round(tel.torquePct ?? 40);
      const iasKt = Math.round((tel.ias || 0) * 1.94384);
      const iasKmh = Math.round((tel.ias || 0) * 3.6);
      if (this.speedTitle) {
        this.speedTitle.textContent = `ROTOR (NR: ${nrPct}% | TQ: ${tqPct}%)`;
      }
      if (this.speedVal) {
        const tag = tel.onGround ? ' [지상]' : (hudState?.vrsCaution?.active ? ' [VRS 주의]' : ' [비행]');
        this.speedVal.textContent = `${iasKmh} km/h (${iasKt} kt)${tag}`;
      }
      if (this.speedBar) {
        this.speedBar.style.width = `${Math.min(100, Math.round((iasKt / 160) * 100))}%`;
      }
      const aglM = Math.max(0, Math.round(tel.agl ?? (this.planeGroup.position.y - (this.groundY || 6.84))));
      const aglFt = Math.round(aglM * 3.28084);
      if (this.altVal) {
        this.altVal.textContent = tel.onGround ? `0 m (0 ft) [지상]` : `${aglM} m (${aglFt} ft) [RADALT]`;
      }
      if (this.altBar) {
        this.altBar.style.width = `${Math.min(100, Math.round((aglM / 500) * 100))}%`;
      }
      if (this.vsiVal) {
        const vsiMps = tel.vsi ?? this.verticalSpeed ?? 0;
        const vsiFpm = Math.round(vsiMps * 196.85);
        this.vsiVal.textContent = `${vsiMps >= 0 ? '+' : ''}${vsiMps.toFixed(1)} m/s (${vsiFpm >= 0 ? '+' : ''}${vsiFpm} fpm)`;
        this.vsiVal.style.color = vsiMps < -8 ? '#ef4444' : (vsiMps < -5 ? '#f59e0b' : '#38bdf8');
      }
      return;
    }
    this._helicopterHudState = null;

    const localRight = new THREE.Vector3(1, 0, 0).applyQuaternion(this.planeGroup.quaternion);
    const bankTilt = THREE.MathUtils.clamp(localRight.y, -1, 1);
    const bankAngle = Math.abs(Math.asin(bankTilt));
    const loadFactorG = 1.0 / Math.max(0.35, Math.cos(bankAngle));
    const flapMult = [1.0, 0.88, 0.78, 0.68][this.flapIndex] || 1.0;
    const dynamicVStall = Math.round(specs.vStallCleanKmh * flapMult * Math.sqrt(loadFactorG) + (this.gearExtended ? 8 : 0));

    if (this.speedTitle) {
      this.speedTitle.textContent = `SPEED (V_stall: ${dynamicVStall} km/h)`;
    }

    const onWater = Boolean(this._flight3dCore?.telemetry?.onWater) || (this.isOnGround && Boolean(this._isOverWaterSurface));
    const kmh = Math.round(this.speed * 280);
    const knots = Math.round(kmh / 1.852);
    this.speedVal.textContent = onWater
      ? `${kmh} km/h (${knots} kt) [수상 활주]`
      : (this.isOnGround ? `${kmh} km/h (${knots} kt) [지상 주행]` : `${kmh} km/h (${knots} kt) [비행 IAS]`);
    const speedPercent = Math.min(100, Math.round((kmh / 800) * 100));
    this.speedBar.style.width = `${speedPercent}%`;

    const altRefY = this._isOverWaterSurface ? Math.min(this.groundY || 6.84, -0.3) : (this.groundY || 6.84);
    const altitude = Math.max(0, Math.round(this.planeGroup.position.y - altRefY));
    const altFt = Math.round(altitude * 3.28084);
    this.altVal.textContent = onWater
      ? `0 m (0 ft) [수면]`
      : (this.isOnGround ? `0 m (0 ft) [지상]` : `${altitude} m (${altFt} ft) [QNH]`);
    const altPercent = Math.min(100, Math.round((altitude / 2500) * 100));
    this.altBar.style.width = `${altPercent}%`;

    // 2. 수직 승강계 (VSI) 갱신
    if (this.vsiVal) {
      const vsi = this.verticalSpeed.toFixed(1);
      const vsiFpm = Math.round(this.verticalSpeed * 196.85);
      this.vsiVal.textContent = (this.verticalSpeed >= 0 ? '+' : '') + vsi + ' m/s (' + (vsiFpm >= 0 ? '+' : '') + vsiFpm + ' fpm)';
      if (this.verticalSpeed < -8) {
        this.vsiVal.style.color = '#ef4444'; // 위험 강하
      } else if (this.verticalSpeed < -5) {
        this.vsiVal.style.color = '#f59e0b'; // 주의 강하
      } else {
        this.vsiVal.style.color = '#38bdf8'; // 정상
      }
    }

    // 3. 속도계 실속(Stall) 상태 뱃지
    if (this.speedBadge) {
      if (this.isStalling) {
        this.speedBadge.textContent = 'STALL!';
        this.speedBadge.className = 'badge-status stall';
      } else if (kmh < dynamicVStall + 15 && !this.isOnGround) {
        this.speedBadge.textContent = 'CAUTION';
        this.speedBadge.className = 'badge-status stall';
      } else {
        this.speedBadge.textContent = 'NORMAL';
        this.speedBadge.className = 'badge-status normal';
      }
    }

        if (!this.isTouchThrottleActive && typeof this.syncTouchThrottleUI === 'function') {
      if (this._lastSyncedThrottle !== this.throttle) {
        this._lastSyncedThrottle = this.throttle;
        this.syncTouchThrottleUI(this.throttle);
      }
    }
    const n1Val = Math.round(this.n1);
    const thrPercent = Math.round(this.throttle * 100);
    const revTag = this.reverseThrustActive ? ' [REV]' : '';
    this.boostVal.textContent = `N1: ${n1Val}% (레버 ${thrPercent}%)${revTag}`;
    this.boostBar.style.width = `${n1Val}%`;

    const damagedLabels = [];
    if (this.partDamage) {
      if (this.partDamage.engineL !== 'normal' || this.partDamage.engineR !== 'normal') damagedLabels.push('엔진');
      if (this.partDamage.wingL !== 'normal' || this.partDamage.wingR !== 'normal') damagedLabels.push('날개');
      if (this.partDamage.tail !== 'normal') damagedLabels.push('꼬리');
    }
    if (!this.isGearCollapsed && this.gearDamageState && Object.values(this.gearDamageState).some(s => s !== 'normal')) {
      damagedLabels.push('기어');
    }
    const hullStatus = this.isGearCollapsed
      ? '(기어 파손)'
      : (damagedLabels.length > 0 ? `(${damagedLabels.join('/')} 손상)` : (this.isNoseDented ? '(기수 찌그러짐)' : '(정상)'));
    this.hullVal.textContent = `${this.hullIntegrity}% ${hullStatus}`;
    this.hullBar.style.width = `${this.hullIntegrity}%`;
    if (this.hullIntegrity < 40) {
      this.hullBar.className = 'gauge-bar-fill hull-fill danger';
    } else if (this.hullIntegrity < 75) {
      this.hullBar.className = 'gauge-bar-fill hull-fill warning';
    } else {
      this.hullBar.className = 'gauge-bar-fill hull-fill';
    }

    if (this.scoreDisplay) this.scoreDisplay.textContent = this.score;
    if (this.paxDisplay) this.paxDisplay.textContent = `${this.passengers}명`;

    // 현재 항공기 진방위(True Heading) 갱신 (PFD 계기판 및 상단 타겟 바)
    if (this.headingVal || this.headingCardinal || this.hudTopHeading) {
      const hdg = this.getAircraftHeadingDeg();
      const cardinal = this.getCardinalDirection(hdg);
      const hdgStr = String(hdg).padStart(3, '0');
      if (this.headingVal) this.headingVal.textContent = `${hdgStr}°`;
      if (this.headingCardinal) this.headingCardinal.textContent = cardinal;
      if (this.hudTopHeading) this.hudTopHeading.textContent = `HDG ${hdgStr}° ${cardinal}`;
    }

    const elapsed = Math.floor((Date.now() - this.startTime) / 1000);
    const m = String(Math.floor(elapsed / 60)).padStart(2, '0');
    const s = String(elapsed % 60).padStart(2, '0');
    this.timeDisplay.textContent = `${m}:${s}`;

    const nav = window.AirportIndicators;
    const zProgress = Math.min(1.0, Math.max(0, -this.planeGroup.position.z / 45000));
    const destIcao = this.selectedDestinationIcao || 'RKSI';
    const compressed = !this.geoLayer;
    const progress = (typeof window !== 'undefined' && window.RouteModel)
      ? window.RouteModel.progress(destIcao, this.planeGroup.position.x, this.planeGroup.position.z, compressed)
      : zProgress;
    const navState = this.getDestinationNavigationState(progress, compressed);
    const targetPos = navState.targetPos;
    this.targetDist.textContent = navState.targetLabel;

    if (nav && this.airportIndicatorRows && this.airportIndicatorRows.length) {
      const position = navState.position;
      const activeIcao = navState.activeIcao;
      for (const entry of this.airportIndicatorRows) {
        const indicator = nav.indicatorFrom(position, entry.airport);
        const dist = indicator.distanceKm;
        entry.dist.textContent = `${dist < 10 ? dist.toFixed(1) : dist.toFixed(0)}km`;
        entry.brg.textContent = `${String(Math.round(indicator.bearingDeg)).padStart(3, '0')}°`;
        entry.row.classList.toggle('active', indicator.icao === activeIcao);
      }
    }
    if (this.landmarkPanelOpen) this.updateLandmarkRows();
    this.loadLandmarks();
    const localVec = targetPos.clone();
    if (this.renderOrigin) localVec.sub(this.renderOrigin);
    this.planeGroup.worldToLocal(localVec);
    const angle = Math.atan2(localVec.x, -localVec.z);
    this.targetArrow.style.transform = `rotate(${angle}rad)`;
  },

  getAircraftHeadingDeg() {
    const anchorHeading = (this.geoAnchor && Number.isFinite(this.geoAnchor.headingDeg))
      ? this.geoAnchor.headingDeg
      : (typeof window !== 'undefined' && window.GEO_ANCHOR && Number.isFinite(window.GEO_ANCHOR.headingDeg)
          ? window.GEO_ANCHOR.headingDeg
          : 353.9);
    let relDeg = 0;
    if (this.planeGroup && this.planeGroup.quaternion) {
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.planeGroup.quaternion);
      if (Math.hypot(fwd.x, fwd.z) > 1e-4) {
        relDeg = Math.atan2(fwd.x, -fwd.z) * (180 / Math.PI);
      }
    } else if (Number.isFinite(this.yaw)) {
      relDeg = -this.yaw * (180 / Math.PI);
    }
    const normalized = ((anchorHeading + relDeg) % 360 + 360) % 360;
    const rounded = Math.round(normalized) % 360;
    return rounded === 0 ? 360 : rounded;
  },

  getCardinalDirection(deg) {
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
    return dirs[idx];
  },

  setDestinationAirport(icao) {
    const nav = typeof window !== 'undefined' ? window.AirportIndicators : null;
    const key = (icao || 'RKSI').toUpperCase();
    const airport = (nav && nav.byIcao && nav.byIcao[key]) ? nav.byIcao[key] : (nav ? nav.destination : null);
    this.selectedDestinationIcao = airport ? airport.icao : 'RKSI';

    if (this.destinationSelect && this.destinationSelect.value !== this.selectedDestinationIcao) {
      this.destinationSelect.value = this.selectedDestinationIcao;
    }

    if (this.airportIndicatorRows && this.airportIndicatorRows.length) {
      for (const entry of this.airportIndicatorRows) {
        entry.row.classList.toggle('active', entry.icao === this.selectedDestinationIcao);
      }
    }

    if (airport && typeof this.showPopup === 'function') {
      const pos = this.planeGroup ? this.planeGroup.position : { x: 160, z: 0 };
      const anchorBase = this.geoSimAnchorBase || (typeof window !== 'undefined' && window.GEO_SIM_ANCHOR) || { x: 160, z: 0 };
      const curLatLon = (typeof window !== 'undefined' && typeof window.geoLocalToLatLon === 'function')
        ? window.geoLocalToLatLon(pos.x - anchorBase.x, pos.z - (anchorBase.z || 0))
        : (nav ? nav.origin : { lat: 35.165, lon: 128.939 });
      const ind = nav ? nav.indicatorFrom(curLatLon, airport) : null;
      const info = ind ? ` (${ind.distanceKm.toFixed(0)}km · BRG ${String(Math.round(ind.bearingDeg)).padStart(3, '0')}°)` : '';
      this.showPopup(`🎯 목적지 설정: ${airport.name} [${airport.iata}]${info}`);
    }
    return this.selectedDestinationIcao;
  },

  getDestinationNavigationState(zProgress, compressed = !this.geoLayer) {
    const nav = typeof window !== 'undefined' ? window.AirportIndicators : null;
    const destIcao = this.selectedDestinationIcao || 'RKSI';
    const destAirport = (nav && nav.byIcao && nav.byIcao[destIcao]) || (nav ? nav.destination : null);
    const groundY = this.groundY || 6.84;
    const pos = this.planeGroup ? this.planeGroup.position : new THREE.Vector3(160, groundY, 0);

    let targetPos = new THREE.Vector3(160, groundY, 0);
    let targetLabel = '활주로 36L';
    const isDefaultIncheon = destIcao === 'RKSI';

    // Compressed arcade flights map z onto the great circle; geo-tile flights
    // use the active exact geodetic anchor.
    const anchorBase = this.geoSimAnchorBase || (typeof window !== 'undefined' && window.GEO_SIM_ANCHOR) || { x: 160, z: 0 };
    const position = (typeof window !== 'undefined' && window.RouteModel)
      ? window.RouteModel.currentLatLon(pos.x, pos.z, compressed, destIcao)
      : (isDefaultIncheon || typeof window === 'undefined' || typeof window.geoLocalToLatLon !== 'function')
        ? (nav ? nav.positionAlongRoute(zProgress) : { lat: 35.165, lon: 128.939 })
        : window.geoLocalToLatLon(pos.x - anchorBase.x, pos.z - (anchorBase.z || 0));

    if (this.isJejuFlyover) {
      const jeju = this.getJejuLocalPosition();
      targetPos = new THREE.Vector3(jeju.x, groundY, jeju.z);
      targetLabel = `제주국제공항 (${Math.round(pos.distanceTo(targetPos))}m)`;
    } else if (this.flightPhase === 'TAXI_OUT') {
      targetPos = new THREE.Vector3(160, groundY, 800);
      targetLabel = '이륙 활주로 36L (150m)';
    } else if (isDefaultIncheon && (this.flightPhase === 'TAXI_IN' || this.flightPhase === 'DEPLANING' || this.flightPhase === 'MISSION_COMPLETE')) {
      const gate = (typeof window !== 'undefined' && window.RouteModel)
        ? window.RouteModel.gateSim(destIcao, compressed) : { x: -330, z: -45000 };
      targetPos = new THREE.Vector3(gate.x, groundY, gate.z);
      const gateDistM = Math.round(pos.distanceTo(targetPos) * 2);
      targetLabel = `인천공항 T1 탑승교 1번 게이트 (${gateDistM}m)`;
    } else if (isDefaultIncheon) {
      const destSim = (typeof window !== 'undefined' && window.RouteModel)
        ? window.RouteModel.destinationSim(destIcao, compressed) : { x: 160, z: -45000 };
      targetPos = new THREE.Vector3(destSim.x, groundY, destSim.z);
      const routeKm = nav ? nav.routeDistanceKm : 339.5;
      const remValue = (typeof window !== 'undefined' && window.RouteModel)
        ? window.RouteModel.remainingKm(destIcao, pos.x, pos.z, compressed)
        : routeKm * (1.0 - zProgress);
      const remKm = Math.max(0, remValue).toFixed(1);
      if (zProgress > 0.96) {
        const remM = Math.round(Math.max(0, remValue) * 1000);
        targetLabel = `인천국제공항 16R 착륙 활주로 (${remM}m)`;
      } else {
        const speedTag = (this.cruiseMultiplier > 1) ? ` [${this.cruiseMultiplier}x 배속순항]` : '';
        targetLabel = `인천국제공항 16R (${remKm}km)${speedTag}`;
      }
    } else if (destIcao === 'RKPK') {
      targetPos = new THREE.Vector3(160, groundY, 0);
      const distM = Math.round(Math.hypot(pos.x - 160, pos.z));
      const distText = distM >= 1000 ? `${(distM / 1000).toFixed(1)}km` : `${distM}m`;
      const brg = nav ? String(Math.round(nav.bearingDeg(position, destAirport))).padStart(3, '0') : '174';
      targetLabel = `김해국제공항 36L (${distText} · BRG ${brg}°)`;
    } else if (destAirport) {
      let destSim = { x: 160, z: -45000 };
      if (typeof window !== 'undefined' && window.RouteModel) {
        destSim = window.RouteModel.destinationSim(destIcao, compressed);
      } else if (typeof window !== 'undefined' && typeof window.geoLocalDelta === 'function') {
        const local = window.geoLocalDelta({ lat: destAirport.lat, lon: destAirport.lon, old: { x: 0, z: 0 } }).local;
        destSim = { x: local.x + 160, z: local.z };
      }
      targetPos = new THREE.Vector3(destSim.x, groundY, destSim.z);
      const ind = nav ? nav.indicatorFrom(position, destAirport) : { distanceKm: 0, bearingDeg: 0 };
      const distText = ind.distanceKm < 1
        ? `${Math.round(ind.distanceKm * 1000)}m`
        : `${ind.distanceKm.toFixed(1)}km`;
      const brg = String(Math.round(ind.bearingDeg)).padStart(3, '0');
      const speedTag = (this.cruiseMultiplier > 1) ? ` [${this.cruiseMultiplier}x]` : '';
      targetLabel = `${destAirport.name} (${destAirport.iata} · ${distText} · BRG ${brg}°)${speedTag}`;
    }

    const activeIcao = (this.flightPhase === 'TAXI_OUT') ? 'RKPK' : destIcao;
    return { targetPos, targetLabel, activeIcao, position };
  },

  // ----------------------------------------------------------------
  // 14. 탑승교 도킹, 엔진 정지(Engine Shutdown) 및 승객 하선(Deplaning) 시스템
  // ----------------------------------------------------------------
  showGateActionPrompt(visible) {
    if (this.gateActionContainer) {
      if (visible) {
        this.gateActionContainer.classList.remove('hidden');

        // 도킹 및 엔진 상태 갱신
        const dockBadge = document.getElementById('jetway-dock-status');
        if (dockBadge) {
          if (this.isJetwayDocked) {
            dockBadge.textContent = '도킹 완료 (L1 Door 연결)';
            dockBadge.className = 'status-val dock-complete';
          } else {
            dockBadge.textContent = '스윙 회전 연결 중...';
            dockBadge.className = 'status-val dock-transit';
          }
        }

        const engBadge = document.getElementById('gate-engine-status');
        const engShutdownBtn = document.getElementById('gate-engine-shutdown-btn');
        const deplaneBtn = document.getElementById('deplane-btn');

        if (engBadge) {
          if (this.isEngineOff) {
            engBadge.textContent = '완전 정지 (OFF)';
            engBadge.className = 'status-val engine-off';
            if (engShutdownBtn) engShutdownBtn.classList.add('hidden');
            if (deplaneBtn) deplaneBtn.classList.remove('hidden');
          } else {
            engBadge.textContent = '가동 중 (ON)';
            engBadge.className = 'status-val engine-running';
            if (engShutdownBtn) engShutdownBtn.classList.remove('hidden');
            if (deplaneBtn) deplaneBtn.classList.add('hidden');
          }
        }
      } else {
        this.gateActionContainer.classList.add('hidden');
      }
    }
    if (this.deplaneQuickBtn) {
      if (visible && this.isEngineOff && this.isJetwayDocked) {
        this.deplaneQuickBtn.classList.remove('hidden');
      } else {
        this.deplaneQuickBtn.classList.add('hidden');
      }
    }
  },

  // 엔진 정지 (Shutdown Engines)
  shutdownEngines() {
    this.isEngineOff = true;
    this.throttle = 0;
    this.stopJetSound();
    this.playCautionChime();

    // 상단 HUD 버튼 갱신
    const engBtnText = document.getElementById('engine-status-text');
    const engBtn = document.getElementById('engine-shutdown-btn');
    if (engBtnText) engBtnText.textContent = '엔진 OFF';
    if (engBtn) {
      engBtn.classList.add('engine-off-btn');
      engBtn.title = '엔진 시동 (단축키 E)';
    }

    // 게이트 상태창 갱신
    const gateEngStatus = document.getElementById('gate-engine-status');
    if (gateEngStatus) {
      gateEngStatus.textContent = '완전 정지 (OFF)';
      gateEngStatus.className = 'status-val engine-off';
    }

    const gateShutdownBtn = document.getElementById('gate-engine-shutdown-btn');
    if (gateShutdownBtn) gateShutdownBtn.classList.add('hidden');

    const deplaneBtn = document.getElementById('deplane-btn');
    if (deplaneBtn) deplaneBtn.classList.remove('hidden');

    const deplaneQuickBtn = document.getElementById('deplane-quick-btn');
    if (deplaneQuickBtn) deplaneQuickBtn.classList.remove('hidden');

    this.showPopup('🔴 엔진 셧다운 완료! 터보팬 회전이 멈추고 제트 전원이 차단되었습니다.');
    this.triggerPassengerReaction('engine_shutdown');

    // 탑승교가 도킹되어 있는 상태라면 1.2초 후 자동으로 승객 하선 시작
    if (this.isJetwayDocked && this.flightPhase !== 'DEPLANING' && this.flightPhase !== 'MISSION_COMPLETE') {
      setTimeout(() => {
        if (this.isEngineOff && this.isJetwayDocked && this.flightPhase !== 'DEPLANING') {
          this.startDeplaning();
        }
      }, 1200);
    }
  },

  // 엔진 재시동
  startEngines() {
    this.isEngineOff = false;
    this.throttle = 0.1;
    if (this.soundEnabled) this.startJetSound();
    this.playCautionChime();

    const engBtnText = document.getElementById('engine-status-text');
    const engBtn = document.getElementById('engine-shutdown-btn');
    if (engBtnText) engBtnText.textContent = '엔진 ON';
    if (engBtn) {
      engBtn.classList.remove('engine-off-btn');
      engBtn.title = '엔진 정지 (단축키 E)';
    }

    const gateEngStatus = document.getElementById('gate-engine-status');
    if (gateEngStatus) {
      gateEngStatus.textContent = '가동 중 (ON)';
      gateEngStatus.className = 'status-val engine-running';
    }

    const gateShutdownBtn = document.getElementById('gate-engine-shutdown-btn');
    if (gateShutdownBtn) gateShutdownBtn.classList.remove('hidden');

    this.showPopup('🟢 엔진 시동 완료 (Engine Start)! 스로틀을 올려 택싱 및 이륙할 수 있습니다.');
  },

  toggleEngineShutdown() {
    if (this.isEngineOff) {
      this.startEngines();
    } else {
      this.shutdownEngines();
    }
  },

  startDeplaning() {
    this.showGateActionPrompt(false);
    this.dockAtDestinationGate();
  },

  dockAtDestinationGate() {
    if (this.flightPhase === 'DEPLANING' || this.flightPhase === 'MISSION_COMPLETE') return;

    // 만약 탑승교가 아직 연결 중이면 대기
    if (!this.isJetwayDocked) {
      this.showPopup('⏳ 탑승교가 비행기 도어로 회전 연결 중입니다. 잠시만 기다려주세요!');
      this.showGateActionPrompt(true);
      return;
    }

    // 만약 엔진이 아직 꺼지지 않았으면 대기
    if (!this.isEngineOff) {
      this.showPopup('⚠️ 위험! 엔진이 가동 중입니다. 먼저 엔진을 끄세요 (E 키 또는 빨간 엔진 정지 버튼)!');
      this.showGateActionPrompt(true);
      return;
    }

    this.flightPhase = 'DEPLANING';
    this.showGateActionPrompt(false);
    this.phaseDisplay.textContent = '게이트 1번 도킹 (승객 하기 중)';
    this.speed = 0;
    this.throttle = 0;
    this.stopJetSound();
    this.playCautionChime();
    this.showPopup('🚪 게이트 1번 탑승교 연결 완료! 엔진 정지 확인. 승객 285명이 하선(Deplaning) 중입니다.');
    this.triggerPassengerReaction('deplaning');

    // 승객 하선 애니메이션 카운트다운
    let remainingPax = this.passengers;
    const deplaneInterval = setInterval(() => {
      remainingPax = Math.max(0, remainingPax - 45);
      this.passengers = remainingPax;
      if (this.paxDisplay) this.paxDisplay.textContent = `${this.passengers}명 (하기 중)`;
      if (remainingPax <= 0) {
        clearInterval(deplaneInterval);
        this.completeFlightMission();
      }
    }, 320);
  },

  completeFlightMission() {
    this.flightPhase = 'MISSION_COMPLETE';
    this.phaseDisplay.textContent = '비행 임무 완수 (Mission Complete)';
    this.score += 2000; // 정시 안전 도착 보너스
    if (this.scoreDisplay) this.scoreDisplay.textContent = this.score;
    if (this.paxDisplay) this.paxDisplay.textContent = '0명 (하선 완료)';
    this.playTouchdownScreech();

    const elapsed = Math.floor((Date.now() - this.startTime) / 1000);
    const m = Math.floor(elapsed / 60);
    const s = elapsed % 60;
    const names = {
      dc10: 'DC-10 삼발기',
      md80: 'MD-80 쌍발기',
      a320: 'A320 제트기',
      a320_detailed: 'A320-200 실물 고정밀',
      a320_simplified: 'A320-200 경량 최적화',
      b737_200: 'B737-200 그래블킷',
      b737_max8: 'B737 MAX 8',
      a350: 'A350-900 XWB',
      b747: 'B747-400 점보',
      concorde: '콩코드 초음속기',
      amphibian: 'CL-215 수륙양용기',
      atr72: 'ATR 72-600 터보프롭',
      ancestor: '1903 조상 비행기',
      md500: 'MD 500 헬리콥터'
    };
    const planeName = names[this.currentPlaneType] || '항공기';

    setTimeout(() => {
      this.showLobbyResult({
        title: '🏆 FLIGHT MISSION COMPLETED',
        html: `
          <div style="text-align:left; background:rgba(15,23,42,0.65); padding:14px; border-radius:10px; border:1px solid rgba(56,189,248,0.3); margin-bottom:12px;">
            <div style="font-size:16px; font-weight:800; color:#38bdf8; margin-bottom:8px;">🛫 대륙 횡단 비행 임무 성공!</div>
            <div style="font-size:13px; color:#e2e8f0; line-height:1.7;">
              • <strong>운항 노선:</strong> 김해국제공항 (RKPK/PUS) ➔ 인천국제공항 (RKSI/ICN) [${Math.round(window.AirportIndicators.routeDistanceKm)}km 대륙 횡단 정기편]<br>
              • <strong>운항 기종:</strong> ${planeName}<br>
              • <strong>비행 시간:</strong> ${m}분 ${s}초<br>
              • <strong>승객 수송:</strong> <span style="color:#10b981; font-weight:700;">285명 전원 안전 하선 완료 (만족도 100%)</span><br>
              • <strong>최종 운항 점수:</strong> <span style="color:#f59e0b; font-weight:800;">${this.score}점</span> (+2,000점 정시 도착 보너스 포함)
            </div>
          </div>
          <div style="font-size:13px; color:#94a3b8; line-height:1.6;">
            승객들이 탑승교를 통해 모두 터미널로 들어갔습니다.<br>
            새로운 승객 탑승 및 기체 정비를 마치고 <strong>다음 비행 임무</strong>를 시작하세요!
          </div>
        `,
        primaryLabel: '🛫 다음 비행 임무 준비하기 (새 승객 285명 탑승)',
        phaseLabel: '다음 이륙'
      });
    }, 600);
  }

  });
})();

