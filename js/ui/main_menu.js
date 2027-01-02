import { ysdk } from '../sdk/vk_sdk.js';
import { DEV_MODE } from '../game/constants.js';
import { APP_TEST_VERSION } from '../game/version.js';
import { audio } from '../audio/audio_engine.js';
import { withLoading } from './loading_overlay.js';
import { ASSETS, svgInstance } from '../assets.js';
import { GameSettings, saveSettings } from '../game/settings.js';
import {
    Progress, saveProgress, claimQuestReward, resetQuests,
    activeOrder, currentQuestStage, QUEST_STAGES,
    PRICES, isPurchased, purchaseItem,
    claimableRanks,
    markStyleItemSeen, isStyleItemSeen, hasUnseenStyleItems,
    getTempMatchesLeft, isTempItem,
    isAchievementUnlocked, unlockAchievement, unlockedCount,
  } from '../game/progress.js';
import { showMessage, showConfirm } from './message_overlay.js';
import { spawnCard, clearCache, warmUpDeck } from '../game/card_cache.js';
import { Card } from '../game/card.js';

import { HudLayout } from './hud_layout.js';
import { uiScale } from './ui_scale.js';
import { bus } from '../core/event_bus.js';
import { attachTokenMark } from './fool_token_mark.js';
import {
  navigateLinear, navigateRows, focusElement, clearFocus, currentFocus,
  ensureFocus, focusableControls, isArrow, isActivate, linearDir, gridColumns,
  activateFocused,
} from './focus_nav.js';

import { t, getLang, getAvailableLangs } from '../i18n/index.js';
import { Tutorial } from './tutorial.js';

import { popPendingAchievement, peekPendingAchievement, getPendingAchievementNotices, acknowledgeAchievementNotices } from '../game/progress.js';
import { showFloatingAchievement, showFloatingAchievementGroup } from './achievement_banner.js';
import { checkCollectorAchievement } from '../game/achievements.js';

// Если SVG-файлы ещё не добавлены — используется эмодзи как fallback.
// Как только появятся assets/flags/ru.svg (en.svg, tr.svg) — картинка
// подхватится автоматически (по onerror → эмодзи).
const LANG_FLAGS_SVG = {
  ru: 'assets/flags/ru.svg',
  en: 'assets/flags/en.svg',
  tr: 'assets/flags/tr.svg',
};
const LANG_FLAGS_EMOJI = { ru: '🇷🇺', en: '🇬🇧', tr: '🇹🇷' };
// Возвращает HTML-строку с <img> (с onerror → эмодзи через замену на текст)
const langFlagHTML = (code) => {
  const svg = LANG_FLAGS_SVG[code];
  const emoji = LANG_FLAGS_EMOJI[code] || '🌐';
  if (!svg) return emoji;
  return `<img class="lang-flag" src="${svg}" alt="${code.toUpperCase()}" draggable="false"
    onerror="this.replaceWith(document.createTextNode('${emoji}'))">`;
};

export class MainMenu {
  constructor({ onStartGame, onStartOnline, onAdOpen, onAdClose, fade = null }) {
    this.onStartGame = onStartGame;
    this.onStartOnline = onStartOnline;
    this.onAdOpen = onAdOpen;
    this.onAdClose = onAdClose;
    this.fade = fade;
    this._selectedStyle = { shirt: 0, design: 0, suits: 0, table: 0, decor: 0 };

    this.el = document.createElement('div');
    this.el.id = 'main-menu';
    this.el.innerHTML = `
      <div class="mm-bg"></div>

	<!-- ЛЕВЫЙ ВЕРХ: статистика -->
<div class="mm-top-left">
  <div class="mm-stat-block">
    <div class="mm-profile" data-profile>
      <span class="mm-profile__avatar" data-profile-avatar><span class="mm-profile__initials" data-profile-initials>?</span></span>
      <span class="mm-profile__name" data-profile-name>${t('menu.player')}</span>
    </div>
    <div class="mm-stat-row" data-stat="games"><span>${t('menu.games')}</span><b>${Progress.stats.games}</b></div>
    <div class="mm-stat-row" data-stat="wins"><span>${t('menu.wins')}</span><b>${Progress.stats.wins}</b></div>
    <div class="mm-stat-row" data-stat="losses"><span>${t('menu.losses')}</span><b>${Progress.stats.losses}</b></div>
    <div class="mm-stat-row" data-stat="draws"><span>${t('menu.draws')}</span><b>${Progress.stats.draws}</b></div>
    <div class="mm-stat-row" data-stat="bestWinStreak"><span>${t('menu.winStreak')}</span><b>${Progress.stats.bestWinStreak || 0}</b></div>
    <button type="button" class="mm-share-btn" data-share>${t('menu.share')}</button>
  </div>
</div>

	<!-- ПРАВЫЙ ВЕРХ: очки стиля + кнопка КАК ИГРАТЬ -->
<div class="mm-top-right">
  <div class="mm-style-points">
    <span class="mm-style-points__label">${t('menu.stylePoints')}</span>
    <b class="mm-style-points__value">${Progress.stylePoints}</b>
  </div>
  <button class="mm-corner" data-open="help">${t('menu.help')}</button>
  <button class="mm-corner mm-corner--fs" data-fs-toggle title="${t('menu.fullscreen')}"></button>
</div>

	<!-- ЦЕНТР: лого, кнопки, автор -->
<div class="mm-center">
  <div class="mm-logo"></div>
  <div class="mm-buttons">
    <button class="mm-btn mm-btn--mode" data-mode="podkidnoy"></button>
    <button class="mm-btn mm-btn--mode" data-mode="perevodnoy"></button>
  </div>
  <div class="mm-author">${t('menu.author')}</div>
</div>

	<!-- ЛЕВЫЙ НИЗ: снизу вверх — НАСТРОЙКИ, ОБ ИГРЕ -->
<div class="mm-bottom-left">
  <button class="mm-corner mm-corner--auth" data-auth="login" style="display:none">${t('auth.button')}</button>
  <button class="mm-corner" data-open="settings">${t('menu.settings')}</button>
  <button class="mm-corner" data-open="about">${t('menu.about')}</button>
  <button class="mm-corner mm-corner--lang" data-open="lang" title="${t('menu.language')}">${langFlagHTML(getLang())}</button>
</div>

	<!-- ПРАВЫЙ НИЗ: снизу вверх — МАГАЗИНЧИК, СТИЛЬ, КВЕСТ, ДОСТИЖЕНИЯ -->
<div class="mm-bottom-right">
  <button class="mm-corner" data-open="shop">${t('menu.shop')}</button>
  <button class="mm-corner" data-open="style">${t('menu.style')}</button>
  <button class="mm-corner mm-corner--quest" data-open="quest">${t('menu.quest')}</button>
  <button class="mm-corner mm-corner--achieve" data-open="achieve" title="${t('menu.achieve')}"></button>
  <button class="mm-corner" data-online>${t('menu.online')}</button>
</div>   `
	;
	this.el.style.display = 'none';
	document.getElementById('scene').appendChild(this.el);

    // фон
    this.el.querySelector('.mm-bg').style.backgroundImage = `url("${ASSETS.mainMenuBg}")`;

    // Хелпер: вернуть языковую версию ассета (все 3 версии есть).
    const pickLang = (m) => (m && typeof m === 'object') ? m[getLang()] || m.ru : m;

    // Лого
    const img = document.createElement('img');
    img.src = pickLang(ASSETS.logos);
    img.alt = 'Fool';
    img.style.cssText = 'display:block;max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain;pointer-events:none;';
    img.onerror = () => {
      console.warn('[logo] failed to load:', img.src);
      img.style.visibility = 'hidden';
    };
    this.el.querySelector('.mm-logo').appendChild(img);

    // Кнопки режимов
    const modeMaps = {
      podkidnoy: ASSETS.btnPodkidnoy,
      perevodnoy: ASSETS.btnPerevodnoy,
    };
    this.el.querySelectorAll('[data-mode]').forEach(btn => {
      const src = pickLang(modeMaps[btn.dataset.mode]);
      if (!src) return;
      const im = document.createElement('img');
      im.src = src;
      im.alt = '';
      im.draggable = false;
      im.onerror = () => {
        console.warn('[mode-btn] failed to load:', im.src);
        im.style.visibility = 'hidden';
      };
      btn.appendChild(im);
    });

    this.el.querySelectorAll('[data-mode]').forEach(btn =>
      btn.addEventListener('click', () => {
        if (this._activeOverlay) return;
		audio.playSfx('switch');
        this.onStartGame?.(btn.dataset.mode);
      })
    );

    // Онлайн: одна кнопка — сервер сам подберёт соперника.
    this.el.querySelector('[data-online]')?.addEventListener('click', () => {
      if (this._activeOverlay) return;
      audio.playSfx('switch');
      this.onStartOnline?.();
    });

	this.el.querySelectorAll('[data-open]').forEach(btn =>
	  btn.addEventListener('click', () => {
		if (this._activeOverlay) return;
		audio.playSfx('tap');
		this._openOverlay(btn.dataset.open);
	  })
	);
    const authBtn = this.el.querySelector('[data-auth="login"]');
    if (authBtn) {
      authBtn.addEventListener('click', () => {
        if (this._activeOverlay) return;
        this._onAuthClick();
      });
    }
    const fsBtn = this.el.querySelector('[data-fs-toggle]');
    if (fsBtn) {
      // Иконка + текстовая подпись, как у остальных боковых кнопок:
      // подпись показывает, что будет при нажатии («На весь экран» / «В окно»)
      const fsImg = document.createElement('img');
      fsImg.src = ASSETS.fullscreenIcon;
      fsImg.alt = '';
      fsImg.draggable = false;
      fsImg.style.cssText =
        'display:block;height:1.15em;width:auto;object-fit:contain;pointer-events:none;';
      fsImg.onerror = () => {
        // Фолбэк — если иконка не загрузилась, остаётся текстовая подпись
        fsImg.remove();
      };
      fsBtn.appendChild(fsImg);
      const fsLabel = document.createElement('span');
      fsLabel.className = 'mm-corner--fs__label';
      fsBtn.appendChild(fsLabel);

      const updateIcon = () => {
        const on = document.fullscreenElement ||
                   ysdk.getFullscreenStatus() === 'on';
        const label = on ? t('fullscreen.exit') : t('fullscreen.enter');
        fsLabel.textContent = label;
        fsBtn.setAttribute('title', label);
        fsBtn.dataset.state = on ? 'on' : 'off';
      };
      updateIcon();

// iOS Safari не поддерживает полноэкранный режим для веб-страниц.
// Прячем кнопку на iOS — она бессмысленна.
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
              (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

if (isIOS) {
  fsBtn.style.display = 'none';
} else {
  fsBtn.addEventListener('click', async () => {
    audio.playSfx('tap');
    const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);

    try {
      if (isFs) {
        const exitFn = document.exitFullscreen || document.webkitExitFullscreen;
        if (exitFn) await exitFn.call(document);
      } else {
        const el = document.documentElement;
        const reqFn = el.requestFullscreen || el.webkitRequestFullscreen;
        if (reqFn) {
          await reqFn.call(el);
        } else {
          // Фолбэк через SDK (если нативный API недоступен)
          await ysdk.requestFullscreen();
        }
      }
    } catch (e) {
      console.warn('[fs] toggle error:', e);
		showMessage(
		  t('fullscreen.error'),
		  { title: t('fullscreen.enter') }
		);
    }
    setTimeout(() => {
      updateIcon();
      this._layoutAll(); // <-- ДОБАВИТЬ ЭТО
      if (window.__app && window.__app._relayoutAll) window.__app._relayoutAll(); // <-- И ЭТО
    }, 300);
  });
}

      document.addEventListener('fullscreenchange', updateIcon);
      document.addEventListener('webkitfullscreenchange', updateIcon);
    }

    // --- Поделиться: нативное приглашение друзей попробовать игру ---
    const shareBtn = this.el.querySelector('[data-share]');
    if (shareBtn) {
      shareBtn.addEventListener('click', async () => {
        if (this._activeOverlay) return;
        audio.playSfx('tap');
        if (!ysdk.sdk) {
          showMessage(t('share.unavailable'), { title: t('menu.share') });
          return;
        }
        const res = await ysdk.showInviteBox({
          message: t('share.inviteMessage'),
          requestKey: `menu-share-${Date.now().toString(36)}`,
        });
        if (res?.success) {
          showMessage(t('share.sent'), { title: t('menu.share') });
        } else if (res?.error) {
          // Отмена нативного диалога или сбой платформы — без лишних окон
          console.info('[ui] invite cancelled/failed', res.error?.error_msg || res.error);
        }
      });
    }

    // --- Профиль игрока: аватар + имя (подгружается асинхронно) ---
    this._updateProfile(ysdk.player);
    if (!ysdk.player) this._loadProfile();

    this._overlays = { about: null, shop: null, settings: null, style: null, quest: null, help: null, lang: null };
    this._activeOverlay = null;
    this._previewOverlay = null;
    this._shopCategory = null;
	
	const sceneEl = document.getElementById('scene');
	this.hud = new HudLayout(sceneEl);

	// Реагируем на изменение размера #scene, а не окна —
	// так ловим и F11, и смену ориентации, и появление рекламы
	this._ro = new ResizeObserver(() => {
	  if (this.el.style.display !== 'none') this._layoutAll();
	});
	this._ro.observe(sceneEl);
	

	
    // после создания DOM:
    this._cacheRefs();
    this._layoutAll();
	this._setupKeyboardNav();
  }
_cacheRefs() {
  this.refs = {
    center:   this.el.querySelector('.mm-center'),
    logo:     this.el.querySelector('.mm-logo'),
    btn0:     this.el.querySelector('[data-mode="podkidnoy"]'),
    btn1:     this.el.querySelector('[data-mode="perevodnoy"]'),
    author:   this.el.querySelector('.mm-author'),
    stats:    this.el.querySelector('.mm-top-left .mm-stat-block'),
    stylePts: this.el.querySelector('.mm-top-right .mm-style-points'),
    helpBtn:  this.el.querySelector('.mm-top-right [data-open="help"]'),
    sideL:    this.el.querySelectorAll('.mm-bottom-left .mm-corner'),
    sideR:    this.el.querySelectorAll('.mm-bottom-right .mm-corner'),
	questBtn: this.el.querySelector('[data-open="quest"]'),
	fsBtn: this.el.querySelector('[data-fs-toggle]'),
	authBtn: this.el.querySelector('[data-auth="login"]'),
	achieveBtn: this.el.querySelector('[data-open="achieve"]'),
  };
}
_layoutAll() {
  this.hud.update();
  const H = this.hud;

  // --- Лого ---
  const lg = H.rectLogo();
  Object.assign(this.refs.logo.style, {
    position: 'absolute',
    left:   lg.left   + 'px',
    top:    lg.top    + 'px',
    width:  lg.width  + 'px',
    height: lg.height + 'px',
  });

  // --- Кнопки режимов ---
  const b0 = H.rectBtn0();
  const b1 = H.rectBtn1();
  for (const [el, r] of [[this.refs.btn0, b0], [this.refs.btn1, b1]]) {
    Object.assign(el.style, {
      position: 'absolute',
      left:   r.left + 'px',
      top:    r.top  + 'px',
      width:  r.width + 'px',
      height: r.height + 'px',
    });
    const img = el.querySelector('img');
    if (img) {
      img.style.padding   = '0';
      img.style.boxSizing = 'border-box';
      img.style.width     = 'auto';
      img.style.height    = '100%';
      img.style.maxWidth  = '100%';
      img.style.objectFit = 'contain';
      img.style.display   = 'block';
    }
  }

  // --- Автор ---
  const au = H.rectAuthor();
  Object.assign(this.refs.author.style, {
    position: 'absolute',
    left: H.px(683) + 'px',
    top:  au.top + 'px',
    transform: 'translateX(-50%)',
    height: au.height + 'px',
    lineHeight: au.height + 'px',
    fontSize: H.s(14) + 'px',
  });
  // --- Статистика (левый верх) ---
  const st = H.rectStats();
  Object.assign(this.refs.stats.style, {
    position: 'absolute',
    left: st.left + 'px',
    top:  st.top  + 'px',
    width:  st.width + 'px',
    height: st.height + 'px',
    minWidth: '0',
    padding: `${H.s(14)}px ${H.s(18)}px`,
    boxSizing: 'border-box',
    fontSize: H.s(H.isMobile ? 22 : 16) + 'px',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
  });

  // --- Очки стиля (правый верх) ---
  const sp = H.rectStylePoints();
  Object.assign(this.refs.stylePts.style, {
    position: 'absolute',
    left: sp.left + 'px',
    top:  sp.top  + 'px',
    width:  sp.width + 'px',
    height: sp.height + 'px',
    minWidth: '0',
    padding: `${H.s(14)}px ${H.s(18)}px`,
    boxSizing: 'border-box',
    fontSize: H.s(H.isMobile ? 22 : 16) + 'px',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    justifyContent: 'center',
    textAlign: 'right',
  });

  // --- Кнопка КАК ИГРАТЬ ---
  if (this.refs.helpBtn) {
    const hp = H.rectHelpButton();
    Object.assign(this.refs.helpBtn.style, {
      position: 'absolute',
      left:   hp.left + 'px',
      top:    hp.top  + 'px',
      width:  hp.width + 'px',
      height: hp.height + 'px',
		fontSize: H.s(H.isMobile ? 26 : 15) + 'px',       // ← было 18 / 15
		padding: `${H.s(H.isMobile ? 12 : 8)}px ${H.s(H.isMobile ? 20 : 14)}px`,  // ← было 8/14
      boxSizing: 'border-box',
      whiteSpace: 'nowrap',
      overflow: 'visible',
      letterSpacing: H.s(1) + 'px',
    });
  }

  // --- Кнопка ДОСТИЖЕНИЯ (иконка звезды) ---
  if (this.refs.achieveBtn) {
    const ab = this.refs.achieveBtn;
    // добавляем <img> один раз
    if (!ab.querySelector('img')) {
      const im = document.createElement('img');
      im.src = ASSETS.starIcon;
      im.alt = '';
      im.draggable = false;
      im.style.cssText = 'display:block;width:60%;height:60%;object-fit:contain;pointer-events:none;';
      im.onerror = () => { im.remove(); ab.textContent = '★'; };
      ab.appendChild(im);
    }
    // размер/позиция — как у правых кнопок (это сделает visibleSideR-блок ниже)
  }

  // --- Кнопка "На весь экран" / "В окно" — под блоком статистики, слева ---
  if (this.refs.fsBtn) {
    const st = H.rectStats();
    const fsz = H.s(H.isMobile ? 64 : 56);
    const gap = H.s(10);
    Object.assign(this.refs.fsBtn.style, {
      position: 'absolute',
      left:  st.left + 'px',
      top:   (st.top + st.height + gap) + 'px',
      width:  'auto',
      height: fsz + 'px',
      fontSize: H.s(H.isMobile ? 26 : 17) + 'px',
      padding: `${H.s(10)}px ${H.s(14)}px`,
      boxSizing: 'border-box',
      whiteSpace: 'nowrap',
    });
  }

  // --- Боковые кнопки ---
const visibleSideL = [...this.refs.sideL].filter(el => el.style.display !== 'none');
const lb = H.rectLeftButtons(visibleSideL.length);
visibleSideL.forEach((el, i) => {
    const r = lb[i];
    Object.assign(el.style, {
      position: 'absolute',
      left:   r.left + 'px',
      top:    r.top  + 'px',
      width:  r.width + 'px',
      height: r.height + 'px',
      fontSize: H.s(H.isMobile ? 26 : 17) + 'px',
      padding: `${H.s(10)}px ${H.s(14)}px`,
      boxSizing: 'border-box',
    });
  });

const visibleSideR = [...this.refs.sideR].filter(el => el.style.display !== 'none');
const rb = H.rectRightButtons(visibleSideR.length);
visibleSideR.forEach((el, i) => {
    const r = rb[i];
    Object.assign(el.style, {
      position: 'absolute',
      left:   r.left + 'px',
      top:    r.top  + 'px',
      width:  r.width + 'px',
      height: r.height + 'px',
      fontSize: H.s(H.isMobile ? 26 : 17) + 'px',
      padding: `${H.s(10)}px ${H.s(14)}px`,
      boxSizing: 'border-box',
    });
  });

      // Кнопка-флаг языка — квадратная, компактная, выровнена по правому краю блока
    const langBtn = this.el.querySelector('[data-open="lang"]');
    if (langBtn && lb.length) {
      const size = lb[lb.length - 1].height;
      Object.assign(langBtn.style, {
        width:  size + 'px',
        height: size + 'px',
        padding: '0',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: H.s(H.isMobile ? 32 : 22) + 'px',
        lineHeight: '1',
        textAlign: 'center',
      });
    }
	
	// Защитная синхронизация флага с текущим языком
	if (langBtn) langBtn.innerHTML = langFlagHTML(getLang());
}

show() {
  this.el.style.display = 'block';
  this._refreshStats();
  this._updateProfile(ysdk.player);
  if (!ysdk.player) this._loadProfile();
  this._updateAuthButton();
  this._closeOverlay();
  this._layoutAll();
  bus.resume('ui.main-menu');
  this._checkPendingAchievement();
}
  hide() {
    this.el.style.display = 'none';
    this._closeOverlay();
    bus.pause('ui.main-menu');
  }

async _loadProfile() {
  if (this._profileLoading) return;
  this._profileLoading = true;
  try {
    const user = await ysdk.refreshPlayer();
    if (user) this._updateProfile(user);
  } catch { /* noop — остаётся имя «Игрок» */ }
  finally { this._profileLoading = false; }
}

_updateProfile(user) {
  const nameEl = this.el?.querySelector('[data-profile-name]');
  const avatarEl = this.el?.querySelector('[data-profile-avatar]');
  const initialsEl = this.el?.querySelector('[data-profile-initials]');
  if (!nameEl || !avatarEl) return;

  const full = ((user?.name || '')).trim();
  if (full) {
    nameEl.textContent = full;
    avatarEl.title = full;
    if (initialsEl) {
      initialsEl.textContent = full.split(/\s+/)
        .map(w => w[0]).slice(0, 2).join('').toUpperCase();
    }
  }
  if (user?.photo && !avatarEl.querySelector('img')) {
    const img = document.createElement('img');
    img.src = user.photo;
    img.alt = '';
    img.draggable = false;
    img.onerror = () => img.remove();
    avatarEl.appendChild(img);
  }
}

_refreshStats() {
  const set = (key, val) => {
    const b = this.el.querySelector(`.mm-stat-row[data-stat="${key}"] b`);
    if (b) b.textContent = val;
  };
  set('games',  Progress.stats.games);
  set('wins',   Progress.stats.wins);
  set('losses', Progress.stats.losses);
  set('draws',  Progress.stats.draws);
  set('bestWinStreak', Progress.stats.bestWinStreak || 0);

  const sp = this.el.querySelector('.mm-style-points__value');
  if (sp) sp.textContent = Progress.stylePoints;

  this._updateQuestBadge();
  this._updateFoolTokenMarks();
  this._updateStyleBadge();
}

