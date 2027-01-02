import { ysdk } from '../sdk/vk_sdk.js';
import { audio } from '../audio/audio_engine.js';
import { ASSETS } from '../assets.js';
import { t } from '../i18n/index.js';

/*
 * Лобби сетевой игры («ИГРА ПО СЕТИ»).
 *
 * Вкладки:
 *  - «Случайный соперник»: серверная очередь (как раньше), а строкой выше —
 *    тренировочный бот: он всегда виден в лобби и матч с ним начинается сразу,
 *    чтобы пустой список игроков не разочаровывал.
 *  - «Друзья»: друзья, которые уже запускали игру (VK friends.getAppUsers —
 *    их обычно десятки, не тысячи, поэтому список не нуждается в виртуализации;
 *    рендерим не более 100 строк). Вызовы друзей (challenge + ready-check)
 *    добавит следующая серверная фаза лобби.
 */
const FRIENDS_RENDER_CAP = 100;

export class OnlineLobby {
  constructor({ onPlayRandom, onPlayBot, onInviteFriend } = {}) {
    this._onPlayRandom = onPlayRandom || null;
    this._onPlayBot = onPlayBot || null;
    this._onInviteFriend = onInviteFriend || null;
    this.el = null;
    this._friendsLoaded = false;
    this._onKeyDown = (e) => {
      if (e.key === 'Escape' && this.isOpen) this.hide();
    };
  }

  get isOpen() {
    return !!(this.el && this.el.style.display === 'flex');
  }

  show() {
    this._build();
    this.el.style.display = 'flex';
    window.addEventListener('keydown', this._onKeyDown);
  }

  hide() {
    if (!this.el) return;
    this.el.style.display = 'none';
    window.removeEventListener('keydown', this._onKeyDown);
  }

  destroy() {
    this.hide();
    if (this.el?.parentNode) this.el.parentNode.removeChild(this.el);
    this.el = null;
    this._friendsLoaded = false;
  }

  _build() {
    if (this.el) return;

    const el = document.createElement('div');
    el.className = 'mm-overlay online-lobby-overlay';
    el.innerHTML = `
      <div class="mm-overlay__box online-lobby__box">
        <div class="mm-overlay__header">
          <div class="mm-overlay__title">${t('online.lobby.title')}</div>
          <button type="button" class="mm-btn mm-btn--small" data-lobby-close>${t('dialog.cancel')}</button>
        </div>
        <div class="online-lobby__tabs" role="tablist">
          <button type="button" class="mm-btn mm-btn--small mm-btn--primary" data-lobby-tab="random">${t('online.lobby.tabRandom')}</button>
          <button type="button" class="mm-btn mm-btn--small" data-lobby-tab="friends">${t('online.lobby.tabFriends')}</button>
        </div>
        <div class="mm-overlay__body mm-overlay__body--scroll" data-lobby-panel="random">
          <div class="lobby-row">
            <img class="lobby-row__avatar lobby-row__avatar--bot" alt="" draggable="false">
            <div class="lobby-row__meta">
              <div class="lobby-row__name"></div>
              <div class="lobby-row__desc">${t('online.lobby.botDesc')}</div>
            </div>
            <button type="button" class="mm-btn mm-btn--small mm-btn--primary" data-lobby-play-bot>${t('online.lobby.playBot')}</button>
          </div>
          <div class="lobby-row">
            <span class="lobby-row__avatar lobby-row__avatar--empty">?</span>
            <div class="lobby-row__meta">
              <div class="lobby-row__name">${t('online.lobby.tabRandom')}</div>
              <div class="lobby-row__desc">${t('online.lobby.randomDesc')}</div>
            </div>
            <button type="button" class="mm-btn mm-btn--small mm-btn--primary" data-lobby-play-random>${t('online.lobby.findOpponent')}</button>
          </div>
        </div>
        <div class="mm-overlay__body mm-overlay__body--scroll" data-lobby-panel="friends" style="display:none">
          <div class="online-lobby__friends-status" data-friends-status>${t('online.lobby.friendsLoading')}</div>
          <div data-friends-list></div>
          <div class="online-lobby__note">${t('online.lobby.challengeSoon')}</div>
        </div>
        <div class="mm-overlay__footer" data-lobby-friends-footer style="display:none">
          <button type="button" class="mm-btn mm-btn--small" data-lobby-invite>${t('online.lobby.inviteFriend')}</button>
        </div>
      </div>`;

    const botImg = el.querySelector('.lobby-row__avatar--bot');
    botImg.src = ASSETS.jokerSetOk;
    el.querySelector('.lobby-row__name').textContent = t('online.botName');

    const panels = {
      random: el.querySelector('[data-lobby-panel="random"]'),
      friends: el.querySelector('[data-lobby-panel="friends"]'),
    };
    const tabs = {
      random: el.querySelector('[data-lobby-tab="random"]'),
      friends: el.querySelector('[data-lobby-tab="friends"]'),
    };
    const friendsFooter = el.querySelector('[data-lobby-friends-footer]');

    const activateTab = (name) => {
      for (const key of Object.keys(panels)) {
        panels[key].style.display = key === name ? '' : 'none';
        tabs[key].classList.toggle('mm-btn--primary', key === name);
      }
      friendsFooter.style.display = name === 'friends' ? 'flex' : 'none';
      if (name === 'friends' && !this._friendsLoaded) {
        this._friendsLoaded = true;
        this._loadFriends();
      }
    };
    tabs.random.addEventListener('click', () => { audio.playSfx('tap'); activateTab('random'); });
    tabs.friends.addEventListener('click', () => { audio.playSfx('tap'); activateTab('friends'); });

    el.querySelector('[data-lobby-close]').addEventListener('click', () => {
      audio.playSfx('tap_up');
      this.hide();
    });
    el.addEventListener('click', (e) => { if (e.target === el) this.hide(); });

    el.querySelector('[data-lobby-play-bot]').addEventListener('click', () => {
      audio.playSfx('tap');
      this.hide();
      this._onPlayBot?.();
    });
    el.querySelector('[data-lobby-play-random]').addEventListener('click', () => {
      audio.playSfx('tap');
      this.hide();
      this._onPlayRandom?.();
    });
    el.querySelector('[data-lobby-invite]').addEventListener('click', () => {
      audio.playSfx('tap');
      this._onInviteFriend?.();
    });

    // В body, а не в #scene: #main-menu — fixed с большим z-index поверх сцены,
    // лобби должно лежать выше меню (CSS: .online-lobby-overlay fixed, z-index 600).
    document.body.appendChild(el);
    this.el = el;
  }

