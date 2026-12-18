// Stadium crowd: thousands of seated fans drawn as one instanced mesh and animated on the GPU
// (arms resting / waving / thrown up, bouncing, standing for the Mexican wave), plus flag wavers
// and banners. Shirt colours lean towards the two teams playing.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const SKIN = ['#8d5a3b', '#b07650', '#c58c5c', '#e0ac7e', '#6b4429', '#f1c9a5', '#a5694a'];
const HAIR = ['#14110f', '#2b1d14', '#4a3222', '#7a5a3a', '#c9a16b', '#3a3a3a', '#0e0e0e'];
const MISC = ['#f2f2f2', '#1d1d1d', '#e63946', '#f1c40f', '#2ecc71', '#3498db', '#9b59b6', '#e67e22', '#ff6fae', '#16a085', '#ecf0f1'];

/** one seated fan, facing +z; per-vertex part id (0 shirt, 1 skin, 2 hair, 3 trousers) and arm info */
function personGeometry(low = false) {
  const parts = [];
  const add = (geo, part, arm = 0, pivot = [0, 0, 0]) => {
    const g = geo.toNonIndexed();
    const n = g.attributes.position.count;
    g.setAttribute('cpart', new THREE.Float32BufferAttribute(new Array(n).fill(part), 1));
    g.setAttribute('aArm', new THREE.Float32BufferAttribute(new Array(n).fill(arm), 1));
    const pv = [];
    for (let i = 0; i < n; i++) pv.push(...pivot);
    g.setAttribute('aPivot', new THREE.Float32BufferAttribute(pv, 3));
    parts.push(g);
  };
  const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  add(box(0.42, 0.5, 0.26, 0, 0.33, 0), 0); // torso
  add(box(0.4, 0.13, 0.42, 0, 0.06, 0.13), 3); // thighs on the seat
  add(box(0.36, 0.36, 0.12, 0, -0.14, 0.32), 3); // shins
  add(new THREE.SphereGeometry(0.125, low ? 5 : 7, low ? 3 : 5).translate(0, 0.72, 0), 1); // head
  // hair (phones: none; from the stands' distance the head alone reads)
  if (!low) add(new THREE.SphereGeometry(0.132, 7, 3, 0, Math.PI * 2, 0, Math.PI * 0.42).translate(0, 0.735, -0.008), 2);
  for (const s of [1, -1]) {
    const pivot = [s * 0.25, 0.55, 0];
    add(box(0.1, low ? 0.52 : 0.42, 0.1, s * 0.25, 0.55 - (low ? 0.26 : 0.21), 0), 0, s, pivot); // sleeve/arm (phones: no separate hand)
    if (!low) add(box(0.085, 0.12, 0.085, s * 0.25, 0.55 - 0.47, 0), 1, s, pivot); // hand
  }
  const g = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return g;
}

