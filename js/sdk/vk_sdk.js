/**
 * VK Games adapter. The game uses this adapter in every environment:
 * - inside VK, successful VKWebAppInit enables VK Bridge services;
 * - outside VK, platform calls are safe local stubs and progress stays local.
 * The legacy Yandex adapter is intentionally not imported by the VK build.
 */
function describeVkError(error) {
  if (!error) return 'unknown';
  if (typeof error === 'string') return error;
  return error.error_msg || error.error_type || error.message || JSON.stringify(error);
}

function rewardError(code, details) {
  const error = new Error(details || code);
  error.code = code;
  return error;
}

export class VKGamesSDK {
  constructor() {
    this.sdk = null;
    this.player = null;
    this._ready = false;
    this._platform = 'local';
    this._paused = false;
    this._callbacks = { pause: [], resume: [] };
    this._fallbackLang = 'ru';
    this._deviceType = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ? 'mobile' : 'desktop';
  }

  get isReady() { return this._ready; }
  get isMock() {
    const host = location.hostname;
    const explicitMock = new URLSearchParams(location.search).has('mockAds');
    return explicitMock || host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local') || host.endsWith('.github.io');
  }
  get isYandex() { return false; }

  async init() {
    this._fallbackLang = (navigator.language || 'ru').slice(0, 2).toLowerCase();
    const host = location.hostname;
    const isLocalDevelopment = host === 'localhost' || host === '127.0.0.1' || host === '' || host.endsWith('.local');
    if (isLocalDevelopment) {
      console.info('[vk] local development host; skipping Bridge handshake');
      return false;
    }
    const bridge = window.vkBridge;
    if (!bridge || typeof bridge.send !== 'function') {
      console.info('[vk] Bridge unavailable; local stub mode');
      return false;
    }

    try {
      await bridge.send('VKWebAppInit', {});
      this.sdk = bridge;
      this._platform = 'vk';
      this._ready = true;
      this._bindLifecycle();
      this._preloadAds();
      console.info('[vk] Bridge initialized');
      return true;
    } catch (error) {
      // A bundled Bridge is also present in local/browser builds. Only a
      // successful platform handshake activates VK behavior.
      console.info('[vk] Not running in VK; local stub mode', error?.message || error);
      this.sdk = null;
      this._platform = 'local';
      this._ready = false;
      return false;
    }
  }

  _bindLifecycle() {
    this.sdk.subscribe(({ detail }) => {
      if (detail?.type === 'VKWebAppViewHide') this._setPaused(true);
      if (detail?.type === 'VKWebAppViewRestore') this._setPaused(false);
    });
    document.addEventListener('visibilitychange', () => this._setPaused(document.hidden));
  }

  async _checkNativeAds(ad_format) {
    if (!this.sdk) return false;
    try {
      const data = await this.sdk.send('VKWebAppCheckNativeAds', { ad_format });
      return data?.result === true;
    } catch (error) {
      console.info('[vk] ad check unavailable', ad_format, describeVkError(error));
      return false;
    }
  }

  _preloadAds() {
    if (!this.sdk) return;
    for (const ad_format of ['interstitial', 'reward']) {
      this._checkNativeAds(ad_format);
    }
  }

  _setPaused(paused) {
    if (this._paused === paused) return;
    this._paused = paused;
    this._emit(paused ? 'pause' : 'resume');
  }

  _emit(event) {
    for (const fn of this._callbacks[event] || []) {
      try { fn(); } catch (error) { console.warn('[vk] lifecycle callback failed', error); }
    }
  }

  on(event, fn) {
    const key = event === 'game_api_pause' ? 'pause' : event === 'game_api_resume' ? 'resume' : null;
    if (key && typeof fn === 'function') this._callbacks[key].push(fn);
  }

  gameReady() { /* VKWebAppInit is the VK launch handshake. */ }
  gameplayStart() { /* No Yandex GameplayAPI in VK Games. */ }
  gameplayStop() { /* No Yandex GameplayAPI in VK Games. */ }

  async saveProgress(data) {
    try { localStorage.setItem('fool_progress', JSON.stringify(data)); } catch {}
    if (!this.sdk) return false;
    try {
      await this.sdk.send('VKWebAppStorageSet', { key: 'fool_progress', value: JSON.stringify(data) });
      return true;
    } catch (error) {
      console.warn('[vk] cloud save failed; local copy retained', error);
      return false;
    }
  }