  _updateAuthButton() {
    const btn = this.refs.authBtn;
    if (!btn) return;

    // В мок-режиме или без SDK — кнопку не показываем
    if (!ysdk.sdk) {
      btn.style.display = 'none';
      return;
    }

    // Если уже авторизован — скрываем (требование: не показывать предложение повторно)
    if (ysdk.isAuthorized()) {
      btn.style.display = 'none';
      return;
    }

    // Иначе — показываем
    btn.style.display = '';
  }

  async _onAuthClick() {
    audio.playSfx('tap');
    // Показываем диалог с пояснением преимуществ — требование 1.2.1
    showConfirm(t('auth.benefits'), {
      title: t('auth.title'),
      onConfirm: async () => {
        const player = await ysdk.authorize();

        if (player) {
          // Подтягиваем прогресс из облака
          try {
            const remote = await ysdk.loadProgress();
            if (remote && typeof remote.stylePoints === 'number') {
              Object.assign(Progress, remote);
              saveProgress();
            }
          } catch { /* noop */ }

          this._refreshStats();
          this._updateAuthButton();

          showMessage(t('auth.successText'), { title: t('auth.successTitle') });
        } else {
          showMessage(t('auth.failText'), { title: t('auth.failTitle') });
        }
      },
      onCancel: () => { /* отказ — продолжаем играть */ },
    });
  }

  _updateStyleBadge() {
    const btn = this.el.querySelector('[data-open="style"]');
    if (!btn) return;

    const hasNew = hasUnseenStyleItems();
    let badge = btn.querySelector('.new-badge');

    if (!hasNew) {
      if (badge) badge.remove();
      return;
    }
    if (badge) return;

    badge = document.createElement('img');
    badge.className = 'new-badge';
    badge.src = ASSETS.newOneIcon;
    badge.alt = '';
    badge.draggable = false;
    btn.appendChild(badge);
  }

_updateQuestBadge() {
  const btn = this.refs.questBtn;
  if (!btn) return;

  const hasPending = claimableRanks().length > 0;
  let chip = btn.querySelector('.poker-chip');

  if (!hasPending) {
    if (chip) chip.remove();
    return;
  }
  if (chip) return;

  chip = document.createElement('div');
  chip.className = 'poker-chip';
  chip.style.webkitMaskImage = `url("${ASSETS.pokerChip}")`;
  chip.style.maskImage =       `url("${ASSETS.pokerChip}")`;
  btn.appendChild(chip);
}

  _updateFoolTokenMarks() {
    // --- Кнопки режимов ---
    const buttons = this.el.querySelectorAll('[data-mode]');
    const token = Progress.foolToken;

    // снимаем все старые метки
    for (const btn of buttons) {
      btn.querySelectorAll(':scope > .fool-token').forEach(el => el.remove());
      const modeWins = Progress.stats.expertWins?.[btn.dataset.mode] || 0;
      let wins = btn.querySelector(':scope > .expert-win-mark');
      if (modeWins <= 0) {
        wins?.remove();
        continue;
      }
      if (!wins) {
        wins = document.createElement('div');
        wins.className = 'expert-win-mark';
        wins.setAttribute('aria-label', 'Победы над экспертом');
        wins.innerHTML = `<span class="expert-win-mark__count"></span><img src="${ASSETS.starIcon}" alt="" draggable="false">`;
        btn.appendChild(wins);
      }
      wins.querySelector('.expert-win-mark__count').textContent = String(modeWins);
      wins.title = `${modeWins} ${t('menu.expertWins')}`;
      const markSize = this.hud.s(uiScale.isMobile ? 80.64 : 72);
      wins.style.setProperty('--expert-star-size', `${markSize}px`);
      wins.style.setProperty('--expert-count-offset', `${markSize / 2 + this.hud.s(8)}px`);
    }

    if (token && token.owner === 'player') {
      const btn = this.el.querySelector(`[data-mode="${token.mode}"]`);
      if (btn) {
        const img = document.createElement('img');
        img.className = 'fool-token fool-token--tr';
        img.src = ASSETS.foolToken;
        img.alt = '';
        img.draggable = false;
        const sizePx = this.hud.s(77.6);   // 0.8 × 97 (ref-px высоты кнопки)
        img.style.height = sizePx + 'px';
        img.style.width = 'auto';
        btn.appendChild(img);
      }
    }

    // --- Обновляем метки на джокерах, если они уже построены ---
    const aboutJoker = this.el.querySelector('.mm-about-joker');
    if (aboutJoker) attachTokenMark(aboutJoker, {
      side: 'cpu', corner: 'br',
      heightCss: 'calc(60px * var(--ui))'
    });

    const shopJoker = this.el.querySelector('.shop-joker-wrap');
    if (shopJoker) attachTokenMark(shopJoker, {
      side: 'cpu', corner: 'br',
      heightCss: 'calc(60px * var(--ui))'
    });
  }

  /* ---------------- оверлеи ---------------- */

  _openOverlay(name) {
    // Запомнить позицию в меню и способ открытия (клавиатура/мышь)
    this._navReturnPos = { ...this._navPos };
    this._navReturnWasKeyboard = this._lastInputWasKeyboard === true;

    if (name === 'settings') return this._openSettings();
    if (name === 'style')    return this._openStyle();
    if (name === 'quest')    return this._openQuest();
	if (name === 'help')     return this._openHelp();
	if (name === 'shop')     return this._openShop();
	if (name === 'lang')     return this._openLang();
	if (name === 'achieve')  return this._openAchievements();
    const ov = this._getSimpleOverlay(name);
    if (!ov) return;
    ov.style.display = 'flex';
    this._activeOverlay = ov;
    requestAnimationFrame(() => this._autoFocusOverlay(ov));
  }
  _closeOverlay() {
    if (this._previewOverlay) { this._previewOverlay.remove(); this._previewOverlay = null; }

    const activeOv = this._activeOverlay;
    if (activeOv) {
      activeOv.style.display = 'none';
      // Снимаем фокус только внутри закрываемого оверлея
      clearFocus(activeOv);
      this._activeOverlay = null;
    }
    this._overlayNavEl = null;

    // Восстановление фокуса в меню — «remember cursor»
    const pos = this._navReturnPos;
    const wasKbd = this._navReturnWasKeyboard;
    this._navReturnPos = null;
    this._navReturnWasKeyboard = false;

    if (pos && this._grid) {
      this._navPos = pos;
      clearFocus(this.el);
      this._navEl = this._navCellEl?.(this._grid[pos.r]?.[pos.c]) || null;
      if (this._navEl && wasKbd) this._navEl.classList.add('kbd-focus');
    }

    // Сброс внутренних навигаторов оверлеев
    this._settingsNav = null;
    this._questNav = null;
    this._styleNav = null;
    this._shopPendingFocus = null;
  }
  _getSimpleOverlay(name) {
    if (this._overlays[name]) return this._overlays[name];
    let el = null;
    if (name === 'about') el = this._buildAbout();
    if (el) { this.el.appendChild(el); this._overlays[name] = el; }
    return el;
  }

