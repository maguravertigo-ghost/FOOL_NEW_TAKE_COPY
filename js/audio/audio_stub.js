/** Silent audio implementation used only in the VK hosting build. */
export class AudioEngine {
  constructor() {
    this.masterVolume = 0.8;
    this.sfxEnabled = false;
    this.musicEnabled = false;
    this._audioCtx = null;
    this._sfxPaused = false;
  }
  setVolume(value) { this.masterVolume = Math.max(0, Math.min(1, Number(value) || 0)); }
  getVolume() { return this.masterVolume; }
  ensureStarted() {}
  startMusic() {}
  stopMusic() {}
  enableMusic() { this.musicEnabled = true; }
  disableMusic() { this.musicEnabled = false; }
  playSfx() {}
  stopAllSfx() { this._sfxPaused = true; }
  pauseAllSfx() { this._sfxPaused = true; }
  resumeAllSfx() { this._sfxPaused = false; }
  pauseMusic() {}
  resumeMusic() {}
  setSfxEnabled(enabled) { this.sfxEnabled = !!enabled; }
}

export const audio = new AudioEngine();
