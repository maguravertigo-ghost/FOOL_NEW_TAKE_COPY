import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const errors = [];
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const dom = new JSDOM(html, {
  url: 'http://localhost:8080/',
  pretendToBeVisual: true,
  runScripts: 'outside-only',
});
const { window } = dom;
window.innerWidth = 1366; window.innerHeight = 768;

globalThis.window = window;
globalThis.document = window.document;
Object.defineProperty(globalThis,'navigator',{value:window.navigator,configurable:true});
globalThis.location = window.location;
globalThis.localStorage = window.localStorage;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.Event = window.Event;
globalThis.CustomEvent = window.CustomEvent;
globalThis.Image = window.Image;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
window.matchMedia = globalThis.matchMedia = (q) => ({
  matches: false, media: q, addEventListener() {}, removeEventListener() {},
  addListener() {}, removeListener() {}, onchange: null, dispatchEvent() { return false; },
});
class RO { constructor(cb) { this.cb = cb; } observe() {} unobserve() {} disconnect() {} }
globalThis.ResizeObserver = window.ResizeObserver = RO;
class IO { constructor(cb) { this.cb = cb; } observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } }
globalThis.IntersectionObserver = window.IntersectionObserver = IO;
window.HTMLCanvasElement.prototype.getContext = function () { return null; };
document.fonts = { ready: Promise.resolve(), add() {}, load: () => Promise.resolve([]) };

// jsdom не загружает картинки: эмулируем load/decode, иначе preload* никогда не резолвятся
const srcDesc = Object.getOwnPropertyDescriptor(window.HTMLImageElement.prototype, 'src');
Object.defineProperty(window.HTMLImageElement.prototype, 'src', {
  configurable: true,
  get() { return srcDesc.get.call(this); },
  set(value) {
    srcDesc.set.call(this, value);
    setTimeout(() => {
      this.dispatchEvent(new window.Event('load'));
      if (typeof this.onload === 'function') this.onload(new window.Event('load'));
    }, 0);
  },
});
window.HTMLImageElement.prototype.decode = function () { return Promise.resolve(); };

// jsdom не реализует прокрутку и scrollIntoView
window.Element.prototype.scrollBy = function () {};
window.Element.prototype.scrollTo = function () {};
window.Element.prototype.scrollIntoView = function () {};

let fakeAudioElementCreations = 0;
class FakeAudio {
  constructor(src) { fakeAudioElementCreations++; this.src = src; this.volume = 1; this.preload = 'auto'; this._l = {}; }
  addEventListener(t, f) { (this._l[t] ||= []).push(f); }
  removeEventListener() {} play() { return Promise.resolve(); } pause() {} load() {}
}
globalThis.Audio = window.Audio = FakeAudio;
class FakeCtx { constructor() { this.state = 'running'; this.destination = {}; this.currentTime = 0; }
  createGain() { return { gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} }, connect() {}, disconnect() {} }; }
  createBufferSource() { return { buffer: null, connect() {}, disconnect() {}, start() {}, stop() {}, playbackRate: { value: 1 } }; }
  createBuffer(c, l, r) { return { duration: 100, getChannelData: () => new Float32Array(l) }; }
  decodeAudioData() { return Promise.resolve({ duration: 100 }); }
  resume() { return Promise.resolve(); } suspend() { return Promise.resolve(); } close() {} }
globalThis.AudioContext = window.AudioContext = FakeCtx;
window.AudioContext = FakeCtx;

