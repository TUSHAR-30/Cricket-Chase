import * as THREE from 'three';
import { BOUNDARY_R, STUMPS_Z, STUMP_H } from './constants.js';
import { makeFieldTexture, makePitchTexture, makeAdTextures } from './textures.js';

const CROWD_COLORS = [
  '#e63946', '#f1faee', '#a8dadc', '#457b9d', '#1d3557', '#ffb703', '#fb8500', '#8ecae6',
  '#ffffff', '#2a9d8f', '#e9c46a', '#f4a261', '#e76f51', '#9b5de5', '#f15bb5', '#00bbf9',
  '#00f5d4', '#222222', '#ff006e', '#3a86ff',
];

class Stumps {
  constructor(scene, z) {
    this.group = new THREE.Group();
    this.group.position.set(0, 0, z);
    this.dir = Math.sign(z); // direction the stumps fly
    const wood = new THREE.MeshStandardMaterial({ color: '#efe6cf', roughness: 0.6 });
    const sGeo = new THREE.CylinderGeometry(0.019, 0.019, STUMP_H, 10);
    sGeo.translate(0, STUMP_H / 2, 0);
    const bGeo = new THREE.CylinderGeometry(0.009, 0.009, 0.11, 6);
    bGeo.rotateZ(Math.PI / 2);
    this.stumps = [-0.095, 0, 0.095].map((x) => {
      const m = new THREE.Mesh(sGeo, wood);
      m.position.set(x, 0, 0);
      m.castShadow = true;
      this.group.add(m);
      return { mesh: m, x, rv: 0, ry: 0, tilt: 0, twist: 0 };
    });
    this.bails = [-0.048, 0.048].map((x) => {
      const m = new THREE.Mesh(bGeo, wood);
      m.position.set(x, STUMP_H + 0.012, 0);
      this.group.add(m);
      return { mesh: m, x, v: new THREE.Vector3(), w: new THREE.Vector3(), active: false };
    });
    scene.add(this.group);
    this.broken = false;
  }

  break(power = 1, lateral = 0) {
    if (this.broken) return;
    this.broken = true;
    for (const s of this.stumps) {
      s.rv = (1.5 + Math.random() * 3) * power;
      s.ry = (Math.random() - 0.5) * 3 + lateral;
    }
    for (const b of this.bails) {
      b.active = true;
      b.v.set((Math.random() - 0.5) * 3 + lateral, 2.5 + Math.random() * 2.5 * power, this.dir * (2 + Math.random() * 3) * power);
      b.w.set(Math.random() * 20, Math.random() * 20, Math.random() * 20);
    }
  }

  reset() {
    this.broken = false;
    for (const s of this.stumps) {
      s.rv = 0; s.tilt = 0; s.twist = 0;
      s.mesh.rotation.set(0, 0, 0);
    }
    for (const b of this.bails) {
      b.active = false;
      b.mesh.position.set(b.x, STUMP_H + 0.012, 0);
      b.mesh.rotation.set(0, 0, 0);
    }
  }

  update(dt) {
    if (!this.broken) return;
    for (const s of this.stumps) {
      if (s.tilt < 1.25) {
        s.tilt = Math.min(1.25, s.tilt + s.rv * dt);
        s.twist += s.ry * dt * 0.2;
        s.mesh.rotation.set(this.dir * s.tilt, 0, s.twist);
      }
    }
    for (const b of this.bails) {
      if (!b.active) continue;
      b.v.y -= 9.81 * dt;
      b.mesh.position.addScaledVector(b.v, dt);
      b.mesh.rotation.x += b.w.x * dt; b.mesh.rotation.y += b.w.y * dt;
      if (b.mesh.position.y < 0.01) {
        b.mesh.position.y = 0.01;
        b.v.multiplyScalar(0.3); b.v.y = Math.abs(b.v.y) * 0.3; b.w.multiplyScalar(0.4);
        if (b.v.length() < 0.2) b.active = false;
      }
    }
  }
}

export class Stadium {
  constructor(scene, { lowSpec = false } = {}) {
    this.scene = scene;
    this.lowSpec = lowSpec;
    this.cheer = 0;
    this.t = 0;
    this.buildSky();
    this.buildGround();
    this.buildPitch();
    this.buildBoundary();
    this.buildStands();
    this.buildLights();
    this.strikerStumps = new Stumps(scene, STUMPS_Z);
    this.bowlerStumps = new Stumps(scene, -STUMPS_Z);
  }

