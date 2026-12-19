// CrazyGames SDK v3 wrapper. Every call is guarded so the game also runs on any other host
// (or offline) without the SDK.
const SAVE_KEY = 'cricketchase3d_save';

class PlatformImpl {
  constructor() {
    this.env = 'none';
    this.sdk = null;
    this.enabled = false;
    this.muted = false;       // SDK-forced mute (takes priority over the in-game toggle)
    this.adPlaying = false;
    this.adsDisabled = false; // e.g. Basic Launch
    this.adblock = false;
    this.playing = false;
    this.listeners = new Set();
  }

  async init() {
    const sdk = window.CrazyGames && window.CrazyGames.SDK;
    if (!sdk) return;
    // On unrelated domains init() waits ~7s before reporting "disabled": skip it there. CrazyGames
    // (live and its QA tool) runs the game inside an iframe, whatever domain the files are served
    // from, so an embedded game always tries the SDK.
    let framed = true;
    try { framed = window.self !== window.top; } catch (e) { framed = true; }
    const likely = framed || /crazygames|localhost|127\.0\.0\.1/.test(location.hostname) || /useLocalSdk=true/.test(location.search);
    if (!likely) { console.info('[platform] not on CrazyGames: SDK skipped'); return; }
    try {
      // never let a stuck SDK block the game from starting
      await Promise.race([sdk.init(), new Promise((_, rej) => setTimeout(() => rej(new Error('SDK init timeout')), 12000))]);
    } catch (e) {
      console.warn('[platform] SDK init failed', e);
      return;
    }
    this.env = sdk.environment;
    console.info('[platform] SDK environment:', this.env);
    if (this.env !== 'local' && this.env !== 'crazygames') return;
    this.sdk = sdk;
    this.enabled = true;
    try {
      this.muted = !!sdk.game.settings.muteAudio;
      sdk.game.addSettingsChangeListener((s) => { this.muted = !!s.muteAudio; this.emit(); });
    } catch (e) { /* ignore */ }
    try { this.adblock = !!(await sdk.ad.hasAdblock()); } catch (e) { /* ignore */ }
    console.info('[platform] ads ready; adblock:', this.adblock);
  }

  onChange(fn) { this.listeners.add(fn); }
  emit() { for (const fn of this.listeners) fn(this); }

  safe(fn) {
    if (!this.enabled) return undefined;
    try { return fn(this.sdk); } catch (e) { console.warn('[platform]', e); return undefined; }
  }

  /** 'desktop' | 'tablet' | 'mobile' | null */
  get deviceType() {
    return this.safe((s) => s.user.systemInfo.device.type) || null;
  }

  loadingStart() { this.safe((s) => s.game.loadingStart()); }
  loadingStop() { this.safe((s) => s.game.loadingStop()); }

  gameplayStart() {
    if (this.playing) return;
    this.playing = true;
    this.safe((s) => s.game.gameplayStart());
  }

  gameplayStop() {
    if (!this.playing) return;
    this.playing = false;
    this.safe((s) => s.game.gameplayStop());
  }

  happytime() { this.safe((s) => s.game.happytime()); }
  progress(pct) { this.safe((s) => s.game.reportGameCompletedPercentage(Math.max(0, Math.min(100, Math.round(pct))))); }
  setContext(ctx) { this.safe((s) => s.game.setGameContext(ctx)); }
  clearContext() { this.safe((s) => s.game.clearGameContext()); }

  /** Rewarded ads can be offered (SDK live, not known to be disabled, no adblocker). */
  get rewardedAvailable() { return this.enabled && !this.adsDisabled && !this.adblock; }

  /**
   * Request a video ad. Resolves { ok, code } once the ad finished or failed.
   * onStart/onEnd fire only if an ad actually started (mute / unmute there).
   */
  requestAd(type, { onStart, onEnd } = {}) {
    if (!this.enabled) return Promise.resolve({ ok: false, code: 'unavailable' });
    return new Promise((resolve) => {
      let started = false;
      let settled = false;
      const finish = (ok, code) => {
        if (settled) return;
        settled = true;
        if (started) { this.adPlaying = false; this.emit(); if (onEnd) onEnd(); }
        resolve({ ok, code });
      };
      try {
        this.sdk.ad.requestAd(type, {
          adStarted: () => { started = true; this.adPlaying = true; this.emit(); if (onStart) onStart(); },
          adFinished: () => finish(true),
          adError: (err) => {
            const code = err && err.code;
            console.info('[platform]', type, 'ad not shown:', code || err);
            if (code === 'adsDisabled') this.adsDisabled = true;
            if (code === 'adblock') this.adblock = true;
            finish(false, code || 'other');
          },
        });
      } catch (e) {
        finish(false, 'other');
      }
    });
  }

  // ------------------------------------------------------------ progress storage
  load() {
    let raw = null;
    if (this.enabled) {
      raw = this.safe((s) => s.data.getItem(SAVE_KEY));
      if (!raw) {
        // migrate a local save made before the SDK was available
        try { raw = localStorage.getItem(SAVE_KEY); } catch (e) { raw = null; }
        if (raw) this.safe((s) => s.data.setItem(SAVE_KEY, raw));
      }
    } else {
      try { raw = localStorage.getItem(SAVE_KEY); } catch (e) { raw = null; }
    }
    try { return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }

  save(obj) {
    const s = JSON.stringify(obj);
    if (this.enabled) this.safe((sdk) => sdk.data.setItem(SAVE_KEY, s));
    try { localStorage.setItem(SAVE_KEY, s); } catch (e) { /* private mode */ }
  }
}

export const Platform = new PlatformImpl();