// fetch из файловой системы
globalThis.fetch = window.fetch = async (url) => {
  const p = path.join(ROOT, String(url).replace(/^\//, '').split('?')[0]);
  if (!fs.existsSync(p)) return { ok: false, status: 404, statusText: 'Not Found', text: async () => '' };
  const txt = fs.readFileSync(p, 'utf8');
  return { ok: true, status: 200, statusText: 'OK', text: async () => txt, arrayBuffer: async () => new TextEncoder().encode(txt).buffer, json: async () => JSON.parse(txt) };
};

const origError = console.error;
window.addEventListener('error', (e) => errors.push('window.error: ' + (e.error?.stack || e.message)));
process.on('unhandledRejection', (r) => errors.push('unhandledRejection: ' + (r?.stack || r)));
console.error = (...a) => { errors.push('console.error: ' + a.map(x => (x && x.stack) || String(x)).join(' ')); };
console.warn = () => {};

const step = async (name, fn) => {
  const before = errors.length;
  try { await fn(); } catch (e) { errors.push(`[${name}] throw: ${e.stack || e}`); }
  const found = errors.slice(before);
  console.log(`${found.length ? 'FAIL' : ' ok '}  ${name}${found.length ? ' -> ' + found[0].split('\n')[0].slice(0, 160) : ''}`);
};

window.localStorage.setItem('fool_progress', JSON.stringify({
  stylePoints: 120, stats:{games:2,wins:1,losses:1,draws:0},
  foolToken:{ owner:'player' }, giftGiven:true, shopIntroSeen:true, trialUnlocked:true,
  purchases:{shirt:[0],design:[0,3],suits:[0,3],table:[0],decor:[]},
  achievements:{}, seenStyleItems:{}, quests:{}, tempItems:null,
}));
// app.js вешает слушатель DOMContentLoaded; в jsdom событие может прийти
// до импорта, поэтому регистрируем его вручную и создаём App ровно один раз.
let domReadyHandler = null;
const _addEventListener = window.addEventListener.bind(window);
window.addEventListener = (type, fn, opts) => {
  if (type === 'DOMContentLoaded') {
    domReadyHandler = fn;      // создадим App ровно один раз, вручную
    return;
  }
  return _addEventListener(type, fn, opts);
};
await import('file://' + path.join(ROOT, 'js/app.js'));
await step('DOMContentLoaded -> App', async () => {
  if (!window.__app && domReadyHandler) domReadyHandler(new window.Event('DOMContentLoaded'));
  for (let i = 0; i < 40 && !window.__app; i++) await new Promise(r => setTimeout(r, 50));
  await new Promise(r => setTimeout(r, 900));
  if (!window.__app) throw new Error('App не создан');
});
const app = window.__app;
const { GameSettings: defaultsUnderTest } = await import('file://' + path.join(ROOT, 'js/game/settings.js'));
const { Progress: progressUnderTest } = await import('file://' + path.join(ROOT, 'js/game/progress.js'));
await step('DEV buttons have a compact mobile collapse strip', async () => {
  const appSource = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  if (!appSource.includes("window.matchMedia('(pointer: coarse)').matches") ||
      !appSource.includes("'DEV КНОПКИ  ▾'") || !appSource.includes("'СВЕРНУТЬ DEV  ▴'") ||
      !appSource.includes("aria-expanded")) {
    throw new Error('mobile DEV panel is missing its collapse/expand control');
  }
});

await step('test version is hidden from the main menu and visible in the DEV panel', async () => {
  const menuSource = fs.readFileSync(path.join(ROOT, 'js/ui/main_menu.js'), 'utf8');
  const appSource = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const versionSource = fs.readFileSync(path.join(ROOT, 'js/game/version.js'), 'utf8');
  if (!versionSource.includes("APP_TEST_VERSION = 'v0.3.0-test.36'") ||
      menuSource.includes('mm-version') || !appSource.includes('Версия ${APP_TEST_VERSION}') ||
      !appSource.includes("[...wrap.children].slice(1)")) {
    throw new Error('version should only appear in DEV tools and stay visible when mobile controls are collapsed');
  }
});

await step('promo card scenes use six composite cards and mirrored hand fans', async () => {
  const promoSource = fs.readFileSync(path.join(ROOT, 'promo/promo.js'), 'utf8');
  const promoCss = fs.readFileSync(path.join(ROOT, 'promo/promo.css'), 'utf8');
  if (!promoSource.includes('const backs = [ASSETS.shirts[0], ASSETS.shirts[1], ASSETS.shirts[2], ASSETS.shirts[3], ASSETS.shirts[4], ASSETS.shirts[8]]') ||
      !promoSource.includes("image(ASSETS.starIcon, 'promo-star')") ||
      !promoSource.includes('accordion._computeSlots(6)') ||
      !promoSource.includes('cpuSlots = computeGameSlots(-1)') ||
      !promoSource.includes('playerSlots = computeGameSlots(1)') ||
      !promoSource.includes('REAL.h / 3') ||
      !promoSource.includes("base.src = asset(ASSETS.body)") ||
      !promoCss.includes('.promo-fan.is-stacked .promo-fan-card') ||
      !promoCss.includes('.promo-fan-card.promo-card,.promo-hand-card.promo-card{position:absolute}') ||
      !promoCss.includes('promo-fall-straight') || !promoCss.includes('promo-fall-tilted') ||
      !promoCss.includes('font-size:clamp(24px,4.8vw,60px)') ||
      !promoSource.includes('endingJoker.classList.add(\'is-dimmed\')') ||
      !promoSource.includes('endingTitle.classList.add(\'is-lit\')') ||
      !promoCss.includes('-webkit-text-stroke') ||
      !promoSource.includes('PROMO_TOTAL_MS = 83950') ||
      !promoSource.includes('SCENE_COUNT = 18') ||
      !promoSource.includes('await fadeToBlack(500)') ||
      !promoSource.includes('ТЕКСТ ВЫЗОВА В ЦЕНТРЕ ВЕЕРОВ') ||
      !promoSource.includes('СЦЕНА ${String(activeScene).padStart(2, \'0\')} / ${SCENE_COUNT}') ||
      !promoSource.includes('ЗАДЕРЖКА') || !promoCss.includes('.promo-timeline__track') ||
      !promoSource.includes('pauseAwareWait') || !promoSource.includes('togglePause') ||
      !promoSource.includes('root.getAnimations({ subtree: true })') ||
      !promoCss.includes('.promo-timeline__toggle')) {
    throw new Error('promo scene regression: expected six-card stack/fan, facing hand mirror, stars and outlined titles');
  }
});

await step('game scene does not show a misleading hand cursor everywhere', async () => {
  const css = fs.readFileSync(path.join(ROOT, 'css/scene-base.css'), 'utf8');
  const captureRule = css.match(/#mouse-capture-layer\s*\{([^}]+)\}/);
  if (!captureRule || !/cursor:\s*default\s*;/.test(captureRule[1])) {
    throw new Error('full-scene pointer capture layer still advertises the whole table as clickable');
  }
});

await step('blocked hand stays on the player action button', async () => {
  const { GameSession } = await import('file://' + path.join(ROOT, 'js/game/game_session.js'));
  const classList = () => ({
    values: new Set(),
    add(v) { this.values.add(v); },
    remove(v) { this.values.delete(v); },
    toggle(v, on) { on ? this.values.add(v) : this.values.delete(v); },
  });
  const redCard = { el: { classList: classList() } };
  const actionBtn = { disabled: false, classList: classList() };
  const s = Object.create(GameSession.prototype);
  Object.assign(s, {
    app: { accordionPlayer: { cards: [redCard] } },
    actionBtn, round: { move: 'player', phase: 'A_START' },
    _gameOverPending: false, _slotFocusIdx: -1,
    _kbdFocusOnButton: true, _kbdReturnCard: redCard,
    _lastCycledCard: redCard, selectedCard: null,
    blockedCards: new Set([redCard]),
    _getCardLegalSlots: () => [],
  });
  s._returnFromButtonToCard();
  if (s.selectedCard || !s._kbdFocusOnButton || !actionBtn.classList.values.has('kbd-focus')) {
    throw new Error('возврат с кнопки выбрал запрещённую карту вместо кнопки');
  }
  actionBtn.classList.remove('kbd-focus');
  s._kbdFocusOnButton = false;
  s.selectNextCard();
  if (s.selectedCard || !s._kbdFocusOnButton) throw new Error('стрелка подняла красную карту');

  const duringDealButton = { disabled: false, textContent: '', dataset: {}, classList: classList() };
  const duringDeal = Object.create(GameSession.prototype);
  Object.assign(duringDeal, {
    app: { accordionPlayer: { cards: [] } },
    actionBtn: duringDealButton,
    round: { phase: 'END' },
    _kbdFocusOnButton: true,
  });
  duringDeal._updateButton();
  if (duringDeal._kbdFocusOnButton || duringDealButton.classList.values.has('kbd-focus')) {
    throw new Error('фокус остался на disabled кнопке во время дораздачи');
  }

  let finishCalled = false;
  let resultsCalled = false;
  const endRound = Object.create(GameSession.prototype);
  Object.assign(endRound, {
    _busy: false, _finishingGame: false,
    round: { attack: 'player', table: [] },
    app: { accordionPlayer: { cards: [] } },
    _checkImmediateEnd: () => null,
    _clearSlotHighlights() {}, _deselect() {}, _animateDiscard: async () => {},
    _updateHUD() {}, _updateButton() {}, _updateAIMessage() {}, _refillHands: async () => {},
    _checkGameEnd: () => 'player',
    _finishGame: async winner => { finishCalled = winner === 'player'; },
    _showGameOver() { resultsCalled = true; },
  });
  await endRound._endRound('discard');
  if (!finishCalled || resultsCalled) throw new Error('победа после добора обошла финальный путь с кольцом');
});

await step('финальный таймер отображает и снимает кольцо прогресса', async () => {
  const { GameSession } = await import('file://' + path.join(ROOT, 'js/game/game_session.js'));
  const session = Object.create(GameSession.prototype);
  session.actionBtn = document.createElement('button');
  session._victoryPending = false;
  document.body.appendChild(session.actionBtn);
  const pending = session._waitFinishProgress();
  if (!session.actionBtn.querySelector('.btn-ring')) throw new Error('нет кольца прогресса');
  session._victoryResolve();
  await pending;
  if (session.actionBtn.querySelector('.btn-ring') || session._victoryPending) throw new Error('кольцо не удалено после отмены ожидания');
  session.actionBtn.remove();
});

await step('first-run settings match requested defaults', async () => {
  const actual = [defaultsUnderTest.sfxEnabled, defaultsUnderTest.musicEnabled,
    defaultsUnderTest.deckSize, defaultsUnderTest.handLayout, defaultsUnderTest.moveHints,
    defaultsUnderTest.showDeckCounter, defaultsUnderTest.aiLevel, defaultsUnderTest.shirtStyle,
    defaultsUnderTest.cardStyle, defaultsUnderTest.suitStyle, defaultsUnderTest.tableStyle,
    defaultsUnderTest.decorStyle];
  const expected = [true, true, 36, 'fan', true, true, 1, 0, 'wide-grid', 'default', 0, -1];
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`неожиданные defaults: ${JSON.stringify(actual)}`);
  if (!progressUnderTest.purchases.design.includes(3)) throw new Error('широкий дизайн по умолчанию не открыт');
});

await step('win streak statistics persist and draws break consecutive streaks', async () => {
  const progress = await import('file://' + path.join(ROOT, 'js/game/progress.js'));
  const originalStats = JSON.parse(JSON.stringify(progress.Progress.stats));
  const originalStreak = JSON.parse(JSON.stringify(progress.Progress.streak));
  try {
    progress.Progress.stats = { games: 0, wins: 0, losses: 0, draws: 0, currentWinStreak: 0, bestWinStreak: 0, expertWins: { podkidnoy: 0, perevodnoy: 0 } };
    progress.Progress.streak = { level: 1, wins: 0, losses: 0 };
    progress.recordOutcome('player', 1);
    progress.recordOutcome('player', 1);
    progress.recordOutcome('player', 3, 'podkidnoy');
    progress.recordOutcome('player', 3, 'perevodnoy');
    progress.recordOutcome('player', 2, 'perevodnoy');
    if (progress.Progress.stats.expertWins.podkidnoy !== 1 || progress.Progress.stats.expertWins.perevodnoy !== 1) {
      throw new Error('expert wins were not counted per mode and only at expert difficulty');
    }
    if (progress.Progress.stats.bestWinStreak !== 5) throw new Error('two consecutive wins not counted');
    progress.recordOutcome('player', 2);
    if (progress.Progress.stats.bestWinStreak !== 6) throw new Error('win streak incorrectly reset when difficulty changed');
    progress.recordOutcome('cpu', 2);
    if (progress.Progress.stats.currentWinStreak !== 0 || progress.Progress.stats.bestWinStreak !== 6) throw new Error('loss did not break current win streak or preserve best');
    progress.recordOutcome('player', 1);
    progress.recordOutcome('draw', 1);
    if (progress.Progress.stats.currentWinStreak !== 0 || progress.Progress.streak.wins !== 0 || progress.Progress.streak.losses !== 0) {
      throw new Error('draw did not break win/loss feedback streaks');
    }
  } finally {
    progress.Progress.stats = originalStats;
    progress.Progress.streak = originalStreak;
    progress.saveProgress();
  }
});

await step('difficulty suggestions trigger at two consecutive wins or losses only', async () => {
  const { GameSession } = await import('file://' + path.join(ROOT, 'js/game/game_session.js'));
  const { GameSettings, saveSettings } = await import('file://' + path.join(ROOT, 'js/game/settings.js'));
  const progress = await import('file://' + path.join(ROOT, 'js/game/progress.js'));
  const { t } = await import('file://' + path.join(ROOT, 'js/i18n/index.js'));
  const oldLevel = GameSettings.aiLevel;
  const oldStreak = JSON.parse(JSON.stringify(progress.Progress.streak));
  const oldKeyboardMode = window.__lastInputWasKeyboard;
  const resultNode = document.createElement('div');
  resultNode.id = 'game-over';
  document.body.appendChild(resultNode);
  try {
    window.__lastInputWasKeyboard = false;
    const cases = [
      { level: 1, result: 'player', wins: 2, losses: 0, action: 'feedback.try_normal' },
      { level: 2, result: 'player', wins: 2, losses: 0, action: 'feedback.try_expert' },
      { level: 2, result: 'cpu', wins: 0, losses: 2, action: 'feedback.try_easy' },
      { level: 3, result: 'cpu', wins: 0, losses: 2, action: 'feedback.try_normal' },
      { level: 3, result: 'player', wins: 2, losses: 0, action: null },
      { level: 2, result: 'player', wins: 3, losses: 0, action: null },
    ];
    for (const item of cases) {
      GameSettings.aiLevel = item.level;
      progress.Progress.streak = { level: item.level, wins: item.wins, losses: item.losses };
      resultNode.innerHTML = '';
      const session = Object.create(GameSession.prototype);
      session._gameOverButtons = [];
      session._gameOverNavIdx = -1;
      session._renderDifficultyFeedback(item.result);
      const button = resultNode.querySelector('[data-action="change-diff"]');
      if (!!button !== !!item.action) throw new Error(`wrong feedback at level ${item.level}, result ${item.result}`);
      if (button && !button.textContent.toUpperCase().includes(t(item.action).toUpperCase())) {
        throw new Error(`wrong target difficulty suggestion: ${button.textContent}`);
      }
    }
  } finally {
    resultNode.remove();
    GameSettings.aiLevel = oldLevel;
    progress.Progress.streak = oldStreak;
    window.__lastInputWasKeyboard = oldKeyboardMode;
    saveSettings();
    progress.saveProgress();
  }
});

await step('quest branches advance 36/52 then require exact minimum pogons', async () => {
  const progress = await import('file://' + path.join(ROOT, 'js/game/progress.js'));
  const original = JSON.parse(JSON.stringify(progress.Progress));
  try {
    progress.Progress.questStage = 0;
    progress.Progress.trialUnlocked = false;
    progress.Progress.achievements = {};
    for (const rank of Object.keys(progress.Progress.quests)) progress.Progress.quests[rank] = { progress: 0, claimed: 0 };
    for (const rank of progress.activeOrder()) progress.creditQuest(rank, 1, 36);
    const classic = progress.claimQuestReward();
    if (progress.currentQuestStage().index !== 1 || !classic.trialUnlockedNow || !classic.newlyUnlocked.includes('quest_36')) throw new Error('classic branch did not unlock trial/achievement on claim');
    for (const rank of progress.activeOrder()) progress.creditQuest(rank, 1, 52);
    const trial = progress.claimQuestReward();
    if (progress.currentQuestStage().index !== 2 || !trial.newlyUnlocked.includes('quest_52')) throw new Error('52-card branch did not unlock next stage');
    progress.Progress.achievements = {};
    const minTwoRank = progress.activeOrder()[0];
    if (progress.creditQuest(minTwoRank, 1, 36) !== null) throw new Error('one pogon incorrectly counted in min-two branch');
    for (const rank of progress.activeOrder()) progress.creditQuest(rank, 2, 36);
    const minTwo = progress.claimQuestReward();
    if (progress.currentQuestStage().index !== 3 || minTwo.newlyUnlocked.length) throw new Error('minimum-two branch progression/achievement behavior incorrect');
    const minTwo52Rank = progress.activeOrder()[0];
    if (progress.creditQuest(minTwo52Rank, 2, 36) !== null) throw new Error('wrong deck size counted in 52-card branch');
    if (progress.creditQuest(minTwo52Rank, 2, 52) !== minTwo52Rank) throw new Error('two pogons were not credited to 52-card branch');
  } finally {
    for (const key of Object.keys(progress.Progress)) delete progress.Progress[key];
    Object.assign(progress.Progress, original);
    progress.saveProgress();
  }
});

await step('audio engine plays and pauses music using Web Audio only', async () => {
  const { AudioEngine } = await import('file://' + path.join(ROOT, 'js/audio/audio_engine.js'));
  const engine = new AudioEngine();
  const sources = [];
  const makeGain = () => ({
    gain: { value: 0, setTargetAtTime() {}, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} },
    connect() {}, disconnect() {},
  });
  engine._audioCtx = {
    state: 'running', currentTime: 1, destination: {},
    createGain: makeGain,
    createBufferSource() {
      const source = { buffer: null, connect() {}, disconnect() {}, start(_when, offset) { this.offset = offset; }, stop() {} };
      sources.push(source);
      return source;
    },
  };
  engine._musicGain = makeGain();
  engine._musicBuffers[0] = { duration: 100 };
  const before = fakeAudioElementCreations;
  const sourceText = fs.readFileSync(path.join(ROOT, 'js/audio/audio_engine.js'), 'utf8');
  const appText = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  if (/new\s+Audio\s*\(/.test(sourceText + appText)) throw new Error('HTMLAudio construction remains in game audio paths');
  engine.startMusic();
  if (!engine._el || sources.length !== 1) throw new Error('music did not start from a Web Audio buffer');
  engine._audioCtx.currentTime = 8;
  engine.pauseMusic();
  if (engine._el || engine._musicOffset !== 7) throw new Error('music pause did not preserve position');
  engine.resumeMusic();
  if (!engine._el || sources.length !== 2 || sources[1].offset !== 7) throw new Error('music did not resume at saved position');
  engine.playSfx('not-a-real-sfx');
  if (fakeAudioElementCreations !== before) throw new Error('audio engine created HTMLAudioElement');
  engine.pauseMusic();
});

await step('planner estimates replenishment odds without reading deck order', async () => {
  const { estimateRefillResources, hypergeometricChanceAtLeastOne } = await import('file://' + path.join(ROOT, 'js/game/ai_planner.js'));
  const chance = hypergeometricChanceAtLeastOne(4, 2, 2);
  if (Math.abs(chance - 5 / 6) > 1e-9) throw new Error(`wrong hypergeometric chance: ${chance}`);
  const refill = estimateRefillResources({
    unseenCards: [{ suit: 'spades' }, { suit: 'hearts' }, { suit: 'clubs' }],
    hiddenOpponentCards: 1, stockCount: 2, opponentDraws: 2,
    cpuCardsAfterAction: 5, handTarget: 6, trumpSuit: 'spades',
    faceUpTrumpAvailable: true, faceUpTrumpSuit: 'spades',
  });
  if (refill.cpuDraws !== 1 || refill.exposedTrumpDrawn !== 1 || refill.expectedTrumpDraws !== 1) {
    throw new Error('planner did not account for opponent-first refill and the exposed trump');
  }
});

await step('local opponent model learns only bounded per-match aggregate behavior', async () => {
  const { OpponentModel } = await import('file://' + path.join(ROOT, 'js/game/opponent_model.js'));
  OpponentModel.reset();
  const baseline = OpponentModel.pressureMultiplier('throwIn');
  for (let game = 0; game < 4; game++) {
    for (let i = 0; i < 12; i++) {
      OpponentModel.observe({ actor: 'player', action: i < 10 ? 'dump' : 'pass', phase: 'A_DUMP', translateMode: false });
    }
    if (OpponentModel.pressureMultiplier('throwIn') !== 1) throw new Error('one match changed the expert policy prematurely');
    OpponentModel.finishGame();
  }
  const adapted = OpponentModel.pressureMultiplier('throwIn');
  const stored = JSON.parse(localStorage.getItem('fool_opponent_model_v2'));
  if (baseline !== 1 || adapted <= baseline || adapted > 1.1 || stored.moves || stored.cards || stored.throwIn.samples !== 4) {
    throw new Error('behavior profile did not remain bounded, aggregate-only and local');
  }
  OpponentModel.reset();
});

await step('expert AI counts public discards and does not peek at hidden cards', async () => {
  const { AI } = await import('file://' + path.join(ROOT, 'js/game/ai.js'));
  const { RANKS_36, RANKS_52, SUITS } = await import('file://' + path.join(ROOT, 'js/game/constants.js'));
  const makeCard = (rank, suit) => ({ data: { rank, suit } });

  const openingSession = {
    deckSize: 36, trump: 'hearts', trumpCard: null, discardPile: [], translateMode: false,
    round: { phase: 'A_START', anyBeaten: false, table: [] },
    app: { accordionCpu: { cards: [makeCard('J', 'hearts'), makeCard('6', 'spades'), makeCard('7', 'diamonds'), makeCard('8', 'spades')] },
      accordionPlayer: { cards: Array.from({ length: 6 }, () => makeCard('9', 'clubs')) } },
    _totalRemaining: () => 24, _defenderHandSize: () => 4,
  };
  const openingAI = new AI(openingSession, { level: 3 });
  const scarceTrumpCost = openingAI._cardResourceCost(openingSession.app.accordionCpu.cards[0]);
  openingSession.app.accordionCpu.cards.push(makeCard('9', 'hearts'), makeCard('10', 'hearts'));
  const plentifulTrumpCost = openingAI._cardResourceCost(openingSession.app.accordionCpu.cards[0]);
  if (scarceTrumpCost <= plentifulTrumpCost) throw new Error('expert did not value its scarce trump more highly');

  openingSession.app.accordionCpu.cards = [makeCard('K', 'diamonds'), makeCard('6', 'spades'), makeCard('7', 'diamonds'), makeCard('8', 'spades')];
  openingAI._opponentCanBeatProbability = () => 0.5;
  openingAI._opponentCanAddProbability = () => 0;
  openingAI._opponentCanTranslateProbability = () => 0;
  if (openingAI._decideAttackFirst().card.data.rank !== '6') {
    throw new Error('expert opened with a king over a low card when pressure odds were equal');
  }

  const aceGroupSession = {
    deckSize: 36, trump: 'spades', trumpCard: null, trumpTaken: true, discardPile: [], translateMode: false,
    round: { phase: 'A_START', attack: 'cpu', anyBeaten: false, table: [] },
    app: { accordionCpu: { cards: [makeCard('A', 'diamonds'), makeCard('A', 'hearts'), makeCard('A', 'clubs'), makeCard('8', 'clubs')] },
      accordionPlayer: { cards: [makeCard('A', 'spades'), makeCard('Q', 'clubs')] } },
    _totalRemaining: () => 0, _defenderHandSize: () => 2,
  };
  const aceGroupAI = new AI(aceGroupSession, { level: 3 });
  aceGroupAI._getUnseenCards = () => [{ rank: 'A', suit: 'spades' }, { rank: 'Q', suit: 'clubs' }];
  if (aceGroupAI._decideAttackFirst().card.data.rank !== 'A') {
    throw new Error('expert hoarded a three-ace group instead of applying endgame throw-in pressure');
  }

  const trumpAceSession = {
    deckSize: 36, trump: 'hearts', trumpCard: null, trumpTaken: true, discardPile: [], translateMode: false,
    round: { phase: 'A_START', attack: 'cpu', anyBeaten: false, table: [] },
    app: { accordionCpu: { cards: [makeCard('A', 'hearts'), makeCard('J', 'hearts'), makeCard('Q', 'hearts'), makeCard('7', 'diamonds')] },
      accordionPlayer: { cards: [makeCard('K', 'hearts'), makeCard('J', 'clubs')] } },
    _totalRemaining: () => 0, _defenderHandSize: () => 2,
  };
  const trumpAceAI = new AI(trumpAceSession, { level: 3 });
  trumpAceAI._getUnseenCards = () => [{ rank: 'K', suit: 'hearts' }, { rank: 'J', suit: 'clubs' }];
  const trumpAceLead = trumpAceAI._decideAttackFirst();
  if (trumpAceLead.card.data.rank !== 'A' || trumpAceLead.card.data.suit !== 'hearts') {
    throw new Error('expert hoarded an unbeatable trump ace against a short endgame hand');
  }

  const all36 = SUITS.flatMap(suit => RANKS_36.map(rank => ({ rank, suit })));
  const target = makeCard('K', 'clubs');
  const onlyPossibleBeater = makeCard('A', 'clubs');
  const knownDiscard = all36
    .filter(c => !(c.rank === 'K' && c.suit === 'clubs') && !(c.rank === 'A' && c.suit === 'clubs'))
    .map(c => makeCard(c.rank, c.suit));
  const session = {
    deckSize: 36, trump: 'hearts', trumpCard: null, discardPile: knownDiscard,
    round: { table: [{ atk: target, def: null }] },
    app: { accordionCpu: { cards: [] }, accordionPlayer: { cards: [onlyPossibleBeater] } },
    _totalRemaining: () => 0, _defenderHandSize: () => 0,
  };
  const expert = new AI(session, { level: 3 });
  if (expert._getUnseenCards().length !== 1 || expert._opponentCanBeatProbability(target) !== 1 || expert._isCardUnbeatable(target)) {
    throw new Error('AI did not infer the one possible beater from public card knowledge');
  }
  session.discardPile.push(onlyPossibleBeater);
  session.app.accordionPlayer.cards = [];
  if (expert._getUnseenCards().length !== 0 || !expert._isCardUnbeatable(target)) {
    throw new Error('AI failed to recognize a card as unbeatable after all beaters were publicly discarded');
  }
  session.deckSize = 52;
  session.round.table = [];
  session.discardPile = [];
  if (expert._getUnseenCards().length !== RANKS_52.length * SUITS.length) throw new Error('52-card unseen-card set is incomplete');

  const knownPlayerCard = makeCard('K', 'diamonds');
  const ledgerSession = {
    deckSize: 36, trump: 'hearts', trumpCard: null, discardPile: [], translateMode: false,
    publiclyKnownPlayerCards: new Set(['Kdiamonds']),
    round: { phase: 'D_ACT', anyBeaten: false, table: [] },
    app: { accordionCpu: { cards: [] }, accordionPlayer: { cards: [knownPlayerCard, makeCard('Q', 'clubs')] } },
    _totalRemaining: () => 12, _defenderHandSize: () => 2,
  };
  const ledgerAI = new AI(ledgerSession, { level: 3 });
  if (ledgerAI._getUnseenCards().some(card => card.rank === 'K' && card.suit === 'diamonds') ||
      ledgerAI._probabilityOpponentHas(card => card.rank === 'K' && card.suit === 'diamonds') !== 1) {
    throw new Error('expert forgot a publicly revealed card while the opponent holds it');
  }

  const defenseSession = {
    deckSize: 36, trump: 'hearts', trumpCard: null, discardPile: [], translateMode: false,
    round: { phase: 'D_ACT', anyBeaten: false, table: [{ atk: makeCard('6', 'clubs'), def: null }] },
    app: { accordionCpu: { cards: [makeCard('7', 'clubs')] }, accordionPlayer: { cards: Array.from({ length: 5 }, () => makeCard('9', 'diamonds')) } },
    _totalRemaining: () => 12, _defenderHandSize: () => 1,
  };
  if (new AI(defenseSession, { level: 3 })._decideDefense().type !== 'defense') {
    throw new Error('expert unnecessarily took a single attack despite a cheap legal defense');
  }
  if (new AI(defenseSession, { level: 1 })._decideDefense().type !== 'defense' ||
      new AI(defenseSession, { level: 2 })._decideDefense().type !== 'defense') {
    throw new Error('basic AI levels should reliably use an immediate legal defense');
  }

  // Lower difficulties know the public trump; only Normal sees the live table,
  // while only Expert tracks prior discards and revealed cards in hand.
  const visibilitySession = { ...ledgerSession,
    trumpCard: makeCard('A', 'hearts'),
    round: { ...ledgerSession.round, table: [{ atk: makeCard('8', 'spades'), def: null }] },
    discardPile: [makeCard('Q', 'diamonds')],
  };
  const noviceSeen = new AI(visibilitySession, { level: 1 })._getSeenCards();
  const normalSeen = new AI(visibilitySession, { level: 2 })._getSeenCards();
  const expertSeen = new AI(visibilitySession, { level: 3 })._getSeenCards();
  if (!noviceSeen.has('Ahearts') || noviceSeen.has('8spades') ||
      !normalSeen.has('Ahearts') || !normalSeen.has('8spades') || normalSeen.has('Qdiamonds') ||
      !expertSeen.has('Qdiamonds')) {
    throw new Error('AI difficulty levels do not respect their intended card-visibility limits');
  }

  const novicePairSession = {
    deckSize: 36, trump: 'hearts', trumpCard: null, discardPile: [], translateMode: false,
    round: { phase: 'A_START', table: [] },
    app: { accordionCpu: { cards: [makeCard('6', 'clubs'), makeCard('8', 'clubs'), makeCard('8', 'diamonds')] },
      accordionPlayer: { cards: Array.from({ length: 5 }, () => makeCard('9', 'spades')) } },
    _totalRemaining: () => 18, _defenderHandSize: () => 5,
  };
  if (new AI(novicePairSession, { level: 1 }).decide().card.data.rank !== '8') {
    throw new Error('novice should use the simple visible pair pattern instead of strategic scoring');
  }
  novicePairSession.round = { phase: 'D_ACT', anyBeaten: false, table: [{ atk: makeCard('7', 'clubs'), def: null }] };
  novicePairSession.translateMode = true;
  novicePairSession.app.accordionCpu.cards = [makeCard('7', 'diamonds'), makeCard('6', 'hearts')];
  if (new AI(novicePairSession, { level: 1 }).decide().type !== 'translate') {
    throw new Error('novice should take an immediate legal transfer instead of long-range planning');
  }

  // In an empty-stock endgame, using the last CPU card to finish a legal
  // defense wins immediately; resource preservation must not override mate.
  defenseSession.round.table = [{ atk: makeCard('6', 'clubs'), def: null }];
  defenseSession.app.accordionCpu.cards = [makeCard('7', 'clubs')];
  defenseSession.app.accordionPlayer.cards = [makeCard('9', 'diamonds')];
  defenseSession._totalRemaining = () => 0;
  if (new AI(defenseSession, { level: 3 })._decideDefense().type !== 'defense') {
    throw new Error('expert missed a forced endgame finish by defending with its last card');
  }

  defenseSession.round.table.push({ atk: makeCard('6', 'diamonds'), def: null });
  defenseSession.app.accordionCpu.cards = [makeCard('7', 'clubs'), makeCard('7', 'diamonds')];
  defenseSession._totalRemaining = () => 0;
  defenseSession._opponentCanAddProbability = () => 0;
  if (new AI(defenseSession, { level: 3 })._decideDefense().type !== 'defense') {
    throw new Error('expert failed to defend a legal endgame table with low follow-up risk');
  }

  // With no stock, known matching ranks make an immediate take better than
  // spending a trump on a defense likely to be extended into a forced take.
  defenseSession.round.table = [{ atk: makeCard('K', 'clubs'), def: null }];
  defenseSession.app.accordionCpu.cards = [makeCard('7', 'diamonds')];
  defenseSession.app.accordionPlayer.cards = [makeCard('K', 'hearts'), makeCard('K', 'diamonds'), makeCard('7', 'hearts')];
  defenseSession._opponentCanAddProbability = () => 1;
  if (new AI(defenseSession, { level: 3 })._decideDefense().type !== 'take') {
    throw new Error('expert spent its last-stock trump despite a certain dangerous throw-in');
  }

  // Unlike a genuinely uncovered throw-in, a matching card is not a danger
  // when the CPU has another card that can beat it. This reproduces the ace
  // endgame pattern from the latest move log.
  defenseSession.trump = 'clubs';
  defenseSession.round.table = [{ atk: makeCard('8', 'clubs'), def: null }];
  defenseSession.app.accordionCpu.cards = [makeCard('A', 'clubs'), makeCard('7', 'clubs')];
  defenseSession.app.accordionPlayer.cards = [makeCard('A', 'hearts')];
  defenseSession._getUnseenCards = () => [{ rank: 'A', suit: 'hearts' }];
  defenseSession._opponentCanAddProbability = undefined;
  if (new AI(defenseSession, { level: 3 })._decideDefense().type !== 'defense') {
    throw new Error('expert took instead of covering a throw-in it could also beat with its remaining trump');
  }

  // Exact empty-stock inference also recognizes a line that covers multiple
  // available throw-ins with distinct remaining beaters.
  defenseSession.trump = 'clubs';
  defenseSession.round.table = [{ atk: makeCard('9', 'diamonds'), def: null }];
  defenseSession.app.accordionCpu.cards = [makeCard('A', 'clubs'), makeCard('7', 'clubs'), makeCard('8', 'clubs')];
  defenseSession.app.accordionPlayer.cards = [makeCard('A', 'hearts'), makeCard('9', 'clubs')];
  defenseSession._getUnseenCards = () => [{ rank: 'A', suit: 'hearts' }, { rank: '9', suit: 'clubs' }];
  const sequenceAI = new AI(defenseSession, { level: 3 });
  if (sequenceAI._decideDefense().type !== 'defense') {
    throw new Error('expert failed to plan a fully coverable endgame throw-in sequence');
  }
  // When the expert already has far more cards than the player at empty stock,
  // avoiding high-trump expenditure must not override the race to shed cards.
  defenseSession.trump = 'spades';
  defenseSession.round.table = [
    { atk: makeCard('9', 'spades'), def: null },
    { atk: makeCard('9', 'clubs'), def: null },
    { atk: makeCard('9', 'diamonds'), def: null },
  ];
  defenseSession.app.accordionCpu.cards = [
    makeCard('A', 'spades'), makeCard('K', 'spades'), makeCard('Q', 'spades'),
    makeCard('A', 'diamonds'), makeCard('Q', 'hearts'), makeCard('K', 'diamonds'),
    makeCard('9', 'clubs'), makeCard('7', 'hearts'), makeCard('Q', 'diamonds'), makeCard('10', 'clubs'),
  ];
  defenseSession.app.accordionPlayer.cards = [makeCard('A', 'hearts'), makeCard('7', 'spades'), makeCard('10', 'spades'), makeCard('J', 'spades')];
  defenseSession._getUnseenCards = () => defenseSession.app.accordionPlayer.cards.map(card => card.data);
  if (new AI(defenseSession, { level: 3 })._decideDefense().type !== 'defense') {
    throw new Error('expert preserved trumps and took a multi-card attack despite a large hand-count disadvantage');
  }

  defenseSession._getUnseenCards = undefined;
  defenseSession.trump = 'hearts';

  defenseSession._opponentCanAddProbability = undefined;
  defenseSession.round.table = [{ atk: makeCard('K', 'clubs'), def: null }];
  defenseSession.app.accordionCpu.cards = [makeCard('7', 'hearts')];
  defenseSession._totalRemaining = () => 8;
  if (new AI(defenseSession, { level: 3 })._decideDefense().type !== 'defense') {
    throw new Error('expert took a single beatable attack instead of defending with one trump');
  }

  // A rank group can make taking better than spending a valuable trump.
  defenseSession.round.table = [{ atk: makeCard('K', 'clubs'), def: null }];
  defenseSession.app.accordionCpu.cards = [makeCard('K', 'diamonds'), makeCard('K', 'spades'), makeCard('A', 'hearts')];
  defenseSession._totalRemaining = () => 12;
  if (new AI(defenseSession, { level: 3 })._decideDefense().type !== 'take') {
    throw new Error('expert spent a trump instead of collecting a matching third king');
  }

  // The expert can transfer a trump ace with a non-trump ace in the endgame:
  // the attacker cannot cover the trump ace, so the transfer creates pressure.
  defenseSession.translateMode = true;
  defenseSession.round.anyBeaten = false;
  defenseSession.round.table = [{ atk: makeCard('A', 'hearts'), def: null }];
  defenseSession.app.accordionCpu.cards = [makeCard('A', 'clubs'), makeCard('7', 'clubs'), makeCard('8', 'diamonds')];
  defenseSession.app.accordionPlayer.cards = [makeCard('K', 'clubs'), makeCard('Q', 'clubs')];
  defenseSession._totalRemaining = () => 0;
  const aceTransfer = new AI(defenseSession, { level: 3 })._decideDefense();
  if (aceTransfer.type !== 'translate' || aceTransfer.card.data.rank !== 'A' || aceTransfer.card.data.suit === 'hearts') {
    throw new Error('expert did not transfer a trump ace with a non-trump ace under endgame pressure');
  }


  const addSession = {
    deckSize: 36, trump: 'hearts', trumpCard: null, discardPile: [], translateMode: false,
    round: { phase: 'A_ADD', table: [{ atk: makeCard('6', 'spades'), def: null }] },
    app: { accordionCpu: { cards: [makeCard('6', 'clubs'), makeCard('6', 'diamonds'), makeCard('7', 'spades')] }, accordionPlayer: { cards: Array.from({ length: 5 }, () => makeCard('9', 'diamonds')) } },
    _totalRemaining: () => 24, _defenderHandSize: () => 5,
  };
  const tacticalExpert = new AI(addSession, { level: 3 });
  tacticalExpert._opponentCanBeatProbability = card => card.data.suit === 'diamonds' ? 0.3 : 0.9;
  const pressureDecision = tacticalExpert._decideAdd();
  if (tacticalExpert._expertTactic() !== 'tactical' || pressureDecision.card?.data.suit !== 'diamonds') {
    throw new Error(`expert did not choose the harder-to-beat pressure card: ${tacticalExpert._expertTactic()} ${JSON.stringify(pressureDecision)}`);
  }
  addSession.app.accordionCpu.cards.push(...Array.from({ length: 6 }, (_, i) => makeCard(String(7 + i), 'clubs')));
  tacticalExpert._opponentCanBeatProbability = () => 0.9;
  if (tacticalExpert._expertTactic() !== 'conserve' || tacticalExpert._decideAdd().type !== 'pass') {
    throw new Error('expert did not switch to a conserving tactic while holding a large lead in cards');
  }
  addSession.app.accordionCpu.cards = Array.from({ length: 6 }, (_, i) => makeCard(String(6 + i), 'clubs'));
  addSession._totalRemaining = () => 19;
  if (tacticalExpert._expertTactic() !== 'tactical') throw new Error('expert entered endgame posture before half the stock was used');
  addSession._totalRemaining = () => 18;
  if (tacticalExpert._expertTactic() !== 'endgame') throw new Error('expert did not prepare for the endgame at half-stock');
  addSession._totalRemaining = () => 24;

  addSession.app.accordionPlayer.cards = [makeCard('9', 'diamonds'), makeCard('10', 'diamonds')];
  if (tacticalExpert._expertTactic() !== 'press' || tacticalExpert._decideAdd().type !== 'attack') {
    throw new Error('expert did not press when opponent was nearly out of cards');
  }

  const transferSession = {
    deckSize: 36, trump: 'hearts', trumpCard: null, discardPile: [], translateMode: true,
    round: { phase: 'A_START', table: [] },
    app: { accordionCpu: { cards: [makeCard('6', 'clubs'), makeCard('7', 'diamonds'), makeCard('8', 'spades')] },
      accordionPlayer: { cards: Array.from({ length: 5 }, () => makeCard('9', 'diamonds')) } },
    _totalRemaining: () => 12, _defenderHandSize: () => 5,
  };
  const kingCards = all36.filter(card => card.rank === 'K');
  const transferKnownDiscard = all36
    .filter(card => card.rank !== 'K' && !(card.rank === '6' && card.suit === 'clubs') && !(card.rank === '7' && card.suit === 'clubs'))
    .map(card => makeCard(card.rank, card.suit));
  const rankedTransferSession = {
    deckSize: 36, trump: 'hearts', trumpCard: null, discardPile: transferKnownDiscard, translateMode: true,
    round: { phase: 'A_START', table: [] },
    app: { accordionCpu: { cards: [makeCard('K', 'clubs'), makeCard('6', 'clubs'), makeCard('7', 'clubs')] },
      accordionPlayer: { cards: [makeCard('K', 'diamonds'), makeCard('K', 'hearts')] } },
    _totalRemaining: () => 0, _defenderHandSize: () => 2,
  };
  const translateCount = new AI(rankedTransferSession, { level: 3 });
  if (kingCards.length !== 4 || translateCount._opponentCanTranslateProbability(rankedTransferSession.app.accordionCpu.cards[0]) !== 1) {
    throw new Error('expert did not estimate a player translation from unseen public card counts');
  }
  rankedTransferSession.app.accordionCpu.cards.pop();
  if (translateCount._opponentCanTranslateProbability(rankedTransferSession.app.accordionCpu.cards[0]) !== 0) {
    throw new Error('expert considered a transfer legal without enough cards to defend it');
  }

  const transferAware = new AI(transferSession, { level: 3 });
  transferAware._opponentCanBeatProbability = () => 0.5;
  transferAware._opponentCanTranslateProbability = card => card.data.rank === '6' ? 0.9 : 0;
  if (transferAware.decide().card.data.rank === '6') {
    throw new Error('expert ignored the public-information risk of a player transfer');
  }

  const resourceSession = {
    deckSize: 36, trump: 'hearts', trumpCard: null, discardPile: [], translateMode: false,
    round: { phase: 'A_START', table: [] },
    app: { accordionCpu: { cards: [makeCard('A', 'clubs'), makeCard('7', 'clubs'), makeCard('8', 'diamonds')] },
      accordionPlayer: { cards: Array.from({ length: 6 }, () => makeCard('9', 'spades')) } },
    _totalRemaining: () => 20, _defenderHandSize: () => 6,
  };
  const resourceExpert = new AI(resourceSession, { level: 3 });
  resourceExpert._opponentCanBeatProbability = () => 0.5;
  if (resourceExpert.decide().card.data.rank === 'A') throw new Error('expert led with an ace despite cheaper non-ace cards');
  resourceSession.round.phase = 'A_DUMP';
  resourceSession.round.table = [{ atk: makeCard('A', 'spades'), def: null }, { atk: makeCard('7', 'diamonds'), def: null }];
  resourceSession.app.accordionCpu.cards = [makeCard('A', 'clubs'), makeCard('A', 'diamonds'), makeCard('7', 'clubs')];
  if (resourceExpert.decide().card.data.rank !== '7') throw new Error('expert dumped an ace instead of a low matching card');
  resourceSession.app.accordionCpu.cards = [makeCard('A', 'clubs'), makeCard('A', 'diamonds')];
  resourceSession.round.dumpLimit = 4;
  resourceSession.round.table.push({ atk: makeCard('A', 'clubs'), def: null }, { atk: makeCard('7', 'clubs'), def: null });
  if (resourceExpert.decide().type !== 'done') throw new Error('expert threw beyond defender hand capacity after taking');
});

await step('taking freezes only unused dump slots after already played attacks', async () => {
  const { GameSession } = await import('file://' + path.join(ROOT, 'js/game/game_session.js'));
  const session = Object.create(GameSession.prototype);
  session.round = { attack: 'player', phase: 'D_ACT', move: 'cpu', table: [
    { atk: {}, def: {} }, { atk: {}, def: {} }, { atk: {}, def: {} },
  ] };
  session.app = { accordionPlayer: { cards: [{}] }, accordionCpu: { cards: [{}, {}, {}] } };
  session._recordDevMove = () => {};
  session._jokerFrame = () => {};
  session._updateButton = () => {};
  session._updateAIMessage = () => {};
  session._updateHandOverlays = () => {};
  session._scheduleCpu = () => {};
  session._defenderTake('cpu');
  if (session.round.phase !== 'A_DUMP' || session.round.dumpLimit !== 6) {
    throw new Error(`expected frozen capacity 6 (3 covered slots + 3 cards still held), got ${session.round.dumpLimit}`);
  }

  const testCard = (rank, suit) => ({ data: { rank, suit } });
  session.round = { attack: 'player', phase: 'D_ACT', move: 'cpu', table: [
    { atk: testCard('J', 'hearts'), def: null },
  ] };
  session.app = { accordionPlayer: { cards: [testCard('J', 'clubs')] }, accordionCpu: { cards: [testCard('6', 'spades')] } };
  session._defenderTake('cpu');
  if (session.round.phase !== 'A_DUMP' || session.round.dumpLimit !== 1) {
    throw new Error(`one card on table plus one card in hand must allow no extra throw-ins; got capacity ${session.round.dumpLimit}`);
  }
  if (session._getCardLegalSlots(testCard('J', 'clubs')).some(slot => slot.kind === 'atk')) {
    throw new Error('player was allowed to add a second attack after defender with one card took');
  }
});

await step('expert pogons require the opponent to be unable to cover the entire stack; throw-ins use remaining defense capacity', async () => {
  const { GameSession } = await import('file://' + path.join(ROOT, 'js/game/game_session.js'));
  const session = Object.create(GameSession.prototype);
  session.trump = 'hearts';
  const card = (rank, suit) => ({ data: { rank, suit } });
  if (!session._opponentCanCoverAll([card('K', 'clubs'), card('A', 'hearts')], [card('7', 'clubs'), card('8', 'clubs')])) {
    throw new Error('distinct beaters should cover both attacks');
  }
  if (session._opponentCanCoverAll([card('K', 'clubs')], [card('7', 'clubs'), card('8', 'clubs')])) {
    throw new Error('one card cannot cover two pogon cards');
  }
  session.round = { move: 'player', phase: 'A_ADD', table: [
    { atk: card('7', 'clubs'), def: card('8', 'clubs') },
    { atk: card('9', 'spades'), def: card('10', 'spades') },
    { atk: card('J', 'diamonds'), def: card('Q', 'diamonds') },
  ] };
  session._defenderHandSize = () => 2;
  const slots = session._getCardLegalSlots(card('7', 'hearts'));
  if (!slots.some(slot => slot.kind === 'atk')) throw new Error('failed to allow the two remaining potential covers as throw-ins');
  session.round.phase = 'A_DUMP';
  session.round.table = [
    { atk: card('7', 'diamonds'), def: card('8', 'diamonds') },
    { atk: card('6', 'clubs'), def: card('K', 'clubs') },
    { atk: card('6', 'hearts'), def: card('A', 'hearts') },
  ];
  session._defenderHandSize = () => 3;
  session.round.dumpLimit = 6;
  for (const extra of [card('7', 'hearts'), card('6', 'spades'), card('K', 'diamonds')]) {
    const legal = session._getCardLegalSlots(extra);
    if (!legal.some(slot => slot.kind === 'atk')) throw new Error('dumping should allow as many as three remaining-hand covers');
    session.round.table.push({ atk: extra, def: null });
  }
  if (session._getCardLegalSlots(card('7', 'clubs')).some(slot => slot.kind === 'atk')) {
    throw new Error('dumping exceeded defender remaining hand capacity');
  }
  session.round.table = [
    { atk: card('7', 'diamonds'), def: card('8', 'diamonds') },
    { atk: card('6', 'clubs'), def: card('K', 'clubs') },
    { atk: card('6', 'hearts'), def: card('A', 'hearts') },
  ];
  session._defenderHandSize = () => 1;
  session.round.dumpLimit = 4;
  if (!session._getCardLegalSlots(card('7', 'spades')).some(slot => slot.kind === 'atk')) throw new Error('one remaining defender card should allow one dump');
  session.round.table.push({ atk: card('7', 'spades'), def: null });
  if (session._getCardLegalSlots(card('7', 'clubs')).some(slot => slot.kind === 'atk')) throw new Error('dump capacity must stop after one extra attack');
  session.round.table = Array.from({ length: 5 }, (_, i) => ({ atk: card('7', ['diamonds', 'clubs', 'hearts', 'spades', 'diamonds'][i]), def: card('8', ['diamonds', 'clubs', 'hearts', 'spades', 'diamonds'][i]) }));
  session._defenderHandSize = () => 4;
  session.round.dumpLimit = 6;
  if (!session._getCardLegalSlots(card('7', 'clubs')).some(slot => slot.kind === 'atk')) throw new Error('empty sixth table slot should remain available');
  session.round.table.push({ atk: card('7', 'clubs'), def: null });
  if (session._getCardLegalSlots(card('7', 'hearts')).some(slot => slot.kind === 'atk')) throw new Error('six-card table cap was not enforced');
});

await step('left-handed setting mirrors only side stations; table and hands remain in place', async () => {
  const { GameSettings } = await import('file://' + path.join(ROOT, 'js/game/settings.js'));
  const { SceneLayout } = await import('file://' + path.join(ROOT, 'js/game/scene_layout.js'));
  const makeRegistry = () => {
    const values = new Map();
    return { values, tryGet: name => values.get(name) || null, set: (name, x, y, angle) => {
      const marker = { name, x, y, angle }; values.set(name, marker); return marker;
    } };
  };
  const scene = { width: 1200, height: 700 };
  const right = makeRegistry();
  GameSettings.handedness = 'right';
  SceneLayout.setPreset('desktop');
  SceneLayout.apply(right, scene);
  const left = makeRegistry();
  GameSettings.handedness = 'left';
  SceneLayout.apply(left, scene);
  if (Math.abs(right.values.get('deck').x + left.values.get('deck').x - 1) > 1e-9
      || Math.abs(right.values.get('discard').x + left.values.get('discard').x - 1) > 1e-9
      || left.values.get('trump').angle !== -right.values.get('trump').angle
      || left.values.get('table_atk_0').x !== right.values.get('table_atk_0').x
      || left.values.get('table_def_0').angle !== right.values.get('table_def_0').angle
      || left.values.get('acc_player_L').x !== right.values.get('acc_player_L').x) {
    throw new Error('left-handed anchors were not mirrored across the table');
  }
  const { uiScale } = await import('file://' + path.join(ROOT, 'js/ui/ui_scale.js'));
  const wasMobile = uiScale.isMobile;
  uiScale.isMobile = true;
  SceneLayout.setPreset('mobile');
  const mobileRight = makeRegistry();
  GameSettings.handedness = 'right';
  SceneLayout.apply(mobileRight, scene);
  const mobileLeft = makeRegistry();
  GameSettings.handedness = 'left';
  SceneLayout.apply(mobileLeft, scene);
  if (!(mobileLeft.values.get('table_atk_0').x > mobileRight.values.get('table_atk_0').x)
      || !(mobileLeft.values.get('acc_player_L').x > mobileRight.values.get('acc_player_L').x)
      || !(mobileLeft.values.get('deck').x > mobileRight.values.get('deck').x)) {
    throw new Error('mobile left-handed offsets did not reverse the default leftward adjustments');
  }
  uiScale.isMobile = wasMobile;
  SceneLayout.setPreset(wasMobile ? 'mobile' : 'desktop');
  const [ru, en, tr] = await Promise.all(['ru', 'en', 'tr'].map(async lang => {
    const module = await import('file://' + path.join(ROOT, `js/i18n/${lang}.js`));
    return lang === 'ru' ? module.RU : lang === 'en' ? module.EN : module.TR;
  }));
  for (const dict of [ru, en, tr]) {
    if (!dict['settings.handedness'] || !dict['settings.leftHanded'] || !dict['settings.rightHanded']) {
      throw new Error('handedness preference is not translated in RU/EN/TR');
    }
  }
  GameSettings.handedness = 'right';
});

await step('mobile trump-suit icon stays inset from the correct scene edge in both hand layouts', async () => {
  const { GameSession } = await import('file://' + path.join(ROOT, 'js/game/game_session.js'));
  const { GameSettings } = await import('file://' + path.join(ROOT, 'js/game/settings.js'));
  const { uiScale } = await import('file://' + path.join(ROOT, 'js/ui/ui_scale.js'));
  const { REAL } = await import('file://' + path.join(ROOT, 'js/game/constants.js'));
  const session = Object.create(GameSession.prototype);
  const previousMobile = uiScale.isMobile;
  const previousHand = GameSettings.handedness;
  uiScale.isMobile = true;
  session.trumpSuitEl = { style: {} };
  session.trumpTaken = false;
  session.scene = { width: 800, height: 450, resolve: () => ({ x: 15, y: 200 }) };
  session.app = { sceneEl: { getBoundingClientRect: () => ({ left: 120, top: 40, width: 800, height: 450 }) } };
  session.markers = { get: () => ({ x: 0.2, y: 0.5, angle: 90 }) };
  GameSettings.handedness = 'right';
  session._updateTrumpSuitIconPosition();
  const rightLeft = parseFloat(session.trumpSuitEl.style.left);
  GameSettings.handedness = 'left';
  session._updateTrumpSuitIconPosition();
  const leftLeft = parseFloat(session.trumpSuitEl.style.left);
  const iconWidth = parseFloat(session.trumpSuitEl.style.width);
  const pad = Math.round(4 * uiScale.scale);
  const expectedTop = 200 - REAL.w / 2 - Math.round(38 * uiScale.scale) - iconWidth;
  if (rightLeft !== pad || leftLeft !== 800 - iconWidth - pad
      || parseFloat(session.trumpSuitEl.style.top) !== expectedTop) {
    throw new Error(`icon not anchored to scene edges: right=${rightLeft}, left=${leftLeft}`);
  }
  uiScale.isMobile = previousMobile;
  GameSettings.handedness = previousHand;
});

await step('action button and Joker show the correct round/result notices', async () => {
  const { GameSession } = await import('file://' + path.join(ROOT, 'js/game/game_session.js'));
  const session = Object.create(GameSession.prototype);
  session.actionBtn = { textContent: '', disabled: false, dataset: {} };
  session._victoryPending = false;
  session._gameOverPending = false;
  session._busy = true;
  session._kbdFocusOnButton = false;
  session._actionButtonNotice = { key: 'game.btn.beaten', state: 'info' };
  session._aiMessageOverride = 'victory';
  session.round = { phase: 'A_ADD', move: 'player' };
  session._updateButton();
  if (session.actionBtn.textContent !== 'БИТО' || !session.actionBtn.disabled || session.actionBtn.dataset.state !== 'info') {
    throw new Error('beaten notice was not shown as disabled info');
  }
  session.aiMessageEl = { textContent: '' };
  session._updateAIMessage();
  if (session.aiMessageEl.textContent !== 'Я победил!') throw new Error('Joker did not announce its match win');
});

await step('busy table-clear animation immediately marks the player button as unavailable', async () => {
  const { GameSession } = await import('file://' + path.join(ROOT, 'js/game/game_session.js'));
  const session = Object.create(GameSession.prototype);
  session.actionBtn = { textContent: '', disabled: false, dataset: {} };
  session._victoryPending = false;
  session._gameOverPending = false;
  session._busy = true;
  session._kbdFocusOnButton = false;
  session.round = { phase: 'A_ADD', move: 'player' };
  session._updateButton();
  if (!session.actionBtn.disabled || session.actionBtn.dataset.state !== 'wait') {
    throw new Error('action button stayed visually actionable during card clearing');
  }
});

await step('dev move logger captures player and AI context without affecting game logic', async () => {
  const { GameSession } = await import('file://' + path.join(ROOT, 'js/game/game_session.js'));
  const session = Object.create(GameSession.prototype);
  const card = { data: { rank: 'A', suit: 'clubs' } };
  session.devMoveLog = { startedAt: new Date().toISOString(), moves: [] };
  session.round = { n: 3, phase: 'A_START', attack: 'player', table: [{ atk: card, def: null }] };
  session.trump = 'hearts';
  session.app = { accordionPlayer: { cards: [card] }, accordionCpu: { cards: [] } };
  session._totalRemaining = () => 8;
  session._recordDevMove('attack', 'player', card, { dumpMode: false });
  const entry = session.devMoveLog.moves[0];
  if (entry.card !== 'Aclubs' || entry.actor !== 'player' || entry.round !== 3 || entry.stock !== 8
      || entry.hands.player[0] !== 'Aclubs' || entry.table[0].atk !== 'Aclubs') {
    throw new Error('dev move log omitted core move/context fields');
  }
});

await step('hand card hit-test takes priority over overlapping action button', async () => {
  const { GameSession } = await import('file://' + path.join(ROOT, 'js/game/game_session.js'));
  const session = Object.create(GameSession.prototype);
  const card = {};
  let actionClicks = 0;
  let selected = null;
  session.ready = true;
  session._paused = false;
  session._gameOverPending = false;
  session._busy = false;
  session.round = { move: 'player', phase: 'A_DUMP' };
  session.selectedCard = null;
  session.blockedCards = new Set();
  session._kbdFocusOnButton = false;
  session.actionBtn = { style: { display: 'block' }, getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 100 }) };
  session.app = { sceneEl: { getBoundingClientRect: () => ({ left: 0, top: 0 }) } };
  session._handCardAt = () => card;
  session._deselect = () => {};
  session._selectCard = (picked) => { selected = picked; };
  session._onActionButtonClick = () => { actionClicks++; };
  session._hitSlotUI = () => null;
  session.handleClick(50, 50);
  if (selected !== card || actionClicks !== 0) throw new Error('overlapping tap activated action button instead of card');

  // A hand card also outranks a table slot under its rotated/exposed corner.
  let slotClicks = 0;
  session.selectedCard = {};
  session._hitSlotUI = () => ({ id: 'overlap' });
  session._confirmSlot = () => { slotClicks++; };
  session._handCardAt = () => card;
  selected = null;
  session.handleClick(50, 50);
  if (selected !== card || slotClicks !== 0 || actionClicks !== 0) {
    throw new Error('overlapping hand-card tap was intercepted by a slot or action control');
  }
  session.selectedCard = null;
  session._hitSlotUI = () => null;
  session._handCardAt = () => null;
  session.handleClick(50, 50);
  if (actionClicks !== 1) throw new Error('uncovered action button tap was not routed to action');
  const css = fs.readFileSync(path.join(ROOT, 'css/scene-base.css'), 'utf8');
  if (!/#action-btn\s*\{[^}]*pointer-events:\s*none/s.test(css)) throw new Error('action button still intercepts raw pointer events');

  const layoutSession = Object.create(GameSession.prototype);
  layoutSession.app = {
    sceneEl: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 600 }) },
    accordionPlayer: { cards: [{ x: 500, getBounds: () => ({ left: 460, right: 540, top: 500, bottom: 600 }) }] },
  };
  layoutSession.markers = { tryGet: () => ({ x: 0.7, y: 0.5 }) };
  layoutSession.actionBtn = { style: {} };
  layoutSession.aiMessageEl = { style: {} };
  layoutSession.joker = null;
  layoutSession._repositionActionButton();
  const fixedLeft = layoutSession.actionBtn.style.left;
  const fixedTop = layoutSession.actionBtn.style.top;
  layoutSession.app.accordionPlayer.cards = [{ x: 220, getBounds: () => ({ left: 180, right: 260, top: 300, bottom: 400 }) }];
  layoutSession._repositionActionButton();
  if (layoutSession.actionBtn.style.left !== fixedLeft || layoutSession.actionBtn.style.top !== fixedTop) {
    throw new Error('player action button moved when hand cards changed');
  }
  const { GameSettings } = await import('file://' + path.join(ROOT, 'js/game/settings.js'));
  const { uiScale } = await import('file://' + path.join(ROOT, 'js/ui/ui_scale.js'));
  const previousHandedness = GameSettings.handedness;
  const { SceneLayout } = await import('file://' + path.join(ROOT, 'js/game/scene_layout.js'));
  const previousFrameL = SceneLayout.config.frameL;
  const previousFrameR = SceneLayout.config.frameR;
  SceneLayout.config.frameL = 0.02;
  SceneLayout.config.frameR = 0.03;
  for (const handedness of ['right', 'left']) {
    GameSettings.handedness = handedness;
    layoutSession._repositionActionButton();
    const left = parseFloat(layoutSession.actionBtn.style.left);
    const expected = handedness === 'left' ? 20 : 1000 - 30 - parseFloat(layoutSession.actionBtn.style.width);
    if (left !== expected) throw new Error(`${handedness} action button no longer sits flush on its scene-side margin`);
  }
  GameSettings.handedness = previousHandedness;
  SceneLayout.config.frameL = previousFrameL;
  SceneLayout.config.frameR = previousFrameR;
  if (!/#action-btn\s*\{[^}]*z-index:\s*110/s.test(css)) throw new Error('action button z-index/layout unexpectedly changed');
  if (!/#hand-layer\s*\{[^}]*z-index:\s*120/s.test(css)) throw new Error('player hand layer must be above the action button');
});

