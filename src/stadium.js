import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Crowd } from './crowd.js';
import { BOUNDARY_R, STUMPS_Z, STUMP_H } from './constants.js';
import { STAND, BOARD_R, BOARD_H } from './physics.js';
import { makeFieldTexture, makePitchTexture, makeAdTextures, makeGrassDetail } from './textures.js';


const strutUp = new THREE.Vector3(0, 1, 0);
/** a straight steel member from a to b */
function strut(a, b, w, mat) {
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, len, w), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(strutUp, b.clone().sub(a).normalize());
  return m;
}

/**
 * Merge a static group's meshes into one mesh per material (keeps their places relative to the group):
 * a lattice tower of dozens of struts and lamps becomes two draw calls. Sprites and the like are kept.
 */
function mergeByMaterial(group) {
  group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert(), rel = new THREE.Matrix4();
  const byMat = new Map(), old = [];
  group.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh) return;
    rel.multiplyMatrices(inv, o.matrixWorld);
    const g = o.geometry.clone().applyMatrix4(rel);
    if (!byMat.has(o.material)) byMat.set(o.material, []);
    byMat.get(o.material).push(g);
    old.push(o);
  });
  for (const o of old) { o.removeFromParent(); o.geometry.dispose(); }
  for (const [mat, list] of byMat) {
    const m = new THREE.Mesh(mergeGeometries(list, false), mat);
    for (const g of list) g.dispose();
    group.add(m);
  }
}

