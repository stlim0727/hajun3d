/**
 * location_picker.js — Google Maps-style lazy-loaded Location Picker modal.
 *
 * Loads Leaflet CSS/JS only when opened so it adds zero cost during flight.
 * Works offline / on file:// with GlobalAirports + raw lat/lon input, and
 * adds interactive map tiles, Photon geocoding, live Terrarium elevation
 * sampling, heading control, recent history and spawn mode selection online.
 */
(function (root) {
  'use strict';

  const LEAFLET_CSS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
  const LEAFLET_JS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
  const RECENT_KEY = 'hajun3d.recentPlaces';
  const MAX_RECENT = 8;

  const BASEMAPS = {
    dark: {
      label: '지도',
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      attr: '&copy; OpenStreetMap contributors',
      darkFilter: true
    },
    sat: {
      label: '위성',
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      attr: 'Tiles &copy; Esri',
      darkFilter: false
    }
  };

  let modalEl = null;
  let map = null;
  let baseLayer = null;
  let pinMarker = null;
  let airportLayer = null;
  let leafletPromise = null;
  let currentFilter = 'all';
  let currentBasemap = 'dark';
  let selectedPlace = null;
  let elevSeq = 0;
  let geocodeTimer = null;
  let geocodeAbort = null;
  const folderOpenState = new Map();

  function dir() {
    return root.GlobalAirports || null;
  }

  function gameRef() {
    return root.airplaneGame || null;
  }

  function readRecent() {
    try {
      const raw = root.localStorage && root.localStorage.getItem(RECENT_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function recordRecent(place) {
    if (!place || !Number.isFinite(place.lat) || !Number.isFinite(place.lon)) return;
    try {
      const list = readRecent().filter((item) => {
        if (place.id && item.id === place.id) return false;
        return Math.hypot(item.lat - place.lat, item.lon - place.lon) > 0.01;
      });
      const cleanName = String(place.name || `${place.lat.toFixed(3)}, ${place.lon.toFixed(3)}`).replace(/^최근:\s*/, '');
      list.unshift({
        id: place.id || `PIN-${place.lat.toFixed(3)},${place.lon.toFixed(3)}`,
        name: cleanName,
        lat: Number(place.lat.toFixed(5)),
        lon: Number(place.lon.toFixed(5)),
        elevationM: Number.isFinite(place.elevationM) ? Math.round(place.elevationM) : 0,
        elevationUnknown: Boolean(place.elevationUnknown),
        headingDeg: Number.isFinite(place.headingDeg) ? Math.round(place.headingDeg) : 0,
        runwayLengthM: place.runwayLengthM || null,
        modeled: Boolean(place.modeled),
        tiles3d: Boolean(place.tiles3d),
        tiles3dDepth: place.tiles3d ? (Number(place.tiles3dDepth) || 19) : null,
        type: place.type || 'pin',
        icon: place.icon || '📍'
      });
      if (root.localStorage) {
        root.localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, MAX_RECENT)));
      }
    } catch (_) { /* storage disabled */ }
  }

  function cardinal(deg) {
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const norm = ((Number(deg) || 0) % 360 + 360) % 360;
    return dirs[Math.round(norm / 45) % 8];
  }

  function ensureLeaflet() {
    if (root.L && typeof root.L.map === 'function') return Promise.resolve(root.L);
    if (leafletPromise) return leafletPromise;
    leafletPromise = new Promise((resolve, reject) => {
      if (typeof document === 'undefined') {
        reject(new Error('document unavailable'));
        return;
      }
      if (!document.querySelector('link[data-lp-leaflet]')) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = LEAFLET_CSS;
        link.dataset.lpLeaflet = '1';
        document.head.appendChild(link);
      }
      const script = document.createElement('script');
      script.src = LEAFLET_JS;
      script.async = true;
      script.dataset.lpLeaflet = '1';
      script.onload = () => {
        if (root.L && typeof root.L.map === 'function') resolve(root.L);
        else reject(new Error('Leaflet failed to initialize'));
      };
      script.onerror = () => reject(new Error('Leaflet CDN unavailable'));
      document.head.appendChild(script);
    });
    return leafletPromise;
  }

  function pinIconHtml(headingDeg) {
    const h = Number.isFinite(headingDeg) ? headingDeg : 0;
    return `<div class="lp-pin-wrap" style="transform:rotate(${h}deg)">
      <div class="lp-pin-arrow"></div>
      <div class="lp-pin-core">✈</div>
    </div>`;
  }

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function buildModal() {
    if (modalEl) return modalEl;
    modalEl = document.createElement('div');
    modalEl.id = 'location-picker-modal';
    modalEl.className = 'lp-modal hidden';
    modalEl.setAttribute('role', 'dialog');
    modalEl.setAttribute('aria-modal', 'true');
    modalEl.setAttribute('aria-label', '세계 위치 선택기');
    modalEl.innerHTML = `
      <div class="lp-shell">
        <div class="lp-topbar">
          <div class="lp-search-wrap">
            <span class="lp-search-icon" aria-hidden="true">🔍</span>
            <input id="lp-search-input" class="lp-search-input" type="search"
              placeholder="공항(KJFK, ICN), 도시, 랜드마크 또는 좌표 (37.5, 127.0)"
              autocomplete="off" />
          </div>
          <button id="lp-basemap-btn" class="lp-chip lp-basemap-btn" type="button" title="지도/위성 전환">🛰️ 위성</button>
          <button id="lp-close-btn" class="lp-close-btn" type="button" aria-label="닫기">✕</button>
        </div>

        <div class="lp-filters" role="tablist" aria-label="장소 필터">
          <button class="lp-chip active" data-filter="all" type="button">전체</button>
          <button class="lp-chip" data-filter="3d" type="button">⭐ 3D 즐겨찾기</button>
          <button class="lp-chip" data-filter="airports" type="button">공항</button>
          <button class="lp-chip" data-filter="scenic" type="button">경관</button>
          <button class="lp-chip" data-filter="recent" type="button">최근</button>
          <button class="lp-chip lp-random-btn" id="lp-random-btn" type="button">🎲 랜덤</button>
        </div>

        <div class="lp-body">
          <aside class="lp-results" id="lp-results" aria-label="검색 결과"></aside>
          <div class="lp-map-wrap">
            <div id="lp-map" class="lp-map"></div>
            <div id="lp-map-fallback" class="lp-map-fallback hidden">
              오프라인 모드 — 왼쪽 목록이나 좌표 검색으로 위치를 선택하세요.
            </div>
          </div>
        </div>

        <div class="lp-sheet">
          <div class="lp-sheet-info">
            <div class="lp-sheet-title-row">
              <span id="lp-place-icon" class="lp-place-icon">📍</span>
              <strong id="lp-place-name">김해국제공항 (RKPK)</strong>
              <span id="lp-place-badge" class="lp-badge">모델링 활주로</span>
              <span id="lp-place-3d-badge" class="lp-badge tiles3d hidden">3D · depth 19</span>
            </div>
            <div id="lp-place-meta" class="lp-place-meta">35.1652°, 128.9390° · 표고 4 m</div>
          </div>

          <div class="lp-sheet-controls">
            <label class="lp-heading-ctl">
              <span>방향 <strong id="lp-heading-val">354° N</strong></span>
              <input id="lp-heading-slider" type="range" min="0" max="359" value="354" />
            </label>

            <div class="lp-modes" role="group" aria-label="스폰 고도 모드">
              <button class="lp-mode-btn active" data-mode="cruise" type="button">순항 +1,100m</button>
              <button class="lp-mode-btn" data-mode="scenic" type="button">경관 +350m</button>
              <button class="lp-mode-btn" data-mode="runway" id="lp-mode-runway" type="button">활주로 구역</button>
            </div>

            <button id="lp-fly-btn" class="lp-fly-btn" type="button">✈️ 여기서 비행 시작</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modalEl);

    modalEl.querySelector('#lp-close-btn').addEventListener('click', close);
    modalEl.addEventListener('click', (e) => {
      if (e.target === modalEl) close();
    });
    modalEl.querySelector('#lp-basemap-btn').addEventListener('click', toggleBasemap);
    modalEl.querySelector('#lp-random-btn').addEventListener('click', pickRandom);
    modalEl.querySelector('#lp-fly-btn').addEventListener('click', launchSelected);

    const searchInput = modalEl.querySelector('#lp-search-input');
    searchInput.addEventListener('input', () => handleSearchInput(searchInput.value));
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const coords = dir() && dir().parseCoords(searchInput.value);
        if (coords) {
          selectPlace({
            id: `PIN-${coords.lat.toFixed(4)},${coords.lon.toFixed(4)}`,
            name: `지정 좌표 (${coords.lat.toFixed(3)}°, ${coords.lon.toFixed(3)}°)`,
            lat: coords.lat,
            lon: coords.lon,
            elevationM: 0,
            elevationUnknown: true,
            headingDeg: selectedPlace ? selectedPlace.headingDeg : 0,
            type: 'pin',
            icon: '📍'
          }, { pan: true, sampleElev: true });
        }
      } else if (e.key === 'Escape') {
        close();
      }
    });

    modalEl.querySelectorAll('.lp-filters [data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        currentFilter = btn.dataset.filter;
        modalEl.querySelectorAll('.lp-filters [data-filter]').forEach((b) => b.classList.toggle('active', b === btn));
        renderResults(searchInput.value);
      });
    });

    modalEl.querySelectorAll('.lp-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled || !selectedPlace) return;
        selectedPlace.spawnMode = btn.dataset.mode;
        modalEl.querySelectorAll('.lp-mode-btn').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    const headingSlider = modalEl.querySelector('#lp-heading-slider');
    headingSlider.addEventListener('input', () => {
      const h = Number(headingSlider.value) || 0;
      if (selectedPlace) selectedPlace.headingDeg = h;
      modalEl.querySelector('#lp-heading-val').textContent = `${h}° ${cardinal(h)}`;
      updatePinMarker();
    });

    return modalEl;
  }

  function renderResultItemHtml(item, idx) {
    const displayName = item.shortKo ? `${item.shortKo} · ${item.name}` : item.name;
    const sub = item.icao
      ? `${item.iata || ''} ${item.icao} · ${item.city || item.country || ''}`
      : `${item.lat.toFixed(3)}°, ${item.lon.toFixed(3)}°`;
    const badge3d = item.tiles3d
      ? `<span class="lp-tag-3d" title="Google Photorealistic 3D Tiles (depth ${item.tiles3dDepth || 19})">3D</span>`
      : '';
    return `<button class="lp-result-item" data-idx="${idx}" type="button">
        <span class="lp-result-icon">${escapeHtml(item.icon || '📍')}</span>
        <span class="lp-result-text">
          <span class="lp-result-name-row">
            <span class="lp-result-name">${escapeHtml(displayName)}</span>
            ${badge3d}
          </span>
          <span class="lp-result-sub">${escapeHtml(sub)}</span>
        </span>
      </button>`;
  }

  function renderResults(query = '', onlineItems = []) {
    if (!modalEl) return;
    const container = modalEl.querySelector('#lp-results');
    const api = dir();
    const trimmedQuery = String(query || '').trim();

    // Folder-grouped view for the 3D Favorites tab when no search query is entered.
    if (currentFilter === '3d' && !trimmedQuery && api && Array.isArray(api.featured3dFolders) && api.featured3dFolders.length > 0) {
      const flatItems = [];
      const foldersHtml = api.featured3dFolders.map((folder) => {
        const isOpen = folderOpenState.has(folder.id) ? folderOpenState.get(folder.id) : true;
        const itemsHtml = folder.items.map((item) => {
          const idx = flatItems.length;
          flatItems.push(item);
          return renderResultItemHtml(item, idx);
        }).join('');
        return `<details class="lp-folder" data-folder-id="${escapeHtml(folder.id)}"${isOpen ? ' open' : ''}>
          <summary class="lp-folder-head">
            <span class="lp-folder-chevron" aria-hidden="true">▸</span>
            <span class="lp-folder-icon" aria-hidden="true">${escapeHtml(folder.icon || '📁')}</span>
            <span class="lp-folder-title">${escapeHtml(folder.label)}</span>
            <span class="lp-folder-count">${folder.items.length}</span>
          </summary>
          <div class="lp-folder-items">${itemsHtml}</div>
        </details>`;
      }).join('');

      container.innerHTML = foldersHtml;
      container.querySelectorAll('.lp-folder').forEach((detailsEl) => {
        detailsEl.addEventListener('toggle', () => {
          const fid = detailsEl.dataset && detailsEl.dataset.folderId;
          if (fid) folderOpenState.set(fid, Boolean(detailsEl.open));
        });
      });
      container.querySelectorAll('.lp-result-item').forEach((el) => {
        el.addEventListener('click', () => {
          const picked = flatItems[Number(el.dataset.idx)];
          if (picked) selectPlace(picked, { pan: true, sampleElev: Boolean(picked.elevationUnknown) });
        });
      });
      return;
    }

    let items = [];

    const coords = api && api.parseCoords(query);
    if (coords) {
      items.push({
        id: `PIN-${coords.lat.toFixed(4)},${coords.lon.toFixed(4)}`,
        name: `좌표로 이동: ${coords.lat.toFixed(4)}°, ${coords.lon.toFixed(4)}°`,
        lat: coords.lat,
        lon: coords.lon,
        elevationM: 0,
        elevationUnknown: true,
        headingDeg: 0,
        type: 'pin',
        icon: '📍'
      });
    }

    if (currentFilter === 'recent') {
      items = items.concat(readRecent());
    } else if (api) {
      items = items.concat(api.search(query, currentFilter, 35));
    }

    if (onlineItems && onlineItems.length) {
      items = items.concat(onlineItems);
    }

    if (!items.length) {
      container.innerHTML = `<div class="lp-empty">일치하는 장소가 없습니다.</div>`;
      return;
    }

    container.innerHTML = items.map((item, idx) => renderResultItemHtml(item, idx)).join('');

    container.querySelectorAll('.lp-result-item').forEach((el) => {
      el.addEventListener('click', () => {
        const picked = items[Number(el.dataset.idx)];
        if (picked) selectPlace(picked, { pan: true, sampleElev: Boolean(picked.elevationUnknown) });
      });
    });
  }

  function handleSearchInput(query) {
    renderResults(query);
    if (geocodeTimer) clearTimeout(geocodeTimer);
    if (geocodeAbort) {
      geocodeAbort.abort();
      geocodeAbort = null;
    }
    const q = String(query || '').trim();
    if (q.length < 3 || (dir() && dir().parseCoords(q)) || currentFilter === 'recent') return;
    geocodeTimer = setTimeout(async () => {
      if (typeof fetch !== 'function') return;
      try {
        geocodeAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=5`;
        const res = await fetch(url, { signal: geocodeAbort ? geocodeAbort.signal : undefined });
        if (!res.ok) return;
        const data = await res.json();
        const features = (data && Array.isArray(data.features)) ? data.features : [];
        const online = features
          .filter((f) => f && f.geometry && Array.isArray(f.geometry.coordinates))
          .map((f) => {
            const p = f.properties || {};
            const lon = Number(f.geometry.coordinates[0]);
            const lat = Number(f.geometry.coordinates[1]);
            const label = [p.name, p.city || p.state, p.country].filter(Boolean).join(', ');
            return {
              id: `GEO-${lat.toFixed(4)},${lon.toFixed(4)}`,
              name: label || `${lat.toFixed(3)}, ${lon.toFixed(3)}`,
              lat,
              lon,
              elevationM: 0,
              elevationUnknown: true,
              headingDeg: 0,
              type: 'geo',
              icon: '🌐'
            };
          });
        renderResults(query, online);
      } catch (_) {
        // Offline or aborted; keep local results.
      }
    }, 320);
  }

  function updatePinMarker() {
    if (!map || !root.L || !selectedPlace) return;
    const icon = root.L.divIcon({
      className: 'lp-pin-div',
      html: pinIconHtml(selectedPlace.headingDeg),
      iconSize: [44, 44],
      iconAnchor: [22, 22]
    });
    if (!pinMarker) {
      pinMarker = root.L.marker([selectedPlace.lat, selectedPlace.lon], { icon, draggable: true }).addTo(map);
      pinMarker.on('dragend', () => {
        const ll = pinMarker.getLatLng();
        selectPlace({
          id: `PIN-${ll.lat.toFixed(4)},${ll.lng.toFixed(4)}`,
          name: `드롭 핀 (${ll.lat.toFixed(3)}°, ${ll.lng.toFixed(3)}°)`,
          lat: ll.lat,
          lon: ll.lng,
          elevationM: 0,
          elevationUnknown: true,
          headingDeg: selectedPlace ? selectedPlace.headingDeg : 0,
          type: 'pin',
          icon: '📍'
        }, { pan: false, sampleElev: true });
      });
    } else {
      pinMarker.setLatLng([selectedPlace.lat, selectedPlace.lon]);
      pinMarker.setIcon(icon);
    }
  }

  function updateSheet() {
    if (!modalEl || !selectedPlace) return;
    const api = dir();
    modalEl.querySelector('#lp-place-icon').textContent = selectedPlace.icon || '📍';
    modalEl.querySelector('#lp-place-name').textContent = selectedPlace.name;

    const badge = modalEl.querySelector('#lp-place-badge');
    const badge3d = modalEl.querySelector('#lp-place-3d-badge');
    const runwayBtn = modalEl.querySelector('#lp-mode-runway');
    if (selectedPlace.modeled) {
      badge.textContent = '모델링 활주로';
      badge.className = 'lp-badge modeled';
      runwayBtn.disabled = false;
    } else if (selectedPlace.runwayLengthM) {
      badge.textContent = `순항 · 활주로 구역 ${selectedPlace.runwayLengthM}m`;
      badge.className = 'lp-badge global';
      runwayBtn.disabled = false;
    } else {
      badge.textContent = '순항 전용';
      badge.className = 'lp-badge cruise';
      runwayBtn.disabled = true;
      if (selectedPlace.spawnMode === 'runway') selectedPlace.spawnMode = 'cruise';
    }
    if (badge3d) {
      if (selectedPlace.tiles3d) {
        badge3d.textContent = `3D · depth ${selectedPlace.tiles3dDepth || 19}`;
        badge3d.classList.remove('hidden');
      } else {
        badge3d.classList.add('hidden');
      }
    }

    const mode = selectedPlace.spawnMode || 'cruise';
    modalEl.querySelectorAll('.lp-mode-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === mode);
    });

    const elevText = selectedPlace.elevationUnknown
      ? '표고 확인 중…'
      : `표고 ${Math.round(selectedPlace.elevationM || 0)} m`;
    const nearest = api && api.nearestAirport(selectedPlace.lat, selectedPlace.lon);
    const nearText = nearest
      ? ` · 최근접 ${nearest.airport.iata || nearest.airport.icao} (${nearest.distanceKm.toFixed(0)} km, ${Math.round(nearest.bearingDeg)}°)`
      : '';
    modalEl.querySelector('#lp-place-meta').textContent =
      `${selectedPlace.lat.toFixed(4)}°, ${selectedPlace.lon.toFixed(4)}° · ${elevText}${nearText}`;

    const h = Math.round(((selectedPlace.headingDeg || 0) % 360 + 360) % 360);
    modalEl.querySelector('#lp-heading-slider').value = String(h);
    modalEl.querySelector('#lp-heading-val').textContent = `${h}° ${cardinal(h)}`;
  }

  function selectPlace(place, options = {}) {
    selectedPlace = {
      ...place,
      headingDeg: Number.isFinite(place.headingDeg) ? place.headingDeg : 0,
      spawnMode: place.spawnMode || 'cruise'
    };
    updateSheet();
    updatePinMarker();
    if (options.pan && map) {
      map.setView([selectedPlace.lat, selectedPlace.lon], place.type === 'airport' ? 11 : 10, { animate: true });
    }
    if (options.sampleElev) {
      const seq = ++elevSeq;
      const g = gameRef();
      if (g && typeof g.sampleSpawnElevationM === 'function') {
        g.sampleSpawnElevationM(selectedPlace.lat, selectedPlace.lon, 0).then((res) => {
          if (seq !== elevSeq || !selectedPlace) return;
          if (res && res.sampled) {
            selectedPlace.elevationM = res.elevationM;
            selectedPlace.elevationUnknown = false;
            updateSheet();
          } else {
            const meta = modalEl && modalEl.querySelector('#lp-place-meta');
            if (meta) {
              meta.textContent = meta.textContent.replace('표고 확인 중…', '표고 미확인 (안전 고도 자동 적용)');
            }
          }
        });
      }
    }
  }

  function toggleBasemap() {
    if (!map || !root.L) return;
    currentBasemap = currentBasemap === 'dark' ? 'sat' : 'dark';
    const def = BASEMAPS[currentBasemap];
    if (baseLayer) map.removeLayer(baseLayer);
    baseLayer = root.L.tileLayer(def.url, { attribution: def.attr, maxZoom: 18 }).addTo(map);
    const mapEl = modalEl.querySelector('#lp-map');
    if (mapEl) mapEl.classList.toggle('lp-dark-tiles', Boolean(def.darkFilter));
    const btn = modalEl.querySelector('#lp-basemap-btn');
    btn.textContent = currentBasemap === 'dark' ? '🛰️ 위성' : '🗺️ 지도';
  }

  function pickRandom() {
    const api = dir();
    if (!api) return;
    const pool = currentFilter === '3d'
      ? '3d'
      : (currentFilter === 'scenic' ? 'scenic' : (currentFilter === 'airports' ? 'airports' : 'all'));
    const picked = api.randomPreset(pool);
    if (picked) selectPlace(picked, { pan: true });
  }

  function syncLobbyLabel(place) {
    const labelEl = document.getElementById('place-picker-label');
    const cleanName = place ? String(place.name || place.id || '').replace(/^최근:\s*/, '') : '';
    if (labelEl && place) labelEl.textContent = cleanName;
    const selectEl = document.getElementById('place-select');
    if (selectEl && place) {
      const placeId = place.id || `PIN-${Number(place.lat).toFixed(3)},${Number(place.lon).toFixed(3)}`;
      const existingOpts = Array.from(selectEl.options || []);
      for (const o of existingOpts) {
        if (o.dataset && o.dataset.name && o.textContent && o.textContent.startsWith('최근: ')) {
          o.textContent = o.dataset.name;
        }
      }
      let opt = existingOpts.find((o) => o.value === placeId);
      if (!opt) {
        opt = document.createElement('option');
        opt.value = placeId;
      }
      opt.dataset.name = cleanName;
      opt.textContent = `최근: ${cleanName}`;
      opt.dataset.lat = String(place.lat);
      opt.dataset.lon = String(place.lon);
      opt.dataset.elev = String(place.elevationM || 0);
      if (Number.isFinite(place.headingDeg)) opt.dataset.heading = String(place.headingDeg);
      if (Number.isFinite(place.runwayLengthM) && place.runwayLengthM > 0) opt.dataset.runway = String(place.runwayLengthM);
      if (place.tiles3d) opt.dataset.tiles3d = '1';
      if (typeof selectEl.insertBefore === 'function' && selectEl.firstChild !== opt) {
        selectEl.insertBefore(opt, selectEl.firstChild || null);
      } else if (opt.parentNode !== selectEl && typeof selectEl.appendChild === 'function') {
        selectEl.appendChild(opt);
      }
      selectEl.value = opt.value;
    }
  }

  function launchSelected() {
    if (!selectedPlace) return;
    recordRecent(selectedPlace);
    syncLobbyLabel(selectedPlace);
    close();
    if (root.ScreenFlow && typeof root.ScreenFlow.beginGame === 'function') {
      root.ScreenFlow.beginGame();
    }
    const g = gameRef() || (typeof root.initGame === 'function' ? root.initGame() : null);
    if (g && typeof g.startAtPlace === 'function') {
      g.startAtPlace(selectedPlace);
    }
  }

  function renderVisibleMarkers() {
    if (!map || !airportLayer || !root.L) return;
    const api = dir();
    if (!api) return;
    airportLayer.clearLayers();
    const zoom = map.getZoom();
    const bounds = map.getBounds().pad(0.15);
    const shouldCluster = zoom < 8;
    const cellPx = zoom <= 3 ? 38 : (zoom <= 5 ? 32 : 28);
    const showMedium = zoom >= 5;
    const clusters = shouldCluster ? new Map() : null;

    for (let i = 0; i < api.airports.length; i++) {
      const a = api.airports[i];
      if (!bounds.contains([a.lat, a.lon])) continue;
      if (a.modeled) {
        root.L.circleMarker([a.lat, a.lon], {
          radius: 6,
          color: '#38bdf8',
          fillColor: '#38bdf8',
          fillOpacity: 0.92,
          weight: 1.8
        }).on('click', () => selectPlace(a, { pan: false }))
          .bindTooltip(`${a.iata || a.icao} · ${a.name}`)
          .addTo(airportLayer);
        continue;
      }
      if (a.tiles3d) {
        root.L.circleMarker([a.lat, a.lon], {
          radius: 5.5,
          color: '#34d399',
          fillColor: '#10b981',
          fillOpacity: 0.92,
          weight: 1.8
        }).on('click', () => selectPlace(a, { pan: false }))
          .bindTooltip(`[3D] ${a.iata || a.icao} · ${a.shortKo || a.name}`)
          .addTo(airportLayer);
        continue;
      }
      if (!shouldCluster) {
        const color = a.tier === 1 ? '#a78bfa' : '#94a3b8';
        const radius = a.tier === 1 ? 4.5 : 3.2;
        root.L.circleMarker([a.lat, a.lon], {
          radius,
          color,
          fillColor: color,
          fillOpacity: a.tier === 1 ? 0.85 : 0.72,
          weight: 1
        }).on('click', () => selectPlace(a, { pan: false }))
          .bindTooltip(`${a.iata || a.icao} · ${a.name}`)
          .addTo(airportLayer);
        continue;
      }
      // Cluster all airports in viewport (even medium ones at low zoom!) so counts stay accurate.
      const pt = map.latLngToContainerPoint([a.lat, a.lon]);
      const key = `${Math.floor(pt.x / cellPx)}:${Math.floor(pt.y / cellPx)}`;
      let bucket = clusters.get(key);
      if (!bucket) {
        bucket = { count: 0, latSum: 0, lonSum: 0, sample: a, hasTier1: false };
        clusters.set(key, bucket);
      }
      bucket.count++;
      bucket.latSum += a.lat;
      bucket.lonSum += a.lon;
      if (a.tier === 1 && !bucket.hasTier1) {
        bucket.hasTier1 = true;
        bucket.sample = a;
      }
    }

    if (clusters) {
      for (const bucket of clusters.values()) {
        const lat = bucket.latSum / bucket.count;
        const lon = bucket.lonSum / bucket.count;
        if (bucket.count === 1) {
          const a = bucket.sample;
          if (!showMedium && a.tier > 1) continue;
          const color = a.tier === 1 ? '#a78bfa' : '#94a3b8';
          const radius = a.tier === 1 ? 4.2 : 3;
          root.L.circleMarker([a.lat, a.lon], {
            radius,
            color,
            fillColor: color,
            fillOpacity: a.tier === 1 ? 0.82 : 0.65,
            weight: 1
          }).on('click', () => selectPlace(a, { pan: false }))
            .bindTooltip(`${a.iata || a.icao} · ${a.name}`)
            .addTo(airportLayer);
          continue;
        }
        const size = Math.min(34, Math.max(20, 15 + Math.round(Math.log2(bucket.count) * 3.2)));
        const icon = root.L.divIcon({
          className: 'lp-cluster-div',
          html: `<div class="lp-cluster-circle" style="width:${size}px;height:${size}px">${bucket.count}</div>`,
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2]
        });
        root.L.marker([lat, lon], { icon })
          .on('click', () => map.setView([lat, lon], Math.min(10, zoom + 2), { animate: true }))
          .bindTooltip(`${bucket.count}개 공항 · 탭해서 확대`)
          .addTo(airportLayer);
      }
    }

    for (let i = 0; i < api.scenic.length; i++) {
      const s = api.scenic[i];
      if (!bounds.contains([s.lat, s.lon])) continue;
      root.L.circleMarker([s.lat, s.lon], {
        radius: 5,
        color: '#f59e0b',
        fillColor: '#fbbf24',
        fillOpacity: 0.92,
        weight: 1.5
      }).on('click', () => selectPlace(s, { pan: false }))
        .bindTooltip(`${s.icon} ${s.name}`)
        .addTo(airportLayer);
    }
  }

  async function initMap() {
    if (map) {
      setTimeout(() => {
        map.invalidateSize();
        renderVisibleMarkers();
      }, 60);
      return;
    }
    try {
      const L = await ensureLeaflet();
      const mapEl = modalEl.querySelector('#lp-map');
      const fallbackEl = modalEl.querySelector('#lp-map-fallback');
      fallbackEl.classList.add('hidden');
      map = L.map(mapEl, { zoomControl: true, worldCopyJump: true, preferCanvas: true })
        .setView([selectedPlace.lat, selectedPlace.lon], 5);
      const def = BASEMAPS[currentBasemap];
      mapEl.classList.toggle('lp-dark-tiles', Boolean(def.darkFilter));
      baseLayer = L.tileLayer(def.url, { attribution: def.attr, maxZoom: 18 }).addTo(map);

      airportLayer = L.layerGroup().addTo(map);
      renderVisibleMarkers();
      map.on('moveend zoomend', renderVisibleMarkers);

      map.on('click', (e) => {
        const api = dir();
        if (api && e.containerPoint) {
          const snapPx = (L.Browser && L.Browser.mobile) ? 15 : 12;
          const zoom = map.getZoom();
          const showMedium = zoom >= 5;
          let best = null;
          let bestScore = Infinity;
          const checkList = (list) => {
            for (let i = 0; i < list.length; i++) {
              const p = list[i];
              // Don't snap to hidden medium airports at low zoom.
              if (p.type === 'airport' && !p.modeled && !showMedium && p.tier > 1) continue;
              const pxDist = map.latLngToContainerPoint([p.lat, p.lon]).distanceTo(e.containerPoint);
              if (pxDist > snapPx) continue;
              const bonus = p.modeled ? 3 : (p.type === 'scenic' ? 2 : (p.tier === 1 ? 1 : 0));
              const score = pxDist - bonus;
              if (score < bestScore) {
                bestScore = score;
                best = p;
              }
            }
          };
          checkList(api.airports);
          checkList(api.scenic);
          if (best) {
            selectPlace(best, { pan: false });
            return;
          }
        }
        selectPlace({
          id: `PIN-${e.latlng.lat.toFixed(4)},${e.latlng.lng.toFixed(4)}`,
          name: `선택 지점 (${e.latlng.lat.toFixed(3)}°, ${e.latlng.lng.toFixed(3)}°)`,
          lat: e.latlng.lat,
          lon: e.latlng.lng,
          elevationM: 0,
          elevationUnknown: true,
          headingDeg: selectedPlace ? selectedPlace.headingDeg : 0,
          type: 'pin',
          icon: '📍'
        }, { pan: false, sampleElev: true });
      });

      updatePinMarker();
      setTimeout(() => map.invalidateSize(), 120);
    } catch (_) {
      const fallbackEl = modalEl && modalEl.querySelector('#lp-map-fallback');
      if (fallbackEl) fallbackEl.classList.remove('hidden');
    }
  }

  function open(initialPlace) {
    buildModal();
    const api = dir();
    if (!selectedPlace) {
      selectedPlace = initialPlace || (api && api.airports[0]) || {
        id: 'RKPK', name: '김해국제공항 (RKPK)', lat: 35.1652, lon: 128.9390, elevationM: 4, headingDeg: 353.9, modeled: true, icon: '🛫'
      };
    } else if (initialPlace) {
      selectedPlace = { ...initialPlace };
    }
    modalEl.classList.remove('hidden');
    renderResults(modalEl.querySelector('#lp-search-input').value);
    updateSheet();
    initMap();
  }

  function close() {
    if (modalEl) modalEl.classList.add('hidden');
  }

  const api = { open, close, recordRecent, readRecent, syncLobbyLabel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.LocationPicker = api;
})(typeof window !== 'undefined' ? window : globalThis);
