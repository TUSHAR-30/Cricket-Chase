// Records transforms of a set of objects every frame so a moment can be replayed in slow motion.
import * as THREE from 'three';

const STRIDE = 10; // pos(3) + quat(4) + scale(3)

export class Recorder {
  constructor(maxFrames = 720) {
    this.maxFrames = maxFrames;
    this.targets = [];
    this.frames = [];   // { t, data: Float32Array }
    this.pool = [];
    this.time = 0;
    this._q0 = new THREE.Quaternion();
    this._q1 = new THREE.Quaternion();
  }

  setTargets(objs) {
    this.targets = objs.filter(Boolean);
    this.pool = [];
    this.clear();
  }

  clear() {
    for (const f of this.frames) this.pool.push(f.data);
    this.frames = [];
  }

  get startTime() { return this.frames.length ? this.frames[0].t : this.time; }
  get endTime() { return this.frames.length ? this.frames[this.frames.length - 1].t : this.time; }

  record(dt) {
    this.time += dt;
    const n = this.targets.length * STRIDE;
    let data = this.pool.pop();
    if (!data || data.length !== n) data = new Float32Array(n);
    for (let i = 0; i < this.targets.length; i++) {
      const o = this.targets[i], k = i * STRIDE;
      data[k] = o.position.x; data[k + 1] = o.position.y; data[k + 2] = o.position.z;
      data[k + 3] = o.quaternion.x; data[k + 4] = o.quaternion.y; data[k + 5] = o.quaternion.z; data[k + 6] = o.quaternion.w;
      data[k + 7] = o.scale.x; data[k + 8] = o.scale.y; data[k + 9] = o.scale.z;
    }
    this.frames.push({ t: this.time, data });
    if (this.frames.length > this.maxFrames) this.pool.push(this.frames.shift().data);
  }

  /** Pose all targets at recorded time t (interpolated). */
  apply(t) {
    const F = this.frames;
    if (!F.length) return;
    let i = 0;
    // binary search for the last frame with time <= t
    let lo = 0, hi = F.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (F[mid].t <= t) lo = mid; else hi = mid - 1;
    }
    i = lo;
    const a = F[i], b = F[Math.min(F.length - 1, i + 1)];
    const u = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
    const A = a.data, B = b.data;
    for (let j = 0; j < this.targets.length; j++) {
      const o = this.targets[j], k = j * STRIDE;
      o.position.set(A[k] + (B[k] - A[k]) * u, A[k + 1] + (B[k + 1] - A[k + 1]) * u, A[k + 2] + (B[k + 2] - A[k + 2]) * u);
      this._q0.set(A[k + 3], A[k + 4], A[k + 5], A[k + 6]);
      this._q1.set(B[k + 3], B[k + 4], B[k + 5], B[k + 6]);
      o.quaternion.copy(this._q0.slerp(this._q1, u));
      o.scale.set(A[k + 7], A[k + 8], A[k + 9]);
    }
  }
}