await step('rewarded SDK callback opens and closes ad lifecycle in order', async () => {
  const { YandexSDK } = await import('file://' + path.join(ROOT, 'js/sdk/yandex_sdk.js'));
  const sdk = new YandexSDK();
  Object.defineProperty(sdk, 'isMock', { value: false });
  const events = [];
  sdk.sdk = { adv: { showRewardedVideo: ({ callbacks }) => {
    callbacks.onOpen();
    callbacks.onRewarded();
    callbacks.onClose();
  } } };
  await sdk.showRewarded({ onOpen: () => events.push('open'), onReward: () => events.push('reward'), onClose: () => events.push('close') });
  if (events.join(',') !== 'open,reward,close') throw new Error(`unexpected ad callbacks: ${events}`);
});

await step('achievement priority, exact pogon count and collector unlock', async () => {
  const progress = await import('file://' + path.join(ROOT, 'js/game/progress.js'));
  const banners = await import('file://' + path.join(ROOT, 'js/ui/achievement_banner.js'));
  const { AchievementManager, checkCollectorAchievement } = await import('file://' + path.join(ROOT, 'js/game/achievements.js'));
  const { ASSETS } = await import('file://' + path.join(ROOT, 'js/assets.js'));
  const original = JSON.parse(JSON.stringify(progress.Progress));
  try {
    if (banners.shouldPauseAchievementTimers()) throw new Error('achievement timer unexpectedly paused');
    const styleModal = document.createElement('div');
    styleModal.className = 'msg-overlay';
    document.body.appendChild(styleModal);
    if (!banners.shouldPauseAchievementTimers()) throw new Error('style-points modal did not pause the achievement timer');
    styleModal.remove();
    if (banners.shouldPauseAchievementTimers()) throw new Error('achievement timer remained paused after closing modal');
    progress.Progress.stats.wins = 1;
    progress.Progress.achievements = {};
    progress.Progress.pendingAchievementNotices = [];
    progress.queueAchievementNotices(['first_win', 'pogon_2']);
    const notices = progress.getPendingAchievementNotices();
    if (notices.join(',') !== 'first_win,pogon_2') throw new Error('match achievement notices were not persisted for menu replay');
    progress.acknowledgeAchievementNotices(notices);
    if (progress.getPendingAchievementNotices().length) throw new Error('displayed achievement notices were not acknowledged');
    const firstAndThree = AchievementManager.check({ winner: 'player', pogonsThrown: 3 });
    if (firstAndThree.join(',') !== 'first_win,pogon_3') throw new Error(`wrong achievement order: ${firstAndThree}`);
    const unlockPair = banners.createAchievementBannerGroup(firstAndThree);
    if (unlockPair.children.length !== 2 || unlockPair.children[1].style.animationDelay !== '500ms') {
      throw new Error('first-win and pogon unlocks are not shown as a delayed two-achievement sequence');
    }
    progress.queueAchievementNotices(firstAndThree);
    if (progress.getPendingAchievementNotices().join(',') !== 'first_win,pogon_3') {
      throw new Error('the complete achievement pair was not queued for menu replay');
    }
    for (const id of ['pogon_1', 'pogon_2', 'pogon_4']) {
      if (progress.isAchievementUnlocked(id)) throw new Error(`non-exact pogon achievement unlocked: ${id}`);
    }
    progress.Progress.purchases = Object.fromEntries([
      ['shirt', ASSETS.shirts], ['table', ASSETS.tables], ['decor', ASSETS.decorations], ['suits', Array(6)], ['design', Array(6)],
    ].map(([cat, items]) => [cat, items.map((_, i) => i)]));
    if (!checkCollectorAchievement() || !progress.isAchievementUnlocked('collector')) throw new Error('collector did not unlock at full collection');
  } finally {
    for (const key of Object.keys(progress.Progress)) delete progress.Progress[key];
    Object.assign(progress.Progress, original);
    progress.saveProgress();
  }
});
console.log('app создан:', !!app, '| меню в DOM:', !!document.querySelector('#main-menu, .mm-root, .menu'));

