import { uiScale } from '../ui/ui_scale.js';

export const CARD_W = 220;
export const CARD_H = 340;

/** BASE_SCALE — оставляем для совместимости, но не используем напрямую.
 *  Реальный масштаб карты теперь берётся из uiScale. */
export const BASE_SCALE = 0.45;

/** Реальные размеры карты на сцене. Это ГЕТТЕРЫ — читай каждый раз заново. */
export function getRealW() { return uiScale.cardW; }
export function getRealH() { return uiScale.cardH; }

/* Обратная совместимость: пробрасываем как getter через Object.defineProperty
   на объекте-экспорте, чтобы существующие импорты REAL_W/REAL_H работали. */
export const REAL = {
  get w() { return uiScale.cardW; },
  get h() { return uiScale.cardH; },
};

export const CARD_RATIO = CARD_H / CARD_W;

export const CORNER_RANK = { x: 24, y: 33 };
export const CORNER_SUIT = { x: 24, y: 70 };

export const RANK_COLOR_RED   = '#d32f2f';
export const RANK_COLOR_BLACK = '#1a1a1a';

export const RED_SUITS = new Set(['hearts', 'diamonds']);
export function rankColor(suit) {
  return RED_SUITS.has(suit) ? RANK_COLOR_RED : RANK_COLOR_BLACK;
}

export const RANKS_36 = ['6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
export const RANKS_52 = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];

export const SUITS = ['diamonds', 'hearts', 'clubs', 'spades'];

export const RANK_VALUE = (() => {
  const map = {};
  RANKS_52.forEach((r, i) => map[r] = i + 2);
  return map;
})();

export const SUIT_VALUE = (() => {
  const map = {};
  SUITS.forEach((s, i) => map[s] = i);
  return map;
})();

/* ==================================================================
 * DEV_MODE — режим разработчика.
 * Активируется через ?dev в URL. Перед релизом зафиксировать false
 * и минификатор вырежет все dev-блоки как мёртвый код.
 * ================================================================== */
export const DEV_MODE = new URLSearchParams(location.search).has('dev')
  || location.pathname.replace(/\/+$/, '').endsWith('/dev');

/* ==================================================================
 * Онлайн: бесплатный сервер на Cloudflare Workers + Durable Objects
 * (папка server/ в репозитории). Комната: /ws?room=CODE.
 * Фаза 1 — только соединение; игровой протокол собирается в фазе 2.
 * ================================================================== */
export const ONLINE_WS_BASE = 'wss://fool-online.maguravertigo.workers.dev/ws';

export function onlineWsUrl(room) {
  const code = encodeURIComponent(String(room || '').toUpperCase());
  return `${ONLINE_WS_BASE}?room=${code}`;
}