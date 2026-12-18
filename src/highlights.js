// Rewatch & highlights: every delivery is recorded compactly (15 Hz, 16-bit) together with the kit of
// everyone on the field, so any recent ball or key moment can be replayed later with its own cast of
// stand-in players, even after batters have changed or the innings has ended.
import * as THREE from 'three';
import { Humanoid } from './humanoid.js';

const JOINTS = ['hips', 'spine', 'neck', 'shL', 'elL', 'shR', 'elR', 'hipL', 'knL', 'hipR', 'knR', 'handR', 'handL']; // wrists: the batter's bat-led poses, the keeper's gloves
const HZ = 15, MAX_FRAMES = HZ * 9, RECENT = 8, MAX_KEYS = 20;
const PER_ACTOR = 3 + 1 + JOINTS.length * 4 + 2; // root pos, yaw, joint quats, hip height, hand flags
const QP = 100, QQ = 32767, QY = 5000, QH = 1000;

export class Highlights {
  constructor(game) {
    this.g = game;
    this.recent = [];
    this.keys = [];
    this.rec = null;
  }

  reset() { this.recent = []; this.keys = []; this.rec = null; }

  /** start recording a delivery: remember who is on the field and in what kit */
  begin() {
    const g = this.g;
    const actors = g.actors.filter((a) => a.h.root.visible !== false);
    const stumps = [];
    for (const st of [g.stadium.strikerStumps, g.stadium.bowlerStumps]) {
      for (const x of st.stumps) stumps.push(x.mesh);
      for (const x of st.bails) stumps.push(x.mesh);
    }
    this.rec = {
      actors, stumps,
      cast: actors.map((a) => ({ o: a.h.o, striker: a === g.striker })),
      frames: [], acc: 0, t: 0, contactT: null,
      stride: actors.length * PER_ACTOR + 4 + stumps.length * 7,
    };
  }

  /** called every live frame while the ball is in play */
  record(dt) {
    const r = this.rec;
    if (!r) return;
    r.t += dt;
    if (r.contactT == null && this.g.contactMade) r.contactT = r.t;
    r.acc += dt;
    if (r.acc < 1 / HZ || r.frames.length >= MAX_FRAMES) return;
    r.acc = 0;
    const d = new Int16Array(r.stride);
    let k = 0;
    const q = new THREE.Quaternion();
    for (const a of r.actors) {
      const p = a.h.root.position;
      d[k++] = p.x * QP; d[k++] = p.y * QP; d[k++] = p.z * QP;
      d[k++] = (a.h.mirror ? -a.yaw : a.yaw) * QY; // the body's own (simulated) yaw: mirrored for a left-hander
      for (const j of JOINTS) {
        q.copy(a.h.j[j].quaternion);
        d[k++] = q.x * QQ; d[k++] = q.y * QQ; d[k++] = q.z * QQ; d[k++] = q.w * QQ;
      }
      d[k++] = a.h.j.hips.position.y * QH;
      d[k++] = (a.h.topGrip ? 1 : 0) + (a.h.pointing ? 2 : 0); // hand flags: top hand on the bat, umpire pointing
    }
    const b = this.g.ballMesh;
    d[k++] = b.position.x * QP; d[k++] = b.position.y * QP; d[k++] = b.position.z * QP; d[k++] = b.visible ? 1 : 0;
    for (const m of r.stumps) {
      d[k++] = m.position.x * QP; d[k++] = m.position.y * QP; d[k++] = m.position.z * QP;
      d[k++] = m.quaternion.x * QQ; d[k++] = m.quaternion.y * QQ; d[k++] = m.quaternion.z * QQ; d[k++] = m.quaternion.w * QQ;
    }
    r.frames.push({ t: r.t, d });
  }

  /** the ball is over: keep it as a recent ball, and as a key moment if it was one */
  finish(meta) {
    const r = this.rec;
    this.rec = null;
    if (!r || r.frames.length < 4) return;
    const clip = { ...meta, cast: r.cast, frames: r.frames, stride: r.stride, nStumps: r.stumps.length, contactT: r.contactT, dur: r.frames[r.frames.length - 1].t };
    this.recent.push(clip);
    if (this.recent.length > RECENT) this.recent.shift();
    if (meta.key) {
      this.keys.push(clip);
      if (this.keys.length > MAX_KEYS) this.keys.splice(this.keys.findIndex((c) => c.key !== 'wicket'), 1);
    }
  }