await step('menu statistics block accommodates all five rows', async () => {
  const { HudLayout } = await import('file://' + path.join(ROOT, 'js/ui/hud_layout.js'));
  const layout = new HudLayout({ getBoundingClientRect: () => ({ width: 1366, height: 768 }) });
  if (layout.rectStats().height < 230) throw new Error('desktop stats block has insufficient height');
  layout.isMobile = true;
  if (layout.rectStats().height < 230) throw new Error('mobile stats block has insufficient height');
  if (document.querySelectorAll('#main-menu .mm-stat-row').length !== 5) throw new Error('menu statistics are missing the win-streak row');
});

const q = (s) => document.querySelector(s);
console.log('DOM узлов:', document.querySelectorAll('*').length);

for (const name of ['help', 'style', 'shop', 'quest', 'achieve', 'settings', 'lang']) {
  await step('открыть оверлей: ' + name, async () => {
    const btn = document.querySelector(`[data-open="${name}"]`);
    if (!btn) throw new Error('нет кнопки');
    btn.click();
    await new Promise(r => setTimeout(r, 120));
    if (!app.menu._activeOverlay) throw new Error('оверлей не открылся');
    app.menu._closeOverlay();
  });
}

// ---------- клавиатурная навигация в оверлеях ----------
const press = (key) => document.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
const focused = () => document.querySelector('.kbd-focus');

