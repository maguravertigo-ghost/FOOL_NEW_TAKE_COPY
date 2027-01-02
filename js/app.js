import { ysdk } from './sdk/vk_sdk.js';
import { audio } from './audio/audio_engine.js';
import { uiScale } from './ui/ui_scale.js';

import { Scene } from './core/scene.js';
import { SceneLayout, PRESETS } from './game/scene_layout.js';
import { MarkerRegistry } from './core/marker.js';
import { MouseCapture } from './core/mouse_capture.js';
import { Interpolator } from './core/interpolator.js';
import {
  ASSETS, preloadSvgs, svgInstance,
  preloadMenuAssets, preloadGameAssets, preloadDeepAssets,
} from './assets.js';
import { Card } from './game/card.js';
import { Accordion } from './game/accordion.js';
import { GameSession } from './game/game_session.js';
import { OnlineClient } from './game/online_client.js';
import { showLoadingOverlay, hideLoadingOverlay } from './ui/loading_overlay.js';
import { DebugOverlay } from './debug/debug_overlay.js';
import { installLayoutTuner } from './dev/layout_tuner.js';
import { performanceProfiler } from './dev/performance_profiler.js';
import { HUD } from './ui/hud.js';
import { setAchievementTimerState } from './ui/achievement_banner.js';
import { PauseOverlay } from './ui/pause_overlay.js';
import { ScreenFade } from './ui/screen_fade.js';
import { MainMenu } from './ui/main_menu.js';
import { REAL, DEV_MODE } from './game/constants.js';
import { APP_TEST_VERSION } from './game/version.js';
import { warmUpDeck, warmUpDeckDecoded } from './game/card_cache.js';
import { GameSettings, saveSettings } from './game/settings.js';
import { Progress, saveProgress, addStylePoints,
           giveFirstRunGift, GIFT_ITEMS } from './game/progress.js';
import { showMessage, showConfirm } from './ui/message_overlay.js';
import { CoinToss } from './ui/coin_toss.js';
import { OnlineLobby } from './ui/online_lobby.js';
import { clearCache } from './game/card_cache.js';
import { t } from './i18n/index.js';
import { Tutorial } from './ui/tutorial.js';
import { navigateLinear, focusableControls, isArrow, isActivate, clearFocus } from './ui/focus_nav.js';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

