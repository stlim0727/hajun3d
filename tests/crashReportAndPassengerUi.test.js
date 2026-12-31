import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function createClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...cls) => cls.forEach((c) => set.add(c)),
    remove: (...cls) => cls.forEach((c) => set.delete(c)),
    toggle: (c, force) => {
      if (force === undefined) {
        if (set.has(c)) { set.delete(c); return false; }
        set.add(c); return true;
      }
      if (force) set.add(c); else set.delete(c);
      return force;
    },
    contains: (c) => set.has(c),
  };
}

function loadSubsystems(files, domMap = {}) {
  const timers = [];
  const sandbox = {
    THREE: {
      Vector3: class { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } clone() { return this; } },
      Quaternion: class {},
      Group: class { constructor() { this.position = { x: 0, y: 0, z: 0, clone() { return { ...this }; } }; this.rotation = {}; this.visible = true; } },
    },
    AirplaneGame: { prototype: {} },
    window: {},
    document: {
      body: { classList: createClassList() },
      getElementById: (id) => domMap[id] || null,
      querySelectorAll: () => [],
    },
    performance: { now: () => 1000 },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const file of files) {
    vm.runInContext(readFileSync(`web/js/${file}`, 'utf8'), sandbox);
  }
  return { sandbox, proto: sandbox.AirplaneGame.prototype, timers };
}

test('crash report omits fatalities, casualties, and injury counts across all grades and crash types', () => {
  const { proto } = loadSubsystems(['aircraft_registry.js', 'config.js', 'effects.js']);
  const game = Object.create(proto);
  game.currentPlaneType = 'a320';
  game.passengers = 180;

  const scenarios = [
    ['정면 건물 충돌 폭발', 420, 28],
    ['지면 고속 격돌', 260, 14],
    ['활주로 경착륙 파손', 150, 7],
    ['저속 불시착 충격', 75, 2.5],
  ];

  for (const [cause, kmh, sink] of scenarios) {
    const report = game.analyzeCrashSeverity(cause, kmh, sink);
    assert.equal('fatalities' in report, false, `report must not expose fatalities for ${cause}`);
    assert.equal('seriousInjuries' in report, false, `report must not expose seriousInjuries for ${cause}`);
    assert.equal('minorInjuries' in report, false, `report must not expose minorInjuries for ${cause}`);
    assert.equal('unharmed' in report, false, `report must not expose unharmed for ${cause}`);

    const html = game.renderCrashReportHTML(report);
    for (const forbidden of ['사망', 'Fatal', '중상', '경상', '무사 구조', '피해자 집계', 'casualty-box', '생존']) {
      assert.equal(html.includes(forbidden), false, `Crash report HTML must not include "${forbidden}" (${cause})`);
    }
    assert.ok(html.includes('crash-report-card'));
    assert.ok(html.includes('충돌 속도'));
    assert.ok(html.includes('충격 가속도'));
  }

  // Trigger explosion & water crash: verify popup, dialogue, and modal title omit fatality/casualty wording
  const popups = [];
  const dialogues = [];
  let modalTitle = null;
  const mockCrashGame = Object.assign(Object.create(proto), {
    currentPlaneType: 'md500',
    passengers: 4,
    speed: 0.9,
    verticalSpeed: -12,
    isDestroyed: false,
    isPlaying: true,
    planeGroup: { position: { x: 0, y: 10, z: 0, clone() { return { x: 0, y: 10, z: 0 }; } }, rotation: {}, visible: true },
    clearGPWS: () => {},
    stopJetSound: () => {},
    playExplosionSound: () => {},
    spawnAirframeDebris: () => {},
    createMassiveExplosion: () => {},
    createMassiveWaterGeyser: () => {},
    showPopup: (msg) => popups.push(msg),
    displayPassengerDialogue: (msg) => dialogues.push(msg),
    showLobbyResult: (payload) => { modalTitle = payload.title; },
  });

  mockCrashGame.triggerExplosion('지면 충돌');
  mockCrashGame.isDestroyed = false;
  mockCrashGame.triggerWaterCrash('해상 격돌');

  for (const text of [...popups, ...dialogues]) {
    assert.equal(text.includes('사망'), false, `Crash message must not mention 사망: ${text}`);
    assert.equal(text.includes('부상'), false, `Crash message must not mention 부상: ${text}`);
    assert.equal(text.includes('285명'), false, `MD 500 crash dialogue must not hardcode 285명: ${text}`);
  }
  assert.ok(dialogues.every((d) => d.includes('4명')), `MD 500 crash dialogues must reflect 4-pax capacity: ${dialogues.join(' | ')}`);
  assert.equal(String(modalTitle || '').includes('CASUALTY'), false);

  // Zero-passenger aircraft (1903 Wright Flyer) must not emit passenger dialogue on crash
  const soloDialogues = [];
  const soloGame = Object.assign(Object.create(proto), {
    currentPlaneType: 'ancestor',
    passengers: 0,
    speed: 0.3,
    verticalSpeed: -6,
    isDestroyed: false,
    isPlaying: true,
    planeGroup: { position: { x: 0, y: 10, z: 0, clone() { return { x: 0, y: 10, z: 0 }; } }, rotation: {}, visible: true },
    clearGPWS: () => {},
    stopJetSound: () => {},
    playExplosionSound: () => {},
    spawnAirframeDebris: () => {},
    createMassiveExplosion: () => {},
    showPopup: () => {},
    displayPassengerDialogue: (msg) => soloDialogues.push(msg),
    showLobbyResult: () => {},
  });
  soloGame.triggerExplosion('지면 충돌');
  assert.equal(soloDialogues.length, 0, 'Solo 0-passenger aircraft must not emit passenger crash dialogue');
});

