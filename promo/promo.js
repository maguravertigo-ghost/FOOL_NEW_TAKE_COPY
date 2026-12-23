import { ASSETS } from '../js/assets.js';
import { Accordion } from '../js/game/accordion.js';
import { SceneLayout } from '../js/game/scene_layout.js';
import { REAL } from '../js/game/constants.js';
import { GameSettings } from '../js/game/settings.js';
import { uiScale } from '../js/ui/ui_scale.js';

const COPY = {
  ru: {
    lines: [
      ['Классика карточной игры', 2500], ['Игра в дурака', 3500], ['Дурак от Джокера', 3500],
      ['Зарабатывай очки стиля', 2500], ['Покупай рубашки карт', 2500],
      ['Уникальные оформления карт', 2500], ['Создай свой уникальный стиль', 2500],
      ['Проходи квесты', 2500], ['Открывай достижения', 2500],
      ['Загляни в магазинчик Джокера', 3000], ['Сразись с экспертом', 1500],
      ['Джокер ждёт тебя в игре', 5000],
    ],
  },
  en: {
    lines: [
      ['Classic card game', 2500], ['Play Durak', 3500], ['Durak by Joker', 3500],
      ['Earn style points', 2500], ['Get card backs', 2500],
      ['Unique card designs', 2500], ['Create your own style', 2500],
      ['Complete quests', 2500], ['Unlock achievements', 2500],
      ["Visit Joker's shop", 3000], ['Challenge the Expert', 1500],
      ['Joker is waiting for you', 5000],
    ],
  },
};
const PROMO_TOTAL_MS = 83950; // programmed scene holds, transitions and shortened rain drain; excludes asset-load stalls
const SCENE_COUNT = 18;
const asset = path => path;