  _setupKeyboardNav() {
    // ---- Сетка 5×3 (сверху вниз, слева направо). null = пустая ячейка ----
    // Схематическая сетка 5×3: левые/правые кнопки по колонкам,
    // режимы по центру. «Подкидной» стоит на уровне «Об игре» и «Квеста».
    this._grid = [
      ['fs',       null,       'help'],
      ['lang',     null,       'achieve'],
      ['about',    'mode0',    'quest'],
      ['settings', 'mode1',   'style'],
      ['auth',     null,       'shop'],
    ];
    this._navPos = { r: 3, c: 1 }; // стартовый фокус — «Переводной»
    this._navEl = null;
    this._lastInputWasKeyboard = false;
    this._navReturnPos = null;
    this._navReturnWasKeyboard = false;

    this._navCellEl = (id) => {
      if (!id) return null;
      switch (id) {
        case 'auth':     return this.el.querySelector('[data-auth="login"]');
        case 'fs':       return this.el.querySelector('[data-fs-toggle]');
        case 'help':     return this.el.querySelector('[data-open="help"]');
        case 'quest':    return this.el.querySelector('[data-open="quest"]');
        case 'style':    return this.el.querySelector('[data-open="style"]');
        case 'shop':     return this.el.querySelector('[data-open="shop"]');
        case 'about':    return this.el.querySelector('[data-open="about"]');
        case 'settings': return this.el.querySelector('[data-open="settings"]');
        case 'mode0':    return this.el.querySelector('[data-mode="podkidnoy"]');
        case 'mode1':    return this.el.querySelector('[data-mode="perevodnoy"]');
		case 'lang':     return this.el.querySelector('[data-open="lang"]');
		case 'achieve':  return this.el.querySelector('[data-open="achieve"]');
      }
      return null;
    };
    const cellEl = this._navCellEl;

    const rows = this._grid.length;
    const cols = this._grid[0].length;
    const mod  = (n, m) => ((n % m) + m) % m;
    const isEmpty = (r, c) => {
      const id = this._grid[r]?.[c];
      const el = id && cellEl(id);
      return !el || el.disabled || el.hidden || getComputedStyle(el).display === 'none';
    };

    // Для ↑/↓: гравитация в направлении dy с wrap (зацикливаем).
    const findInColumnDir = (c, startRow, dy) => {
      let r = mod(startRow, rows);
      for (let i = 0; i < rows; i++) {
        if (!isEmpty(r, c)) return r;
        r = mod(r + dy, rows);
      }
      return -1;
    };

    // Для ←/→: гравитация вниз; если до конца пусто — вверх до ближайшей.
    const findInColumnVert = (c, startRow) => {
      for (let r = startRow; r < rows; r++) {
        if (!isEmpty(r, c)) return r;
      }
      for (let r = startRow - 1; r >= 0; r--) {
        if (!isEmpty(r, c)) return r;
      }
      return -1;
    };

    const focusCurrent = () => {
      clearFocus(this.el);
      if (!window.__lastInputWasKeyboard) return; // Фокус только от клавиатуры
      this._navEl = cellEl(this._grid[this._navPos.r]?.[this._navPos.c]);
      if (this._navEl) this._navEl.classList.add('kbd-focus');
    };

    const moveH = (dx) => {
      const { r, c } = this._navPos;
      let nc = mod(c + dx, cols);
      let nr = findInColumnVert(nc, r);

      // Если столбец полностью пустой — идём дальше в том же направлении
      if (nr < 0) {
        for (let k = 1; k < cols; k++) {
          nc = mod(nc + dx, cols);
          nr = findInColumnVert(nc, r);
          if (nr >= 0) break;
        }
      }
      if (nr < 0) return;
      this._navPos = { r: nr, c: nc };
      focusCurrent();
    };

    const moveV = (dy) => {
      const { r, c } = this._navPos;
      let nr = mod(r + dy, rows);
      // Гравитация в направлении dy (с wrap)
      const fr = findInColumnDir(c, nr, dy);
      if (fr < 0) return;
      this._navPos = { r: fr, c };
      focusCurrent();
    };

    focusCurrent();

    window.addEventListener('keydown', (e) => {
      if (document.body.classList.contains('game-in-ad')) { e.preventDefault(); return; }
      if (this.el.style.display === 'none') return;

      // === Модалки поверх оверлея (подтверждение покупки/квеста) ===
      if (document.querySelector('.msg-overlay')) {
        this._navigateMsg(e);
        return;
      }

      // === Предпросмотр стиля ===
      // Enter/Space — закрыть. Esc обрабатывается в app.js через _onEscape.
      if (this._previewOverlay) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          // пока висит лоадер — игнорируем
          if (document.querySelector('.loading-overlay')) return;
          this._lastInputWasKeyboard = true;
          audio.playSfx('tap_up');
          this._previewOverlay.remove();
          this._previewOverlay = null;
        }
        return;
      }

      // === Оверлей открыт — обрабатываем навигацию в нём ===
      if (this._activeOverlay) {
		// Выбор языка
		if (this._activeOverlay.querySelector('.mm-langs')) {
		  this._navigateLang(e);
		  return;
		}
        // Магазин — категории или витрина
        if (this._activeOverlay.querySelector('.shop-box')) {
          this._navigateShop(e);
          return;
        }
		// Справка — прокрутка контента + кнопки ↑/↓/В МЕНЮ
        if (this._activeOverlay.querySelector('.help-body')) {
          this._navigateHelp(e);
          return;
        }
		// Стиль — табы + плитки + кнопки
        if (this._activeOverlay.querySelector('.mm-tabs')) {
          this._navigateStyle(e);
          return;
        }
        // Настройки — сетка «строки + опции»
        if (this._activeOverlay.querySelector('.mm-rows')) {
          this._navigateSettings(e);
          return;
        }
        // Достижения — 5×2 плитки + кнопка закрытия
        if (this._activeOverlay.querySelector('.mm-achievements-grid')) {
          this._navigateAchievements(e);
          return;
        }
        // Квест — сетка 2×2 (claim/close сверху, reset снизу)
        if (this._activeOverlay.querySelector('.mm-quest-list')) {
          this._navigateQuest(e);
          return;
        }
        // Простые оверлеи (about, help-header и т.п.)
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          this._lastInputWasKeyboard = true;
          if (this._overlayNavEl) {
            audio.playSfx('tap');
            this._overlayNavEl.click();
          }
          return;
        }
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
          e.preventDefault();
          this._lastInputWasKeyboard = true;
        }
        return;
      }

      if (document.getElementById('game-over')) return;

      const isNavKey = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', ' '].includes(e.key);
      if (isNavKey && !this._lastInputWasKeyboard) {
        // Первый ввод с клавиатуры только включает режим курсора.
        // Точка входа — кнопка «Переводной», не произвольная боковая кнопка.
        this._lastInputWasKeyboard = true;
        this._navPos = { r: 3, c: 1 };
        focusCurrent();
        if (e.key.startsWith('Arrow')) {
          e.preventDefault();
          return;
        }
      }

      switch (e.key) {
        case 'ArrowUp':
          e.preventDefault();
          this._lastInputWasKeyboard = true;
          moveV(-1);
          return;
        case 'ArrowDown':
          e.preventDefault();
          this._lastInputWasKeyboard = true;
          moveV(+1);
          return;
        case 'ArrowLeft':
          e.preventDefault();
          this._lastInputWasKeyboard = true;
          moveH(-1);
          return;
        case 'ArrowRight':
          e.preventDefault();
          this._lastInputWasKeyboard = true;
          moveH(+1);
          return;
        case 'Enter':
        case ' ':
          e.preventDefault();
          this._lastInputWasKeyboard = true;
          if (this._navEl) { audio.playSfx('tap'); this._navEl.click(); }
          return;
      }
    });


    // Клик мышью — сбрасываем клавиатурный фокус
    this.el.addEventListener('pointerdown', (e) => {
      this._lastInputWasKeyboard = false;
      clearFocus(this.el);
      this._navEl = null;

      // Если открыт оверлей настроек — синхронизировать _settingsNav
      if (this._activeOverlay && this._activeOverlay.querySelector('.mm-rows')) {
        const opt = e.target.closest('.mm-opt');
        if (opt) {
          const rowEl = opt.closest('.mm-row');
          const rows = [...this._activeOverlay.querySelectorAll('.mm-row')];
          const idx = rows.indexOf(rowEl);
          // row 0 — кнопка «В МЕНЮ», строки настроек начинаются с 1
          if (idx >= 0) this._settingsNav = { row: idx + 1, col: 0 };
        } else if (e.target.closest('[data-close]')) {
          this._settingsNav = { row: 0, col: 0 };
        }
        return;
      }

      // Если открыт оверлей квеста — синхронизировать _questNav
      if (this._activeOverlay && this._activeOverlay.querySelector('.mm-quest-list')) {
        if (e.target.closest('[data-claim]'))      this._questNav = { row: 0, col: 0 };
        else if (e.target.closest('[data-close]')) this._questNav = { row: 0, col: 1 };
        else if (e.target.closest('[data-reset]')) this._questNav = { row: 1, col: 0 };
        return;
      }

      // Синхронизировать _navPos с кнопкой, на которую кликнули мышью
      const target = e.target.closest('[data-open], [data-mode], [data-fs-toggle], [data-auth="login"]');
      if (!target) return;
      let id = null;
      if (target.dataset.open) id = target.dataset.open;
      else if (target.dataset.auth === 'login') id = 'auth';
      else if (target.dataset.mode === 'podkidnoy') id = 'mode0';
      else if (target.dataset.mode === 'perevodnoy') id = 'mode1';
      else if (target.hasAttribute('data-fs-toggle')) id = 'fs';
      if (!id) return;
      for (let r = 0; r < this._grid.length; r++) {
        const c = this._grid[r].indexOf(id);
        if (c >= 0) { this._navPos = { r, c }; break; }
      }
    });


  }

  /* ---------------- ABOUT (с joker_lies) ---------------- */

  _buildAbout() {
    const el = document.createElement('div');
    el.className = 'mm-overlay';
	el.innerHTML = `
	  <div class="mm-overlay__box mm-overlay__box--about">
		<div class="mm-overlay__body mm-overlay__body--scroll">
		  <p>${t('about.text1')}</p>
		  <p>${t('about.text2')}</p>
		  <p>${t('about.text3')}</p>

		  <div class="mm-credits">
		    <div class="mm-credits__title">${t('credits.title')}</div>
		    <div class="mm-credits__row">
		      <b>${t('credits.cardbacks')}:</b>
		      designed by Freepik — Magnific
		    </div>
		    <div class="mm-credits__row">
		      <b>${t('credits.sfx')}:</b>
		      Freesound.org — AleXZavesa, Dan_AudioFile, EricsSoundschmiede,
		      HogantheLogan, Krnfa, Sidequesting, SoundFridge, Cmorris035,
		      Ienba (CC0 / CC BY 4.0)
		    </div>
		  </div>
		</div>
		<div class="mm-about-joker">
		  <img src="${ASSETS.jokerLies}" alt="">
		</div>
		<button class="mm-btn mm-btn--small" data-close>${t('about.close')}</button>
	  </div>`;
    this._bindClose(el);
	attachTokenMark(el.querySelector('.mm-about-joker'), {
      side: 'cpu', corner: 'br',
      heightCss: 'calc(60px * var(--ui))'
    });
    return el;
  }

  /* ---------------- HELP ---------------- */

  _openHelp() {
    let ov = this._overlays.help;
    if (!ov) {
      ov = document.createElement('div');
      ov.className = 'mm-overlay';
      ov.innerHTML = `
        <div class="mm-overlay__box mm-overlay__box--full">
          <div class="mm-overlay__header">
            <div class="mm-overlay__title">${t('help.title')}</div>
            <div class="help-nav">
			  <button class="mm-btn mm-btn--small mm-btn--primary" data-tutorial-btn>${t('help.tutorial')}</button>
              <button class="mm-btn mm-btn--small help-nav__btn" data-help-up title="${t('help.scrollUp')}">↑</button>
              <button class="mm-btn mm-btn--small help-nav__btn" data-help-down title="${t('help.scrollDown')}">↓</button>
              <button class="mm-btn mm-btn--small" data-close>${t('help.close')}</button>
            </div>
          </div>
          <div class="mm-overlay__body mm-overlay__body--scroll help-body">

            <div class="help-intro">${t('help.intro')}</div>

            <div class="help-section">
              <div class="help-section__title">${t('help.goal.title')}</div>
              <div class="help-section__text">${t('help.goal.text')}</div>
            </div>

            <div class="help-section">
              <div class="help-section__title">${t('help.start.title')}</div>
              <div class="help-section__text">${t('help.start.text')}</div>
            </div>

            <div class="help-section">
              <div class="help-section__title">${t('help.flow.title')}</div>
              <div class="help-section__text">${t('help.flow.text')}</div>
            </div>

            <div class="help-section">
              <div class="help-section__title">${t('help.modes.title')}</div>
              <div class="help-section__text">${t('help.modes.text')}</div>
            </div>

            <div class="help-section">
              <div class="help-section__title">${t('help.toss.title')}</div>
              <div class="help-section__row">
                <div class="help-coins">
                  <div class="help-coin">
                    <img src="${ASSETS.coinFrames[0]}" alt="">
                    <span>${t('help.toss.cpuLabel')}</span>
                  </div>
                  <div class="help-coin">
                    <img src="${ASSETS.coinFrames[4]}" alt="">
                    <span>${t('help.toss.playerLabel')}</span>
                  </div>
                </div>
                <div class="help-section__text">${t('help.toss.text')}</div>
              </div>
            </div>

            <div class="help-section">
              <div class="help-section__title">${t('help.token.title')}</div>
              <div class="help-section__row">
                <div class="help-section__img">
                  <img src="${ASSETS.foolToken}" alt="">
                </div>
                <div class="help-section__text">${t('help.token.text')}</div>
              </div>
            </div>

            <div class="help-section">
              <div class="help-section__title">${t('help.epi.title')}</div>
              <div class="help-section__row">
                <div class="help-section__img help-section__img--row">
                  <img src="${ASSETS.pogon}" alt="">
                  <img src="${ASSETS.galstuk}" alt="">
                </div>
                <div class="help-section__text">${t('help.epi.text')}</div>
              </div>
            </div>

            <div class="help-section">
              <div class="help-section__title">${t('help.points.title')}</div>
              <div class="help-section__row">
                <div class="help-section__img">
                  <img src="${ASSETS.jokerSetNice}" alt="">
                </div>
                <div class="help-section__text">${t('help.points.text')}</div>
              </div>
            </div>

            <div class="help-section">
              <div class="help-section__title">${t('help.quest.title')}</div>
              <div class="help-section__row">
                <div class="help-section__img">
                  <img src="${ASSETS.pokerChip}" alt="">
                </div>
                <div class="help-section__text">${t('help.quest.text')}</div>
              </div>
            </div>

            <div class="help-section">
              <div class="help-section__title">${t('help.shop.title')}</div>
              <div class="help-section__row">
                <div class="help-section__icons">
                  <img src="${ASSETS.shopIcons.shirt}" alt="">
                  <img src="${ASSETS.shopIcons.design}" alt="">
                  <img src="${ASSETS.shopIcons.suits}" alt="">
                  <img src="${ASSETS.shopIcons.table}" alt="">
                  <img src="${ASSETS.shopIcons.decor}" alt="">
                </div>
                <div class="help-section__text">${t('help.shop.text')}</div>
              </div>
            </div>

            <div class="help-section">
              <div class="help-section__title">${t('help.badges.title')}</div>
              <div class="help-section__row">
                <div class="help-section__img help-section__img--row">
                  <img src="${ASSETS.newOneIcon}" alt="">
                  <img src="${ASSETS.pokerChip}" alt="">
                </div>
                <div class="help-section__text">${t('help.badges.text')}</div>
              </div>
            </div>

            <div class="help-section">
              <div class="help-section__title">${t('help.expert.title')}</div>
              <div class="help-section__row">
                <div class="help-section__img"><img src="${ASSETS.starIcon}" alt=""></div>
                <div class="help-section__text">${t('help.expert.text')}</div>
              </div>
            </div>

            <div class="help-section">
              <div class="help-section__title">${t('help.settings.title')}</div>
              <div class="help-section__text">${t('help.settings.text')}</div>
            </div>

            <div class="help-section">
              <div class="help-section__title">${t('help.pause.title')}</div>
              <div class="help-section__text">${t('help.pause.text')}</div>
            </div>

            <div class="help-section">
              <div class="help-section__title">${t('help.mouse.title')}</div>
              <div class="help-section__text">${t('help.mouse.text')}</div>
            </div>

            <div class="help-section">
              <div class="help-section__title">${t('help.kb.title')}</div>
              <div class="help-section__text">${t('help.kb.text')}</div>
            </div>

            <div class="help-section">
              <div class="help-section__title">${t('help.tv.title')}</div>
              <div class="help-section__text">${t('help.tv.text')}</div>
            </div>

          </div>
        </div>`;
      this._bindClose(ov);
	  
      const tutBtn = ov.querySelector('[data-tutorial-btn]');
      if (tutBtn) {
        tutBtn.addEventListener('click', async () => {
          audio.playSfx('tap');
          const wasKeyboard = window.__lastInputWasKeyboard;
          const tut = new Tutorial();
          await tut.open({ mode: 'review' });

          // После закрытия — вернуть фокус на кнопку ОБУЧЕНИЕ
          if (wasKeyboard) {
            requestAnimationFrame(() => {
              if (tutBtn && ov.style.display !== 'none') {
                clearFocus(ov);
                tutBtn.classList.add('kbd-focus');
              }
            });
          }
        });
      }

      const helpBody = ov.querySelector('.help-body');
      const upBtn = ov.querySelector('[data-help-up]');
      const downBtn = ov.querySelector('[data-help-down]');
      if (upBtn) {
        upBtn.addEventListener('click', () => {
          audio.playSfx('tap_up');
          if (helpBody) helpBody.scrollBy({ top: -400, behavior: 'smooth' });
        });
      }
      if (downBtn) {
        downBtn.addEventListener('click', () => {
          audio.playSfx('tap_up');
          if (helpBody) helpBody.scrollBy({ top: +400, behavior: 'smooth' });
        });
      }

      this.el.appendChild(ov);
      this._overlays.help = ov;
    }
    ov.style.display = 'flex';
    this._activeOverlay = ov;
    requestAnimationFrame(() => this._autoFocusOverlay(ov, '[data-tutorial-btn]'));
  }

  _navigateHelp(e) {
    const ov = this._activeOverlay;
    if (!ov) return;

    this._lastInputWasKeyboard = true;
    e.preventDefault();

    // Один последовательный список: туториал → прокрутка вверх → вниз → в меню.
    // Любая стрелка двигает один шаг; прокрутка выполняется Enter на ↑/↓.
    const list = [
      ov.querySelector('[data-tutorial-btn]'),
      ov.querySelector('[data-help-up]'),
      ov.querySelector('[data-help-down]'),
      ov.querySelector('[data-close]'),
    ].filter(Boolean);
    if (!list.length) return;

    navigateLinear(ov, e, list, {
      initial: ov.querySelector('[data-tutorial-btn]'),
      scroll: true,
    });
  }

  _focusStyleDefault() {
    const ov = this._activeOverlay;
    if (!ov) return;
    clearFocus(ov);
    
    // Выходим, если это тач или мышь
    if (!window.__lastInputWasKeyboard) return;

    // Активный таб — точка входа
    const activeTab = ov.querySelector('.mm-tab--active') || ov.querySelector('.mm-tab');
    if (activeTab) activeTab.classList.add('kbd-focus');
  }

  _navigateStyle(e) {
    const ov = this._activeOverlay;
    if (!ov) return;

    this._lastInputWasKeyboard = true;
    e.preventDefault();

    if (!this._styleNav) this._styleNav = { level: 'tabs', tabIdx: 0, tileIdx: 0, footerIdx: 0 };
    const nav = this._styleNav;

    const tabs = [...ov.querySelectorAll('.mm-tab')];
    const tiles = [...ov.querySelectorAll('.mm-tile')];
    // Недоступные действия (например, «Случайный» без нескольких вариантов)
    // полностью исключаются из навигации, но остаются в разметке как disabled.
    const footer = [...ov.querySelectorAll('.mm-overlay__footer .mm-btn')]
      .filter(btn => !btn.disabled && !btn.hidden);

    const focusEl = (el) => focusElement(ov, el, { scroll: true });

    // Enter / Space
    if (e.key === 'Enter' || e.key === ' ') {
      const cur = ov.querySelector('.kbd-focus');
      if (cur) { audio.playSfx('tap'); cur.click(); }
      return;
    }

    // === Уровень ТАБЫ ===
    if (nav.level === 'tabs') {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const dir = e.key === 'ArrowRight' ? 1 : -1;
        const cur = ov.querySelector('.kbd-focus');
        const curIdx = Math.max(0, tabs.indexOf(cur));
        const nextIdx = (curIdx + dir + tabs.length) % tabs.length;
        nav.tabIdx = nextIdx;
        focusEl(tabs[nextIdx]);
      } else if (e.key === 'ArrowDown') {
        if (!tiles.length) return;
        nav.level = 'tiles';
        nav.tileIdx = 0;
        focusEl(tiles[0]);
      } else if (e.key === 'ArrowUp' && footer.length) {
        // Варп с верхнего ряда табов в нижний ряд доступных действий.
        nav.level = 'footer';
        nav.footerIdx = footer.length - 1;
        focusEl(footer[nav.footerIdx]);
      }
      return;
    }

    // === Уровень ПЛИТКИ ===
    if (nav.level === 'tiles') {
      if (!tiles.length) return;

      // Реальное число столбцов — по геометрии верхнего ряда
      const cols = gridColumns(tiles);

      const curRow = Math.floor(nav.tileIdx / cols);
      const curCol = nav.tileIdx % cols;
      const totalRows = Math.ceil(tiles.length / cols);
      const lastRowCols = tiles.length - (totalRows - 1) * cols;

      let nextIdx = nav.tileIdx;

      if (e.key === 'ArrowLeft') {
        const nc = (curCol - 1 + cols) % cols;
        let nr = curRow;
        if (nr === totalRows - 1 && nc >= lastRowCols && nr > 0) nr = nr - 1;
        nextIdx = nr * cols + nc;
      } else if (e.key === 'ArrowRight') {
        const nc = (curCol + 1) % cols;
        let nr = curRow;
        if (nr === totalRows - 1 && nc >= lastRowCols && nr > 0) nr = nr - 1;
        nextIdx = nr * cols + nc;
      } else if (e.key === 'ArrowUp') {
        if (curRow === 0) {
          nav.level = 'tabs';
          const activeTab = ov.querySelector('.mm-tab--active') || tabs[0];
          focusEl(activeTab);
          return;
        }
        nextIdx = (curRow - 1) * cols + curCol;
        if (nextIdx >= tiles.length) nextIdx = tiles.length - 1;
      } else if (e.key === 'ArrowDown') {
        if (curRow === totalRows - 1) {
          if (footer.length) {
            nav.level = 'footer';
            nav.footerIdx = 0;
            focusEl(footer[0]);
          }
          return;
        }
        nextIdx = (curRow + 1) * cols + curCol;
        if (nextIdx >= tiles.length) nextIdx = tiles.length - 1;
      }

      if (nextIdx !== nav.tileIdx && nextIdx >= 0 && nextIdx < tiles.length) {
        nav.tileIdx = nextIdx;
        focusEl(tiles[nextIdx]);
      }
      return;
    }

    // === Уровень FOOTER ===
    if (nav.level === 'footer') {
      if (!footer.length) return;

      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const dir = e.key === 'ArrowRight' ? 1 : -1;
        nav.footerIdx = (nav.footerIdx + dir + footer.length) % footer.length;
        focusEl(footer[nav.footerIdx]);
      } else if (e.key === 'ArrowUp') {
        if (!tiles.length) return;
        nav.level = 'tiles';
        nav.tileIdx = tiles.length - 1;
        focusEl(tiles[nav.tileIdx]);
      } else if (e.key === 'ArrowDown') {
        nav.level = 'tabs';
        const activeTab = ov.querySelector('.mm-tab--active') || tabs[0];
        focusEl(activeTab);
      }
      return;
    }
  }

