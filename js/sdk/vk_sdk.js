/**
 * VK Games adapter. The game uses this adapter in every environment:
 * - inside VK, successful VKWebAppInit enables VK Bridge services;
 * - outside VK, platform calls are safe local stubs and progress stays local.
 * The legacy Yandex adapter is intentionally not imported by the VK build.
 */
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

  async refreshPlayer() { return null; }
  isAuthorized() { return this._platform === 'vk' && this._ready; }
  async authorize() { return null; }

  async showInterstitial({ onClose } = {}) {
    // Ads are deliberately not enabled until VK monetization is configured.
    onClose?.(false);
  }

  async showRewarded({ onOpen, onReward, onClose, onError } = {}) {
    if (this.isMock) {
      // Development-only simulation; this is not a real ad or monetization event.
      console.info('[vk] local rewarded-ad stub');
      onOpen?.();
      setTimeout(() => { onReward?.(); onClose?.(); }, 500);
      return;
    }
    // Never grant a reward in VK until the real VK ad result is verified.
    onError?.(new Error('vk_ads_not_configured'));
    onClose?.();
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