const navCases = [
  ['lang',    'ArrowDown'],
  ['settings','ArrowDown'],
  ['quest',   'ArrowDown'],
  ['shop',    'ArrowDown'],
  ['style',   'ArrowDown'],
  ['achieve', 'ArrowUp'],
  ['help',    'ArrowRight'],
];

for (const [name, key] of navCases) {
  await step(`клавиатура: ${name} (${key})`, async () => {
    const btn = document.querySelector(`[data-open="${name}"]`);
    if (!btn) throw new Error('нет кнопки');
    btn.click();
    await new Promise(r => setTimeout(r, 160));
    if (!app.menu._activeOverlay) throw new Error('оверлей не открылся');

    press(key);
    await new Promise(r => setTimeout(r, 40));
    const first = focused();
    if (!first) throw new Error('фокус не появился после стрелки');
    if (name === 'help' && first !== document.querySelector('[data-help-up]')) {
      throw new Error('первый шаг в справке должен быть «прокрутка вверх»');
    }

    press(key);
    await new Promise(r => setTimeout(r, 40));
    if (!focused()) throw new Error('фокус потерян после второй стрелки');
    if (name === 'help' && focused() !== document.querySelector('[data-help-down]')) {
      throw new Error('второй шаг в справке должен быть «прокрутка вниз»');
    }

    // Enter не жмём на выборе языка: там location.reload(), jsdom такое не умеет
    if (name !== 'lang') {
      press('Enter');
      await new Promise(r => setTimeout(r, 80));
      if (name === 'achieve' && document.querySelector('.msg-overlay')) {
        const ok = document.querySelector('.msg-overlay [data-close]');
        if (!ok?.classList.contains('kbd-focus')) throw new Error('на деталях достижения фокус не на ОК');
        press('Enter');
        await new Promise(r => setTimeout(r, 40));
        if (!focused()?.classList.contains('mm-achievement')) throw new Error('не восстановлен фокус на плитке достижения');
      }
    }

    // приводим состояние в порядок: закрываем всё, что открылось
    press('Escape');
    await new Promise(r => setTimeout(r, 100));
    if (app.menu._activeOverlay) app.menu._closeOverlay();
  });
}

