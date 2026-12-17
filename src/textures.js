import * as THREE from 'three';
import { INNER_R, STUMPS_Z } from './constants.js';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function speckle(ctx, w, h, n, colors, size = 2) {
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = colors[(Math.random() * colors.length) | 0];
    ctx.fillRect(Math.random() * w, Math.random() * h, size, size);
  }
}

/** Ground texture covering a 160m x 160m square centred on the pitch. */
export function makeFieldTexture(lowSpec) {
  const S = lowSpec ? 1024 : 2048, M = 160, ppm = S / M;
  const [c, ctx] = canvas(S, S);
  const X = (x) => (x + M / 2) * ppm;
  const Z = (z) => (z + M / 2) * ppm;

  ctx.fillStyle = '#3d8a37';
  ctx.fillRect(0, 0, S, S);
  // mowing stripes (parallel to pitch)
  const stripe = 6;
  for (let x = -M / 2, i = 0; x < M / 2; x += stripe, i++) {
    ctx.fillStyle = i % 2 ? '#3f9139' : '#367f31';
    ctx.fillRect(X(x), 0, stripe * ppm, S);
  }
  // cross stripes (faint)
  ctx.globalAlpha = 0.18;
  for (let z = -M / 2, i = 0; z < M / 2; z += stripe * 2, i++) {
    ctx.fillStyle = i % 2 ? '#4a9c43' : '#2f7029';
    ctx.fillRect(0, Z(z), S, stripe * 2 * ppm);
  }
  ctx.globalAlpha = 0.35;
  speckle(ctx, S, S, S * 60, ['#2c6a27', '#4ea347', '#34772f', '#5aae51'], lowSpec ? 1 : 2);
  ctx.globalAlpha = 1;

  // worn square around the pitch
  const grd = ctx.createRadialGradient(X(0), Z(0), 0, X(0), Z(0), 16 * ppm);
  grd.addColorStop(0, 'rgba(120,140,70,0.45)');
  grd.addColorStop(1, 'rgba(120,140,70,0)');
  ctx.fillStyle = grd;
  ctx.fillRect(X(-16), Z(-16), 32 * ppm, 32 * ppm);

  // bowlers' run-ups worn into the turf at both ends, and scuffed footholds by the creases
  for (const dir of [1, -1]) {
    const z0 = dir * 12.2, z1 = dir * 30;
    const g = ctx.createLinearGradient(0, Z(z0), 0, Z(z1));
    g.addColorStop(0, 'rgba(150,130,80,0.42)');
    g.addColorStop(1, 'rgba(150,130,80,0)');
    ctx.fillStyle = g;
    for (const x of [0.55, -0.75]) ctx.fillRect(X(x - 0.55), Math.min(Z(z0), Z(z1)), 1.1 * ppm, Math.abs(Z(z1) - Z(z0)));
  }
  ctx.globalAlpha = 0.35;
  for (const dir of [1, -1]) {
    for (let i = 0; i < 1300; i++) {
      ctx.fillStyle = i % 2 ? '#7d6a45' : '#8c7a52';
      ctx.fillRect(X((Math.random() - 0.5) * 3.2), Z(dir * (8.9 + Math.random() * 3.6)), 2, 2);
    }
  }
  ctx.globalAlpha = 1;

  // 30-yard circle (two semicircles joined by straight lines), dashed
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = Math.max(2, 0.18 * ppm);
  ctx.setLineDash([1.2 * ppm, 1.0 * ppm]);
  ctx.beginPath();
  ctx.arc(X(0), Z(STUMPS_Z), INNER_R * ppm, 0, Math.PI, false);
  ctx.lineTo(X(-INNER_R), Z(-STUMPS_Z));
  ctx.arc(X(0), Z(-STUMPS_Z), INNER_R * ppm, Math.PI, Math.PI * 2, false);
  ctx.closePath();
  ctx.stroke();
  ctx.setLineDash([]);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Pitch strip: 3.05m wide, 24m long. */
export function makePitchTexture() {
  const W = 3.05, L = 24, cw = 256, ch = 2048;
  const [c, ctx] = canvas(cw, ch);
  const px = cw / W, pz = ch / L;
  const X = (x) => (x + W / 2) * px;
  const Z = (z) => (z + L / 2) * pz;

  const g = ctx.createLinearGradient(0, 0, cw, 0);
  g.addColorStop(0, '#b7a46c');
  g.addColorStop(0.5, '#cdb985');
  g.addColorStop(1, '#b7a46c');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, cw, ch);
  ctx.globalAlpha = 0.5;
  speckle(ctx, cw, ch, 26000, ['#a8935c', '#d8c693', '#9c8a55', '#b9b07a', '#8f9a5a'], 2);
  // cracks
  ctx.strokeStyle = 'rgba(90,70,40,0.35)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 120; i++) {
    let x = Math.random() * cw, y = Math.random() * ch;
    ctx.beginPath(); ctx.moveTo(x, y);
    for (let k = 0; k < 4; k++) { x += (Math.random() - 0.5) * 18; y += (Math.random() - 0.5) * 18; ctx.lineTo(x, y); }
    ctx.stroke();
  }
  // worn footmarks near each crease
  for (const s of [1, -1]) {
    const rg = ctx.createRadialGradient(X(0.35), Z(s * 9.4), 2, X(0.35), Z(s * 9.4), 1.1 * px);
    rg.addColorStop(0, 'rgba(120,95,55,0.55)');
    rg.addColorStop(1, 'rgba(120,95,55,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, Z(s * 9.4) - 1.2 * pz, cw, 2.4 * pz);
  }
  ctx.globalAlpha = 1;

  // creases
  ctx.fillStyle = '#ffffff';
  const lw = 0.05;
  for (const s of [1, -1]) {
    const pop = s * 8.84, bowl = s * STUMPS_Z;
    ctx.fillRect(0, Z(pop) - (lw * pz) / 2, cw, lw * pz);                       // popping crease
    ctx.fillRect(X(-1.32), Z(bowl) - (lw * pz) / 2, 2.64 * px, lw * pz);       // bowling crease
    for (const rx of [-1.32, 1.32]) {                                          // return creases
      const z0 = Math.min(pop, s * 11.5), z1 = Math.max(pop, s * 11.5);
      ctx.fillRect(X(rx) - (lw * px) / 2, Z(z0), lw * px, (z1 - z0) * pz);
    }
    for (const wx of [-0.89, 0.89]) {                                          // wide guides
      const z0 = s > 0 ? pop - 0.6 : pop, z1 = s > 0 ? pop : pop + 0.6;
      ctx.fillRect(X(wx) - (lw * px) / 2, Z(z0), lw * px, (z1 - z0) * pz);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

const AD_TEXTS = [
  ['WILLOW STRIKE', '#0f2a6b', '#ffd23f'],
  ['HOWZAT!', '#b3121f', '#ffffff'],
  ['PLAY FAIR', '#0b7a4b', '#ffffff'],
  ['SIXER ZONE', '#ff7a00', '#10131c'],
  ['GO GREEN', '#1d9e4a', '#f4fff0'],
  ['CRICKET FOR ALL', '#5a1d9e', '#ffe14d'],
  ['GULLY TO GLORY', '#10131c', '#3ff0ff'],
  ['HYDRATE!', '#0aa5d8', '#ffffff'],
];

export function makeAdTextures() {
  return AD_TEXTS.map(([text, bg, fg]) => {
    const [c, ctx] = canvas(1024, 128);
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, bg);
    g.addColorStop(1, shade(bg, -30));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1024, 128);
    ctx.fillStyle = fg;
    ctx.font = '900 78px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 512, 68);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  });
}

export function makeBallTexture() {
  const [c, ctx] = canvas(256, 128);
  ctx.fillStyle = '#f4f1ea';
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#c9c2b0';
  ctx.fillRect(0, 60, 256, 8);
  ctx.fillStyle = '#9b1c1c';
  for (let x = 0; x < 256; x += 6) { ctx.fillRect(x, 56, 3, 3); ctx.fillRect(x + 3, 69, 3, 3); }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, (n >> 16) + amt));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amt));
  const b = Math.max(0, Math.min(255, (n & 255) + amt));
  return '#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0');
}

/** fine grass detail, tiled many times over the field so close-ups don't look like a flat colour */
export function makeGrassDetail() {
  const [c, ctx] = canvas(256, 256);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 5000; i++) {
    const v = 90 + Math.random() * 90;
    ctx.strokeStyle = `rgb(${v},${v},${v})`;
    const x = Math.random() * 256, y = Math.random() * 256, l = 2 + Math.random() * 5;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + (Math.random() - 0.5) * 2, y - l); ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