export async function playPromo(language = 'ru') {
  const copy = COPY[language] || COPY.ru;
  const root = document.createElement('div');
  root.className = 'promo-stage';
  root.innerHTML = '<div class="promo-scene"></div><div class="promo-curtain"></div>';
  document.body.appendChild(root);
  const scene = root.querySelector('.promo-scene');
  const curtain = root.querySelector('.promo-curtain');
  const timeline = document.createElement('div');
  timeline.className = 'promo-timeline';
  timeline.innerHTML = '<div class="promo-timeline__meta"><span data-time>00:00 / 01:23</span><span data-scene>СЦЕНА 00 / 18</span><span data-delay>ЗАДЕРЖКА 0.0 / 0.0 С</span><button class="promo-timeline__toggle" type="button" aria-label="Пауза" title="Пауза">Ⅱ</button></div><div class="promo-timeline__track"><i></i></div><div class="promo-timeline__phase">ОЖИДАНИЕ</div>';
  root.appendChild(timeline);
  const timeLabel = timeline.querySelector('[data-time]');
  const sceneLabel = timeline.querySelector('[data-scene]');
  const delayLabel = timeline.querySelector('[data-delay]');
  const phaseLabel = timeline.querySelector('.promo-timeline__phase');
  const progressBar = timeline.querySelector('.promo-timeline__track i');
  const pauseButton = timeline.querySelector('.promo-timeline__toggle');
  let destroyed = false;
  let coinTimer = 0;
  let activeScene = 0;
  let activePhase = 'ОЖИДАНИЕ';
  let phaseStartedAt = performance.now();
  let phaseDuration = 0;
  const startedAt = performance.now();
  const particleFrameTimers = new Set();
  let isPaused = false;
  let pausedAt = 0;
  let pausedTotal = 0;
  const waiters = new Set();
  const activeElapsed = () => performance.now() - startedAt - pausedTotal - (isPaused ? performance.now() - pausedAt : 0);
  const pauseAwareWait = ms => new Promise(resolve => {
    let remaining = Math.max(0, ms);
    let timer = null;
    let scheduledAt = 0;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      waiters.delete(waiter);
      resolve();
    };
    const suspend = () => {
      if (timer === null || settled) return;
      clearTimeout(timer);
      remaining = Math.max(0, remaining - (performance.now() - scheduledAt));
      timer = null;
    };
    const resume = () => {
      if (settled || isPaused || timer !== null) return;
      if (remaining <= 0) return finish();
      scheduledAt = performance.now();
      timer = window.setTimeout(finish, remaining);
    };
    const waiter = { suspend, resume };
    waiters.add(waiter);
    resume();
  });
  const formatTime = ms => {
    const seconds = Math.floor(Math.max(0, ms) / 1000);
    return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  };
  const setPhase = (label, duration = 0) => {
    activePhase = label;
    phaseStartedAt = activeElapsed();
    phaseDuration = duration;
    phaseLabel.textContent = label;
  };
  const sleepFor = (ms, label = 'ПАУЗА') => {
    setPhase(label, ms);
    return pauseAwareWait(ms);
  };
  const setScene = label => {
    activeScene = Math.min(SCENE_COUNT, activeScene + 1);
    sceneLabel.textContent = `СЦЕНА ${String(activeScene).padStart(2, '0')} / ${SCENE_COUNT} · ${label}`;
  };
  const timelineTimer = window.setInterval(() => {
    const elapsed = activeElapsed();
    const delayElapsed = Math.min(phaseDuration, activeElapsed() - phaseStartedAt);
    timeLabel.textContent = `${formatTime(elapsed)} / ${formatTime(PROMO_TOTAL_MS)}`;
    delayLabel.textContent = `ЗАДЕРЖКА ${ (delayElapsed / 1000).toFixed(1) } / ${(phaseDuration / 1000).toFixed(1)} С`;
    progressBar.style.width = `${Math.min(100, elapsed / PROMO_TOTAL_MS * 100)}%`;
    phaseLabel.textContent = isPaused ? `ПАУЗА · ${activePhase}` : activePhase;
  }, 100);
  const togglePause = () => {
    if (!isPaused) {
      isPaused = true;
      pausedAt = performance.now();
      waiters.forEach(waiter => waiter.suspend());
      root.classList.add('is-paused');
      try { root.getAnimations({ subtree: true }).forEach(animation => animation.pause()); } catch { /* CSS pause fallback below */ }
      pauseButton.textContent = '▶';
      pauseButton.setAttribute('aria-label', 'Продолжить');
      pauseButton.title = 'Продолжить';
      phaseLabel.textContent = `ПАУЗА · ${activePhase}`;
    } else {
      pausedTotal += performance.now() - pausedAt;
      isPaused = false;
      root.classList.remove('is-paused');
      try { root.getAnimations({ subtree: true }).forEach(animation => animation.play()); } catch { /* animations may be unsupported */ }
      waiters.forEach(waiter => waiter.resume());
      pauseButton.textContent = 'Ⅱ';
      pauseButton.setAttribute('aria-label', 'Пауза');
      pauseButton.title = 'Пауза';
      phaseLabel.textContent = activePhase;
    }
  };
  pauseButton.addEventListener('click', togglePause);
  const cleanup = () => {
    destroyed = true;
    clearInterval(timelineTimer);
    clearInterval(coinTimer);
    for (const timer of particleFrameTimers) clearInterval(timer);
    particleFrameTimers.clear();
    root.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); } };
  document.addEventListener('keydown', onKey);
  const fadeToBlack = async (drainRainMs = 0) => {
    curtain.classList.add('is-black'); await sleepFor(650, 'ЗАТЕМНЕНИЕ');
    // Keep existing particles briefly behind the black curtain before clearing them.
    if (drainRainMs > 0) await sleepFor(drainRainMs, 'КОРОТКАЯ ЧЁРНАЯ ПАУЗА');
    for (const timer of particleFrameTimers) clearInterval(timer);
    particleFrameTimers.clear();
    scene.replaceChildren();
    scene.style.backgroundImage = 'none';
    scene.classList.remove('promo-table');
  };
  const reveal = async () => { curtain.classList.remove('is-black'); await sleepFor(650, 'ПРОЯВЛЕНИЕ СЦЕНЫ'); };
  const showText = async (text, duration) => {
    setScene(`ТЕКСТ: ${text}`);
    await fadeToBlack();
    const label = document.createElement('div'); label.className = 'promo-title'; label.textContent = text;
    scene.appendChild(label); await reveal(); await sleepFor(duration, `ТЕКСТ: ${text}`);
  };
  const image = (src, klass) => { const el = document.createElement('img'); el.src = asset(src); el.className = klass; el.alt = ''; el.draggable = false; scene.appendChild(el); return el; };
  const promoCard = (back) => {
    const card = document.createElement('div'); card.className = 'promo-card';
    const base = document.createElement('img'); base.className = 'promo-card__body';
    base.src = asset(ASSETS.body); base.alt = ''; card.appendChild(base);
    const pattern = document.createElement('div'); pattern.className = 'promo-card__pattern';
    pattern.style.backgroundImage = `url("${asset(back)}")`; card.appendChild(pattern);
    return card;
  };
  const startRain = (kind, srcs, max = 10) => {
    let live = 0;
    const spawn = (alreadyFalling = false) => {
      if (destroyed || live >= max) return;
      live++;
      const el = document.createElement('img'); el.className = `promo-particle ${kind}`;
      let frameTimer = null;
      if (kind === 'promo-coin') {
        let frame = Math.floor(Math.random() * srcs.length);
        el.src = asset(srcs[frame]);
        const frameDelay = 45 + Math.random() * 115;
        frameTimer = window.setInterval(() => {
          if (isPaused) return;
          frame = (frame + 1) % srcs.length;
          el.src = asset(srcs[frame]);
        }, frameDelay);
        particleFrameTimers.add(frameTimer);
      } else {
        el.src = asset(srcs[Math.floor(Math.random() * srcs.length)]);
      }
      el.alt = '';
      el.style.left = `${Math.random() * 94 + 3}%`;
      if (alreadyFalling) el.style.top = `${Math.random() * 70 - 8}%`;
      el.style.setProperty('--fall-duration', `${2.1 + Math.random() * 1.8}s`);
      el.style.setProperty('--spin', `${Math.random() * 900 - 450}deg`);
      if (kind === 'promo-token') el.style.setProperty('--fall-tilt', `${Math.random() * 360}deg`);
      el.addEventListener('animationend', () => {
        if (frameTimer !== null) { clearInterval(frameTimer); particleFrameTimers.delete(frameTimer); }
        el.remove(); live--;
      }, { once: true });
      scene.appendChild(el);
    };
    for (let i = 0; i < Math.min(5, max); i++) spawn(true);
    coinTimer = window.setInterval(() => { if (!isPaused) spawn(false); }, 230);
  };
  const stopRain = () => { clearInterval(coinTimer); coinTimer = 0; };

  try {
    curtain.classList.add('is-black');
    await sleepFor(500, 'ЧЁРНЫЙ ВХОД');
    setScene('ЛОГОТИП');
    scene.style.backgroundImage = `url("${asset(ASSETS.mainMenuBg)}")`;
    image(ASSETS.logos[language], 'promo-logo');
    await reveal(); await sleepFor(2000, 'ЛОГОТИП НА ФОНЕ МЕНЮ');
    await fadeToBlack();

    for (const [line, duration] of copy.lines.slice(0, 3)) await showText(line, duration);

    await fadeToBlack();
    setScene('ДЖОКЕР И ДОЖДЬ МОНЕТ');
    image(ASSETS.jokerFaceSmiling, 'promo-joker promo-joker--face');
    image(ASSETS.jokerSuit, 'promo-joker promo-joker--hand promo-joker--left');
    image(ASSETS.jokerSuit, 'promo-joker promo-joker--hand promo-joker--right');
    startRain('promo-coin', ASSETS.coinFrames, 10);
    await reveal(); await sleepFor(1300, 'ДЖОКЕР И МОНЕТЫ');
    stopRain(); await fadeToBlack(500);
    await showText(copy.lines[3][0], copy.lines[3][1]);

    await fadeToBlack();
    setScene('ВЕЕР РУБАШЕК');
    const fan = document.createElement('div'); fan.className = 'promo-fan'; scene.appendChild(fan);
    const backs = [ASSETS.shirts[0], ASSETS.shirts[1], ASSETS.shirts[2], ASSETS.shirts[3], ASSETS.shirts[4], ASSETS.shirts[8]];
    fan.classList.add('is-stacked');
    backs.forEach((back, i) => {
      const spread = i - 2.5;
      const card = promoCard(back); card.classList.add('promo-fan-card');
      card.style.setProperty('--i', spread);
      card.style.setProperty('--fan-offset', `${spread * 74}px`);
      card.style.setProperty('--fan-angle', `${spread * 9}deg`);
      card.style.setProperty('--scatter-x', `${spread * 24}vw`);
      card.style.setProperty('--stack-x', `${i * 1.2}px`);
      card.style.setProperty('--stack-y', `${i * 0.8}px`);
      card.style.setProperty('--back-delay', `${i * 35}ms`); fan.appendChild(card);
    });
    await reveal(); await sleepFor(350, 'СТОПКА КАРТ');
    fan.classList.remove('is-stacked');
    await sleepFor(1500, 'РАСКРЫТЫЙ ВЕЕР'); fan.classList.add('is-folded'); await sleepFor(500, 'СБОР ВЕЕРА');
    fan.classList.add('is-scattered'); await sleepFor(450, 'РАЗЛЁТ КАРТ');
    await showText(copy.lines[4][0], copy.lines[4][1]);

    await fadeToBlack();
    setScene('ДОЖДЬ ИЗ МАСТЕЙ');
    startRain('promo-suit', Object.values(ASSETS.suits), 10);
    await reveal(); await sleepFor(1500, 'ДОЖДЬ ИЗ МАСТЕЙ'); stopRain(); await fadeToBlack(500);
    await showText(copy.lines[5][0], copy.lines[5][1]);

    await fadeToBlack();
    setScene('СТОЛ И ДЕКОРАЦИЯ');
    scene.style.backgroundImage = `url("${asset(ASSETS.tables[3])}")`;
    scene.classList.add('promo-table');
    image(ASSETS.decorations[1], 'promo-decor');
    const styleTitle = document.createElement('div'); styleTitle.className = 'promo-title';
    styleTitle.textContent = copy.lines[6][0]; scene.appendChild(styleTitle);
    await reveal(); await sleepFor(2500, 'ТЕКСТ ПОВЕРХ ДЕКОРАЦИИ');
    await fadeToBlack();

    await fadeToBlack();
    setScene('ПОБЕДА И ЖЕТОНЫ');
    const victory = image(ASSETS.jokerWin, 'promo-victory');
    victory.classList.add('is-entering');
    await reveal(); await sleepFor(750, 'ПОЯВЛЕНИЕ ДЖОКЕРА-ПОБЕДИТЕЛЯ');
    startRain('promo-token', [ASSETS.foolToken], 10);
    await sleepFor(900, 'ДОЖДЬ ЖЕТОНОВ'); stopRain(); await fadeToBlack(500);
    await showText(copy.lines[7][0], copy.lines[7][1]);

    await fadeToBlack();
    setScene('ЗВЁЗДЫ ДОСТИЖЕНИЙ');
    for (let i = 0; i < 10; i++) {
      const star = image(ASSETS.starIcon, 'promo-star');
      star.style.left = `${6 + Math.random() * 88}%`;
      star.style.top = `${8 + Math.random() * 82}%`;
      star.style.setProperty('--star-size', `${30 + Math.random() * 28}px`);
      star.style.setProperty('--twinkle-delay', `${Math.random() * 1.4}s`);
    }
    const achievementTitle = document.createElement('div'); achievementTitle.className = 'promo-title';
    achievementTitle.textContent = copy.lines[8][0]; scene.appendChild(achievementTitle);
    await reveal(); await sleepFor(copy.lines[8][1], 'ТЕКСТ И ЗВЁЗДЫ');

    await fadeToBlack(); setScene('ИЗОБРАЖЕНИЕ МАГАЗИНЧИКА'); image(ASSETS.jokerShop, 'promo-shop-joker'); await reveal(); await sleepFor(2500, 'МАГАЗИНЧИК ДЖОКЕРА');
    await showText(copy.lines[9][0], copy.lines[9][1]);

    await fadeToBlack();
    setScene('ВЕЕРА ИГРОКА И ИИ');
    const cpuHand = document.createElement('div'); cpuHand.className = 'promo-hand promo-hand--cpu';
    const playerHand = document.createElement('div'); playerHand.className = 'promo-hand promo-hand--player';
    const width = root.clientWidth || window.innerWidth;
    const height = root.clientHeight || window.innerHeight;
    const config = SceneLayout.config;
    const leftMargin = uiScale.isMobile ? REAL.w : REAL.w * 2;
    const rightMargin = REAL.w * 2;
    const anchorsFor = fanDir => {
      const y = fanDir > 0
        ? height - config.frameB * height - config.accPlayerLift * REAL.h
        : config.frameT * height + config.accCpuDrop * REAL.h;
      return {
        xL: leftMargin / width, xR: (width - rightMargin) / width, y: y / height,
      };
    };
    const sceneMetrics = { width, height, resolve: marker => ({ x: marker.x * width, y: marker.y * height }) };
    const previousLayout = GameSettings.handLayout;
    GameSettings.handLayout = 'fan';
    const computeGameSlots = fanDir => {
      const anchors = anchorsFor(fanDir);
      const accordion = Object.create(Accordion.prototype);
      accordion.scene = sceneMetrics;
      accordion.anchorL = { x: anchors.xL, y: anchors.y };
      accordion.anchorR = { x: anchors.xR, y: anchors.y };
      accordion.fanDir = fanDir;
      return accordion._computeSlots(6);
    };
    let cpuSlots, playerSlots;
    try {
      cpuSlots = computeGameSlots(-1);
      playerSlots = computeGameSlots(1);
    } finally {
      GameSettings.handLayout = previousLayout;
    }
    const populateHand = (hand, slots, fanDir) => {
      for (const slot of slots) {
        const card = promoCard(ASSETS.shirts[0]); card.classList.add('promo-hand-card');
        card.style.width = `${REAL.w}px`;
        card.style.left = `${slot.x * width}px`;
        // Show two thirds of each hand card, matching the game-edge crop.
        card.style.top = `${slot.y * height + fanDir * REAL.h / 3}px`;
        card.style.transform = `translate(-50%, -50%) rotate(${slot.angle}deg)`;
        hand.appendChild(card);
      }
    };
    populateHand(cpuHand, cpuSlots, -1);
    populateHand(playerHand, playerSlots, 1);
    scene.append(cpuHand, playerHand);
    await reveal(); await sleepFor(150, 'ПОДГОТОВКА ВЕЕРОВ');
    cpuHand.classList.add('is-visible'); playerHand.classList.add('is-visible');
    await sleepFor(1200, 'ВЕЕРА ВЫДВИНУТЫ');
    const challengeTitle = document.createElement('div');
    challengeTitle.className = 'promo-title promo-hand-title';
    challengeTitle.textContent = copy.lines[10][0];
    scene.appendChild(challengeTitle);
    requestAnimationFrame(() => challengeTitle.classList.add('is-lit'));
    await sleepFor(3300, 'ТЕКСТ ВЫЗОВА В ЦЕНТРЕ ВЕЕРОВ');
    cpuHand.classList.remove('is-visible'); playerHand.classList.remove('is-visible');
    challengeTitle.classList.remove('is-lit'); challengeTitle.classList.add('is-fading');
    await sleepFor(1250, 'ВЕЕРА И ТЕКСТ УХОДЯТ');

    await fadeToBlack();
    setScene('ФИНАЛЬНЫЙ КАДР');
    const endingJoker = image(ASSETS.jokerSuit, 'promo-end-joker');
    const endingTitle = document.createElement('div');
    endingTitle.className = 'promo-title promo-end-title';
    endingTitle.textContent = copy.lines[11][0];
    scene.appendChild(endingTitle);
    await reveal(); await sleepFor(3500, 'ДЖОКЕР');
    endingJoker.classList.add('is-dimmed'); endingTitle.classList.add('is-lit');
    await sleepFor(1000, 'ПЕРЕХОД К ФИНАЛЬНОМУ ТЕКСТУ');
    await sleepFor(copy.lines[11][1], 'ФИНАЛЬНЫЙ ТЕКСТ');
    await fadeToBlack();
    // Intentionally remain in the black promo canvas until page reload.
    root.classList.add('promo-ended');
  } catch (error) {
    console.error('[promo] playback failed', error);
    if (!destroyed) cleanup();
  }
}