class App {
  constructor() {
    // ---- глобальный флаг: последний ввод был с клавиатуры? ----
    // Работает для ЛЮБОГО экрана (меню, игра, модалки, оверлеи).
    document.addEventListener('keydown', () => {
      window.__lastInputWasKeyboard = true;
    }, true);
    document.addEventListener('pointerdown', () => {
      window.__lastInputWasKeyboard = false;
      // Глобально снимаем все фокусы при клике или тапе (на мобилке)
      clearFocus(document);
    }, true);

    // ---- запрет контекстного меню и выделения ----
    document.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('selectstart', (e) => e.preventDefault());
    document.addEventListener('dragstart',   (e) => e.preventDefault());

    this.sceneEl      = document.getElementById('scene');
    this.gameLayer    = document.getElementById('game-layer');
    this.discardLayer = document.getElementById('discard-layer');
    this.handLayer    = document.getElementById('hand-layer');
    this.debugLayer   = document.getElementById('debug-layer');
    this.captureLayer = document.getElementById('mouse-capture-layer');

    this.scene   = new Scene(this.sceneEl);
    this.markers = new MarkerRegistry();
    this.capture = new MouseCapture(this.captureLayer);
    this.interp  = new Interpolator();

    this.interp.onTick = () => {
      if (this.debug && this.debug.enabled) this.debug.requestRender();
    };

    /** @type {Card[]} */
    this.cards = [];
    this.session = null;
    this._sessionReady = false;
    this._paused = false;
    this._transitioning = false;
    this._lastAdAt = 0;
	this._inAd = false;

	this.debug = DEV_MODE
	? new DebugOverlay(this.scene, this.markers, () => this.cards, this.debugLayer)
	: null;

    this.capture.onKey((k) => {
      if (!this._sessionReady || !this.session) return;
      if (this._inAd || this._paused) return;
      // Модальные слои поверх сцены перехватывают ввод сами
      if (document.getElementById('game-over')) return;
      if (document.querySelector('.msg-overlay')) return;
      if (k === 'ArrowLeft')  this.session.selectPrevCard?.();
      if (k === 'ArrowRight') this.session.selectNextCard?.();
      if (k === 'ArrowUp')    this.session.slotFocusUp?.();
      if (k === 'ArrowDown')  this.session.slotFocusDown?.();
      if (k === 'Enter')      this.session.handleEnter?.();
      if (k === 'Backspace')  this.session.cancelSelection?.();
    });

	// --- ТВ-браузеры: страховка для получения keydown-событий ---
	setTimeout(() => {
	  try { document.body.setAttribute('tabindex', '-1'); document.body.focus(); } catch {}
	}, 0);
	window.addEventListener('pointerdown', () => {
	  try { document.body.focus(); } catch {}
	}, { passive: true });

    // Escape / BrowserBack / Backspace: закрыть оверлей / пауза. Требование 1.6.3.3
    window.addEventListener('keydown', (e) => {
      if (this._inAd) { e.preventDefault(); return; }
      if (e.key !== 'Escape' && e.key !== 'BrowserBack' && e.key !== 'Backspace') return;
      if (e.repeat) return;
      
      // Backspace в матче при выбранной карте должен снимать выбор, а не ставить на паузу
      if (e.key === 'Backspace' && this.session && this.session.selectedCard) return;
      
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;

      // 1. Модалки showMessage (без выбора) — закрываем по Esc
      const msgs = document.querySelectorAll('.msg-overlay');
      for (const m of msgs) {
        const actions = m.querySelector('.msg-overlay__actions');
        if (!actions) {
          // showMessage — просто закрыть
          const btn = m.querySelector('[data-close]');
          if (btn) { btn.click(); e.preventDefault(); return; }
        } else {
          // showConfirm — нажать «Отмена»
          const cancelBtn = m.querySelector('[data-cancel]');
          if (cancelBtn) { cancelBtn.click(); e.preventDefault(); return; }
        }
      }
      // 1.5. Туториал открыт — не реагируем, туториал сам ловит Escape
      if (document.querySelector('.tutorial-overlay')) return;

      // 1.6. Лобби открыто — своя обработка Escape внутри лобби
      if (this.onlineLobby?.isOpen) return;
	  
      // 2. Оверлей меню
      if (this.menu && this.menu._activeOverlay) {
        // Дать оверлею шанс «сделать шаг назад» (например, магазин → категории)
        if (typeof this.menu._onEscape === 'function' && this.menu._onEscape()) {
          e.preventDefault();
          return;
        }
        audio.playSfx('tap_up');
        this.menu._closeOverlay();
        e.preventDefault();
        return;
      }

      // 3. Окно результатов — эквивалент кнопки «В меню»
      if (document.getElementById('game-over')) {
        const btnMenu = document.querySelector('#game-over [data-action="menu"]');
        if (btnMenu) btnMenu.click();
        e.preventDefault();
        return;
      }

      // 4. Пауза / продолжить в матче
      if (this.session && this._sessionReady) {
        if (this._paused) this._closePause();
        else this._openPause();
        e.preventDefault();
      }
    });

    // HUD показываем только в дебаге
	if (DEV_MODE) {
	  window.addEventListener('keydown', (e) => {
		if (e.key === 'd' || e.key === 'D' || e.key === 'в' || e.key === 'В') {
		  setTimeout(() => {
			if (this.hud) this.hud.setHidden(!this.debug.enabled);
		  }, 0);
		}
	  });
	}

    this.hud = new HUD();
    this.hud.setHidden(true);

    this.fade = new ScreenFade();
    this.fade.instantBlack();

    this.menu = new MainMenu({
      onStartGame: (mode) => this._startGameFromMenu(mode),
      onStartOnline: () => this._openLobby(),
      onAdOpen: () => this.pauseForAd(),
      onAdClose: () => this.resumeFromAd(),
      fade: this.fade,
    });

    this.pauseOverlay = new PauseOverlay({
      onResume: () => this._closePause(),
      onExit:   () => this._exitToMenu(),
    });

    this._setupIdleAdOffer();

    // Платформа сообщает: пора на паузу / можно продолжить
    ysdk.on('game_api_pause', () => {
      if (this._paused || !this.session || this._inAd) return;
      if (document.getElementById('game-over')) return;
      this._openPause();
    });
    ysdk.on('game_api_resume', () => {
      if (!this._paused) return;
      this._closePause();
    });

    // --- потеря/возврат фокуса — работает в любом экране ---
    const onHide = () => {
      audio.stopAllSfx();
      audio.pauseMusic();
      try { saveProgress(); } catch { /* noop */ }
      if (this._inAd) return;
      if (document.getElementById('game-over')) return;
      if (this.session && !this._paused) this._openPause();
    };
    const onShow = () => {
      audio._sfxPaused = false;
      // Не включаем музыку, если сейчас идет реклама
      if (!this._inAd) {
        audio.resumeMusic();
        audio.resumeAllSfx();
      }
    };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) onHide(); else onShow();
    });
    window.addEventListener('blur',  onHide);
    window.addEventListener('focus', onShow);

    // VK Games web runs in a cross-origin iframe where blur/visibilitychange
    // are not always delivered on tab switch. Poll focus state as a fallback.
    let wasHidden = false;
    let hiddenTicks = 0;
    setInterval(() => {
      const hidden = document.hidden ||
        (typeof document.hasFocus === 'function' && !document.hasFocus());
      if (hidden) {
        hiddenTicks++;
        if (!wasHidden && hiddenTicks >= 2) {
          wasHidden = true;
          onHide();
        }
      } else {
        hiddenTicks = 0;
        if (wasHidden) {
          wasHidden = false;
          onShow();
        }
      }
    }, 300);

    this._applyScenePreset();

    this._setupTable();
    this._setupMarkers();
    this._setupInput();
    // Страховка для мобильных: принудительно пересчитываем 
    // и перерисовываем всё через 500мс после старта
    setTimeout(() => {
      this._relayoutAll();
    }, 500);
    // ---- kickoff музыки навешивается ДО _boot ----
    const kickoff = () => {
      audio.ensureStarted();
      document.removeEventListener('pointerdown', kickoff, true);
      document.removeEventListener('keydown', kickoff, true);
      document.removeEventListener('touchstart', kickoff, true);
    };
    document.addEventListener('pointerdown', kickoff, true);
    document.addEventListener('keydown', kickoff, true);
    document.addEventListener('touchstart', kickoff, true);

    // Глобальная навигация в модалках (.msg-overlay), когда меню скрыто.
    // В открытом меню эту роль выполняет MainMenu._navigateMsg.
    window.addEventListener('keydown', (e) => {
      if (this.menu && this.menu.el.style.display !== 'none') return;
      if (document.querySelector('.loading-overlay')) return;
      const el = document.querySelector('.msg-overlay');
      if (!el) return;
      this._navigateMsgGlobal(e, el);
    });

    this._boot();
    this._createDevTools();
  }

  _navigateMsgGlobal(e, el) {
    const list = focusableControls(el);
    if (!list.length) return;
    if (!isArrow(e) && !isActivate(e)) return;

    e.preventDefault();
    // Ключ обработан модалкой — не даём другим window-обработчикам
    // (например, _gameOverKeyHandler) среагировать на то же событие.
    e.stopImmediatePropagation();

    navigateLinear(el, e, list);
  }

  /* ================================================================
   *  Реклама — пауза/резюм
   * ================================================================ */

  /* ================================================================
   *  АФК: короткая реклама-пауза после 2 минут бездействия.
   *  Окна с предложением нет и награды нет — просто интерстишл,
   *  который игрок закрывает сам. Очки стиля даются только за матчи.
   * ================================================================ */
  _setupIdleAdOffer() {
    const IDLE_MS = 120_000;
    const COOLDOWN_MS = 600_000;
    this._lastInputAt = Date.now();
    this._lastAfkAdAt = 0;

    for (const evt of ['pointerdown', 'keydown', 'touchstart', 'wheel']) {
      window.addEventListener(evt, () => { this._lastInputAt = Date.now(); },
        { passive: true, capture: true });
    }

    setInterval(() => {
      const now = Date.now();
      if (now - this._lastInputAt < IDLE_MS) return;
      if (now - this._lastAfkAdAt < COOLDOWN_MS) return;
      if (this._inAd || this._paused || this._transitioning) return;
      if (document.hidden || (typeof document.hasFocus === 'function' && !document.hasFocus())) return;
      if (document.getElementById('game-over') ||
          document.querySelector('.msg-overlay') ||
          document.querySelector('.tutorial-overlay') ||
          this.onlineLobby?.isOpen ||
          document.querySelector('.loading-overlay') ||
          document.getElementById('pause-overlay')?.style.display === 'flex') return;

      this._lastAfkAdAt = now;
      this._lastInputAt = now;
      this._showAfkAd();
    }, 5000);
  }

  // Короткий интерстишл без награды: игрок сам закрывает его на крестик.
  async _showAfkAd() {
    if (this._inAd) return;
    this._lastAfkAdAt = Date.now();
    this._lastInputAt = Date.now();
    this._lastAdAt = Date.now(); // чтобы maybeShowAd не показал ещё один ролик сразу после матча
    await this.fade.toBlack(280);
    const { ysdk } = await import('./sdk/vk_sdk.js');

    await new Promise(resolve => {
      let done = false;
      let tid;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(tid);
        this.resumeFromAd();
        resolve();
      };
      tid = setTimeout(() => {
        console.warn('[ad] afk interstitial timeout');
        finish();
      }, 15000);
      this.pauseForAd();
      ysdk.showInterstitial({
        onOpen: () => {},
        onClose: () => finish(),
        onError: () => finish(),
      });
    });

    await this.fade.toClear(280);
  }

  pauseForAd() {
    if (this._inAd) return;
    this._inAd = true;
    document.body.classList.add('game-in-ad');
    setAchievementTimerState({ paused: true });
    audio.pauseAllSfx();
    audio.pauseMusic();
    if (this.interp) this.interp.pause();
    if (this.session) this.session.onPause?.();
    ysdk.gameplayStop(); // Требование 1.19.3
  }

  resumeFromAd() {
    if (!this._inAd) return;
    this._inAd = false;
    document.body.classList.remove('game-in-ad');
    setAchievementTimerState({ paused: false });
    if (this.interp) this.interp.resume();
    audio.resumeAllSfx();
    audio.resumeMusic();
    if (this.session) this.session.onResume?.();
    ysdk.gameplayStart(); // Требование 1.19.3
  }

