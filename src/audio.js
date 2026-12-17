// All sounds are synthesised with WebAudio — no audio files required.
export class Audio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.forceMuted = false; // platform mute / ad playing
    // iOS suspends the AudioContext in the background: resume on the next user gesture
    const resume = () => { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); };
    window.addEventListener('touchend', resume, { passive: true });
    window.addEventListener('click', resume);
    window.addEventListener('keydown', resume);
  }

  get gainTarget() { return this.enabled && !this.forceMuted ? 0.8 * (this.volume ?? 1) : 0; }

  /** 0..1 master volume from the settings menu */
  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(this.gainTarget, this.ctx.currentTime, 0.05);
  }

  setForceMuted(m) {
    this.forceMuted = m;
    if (this.master) this.master.gain.setTargetAtTime(this.gainTarget, this.ctx.currentTime, 0.03);
  }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.gainTarget;
    this.master.connect(this.ctx.destination);
    this.noiseBuf = this.makeNoise(2);
    this.startCrowd();
  }

  setEnabled(on) {
    this.enabled = on;
    if (this.master) this.master.gain.setTargetAtTime(this.gainTarget, this.ctx.currentTime, 0.05);
  }

  makeNoise(sec) {
    const len = this.ctx.sampleRate * sec;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.02 * w) / 1.02; // brownish
      d[i] = w * 0.5 + last * 3;
    }
    return buf;
  }

  noise(dur, { freq = 1000, q = 1, gain = 0.5, type = 'bandpass', attack = 0.002, when = 0 } = {}) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + when;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t, Math.random()); src.stop(t + dur + 0.05);
  }

  tone(freq, dur, { type = 'sine', gain = 0.3, slide = 0, when = 0 } = {}) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + when;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  bat(quality = 1) {
    // sharp "tock" of willow on leather
    this.tone(1800 + quality * 600, 0.05, { type: 'triangle', gain: 0.35 + quality * 0.3, slide: -900 });
    this.noise(0.09, { freq: 2600, q: 2.5, gain: 0.5 + quality * 0.4 });
    this.tone(420, 0.08, { type: 'sine', gain: 0.25, slide: -200 });
  }

  edge() {
    this.tone(2400, 0.03, { type: 'square', gain: 0.12, slide: -1200 });
    this.noise(0.05, { freq: 3500, q: 4, gain: 0.2 });
  }

  bounce(v = 1) {
    this.tone(130, 0.07, { gain: Math.min(0.35, 0.1 * v), slide: -60 });
    this.noise(0.04, { freq: 400, q: 1, gain: Math.min(0.2, 0.06 * v), type: 'lowpass' });
  }

  pad() {
    this.noise(0.12, { freq: 300, q: 0.8, gain: 0.5, type: 'lowpass' });
    this.tone(160, 0.1, { gain: 0.25, slide: -80 });
  }

  stumps() {
    this.tone(900, 0.07, { type: 'triangle', gain: 0.4, slide: -300 });
    this.tone(1300, 0.06, { type: 'triangle', gain: 0.3, slide: -500, when: 0.03 });
    this.noise(0.18, { freq: 1500, q: 3, gain: 0.35 });
  }

  glove() {
    this.noise(0.08, { freq: 700, q: 1.2, gain: 0.45 });
    this.tone(220, 0.06, { gain: 0.2 });
  }

  click() {
    this.tone(880, 0.04, { type: 'square', gain: 0.06 });
  }

  startCrowd() {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = 700; f.Q.value = 0.5;
    this.crowdGain = this.ctx.createGain();
    this.crowdGain.gain.value = 0.05;
    src.connect(f); f.connect(this.crowdGain); this.crowdGain.connect(this.master);
    src.start();
  }

  cheer(intensity = 1, dur = 3) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const g = this.crowdGain.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0.05 + 0.3 * intensity, t + 0.35);
    g.linearRampToValueAtTime(0.05 + 0.18 * intensity, t + dur * 0.6);
    g.linearRampToValueAtTime(0.05, t + dur);
    // extra whoops
    for (let i = 0; i < 4 * intensity; i++) {
      this.noise(0.6, { freq: 1200 + Math.random() * 1500, q: 8, gain: 0.05 * intensity, when: Math.random() * 1.2, attack: 0.1 });
    }
  }

  groan() {
    if (!this.ctx) return;
    this.noise(1.2, { freq: 350, q: 1.5, gain: 0.25, attack: 0.15 });
  }
}