  buildSky() {
    const geo = new THREE.SphereGeometry(900, 32, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        top: { value: new THREE.Color('#2f6fc4') },
        mid: { value: new THREE.Color('#8fc0ef') },
        bottom: { value: new THREE.Color('#e7f1fb') },
      },
      vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 bottom; varying vec3 vP;
        void main(){ float h = vP.y; vec3 c = h > 0.12 ? mix(mid, top, smoothstep(0.12, 0.7, h)) : mix(bottom, mid, smoothstep(-0.05, 0.12, h));
        gl_FragColor = vec4(c, 1.0); }`,
    });
    const sky = new THREE.Mesh(geo, mat);
    sky.renderOrder = -1;
    this.scene.add(sky);
    this.scene.fog = new THREE.Fog('#d7e6f4', 180, 900);
  }

  buildGround() {
    const tex = makeFieldTexture(this.lowSpec);
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(80, 128),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, metalness: 0 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);
  }

  buildPitch() {
    const pitch = new THREE.Mesh(
      new THREE.PlaneGeometry(3.05, 24),
      new THREE.MeshStandardMaterial({ map: makePitchTexture(), roughness: 0.9 }),
    );
    pitch.rotation.x = -Math.PI / 2;
    pitch.position.y = 0.004;
    pitch.receiveShadow = true;
    this.scene.add(pitch);
  }

  buildBoundary() {
    const rope = new THREE.Mesh(
      new THREE.TorusGeometry(BOUNDARY_R, 0.09, 6, 256),
      new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.5 }),
    );
    rope.rotation.x = Math.PI / 2;
    rope.position.y = 0.09;
    this.scene.add(rope);

    // advertising boards
    const ads = makeAdTextures();
    const r = BOUNDARY_R + 3.5;
    const n = 48;
    const w = (2 * Math.PI * r) / n;
    const geo = new THREE.PlaneGeometry(w * 0.995, 1.0);
    const mats = ads.map((t) => new THREE.MeshStandardMaterial({ map: t, roughness: 0.6, emissive: '#ffffff', emissiveMap: t, emissiveIntensity: 0.25 }));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const m = new THREE.Mesh(geo, mats[i % mats.length]);
      m.position.set(Math.sin(a) * r, 0.5, Math.cos(a) * r);
      m.rotation.y = a + Math.PI;
      this.scene.add(m);
    }
    // sight screens
    const ssMat = new THREE.MeshStandardMaterial({ color: '#1b2230', roughness: 0.9 });
    for (const s of [1, -1]) {
      const ss = new THREE.Mesh(new THREE.BoxGeometry(18, 8, 0.6), ssMat);
      ss.position.set(0, 4, s * (BOUNDARY_R + 6.5));
      this.scene.add(ss);
    }
  }

  buildStands() {
    const pts = [new THREE.Vector2(67, 0), new THREE.Vector2(67, 1.4)];
    const tiers = 14, tread = 2.2, rise = 1.15;
    this.tiers = [];
    for (let i = 0; i < tiers; i++) {
      const r = 67 + i * tread, y = 1.4 + i * rise;
      pts.push(new THREE.Vector2(r + tread, y));
      pts.push(new THREE.Vector2(r + tread, y + rise));
      this.tiers.push({ r: r + tread * 0.55, y: y + rise });
    }
    const last = pts[pts.length - 1];
    pts.push(new THREE.Vector2(last.x + 1, last.y));
    pts.push(new THREE.Vector2(last.x + 1, last.y + 8));
    pts.reverse(); // lathe faces outward otherwise
    const standGeo = new THREE.LatheGeometry(pts, this.lowSpec ? 64 : 128);
    const stand = new THREE.Mesh(standGeo, new THREE.MeshStandardMaterial({ color: '#3e4a63', roughness: 0.9, side: THREE.DoubleSide }));
    this.scene.add(stand);

    // roof
    const top = last.y + 8;
    const roofPts = [new THREE.Vector2(last.x + 1, top), new THREE.Vector2(last.x - 14, top + 3.2), new THREE.Vector2(last.x - 14, top + 3.8), new THREE.Vector2(last.x + 1, top + 1)];
    const roof = new THREE.Mesh(
      new THREE.LatheGeometry(roofPts, this.lowSpec ? 64 : 128),
      new THREE.MeshStandardMaterial({ color: '#e9edf2', roughness: 0.5, side: THREE.DoubleSide }),
    );
    this.scene.add(roof);

    // crowd (instanced)
    const count = this.lowSpec ? 3000 : 7000;
    const geo = new THREE.BoxGeometry(0.5, 0.7, 0.38);
    const mat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
    const crowd = new THREE.InstancedMesh(geo, mat, count);
    const headGeo = new THREE.SphereGeometry(0.15, 8, 6);
    headGeo.translate(0, 0.52, 0);
    const heads = new THREE.InstancedMesh(headGeo, new THREE.MeshLambertMaterial({ color: '#ffffff' }), count);
    const SKIN = ['#8d5a3b', '#b07650', '#c58c5c', '#e0ac7e', '#6b4429', '#f1c9a5'];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1);
    const col = new THREE.Color();
    this.crowdBase = [];
    for (let i = 0; i < count; i++) {
      let a;
      do { a = Math.random() * Math.PI * 2; } while (Math.abs(Math.sin(a)) < 0.12);
      const tier = this.tiers[(Math.random() * this.tiers.length) | 0];
      const r = tier.r + (Math.random() - 0.5) * 0.6;
      p.set(Math.sin(a) * r, tier.y + 0.35, Math.cos(a) * r);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), a + Math.PI);
      const sc = 0.9 + Math.random() * 0.25;
      s.set(sc, sc, sc);
      m.compose(p, q, s);
      crowd.setMatrixAt(i, m);
      heads.setMatrixAt(i, m);
      col.set(CROWD_COLORS[(Math.random() * CROWD_COLORS.length) | 0]);
      crowd.setColorAt(i, col);
      col.set(SKIN[(Math.random() * SKIN.length) | 0]);
      heads.setColorAt(i, col);
      this.crowdBase.push({ p: p.clone(), q: q.clone(), s: sc, ph: Math.random() * Math.PI * 2 });
    }
    crowd.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    heads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.crowd = crowd;
    this.heads = heads;
    this.scene.add(crowd);
    this.scene.add(heads);
    this._m = m; this._p = new THREE.Vector3(); this._s = new THREE.Vector3();
  }

  buildLights() {
    const hemi = new THREE.HemisphereLight('#e4f0ff', '#3d5a2a', 1.15);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight('#fff3dc', 2.4);
    sun.position.set(30, 70, -35);
    sun.castShadow = true;
    const sz = this.lowSpec ? 1024 : 2048;
    sun.shadow.mapSize.set(sz, sz);
    const c = sun.shadow.camera;
    c.left = -45; c.right = 45; c.top = 45; c.bottom = -45; c.near = 10; c.far = 200;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.sun = sun;

    // cool rim light from behind the players (opposite the broadcast camera) so they pop off the grass
    const rim = new THREE.DirectionalLight('#cfe2ff', 0.9);
    rim.position.set(-25, 18, 60);
    this.scene.add(rim);

    // floodlight towers (decorative)
    const poleMat = new THREE.MeshStandardMaterial({ color: '#9aa3ad', metalness: 0.6, roughness: 0.4 });
    const lampMat = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#fffbe6', emissiveIntensity: 1.2 });
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + (k * Math.PI) / 2;
      const r = 104;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 1.2, 50, 8), poleMat);
      pole.position.set(Math.sin(a) * r, 25, Math.cos(a) * r);
      this.scene.add(pole);
      const head = new THREE.Group();
      head.position.set(Math.sin(a) * r, 51, Math.cos(a) * r);
      head.rotation.y = a + Math.PI;
      const frame = new THREE.Mesh(new THREE.BoxGeometry(10, 6, 0.8), poleMat);
      head.add(frame);
      for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
        const l = new THREE.Mesh(new THREE.BoxGeometry(2, 1.4, 0.2), lampMat);
        l.position.set(-3.6 + i * 2.4, -1.8 + j * 1.8, 0.45);
        head.add(l);
      }
      head.rotation.x = 0.35;
      this.scene.add(head);
    }
  }

  celebrate(intensity = 1, duration = 3) {
    this.cheer = Math.max(this.cheer, intensity);
    this.cheerTime = duration;
  }

  update(dt) {
    this.t += dt;
    if (!this.freezeStumps) {
      this.strikerStumps.update(dt);
      this.bowlerStumps.update(dt);
    }
    if (this.cheerTime > 0) {
      this.cheerTime -= dt;
      if (this.cheerTime <= 0) this.cheer = 0;
    }
    const target = this.cheer;
    this._cur = (this._cur || 0) + (target - (this._cur || 0)) * Math.min(1, dt * 4);
    const amt = this._cur;
    if (amt < 0.01 && this._still) return;
    this._still = amt < 0.01;
    const m = this._m, p = this._p, s = this._s;
    const t = this.t;
    for (let i = 0; i < this.crowdBase.length; i++) {
      const b = this.crowdBase[i];
      p.copy(b.p);
      p.y += Math.max(0, Math.sin(t * 11 + b.ph)) * 0.35 * amt;
      s.set(b.s, b.s, b.s);
      m.compose(p, b.q, s);
      this.crowd.setMatrixAt(i, m);
      this.heads.setMatrixAt(i, m);
    }
    this.crowd.instanceMatrix.needsUpdate = true;
    this.heads.instanceMatrix.needsUpdate = true;
  }
}
