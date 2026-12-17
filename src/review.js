// Third umpire / DRS: pauses the live game, replays the moment with dedicated cameras, shows ball
// tracking (LBW) or UltraEdge (caught behind) or the crease (run out), then the decision on the
// stadium screen. Everything replayed comes from the game's Recorder, so it is the real moment.
import * as THREE from 'three';
import { STUMPS_Z, STUMP_HW, STUMP_H, BALL_R, CREASE_Z, CONTACT_Z } from './constants.js';
import { clamp } from './utils.js';

const $ = (id) => document.getElementById(id);
const V = (x, y, z) => new THREE.Vector3(x, y, z);

export class Review {
  constructor(game) {
    this.g = game;
    this.group = new THREE.Group();
    this.group.visible = false;
    game.scene.add(this.group);
    this.active = null;
  }

  get running() { return !!this.active; }

  /**
   * opts: { type: 'runout' | 'lbw' | 'edge', title, sub, out (final decision), onfield ('out'|'notout'|null),
   *         recT (recorder time of the moment), z (end for run outs), track (lbw data), edge (bool), onDone(out) }
   */
  start(opts) {
    const g = this.g;
    if (g.devReviews) g.devReviews.push(`${opts.replayOnly ? 'replay-' : ''}${opts.type}:${opts.out ? 'OUT' : 'NOT OUT'}`);
    this.active = { ...opts, step: -1, t: 0 };
    this.liveT = g.recorder.endTime;
    g.stadium.freezeStumps = true;
    g.ui.setControls(null);
    g.ui.showReplay(false);
    $('review-ui').classList.remove('hidden');
    // a plain replay has no third-umpire banner
    document.querySelector('#review-ui .rv-top').classList.toggle('hidden', !!opts.replayOnly);
    $('rv-title').textContent = opts.title;
    $('rv-sub').textContent = opts.sub || '';
    $('rv-rows').innerHTML = '';
    $('rv-rows').classList.add('hidden');
    $('rv-edge').classList.add('hidden');
    $('rv-verdict').className = 'hidden';
    this.steps = this.buildSteps(opts);
    this.next();
  }

  buildSteps(o) {
    const g = this.g;
    const steps = [];
    if (o.replayOnly) { this.runoutSteps(o, steps); return steps; }
    // 1. the referral: the on-field umpire draws the TV screen (long enough for the whole gesture)
    //    while the stadium screen says decision pending
    steps.push({
      dur: 2.7,
      enter: () => {
        const ump = o.type === 'runout' && o.z > 0 ? g.umpires[1] : g.umpires[0];
        ump.h.play('umpTV', {}, { force: true, blend: 0.25 });
        this.signaller = ump;
        this.lastT = 0;
        g.screen.decision(o.type === 'runout' ? 'pending' : 'review', o.screenSub || '');
        // in front of him, chest-high, slightly to one side
        const f = ump.facing, fx = Math.sin(f), fz = Math.cos(f);
        g.rig.setShot(V(ump.pos.x + fx * 4.2 + fz * 1.4, 1.65, ump.pos.z + fz * 4.2 - fx * 1.4), V(ump.pos.x, 1.4, ump.pos.z), 24);
        g.audio.cheer(0.35, 1.5);
      },
      // the live game is frozen during a review, so animate the umpire's signal here
      update: (t) => { this.signaller.h.update(t - this.lastT); this.lastT = t; },
    });
    if (o.type === 'runout') this.runoutSteps(o, steps);
    else if (o.type === 'lbw') this.lbwSteps(o, steps);
    else if (o.type === 'edge') this.edgeSteps(o, steps);
    // 3. decision on the big screen
    steps.push({
      dur: 3.0,
      enter: () => {
        this.clearTracking();
        $('rv-rows').classList.add('hidden');
        $('rv-edge').classList.add('hidden');
        $('rv-verdict').className = 'hidden';
        this.hidePlayers(false);
        g.recorder.apply(this.liveT);
        for (const a of g.actors) a.h.root.rotation.set(0, a.yaw, 0);
        g.screen.decision(o.out ? 'out' : 'notout', o.decisionSub || '');
        g.rig.setShot(V(0, 13, 44), g.screen.mainPos, 30);
        if (o.out) g.audio.cheer(0.9, 2.5); else g.audio.cheer(0.6, 1.6);
        g.ui.toast(o.out ? 'OUT!' : 'NOT OUT', o.out ? 'out' : 'four', 2000, o.decisionSub || '');
      },
    });
    return steps;
  }

