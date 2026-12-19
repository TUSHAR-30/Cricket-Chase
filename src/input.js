// Unified keyboard / mouse / touch input.
export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.joy = { x: 0, y: 0, active: false, id: null };
    this.shuf = { l: false, r: false }; // footwork buttons held
    this.handlers = { action: () => {}, aimDelta: () => {}, aimHover: () => {}, aimSet: () => {}, aimLeave: () => {}, aimPad: () => {}, variation: () => {}, side: () => {}, pause: () => {}, review: () => {}, anyKey: () => {} };
    this.enabled = { bat: false, bowl: false };
    this.bindKeys();
    this.bindJoystick();
    this.bindButtons();
    this.bindAim();
  }

  on(name, fn) { this.handlers[name] = fn; }

  bindKeys() {
    const map = { j: 'ground', ' ': 'ground', k: 'loft', l: 'defend', r: 'run', b: 'back', shift: 'loft' };
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (e.repeat) { this.keys.add(k); return; }
      this.keys.add(k);
      if (k === 'escape' || k === 'p') { this.handlers.pause(); return; }
      if (k === 'v') this.handlers.review();
      if (k === 'c' && this.handlers.camera) this.handlers.camera();
      const fw = { arrowleft: 'sh-l', arrowright: 'sh-r' }[k];
      if (fw && this.enabled.bat) this.flashShuffle(fw, true);
      this.handlers.anyKey(k);
      if (this.enabled.bat && map[k]) { e.preventDefault(); this.handlers.action(map[k]); this.flash(map[k]); }
      if (this.enabled.bowl) {
        if (k === ' ' || k === 'enter' || k === 'b') { e.preventDefault(); this.handlers.action('bowl'); this.flash('bowl'); }
        if (k >= '1' && k <= '9') this.handlers.variation(+k - 1);
        if (k === 'o') this.handlers.side();
      }
    });
    window.addEventListener('keyup', (e) => {
      const k = e.key.toLowerCase();
      this.keys.delete(k);
      const fw = { arrowleft: 'sh-l', arrowright: 'sh-r' }[k];
      if (fw) this.flashShuffle(fw, false);
    });
    window.addEventListener('blur', () => this.keys.clear());
  }

  flash(act) {
    const el = document.querySelector(`.act[data-act="${act}"]`);
    if (!el) return;
    el.classList.add('pressed');
    setTimeout(() => el.classList.remove('pressed'), 120);
  }

  flashShuffle(id, on) { const el = document.getElementById(id); if (el) el.classList.toggle('pressed', on); }

  /** footwork: -1 move left on screen, +1 right, 0 still (← → or the move buttons, held) */
  getShuffle() {
    const k = this.keys;
    const l = k.has('arrowleft') || this.shuf.l, r = k.has('arrowright') || this.shuf.r;
    return (r ? 1 : 0) - (l ? 1 : 0);
  }

  /**
   * Shot aim: x right(+) / left(-), y up(+) toward bowler, null when neutral. W A S D or the joystick
   * (the arrow keys are footwork while batting).
   */
  getDir() {
    let x = 0, y = 0;
    const k = this.keys;
    if (k.has('a')) x -= 1;
    if (k.has('d')) x += 1;
    if (k.has('w')) y += 1;
    if (k.has('s')) y -= 1;
    if (this.joy.active || Math.hypot(this.joy.x, this.joy.y) > 0.01) { x = this.joy.x; y = this.joy.y; }
    if (Math.hypot(x, y) < 0.3) return null;
    return { x, y };
  }

  getAimKeys() {
    const k = this.keys;
    let x = 0, y = 0;
    if (k.has('arrowleft') || k.has('a')) x -= 1;
    if (k.has('arrowright') || k.has('d')) x += 1;
    if (k.has('arrowup') || k.has('w')) y += 1;
    if (k.has('arrowdown') || k.has('s')) y -= 1;
    return { x, y };
  }

  bindJoystick() {
    const ring = document.getElementById('joy-ring');
    const knob = document.getElementById('joy-knob');
    const R = () => ring.clientWidth / 2;
    const setKnob = (x, y) => { knob.style.transform = `translate(${x * R() * 0.62}px, ${-y * R() * 0.62}px)`; };
    const move = (e) => {
      const r = ring.getBoundingClientRect();
      let dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
      let dy = -(e.clientY - (r.top + r.height / 2)) / (r.height / 2);
      const m = Math.hypot(dx, dy);
      if (m > 1) { dx /= m; dy /= m; }
      this.joy.x = dx; this.joy.y = dy;
      setKnob(dx, dy);
    };
    ring.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.joy.active = true; this.joy.id = e.pointerId;
      ring.setPointerCapture(e.pointerId);
      move(e);
    });
    ring.addEventListener('pointermove', (e) => { if (this.joy.active && e.pointerId === this.joy.id) move(e); });
    const end = (e) => {
      if (e.pointerId !== this.joy.id) return;
      this.joy.active = false;
      // keep the aim for a short moment so a quick flick + tap still counts
      const keep = { x: this.joy.x, y: this.joy.y };
      setTimeout(() => { if (!this.joy.active && this.joy.x === keep.x && this.joy.y === keep.y) { this.joy.x = 0; this.joy.y = 0; setKnob(0, 0); } }, 350);
    };
    ring.addEventListener('pointerup', end);
    ring.addEventListener('pointercancel', end);
  }

  bindButtons() {
    // footwork buttons: held down to keep moving (several fingers can be down at once)
    for (const [id, key] of [['sh-l', 'l'], ['sh-r', 'r']]) {
      const b = document.getElementById(id);
      if (!b) continue;
      const set = (on) => (e) => { e.preventDefault(); e.stopPropagation(); this.shuf[key] = on; b.classList.toggle('pressed', on); };
      b.addEventListener('pointerdown', (e) => { b.setPointerCapture(e.pointerId); set(true)(e); });
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, set(false));
    }
    const side = document.getElementById('side-btn');
    if (side) side.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.handlers.side(); });
    document.querySelectorAll('.act').forEach((b) => {
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.handlers.action(b.dataset.act);
      });
    });
  }

  bindAim() {
    // the line-and-length pad: touch or click a spot on the small pitch (no finger over the 3D view)
    const pad = document.getElementById('aim-pad');
    if (pad) {
      let pid = null;
      const at = (e) => {
        const r = pad.getBoundingClientRect();
        this.handlers.aimPad(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)));
      };
      pad.addEventListener('pointerdown', (e) => {
        if (!this.enabled.bowl) return;
        e.preventDefault(); e.stopPropagation();
        pid = e.pointerId; pad.setPointerCapture(e.pointerId); pad.classList.add('active');
        at(e);
      });
      pad.addEventListener('pointermove', (e) => { if (e.pointerId === pid && this.enabled.bowl) { e.preventDefault(); at(e); } });
      const up = (e) => { if (e.pointerId === pid) { pid = null; pad.classList.remove('active'); } };
      pad.addEventListener('pointerup', up);
      pad.addEventListener('pointercancel', up);
    }
    let drag = null;
    const c = this.canvas;
    // Mouse: moving it only shows a faint preview of the marker (aimHover); a click puts the marker
    // there, holding the button drags it (aimSet). So the cursor can then go to BOWL or the delivery
    // cards without changing the length. Touch: drag anywhere to nudge the marker (aimDelta).
    c.addEventListener('pointerdown', (e) => {
      if (!this.enabled.bowl) return;
      const mouse = e.pointerType === 'mouse';
      if (mouse && e.button !== 0) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, mouse };
      c.setPointerCapture(e.pointerId);
      if (mouse) this.handlers.aimSet(e.clientX, e.clientY);
    });
    c.addEventListener('pointermove', (e) => {
      if (!this.enabled.bowl) return;
      if (drag && e.pointerId === drag.id) {
        if (drag.mouse) { this.handlers.aimSet(e.clientX, e.clientY); return; }
        this.handlers.aimDelta(e.clientX - drag.x, e.clientY - drag.y);
        drag.x = e.clientX; drag.y = e.clientY;
      } else if (e.pointerType === 'mouse') {
        this.handlers.aimHover(e.clientX, e.clientY);
      }
    });
    c.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') this.handlers.aimLeave(); });
    const end = (e) => { if (drag && e.pointerId === drag.id) drag = null; };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
  }
}
