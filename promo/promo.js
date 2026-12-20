import { ASSETS } from '../js/assets.js';

const COPY = {
  ru: {
    lines: [
      ['Классика карточной игры', 2500], ['Игра в дурака', 3500], ['Дурак от Джокера', 3500],
      ['Зарабатывай очки стиля', 2500], ['Покупай рубашки карт', 2500],
      ['Уникальные оформления карт', 2500], ['Создай свой уникальный стиль', 2000],
      ['Проходи квесты', 2500], ['Открывай достижения', 2500],
      ['Загляни в магазинчик Джокера', 3000], ['Сразись с экспертом', 1500],
      ['Джокер ждёт тебя в игре', 5000],
    ],
  },
  en: {
    lines: [
      ['Classic card game', 2500], ['Play Durak', 3500], ['Durak by Joker', 3500],
      ['Earn style points', 2500], ['Get card backs', 2500],
      ['Unique card designs', 2500], ['Create your own style', 2000],
      ['Complete quests', 2500], ['Unlock achievements', 2500],
      ["Visit Joker's shop", 3000], ['Challenge the Expert', 1500],
      ['Joker is waiting for you', 5000],
    ],
  },
};
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const asset = path => path;

export async function playPromo(language = 'ru') {
  const copy = COPY[language] || COPY.ru;
  const root = document.createElement('div');
  root.className = 'promo-stage';
  root.innerHTML = '<div class="promo-scene"></div><div class="promo-curtain"></div>';
  document.body.appendChild(root);
  const scene = root.querySelector('.promo-scene');
  const curtain = root.querySelector('.promo-curtain');
  let destroyed = false;
  let coinTimer = 0;
  const cleanup = () => {
    destroyed = true;
    clearInterval(coinTimer);
    root.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); } };
  document.addEventListener('keydown', onKey);
  const fadeToBlack = async () => {
    curtain.classList.add('is-black'); await wait(650);
    scene.replaceChildren();
    scene.style.backgroundImage = 'none';
    scene.classList.remove('promo-table');
  };
  const reveal = async () => { curtain.classList.remove('is-black'); await wait(650); };
  const showText = async (text, duration) => {
    await fadeToBlack();
    const label = document.createElement('div'); label.className = 'promo-title'; label.textContent = text;
    scene.appendChild(label); await reveal(); await wait(duration);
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
      el.src = asset(srcs[Math.floor(Math.random() * srcs.length)]); el.alt = '';
      el.style.left = `${Math.random() * 94 + 3}%`;
      if (alreadyFalling) el.style.top = `${Math.random() * 70 - 8}%`;
      el.style.setProperty('--fall-duration', `${2.1 + Math.random() * 1.8}s`);
      el.style.setProperty('--spin', `${Math.random() * 900 - 450}deg`);
      el.addEventListener('animationend', () => { el.remove(); live--; }, { once: true });
      scene.appendChild(el);
    };
    for (let i = 0; i < Math.min(5, max); i++) spawn(true);
    coinTimer = window.setInterval(() => spawn(false), 230);
  };
  const stopRain = () => { clearInterval(coinTimer); coinTimer = 0; };

  try {
    curtain.classList.add('is-black');
    await wait(500);
    scene.style.backgroundImage = `url("${asset(ASSETS.mainMenuBg)}")`;
    image(ASSETS.logos[language], 'promo-logo');
    await reveal(); await wait(2000);
    await fadeToBlack();

    for (const [line, duration] of copy.lines.slice(0, 3)) await showText(line, duration);

    await fadeToBlack();
    image(ASSETS.jokerFaceSmiling, 'promo-joker promo-joker--face');
    image(ASSETS.jokerSuit, 'promo-joker promo-joker--hand promo-joker--left');
    image(ASSETS.jokerSuit, 'promo-joker promo-joker--hand promo-joker--right');
    startRain('promo-coin', ASSETS.coinFrames, 10);
    await reveal(); await wait(1300);
    await fadeToBlack(); stopRain();
    await showText(copy.lines[3][0], copy.lines[3][1]);

    await fadeToBlack();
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
    await reveal(); await wait(350);
    fan.classList.remove('is-stacked');
    await wait(1500); fan.classList.add('is-folded'); await wait(500);
    fan.classList.add('is-scattered'); await wait(450);
    await showText(copy.lines[4][0], copy.lines[4][1]);

    await fadeToBlack();
    startRain('promo-suit', Object.values(ASSETS.suits), 10);
    await reveal(); await wait(1500); await fadeToBlack(); stopRain();
    await showText(copy.lines[5][0], copy.lines[5][1]);

    await fadeToBlack();
    scene.style.backgroundImage = `url("${asset(ASSETS.tables[3])}")`;
    scene.classList.add('promo-table');
    image(ASSETS.decorations[1], 'promo-decor');
    await reveal(); await wait(2000);
    await showText(copy.lines[6][0], copy.lines[6][1]);

    await fadeToBlack();
    const victory = image(ASSETS.jokerWin, 'promo-victory');
    victory.classList.add('is-entering');
    await reveal(); await wait(750);
    startRain('promo-token', [ASSETS.foolToken], 10);
    await wait(900); await fadeToBlack(); stopRain();
    await showText(copy.lines[7][0], copy.lines[7][1]);

    await fadeToBlack();
    for (let i = 0; i < 10; i++) {
      const star = image(ASSETS.starIcon, 'promo-star');
      star.style.left = `${6 + Math.random() * 88}%`;
      star.style.top = `${8 + Math.random() * 82}%`;
      star.style.setProperty('--star-size', `${30 + Math.random() * 28}px`);
      star.style.setProperty('--twinkle-delay', `${Math.random() * 1.4}s`);
    }
    const achievementTitle = document.createElement('div'); achievementTitle.className = 'promo-title';
    achievementTitle.textContent = copy.lines[8][0]; scene.appendChild(achievementTitle);
    await reveal(); await wait(copy.lines[8][1]);

    await fadeToBlack(); image(ASSETS.jokerShop, 'promo-shop-joker'); await reveal(); await wait(2500);
    await showText(copy.lines[9][0], copy.lines[9][1]);

    await fadeToBlack();
    const topHand = document.createElement('div'); topHand.className = 'promo-hand promo-hand--top';
    const bottomHand = document.createElement('div'); bottomHand.className = 'promo-hand promo-hand--bottom';
    for (let i = 0; i < 6; i++) for (const hand of [topHand, bottomHand]) {
      const card = promoCard(ASSETS.shirts[0]); card.classList.add('promo-hand-card');
      card.style.setProperty('--i', i);
      card.style.setProperty('--hand-offset', `${(i - 2.5) * 58}px`);
      card.style.setProperty('--fan-rise', `${Math.abs(i - 2.5) * 14}px`);
      card.style.setProperty('--fan-angle', `${(hand === topHand ? 180 + (2.5 - i) * 7 : (i - 2.5) * 7)}deg`);
      hand.appendChild(card);
    }
    scene.append(topHand, bottomHand);
    await reveal(); await wait(150); topHand.classList.add('is-out'); bottomHand.classList.add('is-out');
    await wait(1500); topHand.classList.remove('is-out'); bottomHand.classList.remove('is-out');
    await wait(650); await showText(copy.lines[10][0], copy.lines[10][1]);
    await showText(copy.lines[11][0], copy.lines[11][1]);
    await fadeToBlack();
    // Intentionally remain in the black promo canvas until page reload.
    root.classList.add('promo-ended');
  } catch (error) {
    console.error('[promo] playback failed', error);
    if (!destroyed) cleanup();
  }
}