_openLang() {
  let ov = this._overlays.lang;
  if (!ov) {
    ov = document.createElement('div');
    ov.className = 'mm-overlay';
    ov.innerHTML = `
      <div class="mm-overlay__box mm-overlay__box--lang">
        <div class="mm-overlay__title">${t('lang.title')}</div>
        <div class="mm-langs">
          ${getAvailableLangs().map(code => `
			<button class="mm-lang ${code === getLang() ? 'mm-lang--active' : ''}" data-lang="${code}">
			  <span class="mm-lang__flag">${langFlagHTML(code)}</span>
			  <span class="mm-lang__name">${t('lang.' + code)}</span>
			</button>
          `).join('')}
        </div>
        <button class="mm-btn mm-btn--small" data-close>${t('lang.close')}</button>
      </div>`;
    this._bindClose(ov);

    ov.querySelectorAll('[data-lang]').forEach(btn => {
      btn.addEventListener('click', () => {
        const code = btn.dataset.lang;
        if (code === getLang()) return;
        audio.playSfx('switch');
        try { localStorage.setItem('fool_lang', code); } catch {}
        location.reload();
      });
    });

    this.el.appendChild(ov);
    this._overlays.lang = ov;
  }
  ov.style.display = 'flex';
  this._activeOverlay = ov;
  requestAnimationFrame(() => this._autoFocusOverlay(ov, '[data-close]'));
}

  /* ---------------- SETTINGS ---------------- */

  _openSettings() {
    let ov = this._overlays.settings;
    if (!ov) { ov = this._buildSettings(); this.el.appendChild(ov); this._overlays.settings = ov; }
    this._refreshSettings(ov);
    ov.style.display = 'flex';
    this._activeOverlay = ov;
    this._settingsNav = { row: 0, col: 0 };   // 0 — кнопка «В МЕНЮ»
    requestAnimationFrame(() => this._autoFocusOverlay(ov, '[data-close]'));
  }
  _buildSettings() {
    const el = document.createElement('div');
    el.className = 'mm-overlay';
	el.innerHTML = `
	  <div class="mm-overlay__box mm-overlay__box--settings">
		<div class="mm-overlay__title">${t('settings.title')}</div>
		<div class="mm-rows"></div>
		<button class="mm-btn mm-btn--small" data-close>${t('settings.close')}</button>
	  </div>`;
    this._bindClose(el);
    const rows = el.querySelector('.mm-rows');
	rows.appendChild(this._makeRow(t('settings.sfx'), 'sfxEnabled', [
	  { label: t('settings.on'), val: true }, { label: t('settings.off'), val: false }]));
	rows.appendChild(this._makeRow(t('settings.music'), 'musicEnabled', [
	  { label: t('settings.on'), val: true }, { label: t('settings.off'), val: false }]));
	rows.appendChild(this._makeRow(t('settings.deckSize'), 'deckSize', [
	  { label: '36', val: 36 }, { label: '52', val: 52 }]));
	rows.appendChild(this._makeRow(t('settings.handLayout'), 'handLayout', [
	  { label: t('settings.fan'), val: 'fan' }, { label: t('settings.straight'), val: 'straight' }]));
	rows.appendChild(this._makeRow(t('settings.moveHints'), 'moveHints', [
	  { label: t('settings.on'), val: true }, { label: t('settings.off'), val: false }]));
	rows.appendChild(this._makeRow(t('settings.showDeckCounter'), 'showDeckCounter', [
	  { label: t('settings.on'), val: true }, { label: t('settings.off'), val: false }]));
	rows.appendChild(this._makeRow(t('settings.handedness'), 'handedness', [
	  { label: t('settings.rightHanded'), val: 'right' },
	  { label: t('settings.leftHanded'), val: 'left' }]));
	rows.appendChild(this._makeRow(t('settings.aiLevel'), 'aiLevel', [
	  { label: t('settings.aiNovice'), val: 1 },
	  { label: t('settings.aiNormal'), val: 2 },
	  { label: t('settings.aiExpert'), val: 3 }]));
    return el;
  }
  