  /**
   * Run out, the way TV shows it: wide side-on view following the runner as the throw comes in,
   * the same moment end-on from behind the stumps, a low super-slow-motion look along the crease
   * with the line picked out, then a freeze-frame as the bails come off.
   */
  runoutSteps(o, steps) {
    const g = this.g;
    const sg = Math.sign(o.z) || 1;
    const zc = sg * CREASE_Z;
    const runner = o.runner;
    // which side of the pitch the runner's lane is on: film from that side so the stumps don't hide him
    g.recorder.apply(o.recT);
    const rx = runner ? runner.pos.x : -0.6;
    const side = rx <= 0.1 ? -1 : 1;
    // the TV run-out angle: square-on to the pitch, level with the popping crease, low, on the runner's
    // side. The line points straight at the camera, the stumps sit just behind it and there's ~2.5 m of
    // pitch in front for the bat coming in. Aimed at the crease, never at the batter.
    const mid = zc + sg * 0.35; // between the crease line and the stumps
    const crossCam = (d, h) => V(side * d, h, mid);
    const crossLook = V(clamp(rx, -1.2, 1.2) * 0.35, 0.32, mid);
    const look = V(0, 0, 0);
    const at = () => (runner ? look.set(runner.pos.x, 0.9, runner.pos.z) : look.set(0, 0.9, zc));
    // wide, following the run (about two-thirds speed)
    steps.push(this.replayStep(o.recT - 2.3, o.recT - 0.45, 0.65, () => {
      at();
      g.rig.setShot(V(side * 15, 2.6, look.z), look, 30);
    }, () => {
      at();
      g.rig.setShot(V(side * 15, 2.6, look.z * 0.6 + zc * 0.4), look, 30, false);
    }));
    // end-on, from behind the stumps at that end
    steps.push(this.replayStep(o.recT - 0.85, o.recT + 0.1, 0.32, () => {
      // raised and off to the runner's side so the umpire standing behind the bowler's stumps doesn't block it
      g.rig.setShot(V(side * 2.6, 3.0, o.z + sg * 7), V(rx * 0.6, 0.4, zc - sg * 1.2), 26);
    }));
    // low along the crease, super slow
    steps.push(this.replayStep(o.recT - 0.4, o.recT + 0.04, 0.14, () => {
      this.creaseLine(zc);
      g.rig.setShot(crossCam(7, 0.7), crossLook, 26);
    }));
    // freeze as the bails come off; push in slowly; verdict
    steps.push({
      dur: 2.6,
      enter: () => {
        g.recorder.apply(o.recT);
        if (!o.replayOnly) this.verdictTag(o.out ? 'SHORT OF HIS GROUND' : 'MADE HIS GROUND', o.out);
        g.ui.showReplay(true);
        g.rig.setShot(crossCam(7, 0.7), crossLook, 26);
      },
      update: (t) => {
        // slow push in on the crease and stumps, same angle
        const k = Math.min(1, t / 2.2);
        g.rig.setShot(crossCam(7 - 2.5 * k, 0.7 - 0.2 * k), crossLook, 26 - 6 * k, false);
        this.sizeBall();
      },
      exit: () => g.ui.showReplay(false),
    });
  }

