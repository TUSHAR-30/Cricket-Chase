// Fireworks / sparkle particles for sixes and wins.
import * as THREE from 'three';

const PALETTE = ['#ffd23f', '#ff4d6d', '#4dd2ff', '#7dff6b', '#ffffff', '#ff8a3d', '#c77dff'];

export class Fireworks {
  constructor(scene, count = 1400) {
    this.n = count;
    this.pos = new Float32Array(count * 3);
    this.col = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.life = new Float32Array(count);
    this.base = new Float32Array(count * 3);
    this.next = 0;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.points = new THREE.Points(g, new THREE.PointsMaterial({
      size: 1.1, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, fog: false,
    }));
    this.points.frustumCulled = false;
    this.points.visible = false;
    for (let i = 0; i < count; i++) this.pos[i * 3 + 1] = -999;
    scene.add(this.points);
    this.active = 0;
    this.queue = [];
  }

  burst(x, y, z, n = 140, color) {
    const c = new THREE.Color(color || PALETTE[(Math.random() * PALETTE.length) | 0]);
    const c2 = new THREE.Color(PALETTE[(Math.random() * PALETTE.length) | 0]);
    for (let k = 0; k < n; k++) {
      const i = this.next;
      this.next = (this.next + 1) % this.n;
      const th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
      const sp = 9 + Math.random() * 5;
      this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
      this.vel[i * 3] = Math.sin(ph) * Math.cos(th) * sp;
      this.vel[i * 3 + 1] = Math.cos(ph) * sp;
      this.vel[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * sp;
      const cc = k % 3 === 0 ? c2 : c;
      this.base[i * 3] = cc.r; this.base[i * 3 + 1] = cc.g; this.base[i * 3 + 2] = cc.b;
      this.life[i] = 1.4 + Math.random() * 0.6;
    }
    this.active = 3;
    this.points.visible = true;
  }

  /** several staggered bursts above the stands around a direction (radians), or all round */
  show(angle = null, bursts = 5) {
    for (let b = 0; b < bursts; b++) {
      const a = angle == null ? Math.random() * Math.PI * 2 : angle + (Math.random() - 0.5) * 1.4;
      const r = 70 + Math.random() * 25;
      this.queue.push({ t: b * 0.28 + Math.random() * 0.15, x: Math.sin(a) * r, y: 32 + Math.random() * 18, z: Math.cos(a) * r });
    }
  }

  update(dt) {
    for (let q = this.queue.length - 1; q >= 0; q--) {
      const e = this.queue[q];
      e.t -= dt;
      if (e.t <= 0) { this.burst(e.x, e.y, e.z); this.queue.splice(q, 1); }
    }
    if (this.active <= 0 && !this.queue.length) { this.points.visible = false; return; }
    this.active -= dt;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const k = i * 3;
      this.vel[k + 1] -= 6 * dt;
      this.vel[k] *= 0.985; this.vel[k + 1] *= 0.985; this.vel[k + 2] *= 0.985;
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
      const f = Math.max(0, Math.min(1, this.life[i] / 1.2));
      this.col[k] = this.base[k] * f; this.col[k + 1] = this.base[k + 1] * f; this.col[k + 2] = this.base[k + 2] * f;
      if (this.life[i] <= 0) this.pos[k + 1] = -999;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
  }
}
