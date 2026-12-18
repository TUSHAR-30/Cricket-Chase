import * as THREE from 'three';
import { clamp, smooth } from './utils.js';

const _side = new THREE.Vector3();
const _sideLook = new THREE.Vector3();

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.mode = 'orbit';
    this.pos = new THREE.Vector3(60, 30, 60);
    this.look = new THREE.Vector3(0, 0, 0);
    this.targetPos = new THREE.Vector3();
    this.targetLook = new THREE.Vector3();
    this.fov = 40;
    this.targetFov = 40;
    this.t = 0;
    this.followTarget = null;
    this.shake = 0;
    // batting camera behind the striker (set per ball by the game); keeperZ tells it how far back
    // the keeper stands so the view clears him
    this.batCam = false;
    this.keeperZ = 13.6;
    // batter's-eye view (a kind of batting camera): eyeTrack gives the striker's eye point
    this.batEye = false;
    this.eyeTrack = null;
  }

  get aspect() { return this.camera.aspect; }

  /** vertical FOV that keeps a given horizontal FOV on narrow screens */
  fitFov(vfov, minHfov) {
    const h = (minHfov * Math.PI) / 180;
    const needV = (2 * Math.atan(Math.tan(h / 2) / this.aspect) * 180) / Math.PI;
    return Math.max(vfov, needV);
  }

  setBowlView(snap = false) {
    this.mode = 'bowl';
    this.frameRunup();
    if (snap) this.snap();
  }

  /**
   * Broadcast-style run-up framing: while the bowler is behind the normal frame, tilt down and
   * widen just enough to keep him (feet included) in shot, then ease back to the tight view
   * as he reaches the crease.
   */
  frameRunup() {
    if (this.batCam) { if (this.batEye) this.frameEye(); else this.frameBehind(); return; }
    const BASE_FOV = 10.5, BASE_Y = 10.5, BASE_Z = -48, LOOK_Y = 0.5, LOOK_Z = 5.2;
    const bw = this.bowlerTrack ? this.bowlerTrack() : null;
    const elev = (y, z) => Math.atan2(y - BASE_Y, z - BASE_Z);
    const half = (BASE_FOV * Math.PI) / 360;
    const centre = elev(LOOK_Y, LOOK_Z);
    const hi = centre + half;
    let lo = centre - half;
    if (bw) lo = Math.min(lo, elev(-0.5, bw.z - 1.2)); // bowler's feet plus a little ground in front
    const c = (hi + lo) / 2;
    const vfov = ((hi - lo) * 180) / Math.PI;
    const D = 40;
    this.targetPos.set(0, BASE_Y, BASE_Z);
    this.targetLook.set(bw ? bw.x * 0.25 * (vfov / BASE_FOV - 1) : 0, BASE_Y + Math.tan(c) * D, BASE_Z + D);
    this.targetFov = this.fitFov(vfov, 8.5 * (vfov / BASE_FOV));
  }

  /**
   * Batting view from behind the striker: raised over the keeper and set a little to the off side
   * so the line of the ball stays clear of the batter. While the bowler runs in the camera drifts
   * down and in; it has settled before the release and holds dead still while the ball is bowled
   * (any movement then would spoil the batter's judgement of length).
   */
  frameBehind() {
    // Raised and well back with a longish lens, like the TV camera at the batting end: the keeper and
    // slips sit low in the frame (below the point of contact), the pitch is compressed so length reads
    // clearly, and the batter is framed with the whole of the bowler's approach above him.
    // Keeper up to the stumps (spin): higher and wider of him, as he is right behind the line.
    const up = this.keeperZ < 12;
    const X = up ? 0.95 : 0.45, Y = up ? 5.6 : 5.0, Z = up ? 23 : 25;
    const bw = this.bowlerTrack ? this.bowlerTrack() : null;
    // 1 at the top of the run-up, 0 from about four strides out
    const far = bw ? smooth(clamp((-bw.z - 15) / 14, 0, 1)) : 0;
    this.targetPos.set(X + 0.3 * far, Y + 0.6 * far, Z + 2.8 * far);
    this.targetLook.set(0.06, 0.85 + 0.3 * far, -3);
    const vfov = 25 + 3 * far;
    this.targetFov = this.fitFov(vfov, vfov * 1.4);
  }

  /**
   * Batter's eye: from the striker's eyes straight down the pitch at the bowler, as he sees it. The
   * striker's own head is hidden (the game does that). Steady on purpose: it follows where he stands
   * (his shuffles) smoothly, but not every nod of the head, and it looks a touch down the pitch so the
   * length of the ball and the pitch marker read clearly. Once the ball is hit the follow camera takes
   * over from the batter's end.
   */
  frameEye() {
    const e = this.eyeTrack && this.eyeTrack();
    if (!e) { this.frameBehind(); return; }
    this.targetPos.copy(e);
    this.targetLook.set(e.x * 0.4, 0.7, e.z - 22);
    this.targetFov = this.fitFov(34, 54);
  }

  setFollow(getTarget) {
    this.mode = 'follow';
    // the follow camera works from the end the view was already at: behind the batter or the bowler
    this.followEnd = this.batCam ? 1 : -1;
    this.followFrom = null;
    this.fwdMax = 0;
    this.backMax = 0;
    this.grow = 0;
    this.followTarget = getTarget;
  }

  setOrbit() { this.mode = 'orbit'; }

  setReplay(kind, getBall, z = 10) {
    this.mode = 'replay';
    this.replay = { kind, getBall, z };
    if (kind === 'bowled' || kind === 'lbw') {
      this.targetPos.set(5.2, 1.25, 8.3);
      this.targetLook.set(0, 0.55, 9.7);
      this.targetFov = this.fitFov(27, 30);
      this.replay.fixed = true;
    } else if (kind === 'runout') {
      const s = Math.sign(z) || 1;
      this.targetPos.set(6.5, 1.6, z - s * 1.2);
      this.targetLook.set(0, 0.6, z);
      this.targetFov = this.fitFov(30, 34);
      this.replay.fixed = true;
    } else {
      this.targetPos.set(-2.5, 3.2, 21);
      this.targetLook.set(0, 1, 5);
      this.targetFov = 34;
    }
    this.snap();
  }

  /** replays: a close, side-on shot of the batter playing the stroke (p: his position), or null to follow the ball */
  replayClose(p, hand = 1) {
    const r = this.replay;
    if (!r || r.fixed) return;
    if (!p) { r.close = false; return; }
    const first = r.close === undefined;
    r.close = true;
    // side-on from the side he faces (off side: +x for a right-hander), far enough back for the whole
    // batter, bat and follow-through
    this.targetPos.set(p.x + 7.6 * hand, 1.75, p.z - 2.0);
    this.targetLook.set(p.x + 0.2 * hand, 1.0, p.z - 0.2);
    this.targetFov = this.fitFov(30, 38);
    if (first) this.snap();
  }

  endReplay() { this.replay = null; this.spider = null; this.setBowlView(true); }

  /** follow the replayed ball from the spider-cam */
  useSpider(pos) { this.spider = pos; if (this.replay) this.replay.fixed = false; }

  /** a fixed shot (third-umpire / DRS camera work); snap = cut instead of easing */
  setShot(pos, look, fov, snap = true) {
    this.mode = 'fixed';
    this.replay = null;
    this.targetPos.copy(pos);
    this.targetLook.copy(look);
    this.targetFov = this.fitFov(fov, fov * 1.2);
    if (snap) this.snap();
  }

  setCelebrate(pos) {
    this.mode = 'fixed';
    this.targetPos.set(pos.x * 0.6 + 6, 3.5, pos.z * 0.6 - 8);
    this.targetLook.set(pos.x, 1.2, pos.z);
    this.targetFov = 32;
  }

  snap() {
    this.pos.copy(this.targetPos);
    this.look.copy(this.targetLook);
    this.fov = this.targetFov;
  }

  update(dt) {
    this.t += dt;
    let k = 3.5;
    let lookK = 0;
    if (this.debug) {
      this.targetPos.copy(this.debug.pos);
      this.targetLook.copy(this.debug.look);
      this.targetFov = this.debug.fov;
      k = 50;
    } else if (this.mode === 'orbit') {
      const a = this.t * 0.05;
      this.targetPos.set(Math.sin(a) * 75, 32, Math.cos(a) * 75);
      this.targetLook.set(0, 0, 0);
      this.targetFov = this.fitFov(42, 50);
      k = 2;
    } else if (this.mode === 'replay' && this.replay) {
      k = 6;
      if (!this.replay.fixed && !this.replay.close) {
        const b = this.replay.getBall();
        this.targetLook.set(b.x, Math.max(0.3, b.y), b.z);
        const d = this.pos.distanceTo(this.targetLook);
        this.targetFov = clamp((2 * Math.atan(9 / Math.max(1, d)) * 180) / Math.PI, 9, 42);
        // drift the camera a little toward the ball for a cinematic feel
        if (this.spider) this.targetPos.copy(this.spider).y -= 0.6;
        else this.targetPos.set(-2.5 + b.x * 0.08, 3.2 + Math.min(10, b.y * 0.15), 21 + (b.z - 9) * 0.05);
      }
    } else if (this.mode === 'follow' && this.followTarget) {
      const b = this.followTarget();
      // e = -1: broadcast camera high behind the bowler's end; e = +1: behind the batter's end.
      // Everything below is written for the bowler's end and mirrored along the pitch for the other.
      const e = this.followEnd || -1, bz = -e * b.z; // bz: ball distance down the ground, away from the camera's end
      const d = Math.hypot(b.x, b.z + 5 * e);
      const near = e > 0 ? 18 : 16; // the batter's-end camera starts lower, rising out of the batting view
      this.targetPos.set(b.x * 0.18, near + d * 0.2, e * (52 + Math.max(0, -bz) * 0.2));
      this.targetLook.set(b.x * 0.85, Math.max(0, b.y * 0.5), (b.z * 0.85 - 1.5 * e));
      // Hits back towards the camera's end sink to the bottom of the frame and finally pass overhead.
      // Like a TV cut to the side, crane round to a side-on view of the ball's flight as it comes back
      // past that end (blends in smoothly; straighter = more).
      const straight = clamp(1 - Math.abs(b.x) / (Math.abs(b.z) * 0.6 + 2), 0, 1);
      const back = smooth(clamp((-bz - 6) / 22, 0, 1)) * straight;
      this.backMax = Math.max(this.backMax || 0, back); // once committed, don't swing back mid-shot
      const w = this.backMax;
      if (w > 0) {
        _side.set(36, 10 + Math.max(0, b.y) * 0.45, -e * (clamp(bz * 0.75, -50, 0) - 4));
        this.targetPos.lerp(_side, w);
        _sideLook.set(b.x, Math.max(0, b.y) * 0.85, b.z);
        this.targetLook.lerp(_sideLook, w);
      }
      // From behind the batter, shots in front of the wicket are chased: the camera moves forward
      // after the ball (rising as it goes) rather than pulling back to the end first. Square and
      // behind-the-wicket shots keep the crane up and back.
      if (e > 0) {
        if (!this.followFrom) this.followFrom = { x: b.x, z: b.z, cam: this.pos.clone() };
        const o = this.followFrom, gone = o.z - b.z, run = Math.hypot(b.x - o.x, gone);
        const ahead = run > 0.5 ? clamp((gone / run - 0.45) / 0.3, 0, 1) : 0; // in front of square
        this.fwdMax = Math.max(this.fwdMax || 0, smooth(clamp((gone - 0.5) / 4, 0, 1)) * ahead);
        const f = this.fwdMax;
        if (f > 0) {
          _side.set(o.x + (b.x - o.x) * 0.4, 7 + run * 0.14, o.z + 16 - gone * 0.6);
          this.targetPos.lerp(_side, f);
          _sideLook.set(b.x, Math.max(0, b.y) * 0.6, b.z);
          this.targetLook.lerp(_sideLook, f);
        }
        // hold still for the first few metres, until it's clear where the ball is going
        const hold = clamp(1 - run / 3, 0, 1);
        if (hold > 0) this.targetPos.lerp(o.cam, hold);
      }
      // From the bowler's end the move grows only as the ball gets away from the pitch: a block or a
      // dab that stays on the strip (even one rolling down to the bowler, and his throw back) keeps the
      // tight bowling view, just turning to follow it, with no pulling back and zooming out only to
      // come straight back in. A shot into the field gets the whole follow within about ten metres.
      let half = 26; // half the field width kept in view round the ball
      if (e < 0) {
        if (!this.followFrom) this.followFrom = { cam: this.pos.clone() };
        const o = this.followFrom, off = Math.max(Math.abs(b.x) - 3, Math.abs(b.z) - 12.5, 0);
        this.grow = Math.max(this.grow || 0, smooth(clamp(off / 10, 0, 1)));
        const g = this.grow;
        if (g < 1) this.targetPos.lerp(o.cam, 1 - g);
        half = 5 + 21 * g;
      }
      const dist = this.targetPos.distanceTo(this.targetLook);
      // keep roughly 45m of field width in view around the ball (less while it's still near the bat)
      const vf = clamp((2 * Math.atan(half / dist) * 180) / Math.PI, e < 0 ? 9 : 18, 50);
      this.targetFov = this.fitFov(vf, vf * 0.8);
      k = 2.8;
      lookK = 6; // the aim keeps up with a fast-moving ball; position and zoom stay smooth
    } else if (this.mode === 'bowl') {
      k = 4;
      this.frameRunup();
    }
    const s = 1 - Math.exp(-k * dt);
    this.pos.lerp(this.targetPos, s);
    this.look.lerp(this.targetLook, lookK ? 1 - Math.exp(-lookK * dt) : Math.min(1, s * 1.4));
    this.fov += (this.targetFov - this.fov) * s;

    this.camera.position.copy(this.pos);
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 2);
      this.camera.position.x += (Math.random() - 0.5) * this.shake * 0.3;
      this.camera.position.y += (Math.random() - 0.5) * this.shake * 0.3;
    }
    this.camera.lookAt(this.look);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