async maybeShowAd() {
  const now = Date.now();
  if (now - this._lastAdAt < 180_000) return;

  // navigator.onLine is unreliable inside the VK Games iframe; let the ad SDK
  // decide availability instead of blocking the show with a false negative.

  if (ysdk.isMock) {
    console.log('[app] mock mode — interstitial skipped (short delay)');
    this._lastAdAt = now;
    await new Promise(r => setTimeout(r, 300));
    return;
  }
    this._lastAdAt = now;
    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(tid);
        this.resumeFromAd();
        resolve();
      };
      const tid = setTimeout(() => {
        console.warn('[app] interstitial timeout — forcing close');
        finish();
      }, 15000);

      // Pause immediately so nothing keeps running underneath a VK ad overlay.
      this.pauseForAd();
      ysdk.showInterstitial({
        onOpen:  () => {},
        onClose: () => finish(),
        onError: () => finish(),
      });
    });
  }

  /* ================================================================
   *  Загрузка
   * ================================================================ */

  async _boot() {
    console.log('[boot] preloading svgs...');

    // 1. SDK — до загрузки ресурсов
    await ysdk.init();

    // 1a. Пробуем получить Player сразу — чтобы isAuthorized() знал статус
    await ysdk.refreshPlayer();

const { setLang, getSavedLang } = await import('./i18n/index.js');
const savedLang = getSavedLang();
const sdkLang   = ysdk.getLang();
const deviceType = ysdk.getDeviceType();
console.log('[boot] lang =', savedLang || sdkLang, ' device =', deviceType);

if (!savedLang && sdkLang && sdkLang !== 'ru') {
  try { localStorage.setItem('fool_lang', sdkLang); } catch {}
  location.reload();
  return;
}

setLang(savedLang || sdkLang, { persist: false });

    // 2. Ресурсы игры
    await preloadSvgs();              // SVG — быстрые, нужны в любом случае
    await preloadMenuAssets();        // жетон + эмоция для диалога подарка
    this._applySettings();

    Card.defaultCardStyle = GameSettings.cardStyle || 'grid';
    Card.defaultSuitStyle = GameSettings.suitStyle || 'gradient';
    warmUpDeck(Card.defaultCardStyle, Card.defaultSuitStyle);

    this._createAccordions();

    // 3. Прогресс с сервера
    const remote = await ysdk.loadProgress();
    if (remote && typeof remote.stylePoints === 'number') {
      Object.assign(Progress, remote);
      saveProgress();
    }

    this.menu.show();
    this._positionSettingsButton();
    if (this.settingsBtn) this.settingsBtn.style.display = 'none';

    // 4. Меню на экране
    await this.fade.toClear(700);

    // 4a. Фоновые загрузки — НЕ блокируют boot
    this._gameAssetsPromise = preloadGameAssets({
      shirtStyle: GameSettings.shirtStyle,
      suitStyle:  GameSettings.suitStyle,
      decorStyle: GameSettings.decorStyle,
      hasToken:   Progress.foolToken !== null,
    });
    this._deepAssetsPromise = this._gameAssetsPromise.then(() =>
      preloadDeepAssets({
        shirtStyle: GameSettings.shirtStyle,
        suitStyle:  GameSettings.suitStyle,
        decorStyle: GameSettings.decorStyle,
        hasToken:   Progress.foolToken !== null,
      })
    );

    // 5. Прогрев рендера + gameReady
    await this._warmupRender();
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    ysdk.gameReady();
  }
  async _warmupRender() {
    try {
      // Аудио запускается через Web Audio API после жеста пользователя.
      // Не создавать HTMLMediaElement: он вызывает системный плеер браузера.

      // 2. Прогрев карты (создание + анимация в 1 кадр) — прогревает
      //    SVG-рендер, drop-shadow, will-change слой
      const testData = { rank: '6', suit: 'hearts' };
      const tmp = new Card(testData);
      tmp.setFaceUp(true);
      tmp.setPosition(-500, -500);  // за пределами видимой области
      this.gameLayer.appendChild(tmp.el);

      // 3. Один кадр анимации — прогревает интерполятор
      await new Promise(r => {
        this.interp.add({
          elapsed: 0,
          duration: 16,
          update: (k) => tmp.setPosition(-500 + k * 10, -500),
          onDone: r,
        });
      });

      // 4. Чистим
      tmp.destroy();
    } catch (e) {
      console.warn('[warmup] failed:', e);
    }
  }