await step('вход в режим курсора ставит фокус на «Переводной»', async () => {
  const button = document.querySelector('[data-mode="perevodnoy"]');
  button.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
  press('ArrowUp');
  if (!button.classList.contains('kbd-focus')) throw new Error('первый курсор не на «Переводной»');
  press('ArrowUp');
  if (!document.querySelector('[data-mode="podkidnoy"].kbd-focus')) throw new Error('↑ не перешёл к «Подкидному»');
});

await step('сетка меню: Об игре → вниз → Настройки', async () => {
  const defaultBtn = document.querySelector('[data-mode="perevodnoy"]');
  defaultBtn.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
  press('ArrowUp'); // вход в режим клавиатуры — «Переводной»
  press('ArrowUp'); // «Подкидной»
  if (!document.querySelector('[data-mode="podkidnoy"].kbd-focus')) throw new Error('↑ не попал на «Подкидной»');
  press('ArrowLeft'); // «Об игре»
  if (!document.querySelector('[data-open="about"].kbd-focus')) throw new Error('← не попал на «Об игре»');
  press('ArrowDown'); // «Настройки» после перестановки с «Войти»
  if (!document.querySelector('[data-open="settings"].kbd-focus')) throw new Error('↓ с «Об игре» должен вести в «Настройки»');
});