test('AircraftRegistry defines realistic passenger capacities and speech reactions adapt to aircraft capacity', () => {
  const paxBox = { classList: createClassList(['hidden']), offsetWidth: 200 };
  const paxBadge = { textContent: '' };
  const paxBubble = { textContent: '' };
  const paText = { textContent: '' };

  const { sandbox, proto } = loadSubsystems(['aircraft_registry.js', 'speech.js'], {
    'passenger-reaction-box': paxBox,
    'pax-reaction-badge': paxBadge,
    'pax-bubble': paxBubble,
    'pa-speech-text': paText,
  });

  const reg = sandbox.DEFAULT_AIRCRAFT_REGISTRY;
  assert.equal(reg.getPassengerCapacity('b747'), 416);
  assert.equal(reg.getPassengerCapacity('a350'), 325);
  assert.equal(reg.getPassengerCapacity('dc10'), 285);
  assert.equal(reg.getPassengerCapacity('b737'), 189);
  assert.equal(reg.getPassengerCapacity('b737_max8'), 189);
  assert.equal(reg.getPassengerCapacity('a320'), 180);
  assert.equal(reg.getPassengerCapacity('md80'), 155);
  assert.equal(reg.getPassengerCapacity('b737_200'), 115);
  assert.equal(reg.getPassengerCapacity('concorde'), 100);
  assert.equal(reg.getPassengerCapacity('atr72'), 72);
  assert.equal(reg.getPassengerCapacity('amphibian'), 18);
  assert.equal(reg.getPassengerCapacity('md500'), 4);
  assert.equal(reg.getPassengerCapacity('ancestor'), 0);

  // 1. B747 (416 pax)
  const game = Object.create(proto);
  game.aircraftRegistry = reg;
  game.currentPlaneType = 'b747';
  game.passengers = 416;
  game.triggerPassengerReaction('takeoff');
  assert.equal(paxBox.classList.contains('hidden'), false);
  assert.ok(paxBadge.textContent.includes('416명'), `Expected 416명 in badge, got: ${paxBadge.textContent}`);
  assert.ok(paxBubble.textContent.includes('416명'), `Expected 416명 in bubble, got: ${paxBubble.textContent}`);
  assert.equal(paxBubble.textContent.includes('285명'), false);

  // 2. MD 500 helicopter (4 pax, no flight attendants, no row 14A / business class)
  game.currentPlaneType = 'md500';
  game.passengers = 4;
  game.displayPassengerDialogue("💺 [객실 승무원] '24F 비즈니스석 및 285명 승객 여러분 안녕하세요!'");
  assert.ok(paxBadge.textContent.includes('4명'), `Expected 4명 in MD500 badge, got: ${paxBadge.textContent}`);
  assert.equal(paxBubble.textContent.includes('285명'), false);
  assert.equal(paxBubble.textContent.includes('24F'), false);
  assert.equal(paxBubble.textContent.includes('객실 승무원'), false);
  assert.equal(paxBubble.textContent.includes('비즈니스석'), false);
  assert.ok(paxBubble.textContent.includes('4명'));

  // 3. ATR 72 (72 pax, 18 rows A-D): out-of-range row 31F must clamp into 1..18 & A..D
  game.currentPlaneType = 'atr72';
  game.passengers = 72;
  game.displayPassengerDialogue("🧳 [31F 여행객] '승객 285명 모두 도착!'");
  assert.ok(paxBadge.textContent.includes('72명'));
  assert.ok(paxBubble.textContent.includes('72명'));
  const seatMatch = paxBubble.textContent.match(/\[(\d{2})([A-K])/);
  assert.ok(seatMatch, `Expected valid clamped seat in ATR72 bubble: ${paxBubble.textContent}`);
  assert.ok(Number(seatMatch[1]) >= 1 && Number(seatMatch[1]) <= 18);
  assert.ok('ABCD'.includes(seatMatch[2]));

  // 4. 1903 Wright Flyer (0 pax): automatic reactions stay hidden, explicit PA explains solo aircraft
  game.currentPlaneType = 'ancestor';
  game.passengers = 0;
  game.triggerPassengerReaction('takeoff');
  assert.equal(paxBox.classList.contains('hidden'), true, '0-pax aircraft must hide automatic passenger reactions');

  game.handleCaptainSpeechAI('안녕하세요 출발합니다');
  assert.equal(paxBox.classList.contains('hidden'), false);
  assert.ok(paxBadge.textContent.includes('0명'), `Solo PA badge must reflect 0명: ${paxBadge.textContent}`);
  assert.ok(paxBubble.textContent.includes('0명'));
});

test('passenger reaction box CSS uses transparent subtitle styling along the bottom edge clear of HUD and controls', () => {
  const css = readFileSync('web/style.css', 'utf8');

  const baseMatch = css.match(/\.passenger-reaction-box\s*\{([^}]+)\}/);
  assert.ok(baseMatch, 'Base .passenger-reaction-box rule must exist');
  const baseBlock = baseMatch[1];
  assert.ok(baseBlock.includes('pointer-events: none'), 'Passenger reaction box must not block pointer input');
  assert.ok(/background:\s*transparent/.test(baseBlock), 'Passenger reaction box must use transparent background');
  assert.ok(/border:\s*none/.test(baseBlock), 'Passenger reaction box must not draw an opaque border box');
  assert.ok(/bottom:\s*166px/.test(baseBlock), 'Desktop passenger reaction must hug bottom edge right above basic telemetry');
  assert.ok(/left:\s*0/.test(baseBlock) && /right:\s*0/.test(baseBlock), 'Desktop passenger reaction must center clear of left instruments');
  assert.ok(/z-index:\s*4[0-4]\b/.test(baseBlock), 'Passenger reaction z-index must stay below HUD telemetry/controls');
  assert.ok(css.includes('#hud:has(#gate-action-container:not(.hidden)) .passenger-reaction-box'));

  // Mobile portrait: transparent bottom-edge subtitle above controls, clear of left telemetry & center view
  const portraitSection = css.split('@media (max-width: 768px) and (orientation: portrait)')[1] || '';
  const portraitPax = portraitSection.match(/#passenger-reaction-box\s*\{([^}]+)\}/);
  assert.ok(portraitPax, 'Portrait #passenger-reaction-box rule must exist');
  assert.equal(/top:\s*80px/.test(portraitPax[1]), false, 'Portrait passenger reaction must not overlap top HUD at top: 80px');
  assert.ok(/background:\s*transparent/.test(portraitPax[1]), 'Portrait passenger reaction must be transparent');
  assert.ok(/bottom:\s*calc\(env\(safe-area-inset-bottom,\s*0px\)\s*\+\s*178px\)/.test(portraitPax[1]));

  // Mobile landscape: transparent bottom-center subtitle right above brake/rudder controls
  const landscapeSection = css.split('@media (orientation: landscape) and (max-height: 550px)')[1] || '';
  const landscapePax = landscapeSection.match(/#passenger-reaction-box\s*\{([^}]+)\}/);
  assert.ok(landscapePax, 'Landscape #passenger-reaction-box rule must exist');
  assert.equal(/bottom:\s*8px/.test(landscapePax[1]), false, 'Landscape passenger reaction must not overlap bottom brake/rudder controls');
  assert.ok(/background:\s*transparent/.test(landscapePax[1]), 'Landscape passenger reaction must be transparent');
  assert.ok(/bottom:\s*calc\(env\(safe-area-inset-bottom,\s*0px\)\s*\+\s*74px\)/.test(landscapePax[1]));
});

test('crash report stays compact and keeps bounded internal scrolling on mobile viewports', () => {
  const { proto } = loadSubsystems(['aircraft_registry.js', 'config.js', 'effects.js']);
  const game = Object.create(proto);
  game.currentPlaneType = 'md500';
  const report = game.analyzeCrashSeverity('해상 과속 강하 격돌 추락', 105, 9.0, { isWater: true });
  const html = game.renderCrashReportHTML(report);

  assert.ok(html.includes('crash-grade-pill'), 'Compact grade pill must be rendered inline');
  assert.ok(html.includes('강하율'), 'Compact metrics grid must display descent rate');
  assert.equal(html.includes('ARAIB OFFICIAL REPORT'), false, 'Redundant ARAIB banner should be omitted');
  assert.equal(html.includes('다음 비행에서는'), false, 'Redundant advisory footer should be omitted');

  const css = readFileSync('web/style.css', 'utf8');
  const mobileLobbyModalIdx = css.lastIndexOf('max-height: none !important;');
  const crashMobileSectionIdx = css.lastIndexOf('Authoritative Mobile/Responsive Crash Report Floating Window');
  assert.ok(crashMobileSectionIdx > mobileLobbyModalIdx, 'Mobile crash-report-mode overrides must appear after global mobile .modal-card max-height: none');

  const crashMobileSection = css.slice(crashMobileSectionIdx);
  assert.ok(/align-items:\s*flex-end\s*!important/.test(crashMobileSection), 'Mobile crash report overlay must stay bottom-aligned');
  assert.ok(/max-height:\s*min\(64dvh,\s*calc\(100dvh\s*-\s*64px\)\)\s*!important/.test(crashMobileSection), 'Mobile crash report card must cap height inside dvh');
  assert.ok(/overflow-y:\s*auto\s*!important/.test(crashMobileSection), 'Mobile crash report card must enable internal vertical scroll when needed');
  assert.ok(css.includes('.overlay.crash-report-mode .lobby-more'), 'Crash report mode must hide secondary lobby-more drawer');
});