_createDevTools() {
  if (!DEV_MODE) return;
  window.__gameProfiler = performanceProfiler;
  if (window.__devPrepaintFaces === undefined) window.__devPrepaintFaces = true;

  const wrap = document.createElement('div');
  wrap.id = 'dev-tools';
  wrap.style.cssText = `
    position: fixed;
    right: 8px;
    top: 8px;
    z-index: 1000;
    display: flex;
    flex-direction: column;
    gap: 5px;
    align-items: stretch;
    width: min(220px, calc(100vw - 16px));
    max-height: calc(100vh - 16px);
    overflow-y: auto;
  `;

  const mkBtn = (label, bg, border, onClick) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = `
      padding: 5px 8px;
      background: ${bg};
      color: #fff;
      border: 1px solid ${border};
      border-radius: 6px;
      cursor: pointer;
      font: 700 11px/1.1 system-ui, sans-serif;
      letter-spacing: 0.4px;
      opacity: 0.92;
      max-width: 100%;
    `;
    b.addEventListener('click', onClick);
    return b;
  };

  let devToggle = null;
  const versionLabel = document.createElement('div');
  versionLabel.textContent = `Версия ${APP_TEST_VERSION}`;
  versionLabel.setAttribute('aria-label', `Версия игры ${APP_TEST_VERSION}`);
  versionLabel.style.cssText = 'padding:6px 9px;background:#102027;color:#fff;border-radius:6px;font:700 12px/1.2 system-ui,sans-serif;text-align:center;white-space:nowrap;';
  wrap.appendChild(versionLabel);

  const profileStatus = document.createElement('div');
  profileStatus.textContent = 'Профиль: готов';
  profileStatus.style.cssText = 'padding:6px 9px;background:#102027;color:#fff;border-radius:6px;font:12px system-ui,sans-serif;text-align:center;';
  wrap.appendChild(profileStatus);
  const profileBtn = mkBtn('ЗАПИСАТЬ ПРОФИЛЬ', '#00695c', '#4db6ac', () => {
    if (!performanceProfiler.active) {
      performanceProfiler.start();
      profileBtn.textContent = 'СТОП + СКАЧАТЬ JSON';
      profileBtn.style.background = '#c62828';
      profileStatus.textContent = 'Запись идёт — повторите проблемные действия';
      wrap.style.display = 'none';
      if (devToggle) devToggle.style.display = 'block';
    } else {
      performanceProfiler.stop();
      profileBtn.textContent = 'ЗАПИСАТЬ ЕЩЁ';
      profileBtn.style.background = '#00695c';
      profileStatus.textContent = 'Готово — JSON сохранён';
      performanceProfiler.download();
    }
  });
  wrap.appendChild(profileBtn);

  wrap.appendChild(mkBtn('СБРОСИТЬ ПРОФИЛЬ ИИ', '#6a1b9a', '#ba68c8', () => {
    showConfirm(
      'Удалить только локальный профиль адаптации эксперта (переводы и добросы)?<br>Настройки, прогресс, покупки и статистика останутся без изменений.',
      {
        title: 'DEV: Сброс профиля ИИ',
        onConfirm: async () => {
          const { OpponentModel } = await import('./game/opponent_model.js');
          OpponentModel.reset();
          showMessage('Профиль адаптации ИИ сброшен. Остальные данные игры сохранены.', { title: 'Debug' });
        },
      }
    );
  }));

  wrap.appendChild(mkBtn('СКАЧАТЬ ЛОГ ХОДОВ', '#283593', '#7986cb', () => {
    const matches = window.__devMoveHistory || [];
    if (!matches.length) {
      showMessage('Лог появится после начала матча', { title: 'DEV: ходы' });
      return;
    }
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), matches }, null, 2)],
      { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `durak-move-log-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }));

  const launchPromo = language => async () => {
    // Request fullscreen synchronously within the originating click gesture.
    try { document.documentElement.requestFullscreen?.().catch(error => console.warn('[promo] fullscreen unavailable', error)); }
    catch (error) { console.warn('[promo] fullscreen unavailable', error); }
    try {
      const { playPromo } = await import('../promo/promo.js');
      await playPromo(language);
    } catch (error) {
      console.error('[promo] unable to launch', error);
    }
  };
  wrap.appendChild(mkBtn('PROMO_RU', '#6a1b9a', '#ba68c8', launchPromo('ru')));
  wrap.appendChild(mkBtn('PROMO_EN', '#283593', '#7986cb', launchPromo('en')));

  // +2000 очков стиля
  wrap.appendChild(mkBtn('+2000', '#c62828', '#e57373', () => {
    addStylePoints(2000);
    showMessage('+2000 очков стиля (debug)', { title: 'Debug' });
  }));

  // Полный сброс прогресса
  wrap.appendChild(mkBtn('СБРОС', '#8e0000', '#b71c1c', () => {
    showConfirm(
      'Полный сброс: статистика, очки, квесты, покупки, жетон дурака.<br>Продолжить?',
      {
        title: 'DEV: Сброс прогресса',
        onConfirm: async () => {
          const m = await import('./game/progress.js');
          m.resetAll();
          if (this.menu) this.menu._refreshStats();
          showMessage('Прогресс сброшен', { title: 'Debug' });
        },
      }
    );
  }));

  // Dev: Показать/скрыть карты ИИ
  let eyeOn = false;
  const eyeBtn = mkBtn('EYE', '#37474f', '#78909c', () => {
    eyeOn = !eyeOn;
    eyeBtn.style.background = eyeOn ? '#00c853' : '#37474f'; // Зелёная если включено
    
    if (this.accordionCpu) {
      this.accordionCpu.cards.forEach(c => c.setFaceUp(eyeOn));
    }
  });
  wrap.appendChild(eyeBtn);

  let prepaintOn = true;
  const prepaintBtn = mkBtn('PREPAINT NEXT: ON', '#00838f', '#78909c', () => {
    prepaintOn = !prepaintOn;
    window.__devPrepaintFaces = prepaintOn;
    prepaintBtn.textContent = `PREPAINT NEXT: ${prepaintOn ? 'ON' : 'OFF'}`;
    prepaintBtn.style.background = prepaintOn ? '#00838f' : '#37474f';
  });
  wrap.appendChild(prepaintBtn);

  // Тест погон
  let pogonTest = 0;
  wrap.appendChild(mkBtn('ПОГОНЫ+', '#7c3aed', '#a78bfa', () => {
    if (!this.session || !this.session.ready) {
      showMessage('Начните матч, чтобы тестировать погоны', { title: 'DEV' });
      return;
    }
    pogonTest = (pogonTest % 3) + 1;

    const existing = document.getElementById('game-over');
    if (existing) existing.remove();
    this.session._gameOverShown = false;

    this.session._showGameOver('player', { epaulettesOverride: pogonTest });
  }));
  // Тест ничьей
  wrap.appendChild(mkBtn('НИЧЬЯ', '#0d47a1', '#42a5f5', () => {
    if (!this.session || !this.session.ready) {
      showMessage('Начните матч, чтобы тестировать ничью', { title: 'DEV' });
      return;
    }
    const existing = document.getElementById('game-over');
    if (existing) existing.remove();
    this.session._gameOverShown = false;
    this.session._showGameOver('draw');
  }));
  
  wrap.appendChild(mkBtn('MATCH 6-ATK', '#1565c0', '#42a5f5', () => {
  if (!this.session || !this.session.ready) {
    showMessage('Начните матч для теста сценария', { title: 'DEV' });
    return;
  }
  window.__devScenario = {
    player: [
      { rank: '7', suit: 'diamonds' },
      { rank: '8', suit: 'hearts' },
      { rank: '8', suit: 'clubs' },
      { rank: '8', suit: 'spades' },
      { rank: '9', suit: 'hearts' },
      { rank: '9', suit: 'clubs' },
    ],
    cpu: [
      { rank: '6', suit: 'hearts' },
      { rank: '6', suit: 'clubs' },
      { rank: '6', suit: 'diamonds' },
      { rank: '6', suit: 'spades' },
      { rank: '7', suit: 'hearts' },
      { rank: '7', suit: 'clubs' },
    ],
    trump: 'spades',
    firstMove: 'cpu',
    forceAIAdd: true,
  };
  this._playAgain(this._lastMode || 'podkidnoy');
}));
  
  // On touch/mobile builds keep the DEV controls behind a compact top strip.
  // The expanded panel retains its existing layout and button sizes.
  const isMobileDevPanel = uiScale.isMobile || window.matchMedia('(pointer: coarse)').matches;
  if (isMobileDevPanel) {
    const toolbar = document.createElement('div');
    toolbar.style.cssText = 'display:flex;align-items:stretch;width:100%;';
    // Keep the version label visible even while the mobile controls are collapsed.
    const content = [...wrap.children].slice(1);
    let collapsed = true;
    const collapseBtn = mkBtn('DEV КНОПКИ  ▾', '#263238', '#90a4ae', () => {
      collapsed = !collapsed;
      collapseBtn.textContent = collapsed ? 'DEV КНОПКИ  ▾' : 'СВЕРНУТЬ DEV  ▴';
      collapseBtn.setAttribute('aria-expanded', String(!collapsed));
      for (const item of content) item.style.display = collapsed ? 'none' : '';
      wrap.style.width = collapsed ? 'min(160px, calc(100vw - 16px))' : 'min(220px, calc(100vw - 16px))';
      wrap.style.overflowY = collapsed ? 'hidden' : 'auto';
    });
    collapseBtn.style.width = '100%';
    collapseBtn.style.minHeight = '34px';
    collapseBtn.setAttribute('aria-expanded', 'false');
    toolbar.appendChild(collapseBtn);
    wrap.insertBefore(toolbar, wrap.firstChild);
    for (const item of content) item.style.display = 'none';
    wrap.style.width = 'min(160px, calc(100vw - 16px))';
    wrap.style.overflowY = 'hidden';
  }

  document.body.appendChild(wrap);
  devToggle = mkBtn('DEV', '#263238', '#90a4ae', () => {
    wrap.style.display = '';
    devToggle.style.display = 'none';
  });
  devToggle.style.cssText += 'position:fixed;right:12px;top:12px;z-index:1001;display:none;';
  document.body.appendChild(devToggle);
  this.devToolsEl = wrap;
  
  // в конце _createDevTools(), после this.devToolsEl = wrap;
	document.addEventListener('keydown', (e) => {
	  // Гравис (ё/`/~/Ё) — переключить видимость dev-панели.
	  // Не реагируем, если фокус в input/textarea.
	  const tag = (e.target && e.target.tagName || '').toLowerCase();
	  if (tag === 'input' || tag === 'textarea') return;

	  if (e.code === 'Backquote' || e.key === '`' || e.key === 'ё' || e.key === 'Ё') {
		if (!this.devToolsEl) return;
		const hidden = this.devToolsEl.style.display === 'none';
		this.devToolsEl.style.display = hidden ? '' : 'none';
		e.preventDefault();
	  }
	});
}

  /* ================================================================
   *  Переходы
   * ================================================================ */