  /** players with at least one key moment as the batter */
  players() {
    const map = new Map();
    for (const c of this.keys) if (c.batter) map.set(c.batter, (map.get(c.batter) || 0) + 1);
    return [...map.entries()].map(([name, n]) => ({ name, n }));
  }
}

/** plays recorded clips with a temporary cast; the live game stays untouched underneath */
export class Theatre {
  constructor(game, rig, ui) {
    this.g = game; this.rig = rig; this.ui = ui;
    this.active = false;
  }

  play(list, { mode = 'broadcast', title = '', onClose } = {}) {
    if (!list.length) return;
    const g = this.g;
    this.list = list; this.i = -1; this.mode = mode; this.onClose = onClose; this.title = title;
    this.active = true;
    g.theatreActive = true;
    // hide the live scene's moving parts and keep what we need to put back
    this.hidden = g.actors.map((a) => [a, a.h.root.visible]);
    for (const a of g.actors) a.h.root.visible = false;
    this.liveBall = { vis: g.ballMesh.visible, pos: g.ballMesh.position.clone(), shadow: g.ballShadow.visible, trail: g.trail.visible };
    g.ballShadow.visible = false; g.trail.visible = false;
    this.stumpSnap = [];
    for (const st of [g.stadium.strikerStumps, g.stadium.bowlerStumps]) {
      for (const x of [...st.stumps, ...st.bails]) this.stumpSnap.push([x.mesh, x.mesh.position.clone(), x.mesh.quaternion.clone()]);
    }
    g.stadium.freezeStumps = true;
    this.rigSnap = { mode: this.rig.mode, follow: this.rig.followTarget, pos: this.rig.targetPos.clone(), look: this.rig.targetLook.clone(), fov: this.rig.targetFov, replay: this.rig.replay, batCam: this.rig.batCam, followEnd: this.rig.followEnd };
    this.rig.batCam = false; // highlights are shown broadcast-style
    this.ball = g.ballMesh;
    document.getElementById('theatre-ui').classList.remove('hidden');
    this.next();
  }

  next() {
    this.disposeCast();
    this.i++;
    if (this.i >= this.list.length) { this.close(); return; }
    const c = this.list[this.i];
    this.clip = c;
    this.t = 0;
    this.cast = c.cast.map((cd) => { const h = new Humanoid(cd.o); this.g.scene.add(h.root); return { h, striker: cd.striker }; });
    this.stumps = this.stumpSnap.map((s) => s[0]);
    // caption: what happened (tag + headline), and the over and bowler underneath
    const tag = c.tag || ({ wicket: 'WICKET', boundary: c.desc.includes('SIX') ? 'SIX' : 'FOUR', milestone: '50', review: 'REVIEW' }[c.key] || '');
    const tg = document.getElementById('th-tag');
    tg.textContent = tag;
    tg.className = `hl-tag t-${{ WICKET: 'w', SIX: 's6', FOUR: 's4', 50: 'ms', 100: 'ms', REVIEW: 'rv' }[tag] || 'n'}`;
    tg.style.display = tag ? '' : 'none';
    document.getElementById('th-caption').textContent = c.what ? `${c.batter} · ${c.what}` : c.desc;
    document.getElementById('th-sub').textContent = c.over ? `Over ${c.over} · ${c.bowler} to ${c.batter}` : '';
    document.getElementById('th-title').textContent = this.title;
    document.getElementById('th-count').textContent = this.list.length > 1 ? `${this.i + 1} / ${this.list.length}` : '';
    document.getElementById('th-next').style.display = this.i < this.list.length - 1 ? '' : 'none';
    this.cutDone = false;
    this.closeCut = false;
    this.rig.setBowlView(true);
  }

  update(dt) {
    if (!this.active) return;
    const c = this.clip;
    // real speed, easing into slow motion around the moment of contact
    const near = c.contactT != null && Math.abs(this.t - c.contactT) < 0.35;
    this.t += dt * (near ? 0.45 : 1);
    this.apply(this.t);
    this.direct();
    if (this.t >= c.dur + 0.4) this.next();
  }