  async _loadFriends() {
    const statusEl = this.el.querySelector('[data-friends-status]');
    const listEl = this.el.querySelector('[data-friends-list]');
    const setStatus = (text) => { if (statusEl) statusEl.textContent = text; };

    if (!ysdk.sdk) {
      setStatus(t('online.lobby.friendsUnavailable'));
      return;
    }

    try {
      const res = await ysdk.sdk.send('VKWebAppCallAPIMethod', {
        method: 'friends.getAppUsers',
        params: {},
      });
      const raw = res?.response ?? res;
      const items = Array.isArray(raw) ? raw : (raw?.items || []);
      const ids = items
        .map((it) => (typeof it === 'number' ? it : it?.id))
        .filter((id) => typeof id === 'number' && id > 0);

      if (!ids.length) {
        setStatus(t('online.lobby.friendsEmpty'));
        return;
      }

      // Имена/фото — VKWebAppGetUserInfo пачками по 100 id (ответ на несколько
      // id может лежать в res / res.response / res.result в зависимости от платформы).
      const users = [];
      for (let i = 0; i < ids.length; i += 100) {
        const chunk = ids.slice(i, i + 100);
        const info = await ysdk.sdk.send('VKWebAppGetUserInfo', { user_ids: chunk.join(',') });
        const arr = Array.isArray(info) ? info
          : (info?.result || info?.response || (info?.id ? [info] : []));
        if (Array.isArray(arr)) users.push(...arr);
      }

      if (!users.length) {
        setStatus(t('online.lobby.friendsEmpty'));
        return;
      }

      setStatus('');
      const shown = users.slice(0, FRIENDS_RENDER_CAP);
      for (const user of shown) {
        listEl.appendChild(this._friendRow(user));
      }
      if (users.length > shown.length) {
        const more = document.createElement('div');
        more.className = 'online-lobby__note';
        more.textContent = `+${users.length - shown.length}`;
        listEl.appendChild(more);
      }
    } catch (err) {
      console.info('[lobby] friends unavailable', err);
      setStatus(t('online.lobby.friendsUnavailable'));
    }
  }

  _friendRow(user) {
    const row = document.createElement('div');
    row.className = 'lobby-row';

    const name = `${user.first_name || user.firstName || ''} ${user.last_name || user.lastName || ''}`.trim()
      || user.name || t('menu.player');
    const photo = user.photo_200 || user.photo_100 || user.photo || null;

    if (photo) {
      const img = document.createElement('img');
      img.className = 'lobby-row__avatar';
      img.src = photo;
      img.alt = '';
      img.draggable = false;
      img.onerror = () => img.remove();
      row.appendChild(img);
    } else {
      const span = document.createElement('span');
      span.className = 'lobby-row__avatar lobby-row__avatar--empty';
      span.textContent = name.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?';
      row.appendChild(span);
    }

    const meta = document.createElement('div');
    meta.className = 'lobby-row__meta';
    const nameEl = document.createElement('div');
    nameEl.className = 'lobby-row__name';
    nameEl.textContent = name;
    meta.appendChild(nameEl);
    row.appendChild(meta);
    return row;
  }
}