  async loadProgress() {
    if (this.sdk) {
      try {
        const result = await this.sdk.send('VKWebAppStorageGet', { keys: ['fool_progress'] });
        const raw = result?.keys?.find(item => item.key === 'fool_progress')?.value;
        if (raw) {
          const data = JSON.parse(raw);
          try { localStorage.setItem('fool_progress', raw); } catch {}
          return data;
        }
      } catch (error) {
        console.warn('[vk] cloud load failed; trying local copy', error);
      }
    }
    try {
      const raw = localStorage.getItem('fool_progress');
      return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
  }

  // В ОК профильные данные нужно брать с локальной площадки (use_local=true);
  // платформу определяем по vk_platform из параметров запуска.
  async _isLocalPlatform() {
    if (!this._useLocalPromise) {
      this._useLocalPromise = (async () => {
        try {
          const params = await this.sdk.send('VKWebAppGetLaunchParams', {});
          return String(params?.vk_platform || '').includes('_ok');
        } catch {
          return false;
        }
      })();
    }
    return this._useLocalPromise;
  }

  async getPlayerProfile() {
    if (!this.sdk) return null;
    try {
      const useLocal = await this._isLocalPlatform();
      const data = await this.sdk.send('VKWebAppGetUserInfo', { use_local: useLocal });
      if (!data?.id) return null;
      return {
        id: data.id,
        firstName: data.first_name || '',
        lastName: data.last_name || '',
        name: `${data.first_name || ''} ${data.last_name || ''}`.trim(),
        photo: data.photo_200 || data.photo_100 || data.photo_max_orig || null,
      };
    } catch (error) {
      console.info('[vk] player profile unavailable', describeVkError(error));
      return null;
    }
  }

  async refreshPlayer() {
    this.player = await this.getPlayerProfile();
    return this.player;
  }

  // Нативное окно приглашения друзей в игру (VKWebAppShowInviteBox).
  // message обязателен только в ОК (Web/Mobile Web); в ВК его не передаём.
  async showInviteBox({ message, requestKey } = {}) {
    if (!this.sdk) return { success: false, unavailable: true };
    const params = {};
    if (message && await this._isLocalPlatform()) params.message = message;
    if (requestKey) params.requestKey = requestKey;
    try {
      const data = await this.sdk.send('VKWebAppShowInviteBox', params);
      return {
        success: !!data?.success,
        notSentIds: Array.isArray(data?.notSentIds) ? data.notSentIds : [],
      };
    } catch (error) {
      console.info('[vk] invite box closed/failed', describeVkError(error));
      return { success: false, error };
    }
  }

  isAuthorized() { return this._platform === 'vk' && this._ready; }
  async authorize() { return null; }

  _subscribeShowStart(onOpen) {
    let opened = false;
    const handler = ({ detail }) => {
      if (detail?.type === 'VKWebAppShowNativeAdsResult' && !opened) {
        opened = true;
        onOpen?.();
      }
    };
    this.sdk.subscribe(handler);
    return () => {
      if (typeof this.sdk.unsubscribe === 'function') this.sdk.unsubscribe(handler);
    };
  }

  async showInterstitial({ onOpen, onClose, onError } = {}) {
    if (this.isMock || this._platform !== 'vk' || !this.sdk) {
      console.info('[vk] interstitial skipped (no VK Bridge)');
      onClose?.(false);
      return;
    }
    let unsubscribe = null;
    try {
      await this._checkNativeAds('interstitial');
      unsubscribe = this._subscribeShowStart(onOpen);
      const data = await this.sdk.send('VKWebAppShowNativeAds', { ad_format: 'interstitial' });
      if (data?.result === true) {
        onClose?.(true);
      } else {
        console.info('[vk] interstitial not shown');
        onError?.(new Error('vk_interstitial_not_shown'));
        onClose?.(false);
      }
    } catch (error) {
      console.warn('[vk] interstitial ad failed', describeVkError(error));
      onError?.(error);
      onClose?.(false);
    } finally {
      unsubscribe?.();
    }
  }

  async showRewarded({ onOpen, onReward, onClose, onError } = {}) {
    if (this.isMock) {
      // Development-only simulation; this is not a real ad or monetization event.
      console.info('[vk] local rewarded-ad stub');
      onOpen?.();
      setTimeout(() => { onReward?.(); onClose?.(); }, 500);
      return;
    }
    if (this._platform !== 'vk' || !this.sdk) {
      onError?.(new Error('vk_ads_unavailable'));
      onClose?.();
      return;
    }
    let unsubscribe = null;
    let showStarted = false;
    let showStartAt = 0;
    try {
      // Check triggers background preloading; ShowNativeAds itself requests
      // materials if they are not ready yet, so a false check must not block the ad.
      const ready = await this._checkNativeAds('reward');
      console.info('[vk] reward ad preload ready:', ready);
      unsubscribe = this._subscribeShowStart(() => {
        showStarted = true;
        onOpen?.();
      });
      showStartAt = Date.now();
      const data = await this.sdk.send('VKWebAppShowNativeAds', { ad_format: 'reward' });
      const elapsedMs = Date.now() - showStartAt;
      // Reward is granted only after VK confirms the ad was shown.
      if (data?.result === true) {
        console.info('[vk] reward ad completed', { elapsedMs, showStarted });
        onReward?.();
      } else {
        const code = showStarted || elapsedMs >= 2500
          ? 'reward_interrupted' : 'reward_unavailable';
        console.info('[vk] reward ad not shown', code, { elapsedMs, showStarted, data });
        onError?.(rewardError(code, describeVkError(data)));
      }
    } catch (error) {
      const elapsedMs = showStartAt ? Date.now() - showStartAt : 0;
      const code = showStarted || elapsedMs >= 2500
        ? 'reward_interrupted' : 'reward_unavailable';
      console.warn('[vk] rewarded ad failed', code, { elapsedMs, showStarted, error: describeVkError(error) });
      onError?.(rewardError(code, describeVkError(error)));
    } finally {
      unsubscribe?.();
      onClose?.();
    }
  }

  async requestFullscreen() {
    try {
      const el = document.documentElement;
      const request = el.requestFullscreen || el.webkitRequestFullscreen;
      if (request && !document.fullscreenElement) {
        await request.call(el);
        return true;
      }
    } catch (error) { console.warn('[vk] fullscreen unavailable', error); }
    return false;
  }

  async exitFullscreen() {
    try {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (document.fullscreenElement && exit) {
        await exit.call(document);
        return true;
      }
    } catch (error) { console.warn('[vk] exit fullscreen failed', error); }
    return false;
  }

  getFullscreenStatus() { return document.fullscreenElement ? 'on' : 'off'; }
  getLang() { return this._fallbackLang || 'ru'; }
  getLanguage() { return this.getLang(); }
  getDeviceType() { return this._deviceType; }
  isTV() { return false; }
  isMobile() { return this._deviceType === 'mobile'; }
  isDesktop() { return this._deviceType === 'desktop'; }
}

export const ysdk = new VKGamesSDK();