await step('обучение: верх/низ меняют цель фокуса предсказуемо', async () => {
  app.menu._openOverlay('help');
  await new Promise(r => setTimeout(r, 80));
  document.querySelector('[data-tutorial-btn]').click();
  await new Promise(r => setTimeout(r, 80));
  if (!document.querySelector('.tutorial-overlay [data-action="next"].kbd-focus')) {
    throw new Error('обучение должно начинаться с кнопки «Вперёд»');
  }
  press('ArrowUp');
  if (!document.querySelector('.tutorial-overlay [data-action="skip"].kbd-focus')) throw new Error('↑ должен вести на «Пропустить»');
  press('ArrowDown');
  if (!document.querySelector('.tutorial-overlay [data-action="next"].kbd-focus')) throw new Error('↓ должен возвращать на «Вперёд»');
  press('Enter');
  if (document.querySelector('.tutorial__counter')?.textContent !== '2 / 8') throw new Error('Enter на «Вперёд» не переключил слайд');
  document.querySelector('.tutorial-overlay [data-action="skip"]').click();
  await new Promise(r => setTimeout(r, 60));
  if (!document.querySelector('[data-tutorial-btn].kbd-focus')) throw new Error('после обучения фокус не вернулся на кнопку запуска');
  app.menu._closeOverlay();
});