function colored(geo, color) {
  const g = geo.toNonIndexed();
  const n = g.attributes.position.count, arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) color.toArray(arr, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.deleteAttribute('uv');
  return g;
}

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.2, 'rgba(255,250,220,0.8)'); g.addColorStop(0.5, 'rgba(255,240,200,0.18)'); g.addColorStop(1, 'rgba(255,240,200,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

function pavilionTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = '#a4553d'; x.fillRect(0, 0, 512, 256);
  x.fillStyle = 'rgba(0,0,0,.08)';
  for (let y = 0; y < 256; y += 6) x.fillRect(0, y, 512, 1);
  // three floors of arched windows and a balcony band
  for (let f = 0; f < 3; f++) {
    const y = 30 + f * 75;
    x.fillStyle = '#efe9da'; x.fillRect(0, y + 52, 512, 6);
    for (let i = 0; i < 12; i++) {
      const wx = 14 + i * 42;
      x.fillStyle = '#efe9da'; x.fillRect(wx - 3, y - 3, 26, 46);
      x.fillStyle = f === 1 ? '#ffe9a8' : '#2c3a4f'; x.fillRect(wx, y, 20, 40);
      x.beginPath(); x.arc(wx + 10, y, 10, Math.PI, 0); x.fill();
    }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function clockTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = '#f6f1e2'; x.beginPath(); x.arc(64, 64, 62, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#222'; x.lineWidth = 4; x.stroke();
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; x.fillStyle = '#222'; x.fillRect(64 + Math.sin(a) * 50 - 2, 64 - Math.cos(a) * 50 - 5, 4, 10); }
  x.lineWidth = 5; x.beginPath(); x.moveTo(64, 64); x.lineTo(64, 28); x.stroke();
  x.lineWidth = 4; x.beginPath(); x.moveTo(64, 64); x.lineTo(92, 72); x.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Seats painted on the stands: coloured blocks round the ground with grey aisles; on each tier the
 * riser (seat backs) is coloured and the tread (walkway) concrete. Rows follow the lathe profile.
 */
function seatTexture(pts) {
  const segs = pts.length - 1, W = 1024, rowH = 4, H = segs * rowH;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  const blocks = ['#24427a', '#2b4f8f', '#24427a', '#2b4f8f', '#7a2a36', '#24427a', '#2b4f8f', '#a9802e'];
  const nBlocks = 48;
  for (let j = 0; j < segs; j++) {
    const a = pts[j], b = pts[j + 1];
    const riser = Math.abs(a.x - b.x) < 1e-3 && j > 1 && j < segs - 2;
    const y = j * rowH;
    if (!riser) { x.fillStyle = j <= 1 || j >= segs - 2 ? '#3a4152' : '#7d8597'; x.fillRect(0, y, W, rowH); continue; }
    for (let k = 0; k < nBlocks; k++) {
      x.fillStyle = blocks[k % blocks.length];
      x.fillRect((k * W) / nBlocks, y, W / nBlocks, rowH);
    }
    // seat gaps
    x.fillStyle = 'rgba(0,0,0,.25)';
    for (let k = 0; k < W; k += 4) x.fillRect(k, y, 1, rowH);
  }
  // aisles
  x.fillStyle = '#8d94a3';
  for (let k = 0; k < nBlocks; k++) x.fillRect((k * W) / nBlocks, 0, 3, H);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.anisotropy = 4;
  return tex;
}

/**
 * A modern international wicket: painted stumps (white with a dark panel and a thin bright pinstripe,
 * a black LED cap on top) and proper bails: a thick barrel in the middle stepping down through a
 * collar to a long and a short spigot at each end, resting in the grooves on top of the stumps. The
 * bails and stump caps light up and flash red when the wicket is broken.
 */
function stumpGeometry() {
  const white = new THREE.Color('#f4f1e8'), panel = new THREE.Color('#13254a'), pin = new THREE.Color('#12a8ff'), cap = new THREE.Color('#141518');
  const r = 0.0185, H = STUMP_H;
  const part = (y0, y1, col, r0 = r, r1 = r) => { const g = new THREE.CylinderGeometry(r1, r0, y1 - y0, 16, 1, true); g.translate(0, (y0 + y1) / 2, 0); return colored(g, col); };
  const parts = [
    part(0, 0.16, white),
    part(0.16, 0.168, pin),
    part(0.168, 0.5, panel),
    part(0.5, 0.508, pin),
    part(0.508, H - 0.045, white),
    part(H - 0.045, H - 0.006, cap), // LED housing
  ];
  const top = new THREE.SphereGeometry(r, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  top.scale(1, 0.32, 1); top.translate(0, H - 0.006, 0);
  parts.push(colored(top, cap));
  return mergeGeometries(parts, false);
}
function bailGeometry() {
  // along x, centred: barrel 0.054, collars, spigots out to 0.11 overall (the longer spigot at -x)
  const g = [];
  const seg = (x0, x1, r0, r1) => { const c = new THREE.CylinderGeometry(r1, r0, x1 - x0, 12); c.translate(0, (x0 + x1) / 2, 0); c.rotateZ(-Math.PI / 2); g.push(c); };
  seg(-0.027, 0.027, 0.0068, 0.0068); // barrel
  seg(0.027, 0.033, 0.0068, 0.0044); seg(-0.033, -0.027, 0.0044, 0.0068); // collars
  seg(0.033, 0.051, 0.0044, 0.0042); seg(-0.055, -0.033, 0.0042, 0.0044); // spigots
  for (const x of [0.051, -0.055]) { const e = new THREE.SphereGeometry(0.0042, 10, 6); e.translate(x, 0, 0); g.push(e); }
  for (const p of g) { p.deleteAttribute('uv'); }
  return mergeGeometries(g.map((p) => (p.index ? p.toNonIndexed() : p)), false);
}

export class Stumps {
  constructor(scene, z) {
    this.group = new THREE.Group();
    this.group.position.set(0, 0, z);
    this.dir = Math.sign(z); // direction the stumps fly
    const wood = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.05 });
    // bails: dark composite that lights up red when the wicket is broken
    this.glow = new THREE.MeshStandardMaterial({ color: '#202226', roughness: 0.35, metalness: 0.1, emissive: '#ff1a1a', emissiveIntensity: 0 });
    const sGeo = stumpGeometry();
    const bGeo = bailGeometry();
    const ledGeo = new THREE.CylinderGeometry(0.0188, 0.0188, 0.012, 16, 1, true);
    ledGeo.translate(0, STUMP_H - 0.026, 0);
    this.stumps = [-0.095, 0, 0.095].map((x) => {
      const m = new THREE.Mesh(sGeo, wood);
      m.position.set(x, 0, 0);
      m.castShadow = true;
      const led = new THREE.Mesh(ledGeo, this.glow); // the light ring in the stump's cap
      m.add(led);
      this.group.add(m);
      return { mesh: m, x, rv: 0, ry: 0, tilt: 0, twist: 0 };
    });
    this.bails = [-0.048, 0.048].map((x) => {
      const m = new THREE.Mesh(bGeo, this.glow);
      m.position.set(x, STUMP_H + 0.004, 0);
      if (x > 0) m.rotation.y = Math.PI; // long spigots on the outer stumps
      m.castShadow = true;
      this.group.add(m);
      return { mesh: m, x, v: new THREE.Vector3(), w: new THREE.Vector3(), active: false };
    });
    this.flashT = 0;
    scene.add(this.group);
    this.broken = false;
  }

  break(power = 1, lateral = 0) {
    if (this.broken) return;
    this.broken = true;
    this.flashT = 0.001;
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
      b.mesh.position.set(b.x, STUMP_H + 0.004, 0);
      b.mesh.rotation.set(0, b.x > 0 ? Math.PI : 0, 0);
    }
    this.flashT = 0;
    this.glow.emissiveIntensity = 0;
  }

  update(dt) {
    if (!this.broken) return;
    if (this.flashT > 0) {
      // flash for two seconds, then stay lit
      this.flashT += dt;
      this.glow.emissiveIntensity = this.flashT < 2 ? (Math.sin(this.flashT * 22) > 0 ? 2.2 : 0.15) : 1.4;
    }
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
        stars: { value: 0 },
      },
      vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 bottom; uniform float stars; varying vec3 vP;
        float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        void main(){ float h = vP.y; vec3 c = h > 0.12 ? mix(mid, top, smoothstep(0.12, 0.7, h)) : mix(bottom, mid, smoothstep(-0.05, 0.12, h));
          if (stars > 0.5 && h > 0.15) { vec3 q = floor(vP * 260.0); float s = hash(q); c += vec3(step(0.9975, s) * (0.6 + 0.4 * fract(s * 91.0))) * smoothstep(0.15, 0.35, h); }
          gl_FragColor = vec4(c, 1.0); }`,
    });
    this.skyMat = mat;
    const sky = new THREE.Mesh(geo, mat);
    sky.renderOrder = -1;
    this.scene.add(sky);
    this.scene.fog = new THREE.Fog('#d7e6f4', 180, 900);
  }

  buildGround() {
    const tex = makeFieldTexture(this.lowSpec);
    const gmat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, metalness: 0 });
    // tiled blade-level detail on top of the painted field
    const detail = makeGrassDetail();
    gmat.onBeforeCompile = (sh) => {
      sh.uniforms.detailMap = { value: detail };
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D detailMap;')
        .replace('#include <map_fragment>', '#include <map_fragment>\n  diffuseColor.rgb *= mix(0.86, 1.14, texture2D(detailMap, vMapUv * 90.0).r);');
    };
    const ground = new THREE.Mesh(new THREE.CircleGeometry(80, 128), gmat);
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
    const r = BOARD_R; // the ball bounces off them (physics.js)
    const n = 48;
    const w = (2 * Math.PI * r) / n;
    const geo = new THREE.PlaneGeometry(w * 0.995, BOARD_H);
    const mats = ads.map((t) => new THREE.MeshStandardMaterial({ map: t, roughness: 0.6, emissive: '#ffffff', emissiveMap: t, emissiveIntensity: 0.25 }));
    this.adMats = mats;
    this.boards = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const m = new THREE.Mesh(geo, mats[i % mats.length]);
      m.position.set(Math.sin(a) * r, BOARD_H / 2, Math.cos(a) * r);
      m.rotation.y = a + Math.PI;
      this.scene.add(m);
      this.boards.push(m);
    }
    this.adShift = 0; this.adT = 6; this.flashT = 0;
    // LED flash panels for FOUR / SIX / WICKET
    this.flashMats = {};
    for (const [k, txt, bg, fg] of [['four', 'FOUR!', '#0d7a3a', '#bfffd6'], ['six', 'SIX!', '#7a5a00', '#ffe27a'], ['out', 'WICKET!', '#8a0d1a', '#ffd0d6']]) {
      const c = document.createElement('canvas'); c.width = 512; c.height = 64;
      const x = c.getContext('2d');
      x.fillStyle = bg; x.fillRect(0, 0, 512, 64);
      x.font = 'italic 900 50px system-ui, sans-serif'; x.textAlign = 'center'; x.fillStyle = fg;
      for (const dx of [-170, 0, 170]) x.fillText(txt, 256 + dx, 50);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      this.flashMats[k] = new THREE.MeshStandardMaterial({ map: t, emissive: '#ffffff', emissiveMap: t, emissiveIntensity: 0.6 });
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
    // the same shape the ball collides with (STAND in physics.js)
    const { r0, wall, tread, rise, tiers } = STAND;
    const pts = [new THREE.Vector2(r0, 0), new THREE.Vector2(r0, wall)];
    this.tiers = [];
    for (let i = 0; i < tiers; i++) {
      const r = r0 + i * tread, y = wall + i * rise;
      pts.push(new THREE.Vector2(r + tread, y));
      pts.push(new THREE.Vector2(r + tread, y + rise));
      this.tiers.push({ r: r + tread * 0.55, y: y + rise });
    }
    const last = pts[pts.length - 1];
    pts.push(new THREE.Vector2(last.x + 1, last.y));
    pts.push(new THREE.Vector2(last.x + 1, last.y + 8));
    pts.reverse(); // lathe faces outward otherwise
    const standGeo = new THREE.LatheGeometry(pts, this.lowSpec ? 64 : 128);
    const stand = new THREE.Mesh(standGeo, new THREE.MeshStandardMaterial({ map: seatTexture(pts), roughness: 0.85, side: THREE.DoubleSide }));
    this.scene.add(stand);

    // roof
    const top = last.y + 8;
    const roofPts = [new THREE.Vector2(last.x + 1, top), new THREE.Vector2(last.x - 14, top + 3.2), new THREE.Vector2(last.x - 14, top + 3.8), new THREE.Vector2(last.x + 1, top + 1)];
    const roof = new THREE.Mesh(
      new THREE.LatheGeometry(roofPts, this.lowSpec ? 64 : 128),
      new THREE.MeshStandardMaterial({ color: '#e9edf2', roughness: 0.5, side: THREE.DoubleSide }),
    );
    this.scene.add(roof);

    // crowd (GPU-animated, see crowd.js)
    this.crowdFx = new Crowd(this.scene, this.tiers, { count: this.lowSpec ? 2400 : 7000, lowSpec: this.lowSpec });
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

    // floodlight towers: tapering lattice masts with a lamp bank and a glow for night games
    const steel = new THREE.MeshStandardMaterial({ color: '#a7afb8', metalness: 0.55, roughness: 0.45 });
    this.lampMat = new THREE.MeshStandardMaterial({ color: '#f4f4ef', emissive: '#fffbe6', emissiveIntensity: 0.4 });
    this.glows = [];
    const glowTex = glowTexture();
    this.towerHeads = [];
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + (k * Math.PI) / 2;
      const r = 104, H = 52;
      const tower = new THREE.Group();
      tower.position.set(Math.sin(a) * r, 0, Math.cos(a) * r);
      tower.rotation.y = a + Math.PI;
      const legs = [];
      for (const [lx, lz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const bottom = new THREE.Vector3(lx * 2.4, 0, lz * 2.4), top = new THREE.Vector3(lx * 0.7, H, lz * 0.7);
        legs.push([bottom, top]);
        tower.add(strut(bottom, top, 0.22, steel));
      }
      // cross bracing every few metres
      for (let y = 4; y < H - 2; y += 4.5) {
        const u0 = y / H, u1 = Math.min(1, (y + 4.5) / H);
        for (let l = 0; l < 4; l++) {
          const A = legs[l], B = legs[(l + 1) % 4];
          const p0 = A[0].clone().lerp(A[1], u0), p1 = B[0].clone().lerp(B[1], u1);
          tower.add(strut(p0, p1, 0.07, steel));
        }
      }
      const head = new THREE.Group();
      head.position.set(0, H + 1, 0);
      head.rotation.x = 0.35;
      head.add(new THREE.Mesh(new THREE.BoxGeometry(11, 6.5, 0.8), steel));
      for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) {
        const l = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.5, 0.25), this.lampMat);
        l.position.set(-4.2 + i * 2.1, -2 + j * 2, 0.5);
        head.add(l);
      }
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: '#fff6d8', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
      glow.scale.set(34, 22, 1);
      glow.position.set(0, 0, 2);
      head.add(glow);
      this.glows.push(glow);
      tower.add(head);
      mergeByMaterial(tower);
      this.scene.add(tower);
      this.towerHeads.push(head);
    }
    this.hemi = hemi;
    this.rim = rim;
    this.buildDugouts();
    this.buildPavilion();
    this.buildSpider();
    this.buildCameramen();
  }

  /** spider-cam: a camera pod on four cables from the light towers, drifting over the ground */
  buildSpider() {
    const pod = new THREE.Group();
    const dark = new THREE.MeshStandardMaterial({ color: '#202630', metalness: 0.4, roughness: 0.5 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.6, 1.1), dark);
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.5, 10), new THREE.MeshStandardMaterial({ color: '#0b0d12', metalness: 0.8, roughness: 0.2 }));
    lens.rotation.x = Math.PI / 2; lens.position.set(0, -0.45, 0.3);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.35, 12, 8), dark); ball.position.y = -0.45;
    pod.add(body, ball, lens);
    this.scene.add(pod);
    const cableMat = new THREE.LineBasicMaterial({ color: '#2b2f36', transparent: true, opacity: 0.55 });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(8 * 3), 3));
    const cables = new THREE.LineSegments(g, cableMat);
    cables.frustumCulled = false;
    this.scene.add(cables);
    this.spider = { pod, cables, t: Math.random() * 100, pos: new THREE.Vector3(0, 24, 0) };
    this.towerTops = this.towerHeads.map((h) => { const v = new THREE.Vector3(); h.getWorldPosition(v); v.y += 3; return v; });
  }

  updateSpider(dt) {
    const sp = this.spider;
    sp.t += dt * 0.05;
    // lazy figure-of-eight over the square, higher when far from the pitch
    sp.pos.set(Math.sin(sp.t * 1.3) * 28, 22 + Math.sin(sp.t * 0.7) * 4, Math.sin(sp.t * 2.1) * 20 - 6);
    sp.pod.position.copy(sp.pos);
    const a = sp.cables.geometry.attributes.position;
    this.towerTops.forEach((t, i) => { a.setXYZ(i * 2, t.x, t.y, t.z); a.setXYZ(i * 2 + 1, sp.pos.x, sp.pos.y + 0.3, sp.pos.z); });
    a.needsUpdate = true;
  }

  /** TV cameramen on their platforms behind each sight-screen and at square leg */
  buildCameramen() {
    const metal = new THREE.MeshStandardMaterial({ color: '#30363f', metalness: 0.5, roughness: 0.5 });
    const shirt = new THREE.MeshStandardMaterial({ color: '#1b1f27' });
    const skin = new THREE.MeshStandardMaterial({ color: '#b07650' });
    for (const [x, z, face] of [[3.5, -(BOUNDARY_R + 2.2), 0], [-(BOUNDARY_R + 2.2), 12, Math.PI / 2], [-3.5, BOUNDARY_R + 2.2, Math.PI]]) {
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      g.rotation.y = face;
      const deck = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.4, 1.6), metal); deck.position.y = 0.2;
      const tripod = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.25, 1.4, 6), metal); tripod.position.set(0, 1.1, 0.2);
      const cam = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.9), metal); cam.position.set(0, 1.9, 0.3);
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.6, 10), metal); lens.rotation.x = Math.PI / 2; lens.position.set(0, 1.9, 0.95);
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.65, 0.3), shirt); body.position.set(0, 1.55, -0.35);
      const legs = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.75, 0.25), shirt); legs.position.set(0, 0.8, -0.35);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), skin); head.position.set(0, 2.0, -0.3);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 4, 0, Math.PI * 2, 0, 1.2), shirt); cap.position.set(0, 2.02, -0.3);
      const phones = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.025, 6, 12, Math.PI), metal); phones.position.set(0, 2.02, -0.3);
      g.add(deck, tripod, cam, lens, body, legs, head, cap, phones);
      this.scene.add(g);
    }
  }

  buildDugouts() {
    // a dugout each side of the pavilion end: shelter, bench and the waiting team
    const shell = new THREE.MeshStandardMaterial({ color: '#2a3140', roughness: 0.7 });
    const glass = new THREE.MeshStandardMaterial({ color: '#9fc6e8', roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.45 });
    this.dugouts = [];
    for (const [a, side] of [[-Math.PI / 2 - 0.22, 0], [-Math.PI / 2 + 0.22, 1]]) {
      const g = new THREE.Group();
      const r = BOUNDARY_R + 5.2;
      g.position.set(Math.sin(a) * r, 0, Math.cos(a) * r);
      g.rotation.y = a + Math.PI;
      const back = new THREE.Mesh(new THREE.BoxGeometry(9, 2.6, 0.3), shell); back.position.set(0, 1.3, -1.3);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(9.4, 0.12, 2.8), glass); roof.position.set(0, 2.55, 0); roof.rotation.x = 0.08;
      const s1 = new THREE.Mesh(new THREE.BoxGeometry(0.15, 2.5, 2.6), shell); s1.position.set(-4.6, 1.25, 0);
      const s2 = s1.clone(); s2.position.x = 4.6;
      const bench = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.45, 0.5), new THREE.MeshStandardMaterial({ color: '#5b6474' })); bench.position.set(0, 0.22, -0.8);
      g.add(back, roof, s1, s2, bench);
      this.scene.add(g);
      this.dugouts.push({ g, side, players: null });
    }
    this.dugoutPos = this.dugouts.map((d) => d.g.position.clone());
  }

  /** seated squad members in the dugouts, in their team colours */
  dressDugouts(home, away) {
    for (const d of this.dugouts) {
      if (d.players) { d.g.remove(d.players); d.players.geometry.dispose(); }
      const shirt = new THREE.Color(d.side ? away : home);
      const parts = [];
      for (let i = 0; i < 6; i++) {
        const x = -3.3 + i * 1.3 + (Math.random() - 0.5) * 0.2;
        const skin = new THREE.Color(['#8d5a3b', '#c58c5c', '#e0ac7e', '#6b4429'][i % 4]);
        parts.push(colored(new THREE.BoxGeometry(0.44, 0.55, 0.28).translate(x, 0.78, -0.82), shirt));
        parts.push(colored(new THREE.BoxGeometry(0.4, 0.14, 0.45).translate(x, 0.5, -0.6), new THREE.Color('#e8e8e8')));
        parts.push(colored(new THREE.BoxGeometry(0.36, 0.45, 0.14).translate(x, 0.24, -0.38), new THREE.Color('#e8e8e8')));
        parts.push(colored(new THREE.SphereGeometry(0.13, 7, 5).translate(x, 1.2, -0.82), skin));
        parts.push(colored(new THREE.SphereGeometry(0.14, 7, 3, 0, Math.PI * 2, 0, 1.3).translate(x, 1.22, -0.83), shirt.clone().multiplyScalar(0.6)));
      }
      const geo = mergeGeometries(parts, false);
      for (const p of parts) p.dispose();
      d.players = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
      d.g.add(d.players);
    }
  }

  buildPavilion() {
    // the old pavilion on the skyline behind the dugouts, with a clock tower
    const brick = new THREE.MeshStandardMaterial({ map: pavilionTexture(), roughness: 0.85 });
    const roofMat = new THREE.MeshStandardMaterial({ color: '#7a2f24', roughness: 0.7 });
    const trim = new THREE.MeshStandardMaterial({ color: '#efe9da', roughness: 0.6 });
    const g = new THREE.Group();
    const a = -Math.PI / 2, r = 112;
    g.position.set(Math.sin(a) * r, 0, Math.cos(a) * r);
    g.rotation.y = a + Math.PI;
    const body = new THREE.Mesh(new THREE.BoxGeometry(46, 30, 14), brick); body.position.y = 15;
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 10, 8, 4, 1), roofMat);
    roof.rotation.y = Math.PI / 4; roof.scale.set(3.3, 1, 1); roof.position.y = 34;
    const tower = new THREE.Mesh(new THREE.BoxGeometry(6, 14, 6), trim); tower.position.set(0, 37, 3);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(4.6, 6, 4), roofMat); cap.position.set(0, 47, 3); cap.rotation.y = Math.PI / 4;
    const clock = new THREE.Mesh(new THREE.CircleGeometry(2.1, 24), new THREE.MeshStandardMaterial({ map: clockTexture(), emissive: '#fffbe6', emissiveIntensity: 0.15 }));
    clock.position.set(0, 39, 6.05);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(3, 1.8), new THREE.MeshStandardMaterial({ color: '#ffd23f', side: THREE.DoubleSide })); flag.position.set(1.6, 52.5, 3);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 6, 5), trim); pole.position.set(0, 51, 3);
    g.add(body, roof, tower, cap, clock, flag, pole);
    this.scene.add(g);
    this.pavFlag = flag;
  }

  /** time of day: 'day' or 'night' (floodlights on, dark sky with stars) */
  setTime(mode) {
    const night = mode === 'night';
    this.night = night;
    const u = this.skyMat.uniforms;
    u.top.value.set(night ? '#03050c' : '#2f6fc4');
    u.mid.value.set(night ? '#0b1430' : '#8fc0ef');
    u.bottom.value.set(night ? '#27304d' : '#e7f1fb');
    u.stars.value = night ? 1 : 0;
    this.scene.fog.color.set(night ? '#0d1328' : '#d7e6f4');
    this.hemi.color.set(night ? '#b9c8ff' : '#e4f0ff');
    this.hemi.groundColor.set(night ? '#1d2b18' : '#3d5a2a');
    this.hemi.intensity = night ? 0.55 : 1.15;
    // at night the key light is the floodlights: cooler, from high above the ground
    this.sun.color.set(night ? '#f2f6ff' : '#fff3dc');
    this.sun.intensity = night ? 2.6 : 2.4;
    this.sun.position.set(night ? -20 : 30, night ? 85 : 70, night ? -25 : -35);
    this.rim.intensity = night ? 1.3 : 0.9;
    this.lampMat.emissiveIntensity = night ? 3.2 : 0.4;
    for (const gl of this.glows) gl.material.opacity = night ? 0.95 : 0;
    this.crowdFx.uniforms.uNight.value = night ? 1 : 0;
  }

  celebrate(intensity = 1, duration = 3) {
    this.crowdFx.celebrate(intensity, duration);
    this.quietT = 0;
  }

  setTeams(home, away) { this.crowdFx.setTeams(home, away); this.dressDugouts(home, away); }

  /** boundary boards flash FOUR / SIX / WICKET for a moment */
  flashBoards(kind, secs = 3) {
    if (!this.flashMats[kind]) return;
    this.flashKind = kind;
    this.flashT = secs;
  }

  updateBoards(dt) {
    if (this.flashT > 0) {
      this.flashT -= dt;
      const on = Math.floor(this.flashT * 4) % 2 === 0;
      for (let i = 0; i < this.boards.length; i++) this.boards[i].material = on || i % 2 ? this.flashMats[this.flashKind] : this.adMats[(i + this.adShift) % this.adMats.length];
      if (this.flashT <= 0) this.adT = 0;
      return;
    }
    this.adT -= dt;
    if (this.adT <= 0) {
      // the LED ring rolls on to the next set of adverts
      this.adT = 7;
      this.adShift = (this.adShift + 1) % this.adMats.length;
      for (let i = 0; i < this.boards.length; i++) this.boards[i].material = this.adMats[(i + this.adShift) % this.adMats.length];
    }
  }

  update(dt) {
    this.t += dt;
    if (!this.freezeStumps) {
      this.strikerStumps.update(dt);
      this.bowlerStumps.update(dt);
    }
    this.quietT = (this.quietT || 0) + dt;
    this.crowdFx.update(dt, this.quietT > 12);
    this.updateBoards(dt);
    if (this.spider) this.updateSpider(dt);
  }
}
