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

  setFollow(getTarget) {
    this.mode = 'follow';
    this.backMax = 0;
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
      if (!this.replay.fixed) {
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
      const d = Math.hypot(b.x, b.z - 5);
      // broadcast-style: high camera behind bowler's end, panning & zooming
      this.targetPos.set(b.x * 0.18, 16 + d * 0.2, -52 + Math.min(0, b.z) * 0.2);
      this.targetLook.set(b.x * 0.85, Math.max(0, b.y * 0.5), b.z * 0.85 + 1.5);
      // Straight hits fly back towards that camera, so the ball sinks to the bottom of the frame and
      // finally passes overhead. Like a TV cut to the side, crane round to a side-on view of the
      // ball's flight as it comes back past the bowler (blends in smoothly; straighter = more).
      const straight = clamp(1 - Math.abs(b.x) / (Math.abs(b.z) * 0.6 + 2), 0, 1);
      const back = smooth(clamp((-b.z - 6) / 22, 0, 1)) * straight;
      this.backMax = Math.max(this.backMax || 0, back); // once committed, don't swing back mid-shot
      const w = this.backMax;
      if (w > 0) {
        _side.set(36, 10 + Math.max(0, b.y) * 0.45, clamp(b.z * 0.75, -50, 0) - 4);
        this.targetPos.lerp(_side, w);
        _sideLook.set(b.x, Math.max(0, b.y) * 0.85, b.z);
        this.targetLook.lerp(_sideLook, w);
      }
      const dist = this.targetPos.distanceTo(this.targetLook);
      // keep roughly 45m of field width in view around the ball
      const vf = clamp((2 * Math.atan(26 / dist) * 180) / Math.PI, 18, 50);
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