export class Crowd {
  constructor(scene, tiers, { count = 7000, lowSpec = false } = {}) {
    // (count may shrink to the number of seats)
    this.scene = scene;
    this.uniforms = {
      uTime: { value: 0 }, uCheer: { value: 0 }, uWaveAng: { value: 0 }, uWaveAmp: { value: 0 },
      uNight: { value: 0 },
    };
    const geo = personGeometry(lowSpec);
    const mat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
    const U = this.uniforms;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          attribute float cpart; attribute float aArm; attribute vec3 aPivot;
          attribute vec3 aShirt; attribute vec3 aSkin; attribute vec3 aHair; attribute vec4 aMeta; // phase, seat angle, energy, unused
          uniform float uTime, uCheer, uWaveAng, uWaveAmp;
          varying vec3 vPart;
          float angDist(float a, float b) { float d = mod(a - b + 3.14159265, 6.2831853) - 3.14159265; return abs(d); }
          mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
          mat3 rotZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }`)
        .replace('#include <beginnormal_vertex>', `
          float ph = aMeta.x, energy = aMeta.z;
          float wave = uWaveAmp * exp(-pow(angDist(aMeta.y, uWaveAng) / 0.16, 2.0));
          float ex = clamp(uCheer * (0.55 + 0.45 * energy) + wave, 0.0, 1.0);
          float idle = 0.06 * sin(uTime * 1.3 + ph * 40.0);
          // arms: resting forward on the lap -> waving overhead
          float raise = mix(0.85 + idle, 2.7 + 0.3 * sin(uTime * (7.0 + energy * 5.0) + ph * 6.2832), ex);
          float splay = mix(0.06, 0.42 + 0.15 * sin(uTime * 6.0 + ph * 9.0), ex) * -aArm;
          // the model's arms hang straight down; swing them forward/up about the shoulder, then out
          mat3 R = abs(aArm) > 0.5 ? rotZ(splay) * rotX(-raise) : mat3(1.0);
          vec3 objectNormal = R * vec3(normal);
          #ifdef USE_TANGENT
            vec3 objectTangent = vec3(tangent.xyz);
          #endif`)
        .replace('#include <begin_vertex>', `
          vec3 transformed = vec3(position);
          if (abs(aArm) > 0.5) transformed = R * (transformed - aPivot) + aPivot;
          // up off the seat: bouncing when the crowd goes up, standing for the wave
          float lift = max(0.0, sin(uTime * 10.0 + ph * 6.2832)) * 0.2 * uCheer * energy + wave * 0.42;
          transformed.y += lift;
          vPart = cpart < 0.5 ? aShirt : cpart < 1.5 ? aSkin : cpart < 2.5 ? aHair : aShirt * 0.3 + vec3(0.08);`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vPart;')
        .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( diffuse * vPart, opacity );');
    };
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
    const col = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
    this.seats = [];
    // real rows of seats on every tier (0.62 m apart, aisles every ~9 m), sight-screen ends left empty,
    // then fill a share of them so it looks like a packed but not sold-out ground
    const all = [];
    for (const tier of tiers) {
      const step = 0.62 / tier.r;
      for (let a = 0; a < Math.PI * 2; a += step) {
        if (Math.abs(Math.sin(a)) < 0.12) continue;
        if ((a * tier.r) % 9 < 1.0) continue; // aisle
        all.push({ a, tier });
      }
    }
    for (let i = all.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [all[i], all[j]] = [all[j], all[i]]; }
    count = Math.min(count, all.length);
    const chosen = all.slice(0, count).sort((x, y) => x.a - y.a);
    // Split round the ground into sections, each its own instanced mesh with a bounding sphere, so the
    // sections behind the camera or out of shot aren't drawn at all.
    const SECT = 12;
    this.sections = [];
    this.count = count;
    for (let k = 0; k < SECT; k++) {
      const lo0 = Math.floor((k * count) / SECT), hi0 = Math.floor(((k + 1) * count) / SECT), n = hi0 - lo0;
      if (!n) continue;
      const g = new THREE.BufferGeometry();
      for (const [name, attr] of Object.entries(geo.attributes)) g.setAttribute(name, attr);
      const shirt = new Float32Array(n * 3), skin = new Float32Array(n * 3), hair = new Float32Array(n * 3), meta = new Float32Array(n * 4);
      const mesh = new THREE.InstancedMesh(g, mat, n);
      for (let i = 0; i < n; i++) {
        const { a, tier } = chosen[lo0 + i];
        const r = tier.r;
        p.set(Math.sin(a) * r, tier.y + 0.05, Math.cos(a) * r);
        q.setFromAxisAngle(up, a + Math.PI);
        const sc = 0.92 + Math.random() * 0.2;
        s.set(sc, sc, sc);
        m.compose(p, q, s);
        mesh.setMatrixAt(i, m);
        col.set(SKIN[(Math.random() * SKIN.length) | 0]).toArray(skin, i * 3);
        col.set(HAIR[(Math.random() * HAIR.length) | 0]).toArray(hair, i * 3);
        meta[i * 4] = Math.random();
        meta[i * 4 + 1] = a;
        meta[i * 4 + 2] = Math.random() < 0.25 ? 1 : Math.random() * 0.7; // a quarter are the noisy ones
        this.seats.push({ a, r, y: tier.y });
      }
      const shirtAttr = new THREE.InstancedBufferAttribute(shirt, 3);
      g.setAttribute('aShirt', shirtAttr);
      g.setAttribute('aSkin', new THREE.InstancedBufferAttribute(skin, 3));
      g.setAttribute('aHair', new THREE.InstancedBufferAttribute(hair, 3));
      g.setAttribute('aMeta', new THREE.InstancedBufferAttribute(meta, 4));
      mesh.computeBoundingSphere();
      mesh.boundingSphere.radius += 2; // room for arms up and fans standing
      scene.add(mesh);
      this.sections.push({ mesh, shirtAttr });
    }
    this.setTeams('#1e5bd8', '#c8202f');
    this.buildFlags(lowSpec ? 40 : 90);
    this.buildBanners(tiers);
    this.waveT = 25 + Math.random() * 20;
    this.wave = null;
    this.cheer = 0; this.cheerT = 0; this.cur = 0;
  }

  /** shirts: lots of home colours, a good block of away colours, the rest random */
  setTeams(home, away) {
    const col = new THREE.Color();
    for (const { shirtAttr } of this.sections) {
      const arr = shirtAttr.array;
      for (let i = 0; i < shirtAttr.count; i++) {
        const r = Math.random();
        const c = r < 0.42 ? home : r < 0.66 ? away : MISC[(Math.random() * MISC.length) | 0];
        col.set(c);
        // a little variation so a block of fans doesn't look like a single colour
        col.offsetHSL(0, 0, (Math.random() - 0.5) * 0.12);
        col.toArray(arr, i * 3);
      }
      shirtAttr.needsUpdate = true;
    }
    if (this.flagMat) {
      this.flagColors = [home, away];
      const fa = this.flagColAttr.array;
      for (let i = 0; i < this.flagCount; i++) col.set(this.flagColors[i % 2]).toArray(fa, i * 3);
      this.flagColAttr.needsUpdate = true;
    }
  }

  buildFlags(n) {
    // pole + waving cloth, held up by a fan in the crowd
    const cloth = new THREE.PlaneGeometry(1.1, 0.7, 8, 2).translate(0.55 + 0.02, 1.85, 0);
    const pole = new THREE.CylinderGeometry(0.02, 0.02, 1.9, 4).translate(0, 1.2, 0).toNonIndexed();
    const clothN = cloth.toNonIndexed();
    clothN.setAttribute('isCloth', new THREE.Float32BufferAttribute(new Array(clothN.attributes.position.count).fill(1), 1));
    pole.setAttribute('isCloth', new THREE.Float32BufferAttribute(new Array(pole.attributes.position.count).fill(0), 1));
    clothN.deleteAttribute('uv'); pole.deleteAttribute('uv');
    const geo = mergeGeometries([clothN, pole], false);
    const mat = new THREE.MeshLambertMaterial({ color: '#ffffff', side: THREE.DoubleSide });
    const U = this.uniforms;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float isCloth; attribute vec3 aFlag; attribute float aFPh; uniform float uTime, uCheer; varying vec3 vF;')
        .replace('#include <begin_vertex>', `vec3 transformed = vec3(position);
          float sway = sin(uTime * (1.5 + uCheer * 4.0) + aFPh * 6.28) * (0.25 + uCheer * 0.5);
          // whole flag sways side to side about the hands; the cloth ripples
          float c = cos(sway), s = sin(sway);
          vec3 q = transformed - vec3(0.0, 0.6, 0.0);
          transformed = vec3(q.x * c - q.y * s, q.x * s + q.y * c, q.z) + vec3(0.0, 0.6, 0.0);
          if (isCloth > 0.5) transformed.z += sin(position.x * 5.0 - uTime * 7.0 + aFPh * 6.0) * 0.12 * (position.x - 0.02);
          vF = isCloth > 0.5 ? aFlag : vec3(0.75);`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vF;')
        .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( diffuse * vF, opacity );');
    };
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    mesh.frustumCulled = false;
    const colA = new Float32Array(n * 3), ph = new Float32Array(n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < n; i++) {
      const seat = this.seats[(Math.random() * this.seats.length) | 0];
      q.setFromAxisAngle(up, seat.a + Math.PI + (Math.random() - 0.5) * 0.6);
      m.compose(new THREE.Vector3(Math.sin(seat.a) * seat.r, seat.y + 0.05, Math.cos(seat.a) * seat.r), q, new THREE.Vector3(1, 1, 1));
      mesh.setMatrixAt(i, m);
      ph[i] = Math.random();
    }
    this.flagColAttr = new THREE.InstancedBufferAttribute(colA, 3);
    geo.setAttribute('aFlag', this.flagColAttr);
    geo.setAttribute('aFPh', new THREE.InstancedBufferAttribute(ph, 1));
    this.flagMat = mat;
    this.flagCount = n;
    this.flags = mesh;
    this.scene.add(mesh);
  }

  buildBanners(tiers) {
    const texts = [['GO HAWKS!', '#1e5bd8'], ['SIX SIX SIX', '#c8202f'], ['WE ❤ CRICKET', '#0aa5a8'], ['HOWZAT?!', '#6b2fbf'], ['ROAR TIGERS', '#f08a1c'], ['WILLOW POWER', '#23305a'], ['HIT IT HERE ➜', '#1d9e4a'], ['ONE MORE OVER', '#b0101f']];
    const front = tiers[1];
    texts.forEach(([t, bg], i) => {
      const c = document.createElement('canvas');
      c.width = 512; c.height = 96;
      const x = c.getContext('2d');
      x.fillStyle = bg; x.fillRect(0, 0, 512, 96);
      x.fillStyle = '#fff'; x.fillRect(0, 0, 512, 6); x.fillRect(0, 90, 512, 6);
      x.font = '900 58px system-ui, sans-serif'; x.textAlign = 'center'; x.fillStyle = '#fff';
      x.fillText(t, 256, 68);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const b = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.1), new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide }));
      const a = (i / texts.length) * Math.PI * 2 + 0.35;
      const r = front.r - 1.6;
      b.position.set(Math.sin(a) * r, front.y - 0.4, Math.cos(a) * r);
      b.rotation.y = a + Math.PI;
      b.rotation.x = -0.12;
      this.scene.add(b);
    });
  }

  celebrate(intensity, duration) {
    this.cheer = Math.max(this.cheer, intensity);
    this.cheerT = duration;
  }

  update(dt, quiet) {
    const U = this.uniforms;
    U.uTime.value += dt;
    if (this.cheerT > 0) { this.cheerT -= dt; if (this.cheerT <= 0) this.cheer = 0; }
    this.cur += (this.cheer - this.cur) * Math.min(1, dt * 4);
    U.uCheer.value = this.cur;
    // the Mexican wave goes round now and then during quiet spells
    if (!this.wave) {
      this.waveT -= dt;
      if (this.waveT <= 0 && quiet) this.wave = { a: Math.random() * Math.PI * 2, t: 0, dur: 9 };
    } else {
      const w = this.wave;
      w.t += dt;
      U.uWaveAng.value = w.a + w.t * 0.9;
      U.uWaveAmp.value = Math.min(1, w.t / 1.2, (w.dur - w.t) / 1.2);
      if (w.t >= w.dur) { this.wave = null; U.uWaveAmp.value = 0; this.waveT = 40 + Math.random() * 40; }
    }
  }
}