async _startGameFromMenu(mode) {
  if (this._transitioning) return;
  this._transitioning = true;
  this._sessionReady = false;
  this._lastMode = mode;
  this._lastWasOnline = false;

  try {
    // Дождаться game-ассетов (если уже готовы — мгновенно)
    if (this._gameAssetsPromise) {
      await this._gameAssetsPromise;
    }

    await this.fade.toBlack(380);

    // ---- First-run gift: пока экран чёрный, применяем стили ----
    let giftJustGiven = false;
    if (!Progress.giftGiven) {
      giftJustGiven = giveFirstRunGift();
      if (giftJustGiven) this._applyGiftStyles();
    }

    // Decode face assets while the screen is covered, before the first deal/reveal.
    await warmUpDeckDecoded(Card.defaultCardStyle, Card.defaultSuitStyle);

    this.menu.hide();
    this._cleanupGame();
    this.hud.setHidden(!this.debug?.enabled);
    if (this.settingsBtn) this.settingsBtn.style.display = 'none';

    await this.fade.toClear(650);

    // ---- Окно "ВАМ ПОДАРОК!" (только при первом матче) ----
    if (giftJustGiven) {
      await this._showGiftDialog();
    }

    // ---- Жеребьёвка / показ жетона ----
    this.scene.forceMeasure(); // <-- Страховка перед броском монеты
    this.coinToss = new CoinToss(this);
    let firstMove;
    if (Progress.foolToken === null) {
      firstMove = await this.coinToss.run();
    } else {
      await this.coinToss.announceToken(Progress.foolToken);
      firstMove = Progress.foolToken.owner === 'player' ? 'cpu' : 'player';
    }

    if (this.settingsBtn) this.settingsBtn.style.display = '';

    // ---- Матч ----
    this.session = new GameSession(this, {
      skipAnimation: this.tuner.skipAnimation,
      translateMode: mode === 'perevodnoy',
      firstMove,
    });

    setAchievementTimerState({ inGame: true });
    this.session.start().catch(err => console.error('[session] failed:', err));
    ysdk.gameplayStart();
    this._sessionReady = true;
  } catch (err) {
    console.error('[app] start game failed:', err);
    await this.fade.toClear(400);
  } finally {
    this._transitioning = false;
  }
}

  // Онлайн-матч: сервер подбирает соперника (человек из очереди или бот),
  // монетка и колода — серверные; никакой рекламы и наград за матч.
  async _startOnlineGame({ bot = false } = {}) {
    if (this._transitioning) return;
    this._transitioning = true;
    this._sessionReady = false;
    this._lastWasOnline = true;

    try {
      if (this._gameAssetsPromise) {
        await this._gameAssetsPromise;
      }

      await this.fade.toBlack(380);

      // Онлайн-матч: без обучения и диалога подарка — игрок пришёл играть по сети,
      // а не проходить вводные экраны. Подарок/обучение встретят в первом офлайн-матче.

      await warmUpDeckDecoded(Card.defaultCardStyle, Card.defaultSuitStyle);

      // Имя/фото для карточки соперника и окна результатов (VK — из профиля игрока).
      let profile = ysdk.player || null;
      if (!profile?.name && typeof ysdk.refreshPlayer === 'function') {
        try { profile = await ysdk.refreshPlayer(); } catch { /* noop */ }
      }
      const name = profile?.name || ysdk.player?.name || t('menu.player');
      const myPhoto = profile?.photo || ysdk.player?.photo || null;
      const client = new OnlineClient();
      const loadingEl = showLoadingOverlay(t('online.waiting'));
      let matched;
      try {
        matched = await client.connectAndQueue(name, { timeoutMs: 30000, bot });
      } catch (err) {
        console.warn('[app] online connect failed:', err);
        client.close();
        hideLoadingOverlay(loadingEl);
        await this.fade.toClear(400);
        showMessage(t('online.error'), { title: t('menu.online') });
        return;
      }
      hideLoadingOverlay(loadingEl);

      this.menu.hide();
      this._cleanupGame();
      this.hud.setHidden(!this.debug?.enabled);
      if (this.settingsBtn) this.settingsBtn.style.display = 'none';

      await this.fade.toClear(650);

      this.scene.forceMeasure();
      this.session = new GameSession(this, {
        skipAnimation: this.tuner.skipAnimation,
        translateMode: true, // онлайн пока тестируем в переводном режиме
        firstMove: matched.firstAttacker === matched.you ? 'player' : 'cpu',
        online: {
          client,
          deckCards: matched.deckCards,
          you: matched.you,
          opponent: matched.opponent,
          myName: name,
          myPhoto,
        },
      });

      setAchievementTimerState({ inGame: true });
      this.session.start().catch(err => console.error('[session] online failed:', err));
      ysdk.gameplayStart();
      this._sessionReady = true;
    } catch (err) {
      console.error('[app] start online failed:', err);
      await this.fade.toClear(400);
    } finally {
      this._transitioning = false;
    }
  }

  // ---- Онлайн-лобби -------------------------------------------------
  _openLobby() {
    if (!this.onlineLobby) {
      this.onlineLobby = new OnlineLobby({
        onPlayRandom: () => this._startOnlineGame(),
        onPlayBot: () => this._startOnlineGame({ bot: true }),
        onInviteFriend: () => this._inviteFriend(),
      });
    }
    this.onlineLobby.show();
  }

  async _inviteFriend() {
    if (!ysdk.sdk) {
      showMessage(t('share.unavailable'), { title: t('menu.share') });
      return;
    }
    const res = await ysdk.showInviteBox({
      message: t('share.inviteMessage'),
      requestKey: `lobby-invite-${Date.now().toString(36)}`,
    });
    if (res?.success) {
      showMessage(t('share.sent'), { title: t('menu.share') });
    } else if (res?.error) {
      console.info('[app] invite cancelled/failed', res.error?.error_msg || res.error);
    }
  }

  // Кнопка «В лобби» в окне результатов онлайн-матча: реклама, как при выходе
  // из обычного матча, затем главное меню + открытое лобби.
  async _returnToLobby() {
    if (this._transitioning) return;
    setAchievementTimerState({ inGame: false });
    this._transitioning = true;
    this._sessionReady = false;

    this.pauseOverlay.hide();
    this._paused = false;
    audio.resumeAllSfx();
    audio.resumeMusic();
    ysdk.gameplayStop();

    const goEl = document.getElementById('game-over');
    if (goEl) goEl.remove();

    try {
      await this.fade.toBlack(420);
      await this.maybeShowAd();

      this._cleanupGame();
      this._lastWasOnline = false;
      this.hud.setHidden(true);
      if (this.settingsBtn) this.settingsBtn.style.display = 'none';

      this.menu.show();
      await sleep(50);
      await this.fade.toClear(650);
      this._openLobby();
    } catch (err) {
      console.error('[app] return to lobby failed:', err);
      await this.fade.toClear(400);
    } finally {
      this._transitioning = false;
    }
  }

  async _playAgain(mode) {
    const m = mode || this._lastMode || 'perevodnoy';
    const go = document.getElementById('game-over');
    if (go) go.remove();

    // Онлайн-матч: «ещё раз» — снова в очередь, но с рекламой, как офлайн.
    if (this._lastWasOnline) {
      await this.fade.toBlack(320);
      await this.maybeShowAd();
      return this._startOnlineGame();
    }

    if (this._paused) {
      this._paused = false;
      this.pauseOverlay.hide();
    }

    // 1. Чёрный экран → реклама → тик подарка (сообщение) на чёрном
    await this.fade.toBlack(320);
    await this.maybeShowAd();
    if (this.session && this.session._decayTempItems) {
      await this.session._decayTempItems();
    }

    // 2. _startGameFromMenu дополнительно сделает toBlack (no-op, уже чёрный)
    //    и затем fade.toClear — покажет новый матч с актуальным стилем
    return this._startGameFromMenu(m);
  }

  async _exitToMenu() {
    if (this._transitioning) return;
    setAchievementTimerState({ inGame: false });
    this._transitioning = true;
    this._sessionReady = false;

    this.pauseOverlay.hide();
    this._paused = false;
    audio.resumeAllSfx();
    audio.resumeMusic();
    ysdk.gameplayStop();

    // Были ли в окне результатов? → нужен тик подарка
    const hadGameOver = !!document.getElementById('game-over');
    const goEl = document.getElementById('game-over');
    if (goEl) goEl.remove();

    try {
      // 1. Чёрный экран → реклама → тик подарка на чёрном.
      // Онлайн: рекламу не показываем при выходе посреди матча, но показываем
      // при выходе из окна результатов — как в обычном режиме.
      await this.fade.toBlack(420);
      if (!this._lastWasOnline || hadGameOver) await this.maybeShowAd();
      if (!this._lastWasOnline && hadGameOver && this.session && this.session._decayTempItems) {
        await this.session._decayTempItems();
      }

      // 2. Убираем сцену, показываем меню
      this._cleanupGame();
      this._lastWasOnline = false;
      this.hud.setHidden(true);
      if (this.settingsBtn) this.settingsBtn.style.display = 'none';

      this.menu.show();
      await sleep(50);
      await this.fade.toClear(650);
    } catch (err) {
      console.error('[app] exit to menu failed:', err);
      await this.fade.toClear(400);
    } finally {
      this._transitioning = false;
    }
  }

  _cleanupGame() {
    this.interp.resume();
    this.interp.cancelAll();
    this._paused = false;

    // На случай, если пауза была открыта (потеря фокуса, реклама, exit)
    // и её ещё не успели закрыть — скрываем принудительно.
    if (this.pauseOverlay && this.pauseOverlay.hide) this.pauseOverlay.hide();
	
	if (this.coinToss) {
      this.coinToss.destroy();
      this.coinToss = null;
    }
	

    if (this.session) {
      this.session.destroy();
      this.session = null;
    }

    this.cards.length = 0;
    this.gameLayer.innerHTML = '';
    this.deckStackCards = null;
    this._sessionReady = false;
    this._resetAccordions();

    const go = document.getElementById('game-over');
    if (go) go.remove();
  }

  _resetAccordions() {
    const reset = (acc) => {
      if (!acc) return;
      acc.cards = [];
      acc.slotByUid.clear();
      acc._flightCounter = 0;
    };
    reset(this.accordionPlayer);
    reset(this.accordionCpu);
  }

  /* ================================================================
   *  Пауза
   * ================================================================ */

  _openPause() {
    if (this._paused || !this.session) return;
    this._paused = true;
    this.interp.pause();
    audio.stopAllSfx();
    audio.pauseMusic();
    if (this.session) this.session.onPause?.();
    this.pauseOverlay.show();
    ysdk.gameplayStop?.();
  }

  _closePause() {
    if (!this._paused) return;
    this._paused = false;
    this.interp.resume();
    audio.resumeMusic();
    audio.resumeAllSfx();
    if (audio._audioCtx && audio._audioCtx.state === 'suspended') {
      audio._audioCtx.resume().catch(() => {});
    }
    if (this.session) this.session.onResume?.();
    this.pauseOverlay.hide();
    ysdk.gameplayStart?.();
  }

  /* ================================================================
   *  Базовая настройка сцены
   * ================================================================ */

  _setupTable() {
    const bg = document.getElementById('table-bg');
    if (bg && !bg.style.backgroundImage) {
      bg.style.backgroundImage = `url("${ASSETS.table}")`;
    }
  }

  _applyGiftStyles() {
    const g = GIFT_ITEMS;

    // shirt
    GameSettings.shirtStyle = g.shirt.index;
    Card.defaultShirtUrl = ASSETS.shirts[g.shirt.index];

    // table
    GameSettings.tableStyle = g.table.index;
    const bg = document.getElementById('table-bg');
    if (bg) bg.style.backgroundImage = `url("${ASSETS.tables[g.table.index]}")`;

    // decor
    GameSettings.decorStyle = g.decor.index;
    const decor = document.getElementById('decor-layer');
    if (decor) decor.style.backgroundImage = `url("${ASSETS.decorations[g.decor.index]}")`;

    // design — из индекса в строковый id
    const designIds = ['grid', 'center', 'rank', 'rank-no-corners'];
    GameSettings.cardStyle = designIds[g.design.index] || 'grid';
    Card.defaultCardStyle = GameSettings.cardStyle;

    // suits
    const suitIds = ['default', 'paper', 'barhat', 'gradient', 'ruby', 'golden'];
    GameSettings.suitStyle = suitIds[g.suits.index] || 'gradient';
    Card.defaultSuitStyle = GameSettings.suitStyle;

    saveSettings();

    // пересобрать кеш карт под новые стили
    clearCache();
    warmUpDeck(GameSettings.cardStyle, GameSettings.suitStyle);
  }

  _applySettings() {
    audio.setVolume(GameSettings.masterVolume ?? 0.8);
    audio.setSfxEnabled(GameSettings.sfxEnabled !== false);
    if (GameSettings.musicEnabled === false) audio.disableMusic();
    else audio.enableMusic();

    Card.defaultCardStyle = GameSettings.cardStyle || 'grid';
    Card.defaultSuitStyle = GameSettings.suitStyle || 'gradient';
    Card.defaultShirtUrl  = ASSETS.shirts[GameSettings.shirtStyle ?? 0] || ASSETS.shirt;

    const bg = document.getElementById('table-bg');
    if (bg) {
      const url = ASSETS.tables[GameSettings.tableStyle ?? 0] || ASSETS.tables[0];
      bg.style.backgroundImage = url ? `url("${url}")` : '';
    }

    const decor = document.getElementById('decor-layer');
    if (decor) {
      const idx = GameSettings.decorStyle;
      if (idx >= 0 && ASSETS.decorations[idx]) {
        decor.style.backgroundImage = `url("${ASSETS.decorations[idx]}")`;
      } else {
        decor.style.backgroundImage = '';
      }
    }

    warmUpDeck(Card.defaultCardStyle, Card.defaultSuitStyle);
  }

  _applyScenePreset() {
    SceneLayout.setPreset(uiScale.isMobile ? 'mobile' : 'desktop');
  }

  _setupMarkers() {
    if (DEV_MODE) {
      this.tuner = installLayoutTuner({ onChange: () => this._relayoutAll() });
    } else {
      this.tuner = { skipAnimation: false };
    }

    this._relayoutAll();
    this.scene.onResize(() => this._relayoutAll());
    uiScale.onChange(() => {
      this._applyScenePreset();
      this.scene.forceMeasure(); // <-- Принудительно синхронизируем размеры
      this._relayoutAll();
    });
  }

  _setupInput() {
    this.capture.onPress((x, y) => {
      if (!this._sessionReady || !this.session) return;
      if (this._paused) return;
      if (document.getElementById('game-over')) return;
      if (document.querySelector('.msg-overlay')) return;
      this.session.handleClick(x, y);
    });
    this.capture.onMove(() => {});
    this.capture.onRelease(() => {});
  }

  _relayoutAll() {
    SceneLayout.apply(this.markers, this.scene);
    const C = SceneLayout.config;

    for (const c of this.cards) if (c.marker) c.relayout(this.scene);

    if (this.deckStackCards) {
      const cw = REAL.w, ch = REAL.h;
      this.deckStackCards.forEach((c, i) => {
        c.setPixelOffset(i * C.deckStackDx * cw * (GameSettings.handedness === 'left' ? -1 : 1), i * C.deckStackDy * ch);
        c.relayout(this.scene);
      });
      if (this.session && this.session._positionDeckShadow) {
        this.session._positionDeckShadow();
      }
    }

    if (this.accordionPlayer) this.accordionPlayer.relayout();
    if (this.accordionCpu)    this.accordionCpu.relayout();

    if (this.session) {
      if (this.session.slotUIs) for (const s of this.session.slotUIs) s.relayout();
      this.session._repositionActionButton();
	  this.session._updateDeckCounter?.();
		if (this.session && this.session.trumpSuitEl) {
			this.session._updateTrumpSuitIconPosition();
		}
    }

    this._positionSettingsButton();
    if (this.debug) this.debug.requestRender();
  }

  /* ================================================================
   *  Кнопка настроек
   * ================================================================ */

  _positionSettingsButton() {
    if (!this.settingsBtn) return;
    const r = this.sceneEl.getBoundingClientRect();
    const W = r.width, H = r.height;
    const isMobile = uiScale.isMobile;

    let L, T, size;

    if (isMobile) {
      // На мобилке колода уходит за край (frameL < 0) — поэтому
      // для кнопки паузы используем фиксированный отступ от края.
      const pad = Math.round(10 * uiScale.scale);
      // Размер примерно вдвое меньше десктопного
      size = Math.max(36, Math.min(48, Math.min(W, H) * 0.09));
      L = GameSettings.handedness === 'left' ? W - size - pad : pad;
      T = pad;
    } else {
      const C = SceneLayout.config;
      size = Math.max(60, Math.min(76, Math.min(W, H) * 0.055));
      L = GameSettings.handedness === 'left'
        ? W - C.frameR * W - size
        : C.frameL * W;
      T = C.frameT * H;
    }

    this.settingsBtn.style.left   = (r.left + L) + 'px';
    this.settingsBtn.style.top    = (r.top  + T) + 'px';
    this.settingsBtn.style.width  = size + 'px';
    this.settingsBtn.style.height = size + 'px';
  }

  _createSettingsButton() {
    const btn = document.createElement('button');
    btn.id = 'settings-btn';
    btn.setAttribute('aria-label', 'Пауза');

    const im = document.createElement('img');
    im.src = ASSETS.settingsIcon;
    im.alt = '';
    im.draggable = false;
    im.style.cssText = 'display:block;width:64%;height:64%;object-fit:contain;pointer-events:none;';
    im.onerror = () => {
      im.remove();
      btn.textContent = '⚙';
    };
    btn.appendChild(im);

    btn.addEventListener('click', () => {
      audio.playSfx('tap');
      this._openPause();
    });
    document.body.appendChild(btn);
    this.settingsBtn = btn;
    this._positionSettingsButton();
  }

  _showGiftDialog() {
    return new Promise(resolve => {
      const el = document.createElement('div');
      el.className = 'msg-overlay';
      el.style.display = 'flex';
      el.innerHTML = `
        <div class="msg-overlay__box msg-overlay__box--gift">
          <div class="msg-overlay__title">${t('gift.title')}</div>
          <div class="gift-joker">
            <img src="${ASSETS.jokerFaceSmiling}" alt="">
          </div>
          <div class="msg-overlay__body">
            ${t('gift.text')}
            <div class="gift-hint">${t('gift.hint')}</div>
          </div>
          <div class="msg-overlay__actions">
            <button class="mm-btn mm-btn--small" data-action="ok">${t('gift.ok')}</button>
            <button class="mm-btn mm-btn--small mm-btn--primary" data-action="tutorial">${t('gift.tutorial')}</button>
          </div>
        </div>
      `;
      document.getElementById('scene').appendChild(el);

      const btnOk = el.querySelector('[data-action="ok"]');
      const btnTut = el.querySelector('[data-action="tutorial"]');
      
      // Автофокус на ОК (по умолчанию)
      if (window.__lastInputWasKeyboard) {
        requestAnimationFrame(() => btnOk.classList.add('kbd-focus'));
      }

      // Навигация стрелками внутри окна подарка
      const navHandler = (e) => {
        if (!el.parentNode) return; // Если окно закрыто
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter'].includes(e.key)) {
          e.preventDefault();
          e.stopImmediatePropagation(); // Блокируем глобальные обработчики
          
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            audio.playSfx('tap');
            if (btnOk.classList.contains('kbd-focus')) {
              btnOk.classList.remove('kbd-focus');
              btnTut.classList.add('kbd-focus');
            } else {
              btnTut.classList.remove('kbd-focus');
              btnOk.classList.add('kbd-focus');
            }
          }
          if (e.key === 'Enter') {
            const active = el.querySelector('.kbd-focus');
            if (active) active.click();
          }
        }
      };
      window.addEventListener('keydown', navHandler);

      const cleanup = () => {
        window.removeEventListener('keydown', navHandler);
        el.remove();
      };

      btnOk.addEventListener('click', () => {
        audio.playSfx('tap_up');
        cleanup();
        resolve(false);
      });

      btnTut.addEventListener('click', async () => {
        audio.playSfx('tap');
        cleanup();
        const tut = new Tutorial();
        await tut.open();
        resolve(true);
      });
    });
  }

  /* ================================================================
   *  Аккордеоны
   * ================================================================ */

  _createAccordions() {
    this.accordionPlayer = new Accordion({
      scene: this.scene, interp: this.interp,
      anchorL: this.markers.get('acc_player_L'),
      anchorR: this.markers.get('acc_player_R'),
      insertAnchor: this.markers.get('ins_player_L'),
      cardLayer: this.handLayer,
      baseMinDist: REAL.w * 0.9,
      fanDir: +1,
    });
    this.accordionCpu = new Accordion({
      scene: this.scene, interp: this.interp,
      anchorL: this.markers.get('acc_cpu_L'),
      anchorR: this.markers.get('acc_cpu_R'),
      insertAnchor: this.markers.get('ins_cpu_L'),
      baseMinDist: REAL.w * 0.9, fanDir: -1,
      sortCards: false,
    });
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const app = new App();
  app._createSettingsButton();
  window.__app = app;
  window.SceneLayout = SceneLayout;   // для отладки
});