  apply(t) {
    const c = this.clip, F = c.frames;
    let lo = 0, hi = F.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (F[m].t <= t) lo = m; else hi = m - 1; }
    const A = F[lo].d, B = F[Math.min(F.length - 1, lo + 1)].d;
    const u = F[Math.min(F.length - 1, lo + 1)].t > F[lo].t ? Math.min(1, Math.max(0, (t - F[lo].t) / (F[Math.min(F.length - 1, lo + 1)].t - F[lo].t))) : 0;
    const L = (k, s) => (A[k] + (B[k] - A[k]) * u) / s;
    const qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
    let k = 0;
    for (const a of this.cast) {
      a.h.root.position.set(L(k, QP), L(k + 1, QP), L(k + 2, QP)); k += 3;
      a.h.root.rotation.set(0, L(k, QY), 0); k += 1;
      for (const j of JOINTS) {
        qa.set(A[k] / QQ, A[k + 1] / QQ, A[k + 2] / QQ, A[k + 3] / QQ).normalize();
        qb.set(B[k] / QQ, B[k + 1] / QQ, B[k + 2] / QQ, B[k + 3] / QQ).normalize();
        a.h.j[j].quaternion.copy(qa.slerp(qb, u));
        k += 4;
      }
      a.h.j.hips.position.y = L(k, QH); k += 1;
      a.h.setTopGrip((A[k] & 1) > 0); a.h.setPoint((A[k] & 2) > 0); k += 1;
    }
    this.ball.position.set(L(k, QP), L(k + 1, QP), L(k + 2, QP));
    this.ball.visible = A[k + 3] > 0;
    const camD = this.g.camera.position.distanceTo(this.ball.position);
    this.ball.scale.setScalar(Math.min(3.2, Math.max(1, camD * 0.022 * (this.g.camera.fov / 30))));
    k += 4;
    for (const m of this.stumps) {
      m.position.set(L(k, QP), L(k + 1, QP), L(k + 2, QP));
      qa.set(A[k + 3] / QQ, A[k + 4] / QQ, A[k + 5] / QQ, A[k + 6] / QQ).normalize();
      m.quaternion.copy(qa);
      k += 7;
    }
  }

  /** camera work: broadcast (behind the bowler, then follow the ball) or the batter's own angle */
  direct() {
    const c = this.clip, r = this.rig, b = this.ball.position;
    const afterHit = c.contactT != null && this.t > c.contactT + 0.45;
    if (afterHit && !this.cutDone) { this.cutDone = true; r.setFollow(() => b); }
    // the stroke close up: the batter's own angle throughout, or (broadcast) a cut from the bowler's
    // end view to side-on as the ball arrives, until it has left the bat
    const st = this.cast.find((a) => a.striker) || this.cast[0];
    const H = st.h.mirror ? -1 : 1; // a left-hander: his real position, and side-on from his front
    const p = st.h.real(st.h.root.position.clone());
    if (!afterHit && this.mode === 'player') {
      r.setShot(new THREE.Vector3(p.x + 5.0 * H, 1.6, p.z - 4.6), new THREE.Vector3(p.x, 1.0, p.z + 0.1), 30, this.t < 0.05);
    } else if (!afterHit && c.contactT != null && this.t > c.contactT - 0.6) {
      r.setShot(new THREE.Vector3(p.x + 7.6 * H, 1.75, p.z - 2.0), new THREE.Vector3(p.x + 0.2 * H, 1.0, p.z - 0.2), 30, !this.closeCut);
      this.closeCut = true;
    }
  }

  disposeCast() {
    if (!this.cast) return;
    for (const a of this.cast) a.h.dispose();
    this.cast = null;
  }

  close() {
    if (!this.active) return;
    const g = this.g;
    this.disposeCast();
    this.active = false;
    g.theatreActive = false;
    for (const [a, v] of this.hidden) a.h.root.visible = v;
    g.ballMesh.visible = this.liveBall.vis; g.ballMesh.position.copy(this.liveBall.pos);
    g.ballShadow.visible = this.liveBall.shadow; g.trail.visible = this.liveBall.trail;
    for (const [m, p, q] of this.stumpSnap) { m.position.copy(p); m.quaternion.copy(q); }
    g.stadium.freezeStumps = false;
    const s = this.rigSnap;
    this.rig.mode = s.mode; this.rig.followTarget = s.follow; this.rig.replay = s.replay; this.rig.batCam = s.batCam; this.rig.followEnd = s.followEnd;
    this.rig.targetPos.copy(s.pos); this.rig.targetLook.copy(s.look); this.rig.targetFov = s.fov;
    this.rig.snap();
    document.getElementById('theatre-ui').classList.add('hidden');
    const cb = this.onClose;
    this.onClose = null;
    if (cb) cb();
  }
}