await step('стиль: варп табов вниз и пропуск недоступного Random', async () => {
  const opener = document.querySelector('[data-open="style"]');
  opener.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
  opener.click();
  await new Promise(r => setTimeout(r, 80));
  const random = document.querySelector('[data-random]');
  if (!random) throw new Error('нет кнопки Random');
  random.disabled = true; // имитируем уже недоступную кнопку
  press('ArrowUp');
  if (!document.querySelector('.mm-overlay__footer [data-close].kbd-focus')) throw new Error('↑ с табов должен варпать к нижней кнопке');
  press('ArrowLeft');
  if (!document.querySelector('.mm-overlay__footer [data-preview].kbd-focus')) throw new Error('недоступный Random должен пропускаться');
  if (random.classList.contains('kbd-focus')) throw new Error('фокус попал на disabled Random');
  press('ArrowDown');
  if (!document.querySelector('.mm-tab--active.kbd-focus')) throw new Error('↓ с футера должен возвращать на табы');
  app.menu._closeOverlay();
});

await step('режим ввода: мышь скрывает, клавиатура показывает фокус', async () => {
  const btn = document.querySelector('[data-open="help"]');
  btn.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
  if (window.__lastInputWasKeyboard !== false) throw new Error('pointerdown не вернул режим мыши');
  btn.click();
  await new Promise(r => setTimeout(r, 80));
  if (document.querySelector('.kbd-focus')) throw new Error('фокус виден в режиме мыши');
  press('ArrowRight');
  if (window.__lastInputWasKeyboard !== true) throw new Error('клавиша не включила режим клавиатуры');
  if (!document.querySelector('.kbd-focus')) throw new Error('клавиша не показала фокус');
  app.menu._closeOverlay();
});

await step('старт матча (подкидной)', async () => {
  await Promise.race([
    app._startGameFromMenu('podkidnoy'),
    new Promise((_, rej) => setTimeout(() => rej(new Error('таймаут старта матча')), 8000)),
  ]);
  await new Promise(r => setTimeout(r, 300));
  if (!app.session) throw new Error('session не создан');
});
console.log('карт в DOM:', document.querySelectorAll('.card').length, '| узлов всего:', document.querySelectorAll('*').length);

await step('пауза: фокус Продолжить → громкость → В меню', async () => {
  app._openPause();
  await new Promise(r => setTimeout(r, 100));
  const slider = document.querySelector('#pause-volume-slider');
  if (!document.querySelector('#pause-overlay [data-action="resume"].kbd-focus')) throw new Error('автофокус паузы не на Продолжить');
  const before = Number(slider.value);
  press('ArrowUp');
  if (!slider.classList.contains('kbd-focus')) throw new Error('↑ с Продолжить должен переводить на громкость');
  press('ArrowRight');
  if (Number(slider.value) !== Math.min(100, before + 5)) throw new Error('←/→ не меняют громкость');
  press('ArrowDown');
  if (!document.querySelector('#pause-overlay [data-action="exit"].kbd-focus')) throw new Error('↓ с громкости должен вести в меню');
  press('ArrowUp');
  if (!document.querySelector('#pause-overlay [data-action="resume"].kbd-focus')) throw new Error('↑ с выхода должен возвращать на Продолжить');
});
await step('закрыть паузу', async () => { app._closePause(); await new Promise(r => setTimeout(r, 100)); });
await step('выход в меню повторно показывает все заработанные достижения', async () => {
  const progress = await import('file://' + path.join(ROOT, 'js/game/progress.js'));
  progress.Progress.pendingAchievementNotices = [];
  progress.queueAchievementNotices(['first_win', 'pogon_1']);
  await app._exitToMenu();
  await new Promise(r => setTimeout(r, 700));
  const replay = document.querySelector('.ach-banner-group.ach-banner--floating-group');
  if (!replay || replay.querySelectorAll('.ach-banner--grouped').length !== 2) {
    throw new Error('menu did not replay both queued achievements');
  }
});

await step('повторный запуск матча', async () => {
  await app._startGameFromMenu('perevodnoy');
  await new Promise(r => setTimeout(r, 400));
  if (!app.session) throw new Error('session не создан');
});

console.log('\n=== всего ошибок:', errors.length, '===');
for (const e of errors.slice(0, 12)) console.log('-', e.split('\n').slice(0, 3).join('\n   '));
process.exit(errors.length ? 1 : 0);