_makeRow(labelText, key, options) {
  const row = document.createElement('div');
  row.className = 'mm-row';
  row.dataset.key = key;
  const lab = document.createElement('span');
  lab.className = 'mm-row__label';
  lab.textContent = labelText;
  row.appendChild(lab);
  const opts = document.createElement('div');
  opts.className = 'mm-row__options';
  for (const opt of options) {
    const b = document.createElement('button');
    b.className = 'mm-opt';
    b.dataset.val = String(opt.val);
    b.textContent = opt.label;
    b.addEventListener('click', async () => {
      audio.playSfx('switch');

      // Сначала оптимистично обновляем UI — визуальный отклик мгновенный,
      // даже если дальше будет await (fadeMusic) или перерисовка.
      GameSettings[key] = opt.val;
      this._refreshRow(row, key);
      saveSettings();

      const isMusic = (key === 'musicEnabled');
      const isSfx   = (key === 'sfxEnabled');

      if (isMusic) {
        // блокируем кнопки на время fade
        opts.querySelectorAll('.mm-opt').forEach(x => x.disabled = true);
        if (opt.val === true) await this._fadeMusic(true);
        else                  await this._fadeMusic(false);
        opts.querySelectorAll('.mm-opt').forEach(x => x.disabled = false);
      } else if (isSfx) {
        audio.setSfxEnabled(opt.val === true);
      } else if (key === 'moveHints') {
        // пересчитать оверлеи на руке игрока
        if (window.__app && window.__app.session) {
          window.__app.session._updateHandOverlays();
        }
      } else if (key === 'handLayout') {
        // сразу применяем новый layout — аккордеоны читают GameSettings в реальном времени,
        // поэтому проставляем значение ДО вызова relayout()
        GameSettings.handLayout = opt.val;
        if (window.__app && window.__app.accordionPlayer) {
          window.__app.accordionPlayer.relayout();
        }
        if (window.__app && window.__app.accordionCpu) {
          window.__app.accordionCpu.relayout();
        }
      } else if (key === 'showDeckCounter') {
        GameSettings.showDeckCounter = opt.val;
        if (window.__app && window.__app.session) {
          window.__app.session._updateDeckCounter?.();
        }
      }

      // GameSettings[key] и _refreshRow уже выполнены в начале —
      // здесь просто дублировать не надо.
    });
    opts.appendChild(b);
  }
  row.appendChild(opts);
  return row;
}
  
  
  _refreshSettings(root) {
    root.querySelectorAll('.mm-row').forEach(row => this._refreshRow(row, row.dataset.key));
  }
  _refreshRow(row, key) {
    const cur = String(GameSettings[key]);
    row.querySelectorAll('.mm-opt').forEach(b => {
      b.classList.toggle('mm-opt--active', b.dataset.val === cur);
    });
  }

_fadeMusic(on) {
  return new Promise(resolve => {
    if (on) {
      audio.enableMusic();
      setTimeout(resolve, 900);
    } else {
      audio.disableMusic();
      setTimeout(resolve, 900);
    }
  });
}

  /* ================================================================
   *  МАГАЗИНЧИК
   * ================================================================ */

_openShop() {
    let ov = this._overlays.shop;
    if (!ov) {
      ov = document.createElement('div');
      ov.className = 'mm-overlay';
      this.el.appendChild(ov);
      this._overlays.shop = ov;
    }

    // На мобилке после поворота / первого рендера --scene-w и --ui могут
    // быть не финальными. Показываем оверлей, даём браузеру кадр,
    // потом принудительно пересчитываем и рендерим контент.
    ov.style.display = 'flex';
    this._activeOverlay = ov;

    requestAnimationFrame(() => {
      this.hud.update();
      this._layoutAll();
      this._renderShop(ov, this._shopCategory);
      this._showShopWelcome();
    });
  }

  _showShopWelcome() {
    if (Progress.shopIntroSeen) return;

    // Снимаем фокус с кнопок магазина — приоритет у welcome-окна
    if (this._activeOverlay) {
      clearFocus(this._activeOverlay);
    }

    const el = document.createElement('div');
    el.className = 'msg-overlay';
    el.style.display = 'flex';
    el.innerHTML = `
      <div class="msg-overlay__box">
        <div class="msg-overlay__title">${t('shop.welcome.title')}</div>
<div class="msg-overlay__body">${t('shop.welcome.text')}</div>
<label class="msg-overlay__check">
  <input type="checkbox" class="shop-intro-check">
  <span>${t('shop.welcome.checkbox')}</span>
</label>
<button class="mm-btn mm-btn--small" data-msg-btn data-close>${t('shop.welcome.ok')}</button>
      </div>
    `;
    document.getElementById('scene').appendChild(el);

    const checkbox = el.querySelector('.shop-intro-check');
    const close = () => {
      audio.playSfx('tap_up');
      if (checkbox.checked) {
        Progress.shopIntroSeen = true;
        saveProgress();
      }
      el.remove();
      // Вернуть фокус на кнопку магазина
      this._focusShopDefault();
    };
    el.querySelector('[data-close]').addEventListener('click', close);
    el.addEventListener('click', (e) => { if (e.target === el) close(); });

    // Автофокус на OK (только если играем с клавиатуры/ТВ)
    requestAnimationFrame(() => {
      if (!window.__lastInputWasKeyboard) return;
      const okBtn = el.querySelector('[data-close]');
      if (okBtn) okBtn.classList.add('kbd-focus');
    });

  }

_renderShop(root, category) {
  // каркас строим один раз
if (!root.querySelector('.shop-box')) {
    root.innerHTML = `
      <div class="shop-box">
        <div class="shop-joker-side">
          <div class="shop-joker-wrap">
            <img src="${ASSETS.jokerShop}" alt="">
          </div>
          <div class="shop-balance">
            <span>${t('shop.balance')}</span>
            <b>0</b>
          </div>
        </div>
        <div class="shop-content">
          <div class="shop-content-header">
            <div class="shop-title"></div>
          </div>
          <div class="shop-content-inner"></div>
          <div class="shop-footer">
            <button class="mm-btn mm-btn--small" data-back style="display:none;">${t('shop.back')}</button>
			<button class="mm-btn mm-btn--small" data-close>${t('shop.menu')}</button>
          </div>
        </div>
      </div>`;
    root.querySelector('[data-close]').addEventListener('click', () => { 
		audio.playSfx('tap_up'); 
		this._closeOverlay(); 
	});
    root.querySelector('[data-back]').addEventListener('click', () => {
      audio.playSfx('tap_up');
      this._shopLastCategory = this._shopCategory;
      this._shopCategory = null;
      this._renderShop(root, null);
    });
  }
  
   // жетон на джокере (если у CPU есть)
   attachTokenMark(root.querySelector('.shop-joker-wrap'), {
      side: 'cpu', corner: 'br',
      heightCss: 'calc(60px * var(--ui))'
    });

  // баланс
  root.querySelector('.shop-balance b').textContent = Progress.stylePoints;

  // содержимое — плавно
  const inner = root.querySelector('.shop-content-inner');
  const backBtn = root.querySelector('[data-back]');
  const titleEl = root.querySelector('.shop-title');
  backBtn.style.display = category ? '' : 'none';

	inner.style.opacity = '0';
	requestAnimationFrame(() => {
		inner.innerHTML = '';
		titleEl.textContent = category ? t('shop.showcase') : t('shop.categories');
		inner.appendChild(
		  category ? this._buildShopItems(category) : this._buildShopCategories()
		);
		// Отключаем скролл для категорий, включаем для витрины
		inner.style.overflowY = category ? 'auto' : 'hidden';
		inner.style.opacity = '1';

    // Приоритет 1: вернуть фокус на плитку после покупки
    if (this._shopPendingFocus) {
      const { cat: fcat, index: fidx } = this._shopPendingFocus;
      this._shopPendingFocus = null;
      if (fcat === category) {
        const tiles = [...inner.querySelectorAll('.shop-item')];
        const target = tiles[fidx];
        if (target) {
          clearFocus(root);
          target.classList.add('kbd-focus');
          target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          return;
        }
      }
    }

    // Автофокус — если поверх не висит msg-overlay (welcome, confirm)
    if (!document.querySelector('.msg-overlay')) {
      this._focusShopDefault();
    }
  });
}
_buildShopItems(cat) {
  const items = this._shopItemsFor(cat);

  const wrap = document.createElement('div');
  wrap.style.cssText = 'display:flex;flex-direction:column;gap:14px;flex:1 1 auto;min-height:0;';

  const grid = document.createElement('div');
  grid.className = 'shop-items';
  wrap.appendChild(grid);

  for (const item of items) {
    const permanent = (Progress.purchases[cat] || []).includes(item.index);
    const tempLeft = permanent ? 0 : getTempMatchesLeft(cat, item.index);
    const isAd = item.isAd && !permanent && !tempLeft;
    
    // Доступно за очки, если это не подарок, не реклама и хватает денег
    const affordable = !permanent && !tempLeft && !isAd && item.price <= Progress.stylePoints;

    const tile = document.createElement('div');
    tile.className = 'shop-item' + (permanent ? ' shop-item--bought' : '');
	tile.style.position = 'relative';   // страховка: ценник/замок позиционируются от плитки
    if (cat === 'decor') tile.classList.add('shop-item--decor');
    if (affordable) tile.classList.add('shop-item--affordable');

    // превью
    const prev = this._makePreview(item, cat);
    if (prev) tile.appendChild(prev);

    // Счётчик подарка
    if (tempLeft > 0) {
      const tb = document.createElement('div');
      tb.className = 'temp-badge';
      tb.textContent = String(tempLeft);
      tile.appendChild(tb);
	  tb.style.zIndex = '5';
    }

    // Логика бейджей (фикс багов исчезновения и залоченности)
    if (permanent) {
      const ck = document.createElement('div');
      ck.className = 'mm-tile__check';
      if (tempLeft > 0) ck.classList.add('mm-tile__check--below-badge');
      ck.textContent = '✓';
      tile.appendChild(ck);
	  ck.style.zIndex = '5';
    } else if (tempLeft > 0) {
      // Подаренный предмет: не блокируем, не показываем цену. 
      // Просто оставляем бейдж tempLeft.
    } else {
      // Обычная покупка или реклама
      if (isAd) {
        const adIcon = document.createElement('img');
        adIcon.className = 'shop-item__ad';
        adIcon.src = ASSETS.shopIcons.movie;
        adIcon.alt = 'Ad';
        adIcon.draggable = false;
        adIcon.style.cssText = 'position:absolute;left:6px;bottom:6px;width:24px;height:24px;opacity:0.9;filter:drop-shadow(0 0 2px #000);';
        tile.appendChild(adIcon);
		adIcon.style.zIndex = '5';
      } else {
        const lock = document.createElement('img');
        lock.className = 'mm-tile__lock';
        lock.src = ASSETS.lockIcon;
        lock.alt = '';
        lock.draggable = false;
        tile.appendChild(lock);
		lock.style.zIndex = '5';

        const pr = document.createElement('div');
        pr.className = 'shop-item__price';
        pr.textContent = item.price;
        tile.appendChild(pr);
		pr.style.zIndex = '5';
      }
    }

    tile.addEventListener('click', () => this._confirmBuy(this._overlays.shop, `${cat}:${item.index}`));
    grid.appendChild(tile);
  }
  return wrap;
}
_makePreview(item, cat) {
  // ---- Стили карт (оформление / масти) ----
  if (cat === 'design' || cat === 'suits') {
    const wrap = document.createElement('div');
    wrap.style.cssText =
      'width:100%;height:100%;display:flex;align-items:center;' +
      'justify-content:center;box-sizing:border-box;overflow:hidden;';

    const face = document.createElement('div');
    face.className = 'card__face';
    face.style.cssText =
      'position:relative;display:flex;align-items:center;' +
      'justify-content:center;max-width:100%;max-height:100%;flex-shrink:0;';
    // Делаем карту крупной, как в матче
    face.style.setProperty('--card-w', 'calc(150px * var(--ui))');

    try {
      let cardStyle, suitStyle, rank, suit;

      if (cat === 'design') {
        // Оформление: выбранный стиль лица
        cardStyle = item.cardStyle;
        suitStyle = GameSettings.suitStyle || 'gradient';
        rank = '10';
        suit = 'hearts';
      } else {
        // Масти: принудительно используем мобильную схему с огромной мастью
        // Но сохраняем текущий шрифт (узкий или wide)
        const isWide = (GameSettings.cardStyle || '').startsWith('wide-');
        cardStyle = isWide ? 'wide-rank-no-corners' : 'rank-no-corners';
        suitStyle = item.suitStyle;
        rank = 'A'; // Туз, чтобы масть была одна
        suit = 'hearts';
      }

      const node = spawnCard(rank, suit, cardStyle, suitStyle);
      face.appendChild(node);
    } catch (e) {
      console.warn('[preview] failed:', cat, item, e);
    }

    wrap.appendChild(face);
    return wrap;
  }

  // ---- Рубашка: SVG-подложка снизу + WebP сверху (как в матче) ----
  if (cat === 'shirt' && item.src) {
    const wrap = document.createElement('div');
    // z-index:0 — создаёт свой stacking context: SVG(1) и img(2) остаются
    // ЛОКАЛЬНО внутри wrapper, не перекрывают ценник/замок плитки.
    // pointer-events:none — клики проходят до .shop-item.
	wrap.className = 'mm-tile__preview';
    wrap.style.cssText =
      'position:relative;width:100%;height:100%;' +
      'display:flex;align-items:center;justify-content:center;' +
      'overflow:hidden;z-index:0;pointer-events:none;';

    const bodySvg = svgInstance(ASSETS.body);
    if (bodySvg) {
      bodySvg.style.cssText =
        'position:absolute;inset:0;width:100%;height:100%;' +
        'pointer-events:none;z-index:1;';
      wrap.appendChild(bodySvg);
    }

    const img = document.createElement('img');
    img.src = item.src;
    img.alt = '';
    img.style.cssText =
      'position:absolute;top:3.256%;left:5.229%;' +
      'width:89.542%;height:93.488%;' +
      'object-fit:cover;pointer-events:none;z-index:2;';
    wrap.appendChild(img);

    return wrap;
  }

  // ---- Стол / декорации — просто <img> в плитку ----
  if (item.src) {
    const im = document.createElement('img');
    im.src = item.src;
    im.alt = '';
    im.draggable = false;
    im.style.cssText =
      'display:block;width:100%;height:100%;' +
      'object-fit:cover;pointer-events:none;';
    return im;
  }
  return null;
}