  /** the popping crease picked out in light, as on TV */
  creaseLine(zc) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 0.05), new THREE.MeshBasicMaterial({ color: '#ffe066', transparent: true, opacity: 0.85, depthWrite: false }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(0, 0.02, zc);
    m.renderOrder = 3;
    this.group.add(m);
    this.group.visible = true;
  }

  /** play the recording from t0 to t1 at `rate`, after setting the camera */
  replayStep(t0, t1, rate, cam, onFrame) {
    const g = this.g;
    t0 = Math.max(g.recorder.startTime, t0);
    t1 = Math.min(this.liveT, t1);
    return {
      dur: Math.max(0.3, (t1 - t0) / rate),
      enter: () => { cam(); g.ui.showReplay(true); },
      update: (t) => {
        const rt = Math.min(t1, t0 + t * rate);
        g.recorder.apply(rt);
        this.sizeBall();
        if (onFrame) onFrame(rt);
      },
      exit: () => g.ui.showReplay(false),
    };
  }

  /** the recording holds the ball size chosen for the far-off live camera; resize it for this shot */
  sizeBall() {
    const g = this.g;
    const camD = g.camera.position.distanceTo(g.ballMesh.position);
    g.ballMesh.scale.setScalar(clamp(camD * 0.022 * (g.camera.fov / 30), 1, 2.2));
  }

  next() {
    const a = this.active;
    const prev = this.steps[a.step];
    if (prev && prev.exit) prev.exit();
    a.step++;
    a.t = 0;
    if (a.step >= this.steps.length) { this.finish(); return; }
    const s = this.steps[a.step];
    if (s.enter) s.enter();
  }

  update(dt) {
    const a = this.active;
    if (!a) return;
    a.t += dt;
    const s = this.steps[a.step];
    if (s.update) s.update(a.t);
    if (a.t >= s.dur) this.next();
  }

  /** jump to the decision */
  skip() {
    const a = this.active;
    if (!a) return;
    if (a.replayOnly) { const s = this.steps[a.step]; if (s && s.exit) s.exit(); this.finish(); return; }
    if (a.step < this.steps.length - 1) {
      const prev = this.steps[a.step];
      if (prev && prev.exit) prev.exit();
      a.step = this.steps.length - 2;
      this.next();
    } else this.finish();
  }

  finish() {
    const g = this.g, a = this.active;
    this.active = null;
    this.hidePlayers(false);
    this.clearTracking();
    $('review-ui').classList.add('hidden');
    g.ui.showReplay(false);
    g.recorder.apply(this.liveT);
    for (const act of g.actors) act.h.root.rotation.set(0, act.yaw, 0);
    g.stadium.freezeStumps = false;
    g.umpires[0].h.play('idle', {}, { force: true });
    g.umpires[1].h.play('idle', {}, { force: true });
    a.onDone(a.out);
  }

  verdictTag(text, red) {
    const v = $('rv-verdict');
    v.textContent = text;
    v.className = red ? 'bad' : 'good';
  }

  // ------------------------------------------------------------------ LBW (Hawk-Eye style)
  /**
   * LBW review in the order the third umpire works: front-foot no-ball, inside edge (UltraEdge), then
   * ball tracking with pitching, impact and wickets shown one after another, then the decision.
   */
  lbwSteps(o, steps) {
    const g = this.g, tr = o.track, F = 1 / 60;
    const sub = (t) => { $('rv-sub').textContent = t; };
    const imp = tr.impact || tr.actual[tr.actual.length - 1];
    const relT = tr.releaseT ?? o.recT - 0.75;
    // 1. no-ball: low and square at the bowler's popping crease as the front foot lands
    const bs = g.side || 1, bx = g.endX ?? 0.45, fz = -CREASE_Z + 0.25;
    steps.push(this.replayStep(relT - 0.5, relT + 0.04, 0.3, () => {
      sub('Checking the front foot');
      this.creaseLine(-CREASE_Z);
      g.rig.setShot(V(bs * 6.2, 0.6, fz), V(bx, 0.25, fz), 24);
    }));
    steps.push({
      dur: 1.4,
      enter: () => { g.recorder.apply(relT); this.verdictTag('FRONT FOOT: FAIR DELIVERY', false); },
      exit: () => { $('rv-verdict').className = 'hidden'; this.clearTracking(); },
    });
    // 2. inside edge: side-on with the stump mic; a broad pad thump, no bat spike
    const padT = o.recT + F;
    const wo = { edge: false, gloveT: null, padT };
    steps.push(this.replayStep(padT - 0.3, padT + 0.16, 0.22, () => {
      sub('Checking for an inside edge');
      this.wave = this.makeWave(wo, padT);
      $('rv-edge').classList.remove('hidden');
      g.rig.setShot(V(imp.x + 4.9, imp.y + 0.55, imp.z - 0.4), V(imp.x - 0.3, imp.y - 0.15, imp.z), 29);
    }, (rt) => this.drawEdge(rt, padT, wo)));
    steps.push({
      dur: 1.3,
      enter: () => { g.recorder.apply(padT); this.sizeBall(); this.drawEdge(padT + 0.03, padT, wo); this.verdictTag('NO BAT INVOLVED', false); },
      exit: () => { $('rv-edge').classList.add('hidden'); $('rv-verdict').className = 'hidden'; },
    });
    // 3. ball tracking on a clean pitch (players hidden), the stump-to-stump corridor shaded
    steps.push({
      dur: 2.7,
      enter: () => {
        sub('Ball tracking');
        g.recorder.apply(o.recT);
        this.hidePlayers(true);
        this.buildTracking(tr, o.onfield);
        g.rig.setShot(V(0, 4.6, -20), V(0, 0.1, 3.5), 30);
      },
      update: (t) => { const u = Math.min(1, t / 2.2); this.reveal(this.tubeA, u); this.rideBall(tr.actual, u); },
    });
    const p = tr.pitch || { x: imp.x, z: imp.z };
    steps.push({ // pitching: looking down on the bounce against the stump lines
      dur: 1.9,
      enter: () => { this.reveal(this.tubeA, 1); g.rig.setShot(V(p.x * 0.5 + 0.3, 3.4, p.z - 3.6), V(p.x * 0.5, 0, p.z + 0.3), 26); },
      update: (t) => { if (t > 0.7) this.showRows(1); },
    });
    steps.push({ // impact, from behind the bowler's stumps
      dur: 1.9,
      enter: () => { this.rideBall(tr.actual, 1); g.rig.setShot(V(0.12, 1.3, imp.z - 7), V(imp.x * 0.5, imp.y * 0.85, imp.z), 13); },
      update: (t) => { if (t > 0.7) this.showRows(2); },
    });
    steps.push({ // wickets: the projected path on to the stumps, end-on
      dur: 2.1,
      enter: () => g.rig.setShot(V(0.05, 0.85, STUMPS_Z - 5.8), V(0, 0.42, STUMPS_Z), 16),
      update: (t) => { const u = Math.min(1, t / 1.5); this.reveal(this.tubeB, u); this.rideBall(tr.projected, u); },
    });
    steps.push({ // and side-on at the stumps
      dur: 1.8,
      enter: () => { this.reveal(this.tubeB, 1); g.rig.setShot(V(3.3, 0.55, STUMPS_Z - 0.5), V(0, 0.4, STUMPS_Z), 22); },
      update: (t) => { if (t > 0.35) this.showRows(3); },
    });
    steps.push({ // summary
      dur: 2.2,
      enter: () => { this.showRows(3); this.showFinal(o); g.rig.setShot(V(-1.2, 4.6, -18), V(0, 0.1, 4), 30); },
    });
  }

  /** hide the players for the virtual ball-tracking view (and bring them back) */
  hidePlayers(on) {
    const g = this.g;
    if (on) { this.hiddenActors = g.actors.filter((a) => a.h.root.visible); for (const a of this.hiddenActors) a.h.root.visible = false; }
    else if (this.hiddenActors) { for (const a of this.hiddenActors) a.h.root.visible = true; this.hiddenActors = null; }
  }

  buildTracking(tr, onfield) {
    this.clearTracking();
    const mk = (pts, color, opacity) => {
      if (pts.length < 2) return null;
      const curve = new THREE.CatmullRomCurve3(pts.map((q) => V(q.x, q.y, q.z)));
      const geo = new THREE.TubeGeometry(curve, Math.max(8, pts.length * 2), BALL_R * 0.95, 10, false);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
      m.geometry.setDrawRange(0, 0);
      m.renderOrder = 3;
      this.group.add(m);
      return m;
    };
    const flat = (w, l, color, op, x, z) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: op, depthWrite: false }));
      m.rotation.x = -Math.PI / 2; m.position.set(x, 0.013, z); m.renderOrder = 2;
      this.group.add(m);
      return m;
    };
    // the wicket-to-wicket corridor, and the off and leg stump lines
    flat(STUMP_HW * 2, STUMPS_Z * 2, '#3f8cff', 0.28, 0, 0);
    for (const sx of [-1, 1]) flat(0.012, STUMPS_Z * 2, '#cfe3ff', 0.85, sx * STUMP_HW, 0);
    this.tubeA = mk(tr.actual, '#ff5a2c', 0.9);
    this.tubeB = mk(tr.projected, '#2fa8ff', 0.7);
    // wicket zone at the striker's stumps
    const zone = new THREE.Mesh(new THREE.BoxGeometry(STUMP_HW * 2, STUMP_H, 0.04), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.18, depthWrite: false }));
    zone.position.set(0, STUMP_H / 2, STUMPS_Z);
    zone.add(new THREE.LineSegments(new THREE.EdgesGeometry(zone.geometry), new THREE.LineBasicMaterial({ color: '#ffd23f' })));
    this.group.add(zone);
    // pitching spot and impact ring, coloured by their verdicts
    const col = (v) => (v === "UMPIRE'S CALL" ? '#ffb020' : v === 'OUTSIDE LEG' || v === 'OUTSIDE' || v === 'MISSING' ? '#ff4d5e' : '#4dff95');
    if (tr.pitch) {
      const d = new THREE.Mesh(new THREE.CircleGeometry(BALL_R * 2.4, 24), new THREE.MeshBasicMaterial({ color: col(tr.pitchRes), transparent: true, opacity: 0.95, depthWrite: false }));
      d.rotation.x = -Math.PI / 2; d.position.set(tr.pitch.x, 0.016, tr.pitch.z); d.renderOrder = 4;
      this.group.add(d);
    }
    const imp = tr.impact || tr.actual[tr.actual.length - 1];
    const ring = new THREE.Mesh(new THREE.TorusGeometry(BALL_R * 1.9, 0.007, 8, 28), new THREE.MeshBasicMaterial({ color: col(tr.impactRes) }));
    ring.position.set(imp.x, imp.y, imp.z - 0.01); ring.renderOrder = 4;
    this.group.add(ring);
    this.group.visible = true;
    // the panel: original decision, then each check as it is shown
    const on = onfield === 'out';
    $('rv-rows').innerHTML = `<div class="rv-head"><b>BALL TRACKING</b><span class="${on ? 'bad' : 'good'}">On-field: ${on ? 'OUT' : 'NOT OUT'}</span></div>`
      + [['PITCHING', tr.pitchRes], ['IMPACT', tr.impactRes], ['WICKETS', tr.wicketsRes]]
        .map(([k, v]) => `<div class="rv-row pending"><span>${k}</span><b class="${rowClass(v)}">${v}</b></div>`).join('');
    $('rv-rows').classList.remove('hidden');
  }

  showRows(n) { $('rv-rows').querySelectorAll('.rv-row').forEach((r, i) => r.classList.toggle('pending', i >= n)); }

  showFinal(o) {
    if ($('rv-rows').querySelector('.rv-final')) return;
    const el = document.createElement('div');
    el.className = `rv-final ${o.out ? 'bad' : 'good'}`;
    el.innerHTML = `<span>${o.decisionSub || ''}</span><b>${o.out ? 'OUT' : 'NOT OUT'}</b>`;
    $('rv-rows').appendChild(el);
  }

  reveal(m, u) { if (m) m.geometry.setDrawRange(0, Math.floor((m.geometry.index.count * clamp(u, 0, 1)) / 3) * 3); }

  rideBall(pts, u) {
    const p = pts[Math.min(pts.length - 1, Math.floor(clamp(u, 0, 1) * (pts.length - 1)))];
    if (!p) return;
    const b = this.g.ballMesh;
    b.visible = true;
    b.position.set(p.x, p.y, p.z);
    b.scale.setScalar(1.25);
  }

  clearTracking() {
    for (const c of [...this.group.children]) {
      this.group.remove(c);
      c.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    }
    this.tubeA = this.tubeB = null;
    this.group.visible = false;
  }

  // ------------------------------------------------------------------ UltraEdge
  /**
   * Caught-behind review, as broadcast: the whole delivery from the main camera first, then the
   * side-on high-speed camera tight on the bat with the UltraEdge trace synced to the picture, a
   * frame-by-frame look at the ball passing the bat, the verdict, and a front-on angle to confirm.
   */
  edgeSteps(o, steps) {
    const g = this.g;
    const F = 1 / 60;
    const spikeT = o.recT + F; // the recorded frame in which the ball is level with the bat
    this.wave = this.makeWave(o, spikeT);
    g.recorder.apply(spikeT);
    const bx = g.ballMesh.position.x, by = clamp(g.ballMesh.position.y, 0.35, 1.4);
    const sub = (t) => { $('rv-sub').textContent = t; };
    // 1. the delivery, from the broadcast camera behind the bowler
    const rel = o.releaseT ?? o.recT - 0.75;
    steps.push(this.replayStep(rel - 0.3, spikeT + 0.55, 0.85, () => {
      sub('The delivery');
      g.rig.setShot(V(0, 7.5, -40), V(0, 0.9, 6.5), 12);
    }));
    // 2. side-on, square from the off side, level with the bat: the ball crosses the picture past the
    //    bat face, with the UltraEdge trace underneath
    const sideCam = () => {
      sub('UltraEdge');
      $('rv-edge').classList.remove('hidden');
      // waist-down on the batter with bat and ball in the upper part of the picture (the trace sits below)
      g.rig.setShot(V(bx + 4.9, by + 0.45, CONTACT_Z - 0.35), V(bx - 0.3, by - 0.3, CONTACT_Z), 29);
    };
    steps.push(this.replayStep(spikeT - 0.34, spikeT + 0.22, 0.2, sideCam, (rt) => this.drawEdge(rt, spikeT, o)));
    // 3. frame by frame through the moment the ball passes the bat
    const N = 9, hold = 0.34;
    steps.push({
      dur: N * hold,
      enter: () => { sub('UltraEdge · frame by frame'); g.ui.showReplay(true); },
      update: (t) => {
        const k = Math.min(N - 1, Math.floor(t / hold));
        const rt = spikeT + (k - 4) * F;
        g.recorder.apply(rt);
        this.sizeBall();
        this.drawEdge(rt, spikeT, o);
      },
      exit: () => g.ui.showReplay(false),
    });
    // 4. the verdict on the frame of the ball passing the bat
    steps.push({
      dur: 1.8,
      enter: () => {
        g.recorder.apply(spikeT);
        this.sizeBall();
        this.drawEdge(spikeT + 0.004, spikeT, o);
        this.verdictTag(o.edge ? 'SPIKE AS BALL PASSES BAT' : 'NO SPIKE AS BALL PASSES BAT', o.edge);
      },
    });
    // 5. front-on telephoto from the bowler's end, trace again
    steps.push(this.replayStep(spikeT - 0.3, spikeT + 0.25, 0.22, () => {
      $('rv-verdict').className = 'hidden';
      sub('UltraEdge · front on');
      g.rig.setShot(V(bx + 0.5, by + 1.3, CONTACT_Z - 11), V(bx, by - 0.1, CONTACT_Z), 11);
    }, (rt) => this.drawEdge(rt, spikeT, o)));
    steps.push({ dur: 0.01, enter: () => $('rv-edge').classList.add('hidden') });
  }

  /**
   * The stump-mic signal around the ball passing the bat: low room noise, a soft swish as the bat
   * comes through, a short sharp spike if bat touches ball, and a broader thump when it reaches the
   * keeper's gloves.
   */
  makeWave(o, spikeT) {
    let seed = 1234567;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const t0 = spikeT - 0.32;
    const t1 = Math.max(spikeT + 0.28, Math.min(spikeT + 0.6, (o.gloveT ?? spikeT + 0.2) + 0.09));
    const RATE = 4000, n = Math.ceil((t1 - t0) * RATE);
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = t0 + i / RATE;
      let v = (rnd() - 0.5) * 4 + Math.sin(t * 2 * Math.PI * 70) * 0.8;
      const sw = (t - (spikeT - 0.012)) / 0.03;
      v += (rnd() - 0.5) * 9 * Math.exp(-sw * sw); // bat swish
      const de = t - spikeT;
      if (o.edge && de >= 0 && de < 0.014) v += 62 * Math.exp(-de * 380) * Math.sin(de * 2 * Math.PI * 3200) * (0.75 + rnd() * 0.25);
      if (o.padT != null) { // ball on pad: a broad, dull thump (no sharp spike)
        const dp = t - o.padT;
        if (dp >= 0 && dp < 0.09) v += 26 * Math.exp(-dp * 40) * Math.sin(dp * 2 * Math.PI * 380) * (0.8 + rnd() * 0.2);
      }
      if (o.gloveT != null) {
        const dg = t - o.gloveT;
        if (dg >= 0 && dg < 0.07) v += 34 * Math.exp(-dg * 55) * Math.sin(dg * 2 * Math.PI * 650) * (0.8 + rnd() * 0.2);
      }
      a[i] = v;
    }
    return { t0, t1, RATE, a };
  }

  /** the UltraEdge panel: waveform (lit up to the playhead), red playhead, frame ticks, ms scale */
  drawEdge(rt, spikeT, o) {
    const c = $('rv-edge'), x = c.getContext('2d'), w = this.wave;
    if (!w) return;
    const W = c.width, H = c.height, top = 22, mid = top + (H - top - 18) / 2;
    const X = (t) => ((t - w.t0) / (w.t1 - w.t0)) * W;
    x.fillStyle = '#04070f'; x.fillRect(0, 0, W, H);
    // ms grid relative to the ball passing the bat
    x.font = '700 11px system-ui'; x.textAlign = 'center';
    for (let ms = -300; ms <= 600; ms += 50) {
      const px = X(spikeT + ms / 1000);
      if (px < 0 || px > W) continue;
      x.fillStyle = ms === 0 ? 'rgba(255,210,63,.25)' : 'rgba(255,255,255,.07)';
      x.fillRect(px, top, ms === 0 ? 2 : 1, H - top - 18);
      x.fillStyle = '#5d6b8c';
      x.fillText(`${ms > 0 ? '+' : ''}${ms}`, px, H - 5);
    }
    // video frame ticks
    x.fillStyle = 'rgba(255,255,255,.25)';
    for (let t = Math.ceil(w.t0 * 60) / 60; t < w.t1; t += 1 / 60) x.fillRect(X(t), H - 18, 1, 4);
    // trace: min/max per pixel column, bright up to the playhead
    const ph = X(rt);
    const per = (w.a.length / W);
    for (let px = 0; px < W; px++) {
      const i0 = Math.floor(px * per), i1 = Math.max(i0 + 1, Math.floor((px + 1) * per));
      let lo = Infinity, hi = -Infinity;
      for (let i = i0; i < i1 && i < w.a.length; i++) { const v = w.a[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
      x.fillStyle = px <= ph ? '#59ff9c' : 'rgba(89,255,156,.18)';
      x.fillRect(px, mid - hi, 1, Math.max(1, hi - lo));
    }
    // labels on the events once the playhead has passed them
    x.textAlign = 'center'; x.font = '900 12px system-ui';
    if (o.edge && rt >= spikeT) { x.fillStyle = '#ffd23f'; x.fillText('SPIKE', X(spikeT) + 4, top + 12); }
    if (o.padT != null && rt >= o.padT) { x.fillStyle = '#9fb0d8'; x.fillText('PAD', X(o.padT) + 8, top + 12); }
    if (o.gloveT != null && rt >= o.gloveT && X(o.gloveT) < W - 20) { x.fillStyle = '#9fb0d8'; x.fillText('GLOVES', X(o.gloveT) + 10, top + 12); }
    // playhead
    x.fillStyle = '#ff3b4e'; x.fillRect(ph - 1, top, 2, H - top - 18);
    x.textAlign = 'left'; x.fillStyle = '#9fb0d8'; x.font = '900 12px system-ui';
    x.fillText('ULTRAEDGE', 10, 15);
    x.textAlign = 'right'; x.fillStyle = '#fff'; x.font = '700 12px system-ui';
    const ms = Math.round((rt - spikeT) * 1000);
    x.fillText(`${ms > 0 ? '+' : ''}${ms} ms from ${o.padT != null ? 'ball hitting pad' : 'ball passing bat'}`, W - 10, 15);
  }

}

// pitching outside off is fine for LBW; outside leg, impact outside the line or missing are not
const rowClass = (v) => (v === "UMPIRE'S CALL" ? 'amber' : v === 'OUTSIDE LEG' || v === 'OUTSIDE' || v === 'MISSING' ? 'bad' : 'good');