_buildShopCategories() {
const CATS = [
  { id: 'shirt',  label: t('shop.cat.shirt'),  icon: ASSETS.shopIcons.shirt },
  { id: 'design', label: t('shop.cat.design'), icon: ASSETS.shopIcons.design },
  { id: 'suits',  label: t('shop.cat.suits'),  icon: ASSETS.shopIcons.suits },
  { id: 'table',  label: t('shop.cat.table'),  icon: ASSETS.shopIcons.table },
  { id: 'decor',  label: t('shop.cat.decor'),  icon: ASSETS.shopIcons.decor },
];

  const wrap = document.createElement('div');
  wrap.style.cssText = 'display:flex;flex-direction:column;gap:16px;flex:1 1 auto;';

  const grid = document.createElement('div');
  grid.className = 'shop-cats';
  wrap.appendChild(grid);

  for (const cat of CATS) {
    const btn = document.createElement('button');
    btn.className = 'shop-cat';
    btn.dataset.cat = cat.id;
    btn.textContent = cat.label;

    // Подсветка: если в категории есть хотя бы один товар, который игрок может купить
    const catItems = this._shopItemsFor(cat.id);
    const canAffordAny = catItems.some(it =>
      !(Progress.purchases[cat.id] || []).includes(it.index)
      && it.price <= Progress.stylePoints
    );
    if (canAffordAny) btn.classList.add('shop-cat--affordable');

    const icon = document.createElement('img');
    icon.className = 'shop-cat__icon';
    icon.src = cat.icon;
    icon.alt = '';
    icon.draggable = false;
    btn.appendChild(icon);

    btn.addEventListener('click', () => {
      audio.playSfx('switch');
      this._shopCategory = btn.dataset.cat;
      this._renderShop(this._overlays.shop, this._shopCategory);
    });

    grid.appendChild(btn);
  }

  return wrap;
}

_shopItemsFor(cat) {
  if (cat === 'table') {
    return ASSETS.tables.map((src, i) => ({
      src, price: PRICES.table, index: i, label: t('shop.item.table') + ' ' + (i + 1),
      isAd: i === ASSETS.tables.length - 1
    }));
  }
  if (cat === 'decor') {
    return ASSETS.decorations.map((src, i) => ({
      src, price: PRICES.decor, index: i, label: t('shop.item.decor') + ' ' + (i + 1),
      isAd: i === ASSETS.decorations.length - 1
    }));
  }
  if (cat === 'shirt') {
    return ASSETS.shirts.map((src, i) => ({
      src, price: PRICES.shirt, index: i, label: t('shop.item.shirt') + ' ' + (i + 1),
      isAd: i === ASSETS.shirts.length - 1
    }));
  }
  if (cat === 'design') {
    return [
      { cardStyle: 'grid',                 label: 'Атласные (Узкий)' },
      { cardStyle: 'center',               label: 'Центр — Масть (Узкий)' },
      { cardStyle: 'rank-no-corners',      label: 'Мобильная (Узкий)' },
      
      { cardStyle: 'wide-grid',            label: 'Атласные (Широкий)' },
      { cardStyle: 'wide-center',          label: 'Центр — Масть (Широкий)' },
      { cardStyle: 'wide-rank-no-corners', label: 'Мобильная (Широкий)' },
    ].map((it, i) => ({ ...it, index: i, price: PRICES.design, isAd: i === 5 })); // isAd на последний
  }
  if (cat === 'suits') {
    return ['default','paper','barhat','gradient','ruby','golden']
      .map((s, i) => ({ suitStyle: s, label: s, index: i, price: PRICES.suits, isAd: i === 5 }));
  }
  return [];
}


_confirmBuy(root, key) {
  const [cat, idxStr] = key.split(':');
  const index = Number(idxStr);
  const items = this._shopItemsFor(cat);
  const item = items[index];
  if (!item) return;

  // Блокируем только перманентную покупку.
  if ((Progress.purchases[cat] || []).includes(index)) return;

  // ЕСЛИ ЭТО РЕКЛАМНЫЙ ПРЕДМЕТ
  if (item.isAd && !getTempMatchesLeft(cat, index)) {
    this._shopPendingFocus = { cat, index };
    showConfirm(
      t('shop.buy.adQuestion', { label: item.label }),
      {
        title: t('shop.buy.adTitle'),
        onConfirm: async () => {
          const { ysdk } = await import('../sdk/vk_sdk.js');
          await this.fade?.toBlack(280);

          const result = await new Promise(resolve => {
            let rewarded = false;
            let errorCode = null;
            let done = false;
            let tid;
            const finish = (r) => {
              if (done) return;
              done = true;
              clearTimeout(tid);
              this.onAdClose?.();
              resolve(r);
            };
            const timeoutMs = ysdk.isMock ? 2000 : 60000;
            tid = setTimeout(() => {
              console.warn('[ad] shop rewarded timeout');
              finish({ rewarded: false, errorCode: 'reward_interrupted' });
            }, timeoutMs);
            // Pause before calling VK Bridge: the ad overlay can appear before onOpen.
            this.onAdOpen?.();
            ysdk.showRewarded({
              onOpen: () => {},
              onReward: () => { rewarded = true; },
              onClose:  () => finish({ rewarded, errorCode }),
              onError:  (err) => finish({ rewarded: false, errorCode: err?.code || null }),
            });
          });

          await this.fade?.toClear(280);

          if (result.rewarded) {
            if (!Progress.purchases[cat]) Progress.purchases[cat] = [];
            Progress.purchases[cat].push(index);
            saveProgress();
            
            audio.playSfx('buy');
            this._applyStyleItem(cat, item);
            if (checkCollectorAchievement()) showFloatingAchievement('collector', 10000);
            this._refreshStats();
            this._renderShop(root, this._shopCategory);
            showMessage(t('shop.buy.adSuccess'), { title: t('shop.buy.adTitle') });
          } else {
            this._shopPendingFocus = null;
            const key = result.errorCode === 'reward_interrupted'
              ? 'shop.buy.adInterrupted' : 'shop.buy.adBlocked';
            showMessage(t(key), { title: t('shop.buy.adTitle') });
          }
        },
        onCancel: () => { this._shopPendingFocus = null; }
      }
    );
    return;
  }

  // Запоминаем плитку, чтобы восстановить фокус после закрытия диалога
  this._shopPendingFocus = { cat, index };

showConfirm(
  t('shop.buy.question', { label: item.label, price: item.price }),
  {
    title: t('shop.buy.title'),
		onConfirm: () => {
		  const res = purchaseItem(cat, index, item.price);
		  if (!res.ok) {
			audio.playSfx('tap_up');
			showMessage(res.reason === 'no_money' ? t('shop.buy.noMoney') : t('shop.buy.already'));
			this._shopPendingFocus = null;
			return;
		  }
		  audio.playSfx('buy');
		  this._applyStyleItem(cat, item);
          if (checkCollectorAchievement()) showFloatingAchievement('collector', 10000);
		  this._refreshStats();
		  this._renderShop(root, this._shopCategory);
		},
      onCancel: () => {
        // Вернуть фокус на ту же плитку (без пересоздания контента)
        const pf = this._shopPendingFocus;
        this._shopPendingFocus = null;
        if (!pf) return;
        if (pf.cat !== this._shopCategory) return;
        const tiles = [...root.querySelectorAll('.shop-item')];
        const target = tiles[pf.index];
        if (target) {
          clearFocus(root);
          target.classList.add('kbd-focus');
          target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      },
    }
  );
}

  /* ================================================================
   *  СТИЛЬ (коллекция)
   * ================================================================ */

_openStyle() {
  let ov = this._overlays.style;
  if (!ov) {
    ov = this._buildStyle();
    this.el.appendChild(ov);
    this._overlays.style = ov;
    this._styleCategory = 'table';
  }

  // подтянуть выбранное из сохранённых настроек
  const designIds = [
    'grid', 'center', 'rank-no-corners',
    'wide-grid', 'wide-center', 'wide-rank-no-corners'
  ];
  const suitIds   = ['default', 'paper', 'barhat', 'gradient', 'ruby', 'golden'];

  this._selectedStyle.table  = GameSettings.tableStyle ?? 0;
  this._selectedStyle.shirt  = GameSettings.shirtStyle ?? 0;
  this._selectedStyle.decor  = Math.max(0, GameSettings.decorStyle ?? 0);
  this._selectedStyle.design = Math.max(0, designIds.indexOf(GameSettings.cardStyle));
  this._selectedStyle.suits  = Math.max(0, suitIds.indexOf(GameSettings.suitStyle));

  this._renderStyleTiles(ov);
  ov.style.display = 'flex';
  this._activeOverlay = ov;
  this._styleNav = { level: 'tabs', tabIdx: 0, tileIdx: 0, footerIdx: 0 };
  this._refreshRandomButton(ov);
  requestAnimationFrame(() => this._focusStyleDefault());
}

  _refreshRandomButton(ov) {
    const btn = ov && ov.querySelector('[data-random]');
    if (!btn) return;
    // Есть ли хоть одна категория с 2+ доступными вариантами?
    const cats = ['shirt', 'design', 'suits', 'table', 'decor'];
    let canRandom = false;
    for (const cat of cats) {
      const items = this._styleItemsFor(cat);
      let count = 0;
      for (let i = 0; i < items.length; i++) {
        if (isPurchased(cat, i)) count++;
      }
      if (count >= 2) { canRandom = true; break; }
    }
    btn.disabled = !canRandom;
    btn.classList.toggle('mm-btn--disabled', !canRandom);
  }

  _applyRandomStyle() {
    const cats = ['shirt', 'design', 'suits', 'table', 'decor'];
    let changed = false;

    for (const cat of cats) {
      const items = this._styleItemsFor(cat);
      const purchased = (Progress.purchases[cat] || []);
      
      // Для decor: unlocked = только purchased (по special-логике isPurchased)
      // Для остальных: purchased (isPurchased дополнительно включает tempItems, но
      // для рандома берём только постоянные покупки — так проще и понятнее игроку)
      const available = [];
      for (let i = 0; i < items.length; i++) {
        if (isPurchased(cat, i)) available.push(i);
      }
      
      // Если в категории нет выбора (0 или 1 вариант) — пропускаем
      if (available.length <= 1) continue;
      
      // Если текущий уже случайно выбран в прошлый раз — не меняем
      // (но это не важно, тут мы просто всегда рандомим)
      const pick = available[Math.floor(Math.random() * available.length)];
      
      // Применяем
      this._selectedStyle[cat] = pick;
      this._applyStyleItem(cat, items[pick]);
      changed = true;
    }

    if (changed) {
      audio.playSfx('tap_up');
    }
  }

  _buildStyle() {
    const el = document.createElement('div');
    el.className = 'mm-overlay';
el.innerHTML = `
  <div class="mm-overlay__box mm-overlay__box--full">
    <div class="mm-overlay__title">${t('style.title')}</div>
    <div class="mm-tabs">
      <button class="mm-tab" data-cat="shirt">${t('style.tab.shirt')}</button>
      <button class="mm-tab" data-cat="design">${t('style.tab.design')}</button>
      <button class="mm-tab" data-cat="suits">${t('style.tab.suits')}</button>
      <button class="mm-tab" data-cat="table">${t('style.tab.table')}</button>
      <button class="mm-tab" data-cat="decor">${t('style.tab.decor')}</button>
    </div>
    <div class="mm-tiles"></div>
    <div class="mm-overlay__footer">
      <button class="mm-btn" data-preview>${t('style.preview')}</button>
      <button class="mm-btn" data-random>${t('style.random')}</button>
      <button class="mm-btn mm-btn--small" data-close>${t('style.close')}</button>
    </div>
  </div>`;
    this._bindClose(el);
    el.querySelector('[data-preview]').addEventListener('click', () => {
	  audio.playSfx('tap_up');
	  this._openPreview();
	});
	el.querySelector('[data-random]').addEventListener('click', () => {
		audio.playSfx('switch');
		this._applyRandomStyle();
		this._renderStyleTiles(el);
	  });
    el.querySelectorAll('.mm-tab').forEach(tab =>
      tab.addEventListener('click', () => {
		audio.playSfx('switch');
        this._styleCategory = tab.dataset.cat;
        this._renderStyleTiles(el);
      })
    );
    return el;
  }
_renderStyleTiles(root) {
  const cat = this._styleCategory || 'table';
  root.querySelectorAll('.mm-tab').forEach(t =>
    t.classList.toggle('mm-tab--active', t.dataset.cat === cat)
  );

  const tiles = root.querySelector('.mm-tiles');
  tiles.innerHTML = '';

  const items = this._styleItemsFor(cat);
  
  // Страховка: если текущий выбранный стиль больше не куплен (например, истек подарок),
  // сбрасываем выбор на дефолтный (0)
  let selected = this._selectedStyle[cat] ?? 0;
  if (!isPurchased(cat, selected) && cat !== 'decor') {
    selected = 0;
    this._selectedStyle[cat] = 0;
  }

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const bought = isPurchased(cat, i);

    // NEW — купленный, но не просмотренный (кроме дефолтных index 0)
    const isNew = bought && i > 0 && !isStyleItemSeen(cat, i);

    const tile = document.createElement('div');
	tile.style.position = 'relative';
    tile.className = 'mm-tile' + (i === selected ? ' mm-tile--active' : '');
    tile.classList.toggle('mm-tile--locked', !bought);
    if (cat === 'decor') tile.classList.add('mm-tile--decor');

    const prev = this._makePreview(item, cat);
    if (prev) tile.appendChild(prev);

    const permanent = (Progress.purchases[cat] || []).includes(i);
    const tempLeft = permanent ? 0 : getTempMatchesLeft(cat, i);

    // Счётчик подарка — ПЕРВЫМ в DOM
    if (tempLeft > 0) {
      const tb = document.createElement('div');
      tb.className = 'temp-badge';
      tb.textContent = String(tempLeft);
      tile.appendChild(tb);
	  tb.style.zIndex = '5';
    }

    if (!bought) {
      // Замок (если не куплено и не подарено)
      const lock = document.createElement('img');
      lock.className = 'mm-tile__lock';
      lock.src = ASSETS.lockIcon;
      lock.alt = '';
      lock.draggable = false;
      tile.appendChild(lock);
	  lock.style.zIndex = '5';
    } else if (i === selected) {
      // Галочка (если выбрано в данный момент)
      const ck = document.createElement('div');
      ck.className = 'mm-tile__check';
      if (tempLeft > 0) ck.classList.add('mm-tile__check--below-badge');
      ck.textContent = '✓';
      tile.appendChild(ck);
	  ck.style.zIndex = '5';
    } else if (isNew) {
      // NEW (если куплено, но не просмотрено)
      const nb = document.createElement('img');
      nb.className = 'new-indicator';
      nb.src = ASSETS.newOneIcon;
      nb.alt = '';
      nb.draggable = false;
      tile.appendChild(nb);
	  nb.style.zIndex = '5';
    }

    tile.addEventListener('click', () => {
      if (!isPurchased(cat, i)) {
        showMessage(
  t('style.locked.message'),
  { title: t('style.locked.title') }
);
        return;
      }
      audio.playSfx('switch');

      // помечаем как просмотренный (только купленный)
      markStyleItemSeen(cat, i);

      this._selectedStyle[cat] = i;
      this._applyStyleItem(cat, item);
      this._renderStyleTiles(root);
      this._updateStyleBadge();
    });

    tiles.appendChild(tile);
  }

  // Сохраняем фокус на плитке, если был на плитке (при клике/Enter/применении)
  if (this._styleNav && this._styleNav.level === 'tiles') {
    const ov = this._activeOverlay;
    if (ov) {
      const target = tiles.children[Math.min(this._styleNav.tileIdx, tiles.children.length - 1)];
      if (target) {
        clearFocus(ov);
        target.classList.add('kbd-focus');
        target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
  }
}

_applyStyleItem(cat, item) {
  if (item.cardStyle) {
    GameSettings.cardStyle = item.cardStyle;
    Card.defaultCardStyle = item.cardStyle;
  }
  if (item.suitStyle) {
    GameSettings.suitStyle = item.suitStyle;
    Card.defaultSuitStyle = item.suitStyle;
  }
  if (cat === 'shirt') {
    GameSettings.shirtStyle = item.index;
    Card.defaultShirtUrl = ASSETS.shirts[item.index];
  }
  if (cat === 'table') {
    GameSettings.tableStyle = item.index;
    const bg = document.getElementById('table-bg');
    if (bg) bg.style.backgroundImage = `url("${ASSETS.tables[item.index]}")`;
  }
  if (cat === 'decor') {
    GameSettings.decorStyle = item.index;
    const d = document.getElementById('decor-layer');
    if (d) d.style.backgroundImage = `url("${ASSETS.decorations[item.index]}")`;
  }
  saveSettings();

  if (item.cardStyle || item.suitStyle) {
    clearCache();
    warmUpDeck(GameSettings.cardStyle, GameSettings.suitStyle);
  }
}

_styleItemsFor(cat) {
  if (cat === 'table') {
    return ASSETS.tables.map((src, i) => ({
      src, label: t('shop.item.table') + ' ' + (i + 1), index: i,
    }));
  }
  if (cat === 'decor') {
    return ASSETS.decorations.map((src, i) => ({
      src, label: t('shop.item.decor') + ' ' + (i + 1), index: i,
    }));
  }
  if (cat === 'shirt') {
    return ASSETS.shirts.map((src, i) => ({
      src, label: t('shop.item.shirt') + ' ' + (i + 1), index: i,
    }));
  }
  if (cat === 'design') {
    return [
      { cardStyle: 'grid',                 label: 'Атласные (Узкий)' },
      { cardStyle: 'center',               label: 'Центр — Масть (Узкий)' },
      { cardStyle: 'rank-no-corners',      label: 'Мобильная (Узкий)' },
      
      { cardStyle: 'wide-grid',            label: 'Атласные (Широкий)' },
      { cardStyle: 'wide-center',          label: 'Центр — Масть (Широкий)' },
      { cardStyle: 'wide-rank-no-corners', label: 'Мобильная (Широкий)' },
    ].map((it, i) => ({ ...it, index: i }));
  }
  if (cat === 'suits') {
    return ['default','paper','barhat','gradient','ruby','golden']
      .map((s, i) => ({ suitStyle: s, label: s, index: i }));
  }
  return [];
}
async _openPreview() {
  if (this._previewOverlay) return;

  this._previewOverlay = document.createElement('div');
  this._previewOverlay.id = 'style-preview';
  document.body.appendChild(this._previewOverlay);

  await withLoading(() => {
    this._buildPreviewField(this._previewOverlay);
  }, { text: t('style.preview.loading'), minMs: 2000 });

  // защита от закрытия оверлея во время загрузки (Esc, клик по фону и т.п.)
  if (!this._previewOverlay) return;

	this._previewOverlay.addEventListener('click', () => {
	  audio.playSfx('tap_up');
	  if (this._previewOverlay) this._previewOverlay.remove();
	  this._previewOverlay = null;
	}, { once: true });
}

_buildPreviewField(container) {
  const RANKS = ['2','3','4','5','6','7','8','9','10','J','Q','K','A'];
  const SUITS = ['hearts','diamonds','clubs','spades'];
  const randCard = () => ({
    rank: RANKS[Math.floor(Math.random() * RANKS.length)],
    suit: SUITS[Math.floor(Math.random() * SUITS.length)],
  });

  const field = document.createElement('div');
  field.className = 'sp-field-v2';
  container.appendChild(field);

  // размер поля — пропорционален вьюпорту
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const fieldW = Math.min(vw * 0.92, 1200, vh * 1.55);
  const fieldH = Math.round(fieldW * 0.62);
  const cardW  = Math.round(fieldW * 0.085);

  field.style.cssText = `
    position: relative;
    width: ${fieldW}px;
    height: ${fieldH}px;
    border-radius: 16px;
    overflow: hidden;
    box-shadow: 0 20px 60px rgba(0,0,0,0.7);
    border: 2px solid rgba(255,255,255,0.2);
  `;

  // ---- фон стола ----
  const tIdx = GameSettings.tableStyle ?? 0;
  if (ASSETS.tables[tIdx]) {
    field.style.backgroundImage = `url("${ASSETS.tables[tIdx]}")`;
    field.style.backgroundSize = 'cover';
    field.style.backgroundPosition = 'center';
  }

  // ---- слой декораций ----
  const dIdx = GameSettings.decorStyle;
  if (dIdx >= 0 && ASSETS.decorations[dIdx]) {
    const decor = document.createElement('div');
    decor.style.cssText = `
      position:absolute; inset:0;
      background-image: url("${ASSETS.decorations[dIdx]}");
      background-size: cover;
      background-position: center;
      background-repeat: no-repeat;
      pointer-events:none;
    `;
    field.appendChild(decor);
  }

  // ---- хелперы ----
  const addFace = (data, xPct, yPct, angle, z) => {
    const wrap = document.createElement('div');
    wrap.className = 'card__face';
    wrap.style.cssText = `
      position:absolute;
      left:${xPct}%; top:${yPct}%;
      transform: translate(-50%,-50%) rotate(${angle}deg);
      z-index:${z};
      pointer-events:none;
    `;
    wrap.style.setProperty('--card-w', cardW + 'px');
    try {
      const c = spawnCard(data.rank, data.suit, GameSettings.cardStyle, GameSettings.suitStyle);
      wrap.appendChild(c);
    } catch (e) { /* noop */ }
    field.appendChild(wrap);
  };

  const addShirt = (xPct, yPct, angle, z) => {
    const wrap = document.createElement('div');
    const h = Math.round(cardW * 340 / 220);
    wrap.style.cssText = `
      position:absolute;
      left:${xPct}%; top:${yPct}%;
      transform: translate(-50%,-50%) rotate(${angle}deg);
      z-index:${z};
      width:${cardW}px; height:${h}px;
      pointer-events:none;
      filter: drop-shadow(2px 3px 4px rgba(0,0,0,0.45));
    `;

    // Слой 1 (НИЗ): SVG-подложка
    const bodySvg = svgInstance(ASSETS.body);
    if (bodySvg) {
      bodySvg.style.cssText =
        'position:absolute;inset:0;width:100%;height:100%;' +
        'pointer-events:none;z-index:1;';
      wrap.appendChild(bodySvg);
    }

    // Слой 2 (ВЕРХ): WebP с теми же отступами, что и в матче
    const im = document.createElement('img');
    im.src = ASSETS.shirts[GameSettings.shirtStyle ?? 0] || ASSETS.shirt;
    im.alt = '';
    im.style.cssText =
      'position:absolute;top:3.256%;left:5.229%;' +
      'width:89.542%;height:93.488%;' +
      'object-fit:cover;pointer-events:none;z-index:2;';
    wrap.appendChild(im);

    field.appendChild(wrap);
  };

  // ---- CPU hand (6, рубашки) ----
  for (let i = 0; i < 6; i++) {
    addShirt(35 + i * 6, 14, 0, 5);
  }

  // ---- Player hand (6, лицом) ----
  for (let i = 0; i < 6; i++) {
    addFace(randCard(), 35 + i * 6, 86, 0, 5);
  }

  // ---- Deck (верх колоды) + trump под ним ----
  addShirt(10, 48, 0, 8);
  addFace(randCard(), 17, 52, 90, 6);

  // ---- Table: 3 атаки + 2 защиты ----
  const atkCards = [randCard(), randCard(), randCard()];
  const atkY = 44, defY = 50;
  addFace(atkCards[0], 42, atkY, -8, 10);
  addFace(atkCards[1], 50, atkY, -8, 11);
  addFace(atkCards[2], 58, atkY, -8, 12);
  addFace(randCard(), 43, defY, 17, 13);
  addFace(randCard(), 51, defY, 17, 14);

  // ---- Discard zone (4 карты, рубашками вниз, случайно) ----
  const discPos = [
    { x: 80, y: 30, a: -22 },
    { x: 88, y: 36, a: 12 },
    { x: 84, y: 52, a: -8 },
    { x: 91, y: 58, a: 28 },
  ];
  for (const p of discPos) addShirt(p.x, p.y, p.a, 3);

  // ---- подсказка ----
  const hint = document.createElement('div');
  hint.className = 'sp-hint';
  hint.textContent = t('style.preview.back');
  field.appendChild(hint);
}

  /* ================================================================
   *  КВЕСТ
   * ================================================================ */

  _openQuest() {
    let ov = this._overlays.quest;
    if (!ov) {
      ov = this._buildQuest();
      this.el.appendChild(ov);
      this._overlays.quest = ov;
    }
    this._refreshQuest(ov);
    ov.style.display = 'flex';
    this._activeOverlay = ov;
    this._questNav = { row: 0, col: 0 };
    requestAnimationFrame(() => this._autoFocusOverlay(ov, '[data-claim]'));
  }
 
  _buildQuest() {
    const el = document.createElement('div');
    el.className = 'mm-overlay';
	el.innerHTML = `
	  <div class="mm-overlay__box mm-overlay__box--quest">
		<div class="mm-overlay__title">${t('quest.title')}</div>
<div class="mm-quest-list"></div>
<div class="mm-overlay__footer">
  <button class="mm-btn" data-claim>${t('quest.claim')}</button>
  <button class="mm-btn mm-btn--small" data-close>${t('quest.close')}</button>
</div>
<div class="mm-quest-footer-bottom">
  <button class="mm-btn mm-btn--small mm-btn--danger" data-reset>${t('quest.reset')}</button>
</div>
	  </div>`;
    this._bindClose(el);

	el.querySelector('[data-claim]').addEventListener('click', () => {
      const res = claimQuestReward();
      const next = currentQuestStage();
      this._refreshQuest(el);
      this._refreshStats();
      this._updateQuestBadge();

      const afterClaim = () => {
        res.newlyUnlocked.forEach((id, i) => {
          setTimeout(() => showFloatingAchievement(id, 10000), i * 500);
        });
        if (res.stageCompleted && !res.progressionComplete) {
          const unlocked = () => {
            if (res.trialUnlockedNow) this._showTrialUnlockedDialog(el);
            else showMessage(t('quest.stageUnlocked.text', {
              deck: next.deckSize, min: next.minPogons,
            }), { title: t('quest.stageUnlocked.title') });
          };
          if (res.newlyUnlocked.length) {
            showMessage(t('achieve.unlocked'), { title: t('achieve.unlocked'), onClose: unlocked });
          } else unlocked();
        } else if (res.newlyUnlocked.length) {
          showMessage(t('achieve.unlocked'), { title: t('achieve.unlocked') });
        }
      };

      if (res.total > 0) {
        audio.playSfx('cash');
        showMessage(t('quest.reward.received', { n: res.total }), {
          title: t('quest.reward.title'), onClose: afterClaim,
        });
        return;
      }
      if (res.trialUnlockedNow) { afterClaim(); return; }

      audio.playSfx('tap_up');
      const stage = currentQuestStage();
      const anyProgress = activeOrder().some(r => Progress.quests[r].progress >= stage.minPogons);
      const allClaimed = activeOrder().every(r => {
        const q = Progress.quests[r];
        return q.progress >= stage.minPogons && q.claimed >= q.progress;
      });
      if (!anyProgress) showMessage(t('quest.reward.none'), { title: t('quest.reward.title') });
      else if (allClaimed) showMessage(t('quest.reward.allClaimed'), { title: t('quest.reward.title') });
      else showMessage(t('quest.reward.nothing'), { title: t('quest.reward.title') });
    });
    el.querySelector('[data-reset]').addEventListener('click', () => {
      audio.playSfx('tap_up');
		showConfirm(
		  t('quest.resetConfirm'),
		  {
			title: t('quest.resetTitle'),
			onConfirm: () => {
			  resetQuests();
			  this._refreshQuest(el);
			  this._refreshStats();
			  this._updateQuestBadge();
			}
		  }
		);
    });
	
	    // === DEV-КНОПКА ДЛЯ ТЕСТА КВЕСТОВ ===
    if (DEV_MODE) {
      const devBtn = document.createElement('button');
      devBtn.className = 'mm-btn mm-btn--small mm-btn--danger';
      devBtn.textContent = 'DEV: Выполнить случайный квест';
      devBtn.style.marginTop = '10px';
      devBtn.style.width = '100%';
      devBtn.addEventListener('click', () => {
        audio.playSfx('tap_up');
        const uncompleted = activeOrder().filter(r => Progress.quests[r].progress === 0);
        if (uncompleted.length === 0) {
          showMessage('Все квесты в текущем режиме выполнены!');
          return;
        }
        const r = uncompleted[Math.floor(Math.random() * uncompleted.length)];
        Progress.quests[r].progress = currentQuestStage().minPogons;
        saveProgress();
        this._refreshQuest(el);
        this._refreshStats();
        this._updateQuestBadge();
        showMessage(`Квест «${r}» выполнен (DEV)`);
      });
      el.querySelector('.mm-quest-footer-bottom').appendChild(devBtn);
    }

    return el;
  }

_showTrialUnlockedDialog(questEl) {
  audio.playSfx('cash');
  showMessage(
    t('quest.trial.text'),
    {
      title: t('quest.trial.title'),
      onClose: () => {
        if (questEl) {
          this._refreshQuest(questEl);
          this._updateQuestBadge();
        }
      }
    }
  );
}

  /** Поставить клавиатурный фокус на первый интерактивный элемент оверлея. */
  _autoFocusOverlay(root, selector = '[data-close], button') {
    if (!root) return;
    clearFocus(this.el);
    if (!window.__lastInputWasKeyboard) return; // Не ставим фокус, если ввод был мышью/тачем
    const el = root.querySelector(selector);
    if (el) {
      el.classList.add('kbd-focus');
      this._overlayNavEl = el;
    }
  }

  /** Снять фокус с оверлея. */
  _clearOverlayFocus() {
    clearFocus(this.el);
    this._overlayNavEl = null;
  }

  /** Обработать Escape. Возвращает true, если событие «поглощено» (не закрывать оверлей). */
  _onEscape() {
    // 1. Предпросмотр стиля — закрыть его, оставить окно Стиля
    if (this._previewOverlay) {
      // Пока лоадер — игнорируем Esc (иначе останется висящий лоадер)
      if (document.querySelector('.loading-overlay')) return true;
      audio.playSfx('tap_up');
      this._previewOverlay.remove();
      this._previewOverlay = null;
      return true;
    }

    if (!this._activeOverlay) return false;

    // 2. Магазин: если мы в категории — «Назад» вместо закрытия
    if (this._activeOverlay.querySelector('.shop-box') && this._shopCategory) {
      audio.playSfx('tap_up');
      const root = this._overlays.shop;
      this._shopLastCategory = this._shopCategory;
      this._shopCategory = null;
      this._renderShop(root, null);
      return true;
    }

    return false;
  }

  _navigateShop(e) {
    const ov = this._activeOverlay;
    if (!ov) return;

    this._lastInputWasKeyboard = true;
    e.preventDefault();

    // Категории (список + В МЕНЮ)
    if (ov.querySelector('.shop-cats')) {
      this._navigateShopCategories(e, ov);
      return;
    }
    // Витрина (сетка плиток + НАЗАД/В МЕНЮ) — следующая итерация
    if (ov.querySelector('.shop-items')) {
      this._navigateShopItems(e, ov);
      return;
    }
  }

  _focusShopDefault() {
    const ov = this._activeOverlay;
    if (!ov) return;
    clearFocus(ov);
    
    // Выходим, если это тач или мышь
    if (!window.__lastInputWasKeyboard) return;

    let target = null;
    
    if (this._shopCategory) {
      target = ov.querySelector('[data-back]');
    } else if (this._shopLastCategory) {
      target = ov.querySelector(`.shop-cat[data-cat="${this._shopLastCategory}"]`);
      this._shopLastCategory = null;
    }

    if (!target) {
      target = ov.querySelector('.shop-footer [data-close]');
    }
    if (target) target.classList.add('kbd-focus');
  }

  _navigateShopCategories(e, ov) {
    const catBtns = [...ov.querySelectorAll('.shop-cat')];
    const menuBtn = ov.querySelector('.shop-footer [data-close]');
    if (!catBtns.length || !menuBtn) return;

    // По ТЗ по умолчанию — «В МЕНЮ»; ←/→ в одной колонке не двигают
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown' && !isActivate(e)) return;
    navigateLinear(ov, e, [...catBtns, menuBtn], { initial: menuBtn });
  }

  _navigateShopItems(e, ov) {
    // Плитки витрины + «НАЗАД / В МЕНЮ», линейный обход с зацикливанием
    const tiles = [...ov.querySelectorAll('.shop-item')];
    const backBtn = ov.querySelector('.shop-footer [data-back]');
    const menuBtn = ov.querySelector('.shop-footer [data-close]');
    const list = [...tiles, backBtn, menuBtn].filter(Boolean);
    if (!list.length) return;

    navigateLinear(ov, e, list, { initial: backBtn || tiles[0], scroll: true });
  }

  _navigateQuest(e) {
    const ov = this._activeOverlay;
    if (!ov) return;

    const claim = ov.querySelector('[data-claim]');
    const close = ov.querySelector('[data-close]');
    const reset = ov.querySelector('[data-reset]');
    if (!claim || !close || !reset) return;

    this._lastInputWasKeyboard = true;
    e.preventDefault();

    // Ряды: [«Забрать», «В меню»] / [«Сброс»]
    if (!this._questNav) this._questNav = { row: 0, col: 0 };
    navigateRows(ov, e, () => [[claim, close], [reset]], this._questNav);
  }

  _navigateMsg(e) {
    const el = document.querySelector('.msg-overlay');
    if (!el) return;

    // Чекбоксы + кнопки в порядке DOM (как в прежней реализации)
    const list = focusableControls(el);
    if (!list.length) return;

    this._lastInputWasKeyboard = true;
    e.preventDefault();
    e.stopImmediatePropagation();

    navigateLinear(el, e, list);
  }

_navigateLang(e) {
  const ov = this._activeOverlay;
  if (!ov) return;

  this._lastInputWasKeyboard = true;
  e.preventDefault();

  const list = [...ov.querySelectorAll('[data-lang], [data-close]')];
  navigateLinear(ov, e, list);
}

  _navigateSettings(e) {
    const ov = this._activeOverlay;
    if (!ov) return;

    const rowEls = [...ov.querySelectorAll('.mm-row')];
    const menuBtn = ov.querySelector('[data-close]');
    if (!menuBtn) return;

    this._lastInputWasKeyboard = true;
    e.preventDefault();

    const activeBtnInRow = (rowEl) => {
      if (!rowEl) return null;
      const opts = [...rowEl.querySelectorAll('.mm-opt')];
      return opts.find(b => b.classList.contains('mm-opt--active')) || opts[0] || null;
    };

    // Кольцо: строка 0 — кнопка «В МЕНЮ», дальше строки настроек.
    // В строке настроек фокус стоит на текущей опции.
    if (!this._settingsNav) this._settingsNav = { row: 0, col: 0 };

    navigateRows(
      ov,
      e,
      () => [[menuBtn], ...rowEls.map(rowEl => [activeBtnInRow(rowEl)])],
      this._settingsNav,
      {
        onHorizontal: (ev, _rowItems, state) => {
          if (state.row === 0) return;            // на «В МЕНЮ» ←/→ не двигают
          const rowEl = rowEls[state.row - 1];
          if (!rowEl) return;
          const opts = [...rowEl.querySelectorAll('.mm-opt')];
          if (!opts.length) return;
          const cur = currentFocus(ov);
          const idx = opts.indexOf(cur);
          const dir = ev.key === 'ArrowRight' ? 1 : -1;
          focusElement(ov, opts[idx < 0 ? 0 : (idx + dir + opts.length) % opts.length]);
        },
      },
    );
  }

  _bindClose(root) {
	  const btn = root.querySelector('[data-close]');
	  if (!btn) return;
	  btn.addEventListener('click', () => {
		audio.playSfx('tap_up');
		this._closeOverlay();
	  });
	}
  _refreshQuest(root) {
    const list = root.querySelector('.mm-quest-list');
    list.innerHTML = '';

    const stage = currentQuestStage();
    const order = activeOrder();

    const header = document.createElement('div');
    header.className = 'mm-quest-header';
    header.textContent = stage.index === 0
      ? t('quest.headerClassic')
      : stage.index === 1
        ? t('quest.headerTrial')
        : t('quest.headerChallenge', { deck: stage.deckSize, min: stage.minPogons });
    list.appendChild(header);

    for (const r of order) {
      const q = Progress.quests[r];
      const done = q.progress >= stage.minPogons;
      const claimed = done && q.claimed >= q.progress;

      const row = document.createElement('div');
      // Оставляем только класс выполненного для зеленого фона, убираем затемнения
      row.className = 'mm-quest-row' + (done ? ' mm-quest-row--done' : '');

      const check = document.createElement('span');
      check.className = 'mm-quest-check';
      check.textContent = claimed ? '✓' : done ? '✓' : '·';

      const label = document.createElement('span');
      label.className = 'mm-quest-label';
      label.textContent = r;

      const status = document.createElement('span');
      status.className = 'mm-quest-status';
      
if (claimed) {
  status.textContent = t('quest.claimed');
  status.classList.add('mm-quest-status--claimed');
} else if (done) {
  const pts = 250 + 50 * q.progress;
  status.innerHTML = `<span class="mm-quest-reward">+${pts}</span>`;
} else {
  status.textContent = t('quest.notDone');
}


      row.appendChild(check);
      row.appendChild(label);
      row.appendChild(status);
      list.appendChild(row);
    }

    if (stage.index === 0) {
      const hint = document.createElement('div');
      hint.className = 'mm-quest-hint';
      hint.textContent = t('quest.hintClassic');
      list.appendChild(hint);
    } else if (stage.index < 7) {
      const next = QUEST_STAGES[stage.index + 1];
      const hint = document.createElement('div');
      hint.className = 'mm-quest-hint';
      hint.textContent = t('quest.hintNext', { deck: next.deckSize, min: next.minPogons });
      list.appendChild(hint);
    }
  }

  _navigateAchievements(e) {
    const ov = this._activeOverlay;
    if (!ov) return;
    const grid = ov.querySelector('.mm-achievements-grid');
    const tiles = [...grid.querySelectorAll('.mm-achievement')];
    const close = ov.querySelector('[data-close]');
    const items = [...tiles, close].filter(Boolean);
    if (!items.length || (!isArrow(e) && !isActivate(e))) return;

    this._lastInputWasKeyboard = true;
    e.preventDefault();
    const cur = currentFocus(ov);
    let idx = items.indexOf(cur);
    if (idx < 0) idx = items.length - 1; // при входе фокус на «Закрыть»

    if (isActivate(e)) {
      activateFocused(ov);
      return;
    }

    if (cur === close) {
      if (e.key === 'ArrowUp') focusElement(ov, tiles.at(-1));
      return;
    }

    const row = Math.floor(idx / 5);
    const col = idx % 5;
    let next = idx;
    if (e.key === 'ArrowLeft') next = row * 5 + (col + 4) % 5;
    if (e.key === 'ArrowRight') next = row * 5 + (col + 1) % 5;
    if (e.key === 'ArrowDown') {
      next = row === 0 ? Math.min(idx + 5, tiles.length - 1) : tiles.length;
    }
    if (e.key === 'ArrowUp') {
      if (row === 0) next = items.length - 1;
      else next = Math.min(idx - 5, tiles.length - 1);
    }
    focusElement(ov, items[next], { scroll: true });
  }

  _openAchievements() {
    let ov = this._overlays.achieve;
    if (!ov) {
      ov = this._buildAchievements();
      this.el.appendChild(ov);
      this._overlays.achieve = ov;
    }
    this._renderAchievements(ov);
    ov.style.display = 'flex';
    this._activeOverlay = ov;
    requestAnimationFrame(() => this._autoFocusOverlay(ov, '[data-close]'));
  }

  _buildAchievements() {
    const el = document.createElement('div');
    el.className = 'mm-overlay';
    el.innerHTML = `
      <div class="mm-overlay__box mm-overlay__box--achievements">
        <div class="mm-overlay__title mm-achieve-title">
          <span>${t('achieve.title')}</span>
          <img class="mm-achieve-title__star" src="${ASSETS.starIcon}" alt="">
        </div>
        <div class="mm-achievements-grid"></div>
        <button class="mm-btn mm-btn--small" data-close>${t('achieve.close')}</button>
      </div>`;
    this._bindClose(el);
    return el;
  }

  _renderAchievements(root) {
    const grid = root.querySelector('.mm-achievements-grid');
    grid.innerHTML = '';

    // Список — порядок отображения в сетке
    const ACHIEVEMENTS = [
      'first_win', 'first_lose', 'first_draw',
      'pogon_1', 'pogon_2', 'pogon_3', 'pogon_4',
      'quest_36', 'quest_52', 'collector',
    ];

    for (const id of ACHIEVEMENTS) {
      const unlocked = isAchievementUnlocked(id);
      const src = unlocked
        ? (ASSETS.achievements[id] || ASSETS.starIcon)
        : ASSETS.starIcon;   // ← закрытые ВСЕГДА звезда

      const tile = document.createElement('button');
      tile.className = 'mm-achievement' + (unlocked ? ' mm-achievement--open' : ' mm-achievement--locked');
      tile.dataset.id = id;

      const img = document.createElement('img');
      img.src = src;
      img.alt = '';
      img.draggable = false;
      img.className = 'mm-achievement__img';
      // если файла нет — подставим звезду
      img.onerror = () => { img.src = ASSETS.starIcon; };
      tile.appendChild(img);

      tile.addEventListener('click', () => {
        audio.playSfx('tap');
        this._showAchievementDetail(id, unlocked);
      });

      grid.appendChild(tile);
    }
  }

  _showAchievementDetail(id, unlocked) {
    const parentOverlay = this._activeOverlay;
    const returnFocus = currentFocus(parentOverlay);
    const returnWasKeyboard = window.__lastInputWasKeyboard === true;
    const title = t('achieve.' + id + '.title') || id;
    const desc  = unlocked
      ? t('achieve.' + id + '.desc')
      : t('achieve.locked_desc');
    const src = unlocked
      ? (ASSETS.achievements[id] || ASSETS.starIcon)
      : ASSETS.starIcon;

    const el = document.createElement('div');
    el.className = 'msg-overlay msg-overlay--achievement-detail';
    el.style.display = 'flex';
    el.innerHTML = `
      <div class="mm-achieve-detail">
        <div class="mm-achieve-detail__img-wrap">
          <img src="${src}" alt="" onerror="this.src='${ASSETS.starIcon}'">
        </div>
        <div class="mm-achieve-detail__content">
          <div class="mm-achieve-detail__body">
            <div class="mm-achieve-detail__title">${title}</div>
            <div class="mm-achieve-detail__sep"></div>
            <div class="mm-achieve-detail__desc">${desc}</div>
          </div>
          <div class="mm-achieve-detail__footer">
            <button class="mm-btn mm-btn--small" data-close>${t('dialog.ok')}</button>
          </div>
        </div>
      </div>`;
    document.getElementById('scene').appendChild(el);

    const closeBtn = el.querySelector('[data-close]');
    const close = () => {
      audio.playSfx('tap_up');
      el.remove();
      if (returnWasKeyboard && parentOverlay && parentOverlay.isConnected && returnFocus) {
        focusElement(parentOverlay, returnFocus);
      }
    };
    closeBtn.addEventListener('click', close);
    if (returnWasKeyboard) {
      clearFocus(parentOverlay);
      focusElement(el, closeBtn);
    }
    el.addEventListener('click', (e) => { if (e.target === el) close(); });
  }

  _checkPendingAchievement() {
    if (this._achievementReplayScheduled) return;
    if (!peekPendingAchievement() && !getPendingAchievementNotices().length) return;
    this._achievementReplayScheduled = true;

    // Wait until the menu is actually visible. Keep the persisted queue intact
    // until the notification has been attached to the scene.
    setTimeout(() => {
      this._achievementReplayScheduled = false;
      if (this.el.style.display === 'none' || !document.getElementById('scene')) return;

      const ids = getPendingAchievementNotices();
      const pending = peekPendingAchievement();
      if (pending) ids.push(pending);
      const banner = showFloatingAchievementGroup(ids, 10000);
      if (!banner) return;
      if (ids.length > 0) {
        acknowledgeAchievementNotices(ids.filter(id => getPendingAchievementNotices().includes(id)));
      }
      if (pending) popPendingAchievement();
    }, 600);
  }

}