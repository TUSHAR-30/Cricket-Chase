import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { smooth, wrapAngle, clamp } from './utils.js';

const JOINTS = ['hips', 'spine', 'neck', 'shL', 'elL', 'shR', 'elR', 'hipL', 'knL', 'hipR', 'knR'];

// one shared vertex-coloured material for all merged body parts
const BODY_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.02 });

// ------------------------------------------------------------------ base geometries
// LOW: while it is set, everything is built as the low-detail copy each character also carries (shown
// when it is small on screen): fewer segments round every curve, and the tiny details left out
let LOW = false;
const lo = (n, min, k = 0.5) => (LOW ? Math.max(min, Math.ceil(n * k)) : n);
const G = {
  ball: (r, w = 14, h = 10) => new THREE.SphereGeometry(r, lo(w, 6), lo(h, 4)),
  cap: (r, l, s = 10) => new THREE.CapsuleGeometry(r, l, LOW ? 1 : 4, lo(s, 5, 0.6)),
  box: (x, y, z) => new THREE.BoxGeometry(x, y, z),
  cyl: (a, b, h, s = 12) => new THREE.CylinderGeometry(a, b, h, lo(s, 6)),
  torus: (r, t, arc = Math.PI * 2) => new THREE.TorusGeometry(r, t, LOW ? 3 : 5, lo(16, 8), arc),
  dome: (r, cut) => new THREE.SphereGeometry(r, lo(16, 8), lo(10, 5), 0, Math.PI * 2, 0, cut),
  // a box with rounded edges (indexed, like the others, so it merges with them)
  rbox: (x, y, z, seg, r) => { let g = new RoundedBoxGeometry(x, y, z, LOW ? 1 : seg, r); g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = mergeVertices(g, 1e-6); g.computeVertexNormals(); return g; },
};

const _foot = new THREE.Vector3();
// bat-local points: the top hand's grip and the middle of the hitting area (front face)
const TOP_GRIP = new THREE.Vector3(0, 0.0, 0);
// a batter's hand relative to the bat (same for both hands): hand x = bat z (face), hand y = -bat x,
// hand z = -bat y (thumbs point down the handle towards the blade)
const HAND_IN_BAT = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
  new THREE.Vector3(0, 0, 1), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, -1, 0)));
const BAT_IN_HAND = HAND_IN_BAT.clone().invert();
// bat carried in one hand (running, celebrating): the wrist turns the blade down along the forearm
const WRIST_CARRY = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.95, 0, 0));
// clips that want the blade straight on along the arm: leaning on the bat (toe on the turf),
// holding it up to the crowd
const WRIST_BY_CLIP = {
  leanBat: new THREE.Quaternion().setFromEuler(new THREE.Euler(1.5, 0, 0)),
  raiseBat: new THREE.Quaternion().setFromEuler(new THREE.Euler(1.45, 0, 0)),
};
// the top hand's grip point (handle centre) in its own hand space
const GRIP_L = new THREE.Vector3(-0.016, -0.074, 0);
const SWEET = new THREE.Vector3(0, -0.56, 0.025);
// a ball held in the right hand (hand space: the palm is +x), cradled by the curled fingers
export const BALL_IN_HAND = new THREE.Vector3(0.042, -0.12, 0.006);
const POLE = new THREE.Vector3(0.45, -1, 0.55).normalize();
const TWO_HANDED = new Set(['stance', 'stanceLift', 'shuffle', 'drive', 'pull', 'cut', 'defend', 'leave', 'sweep', 'upperCut', 'scoop', 'flick', 'coverDrive']);
const _T = new THREE.Vector3(), _D = new THREE.Vector3(), _W = new THREE.Vector3(), _U = new THREE.Vector3();
const _E = new THREE.Vector3(), _F = new THREE.Vector3(), _X = new THREE.Vector3(), _Y = new THREE.Vector3();
const _Z = new THREE.Vector3(), _P = new THREE.Vector3(), _S2 = new THREE.Vector3(), _M = new THREE.Matrix4();
const _PL = new THREE.Vector3(), _PR = new THREE.Vector3();
const _Q1 = new THREE.Quaternion(), _Q2 = new THREE.Quaternion(), _QB = new THREE.Quaternion(), _QH = new THREE.Quaternion();
const _QI = new THREE.Quaternion();
// body-overlap check (keepBatClear): scratch values, the legs (hip, knee, ankle) and points on the bat
const _PUSH = new THREE.Vector3(), _N = new THREE.Vector3(), _HC = new THREE.Vector3(), _MS = new THREE.Matrix4(), _MH = new THREE.Matrix4();
const _QS = new THREE.Quaternion(), _QP = new THREE.Quaternion();
const LEG = { L: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], R: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] };
const PART_D = Array(10).fill(0), PART_V = PART_D.map(() => new THREE.Vector3());
const _ROT = new THREE.Vector3(), _G = new THREE.Vector3(), _V = new THREE.Vector3();
const BAT_PTS = [];
for (let k = 0; k <= 12; k++) {
  const y = 0.05 - (0.83 * k) / 12;
  if (y > -0.22) BAT_PTS.push([0, y, 0]);
  else for (const x of [-0.048, 0, 0.048]) BAT_PTS.push([x, y, x ? 0.005 : -0.012]);
}
// heel and toe of the shoe sole, in knee-joint space
const SOLE_Y = -0.473, SOLE_Z = [-0.085, 0.175];
// other parts that can touch the ground (joint, local point, radius): pelvis, chest, head, shoulders, knees, arms
const BODY_PTS = [
  ['hips', 0, 0, 0, 0.14], ['spine', 0, 0.16, 0, 0.14], ['spine', 0, 0.34, 0, 0.15], ['neck', 0, 0.14, 0, 0.12],
  ['spine', 0.2, 0.44, 0, 0.07], ['spine', -0.2, 0.44, 0, 0.07], ['knL', 0, 0, 0.06, 0.06], ['knR', 0, 0, 0.06, 0.06],
  ['elL', 0, 0, 0, 0.05], ['elR', 0, 0, 0, 0.05], ['handL', 0, 0, 0, 0.05], ['handR', 0, 0, 0, 0.05],
];
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
/** transform a fresh geometry and paint it a flat vertex colour */
function piece(geo, color, p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1]) {
  _e.set(r[0], r[1], r[2]);
  _q.setFromEuler(_e);
  _m.compose(_p.set(p[0], p[1], p[2]), _q, _s.set(s[0], s[1], s[2]));
  geo.applyMatrix4(_m);
  _c.set(color);
  const n = geo.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

// ------------------------------------------------------------------ bare hands
const _hq = new THREE.Quaternion(), _he = new THREE.Euler(), _hd = new THREE.Vector3(), _hu = new THREE.Vector3(0, 1, 0);
/** a capsule from a to b (hand space) */
function seg(a, b, r, color) {
  _hd.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = _hd.length();
  _hq.setFromUnitVectors(_hu, _hd.normalize());
  _he.setFromQuaternion(_hq);
  return piece(G.cap(r, Math.max(0.001, len), 6), color, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], [_he.x, _he.y, _he.z]);
}
/** the body of the hand: a rounded slab, narrower at the wrist (+y) than across the knuckles, domed on the back */
function handBlock(t, h, w) {
  const g = G.rbox(t, h, w, 3, Math.min(t * 0.48, 0.0145));
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = 0.5 - p.getY(i) / h; // 0 at the wrist, 1 at the knuckles
    const z = p.getZ(i) / (w / 2);
    p.setZ(i, p.getZ(i) * (0.8 + 0.2 * u));
    p.setX(i, p.getX(i) * (1 + 0.25 * (1 - z * z)));
  }
  g.computeVertexNormals();
  return g;
}
/**
 * A hand at rest (or round a ball): a palm about 10 cm long and 8.5 cm across; four fingers side by
 * side, touching, each in three tapering sections (proximal, middle, tip: about 45/30/25% of its
 * length; the middle finger longest, the little finger shortest), bending a little more at each
 * joint towards the palm; fingernails on the tips so it reads where each finger ends; the thumb
 * from the heel of the palm on its own fleshy mound. One skin tone all over (a palm is barely lighter
 * than the back of the hand). Hand space: -y towards the fingers, +z thumb side, back of the hand
 * towards sx. glove: the same hand in a white padded batting glove.
 */
function bareHand(sx, skin, { curl = 1.15, glove = false, accent = '#ffd23f', point = false } = {}) {
  const body = glove ? '#f4f4f2' : skin;
  const palmC = glove ? '#e9e6df' : '#' + new THREE.Color(skin).lerp(new THREE.Color('#f0cdb4'), 0.08).getHexString();
  const nail = '#' + new THREE.Color(skin).lerp(new THREE.Color('#f3d9cf'), 0.45).getHexString();
  const k = glove ? 1.3 : 1;
  const out = [
    piece(G.ball(0.029, 10, 8), body, [0, -0.014, 0], [0, 0, 0], [0.85 * (glove ? 1.2 : 1), 1.0, 1.05 * (glove ? 1.15 : 1)]), // wrist
    // the hand itself: a flat, rounded block (back of the hand outward, palm a shade lighter inside)
    piece(handBlock(0.03 * k, 0.086, 0.08), body, [sx * 0.003, -0.06, 0.0], [0, 0, -sx * 0.06]),
    piece(handBlock(0.02 * k, 0.07, 0.07), palmC, [-sx * 0.006, -0.062, -0.001], [0, 0, -sx * 0.06]),
    piece(G.ball(0.02, 10, 8), palmC, [-sx * 0.01, -0.048, 0.022], [0, 0, 0], [0.8 * k, 1.5, 1]), // mound of the thumb
  ];
  if (glove) out.push(piece(G.box(0.006, 0.012, 0.066), accent, [sx * 0.019, -0.084, 0.0])); // band over the knuckles
  // [z across the knuckles, length, radius]
  const fingers = [[0.0265, 0.073, 0.0101], [0.0085, 0.08, 0.0104], [-0.0095, 0.075, 0.0099], [-0.0262, 0.06, 0.0089]];
  // point: the index finger held out straight, the other three folded into the palm (an umpire's "out")
  const bendsOf = (fi) => [0.32, 0.55, 0.38].map((b) => b * (point ? (fi === 0 ? 0.08 : 2.5) : curl));
  fingers.forEach(([z, L, r], fi) => {
    const bends = bendsOf(fi);
    r *= k;
    let p = [sx * 0.003, -0.1, z * (glove ? 1.08 : 1)], th = 0;
    const fan = (z - 0.0) * 0.25;
    [0.45, 0.3, 0.25].forEach((f, j) => {
      th += bends[j];
      const l = L * f;
      const q = [p[0] - sx * Math.sin(th) * l, p[1] - Math.cos(th) * l, p[2] + fan * l];
      const col = glove && j === 1 ? '#e8e8e5' : body; // a padded glove shows its sections
      out.push(seg(p, q, r * (1 - j * 0.08), col));
      if (j === 2 && !glove && !LOW) {
        // fingernail on the back of the tip
        const m = [p[0] + (q[0] - p[0]) * 0.6 + sx * Math.cos(th) * r * 0.62, p[1] + (q[1] - p[1]) * 0.6 - Math.sin(th) * r * 0.62, p[2] + (q[2] - p[2]) * 0.6];
        out.push(piece(G.ball(r * 0.62, 8, 6), nail, m, [0, 0, -sx * th], [0.35, 1.2, 0.95]));
      }
      p = q;
    });
    if (fi === 0) out.push(piece(G.ball(r * 1.05, 8, 6), body, [sx * 0.006, -0.1, z])); // knuckle
  });
  for (const [z] of fingers.slice(1)) out.push(piece(G.ball(0.0098 * k, 8, 6), body, [sx * 0.006, -0.1, z]));
  // thumb: base on its mound, then two sections out and forward, tip curling in towards the index
  const tc = point ? 1.9 : 0.6 + 0.4 * curl; // pointing: the thumb folded in over the curled fingers
  const t0 = [-sx * 0.006, -0.036, 0.03], t1 = [-sx * 0.013, -0.067, 0.043], t2 = [-sx * (0.015 + 0.01 * tc), -0.088, 0.041 - 0.003 * tc], t3 = [-sx * (0.017 + 0.016 * tc), -0.104, 0.036 - 0.008 * tc];
  out.push(seg(t0, t1, 0.0125 * k, body), seg(t1, t2, 0.0112 * k, body), seg(t2, t3, 0.0098 * k, body));
  if (!glove && !LOW) out.push(piece(G.ball(0.0062, 8, 6), nail, [t2[0] * 0.3 + t3[0] * 0.7 + sx * 0.003, t2[1] * 0.3 + t3[1] * 0.7, t2[2] * 0.3 + t3[2] * 0.7 + 0.005], [0, 0, 0], [0.9, 1.2, 0.4]));
  return out;
}

// ------------------------------------------------------------------ gripping hands, gloves, shoes
// A batter's hands are fists closed round the bat handle. In hand space the handle runs along z
// (thumb side +z, towards the blade) through GRIP_C on the palm side; the fingers wrap it from the
// knuckles round underneath to the palm, the thumb comes round the other way to meet them.
const GRIP_C = [0.016, -0.074]; // handle centre (x is mirrored by side: palm side is -sx)
const HANDLE_R = 0.018;
/** a fist round the handle; glove: padded batting glove, else a bare hand */
function gripHand(sx, { glove, skin, white = '#f7f7f5', palm = '#e6dcc8', accent = '#ffd23f' }) {
  const cx = -sx * GRIP_C[0], cy = GRIP_C[1];
  const rf = glove ? 0.0128 : 0.0098, R = HANDLE_R + rf;
  const body = glove ? white : skin;
  const inner = glove ? palm : '#' + new THREE.Color(skin).lerp(new THREE.Color('#f0cdb4'), 0.08).getHexString();
  const nail = '#' + new THREE.Color(skin).lerp(new THREE.Color('#f3d9cf'), 0.45).getHexString();
  const P = (phi, z, rr = R) => [cx + sx * rr * Math.cos(phi), cy - rr * Math.sin(phi), z];
  const out = [];
  // back of the hand (outside of the handle) and the palm (inside), wrist to knuckles
  // one volume from the back of the hand to the heel of the palm against the handle (the palm itself
  // is hidden by the handle in a real grip), with a lighter strip where the palm meets the handle
  out.push(piece(G.ball(0.05, 12, 10), body, [cx + sx * R * 0.55, -0.038, -0.002], [0, 0, 0], [glove ? 0.6 : 0.52, 0.84, glove ? 1.02 : 0.9]));
  out.push(piece(G.ball(0.03, 10, 8), inner, [cx - sx * R * 0.2, -0.03, 0.004], [0, 0, 0], [0.4, 0.75, 1.3]));
  if (glove) {
    // padded side bar and a coloured band over the knuckles (the gauntlet is on the forearm)
    out.push(piece(G.ball(0.03, 10, 8), white, [0, -0.008, 0], [0, 0, 0], [1.25, 0.8, 1.35])); // wrist of the glove
    out.push(piece(G.cap(0.011, 0.075, 6), '#e9e9e6', [cx + sx * (R + 0.006), -0.04, -0.047]));
    out.push(piece(G.box(0.012, 0.014, 0.1), accent, [cx + sx * (R + 0.011), cy + 0.012, -0.002]));
  } else {
    out.push(piece(G.ball(0.031, 10, 8), skin, [0, -0.01, 0], [0, 0, 0], [0.85, 1.0, 1.05]));
  }
  // fingers: little finger at the handle-top end (-z), index next to the thumb (+z); three sections
  // each, curling from the knuckles round under the handle to the palm
  const step = rf * 2.02, zs = [-1.5, -0.5, 0.5, 1.5].map((k) => k * step);
  zs.forEach((z, i) => {
    const phis = i === 0 ? [-0.12, 1.1, 2.1, 2.85] : [-0.12, 1.25, 2.4, 3.25];
    const r = i === 0 ? rf * 0.9 : rf;
    for (let k = 0; k < 3; k++) {
      const col = glove && k === 1 ? '#efefec' : body; // the padded stalls show their sections
      out.push(seg(P(phis[k], z), P(phis[k + 1], z), r * (1 - k * 0.07), col));
    }
    if (!glove && !LOW) {
      // fingernail on the back of the fingertip, so each finger visibly ends
      const ph = phis[2] * 0.35 + phis[3] * 0.65, rr = r * 0.86;
      out.push(piece(G.ball(rr * 0.62, 8, 6), nail, P(ph, z, R + rr * 0.6), [0, 0, -sx * ph], [0.35, 1.25, 0.95]));
    } else if (!LOW) {
      // a knuckle pad on each finger stall
      out.push(piece(G.ball(r * 1.04, 8, 6), white, P(-0.05, z, R + 0.001)));
    }
  });
  // thumb: from the base of the palm round the inside of the handle, its tip meeting the index finger
  const tz = zs[3] + rf * 1.7;
  const t0 = [cx - sx * (R + 0.012), -0.03, tz - 0.012], t1 = P(Math.PI * 0.98, tz, R + 0.002), t2 = P(Math.PI * 0.62, tz, R);
  out.push(seg(t0, t1, glove ? 0.0145 : 0.0112, body), seg(t1, t2, glove ? 0.013 : 0.01, body));
  return out;
}

/**
 * Wicket-keeping glove: a cupped mitt. Four thick finger stalls side by side (white backs, dark
 * rubber faces), a thumb set wide on the thumb side joined to the index by webbing, a broad padded
 * back and a flared gauntlet.
 */
function keeperGlove(sx, gear) {
  const white = '#f4f4f2', rubber = '#2b313b';
  const out = [
    piece(G.cyl(0.062, 0.055, 0.09, 14), white, [0, 0.028, 0]),
    piece(G.cyl(0.064, 0.064, 0.026, 14), gear, [0, 0.04, 0]),
    piece(G.ball(0.07, 14, 10), white, [sx * 0.006, -0.06, 0.002], [0, 0, 0], [0.5, 1.0, 1.0]), // padded back
    piece(G.ball(0.066, 14, 10), rubber, [-sx * 0.01, -0.062, 0.002], [0, 0, 0], [0.4, 0.98, 0.96]), // rubber palm
  ];
  const rf = 0.0168, zs = [-1.5, -0.5, 0.5, 1.5].map((k) => k * rf * 1.78); // stalls joined side by side
  const len = [0.1, 0.118, 0.112, 0.096];
  zs.forEach((z, i) => {
    const k0 = [sx * 0.004, -0.112, z];
    const L = len[i], b1 = 0.22, b2 = 0.55; // a gentle cup towards the palm
    const m = [k0[0] - sx * Math.sin(b1) * L * 0.55, k0[1] - Math.cos(b1) * L * 0.55, z];
    const t = [m[0] - sx * Math.sin(b2) * L * 0.45, m[1] - Math.cos(b2) * L * 0.45, z];
    out.push(seg(k0, m, rf, white), seg(m, t, rf * 0.95, white));
    // the dark rubber face of each stall
    const o = -sx * rf * 0.3;
    out.push(seg([k0[0] + o, k0[1], z], [m[0] + o, m[1], z], rf * 0.9, rubber), seg([m[0] + o, m[1], z], [t[0] + o, t[1], z], rf * 0.86, rubber));
  });
  // thumb: set wide, angled forward and out on the thumb side
  const tb = [-sx * 0.008, -0.045, 0.06], tm = [-sx * 0.03, -0.085, 0.088], tt = [-sx * 0.045, -0.118, 0.09];
  out.push(seg(tb, tm, 0.021, white), seg(tm, tt, 0.019, white));
  out.push(seg([tb[0] - sx * 0.008, tb[1], tb[2]], [tm[0] - sx * 0.009, tm[1], tm[2]], 0.014, rubber));
  // webbing between thumb and index finger
  out.push(piece(G.box(0.008, 0.07, 0.045), rubber, [-sx * 0.014, -0.1, 0.066], [0.3, 0, 0]));
  return out;
}

/**
 * Cricket shoe on the knee joint's foot: a sole that follows the foot's outline (dark rubber outsole
 * under a lighter midsole), a rounded toe box, a heel counter, a padded collar round the ankle, the
 * tongue with laces, and coloured side stripes. Sole bottom at SOLE_Y, heel to toe SOLE_Z.
 */
function shoe(upper, stripe, sole = '#3a3d44', mid = '#dcdcd8') {
  const zc = (SOLE_Z[0] + SOLE_Z[1]) / 2, half = (SOLE_Z[1] - SOLE_Z[0]) / 2; // 0.045, 0.13
  const capLen = 2 * half - 0.1;
  const flat = (r, y, col, sy) => piece(G.cap(r, capLen, 12), col, [0, y, zc], [Math.PI / 2, 0, 0], [1, 1, sy]);
  const out = [
    flat(0.05, SOLE_Y + 0.006, sole, 0.13), // outsole
    flat(0.049, SOLE_Y + 0.02, mid, 0.17), // midsole
    piece(G.ball(0.048, 14, 10), upper, [0, SOLE_Y + 0.04, SOLE_Z[1] - 0.06], [0, 0, 0], [0.98, 0.55, 1.35]), // toe box
    piece(G.ball(0.05, 14, 10), upper, [0, SOLE_Y + 0.055, zc - 0.02], [0, 0, 0], [0.97, 0.78, 1.55]), // upper over the arch
    piece(G.ball(0.045, 12, 10), upper, [0, SOLE_Y + 0.05, SOLE_Z[0] + 0.05], [0, 0, 0], [0.98, 0.85, 0.9]), // heel counter
    piece(G.cyl(0.044, 0.049, 0.045, 14), upper, [0, SOLE_Y + 0.085, -0.012]), // padded collar round the ankle
    piece(G.box(0.046, 0.01, 0.08), upper, [0, SOLE_Y + 0.076, 0.045], [0.5, 0, 0]), // tongue, rising from the toe to the ankle
  ];
  if (!LOW) for (let i = 0; i < 4; i++) out.push(piece(G.box(0.04, 0.005, 0.006), '#9aa0a8', [0, SOLE_Y + 0.07 + i * 0.009, 0.07 - i * 0.017], [0.5, 0, 0])); // laces
  for (const x of [-1, 1]) out.push(piece(G.box(0.003, 0.007, 0.085), stripe, [x * 0.046, SOLE_Y + 0.045, zc - 0.01], [0.28, 0, 0])); // side stripes
  return out;
}

// ------------------------------------------------------------------ head
// One smooth head shape (a sphere reshaped into a skull, cheeks, jaw and chin) so there are no seams
// or light/dark patches where separate balls used to overlap. Hair and beards are shells cut out of
// the same surface, so they hug the skull instead of hanging over the face like a cap.
const HEAD_C = new THREE.Vector3(0, 0.14, -0.002);
let _headGeo = null, _headGeoLow = null, _headMesh = null;
function headGeometry(low = false) {
  if (low) return _headGeoLow || (_headGeoLow = shapeHead(new THREE.SphereGeometry(0.1, 22, 16)));
  if (_headGeo) return _headGeo;
  _headGeo = shapeHead(new THREE.SphereGeometry(0.1, 56, 44));
  _headMesh = new THREE.Mesh(_headGeo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  _headMesh.updateMatrixWorld();
  return _headGeo;
}
/** a sphere reshaped into the head: skull, cheeks, jaw and chin */
function shapeHead(g) {
  const pa = g.attributes.position, v = new THREE.Vector3(), dir = new Float32Array(pa.count * 3);
  for (let i = 0; i < pa.count; i++) {
    v.fromBufferAttribute(pa, i).normalize();
    v.toArray(dir, i * 3);
    const { x: nx, y: ny, z: nz } = v;
    let x = nx * 0.085, y = ny * 0.112, z = nz * 0.098;
    if (ny < 0) {
      const t = (-ny) ** 1.4;
      x *= 1 - 0.22 * (-ny) ** 2.4; // jaw narrowing to the chin
      z *= nz > 0 ? 1 - 0.08 * t : 1 - 0.45 * t; // the back of the jaw tucks in to the neck
    } else {
      x *= 1 - 0.06 * ny ** 2; // temples
      if (nz < 0) z *= 1 + 0.05 * ny; // fuller back of the skull
    }
    if (nz > 0) {
      const f = nz ** 3;
      z += 0.006 * Math.exp(-(((ny - 0.27) / 0.1) ** 2)) * f * Math.exp(-((nx / 0.55) ** 2)); // brow ridge
      z -= 0.005 * Math.exp(-(((ny - 0.12) / 0.09) ** 2) - (((Math.abs(nx) - 0.33) / 0.16) ** 2)) * f; // eye sockets
      z += 0.005 * Math.exp(-(((ny + 0.1) / 0.16) ** 2) - (((Math.abs(nx) - 0.5) / 0.18) ** 2)) * nz; // cheekbones
      z += 0.004 * Math.exp(-(((ny + 0.42) / 0.07) ** 2) - ((nx / 0.25) ** 2)) * f; // lips push the front of the mouth out
      z += 0.004 * Math.exp(-(((ny + 0.86) / 0.12) ** 2) - ((nx / 0.3) ** 2)) * nz; // chin
    }
    pa.setXYZ(i, x, y, z);
  }
  g.deleteAttribute('uv');
  g.setAttribute('dir', new THREE.BufferAttribute(dir, 3));
  g.computeVertexNormals();
  return g;
}
const _ray = new THREE.Raycaster(), _ro = new THREE.Vector3(), _rd = new THREE.Vector3(0, 0, -1);
/** z of the front of the face at (x, y) (head space, y relative to the head's centre) */
function faceZ(x, y) {
  headGeometry();
  _ro.set(x, y, 0.3);
  _ray.set(_ro, _rd);
  const h = _ray.intersectObject(_headMesh, false)[0];
  return h ? h.point.z : 0;
}
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
// hairline (how far inside the hair a direction from the head's centre is): high on the forehead,
// down to the temples, sideburns in front of the ears, low at the nape
const hairM = (n) => n.y - (n.z > 0 ? -0.02 + 0.5 * n.z ** 1.3 : -0.02 + 0.55 * n.z)
  + 0.14 * Math.exp(-(((Math.abs(n.x) - 0.95) / 0.12) ** 2) - (((n.z - 0.2) / 0.1) ** 2));
// beard: the jaw line and chin, up to the cheeks
const beardM = (n) => Math.min(-0.2 - 0.16 * Math.max(0, n.z) ** 2 - n.y, n.z + 0.3);
/** the head in skin with the hair and beard painted on, soft-edged (vertex colours) */
function headPainted(skin, hair, beard, hasHair) {
  const g = headGeometry(LOW).clone();
  const D = g.attributes.dir, n = new THREE.Vector3(), cs = new THREE.Color(skin), ch = new THREE.Color(hair);
  const cb = new THREE.Color(hair).lerp(cs, 0.3), c = new THREE.Color(), col = new Float32Array(D.count * 3);
  for (let i = 0; i < D.count; i++) {
    n.fromBufferAttribute(D, i);
    c.copy(cs);
    if (beard) c.lerp(cb, sstep(-0.035, 0.03, beardM(n)) * 0.85);
    if (hasHair) c.lerp(ch, sstep(-0.06, 0.03, hairM(n)));
    c.toArray(col, i * 3);
  }
  g.deleteAttribute('dir');
  g.translate(HEAD_C.x, HEAD_C.y, HEAD_C.z);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
/** hair volume: the scalp inside the painted hairline, pushed out (thicker on top) */
function hairShell(off, offTop) {
  const src = headGeometry(LOW);
  const P = src.attributes.position, N = src.attributes.normal, D = src.attributes.dir, idx = src.index.array;
  const pos = [], nrm = [], n = new THREE.Vector3();
  for (let i = 0; i < idx.length; i += 3) {
    n.set(0, 0, 0);
    for (let k = 0; k < 3; k++) n.x += D.getX(idx[i + k]), n.y += D.getY(idx[i + k]), n.z += D.getZ(idx[i + k]);
    if (hairM(n.normalize()) < 0.06) continue; // edge stays inside the painted hair
    for (let k = 0; k < 3; k++) {
      const j = idx[i + k], y = P.getY(j), d = off + (offTop - off) * Math.max(0, y / 0.112);
      pos.push(P.getX(j) + N.getX(j) * d, y + N.getY(j) * d, P.getZ(j) + N.getZ(j) * d);
      nrm.push(N.getX(j), N.getY(j), N.getZ(j));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setIndex([...Array(pos.length / 3).keys()]);
  g.translate(HEAD_C.x, HEAD_C.y, HEAD_C.z);
  return g;
}
const _cq = new THREE.Quaternion(), _ce = new THREE.Euler(), _cd = new THREE.Vector3();
/** a tapered cone from a (radius r0) to b (radius r1), flattened front to back by sz */
function cone(a, b, r0, r1, color, sz = 1) {
  _cd.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = _cd.length();
  const g = new THREE.CylinderGeometry(r1, r0, len, lo(12, 6));
  g.scale(1, 1, sz);
  _cq.setFromUnitVectors(_hu, _cd.normalize());
  _ce.setFromQuaternion(_cq);
  return piece(g, color, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], [_ce.x, _ce.y, _ce.z]);
}

// ------------------------------------------------------------------ batting helmet
/**
 * A batting helmet (neck space): a shell shaped round the skull that comes down to the brow at the
 * front, over the ears at the sides and to the nape at the back, with a dark lining showing at the
 * rim; a curved peak; a steel grille that starts below the eyes (so they show between peak and grille)
 * with three horizontal and three upright bars; ear guards, a neck guard, a chin strap, and the team
 * badge on the front.
 */
function helmet(gear, badge) {
  const out = [], hy = HEAD_C.y, cz = -0.006, cy = hy + 0.006;
  const A = [0.104, 0.124, 0.12], M = LOW ? 16 : 40, N = LOW ? 6 : 12;
  const limit = (az) => 1.2 + 0.85 * (1 - Math.cos(az)) / 2 + 0.22 * Math.sin(az) ** 2;
  const P = (az, phi, k = 1) => [A[0] * k * Math.sin(phi) * Math.sin(az), cy + A[1] * k * Math.cos(phi), cz + A[2] * k * Math.sin(phi) * Math.cos(az)];
  const rows = (k) => Array.from({ length: N + 1 }, (_, i) => Array.from({ length: M + 1 }, (_, j) => { const az = (j / M) * Math.PI * 2; return P(az, (i / N) * limit(az), k); }));
  out.push(piece(loft(rows(1)), gear));
  out.push(piece(loft(rows(0.965).map((r) => r.slice().reverse())), '#1b1d22')); // lining
  // rim trim
  const rim = Array.from({ length: M + 1 }, (_, j) => { const az = (j / M) * Math.PI * 2; return P(az, limit(az), 0.985); });
  for (let j = 0; j < M; j++) out.push(seg(rim[j], rim[j + 1], 0.0055, '#202228'));
  // peak: out from the front of the rim, curving round with it
  const pk = [], pk2 = [];
  const PK = LOW ? 4 : 10;
  for (let j = -PK; j <= PK; j++) {
    const az = (j / PK) * 1.05, r0 = P(az, limit(az), 1.0), w = 0.05 * Math.cos(az * 1.2) + 0.008;
    const o = [r0[0] + Math.sin(az) * w, r0[1] - 0.012 * (w / 0.058), r0[2] + Math.cos(az) * w];
    pk.push([r0, o]); pk2.push([[r0[0], r0[1] - 0.004, r0[2]], [o[0], o[1] - 0.004, o[2]]]);
  }
  out.push(piece(loft(pk.map((r) => [r[0], r[1]])), gear));
  out.push(piece(loft(pk2.map((r) => [r[1], r[0]])), '#1b1d22')); // underside
  // grille: horizontal bars round the face below the eyes, then uprights
  const steel = '#9aa1ab';
  const bar = (y, rz, rx, az0) => {
    const pts = [];
    for (let j = 0; j <= 14; j++) { const az = -az0 + (2 * az0 * j) / 14; pts.push([rx * Math.sin(az), y, -0.002 + rz * Math.cos(az)]); }
    const st = LOW ? 7 : 1; // low detail: each bar in two straight pieces
    for (let j = 0; j < 14; j += st) out.push(seg(pts[j], pts[j + st], 0.0048, steel));
    return pts;
  };
  const b1 = bar(hy - 0.018, 0.142, 0.106, 1.42), b2 = bar(hy - 0.054, 0.138, 0.1, 1.38), b3 = bar(hy - 0.086, 0.116, 0.088, 1.3);
  for (const j of [7, 4, 10]) out.push(seg(b1[j], b2[j], 0.0045, steel), seg(b2[j], b3[j], 0.0045, steel));
  // side struts from the top bar up to the shell
  for (const j of [0, 14]) out.push(seg(b1[j], [b1[j][0] * 0.98, hy + 0.012, b1[j][2] - 0.005], 0.0055, steel));
  // ear guards, neck guard, chin strap
  for (const sx of [1, -1]) {
    out.push(piece(G.ball(0.046, 12, 10), gear, [sx * 0.104, hy - 0.026, 0.004], [0, 0, 0], [0.34, 1.05, 1.0]));
    out.push(piece(G.ball(0.014, 8, 6), '#202228', [sx * 0.12, hy - 0.026, 0.008], [0, 0, 0], [0.4, 1, 1]));
    out.push(seg([sx * 0.098, hy - 0.06, 0.02], [sx * 0.03, hy - 0.122, 0.052], 0.004, '#222'));
  }
  out.push(seg([-0.03, hy - 0.122, 0.052], [0.03, hy - 0.122, 0.052], 0.006, '#222')); // chin cup
  out.push(piece(new THREE.CylinderGeometry(0.098, 0.088, 0.05, 16, 1, false, Math.PI - 0.9, 1.8), '#202228', [0, hy - 0.072, -0.014]));
  // badge on the front of the shell
  const bp = P(0, 1.0, 1.0);
  out.push(piece(G.ball(0.016, 10, 8), badge, [bp[0], bp[1], bp[2] + 0.002], [-0.75, 0, 0], [1, 1.15, 0.25]));
  return out;
}

// ------------------------------------------------------------------ cricket bat
/** a lofted solid: rows of points (one ring per station, same count each) stitched into a strip */
function loft(rows, closeEnds = false) {
  const n = rows[0].length, pos = [], idx = [];
  for (const r of rows) for (const p of r) pos.push(p[0], p[1], p[2]);
  for (let i = 0; i < rows.length - 1; i++) {
    for (let k = 0; k < n - 1; k++) {
      const a = i * n + k, b = a + 1, c = a + n, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
/** a flat fan closing a ring of points (ring in order; flip reverses the facing) */
function fan(ring, flip) {
  const c = ring.reduce((a, p) => [a[0] + p[0] / ring.length, a[1] + p[1] / ring.length, a[2] + p[2] / ring.length], [0, 0, 0]);
  const pos = [...c], idx = [];
  for (const p of ring) pos.push(p[0], p[1], p[2]);
  for (let k = 0; k < ring.length - 1; k++) flip ? idx.push(0, k + 2, k + 1) : idx.push(0, k + 1, k + 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
/**
 * A cricket bat (bat space: +y up the handle, +z the hitting face; the top hand's grip at the origin).
 * Proportions of a full-size bat: 0.855 m overall, a 0.57 m blade 108 mm wide with a flat face and a
 * convex back: thick rounded edges (~38 mm) and a central spine that is deepest (~62 mm) at the
 * sweet spot a third of the way up from the toe, thinning to the toe and up to the sloping
 * shoulders. A rubber grip over the cane handle, a binding where the handle is spliced into the
 * blade, a toe guard, and stickers on the face and back in the bat's own colours.
 */
function batGeometry({ willow, grip, sticker = '#151515', stickerHi = '#c9ccd2' }) {
  const out = [];
  const F = 0.021; // face plane
  const Y0 = -0.215, Y1 = -0.785; // shoulder, toe
  const halfW = (y) => {
    const t = clamp((Y0 - y) / 0.055, 0, 1); // shoulders sloping down from the handle
    const toe = clamp((y - Y1) / 0.012, 0, 1);
    return (0.018 + 0.036 * Math.sin((t * Math.PI) / 2)) * (0.93 + 0.07 * toe);
  };
  const edge = (y) => 0.024 + 0.014 * clamp((Y0 - y) / 0.12, 0, 1);
  const spine = (y) => {
    const u = (y - Y1) / (Y0 - Y1); // 0 at the toe, 1 at the shoulder
    const peak = Math.exp(-(((u - 0.33) / 0.3) ** 2)); // the middle, a third of the way up
    return 0.036 + 0.026 * peak; // depth from the face to the spine
  };
  const ys = [];
  const NS = LOW ? 3 : 8, NB = LOW ? 6 : 16; // stations down the shoulders and the blade
  for (let k = 0; k <= NS; k++) ys.push(Y0 - (0.06 * k) / NS);
  for (let k = 1; k <= NB; k++) ys.push(Y0 - 0.06 - ((Y0 - 0.06 - Y1 - 0.012) * k) / NB);
  ys.push(Y1 + 0.006, Y1);
  const K = LOW ? 6 : 14;
  const hull = ys.map((y) => {
    const w = halfW(y), e = Math.min(edge(y), spine(y)), D = spine(y);
    const pts = [[w, y, F], [w * 1.0, y, F - e * 0.55], [w * 0.95, y, F - e]];
    for (let k = 1; k < K; k++) {
      const x = w * 0.95 * (1 - (2 * k) / K), u = Math.abs(x) / (w * 0.95);
      pts.push([x, y, F - (e + (D - e) * (1 - u ** 1.7))]);
    }
    pts.push([-w * 0.95, y, F - e], [-w, y, F - e * 0.55], [-w, y, F]);
    return pts;
  });
  out.push(piece(loft(hull), willow));
  out.push(piece(loft(ys.map((y) => [[-halfW(y), y, F], [halfW(y), y, F]])), willow)); // the face
  out.push(piece(fan(hull[hull.length - 1].concat([hull[hull.length - 1][0]]), false), willow)); // toe
  // toe guard: a dark band round the bottom of the blade
  const tg = ys.filter((y) => y < Y1 + 0.03);
  out.push(piece(loft(tg.map((y) => hull[ys.indexOf(y)].map((p) => {
    const x = p[0] * 1.012, z = F - (F - p[2]) * 1.02 + 0.0004; return [x, y, z];
  }))), '#2a2622'));
  // handle: cane below the grip, bound where it is spliced into the blade; rubber grip with ribs
  out.push(piece(G.cyl(0.0165, 0.0175, 0.06, 14), willow, [0, -0.19, 0]));
  out.push(piece(G.cyl(0.0172, 0.0172, 0.03, 14), '#e8e2d2', [0, -0.205, -0.001])); // binding
  out.push(piece(G.cyl(0.0185, 0.0178, 0.215, 16), grip, [0, -0.0525, 0]));
  const rib = '#' + new THREE.Color(grip).multiplyScalar(0.72).getHexString();
  if (!LOW) for (let k = 0; k < 9; k++) out.push(piece(G.cyl(0.0189, 0.0189, 0.004, 16), rib, [0, -0.15 + k * 0.024, 0]));
  out.push(piece(G.ball(0.0185, 14, 8), grip, [0, 0.055, 0], [0, 0, 0], [1, 0.45, 1])); // end of the grip
  out.push(piece(G.cyl(0.0195, 0.0185, 0.008, 16), rib, [0, -0.16, 0])); // grip collar
  // splice: the V of the handle running into the back of the blade
  out.push(piece(G.box(0.03, 0.13, 0.002), '#' + new THREE.Color(willow).multiplyScalar(0.86).getHexString(), [0, Y0 - 0.06, F - spine(Y0 - 0.06) - 0.0012], [-0.07, 0, 0], [1, 1, 1]));
  // face stickers: the maker's panel under the shoulders, and a small one near the toe
  out.push(piece(G.box(0.088, 0.15, 0.0012), sticker, [0, -0.345, F + 0.0006]));
  out.push(piece(G.box(0.07, 0.018, 0.0014), stickerHi, [0, -0.33, F + 0.0008]));
  out.push(piece(G.box(0.05, 0.006, 0.0014), stickerHi, [0, -0.38, F + 0.0008]));
  out.push(piece(G.box(0.06, 0.034, 0.0012), sticker, [0, -0.7, F + 0.0006]));
  // back sticker along the spine
  for (const [y, h] of [[-0.36, 0.1], [-0.47, 0.12]]) {
    const z = F - spine(y) - 0.0007, slope = (spine(y + 0.02) - spine(y - 0.02)) / 0.04;
    out.push(piece(G.box(0.03, h, 0.0012), y > -0.4 ? stickerHi : sticker, [0, y, z], [-Math.atan(slope), 0, 0]));
  }
  // edge stickers
  for (const sx of [1, -1]) out.push(piece(G.box(0.0012, 0.1, 0.014), sticker, [sx * (halfW(-0.42) + 0.0005), -0.42, F - 0.012]));
  for (const g of out) if (g.attributes.uv) g.deleteAttribute('uv');
  return mergeGeometries(out, false);
}

// ------------------------------------------------------------------ jersey texture
function luminance(hex) {
  const c = new THREE.Color(hex);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

function drawJersey(canvas, { primary, secondary, name, number, plain }) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = primary;
  ctx.fillRect(0, 0, W, H);
  if (plain) return;
  // subtle fabric shading, side panels, hem and collar
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, 'rgba(255,255,255,0.06)');
  g.addColorStop(0.25, 'rgba(0,0,0,0.12)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.04)');
  g.addColorStop(0.75, 'rgba(0,0,0,0.12)');
  g.addColorStop(1, 'rgba(255,255,255,0.06)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = secondary;
  for (const u of [0.25, 0.75]) ctx.fillRect(u * W - 6, H * 0.28, 12, H * 0.72);
  ctx.fillRect(0, H - 14, W, 8);
  ctx.fillRect(0, 0, W, 10);
  ctx.globalAlpha = 0.85;
  for (const u of [0.25, 0.75]) {
    ctx.beginPath();
    ctx.moveTo(u * W - 30, 14); ctx.lineTo(u * W, 40); ctx.lineTo(u * W + 30, 14); ctx.lineTo(u * W + 30, 22); ctx.lineTo(u * W, 48); ctx.lineTo(u * W - 30, 22);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const ink = luminance(primary) > 0.5 ? '#141820' : '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // back (u = 0.5): name + big number
  ctx.fillStyle = ink;
  ctx.font = '900 21px "Segoe UI", Arial, sans-serif';
  ctx.fillText((name || '').toUpperCase(), W * 0.5, H * 0.3);
  ctx.font = '900 74px "Segoe UI", Arial, sans-serif';
  ctx.lineWidth = 5;
  ctx.strokeStyle = secondary;
  ctx.strokeText(String(number), W * 0.5, H * 0.54);
  ctx.fillText(String(number), W * 0.5, H * 0.54);
  // front (u = 0 / 1 wrap): chest emblem + small number
  ctx.fillStyle = secondary;
  for (const x of [0, W]) {
    ctx.beginPath();
    ctx.arc(x, H * 0.33, 13, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = ink;
  ctx.font = '900 22px "Segoe UI", Arial, sans-serif';
  ctx.fillText(String(number), W * 0.085, H * 0.36);
}

// torso profile (spine-local y, waist to neck), evenly spaced so texture v is linear in height
const TORSO_Y0 = -0.02, TORSO_Y1 = 0.57;
function torsoProfile() {
  const ctrl = [[-0.02, 0.135], [0.08, 0.14], [0.2, 0.15], [0.32, 0.172], [0.42, 0.19], [0.47, 0.18], [0.52, 0.14], [0.555, 0.075], [0.57, 0.004]];
  const pts = [];
  const N = 16;
  for (let i = 0; i <= N; i++) {
    const y = TORSO_Y0 + ((TORSO_Y1 - TORSO_Y0) * i) / N;
    let r = ctrl[ctrl.length - 1][1];
    for (let k = 0; k < ctrl.length - 1; k++) {
      if (y <= ctrl[k + 1][0]) { const u = (y - ctrl[k][0]) / (ctrl[k + 1][0] - ctrl[k][0]); r = ctrl[k][1] + (ctrl[k + 1][1] - ctrl[k][1]) * u; break; }
    }
    pts.push(new THREE.Vector2(Math.max(0.003, r), y));
  }
  return pts;
}
const TORSO_PTS = torsoProfile();
/** the torso's radius (before the width and depth scaling) at height y in the spine's frame, 0 outside it */
function torsoR(y) {
  if (y < TORSO_Y0 || y > TORSO_Y1) return 0;
  const i = Math.min(TORSO_PTS.length - 2, Math.floor(((y - TORSO_Y0) / (TORSO_Y1 - TORSO_Y0)) * (TORSO_PTS.length - 1)));
  const a = TORSO_PTS[i], b = TORSO_PTS[i + 1], u = (y - a.y) / (b.y - a.y);
  return a.x + (b.x - a.x) * u;
}

// ------------------------------------------------------------------ poses & clips
const STAND = { shL: [0, 0, 0.1], shR: [0, 0, -0.1], elL: [-0.15, 0, 0], elR: [-0.15, 0, 0] };
const STANCES = [
  { // classic side-on
    hy: -0.1, spine: [0.4, 0, 0], neck: [-0.32, 1.2, 0],
    hipL: [-0.32, 0, 0.24], knL: [0.58, 0, 0], hipR: [-0.32, 0, -0.22], knR: [0.58, 0, 0],
    shL: [-0.55, 0, -0.42], elL: [-0.35, 0, 0], shR: [-0.5, 0, 0.32], elR: [-0.3, 0, 0],
  },
  { // open chest
    hy: -0.09, spine: [0.36, 0.35, 0], neck: [-0.28, 0.9, 0],
    hipL: [-0.28, 0.3, 0.3], knL: [0.52, 0, 0], hipR: [-0.3, 0, -0.2], knR: [0.55, 0, 0],
    shL: [-0.55, 0, -0.45], elL: [-0.35, 0, 0], shR: [-0.48, 0, 0.3], elR: [-0.3, 0, 0],
  },
  { // low crouch
    hy: -0.15, spine: [0.48, 0, 0], neck: [-0.42, 1.2, 0],
    hipL: [-0.48, 0, 0.26], knL: [0.85, 0, 0], hipR: [-0.48, 0, -0.24], knR: [0.85, 0, 0],
    shL: [-0.6, 0, -0.42], elL: [-0.35, 0, 0], shR: [-0.55, 0, 0.32], elR: [-0.3, 0, 0],
  },
];
const STANCE = STANCES[0];
const READY = {
  hy: -0.12, spine: [0.42, 0, 0], neck: [-0.35, 0, 0],
  hipL: [-0.45, 0, 0.16], knL: [0.6, 0, 0], hipR: [-0.45, 0, -0.16], knR: [0.6, 0, 0],
  shL: [-0.65, 0, 0.25], shR: [-0.65, 0, -0.25], elL: [-0.45, 0, 0], elR: [-0.45, 0, 0],
};
const KEEP = {
  hy: -0.46, spine: [0.55, 0, 0], neck: [-0.55, 0, 0],
  hipL: [-1.45, 0, 0.32], knL: [2.2, 0, 0], hipR: [-1.45, 0, -0.32], knR: [2.2, 0, 0],
  shL: [-0.95, 0, -0.18], shR: [-0.95, 0, 0.18], elL: [-0.5, 0, 0], elR: [-0.5, 0, 0],
};

// keeper between balls: standing, bent forward with the gloves resting on his knees
const KEEP_WAIT = {
  hy: -0.1, spine: [0.5, 0, 0], neck: [-0.5, 0, 0],
  hipL: [-0.55, 0, 0.2], knL: [0.7, 0, 0], hipR: [-0.55, 0, -0.2], knR: [0.7, 0, 0],
  shL: [-0.32, 0, -0.1], shR: [-0.32, 0, 0.1], elL: [-0.12, 0, 0], elR: [-0.12, 0, 0],
};

function lerpPose(a, b, t) {
  const out = {};
  for (const j of JOINTS) {
    const pa = a[j] || [0, 0, 0], pb = b[j] || [0, 0, 0];
    out[j] = [pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t, pa[2] + (pb[2] - pa[2]) * t];
  }
  out.hy = (a.hy || 0) + ((b.hy || 0) - (a.hy || 0)) * t;
  out.bat = a.bat && b.bat ? lerpBat(a.bat, b.bat, t) : b.bat || null;
  return out;
}
/**
 * In-between of two bat placements. A straight line between them would often carry the blade through
 * the batter (a pull's contact in front to its finish over the shoulder, a raised bat coming down), so:
 * the blade turns as a rigid body (slerp of its direction and face), and the hands travel round the
 * batter (cylindrical about the body's axis, going round the front), the blade hanging off them.
 */
const _bqa = new THREE.Quaternion(), _bqb = new THREE.Quaternion(), _bm = new THREE.Matrix4();
const _bx = new THREE.Vector3(), _by = new THREE.Vector3(), _bz = new THREE.Vector3();
function batQuat(bat, q) {
  _by.fromArray(bat.d).normalize();
  _bz.fromArray(bat.f).addScaledVector(_by, -_bz.fromArray(bat.f).dot(_by)).normalize();
  _bx.crossVectors(_by, _bz);
  return q.setFromRotationMatrix(_bm.makeBasis(_bx, _by, _bz));
}
const gripOf = (b) => [b.s[0] - 0.56 * b.d[0] - 0.025 * b.f[0], b.s[1] - 0.56 * b.d[1] - 0.025 * b.f[1], b.s[2] - 0.56 * b.d[2] - 0.025 * b.f[2]];
function lerpBat(A, B, t) {
  const out = {};
  for (const k of ['pl', 'pr']) {
    const pa = A[k] || BAT_DEF[k], pb = B[k] || BAT_DEF[k];
    out[k] = [pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t, pa[2] + (pb[2] - pa[2]) * t];
  }
  batQuat(A, _bqa).slerp(batQuat(B, _bqb), t);
  const d = _by.set(0, 1, 0).applyQuaternion(_bqa).toArray(), f = _bz.set(0, 0, 1).applyQuaternion(_bqa).toArray();
  const ga = gripOf(A), gb = gripOf(B);
  const ra = Math.hypot(ga[0], ga[2]), rb = Math.hypot(gb[0], gb[2]);
  const thA = Math.atan2(ga[2], ga[0]);
  let dth = wrapAngle(Math.atan2(gb[2], gb[0]) - thA);
  // the short way round; only when the two ways are close to even (about half a turn) take the one that
  // passes in front of the body (+z). Going the long way whips the bat right round through the batter
  // (a pull / sweep / flick finish over the shoulder easing out to the relaxed bat).
  const alt = dth > 0 ? dth - Math.PI * 2 : dth + Math.PI * 2;
  if (Math.abs(dth) > 2.5 && Math.sin(thA + alt / 2) > Math.sin(thA + dth / 2) + 0.3) dth = alt;
  const th = thA + dth * t, r = ra + (rb - ra) * t, y = ga[1] + (gb[1] - ga[1]) * t;
  const g = [r * Math.cos(th), y, r * Math.sin(th)];
  out.d = d; out.f = f;
  out.s = [g[0] + 0.56 * d[0] + 0.025 * f[0], g[1] + 0.56 * d[1] + 0.025 * f[1], g[2] + 0.56 * d[2] + 0.025 * f[2]];
  return out;
}
const ARM_JOINTS = ['shL', 'elL', 'shR', 'elR'];
// bat-led pose keys (root frame): s sweet spot, d blade direction (handle -> toe), f face normal,
// pl / pr elbow pole for the top / bottom arm
const BAT_KEYS = ['s', 'd', 'f', 'pl', 'pr'];
const BAT_DEF = { pl: [0.45, -1, 0.55], pr: [-0.4, -1, 0.15] };

// easing of a keyframe segment (named on the key that ends it): 'in' speeds up into the key (a swing
// into contact), 'out' leaves the previous key at speed and slows (the follow-through after it), 'lin'
// constant; default eases in and out (starts and stops)
// (cubic Hermite curves arriving at / leaving the key at 0.9 x the average speed: the bat keeps moving
// through contact without whipping past it, so a slightly mistimed swing still meets the ball)
const KV = 0.9, hin = (u) => (KV - 2) * u * u * u + (3 - KV) * u * u;
const EASE = { in: hin, out: (u) => 1 - hin(1 - u), lin: (u) => u };
function keyframes(keys) {
  return (t) => {
    if (t <= keys[0][0]) return keys[0][1];
    for (let i = 0; i < keys.length - 1; i++) {
      const [t0, p0] = keys[i], [t1, p1, ease] = keys[i + 1];
      if (t <= t1) return lerpPose(p0, p1, (EASE[ease] || smooth)((t - t0) / (t1 - t0)));
    }
    return keys[keys.length - 1][1];
  };
}

const merge = (...ps) => Object.assign({}, ...ps);

// ---------------------------------------------------------------- batting (bat-led poses)
// Batting poses say where the BAT is, in the batter's root frame (+x towards the bowler, +z the off
// side the chest faces in the stance, +y up): s = sweet spot, d = blade direction (handle -> toe),
// f = face normal, pl / pr = which way the top / bottom elbow points. Humanoid.applyBat turns the
// bottom hand's wrist and reaches both arms to it, so the swing follows the bat path, not arm angles.
// Coaching cues used: grip with both Vs between splice and outside edge, hands together; bat grounded
// by the back toe in the stance; backlift towards second slip with an open face; front-foot drives
// stride to the pitch with the knee bent, head over it and a high front elbow; back-foot pull pivots on
// the back foot, chest opening, arms extending, wrists rolling over; the cut goes back and across,
// stays over the ball and rolls the wrists after impact.
const nrm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
/** bat from the top-hand point p (top of the grip): sweet spot = p + 0.56 d + 0.025 f */
function BAT(p, d, f, pl = [0.5, -1, 0.6], pr = [-0.3, -1, 0.3]) {
  d = nrm(d); f = nrm(f);
  return { s: [p[0] + 0.56 * d[0] + 0.025 * f[0], p[1] + 0.56 * d[1] + 0.025 * f[1], p[2] + 0.56 * d[2] + 0.025 * f[2]], d, f, pl, pr };
}
/** bat given by its sweet spot */
const BATS = (s, d, f, pl, pr) => ({ s, d: nrm(d), f: nrm(f), pl, pr });
// face aimed along shot angle a (0 straight back down the ground, + off side), tipped by `down`
const faceTo = (a, down = 0) => [Math.cos(a), -down, Math.sin(a)];
// a flat (horizontal) blade whose face looks along a: hands on the near side, toe out
const flatBlade = (a, droop = 0.08) => [-Math.sin(a), -droop, Math.cos(a)];

// stance: bat grounded behind the back toe, hands resting by the front thigh, face to the bowler
const STANCE_BAT = BAT([0.06, 0.79, 0.27], [-0.24, -0.97, -0.03], [1, 0, 0.3], [0.5, -1, 0.7], [-0.2, -1, 0.4]);
// trigger as the bowler delivers: hands by the back hip, bat lifted towards second slip, face open
const LIFT_BAT = BAT([-0.06, 1.02, 0.28], [-0.62, 0.72, 0.22], [0.35, 0.25, 1], [0.6, -1, 0.5], [-0.6, -1, 0]);
// top of the backlift: hands up by the back shoulder
const TOP_BAT = BAT([-0.1, 1.3, 0.24], [-0.32, 0.92, -0.05], [0.3, 0.1, 1], [0.9, -0.5, 0.4], [-0.6, -1, -0.1]);

for (const st of STANCES) st.bat = STANCE_BAT;
const liftOf = (st) => ({ ...st, bat: LIFT_BAT, shL: [-0.6, 0, -0.9], shR: [-0.567, -0.989, 0.091], elL: [-1.2, 0, 0], elR: [-2.044, 0, 0] });

// ---- footwork
// front-foot stride: front leg turned to the bowler, knee bent over the foot; back leg trailing
const FRONT_STRIDE = { hy: -0.2, hips: [0, 0.22, 0], hipL: [-0.9, 1.05, 0.08], knL: [1.0, 0, 0], hipR: [0.12, 0.1, -0.45], knR: [0.35, 0, 0] };
const COVER_STRIDE = { hy: -0.24, hips: [0, 0.3, 0], hipL: [-1.0, 0.75, 0.12], knL: [1.05, 0, 0], hipR: [0.15, 0.15, -0.5], knR: [0.4, 0, 0] };
// finish of a drive: weight through, back knee dropping towards the front
const DRIVE_THROUGH = { hy: -0.22, hipL: [-0.85, 1.05, 0.08], knL: [0.85, 0, 0], hipR: [0.35, 0.5, -0.4], knR: [0.85, 0, 0] };
// back and across, onto the back foot (cut / back-foot shots); weight over the ball
const BACK_ACROSS = { hy: -0.16, hips: [0, -0.05, 0], hipL: [-0.3, 0.2, 0.26], knL: [0.55, 0, 0], hipR: [-0.6, -0.3, -0.16], knR: [0.85, 0, 0] };
// pull: pivot on the back foot, hips open to the bowler, front leg coming off the ground
const PULL_PIVOT = { hy: -0.14, hips: [0, 0.85, 0], hipL: [-0.8, 0.3, 0.4], knL: [1.15, 0, 0], hipR: [-0.35, -0.55, -0.14], knR: [0.6, 0, 0] };
const PULL_FINISH = { hy: -0.1, hips: [0, 1.35, 0], hipL: [-0.5, 0.5, 0.35], knL: [0.8, 0, 0], hipR: [-0.25, -0.9, -0.12], knR: [0.5, 0, 0] };
// sweep: front knee bent over the line, back knee down on the turf
// sweep: down low, front thigh level and shin upright, the back knee almost on the turf with the shin lying back along it
const SWEEP_FEET = { hy: -0.5, hips: [0, 0.35, 0], hipL: [-1.45, 0.9, 0.2], knL: [1.7, 0, 0], hipR: [0.1, 0.2, -0.28], knR: [1.72, 0, 0] };
const SCOOP_FEET = { hy: -0.3, hips: [0, 0.55, 0], hipL: [-0.95, 0.6, 0.25], knL: [1.25, 0, 0], hipR: [-0.2, -0.3, -0.2], knR: [1.1, 0, 0] };

const rotY = (v, t) => [v[0] * Math.cos(t) + v[2] * Math.sin(t), v[1], -v[0] * Math.sin(t) + v[2] * Math.cos(t)];
/**
 * After the shot: the follow-through is held for a moment, then the batter comes out of it, bat
 * lowered in front of him, standing up and turned to watch where the ball went (a = shot angle).
 */
function relaxPose(st, a = 0) {
  const total = clamp(Math.PI / 2 - a, -0.2, 2.6); // yaw that faces the ball's direction
  const hipsY = total * 0.3;
  const spineY = Math.max(total * 0.3, total - hipsY - 1.3);
  const neckY = total - hipsY - spineY;
  const turn = hipsY + spineY;
  return merge(st, {
    hy: -0.05, hips: [0, hipsY, 0], spine: [0.2, spineY, 0], neck: [-0.18, neckY, 0],
    hipL: [-0.14, 0.15, 0.16], knL: [0.24, 0, 0], hipR: [-0.12, -0.1, -0.14], knR: [0.22, 0, 0],
    bat: BAT(rotY([0.04, 0.92, 0.3], turn), rotY([0.08, -1, 0.18], turn), rotY([1, 0, 0.35], turn), rotY([0.5, -1, 0.6], turn), rotY([-0.2, -1, 0.4], turn)),
  });
}

/** contact-pose correction found by Humanoid.aimShot: hand height (up < 0 raises), crouch dh, lean */
const aimed = (pose, aim) => {
  if (!aim) return pose;
  const sp = pose.spine || [0, 0, 0];
  const out = merge(pose, { spine: [sp[0] + (aim.lean || 0), sp[1], sp[2]], hy: (pose.hy || 0) + aim.dh });
  if (pose.bat) {
    const s = pose.bat.s;
    const sy = s[1] - aim.up * 0.6 + aim.dh;
    out.bat = { ...pose.bat, s: [s[0], sy, s[2]] };
  } else {
    out.shL = [pose.shL[0] + aim.up, pose.shL[1], pose.shL[2]];
    out.shR = [pose.shR[0] + aim.up, pose.shR[1], pose.shR[2]];
  }
  return out;
};

/**
 * Vertical-bat front-foot shot (drives, flick). a = shot angle; the face is turned towards it.
 * finish: 'high' (straight / cover drive: hands over the front shoulder), 'wrap' (flick: wrists
 * rolled, bat round the front hip).
 */
function driveClip({ a = 0, style = 0, aim = null, stride = FRONT_STRIDE, finish = 'high', loft = false }) {
  const st = STANCES[style] || STANCE;
  const av = clamp(a, -1.2, 1.2);
  const torso = { spine: [0.36, 0.1 + av * 0.25, -0.32], neck: [-0.35, 0.95 - av * 0.2, 0] };
  const top = merge(st, { hy: -0.1, hipL: [-0.4, 0.8, 0.12], knL: [0.5, 0, 0], spine: [0.38, -0.05, -0.08], neck: [-0.3, 1.1, 0], bat: TOP_BAT });
  // contact under the eyes, just ahead of the front pad; handle ahead of the blade (keeps it down)
  const lean = loft ? 0.05 : 0.2;
  const contact = merge(st, stride, torso, { bat: BATS([0.6, 0.36, 0.3 + av * 0.12], [-lean, -1, 0], faceTo(av * 0.9), [1, 0.45, 0.25], [-0.25, -1, 0.45]) });
  const end = finish === 'wrap'
    ? merge(st, stride, { spine: [0.3, 0.5, -0.2], neck: [-0.25, 0.4, 0], hips: [0, 0.6, 0],
      bat: BAT([0.38, 1.12, -0.12], [-0.55, 0.15, -0.8], [0.1, 1, 0], [0.6, -0.3, -0.6], [-0.2, -1, -0.3]) })
    // high finish along the line of the shot: hands above the front shoulder, the bat up with its face
    // still towards where the ball went (not wrapped round the neck to the leg side)
    : merge(st, DRIVE_THROUGH, { hips: [0, 0.45 + av * 0.3, 0], spine: [0.2, 0.35 + av * 0.35, -0.12], neck: [-0.2, 0.7 - av * 0.3, 0],
      bat: BAT([0.36 + av * 0.04, loft ? 1.72 : 1.6, 0.26 + av * 0.12], [-0.3, 0.94, 0.12 + av * 0.25], [Math.cos(av * 0.9), 0.15, Math.sin(av * 0.9)], [0.9, 0.6, 0.3], [0.2, -1, 0.4]) });
  const hold = merge(end, { bat: { ...end.bat, s: [end.bat.s[0] - 0.04, end.bat.s[1] - 0.05, end.bat.s[2]] } });
  return keyframes([[0, liftOf(st)], [0.11, top], [0.2, aimed(contact, aim), 'in'], [0.4, end, 'out'], [0.62, hold], [1.65, relaxPose(st, a)]]);
}

/**
 * Horizontal-bat shots. kind: pull (back foot, pivot, roll over), cut (back and across, hit down,
 * roll wrists), upperCut (open face, guide it up over the slips), sweep (down on one knee), scoop.
 */
function horizClip({ kind, a = 0, high = false, style = 0, aim = null }) {
  const st = STANCES[style] || STANCE;
  let feet, from, contact, to, torso, toTorso;
  if (kind === 'pull') {
    const av = clamp(a, -2.4, -0.6) * 0.55, y = high ? 1.4 : 1.05;
    feet = PULL_PIVOT;
    torso = { spine: [0.12, 0.35, 0.06], neck: [-0.15, 0.25, 0] };
    from = merge(st, BACK_ACROSS, { spine: [0.25, 0, 0], neck: [-0.25, 1.1, 0], bat: BAT([-0.12, 1.5, 0.2], [-0.25, 0.95, 0.25], [0.2, 0.1, 1], [0.8, -0.4, 0.5], [-0.7, -0.7, 0]) });
    contact = merge(st, feet, torso, { bat: BATS([0.55, y, 0.38], flatBlade(av, 0.12), faceTo(av, 0.25), [0.3, -1, -0.2], [-0.5, -1, -0.3]) });
    // over the front shoulder, wrists rolled
    to = merge(st, PULL_FINISH, { spine: [0.08, 0.55, 0.1], neck: [-0.1, -0.1, 0], bat: BAT([0.05, high ? 1.55 : 1.4, -0.3], [-0.75, 0.35, 0.55], [0, 1, 0.2], [0.2, -1, -0.7], [-0.3, -1, -0.6]) });
  } else if (kind === 'cut' || kind === 'upperCut') {
    const up = kind === 'upperCut';
    const av = clamp(a, 0.6, 2.4) * 0.85, y = up ? 1.3 : high ? 1.15 : 0.78;
    feet = BACK_ACROSS;
    torso = { spine: [up ? 0.2 : 0.48, -0.15, up ? 0.15 : 0.02], neck: [-0.35, 1.1, 0] };
    from = merge(st, feet, { spine: [0.3, 0.1, 0], neck: [-0.3, 1.15, 0], bat: BAT([0.0, 1.62, 0.25], [-0.3, 0.9, 0.3], [0.1, 0.2, 1], [0.8, -0.3, 0.6], [-0.6, -0.8, 0.2]) });
    contact = merge(st, feet, torso, { bat: up
      ? BATS([0.25, y, 0.78], [-0.92, 0.3, 0.25], [0.25, 0.6, 0.75], [0.4, -1, 0.6], [-0.3, -1, 0.5])
      : BATS([0.32, y, 0.72], flatBlade(av, 0.4), faceTo(av, 0.35), [0.5, -1, 0.6], [-0.2, -1, 0.5]) });
    to = merge(st, feet, { spine: [up ? 0.12 : 0.35, -0.3, 0.05], neck: [-0.3, 1.2, 0], bat: up
      ? BAT([-0.05, 1.7, 0.42], [-0.5, 0.82, 0.25], [0.1, 0.3, 1], [0.6, -0.6, 0.7], [-0.6, -0.8, 0.2])
      : BAT([0.24, 1.1, 0.62], [-0.68, -0.45, -0.52], [0.1, -1, 0.1], [0.5, -1, 0.5], [-0.3, -1, 0.3]) });
  } else if (kind === 'sweep') {
    const av = clamp(a, -2.6, -0.6) * 0.5;
    feet = SWEEP_FEET;
    torso = { spine: [0.62, 0.25, -0.15], neck: [-0.55, 0.75, 0] };
    from = merge(st, feet, torso, { bat: BAT([-0.02, 1.0, 0.38], [-0.3, 0.85, 0.45], [0.2, 0, 1], [0.7, -0.6, 0.6], [-0.5, -1, 0.3]) });
    contact = merge(st, feet, torso, { bat: BATS([0.62, 0.24, 0.26], flatBlade(av, 0.3), faceTo(av, 0.2), [0.5, -1, 0.3], [-0.2, -1, 0.4]) });
    to = merge(st, feet, { spine: [0.55, 0.5, -0.1], neck: [-0.5, 0.3, 0], bat: BAT([0.3, 0.68, -0.32], [-0.55, 0.15, -0.8], [0, 1, -0.2], [0.4, -1, -0.5], [-0.2, -1, -0.4]) });
  } else { // scoop
    feet = SCOOP_FEET;
    torso = { spine: [0.6, 0.2, -0.2], neck: [-0.5, 0.8, 0] };
    from = merge(st, feet, torso, { bat: BAT([0.12, 0.82, 0.3], [-0.2, -0.95, 0.05], [1, 0, 0.2], [0.8, -0.6, 0.4], [-0.3, -1, 0.4]) });
    contact = merge(st, feet, torso, { bat: BATS([0.6, 0.38, 0.22], [0.85, -0.5, 0.05], [-0.45, 0.9, 0], [0.8, -0.6, 0.4], [-0.2, -1, 0.4]) });
    to = merge(st, feet, { spine: [0.45, 0.2, -0.1], neck: [-0.2, 0.9, 0], bat: BAT([0.12, 1.2, 0.2], [-0.75, 0.62, -0.1], [-0.2, 0.3, -1], [0.6, -0.8, 0.3], [-0.4, -1, 0.2]) });
  }
  const hold = merge(to, { bat: { ...to.bat, s: [to.bat.s[0], to.bat.s[1] - 0.03, to.bat.s[2]] } });
  return keyframes([[0, liftOf(st)], [0.12, from], [0.2, aimed(contact, aim), 'in'], [0.38, to, 'out'], [0.58, hold], [1.55, relaxPose(st, a)]]);
}

/** forward defence: big stride to the pitch, head over the ball, bat angled down with soft hands */
function defendClip({ style = 0, aim = null, a = 0 }) {
  const st = STANCES[style] || STANCE;
  const block = aimed(merge(st, FRONT_STRIDE, { hy: -0.22, spine: [0.48, 0.05, -0.38], neck: [-0.45, 0.95, 0],
    bat: BATS([0.46, 0.3, 0.3], [-0.38, -0.92, 0], [1, -0.3, 0.1], [1, 0.5, 0.25], [-0.3, -1, 0.45]) }), aim);
  const top = merge(st, { hy: -0.1, bat: BAT([-0.06, 1.12, 0.26], [-0.4, 0.88, 0.1], [0.4, 0.1, 1], [0.8, -0.6, 0.5], [-0.6, -1, 0]) });
  const held = merge(block, { bat: { ...block.bat, s: [block.bat.s[0] - 0.03, block.bat.s[1] - 0.01, block.bat.s[2]] } });
  return keyframes([[0, liftOf(st)], [0.1, top], [0.2, block], [0.6, held], [1.3, relaxPose(st, a * 0.5)]]);
}

/** leave: front pad across, hands and bat lifted high out of the line */
function leaveClip({ style = 0 }) {
  const st = STANCES[style] || STANCE;
  const up = merge(st, { hy: -0.12, hipL: [-0.45, 0.65, 0.12], knL: [0.55, 0, 0], spine: [0.28, -0.15, -0.1], neck: [-0.25, 1.2, 0],
    bat: BAT([-0.02, 1.78, 0.18], [-0.35, 0.9, -0.25], [0.3, 0, 1], [0.7, 0.3, 0.6], [-0.5, -0.2, 0.6]) });
  // then lowered: the toe dropping behind, past the back hip, before the bat comes back to the side
  const down = merge(st, { hy: -0.08, spine: [0.22, -0.1, -0.05], neck: [-0.2, 1.1, 0],
    bat: BAT([0.02, 1.32, 0.34], [-0.55, -0.72, 0.4], [0.55, -0.2, 0.8], [0.6, -0.6, 0.6], [-0.4, -1, 0.3]) });
  return keyframes([[0, liftOf(st)], [0.2, up], [0.7, up], [1.0, down], [1.35, relaxPose(st, -0.3)]]);
}

/** shuffling across the crease in the stance: short side-steps, one foot then the other, bat still held */
function shuffleFn({ style = 0 }) {
  const st = STANCES[style] || STANCE;
  return (t) => {
    const ph = (t / 0.46) * Math.PI * 2;
    const l = Math.max(0, Math.sin(ph)), r = Math.max(0, -Math.sin(ph));
    return merge(st, {
      hy: st.hy + 0.012 * Math.abs(Math.sin(ph)),
      hipL: [st.hipL[0] - 0.22 * l, st.hipL[1], st.hipL[2] + 0.06 * l], knL: [st.knL[0] + 0.38 * l, 0, 0],
      hipR: [st.hipR[0] - 0.22 * r, st.hipR[1], st.hipR[2] - 0.06 * r], knR: [st.knR[0] + 0.38 * r, 0, 0],
    });
  };
}

/** stance with an occasional bat tap and gentle breathing */
function stanceFn({ style = 0 }) {
  const st = STANCES[style] || STANCE;
  return (t) => {
    const p = merge(st, { hy: st.hy + Math.sin(t * 2.5) * 0.008 });
    const ph = t % 1.9;
    if (ph < 0.35) {
      const k = Math.sin((ph / 0.35) * Math.PI);
      const s = st.bat.s;
      p.bat = { ...st.bat, s: [s[0] + 0.02 * k, s[1] + 0.07 * k, s[2]] };
    }
    return p;
  };
}

/**
 * Fast bowling action (right-armer; clip time, release at 0.67 s):
 * last run-up stride -> take-off into the bound, both hands rising together to the chin -> gather
 * at the top of the bound, ball hand highest -> back foot lands side-on: the front arm reaches high
 * at the batter while the bowling arm drops down and back -> front foot braces: the front arm pulls
 * down to the hip as the bowling arm comes up behind -> release with the arm straight over the top
 * -> follow-through, the arm sweeping down across the body -> a couple of strides running on.
 */
function fastBowlClip({ arm = 0 }) {
  return keyframes([
    [0, { spine: [0.25, 0, 0], shL: [-0.6, 0, 0.1], shR: [0.6, 0, -0.1], elL: [-1.2, 0, 0], elR: [-1.2, 0, 0], hipL: [-0.6, 0, 0], knL: [0.7, 0, 0], hipR: [0.5, 0, 0], knR: [0.9, 0, 0] }],
    // take-off: both hands coming up together
    [0.12, { hy: 0.06, spine: [0.1, -0.3, 0], neck: [0, 0.3, 0], shL: [-1.6, 0, -0.1], elL: [-1.6, 0, 0], shR: [-1.5, 0, 0.25], elR: [-1.9, 0, 0], hipL: [-1.0, 0, 0], knL: [1.2, 0, 0], hipR: [0.4, 0, 0], knR: [0.4, 0, 0] }],
    // gather at the top of the bound: ball at the chin, front arm going up, turning side-on
    [0.26, { hy: 0.17, spine: [-0.05, -0.75, 0], neck: [0, 0.7, 0], shL: [-2.4, 0, 0.15], elL: [-0.9, 0, 0], shR: [-1.35, 0, 0.3], elR: [-2.0, 0, 0], hipL: [-1.2, 0, 0], knL: [1.3, 0, 0], hipR: [0.3, 0, 0], knR: [1.1, 0, 0] }],
    // back foot lands: front arm high at the batter, bowling arm down and back
    [0.41, { hy: 0.04, spine: [-0.35, -0.9, 0], neck: [0, 0.8, 0], shL: [-3.0, 0, 0.25], elL: [-0.1, 0, 0], shR: [0.85, 0, -0.3], elR: [-0.15, 0, 0], hipL: [-1.0, 0, 0], knL: [0.6, 0, 0], hipR: [0.35, 0, 0], knR: [0.6, 0, 0] }],
    // front foot braces: front arm pulling down, bowling arm coming up behind
    [0.55, { hy: 0, spine: [-0.18, -0.55, 0], neck: [0, 0.5, 0], shL: [-1.5, 0, 0.35], elL: [-0.5, 0, 0], shR: [2.25, 0, -0.25], elR: [0, 0, 0], hipL: [-0.75, 0, 0], knL: [0.08, 0, 0], hipR: [0.55, 0, 0], knR: [0.5, 0, 0] }],
    // release: arm straight over the top, front arm tucked in at the side
    [0.67, { hy: 0, spine: [0.3, 0.3, 0], neck: [0, 0, 0], shL: [0.45, 0, 0.35], elL: [-0.7, 0, 0], shR: [3.45, 0, -0.12 + arm], elR: [0, 0, 0], hipL: [-0.6, 0, 0], knL: [0.05, 0, 0], hipR: [0.6, 0, 0], knR: [0.6, 0, 0] }],
    // follow-through: the arm sweeps down across the body, back leg swings through
    [0.86, { hy: -0.16, spine: [0.8, 0.6, 0], neck: [-0.3, 0, 0], shL: [0.9, 0, 0.25], elL: [-0.7, 0, 0], shR: [4.85, 0, 0.55], elR: [-0.2, 0, 0], hipL: [-0.15, 0, 0], knL: [0.3, 0, 0], hipR: [-1.0, 0, 0], knR: [0.4, 0, 0] }],
    // and running on: two strides, the arms back into a running swing
    [1.03, { hy: -0.06, spine: [0.45, 0.3, 0], neck: [-0.15, 0, 0], shL: [0.5, 0, 0.15], elL: [-1.0, 0, 0], shR: [5.45, 0, 0.2], elR: [-0.9, 0, 0], hipL: [0.35, 0, 0], knL: [0.7, 0, 0], hipR: [-0.75, 0, 0], knR: [0.5, 0, 0] }],
    [1.2, { hy: -0.02, spine: [0.25, 0.05, 0], shL: [-0.5, 0, 0.1], elL: [-1.2, 0, 0], shR: [6.75, 0, 0], elR: [-1.2, 0, 0], hipL: [-0.65, 0, 0], knL: [0.7, 0, 0], hipR: [0.4, 0, 0], knR: [0.9, 0, 0] }],
  ]);
}

/** ball cradled in both hands at the chest, the way spinners run in */
const SPIN_HOLD = { shL: [-0.95, 0, -0.32], elL: [-1.3, 0, 0], shR: [-0.95, 0, 0.32], elR: [-1.35, 0, 0] };

/** a spinner's moment of stillness at the crease (the "pause" run-up), tall and side-on */
const SPIN_GATHER = {
  hy: 0.01, spine: [-0.05, -0.55, 0], neck: [0, 0.5, 0], shL: [-1.35, 0, -0.15], elL: [-1.0, 0, 0],
  shR: [-1.1, 0, 0.3], elR: [-1.45, 0, 0], hipL: [-0.35, 0, 0], knL: [0.4, 0, 0], hipR: [0.15, 0, 0], knR: [0.2, 0, 0],
};

/**
 * Spinner's delivery: gather jump (height from `hop`), front arm pointing high at the batter while the
 * bowling hand loads behind the hip, a slower arm over the top, then a big pivot on the front foot with
 * the bowling arm wrapping across the body.
 */
function spinBowlClip({ arm = 0, hop = 0.08 }) {
  return keyframes([
    [0, { spine: [0.1, -0.2, 0], ...SPIN_HOLD, hipL: [-0.4, 0, 0], knL: [0.5, 0, 0], hipR: [0.3, 0, 0], knR: [0.6, 0, 0] }],
    // jump into the gather: front knee driven up, chest turned side-on, front arm reaching up
    [0.18, { hy: hop, spine: [-0.15, -1.2, 0], neck: [0, 1.1, 0], shL: [-2.75, 0, 0.2], elL: [-0.2, 0, 0], shR: [0.55, 0, -0.35], elR: [-1.25, 0, 0], hipL: [-1.15, 0, 0], knL: [1.2, 0, 0], hipR: [0.25, 0, 0], knR: [0.55, 0, 0] }],
    // land on the back foot, front leg reaching down the pitch
    [0.3, { hy: 0, spine: [-0.2, -1.05, 0], neck: [0, 1.0, 0], shL: [-2.5, 0, 0.3], elL: [-0.1, 0, 0], shR: [1.5, 0, -0.35], elR: [-0.35, 0, 0], hipL: [-0.75, 0, 0], knL: [0.15, 0, 0], hipR: [0.35, 0, 0], knR: [0.45, 0, 0] }],
    // release: front arm pulled down, bowling arm high over the top
    [0.42, { hy: -0.02, spine: [0.3, 0.25, 0], neck: [-0.05, 0.15, 0], shL: [0.45, 0, 0.5], elL: [-1.05, 0, 0], shR: [3.25, 0, -0.25 + arm], elR: [-0.1, 0, 0], hipL: [-0.45, 0, 0], knL: [0.1, 0, 0], hipR: [0.45, 0, 0], knR: [0.55, 0, 0] }],
    // pivot through: hips and shoulders spin round, back leg swings past, arm wraps across the body
    [0.62, { hy: -0.08, spine: [0.55, 1.15, 0], neck: [-0.25, -0.45, 0], shL: [0.75, 0, 0.45], elL: [-0.8, 0, 0], shR: [4.55, 0, 0.85], elR: [-0.45, 0, 0], hipL: [-0.2, 0, 0], knL: [0.3, 0, 0], hipR: [-0.8, 0, 0], knR: [0.7, 0, 0] }],
    [0.95, { hy: -0.03, spine: [0.25, 0.35, 0], shL: [0.2, 0, 0.15], shR: [5.6, 0, 0.1], elL: [-0.7, 0, 0], elR: [-0.7, 0, 0], hipL: [-0.2, 0, 0], knL: [0.3, 0, 0], hipR: [0.1, 0, 0], knR: [0.4, 0, 0] }],
  ]);
}

const throwClip = keyframes([
  [0, READY],
  [0.18, { hy: -0.05, spine: [-0.1, -0.9, 0], neck: [0, 0.8, 0], shL: [-1.7, 0, 0.3], shR: [2.2, 0, -0.5], elR: [-0.9, 0, 0], hipL: [-0.6, 0, 0], knL: [0.2, 0, 0], hipR: [0.3, 0, 0], knR: [0.5, 0, 0] }],
  [0.3, { hy: -0.05, spine: [0.3, 0.3, 0], neck: [0, 0, 0], shL: [0.4, 0, 0.3], shR: [3.6, 0, -0.1], elR: [0, 0, 0], hipL: [-0.5, 0, 0], knL: [0.2, 0, 0], hipR: [0.4, 0, 0], knR: [0.4, 0, 0] }],
  [0.5, { hy: -0.08, spine: [0.5, 0.5, 0], shL: [0.6, 0, 0.3], shR: [4.5, 0, 0.3], elR: [-0.3, 0, 0], hipL: [-0.3, 0, 0], knL: [0.3, 0, 0], hipR: [-0.3, 0, 0], knR: [0.4, 0, 0] }],
]);

// quick flick from close range
const throwUnderClip = keyframes([
  [0, READY],
  [0.14, { hy: -0.22, spine: [0.65, -0.3, 0], neck: [-0.4, 0.3, 0], shL: [-0.7, 0, 0.3], elL: [-0.4, 0, 0], shR: [0.9, 0, -0.2], elR: [-0.2, 0, 0], hipL: [-0.8, 0, 0.15], knL: [0.9, 0, 0], hipR: [-0.3, 0, -0.15], knR: [0.8, 0, 0] }],
  [0.26, { hy: -0.2, spine: [0.55, 0.2, 0], neck: [-0.3, 0, 0], shL: [-0.5, 0, 0.3], elL: [-0.4, 0, 0], shR: [-1.0, 0, -0.1], elR: [0, 0, 0], hipL: [-0.8, 0, 0.15], knL: [0.9, 0, 0], hipR: [-0.3, 0, -0.15], knR: [0.8, 0, 0] }],
  [0.45, { hy: -0.12, spine: [0.4, 0.3, 0], shL: [-0.5, 0, 0.3], shR: [-1.5, 0, 0], elR: [-0.2, 0, 0], hipL: [-0.5, 0, 0.15], knL: [0.6, 0, 0], hipR: [-0.3, 0, -0.15], knR: [0.5, 0, 0] }],
]);

const pickupClip = keyframes([
  [0, READY],
  [0.18, { hy: -0.32, spine: [1.05, 0, 0], neck: [-0.6, 0, 0], hipL: [-1.0, 0, 0.2], knL: [1.3, 0, 0], hipR: [-0.5, 0, -0.2], knR: [1.0, 0, 0], shR: [-1.0, 0, 0], elR: [-0.2, 0, 0], shL: [-0.6, 0, 0.2], elL: [-0.4, 0, 0] }],
  [0.4, { hy: -0.15, spine: [0.5, 0, 0], neck: [-0.3, 0, 0], hipL: [-0.5, 0, 0.15], knL: [0.6, 0, 0], hipR: [-0.3, 0, -0.15], knR: [0.5, 0, 0], shR: [-0.8, 0, 0], elR: [-0.9, 0, 0], shL: [-0.5, 0, 0.2], elL: [-0.6, 0, 0] }],
]);

const CATCH = { hy: -0.05, spine: [0.1, 0, 0], neck: [-0.4, 0, 0], shL: [-2.1, 0, -0.25], shR: [-2.1, 0, 0.25], elL: [-0.35, 0, 0], elR: [-0.35, 0, 0], hipL: [-0.2, 0, 0.1], knL: [0.25, 0, 0], hipR: [-0.2, 0, -0.1], knR: [0.25, 0, 0] };
const LOWCATCH = { hy: -0.3, spine: [0.85, 0, 0], neck: [-0.7, 0, 0], shL: [-1.1, 0, -0.2], shR: [-1.1, 0, 0.2], elL: [-0.3, 0, 0], elR: [-0.3, 0, 0], hipL: [-0.9, 0, 0.25], knL: [1.2, 0, 0], hipR: [-0.9, 0, -0.25], knR: [1.2, 0, 0] };

const whipClip = keyframes([
  [0, CATCH],
  [0.1, { hy: -0.12, spine: [0.45, 0, 0], neck: [-0.4, 0, 0], shL: [-1.5, 0, -0.25], shR: [-2.5, 0, 0.15], elL: [-0.4, 0, 0], elR: [-0.3, 0, 0], hipL: [-0.5, 0, 0.2], knL: [0.6, 0, 0], hipR: [-0.4, 0, -0.2], knR: [0.5, 0, 0] }],
  [0.22, { hy: -0.32, spine: [1.0, 0, 0], neck: [-0.6, 0, 0], shL: [-0.7, 0, -0.25], shR: [-0.45, 0, 0.1], elL: [-0.4, 0, 0], elR: [0, 0, 0], hipL: [-0.9, 0, 0.25], knL: [1.1, 0, 0], hipR: [-0.7, 0, -0.25], knR: [1.0, 0, 0] }],
  [0.6, { hy: -0.2, spine: [0.6, 0, 0], neck: [-0.4, 0, 0], shL: [-0.6, 0, -0.2], shR: [-0.6, 0, 0.1], elL: [-0.5, 0, 0], elR: [-0.4, 0, 0], hipL: [-0.5, 0, 0.2], knL: [0.6, 0, 0], hipR: [-0.4, 0, -0.2], knR: [0.5, 0, 0] }],
]);

// Diving for the crease: last stride low, launch forward with the bat arm stretched out, land on the
// chest and forearm and slide with the bat flat along the turf over the line; stay down a moment
// (head up, watching the stumps), then push up with the bat, onto one knee, and stand.
const DIVE_GATHER = { hy: -0.15, hips: [0.4, 0, 0], spine: [0.35, 0, 0], neck: [-0.55, 0, 0], hipL: [-1.0, 0, 0.06], knL: [1.1, 0, 0], hipR: [0.45, 0, -0.06], knR: [0.7, 0, 0],
  shL: [-0.9, 0, -0.35], elL: [-0.9, 0, 0], shR: [-1.2, 0, 0.1], elR: [-0.3, 0, 0],
  bat: BATS([-0.14, 0.45, 1.05], [0, -0.55, 1], [-1, 0, 0], [0.5, -1, 0.6], [-0.4, -1, -0.2]) };
const DIVE_STRETCH = { hy: -0.4, hips: [1.15, 0, 0], spine: [0.12, 0, 0], neck: [-0.95, 0, 0], hipL: [0.12, 0, 0.08], knL: [0.45, 0, 0], hipR: [0.3, 0, -0.08], knR: [0.25, 0, 0],
  shL: [-2.3, 0, -0.5], elL: [-0.3, 0, 0], shR: [-2.6, 0, 0.1], elR: [-0.1, 0, 0],
  bat: BATS([-0.15, 0.12, 1.6], [0, -0.12, 1], [-1, 0, 0], [0, -1, 0], [-0.5, -1, 0]) };
const DIVE_PRONE = { hy: -0.6, hips: [1.52, 0, 0], spine: [0.02, 0, 0], neck: [-1.05, 0, 0], hipL: [0.02, 0, 0.1], knL: [0.25, 0, 0], hipR: [0.02, 0, -0.1], knR: [0.4, 0, 0],
  shL: [-2.05, 0, -0.75], elL: [-0.7, 0, 0], shR: [-2.6, 0, 0.1], elR: [-0.1, 0, 0],
  bat: BATS([-0.16, 0.05, 1.62], [0, -0.03, 1], [-1, 0, 0], [0, -1, 0], [-0.5, -1, 0]) };
// still down, head turned to the stumps / umpire
const DIVE_LOOK = merge(DIVE_PRONE, { neck: [-1.0, 0.45, 0], knL: [0.35, 0, 0], knR: [0.5, 0, 0] });
// hands under the shoulders, chest coming up, knees drawn in; the bat is the prop
const DIVE_PUSH = { hy: -0.5, hips: [1.15, 0, 0], spine: [-0.2, 0, 0], neck: [-0.75, 0, 0], hipL: [-0.5, 0, 0.12], knL: [1.5, 0, 0], hipR: [-0.35, 0, -0.12], knR: [1.4, 0, 0],
  shL: [-1.3, 0, -0.25], elL: [-0.25, 0, 0], shR: [-1.3, 0, 0.2], elR: [-0.2, 0, 0],
  bat: BATS([-0.2, 0.22, 0.78], [0, -1, 0.35], [-1, 0, 0], [0, -1, 0], [-0.5, -1, 0]) };
// up on one knee, leaning on the bat
const DIVE_KNEEL = { hy: -0.42, hips: [0.22, 0, 0], spine: [0.38, 0, 0], neck: [-0.35, 0, 0], hipL: [-1.45, 0, 0.1], knL: [1.55, 0, 0], hipR: [0.3, 0, -0.1], knR: [1.65, 0, 0],
  shL: [-0.35, 0, -0.15], elL: [-0.9, 0, 0], shR: [-0.7, 0, 0.15], elR: [-0.3, 0, 0],
  bat: BATS([-0.2, 0.24, 0.55], [0.05, -1, 0.12], [-1, 0, 0], [-0.2, -1, 0.3], [-0.5, -1, 0.2]) };
const DIVE_UP = { hy: -0.03, hips: [0.04, 0, 0], spine: [0.18, 0, 0], neck: [-0.12, 0, 0], hipL: [-0.15, 0, 0.08], knL: [0.25, 0, 0], hipR: [-0.08, 0, -0.08], knR: [0.18, 0, 0],
  shL: [0.05, 0, 0.15], elL: [-0.35, 0, 0], shR: [-0.35, 0, 0.12], elR: [-0.25, 0, 0],
  bat: BATS([-0.18, 0.32, 0.3], [0.02, -1, 0.1], [-1, 0, 0], [-0.2, -1, 0.3], [-0.5, -1, 0.2]) };
const batDiveClip = keyframes([
  [0, DIVE_GATHER],
  [0.2, DIVE_STRETCH],
  [0.36, DIVE_PRONE],
  [0.85, DIVE_PRONE],
  [1.35, DIVE_LOOK],
  [1.8, DIVE_PUSH],
  [2.3, DIVE_KNEEL],
  [2.85, DIVE_UP],
  [3.1, DIVE_UP],
]);

function diveClip(side) {
  const s = side;
  const down = { hy: -0.68, spine: [0.25, 0, s * 1.3], neck: [0, 0, -s * 0.4], shL: [-0.2, 0, s > 0 ? 2.8 : 0.5], shR: [-0.2, 0, s > 0 ? -0.5 : -2.8], elL: [-0.1, 0, 0], elR: [-0.1, 0, 0], hipL: [-0.3, 0, 0.55], knL: [0.5, 0, 0], hipR: [-0.1, 0, -0.55], knR: [0.3, 0, 0] };
  return keyframes([
    [0, READY],
    [0.08, merge(READY, { hy: -0.25, knL: [1.0, 0, 0], knR: [1.0, 0, 0] })],
    [0.26, down],
    [0.95, down],
  ]);
}

const celebrate = (t) => {
  const j = Math.abs(Math.sin(t * 7));
  return { hy: 0.05 + j * 0.12, spine: [-0.15, 0, 0], neck: [-0.3, 0, 0], shL: [-2.9, 0, 0.35 + j * 0.2], shR: [-2.9, 0, -0.35 - j * 0.2], elL: [-0.2, 0, 0], elR: [-0.2, 0, 0], hipL: [-0.2 * j, 0, 0.1], knL: [0.4 * j, 0, 0], hipR: [-0.1, 0, -0.1], knR: [0.3 * j, 0, 0] };
};
const fistPump = (t) => {
  const k = Math.max(0, Math.sin(t * 9));
  return { hy: -0.06 + k * 0.04, spine: [0.2 - k * 0.25, 0, 0], neck: [-0.2, 0, 0], shR: [-1.6 - k * 1.1, 0, -0.2], elR: [-1.9 + k * 1.4, 0, 0], shL: [-0.3, 0, 0.3], elL: [-0.9, 0, 0], hipL: [-0.4, 0, 0.15], knL: [0.6, 0, 0], hipR: [-0.2, 0, -0.15], knR: [0.4, 0, 0] };
};
const clap = (t) => {
  const k = Math.sin(t * 15);
  return { hy: -0.05, spine: [0.15, 0, 0], neck: [-0.15, 0, 0], shL: [-0.75, 0, -0.3 + k * 0.1], shR: [-0.75, 0, 0.3 - k * 0.1], elL: [-1.35 - k * 0.08, 0, 0], elR: [-1.35 - k * 0.08, 0, 0], hipL: [-0.15, 0, 0.12], knL: [0.25, 0, 0], hipR: [-0.15, 0, -0.12], knR: [0.25, 0, 0] };
};
const appeal = (t) => ({ hy: 0.02, spine: [-0.2, 0, 0], neck: [-0.4, 0, 0], shL: [-2.5, 0, 0.6 + Math.sin(t * 9) * 0.1], shR: [-2.5, 0, -0.6], elL: [-0.1, 0, 0], elR: [-0.1, 0, 0] });
const dejected = { spine: [0.35, 0, 0], neck: [0.5, 0, 0], shL: [0.15, 0, 0.55], elL: [-1.8, 0, 0], shR: [0.15, 0, -0.55], elR: [-1.8, 0, 0] };
const raiseBat = (t) => {
  const w = Math.sin(t * 4) * 0.25;
  return { hy: 0, spine: [-0.15, 0.2, 0], neck: [-0.45, 0.2, 0], shR: [-2.95, 0, -0.15 + w * 0.3], elR: [-0.1, 0, 0], shL: [-2.3, 0, 0.6 + w], elL: [-0.2, 0, 0], hipL: [-0.1, 0, 0.1], hipR: [0.05, 0, -0.1] };
};
const gloves = (t) => {
  const k = Math.sin(t * 3.2) * 0.12;
  // bat hangs from the right hand while the left hand tugs at the glove strap
  return { hy: -0.01, spine: [0.14, 0.1, 0], neck: [0.3, -0.1, 0], shR: [-0.35, 0, 0.12], elR: [-0.45, 0, 0], shL: [-0.85, 0, -0.75 + k], elL: [-1.35 - k, 0, 0], hipL: [0, 0, 0.08], hipR: [0, 0, -0.08] };
};
const leanBat = (t) => {
  const k = Math.sin(t * 1.3) * 0.05;
  return { hy: -0.02, spine: [0.1, 0, k], neck: [-0.05, 0, 0], shL: [-0.45, 0, -0.32], elL: [-0.25, 0, 0], shR: [-0.42, 0, 0.26], elR: [-0.2, 0, 0], hipL: [0.05, 0, 0.14 + k], knL: [0.08, 0, 0], hipR: [-0.05, 0, -0.06], knR: [0.15, 0, 0] };
};

/** procedural locomotion: walk (<2.6 m/s), jog and sprint, with optional arm styles */
function locoPose(phase, speed, { carry = false, arms = null, spin = null } = {}) {
  if (spin !== null && spin !== undefined) return spinRunPose(phase, speed, spin);
  const s = Math.sin(phase), c = Math.cos(phase);
  let p;
  if (speed < 2.6) {
    const a = clamp(speed / 2.6, 0.35, 1);
    p = {
      hy: -0.005 - Math.abs(c) * 0.02 * a,
      hips: [0, s * 0.06 * a, 0],
      spine: [0.04, -s * 0.06 * a, 0],
      hipL: [-0.42 * s * a, 0, 0.03], hipR: [0.42 * s * a, 0, -0.03],
      knL: [0.06 + 0.6 * a * Math.max(0, -Math.sin(phase + 0.5)), 0, 0],
      knR: [0.06 + 0.6 * a * Math.max(0, Math.sin(phase + 0.5)), 0, 0],
      shL: [0.35 * s * a, 0, 0.1], shR: [-0.35 * s * a, 0, -0.1],
      elL: [-0.25, 0, 0], elR: [-0.25, 0, 0],
    };
  } else {
    const a = clamp(speed / 7.5, 0.4, 1);
    p = {
      hy: -0.03 - Math.abs(c) * 0.06 * a,
      hips: [0, s * 0.1 * a, 0],
      spine: [0.12 + 0.2 * a, -s * 0.12 * a, 0],
      neck: [-0.12 - 0.15 * a, 0, 0],
      hipL: [-0.95 * s * a, 0, 0.03], hipR: [0.95 * s * a, 0, -0.03],
      knL: [0.3 + 1.35 * a * Math.max(0, -Math.sin(phase + 0.9)), 0, 0],
      knR: [0.3 + 1.35 * a * Math.max(0, Math.sin(phase + 0.9)), 0, 0],
      shL: [0.85 * s * a, 0, 0.12], shR: [-0.85 * s * a, 0, -0.12],
      elL: [-1.45, 0, 0], elR: [-1.45, 0, 0],
    };
  }
  if (carry) { p.shR = [-0.55 - 0.2 * s, 0, -0.12]; p.elR = [-0.6, 0, 0]; }
  if (arms === 'out') { // "aeroplane" celebration
    p.shL = [0, 0, 1.45 + s * 0.1]; p.shR = [0, 0, -1.45 + s * 0.1]; p.elL = [0, 0, 0]; p.elR = [0, 0, 0];
    p.spine = [0.1, 0, s * 0.15];
  }
  return p;
}

/**
 * Spinner run-up stride. Shorter and more upright than a fast bowler's, ball held at the chest,
 * shoulders slightly side-on. style: 0 classic walk-in, 1 bouncy angled approach (leg-spinner),
 * 2 bounding strides, 3 short stop-start walk.
 */
function spinRunPose(phase, speed, style) {
  const s = Math.sin(phase), c = Math.cos(phase);
  const a = clamp(speed / 5, 0.3, 0.75);
  const bouncy = style === 1 || style === 2;
  const lift = style === 2 ? 0.55 : style === 1 ? 0.35 : 0;
  // bouncy styles push up off each foot (|sin| peaks mid-stride), others just dip a little
  const hy = bouncy ? -0.03 + Math.abs(s) * (style === 2 ? 0.09 : 0.06) : -0.02 - Math.abs(c) * 0.03 * a;
  const bob = Math.sin(phase * 2) * 0.06;
  return {
    hy,
    hips: [0, s * 0.08 * a, 0],
    spine: [0.08 + 0.1 * a, -0.22 - s * 0.06 * a, 0],
    neck: [-0.08, 0.2, 0],
    hipL: [-0.8 * s * a, 0, 0.03], hipR: [0.8 * s * a, 0, -0.03],
    knL: [0.2 + (1.1 * a + lift) * Math.max(0, -Math.sin(phase + 0.9)), 0, 0],
    knR: [0.2 + (1.1 * a + lift) * Math.max(0, Math.sin(phase + 0.9)), 0, 0],
    shL: [SPIN_HOLD.shL[0] + bob, 0, SPIN_HOLD.shL[2]], elL: SPIN_HOLD.elL,
    shR: [SPIN_HOLD.shR[0] + bob, 0, SPIN_HOLD.shR[2]], elR: SPIN_HOLD.elR,
  };
}

const umpireOut = { shR: [-3.05, 0, 0.1], elR: [0, 0, 0], shL: [0, 0, 0.1], elL: [-0.15, 0, 0] };
const umpireSix = { shR: [-3.0, 0, -0.15], shL: [-3.0, 0, 0.15], elL: [0, 0, 0], elR: [0, 0, 0] };
// four: the arm out in front at waist-to-chest height, waved from side to side across the body
// (an arm held straight out sideways would be the no-ball signal)
const umpireFour = (t) => ({ spine: [0.06, 0, 0], shR: [-1.2, 0, 0.25 + Math.sin(t * 6.5) * 0.55], elR: [-0.18, 0, 0], shL: [0, 0, 0.1], elL: [-0.15, 0, 0] });
// referral to the third umpire: both index fingers draw a TV screen in the air
// drawn once, deliberately (2 s), then the hands stay together at the bottom of the "screen"
const umpireTV = (t) => {
  const k = Math.min(1, t / 2.0) * 0.999;
  // corners: top-left, top-right, bottom-right, bottom-left (hands mirror each other)
  const w = k < 0.25 ? k / 0.25 : k < 0.5 ? 1 : k < 0.75 ? 1 - (k - 0.5) / 0.25 : 0;
  const h = k < 0.25 ? 0 : k < 0.5 ? (k - 0.25) / 0.25 : k < 0.75 ? 1 : 1 - (k - 0.75) / 0.25;
  return { shL: [-1.45 + h * 0.45, 0, -0.15 + w * 0.55], shR: [-1.45 + h * 0.45, 0, 0.15 - w * 0.55], elL: [-0.35, 0, 0], elR: [-0.35, 0, 0], neck: [0.1, 0, 0] };
};
const umpireWide = { shR: [0, 0, -1.55], shL: [0, 0, 1.55], elL: [0, 0, 0], elR: [0, 0, 0] };

/** clip registry: name -> (params) => { fn(t), dur, loop } */
const CLIPS = {
  idle: () => ({ fn: (t) => merge(STAND, { spine: [0.02 + Math.sin(t * 2) * 0.015, 0, 0] }), dur: Math.PI, loop: true }),
  stance: (p) => ({ fn: stanceFn(p), dur: 1.9 * 6, loop: true }),
  shuffle: (p) => ({ fn: shuffleFn(p), dur: 0.46, loop: true }),
  stanceLift: (p) => ({ fn: () => liftOf(STANCES[p.style || 0] || STANCE), dur: 1, loop: true }),
  ready: () => ({ fn: () => READY, dur: 1, loop: true }),
  keep: () => ({ fn: () => KEEP, dur: 1, loop: true }),
  // between balls: hands on knees, breathing, the odd look round the field
  keepWait: () => ({ fn: (t) => merge(KEEP_WAIT, { spine: [0.5 + Math.sin(t * 1.6) * 0.02, 0, 0], neck: [-0.5, Math.sin(t * 0.5) * 0.25, 0] }), dur: Math.PI * 4, loop: true }),
  keepRise: () => ({ fn: keyframes([[0, KEEP], [0.25, CATCH]]), dur: 0.25 }),
  drive: (p) => ({ fn: driveClip(p), dur: 1.65 }),
  // down on one knee, bat swept flat across the line to leg
  sweep: (p) => ({ fn: horizClip({ ...p, kind: 'sweep' }), dur: 1.55 }),
  // short and wide: bat angled up to run the ball over the slips
  upperCut: (p) => ({ fn: horizClip({ ...p, kind: 'upperCut' }), dur: 1.55 }),
  // full ball: crouch and flip it over the keeper
  scoop: (p) => ({ fn: horizClip({ ...p, kind: 'scoop' }), dur: 1.55 }),
  // wristy whip off the pads through midwicket
  flick: (p) => ({ fn: driveClip({ ...p, finish: 'wrap' }), dur: 1.65 }),
  // big front stride and a high finish through the covers
  coverDrive: (p) => ({ fn: driveClip({ ...p, stride: COVER_STRIDE }), dur: 1.65 }),
  pull: (p) => ({ fn: horizClip({ ...p, kind: 'pull' }), dur: 1.55 }),
  cut: (p) => ({ fn: horizClip({ ...p, kind: 'cut' }), dur: 1.55 }),
  defend: (p) => ({ fn: defendClip(p), dur: 1.3 }),
  leave: (p) => ({ fn: leaveClip(p), dur: 1.35 }),
  bowl: (p) => ({ fn: fastBowlClip(p), dur: 1.2 }),
  bowlSpin: (p) => ({ fn: spinBowlClip(p), dur: 0.95 }),
  throw: () => ({ fn: throwClip, dur: 0.5 }),
  throwUnder: () => ({ fn: throwUnderClip, dur: 0.45 }),
  pickup: () => ({ fn: pickupClip, dur: 0.4 }),
  catch: () => ({ fn: () => CATCH, dur: 1, loop: true }),
  lowcatch: () => ({ fn: () => LOWCATCH, dur: 1, loop: true }),
  whip: () => ({ fn: whipClip, dur: 0.6 }),
  batDive: () => ({ fn: batDiveClip, dur: 3.1, groundBody: true }),
  dive: (p) => ({ fn: diveClip(p.side || 1), dur: 0.95 }),
  celebrate: () => ({ fn: celebrate, dur: Math.PI * 2, loop: true }),
  fistPump: () => ({ fn: fistPump, dur: (Math.PI * 2 / 9) * 4, loop: true }),
  clap: () => ({ fn: clap, dur: (Math.PI * 2 / 18) * 6, loop: true }),
  appeal: () => ({ fn: appeal, dur: Math.PI * 2, loop: true }),
  dejected: () => ({ fn: () => dejected, dur: 1, loop: true }),
  raiseBat: () => ({ fn: raiseBat, dur: Math.PI * 2, loop: true }),
  gloves: () => ({ fn: gloves, dur: (Math.PI * 2 / 3.2) * 2, loop: true }),
  leanBat: () => ({ fn: leanBat, dur: Math.PI * 2 / 1.3, loop: true }),
  run: (p) => ({ fn: null, run: true, carry: !!p.carry, arms: p.arms || null, spin: p.spin ?? null, dur: 1, loop: true }),
  // up from a dive: knee down, then rising into the ready position for the throw
  diveRise: () => ({ fn: keyframes([[0, LOWCATCH], [0.18, merge(LOWCATCH, { hy: -0.22, spine: [0.55, 0, 0] })], [0.38, READY]]), dur: 0.38 }),
  spinGather: () => ({ fn: () => SPIN_GATHER, dur: 1, loop: true }),
  umpOut: () => ({ fn: () => umpireOut, dur: 1, loop: true }),
  umpSix: () => ({ fn: () => umpireSix, dur: 1, loop: true }),
  umpFour: () => ({ fn: umpireFour, dur: Math.PI * 2, loop: true }),
  umpWide: () => ({ fn: () => umpireWide, dur: 1, loop: true }),
  umpTV: () => ({ fn: umpireTV, dur: 2.0 }),
  // struck by the ball: doubled over, a glove at the helmet
  hurt: () => ({ fn: (t) => ({ hy: -0.12, spine: [0.55 + Math.sin(t * 2) * 0.05, 0, 0], neck: [0.35, 0, 0], shL: [-2.3, 0, -0.35], elL: [-2.1, 0, 0], shR: [-0.3, 0, -0.15], elR: [-0.4, 0, 0], hipL: [-0.4, 0, 0.1], knL: [0.6, 0, 0], hipR: [-0.35, 0, -0.1], knR: [0.55, 0, 0] }), dur: Math.PI, loop: true }),
  // physio checking a player: leaning in, hands up at head height
  check: () => ({ fn: (t) => ({ hy: -0.05, spine: [0.3, 0, 0], neck: [-0.25, 0, 0], shL: [-1.6 + Math.sin(t * 3) * 0.08, 0, -0.25], elL: [-0.9, 0, 0], shR: [-1.6, 0, 0.25], elR: [-0.9, 0, 0], hipL: [-0.25, 0, 0.08], knL: [0.3, 0, 0], hipR: [-0.25, 0, -0.08], knR: [0.3, 0, 0] }), dur: Math.PI * 2, loop: true }),
  // walking off: head bowed, bat under the arm
  walkOff: () => ({ fn: null, run: true, carry: true, arms: null, spin: null, dur: 1, loop: true }),
  shakeHead: () => ({ fn: (t) => ({ neck: [0, Math.sin(t * 9) * 0.35, 0], shL: [0, 0, 0.1], shR: [0, 0, -0.1] }), dur: 1.2, loop: true }),
};

/** every animation clip name (the dev character viewer lists them) */
export const CLIP_NAMES = Object.keys(CLIPS);

const _lodP = new THREE.Vector3();
export class Humanoid {
  /** every live character, for the detail switch; config: lowShadows = low-detail copies cast shadows */
  static all = new Set();
  static config = { lowShadows: true };

  /**
   * Show each character in full detail only when it is big enough on screen for the detail to show
   * (minPx: its height in pixels), else its low-detail copy. Hysteresis keeps it from flickering.
   */
  static updateDetail(camera, screenH, minPx = 110) {
    const k = screenH / (2 * Math.tan((camera.fov * Math.PI) / 360));
    for (const h of Humanoid.all) {
      h.j.hips.getWorldPosition(_lodP);
      if (h.mirror) _lodP.x = -_lodP.x;
      const d = Math.max(0.1, _lodP.distanceTo(camera.position));
      const px = (1.8 * h.root.scale.y * k) / d;
      h.setDetail(px > minPx * (h.detailHi ? 0.8 : 1));
    }
  }

  /** whether the low-detail copies cast shadows (also for characters made later) */
  static setLowShadows(on) {
    Humanoid.config.lowShadows = on;
    for (const h of Humanoid.all) for (const m of h.lodLo) m.castShadow = on;
  }

  setDetail(hi) {
    if (hi === this.detailHi) return;
    this.detailHi = hi;
    for (const m of this.lodHi) m.visible = hi;
    for (const m of this.lodLo) m.visible = !hi;
  }

  /**
   * opts: { shirt, secondary, trousers, skin, head: 'helmet'|'cap'|'hat'|'none', gearColor, hatColor,
   *         pads, gloves, bat, keeper, umpire, longSleeve, batColor, gripColor, stickerColor, stickerHi, gloveColor,
   *         name, number, plainShirt, look: { height, width, hair, hairColor, beard, shades, bands, longSleeve, stance, arm } }
   */
  constructor(o = {}) {
    this.o = o;
    const look = o.look || {};
    this.root = new THREE.Group();
    this.root.userData.humanoid = true;
    const J = (this.j = {});

    const skin = o.skin || '#c58c5c';
    const skinDark = '#' + new THREE.Color(skin).multiplyScalar(0.82).getHexString();
    const shirt = o.shirt || '#2255cc';
    const sec = o.secondary || '#ffffff';
    const trousers = o.trousers || '#f2f2f2';
    const gear = o.gearColor || '#1a2a55';
    const hairC = look.hairColor || '#1a1410';
    const width = look.width || 1;

    const g = (name, parent, x, y, z) => { const n = new THREE.Group(); n.position.set(x, y, z); parent.add(n); J[name] = n; return n; };
    const hips = g('hips', this.root, 0, 0.95, 0);
    const spine = g('spine', hips, 0, 0.07, 0);
    g('neck', spine, 0, 0.53, 0);
    for (const side of ['L', 'R']) {
      const sx = side === 'L' ? 1 : -1;
      const sh = g('sh' + side, spine, sx * 0.2 * width, 0.44, 0);
      const el = g('el' + side, sh, 0, -0.29, 0);
      g('hand' + side, el, 0, -0.27, 0);
      const hip = g('hip' + side, hips, sx * 0.1, -0.05, 0);
      // yaw first: a leg turned towards the bowler then flexes (and its knee bends) that way.
      // Identical to the default order whenever the yaw is zero.
      hip.rotation.order = 'YXZ';
      g('kn' + side, hip, 0, -0.44, 0);
    }

    // jersey (own textured mesh)
    this.jerseyCanvas = document.createElement('canvas');
    this.jerseyCanvas.width = 256;
    this.jerseyCanvas.height = 256;
    drawJersey(this.jerseyCanvas, { primary: shirt, secondary: sec, name: o.name, number: o.number ?? '', plain: o.plainShirt });
    this.jerseyTex = new THREE.CanvasTexture(this.jerseyCanvas);
    this.jerseyTex.colorSpace = THREE.SRGBColorSpace;
    this.jerseyTex.anisotropy = 4;
    const torsoGeo = new THREE.LatheGeometry(TORSO_PTS, 20);
    torsoGeo.scale(width, 1, 0.68);
    this.jerseyMat = new THREE.MeshStandardMaterial({ map: this.jerseyTex, roughness: 0.8, side: THREE.DoubleSide });
    this.torso = new THREE.Mesh(torsoGeo, this.jerseyMat);
    this.torso.castShadow = true;
    spine.add(this.torso);

    // the body is built twice: in full detail, and as a low-detail copy (LOW) for when the character
    // is small on screen; both hang off the same joints and one of them is shown (setDetail)
    const build = (low) => {
      LOW = low;
      const parts = {};
      const add = (joint, geo) => (parts[joint] = parts[joint] || []).push(geo);
      // ---- pelvis & torso
      add('hips', piece(G.ball(0.16, 12, 8), trousers, [0, 0.01, 0], [0, 0, 0], [1.05 * width, 0.72, 0.72]));
      add('hips', piece(G.cyl(0.152 * width, 0.152 * width, 0.035, 14), '#1d1d1d', [0, 0.075, 0], [0, 0, 0], [1, 1, 0.72]));
      add('spine', piece(G.ball(0.072, 10, 8), shirt, [0.19 * width, 0.44, 0]));
      add('spine', piece(G.ball(0.072, 10, 8), shirt, [-0.19 * width, 0.44, 0]));
      if (!o.plainShirt) add('spine', piece(G.torus(0.068, 0.016), sec, [0, 0.545, 0.008], [Math.PI / 2, 0, 0], [1, 0.85, 1]));

      // ---- head
      const hy = 0.14;
      add('neck', piece(G.cyl(0.045, 0.052, 0.12, 10), skin, [0, 0.03, 0]));
      const fz = (x, y) => faceZ(x, y) + HEAD_C.z; // front of the face, neck space (y relative to the head centre)
      const hair = look.hair || 'short';
      const hasHair = o.head !== 'helmet' && hair !== 'bald';
      add('neck', headPainted(skin, hairC, !!look.beard, hasHair));
      const lid = '#' + new THREE.Color(skin).multiplyScalar(0.88).getHexString();
      const lipC = '#' + new THREE.Color(skin).lerp(new THREE.Color('#8a4a42'), 0.32).getHexString();
      const browC = '#' + new THREE.Color(hairC).lerp(new THREE.Color(skin), 0.15).getHexString();
      // ears, close to the head
      for (const sx of [1, -1]) add('neck', piece(G.ball(0.019, 10, 8), skin, [sx * 0.086, hy - 0.006, -0.01], [0, sx * 0.35, 0], [0.4, 1.15, 0.8]));
      // eyes set into the sockets: almond whites, dark irises, upper lids; thin brows
      for (const sx of [1, -1]) {
        const ex = sx * 0.031, ey = 0.014, ez = fz(ex, ey);
        add('neck', piece(G.ball(0.0105, 12, 8), '#ece6dc', [ex, hy + ey, ez - 0.003], [0, 0, 0], [1.3, 0.68, 0.5]));
        add('neck', piece(G.ball(0.0066, 10, 8), '#2b1b12', [ex, hy + ey - 0.0005, ez - 0.0006], [0, 0, 0], [1, 1, 0.55]));
        if (!LOW) add('neck', piece(new THREE.SphereGeometry(0.0118, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), lid, [ex, hy + ey + 0.0032, ez - 0.0042], [-0.2, 0, 0], [1.25, 0.42, 0.55]));
        const by = 0.033;
        if (!LOW) add('neck', seg([sx * 0.017, hy + by, fz(sx * 0.017, by) + 0.0006], [sx * 0.045, hy + by + 0.002, fz(sx * 0.045, by) + 0.0002], 0.0026, browC));
      }
      // nose: a bridge widening down to the tip, and the wings either side of it
      const nz0 = fz(0, 0.022), nzT = fz(0, -0.016);
      add('neck', cone([0, hy + 0.022, nz0 - 0.004], [0, hy - 0.011, nzT + 0.006], 0.0058, 0.0098, skin, 0.75));
      add('neck', piece(G.ball(0.0092, 10, 8), skin, [0, hy - 0.014, nzT + 0.006], [0, 0, 0], [1.15, 0.88, 0.85]));
      if (!LOW) for (const sx of [1, -1]) add('neck', piece(G.ball(0.0072, 8, 6), skin, [sx * 0.0115, hy - 0.017, nzT + 0.0005], [0, 0, 0], [1, 0.8, 1]));
      // mouth: a thin upper lip, a fuller lower lip, a dark line between
      const mz = fz(0, -0.046);
      add('neck', piece(G.ball(0.0125, 12, 8), lipC, [0, hy - 0.0425, mz - 0.0035], [0, 0, 0], [1.15, 0.26, 0.45]));
      add('neck', piece(G.ball(0.0115, 12, 8), lipC, [0, hy - 0.0505, mz - 0.0035], [0, 0, 0], [1.05, 0.36, 0.5]));
      if (!LOW) add('neck', piece(G.box(0.024, 0.0012, 0.003), '#4a2a24', [0, hy - 0.0465, mz - 0.0004]));
      if (look.shades && o.head !== 'helmet') {
        for (const sx of [1, -1]) add('neck', piece(G.box(0.032, 0.02, 0.006), '#0c0c10', [sx * 0.031, hy + 0.015, fz(sx * 0.031, 0.015) + 0.006]));
        add('neck', piece(G.box(0.17, 0.005, 0.005), '#0c0c10', [0, hy + 0.024, fz(0, 0.024) + 0.005]));
      }
      if (hasHair) {
        // hair volume only where nothing covers it (under a cap or hat the hair is just painted on)
        if (!o.head || o.head === 'none') add('neck', piece(hairShell(0.003, hair === 'short' || hair === 'spiky' ? 0.01 : 0.007), hairC));
        if (hair === 'spiky' && (!o.head || o.head === 'none')) for (let k = 0; k < 5; k++) add('neck', piece(G.cyl(0, 0.024, 0.05, 5), hairC, [(k - 2) * 0.028, hy + 0.112, -0.01 + (k % 2) * 0.025], [-0.3, 0, (k - 2) * 0.2]));
        if (hair === 'bun' && o.head !== 'hat') add('neck', piece(G.ball(0.04, 10, 8), hairC, [0, hy + 0.07, -0.1]));
        if (hair === 'long') add('neck', piece(G.ball(0.088, 12, 8), hairC, [0, hy - 0.04, -0.045], [0, 0, 0], [0.98, 1.05, 0.72]));
      }

      if (o.head === 'helmet') {
        for (const g of helmet(gear, sec)) add('neck', g);
      } else if (o.head === 'cap') {
        // a fitted cap: crown hugging the skull, a curved peak over the eyes, a button on top
        add('neck', piece(G.dome(0.1, Math.PI * 0.5), gear, [0, hy + 0.026, -0.004], [-0.14, 0, 0], [0.96, 0.86, 1.07]));
        add('neck', piece(new THREE.CylinderGeometry(0.082, 0.082, 0.006, 20, 1, false, -Math.PI / 2, Math.PI), gear, [0, hy + 0.04, 0.062], [0.12, 0, 0], [0.95, 1, 0.85]));
        add('neck', piece(G.ball(0.008, 6, 4), gear, [0, hy + 0.11, -0.012]));
      } else if (o.head === 'hat') {
        const hc = o.hatColor || '#f2ecd8';
        add('neck', piece(G.cyl(0.2, 0.2, 0.014, 20), hc, [0, hy + 0.055, 0]));
        add('neck', piece(G.cyl(0.1, 0.118, 0.1, 16), hc, [0, hy + 0.1, 0]));
        add('neck', piece(G.cyl(0.119, 0.119, 0.02, 16), o.umpire ? '#222222' : sec, [0, hy + 0.07, 0]));
      }

      // ---- arms
      const sleeve = look.longSleeve || o.longSleeve;
      for (const side of ['L', 'R']) {
        add('sh' + side, piece(G.cap(0.056, 0.07), shirt, [0, -0.055, 0]));
        add('sh' + side, piece(G.cap(0.046, 0.19), sleeve ? shirt : skin, [0, -0.16, 0]));
        if (!sleeve && !o.plainShirt) add('sh' + side, piece(G.torus(0.054, 0.01), sec, [0, -0.115, 0], [Math.PI / 2, 0, 0]));
        add('el' + side, piece(G.cap(0.041, 0.18), sleeve ? shirt : skin, [0, -0.13, 0]));
        if (look.bands && !o.gloves && !o.keeper) add('el' + side, piece(G.cyl(0.047, 0.047, 0.045, 10), sec, [0, -0.23, 0]));
        if (o.gloves && !o.keeper) {
          // batting-glove gauntlet: on the end of the forearm (it follows the arm, not the bent wrist)
          const accent = o.gloveColor || sec;
          add('el' + side, piece(G.cyl(0.05, 0.046, 0.08, 14), '#f7f7f5', [0, -0.232, 0]));
          add('el' + side, piece(G.cyl(0.052, 0.052, 0.024, 14), accent, [0, -0.222, 0]));
        }
        const hand = 'hand' + side;
        // Hand space: -y runs on from the forearm to the fingers, +z is the thumb side, the back of the
        // hand faces outward (sx) and the palm in towards the body.
        const sx = side === 'L' ? 1 : -1;
        const gl = (geo, col, p, r, sc) => add(hand, piece(geo, col, p, r, sc));
        if (o.keeper) {
          for (const g of keeperGlove(sx, gear)) add(hand, g);
        } else if (o.bat) {
          // batters: hands closed round the handle, in batting gloves or bare; the top hand also has a
          // relaxed version for when it lets go of the bat (shown instead of an empty fist)
          const accent = o.gloveColor || sec;
          for (const g of gripHand(sx, { glove: !!o.gloves, skin, accent })) add(hand, g);
          if (side === 'L') for (const g of bareHand(sx, skin, { glove: !!o.gloves, accent, curl: 0.9 })) add('handLfree', g);
        } else {
          for (const g of bareHand(sx, skin, { glove: !!o.gloves, accent: o.gloveColor || sec, curl: o.umpire ? 0.7 : 1 })) add(hand, g);
          // the umpire's right hand also comes as a pointing finger, shown for the out signal
          if (o.umpire && side === 'R') for (const g of bareHand(sx, skin, { point: true })) add('handRpoint', g);
        }
      }

      // ---- legs
      for (const side of ['L', 'R']) {
        add('hip' + side, piece(G.cap(0.076, 0.28), trousers, [0, -0.2, 0]));
        const kn = 'kn' + side;
        add(kn, piece(G.cap(0.058, 0.3), trousers, [0, -0.2, 0]));
        if (o.pads) {
          add(kn, piece(G.box(0.165, 0.46, 0.085), '#f6f6f4', [0, -0.2, 0.055]));
          add(kn, piece(G.cyl(0.055, 0.055, 0.17, 10), '#f6f6f4', [0, 0.02, 0.06], [0, 0, Math.PI / 2]));
          for (const x of [-0.045, 0, 0.045]) add(kn, piece(G.box(0.012, 0.4, 0.014), '#d9d9d6', [x, -0.21, 0.1]));
          add(kn, piece(G.box(0.17, 0.025, 0.09), gear, [0, -0.1, 0.06]));
        }
        for (const g of o.umpire ? shoe('#1e1f22', '#3a3c42', '#151618', '#2a2b2e') : shoe('#f3f3f1', sec)) add(kn, g);
      }
      LOW = false;
      return parts;
    };
    // ---- merge each joint's parts into one mesh per detail level (keeps draw calls low on phones).
    // Full detail: one mesh per part, in a group on its joint. Low detail: every part (and the bat) in a
    // single skinned mesh whose bones are those same groups, so a far-off character is one draw call
    // and still moves with its joints. The hand variants (top hand gripping or free, the umpire's open
    // or pointing hand) are switched by their group's scale, so the replay recorders carry it.
    const hiParts = build(false), loParts = build(true);
    this.meshes = []; this.lodHi = []; this.lodLo = [];
    const merged = (list) => {
      for (const p of list) if (p.attributes.uv) p.deleteAttribute('uv'); // vertex colours only
      const geo = mergeGeometries(list, false);
      for (const p of list) p.dispose();
      return geo;
    };
    const lowParts = []; // [geometry, bone]
    let pointGrp = null;
    for (const [joint, list] of Object.entries(hiParts)) {
      const grp = new THREE.Group();
      (joint === 'handLfree' ? J.handL : joint === 'handRpoint' ? J.handR : J[joint]).add(grp);
      const m = new THREE.Mesh(merged(list), BODY_MAT);
      m.castShadow = true;
      grp.add(m);
      this.meshes.push(m); this.lodHi.push(m);
      if (loParts[joint]) lowParts.push([merged(loParts[joint]), grp]);
      if (joint === 'neck') this.headGroup = grp;
      if (joint === 'handL') this.handGripL = grp;
      if (joint === 'handLfree') this.handFreeL = grp;
      if (joint === 'handR') this.handOpenR = grp;
      if (joint === 'handRpoint') { this.handPointR = grp; pointGrp = grp; }
    }

    // ---- bat
    if (o.bat) {
      // the bat's own colours (willow, grip, stickers), never the team's: the gloves wear those
      const bo = { willow: o.batColor || '#e9d3a2', grip: o.gripColor || '#232428', sticker: o.stickerColor || '#151515', stickerHi: o.stickerHi || '#c9ccd2' };
      const bat = new THREE.Group(); // the full-detail bat; the low-detail one is in the skinned body
      const batHi = new THREE.Mesh(batGeometry(bo), BODY_MAT);
      batHi.castShadow = true;
      bat.add(batHi);
      this.lodHi.push(batHi);
      this.meshes.push(batHi);
      // the handle runs through the bottom hand's fist: bat +y (towards the top of the handle) out of
      // the little-finger side, the face looking the way the palm does; the grip sits 0.1 m below
      // the top hand's (TOP_GRIP)
      bat.quaternion.copy(BAT_IN_HAND);
      bat.position.set(GRIP_C[0], GRIP_C[1], 0).addScaledVector(new THREE.Vector3(0, 1, 0).applyQuaternion(BAT_IN_HAND), 0.1);
      J.handR.add(bat);
      this.bat = bat;
      LOW = true; const batLo = batGeometry(bo); LOW = false;
      lowParts.push([batLo, bat]);
    }

    // ---- the low-detail body: one skinned mesh, bound in the pose the character was built in
    this.root.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(this.root.matrixWorld).invert(), rel = new THREE.Matrix4();
    const bones = [], geos = [];
    lowParts.forEach(([geo, bone], i) => {
      geo.applyMatrix4(rel.multiplyMatrices(invRoot, bone.matrixWorld));
      const n = geo.attributes.position.count;
      const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
      for (let k = 0; k < n; k++) { si[k * 4] = i; sw[k * 4] = 1; }
      geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
      geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
      bones.push(bone); geos.push(geo);
    });
    const body = new THREE.SkinnedMesh(merged(geos), BODY_MAT);
    this.root.add(body);
    body.updateMatrixWorld(true);
    body.bind(new THREE.Skeleton(bones), body.matrixWorld);
    // fixed bounds round the whole figure (limbs and bat move within them), for frustum culling
    body.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 2.6);
    body.castShadow = Humanoid.config.lowShadows;
    body.visible = false;
    this.lodLo.push(body);
    this.meshes.push(body);
    this.lowBody = body;
    if (pointGrp) pointGrp.scale.setScalar(1e-4); // after binding (the pointing hand starts hidden)
    this.detailHi = true;

    this.root.scale.setScalar(look.height || 1);
    Humanoid.all.add(this);
    if (o.lefty) this.setMirror();

    const st = { style: look.stance || 0 };
    const arm = { arm: look.arm || 0 };
    this.defaults = { stance: st, stanceLift: st, shuffle: st, drive: st, pull: st, cut: st, defend: st, leave: st, sweep: st, upperCut: st, scoop: st, flick: st, coverDrive: st, bowl: arm, bowlSpin: arm };

    this.cur = {};
    for (const j of JOINTS) this.cur[j] = [0, 0, 0];
    this.cur.hy = 0;
    this.anim = null;
    this.blendFrom = null;
    this.blendT = 1;
    this.blendDur = 0.15;
    this.runPhase = Math.random() * 6;
    this.runSpeed = 0;
    this.play('idle');
  }

  /** redraw the shirt for a different player (batters swap in and out) */
  setJersey(name, number) {
    if (this.o.plainShirt) return;
    drawJersey(this.jerseyCanvas, { primary: this.o.shirt, secondary: this.o.secondary || '#ffffff', name, number });
    this.jerseyTex.needsUpdate = true;
  }

  play(name, params = {}, { blend = 0.15, speed = 1, onEnd = null, force = false, startAt = 0 } = {}) {
    const full = { ...(this.defaults[name] || {}), ...params };
    const key = JSON.stringify(full);
    if (!force && this.anim && this.animName === name && this.anim.loop && key === this._lastParams) return;
    const clip = CLIPS[name](full);
    const snap = { hy: this.cur.hy, bat: this.cur.bat || null };
    for (const j of JOINTS) snap[j] = this.cur[j].map(wrapAngle);
    this.blendFrom = snap;
    this.wristFrom = this.j.handR.quaternion.clone();
    this.blendT = blend > 0 ? 0 : 1;
    this.blendDur = blend;
    this.anim = { ...clip, t: startAt, speed, onEnd };
    this.animName = name;
    this._lastParams = key;
  }

  update(dt) {
    const a = this.anim;
    if (!a) return;
    a.t += dt * a.speed;
    let ended = false;
    if (!a.loop && a.t >= a.dur) { a.t = a.dur; ended = true; }
    let pose;
    if (a.run) {
      const sp = this.runSpeed;
      const freq = sp < 2.6 ? 0.55 + sp * 0.22 : 1.15 + sp * 0.13;
      this.runPhase += dt * Math.PI * 2 * freq;
      pose = locoPose(this.runPhase, sp, a);
    } else {
      pose = a.fn(a.loop ? a.t % a.dur : a.t);
    }
    if (this.poseOverride) pose = { ...pose, ...this.poseOverride }; // dev pose viewer
    if (!this.bat && pose.bat) pose = { ...pose, bat: null };
    let wrist = null;
    if (this.blendT < 1) {
      this.blendT = Math.min(1, this.blendT + dt / this.blendDur);
      const w = smooth(this.blendT), from = this.blendFrom;
      if (pose.bat && !from.bat) {
        // into a bat-led pose from a joint-angle one: solve it, then blend the resulting arm angles
        this.applyPose(pose);
        pose = { ...pose, bat: null };
        for (const j of ARM_JOINTS) { const r = this.j[j].rotation; pose[j] = [r.x, r.y, r.z]; }
        wrist = _Q2.copy(this.wristFrom).slerp(this.j.handR.quaternion, w).clone();
      } else if (!pose.bat && from.bat) {
        wrist = _Q2.copy(this.wristFrom).slerp(this.bat ? WRIST_BY_CLIP[this.animName] || WRIST_CARRY : _QI, w).clone();
      }
      pose = lerpPose(from, pose, w);
    }
    this.applyPose(pose);
    if (wrist) {
      this.j.handR.quaternion.copy(wrist);
      if (this.bat && TWO_HANDED.has(this.animName)) this.gripTopHand();
    }
    for (const j of ARM_JOINTS) { const r = this.j[j].rotation; this.cur[j] = [r.x, r.y, r.z]; }
    this.cur.bat = pose.bat || null;
    if (this.o.keeper) {
      // keepers present the palms of the gloves to the ball: in the crouch the wrists turn them
      // forward with the fingers down; hands up for a catch, the other way round, fingers up
      const want = this.animName === 'keep' ? 1.45 : -1.45;
      this.kWrist = this.kWrist ?? want;
      this.kWrist += (want - this.kWrist) * Math.min(1, dt * 12);
      this.j.handL.rotation.y = this.kWrist;
      this.j.handR.rotation.y = -this.kWrist;
    }
    if (ended && a.onEnd) {
      const cb = a.onEnd;
      a.onEnd = null;
      cb();
    }
  }

  /** set the joints for a pose, plant the feet and, for bat-led poses, place the bat and both hands */
  applyPose(pose) {
    for (const j of JOINTS) {
      const v = pose[j] || [0, 0, 0];
      this.cur[j] = v;
      this.j[j].rotation.set(v[0], v[1], v[2]);
    }
    this.cur.hy = pose.hy || 0;
    this.j.hips.position.y = 0.95 + this.cur.hy;
    this.groundFeet(this.cur.hy > 0.02, !!(this.anim && this.anim.groundBody));
    if (this.handPointR) this.setPoint(this.animName === 'umpOut');
    if (!this.bat) return;
    if (pose.bat) this.applyBat(pose.bat);
    else this.j.handR.quaternion.copy(WRIST_BY_CLIP[this.animName] || WRIST_CARRY);
    if (!TWO_HANDED.has(this.animName)) this.j.handL.quaternion.identity();
    if (TWO_HANDED.has(this.animName)) this.gripTopHand(pose.bat ? pose.bat.pl : null);
    if (pose.bat && TWO_HANDED.has(this.animName)) this.keepBatClear(pose.bat);
    this.setTopGrip(TWO_HANDED.has(this.animName));
  }

  /**
   * The keyframes only place the bat; between them (and after the aiming tweaks) the blade, the fists
   * or the forearms can cut through the batter's own body. Find the deepest such overlap (bat, fists
   * and forearms against the torso, pelvis, head and legs) and slide the whole bat out of it, letting
   * the arms follow; a few rounds settle any knock-on overlap.
   */
  keepBatClear(bat) {
    const root = this.root;
    let cur = null;
    for (let it = 0; it < 8; it++) {
      if (!this.bodyOverlap(_PUSH, _ROT)) break;
      cur = cur || { ...bat, s: [...bat.s], d: [...bat.d], f: [...bat.f] };
      root.getWorldQuaternion(_Q1).invert();
      // turn the blade about the hands (wrists) to swing it clear...
      if (_ROT.lengthSq() > 1e-8) {
        const ang = Math.min(0.35, _ROT.length());
        _ROT.applyQuaternion(_Q1).normalize();
        _Q2.setFromAxisAngle(_ROT, ang);
        _G.set(0, -0.05, 0); this.bat.localToWorld(_G); root.worldToLocal(_G);
        _V.fromArray(cur.s).sub(_G).applyQuaternion(_Q2).add(_G).toArray(cur.s);
        _V.fromArray(cur.d).applyQuaternion(_Q2).toArray(cur.d);
        _V.fromArray(cur.f).applyQuaternion(_Q2).toArray(cur.f);
      }
      // ...and move the hands (and with them the bat) out of the body
      _PUSH.applyQuaternion(_Q1).divideScalar(root.scale.x);
      cur.s[0] += _PUSH.x; cur.s[1] += _PUSH.y; cur.s[2] += _PUSH.z;
      this.applyBat(cur);
      this.gripTopHand(bat.pl);
    }
    // a forearm still across the chest: swing that elbow out, away from the body
    const b = cur || bat;
    let pr = b.pr, pl = b.pl, redo = false;
    for (const side of ['R', 'L']) {
      const d = this.forearmInChest(side, _N);
      if (d < 0.008) continue;
      root.getWorldQuaternion(_Q1).invert();
      _N.applyQuaternion(_Q1);
      const p0 = (side === 'R' ? pr : pl) || BAT_DEF[side === 'R' ? 'pr' : 'pl'];
      const np = [p0[0] + _N.x * 2.5, p0[1] + _N.y * 2.5, p0[2] + _N.z * 2.5];
      if (side === 'R') pr = np; else pl = np;
      redo = true;
    }
    if (redo) { this.applyBat({ ...b, pr }); this.gripTopHand(pl); }
  }

  /** how far a forearm is inside the torso, and (out) the way out of it, world */
  forearmInChest(side, out) {
    const J = this.j, k = this.root.scale.x, w = this.o.look && this.o.look.width || 1;
    _MS.copy(J.spine.matrixWorld).invert();
    J.spine.getWorldQuaternion(_QS);
    J['el' + side].getWorldPosition(_E);
    J['hand' + side].getWorldPosition(_F);
    let best = 0;
    for (const u of [0.35, 0.6, 0.85]) {
      _T.copy(_E).lerp(_F, u).applyMatrix4(_MS);
      const r = torsoR(_T.y);
      if (!r) continue;
      const rx = r * w * k + 0.04 * k, rz = r * 0.68 * k + 0.04 * k, e = Math.hypot(_T.x / rx, _T.z / rz);
      if (e < 1 && (1 - e) * Math.min(rx, rz) > best) {
        best = (1 - e) * Math.min(rx, rz);
        out.set(_T.x / (rx * rx), 0, _T.z / (rz * rz));
        if (out.lengthSq() < 1e-9) out.set(0, 0, 1);
        out.normalize().applyQuaternion(_QS);
      }
    }
    return best;
  }

  /**
   * The push (world) that takes the bat, fists and forearms out of the body, or null: for each body
   * part (torso, pelvis, head, each leg) the push out of its deepest overlap; their sum, so a bat
   * caught between two parts settles instead of bouncing between them.
   */
  bodyOverlap(out, rot) {
    const J = this.j, k = this.root.scale.x, w = this.o.look && this.o.look.width || 1;
    this.root.updateMatrixWorld(true);
    _MS.copy(J.spine.matrixWorld).invert();
    _MH.copy(J.hips.matrixWorld).invert();
    J.spine.getWorldQuaternion(_QS);
    J.hips.getWorldQuaternion(_QP);
    const head = J.neck.localToWorld(_HC.set(0, 0.14, 0));
    for (const s of ['L', 'R']) {
      J['hip' + s].getWorldPosition(LEG[s][0]);
      J['kn' + s].getWorldPosition(LEG[s][1]);
      J['kn' + s].localToWorld(LEG[s][2].set(0, -0.42, 0.04));
    }
    for (let i = 0; i < 10; i++) { PART_D[i] = 0; PART_V[i].set(0, 0, 0); }
    // blade points (lever > 0) are turned out about the grip, the rest pushed out
    this.bat.localToWorld(_G.set(0, -0.05, 0));
    let lever = 0;
    const hit = (i, d, dir) => {
      const j = lever ? i + 5 : i;
      if (d <= PART_D[j]) return;
      PART_D[j] = d;
      PART_V[j].copy(dir).normalize().multiplyScalar(d + 0.003);
      if (lever) { _V.subVectors(_P, _G); PART_V[j].crossVectors(_V, PART_V[j]).divideScalar(_V.lengthSq()); }
    };
    const test = (p, m, legs, wgt = 1) => {
      // torso: elliptical in the spine's frame (width x, depth z)
      _T.copy(p).applyMatrix4(_MS);
      const r = torsoR(_T.y);
      if (r) {
        const rx = r * w * k + m, rz = r * 0.68 * k + m, e = Math.hypot(_T.x / rx, _T.z / rz);
        if (e < 1) {
          _N.set(_T.x / (rx * rx), 0, _T.z / (rz * rz));
          if (_N.lengthSq() < 1e-9) _N.set(0, 0, 1);
          hit(0, (1 - e) * Math.min(rx, rz) * wgt, _N.applyQuaternion(_QS));
        }
      }
      // pelvis
      _T.copy(p).applyMatrix4(_MH); _T.y -= 0.01;
      const ax = 0.168 * w * k + m, ay = 0.115 * k + m, az = 0.115 * k + m, e2 = Math.hypot(_T.x / ax, _T.y / ay, _T.z / az);
      if (e2 < 1) hit(1, (1 - e2) * Math.min(ax, ay, az) * wgt, _N.set(_T.x / (ax * ax), _T.y / (ay * ay), _T.z / (az * az)).applyQuaternion(_QP));
      // head (helmet)
      const hr = 0.135 * k + m, dh = p.distanceTo(head);
      if (dh < hr) hit(2, (hr - dh) * wgt, _N.copy(p).sub(head));
      if (!legs) return;
      ['L', 'R'].forEach((s, li) => {
        const L = LEG[s];
        for (const [a, b, r] of [[L[0], L[1], 0.08], [L[1], L[2], 0.09]]) {
          _D.copy(b).sub(a);
          const t = clamp(_N.copy(p).sub(a).dot(_D) / _D.lengthSq(), 0, 1);
          _N.copy(a).addScaledVector(_D, t);
          const rr = r * k + m, dd = p.distanceTo(_N);
          if (dd < rr) hit(3 + li, (rr - dd) * wgt, _N.subVectors(p, _N));
        }
      });
    };
    for (const [x, y, z] of BAT_PTS) { lever = y < -0.3 ? 1 : 0; test(this.bat.localToWorld(_P.set(x, y, z)), 0.012 * k, y < -0.22); }
    lever = 0;
    for (const s of ['L', 'R']) {
      const sx = s === 'L' ? 1 : -1;
      test(J['hand' + s].localToWorld(_P.set(-sx * 0.016, -0.074, 0)), 0.04 * k, false); // the fist
      test(J['hand' + s].getWorldPosition(_P), 0.038 * k, false); // the wrist
      J['el' + s].getWorldPosition(_E);
      J['hand' + s].getWorldPosition(_F);
      test(_P.copy(_E).lerp(_F, 0.6), 0.035 * k, false, 0.6); // the forearm (only partly fixable by moving the bat)
    }
    out.set(0, 0, 0); rot.set(0, 0, 0);
    let any = false;
    for (let i = 0; i < 10; i++) if (PART_D[i] > 0.002) { (i < 5 ? out : rot).add(PART_V[i]); any = true; }
    return any;
  }

  /**
   * Keep the feet on the turf: find the lowest heel/toe point and shift the hips so it touches the
   * ground. Poses only approximate the hip drop for bent knees, which otherwise sinks feet into the grass.
   * When airborne (jumps, the bowler's leap) feet are only lifted out of the ground, never pulled down.
   */
  groundFeet(airborne, body = false) {
    this.root.updateMatrixWorld(true);
    let minY = Infinity;
    for (const k of [this.j.knL, this.j.knR]) {
      for (const z of SOLE_Z) {
        _foot.set(0, SOLE_Y, z);
        k.localToWorld(_foot);
        if (_foot.y < minY) minY = _foot.y;
      }
    }
    // lying, kneeling or pushing up (a dive): whatever part of the body is lowest rests on the turf
    if (body) {
      const k = this.root.scale.y;
      for (const [j, x, y, z, r] of BODY_PTS) {
        _foot.set(x, y, z);
        this.j[j].localToWorld(_foot);
        if (_foot.y - r * k < minY) minY = _foot.y - r * k;
      }
    }
    const gap = minY - this.root.position.y; // root sits on the ground
    if (gap < 0 || !airborne) this.j.hips.position.y -= gap / this.root.scale.y;
  }

  /**
   * The top (left) hand closed round the handle, or relaxed when it has let go of the bat. Switched by
   * scale rather than visibility, so the replay recorders (which keep scale) carry it too.
   */
  setTopGrip(on) {
    if (!this.handFreeL) return;
    this.handGripL.scale.setScalar(on ? 1 : 1e-4);
    this.handFreeL.scale.setScalar(on ? 1e-4 : 1);
  }
  get topGrip() { return !this.handFreeL || this.handGripL.scale.x > 0.5; }

  /** umpire: the right hand as a raised index finger (out) or open; by scale, like setTopGrip */
  setPoint(on) {
    if (!this.handPointR) return;
    this.handOpenR.scale.setScalar(on ? 1e-4 : 1);
    this.handPointR.scale.setScalar(on ? 1 : 1e-4);
  }
  get pointing() { return !!this.handPointR && this.handPointR.scale.x > 0.5; }

  /**
   * Left-handers: the body is simulated exactly as a right-hander standing in a mirror-image world
   * (x -> -x: root.position.x and yaw are set mirrored by whoever moves it), and only drawn mirrored:
   * every mesh's world matrix is reflected across x = 0 just for its draw (and its shadow), so all the
   * poses, IK and collision maths stay untouched. World points handed in or out are reflected here.
   */
  setMirror() {
    this.mirror = true;
    const R = new THREE.Matrix4().makeScale(-1, 1, 1), saved = new THREE.Matrix4();
    const before = (o) => { saved.copy(o.matrixWorld); o.matrixWorld.premultiply(R); };
    const after = (o) => o.matrixWorld.copy(saved);
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      o.frustumCulled = false; // its bounds are where the simulation is, not where it's drawn
      o.onBeforeRender = (r, sc, cam, g, m, grp) => before(o);
      o.onAfterRender = () => after(o);
      o.onBeforeShadow = (r, obj, cam, shadowCam) => { before(o); o.modelViewMatrix.multiplyMatrices(shadowCam.matrixWorldInverse, o.matrixWorld); };
      o.onAfterShadow = () => after(o);
    });
    // the shirt's name and number would read backwards: flip the texture back
    this.jerseyTex.wrapS = THREE.RepeatWrapping;
    this.jerseyTex.repeat.x = -1;
  }

  /** hide the head and helmet (the batter's-eye camera sits inside it) */
  setHeadHidden(on) { if (this.headGroup) this.headGroup.visible = !on; }

  /** where his eyes are (world), for the batter's-eye camera */
  eyeWorld(out = new THREE.Vector3()) {
    this.root.updateMatrixWorld(true);
    return this.real(this.j.neck.localToWorld(out.set(0, 0.155, 0.07)));
  }

  /** a simulation-space point to where it's drawn (and back): reflected for a left-hander */
  real(v) { if (this.mirror) v.x = -v.x; return v; }

  /** where a ball held in the right hand sits: against the palm, at the roots of the fingers */
  ballWorld(out = new THREE.Vector3()) {
    this.root.updateMatrixWorld(true);
    return this.real(this.j.handR.localToWorld(out.copy(BALL_IN_HAND)));
  }

  handWorld(side = 'R', out = new THREE.Vector3()) {
    this.root.updateMatrixWorld(true);
    return this.real(this.j['hand' + side].getWorldPosition(out));
  }

  /**
   * Two-bone IK for the left (top) arm so that hand holds the bat handle above the bottom hand.
   * Worked in the spine's local space: shoulder S, target T, upper arm a, forearm b.
   */
  gripTopHand(pole = null) {
    this.root.updateMatrixWorld(true);
    const poleV = pole ? this.rootDirToSpine(pole, _PL) : POLE;
    // the top hand closes round the handle just above the bottom one, lined up with the bat
    this.bat.getWorldQuaternion(_QB);
    _QH.copy(_QB).multiply(HAND_IN_BAT);
    _T.copy(TOP_GRIP);
    this.bat.localToWorld(_T);
    _T.sub(_W.copy(GRIP_L).multiplyScalar(this.root.scale.x).applyQuaternion(_QH)); // where the wrist goes
    this.j.spine.worldToLocal(_T);
    this.solveArm('L', _T, poleV);
    this.j.elL.updateWorldMatrix(true, false);
    this.j.elL.getWorldQuaternion(_Q2);
    this.j.handL.quaternion.copy(_Q2.invert().multiply(_QH));
  }

  /** a direction given in the batter's root frame, expressed in the spine's local frame */
  rootDirToSpine(v, out) {
    this.root.getWorldQuaternion(_Q1);
    this.j.spine.getWorldQuaternion(_Q2);
    return out.set(v[0], v[1], v[2]).normalize().applyQuaternion(_Q1).applyQuaternion(_Q2.invert());
  }

  /**
   * Bat-led pose: put the bat where `bat` says (sweet spot s, blade direction d from handle to toe,
   * face normal f; all in the root frame) by turning the bottom hand's wrist and reaching the bottom
   * arm to it (two-bone IK, elbow towards pole pr). The top hand then grips the handle above it.
   */
  applyBat(bat) {
    const root = this.root, k = root.scale.x, hand = this.j.handR, el = this.j.elR;
    root.updateMatrixWorld(true);
    root.getWorldQuaternion(_Q1);
    _Y.set(-bat.d[0], -bat.d[1], -bat.d[2]).normalize().applyQuaternion(_Q1); // bat +y runs toe -> handle
    _Z.set(bat.f[0], bat.f[1], bat.f[2]).applyQuaternion(_Q1);
    _Z.addScaledVector(_Y, -_Z.dot(_Y));
    if (_Z.lengthSq() < 1e-6) _Z.set(0, 0, 1);
    _Z.normalize();
    _X.crossVectors(_Y, _Z);
    _M.makeBasis(_X, _Y, _Z);
    _QB.setFromRotationMatrix(_M); // wanted bat world rotation
    _QH.copy(_QB).multiply(_Q2.copy(this.bat.quaternion).invert()); // wanted hand world rotation
    // bat origin = sweet spot minus its offset; hand = bat origin minus the bat's offset in the hand
    _P.set(bat.s[0], bat.s[1], bat.s[2]);
    root.localToWorld(_P);
    _P.sub(_W.copy(SWEET).multiplyScalar(k).applyQuaternion(_QB));
    _P.sub(_W.copy(this.bat.position).multiplyScalar(k).applyQuaternion(_QH));
    this.j.spine.worldToLocal(_T.copy(_P));
    this.solveArm('R', _T, this.rootDirToSpine(bat.pr || [-0.4, -1, 0.15], _PR));
    el.updateWorldMatrix(true, false);
    el.getWorldQuaternion(_Q2);
    hand.quaternion.copy(_Q2.invert().multiply(_QH));
  }

  /** two-bone IK in the spine's local space: shoulder S, target T, upper arm a, forearm b, elbow towards pole */
  solveArm(side, target, pole) {
    const sh = this.j['sh' + side], el = this.j['el' + side];
    _T.copy(target);
    const S = sh.position, a = 0.29, b = 0.27;
    _D.subVectors(_T, S);
    let d = _D.length();
    if (d < 1e-4) return;
    _D.divideScalar(d);
    d = clamp(d, 0.08, a + b - 0.002);
    const cosB = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
    const sinB = Math.sqrt(1 - cosB * cosB);
    // elbow points down and a little forward/outward
    _W.copy(pole).addScaledVector(_D, -pole.dot(_D)).normalize();
    _U.copy(_D).multiplyScalar(cosB).addScaledVector(_W, sinB); // upper-arm direction
    _E.copy(S).addScaledVector(_U, a); // elbow
    _F.subVectors(_T, _E).normalize(); // forearm direction
    // shoulder frame: local -y along the upper arm, local +z towards the forearm (elbow bends about x)
    _Y.copy(_U).negate();
    _Z.copy(_F).addScaledVector(_U, -_F.dot(_U));
    if (_Z.lengthSq() < 1e-6) _Z.set(0, 0, 1);
    _Z.normalize();
    _X.crossVectors(_Y, _Z);
    _M.makeBasis(_X, _Y, _Z);
    sh.quaternion.setFromRotationMatrix(_M);
    const cosG = clamp((a * a + b * b - d * d) / (2 * a * b), -1, 1);
    el.rotation.set(-(Math.PI - Math.acos(cosG)), 0, 0);
  }

  /**
   * Find the contact-pose correction (hand height `up`, crouch `dh`) and footwork that put the bat's
   * sweet spot on `target` (world) at the clip's contact frame `tc`, starting from feet at (fx, fz).
   * Returns { aim, x, z } (root position to slide to).
   */
  aimShot(name, params, tc, target, fx, fz, lim) {
    if (this.mirror) {
      // solve as the right-hander in the mirror-image world, then reflect the footwork back
      const r = this.aimShotSim(name, params, tc, { x: -target.x, y: target.y, z: target.z }, -fx, fz, { ...lim, x0: -lim.x1, x1: -lim.x0 });
      r.x = -r.x;
      return r;
    }
    return this.aimShotSim(name, params, tc, target, fx, fz, lim);
  }

  aimShotSim(name, params, tc, target, fx, fz, lim) {
    const root = this.root, keep = root.position.clone();
    // low balls (yorkers, full tosses at the toes) are dug out with the bottom of the blade
    const spot = _S2.copy(SWEET);
    spot.y = SWEET.y - 0.17 * clamp((0.35 - target.y) / 0.3, 0, 1);
    const keepCur = { ...this.cur }, keepWrist = this.j.handR.quaternion.clone();
    const probe = (aim) => {
      const full = { ...(this.defaults[name] || {}), ...params, aim };
      const pose = CLIPS[name](full).fn(tc);
      root.position.set(fx, 0, fz);
      this.applyPose(pose);
      root.updateMatrixWorld(true);
      return this.bat.localToWorld(_P.copy(spot));
    };
    const evaluate = (aim) => {
      const p = probe(aim);
      // footwork absorbs the horizontal miss (within limits); the pose has to sort out the height
      const nx = clamp(fx + (target.x - p.x), lim.x0, lim.x1), nz = clamp(fz + (target.z - p.z), lim.z0, lim.z1);
      const rx = target.x - (p.x + nx - fx), rz = target.z - (p.z + nz - fz), ry = target.y - p.y;
      return { cost: ry * ry + 0.5 * (rx * rx + rz * rz) + 0.02 * (aim.up * aim.up + aim.dh * aim.dh + aim.lean * aim.lean), x: nx, z: nz };
    };
    let aim = { up: 0, dh: 0, lean: 0 }, best = evaluate(aim);
    // coarse grid first (avoids getting stuck), then refine
    for (const lean of [0, 0.25, 0.5, 0.8]) {
      for (const dh of [0, -0.15, -0.3, -0.45, -0.58]) {
        for (let up = -1.2; up <= 1.21; up += 0.4) {
          const g = { up, dh, lean }, r = evaluate(g);
          if (r.cost < best.cost) { best = r; aim = g; }
        }
      }
    }
    for (const step of [0.2, 0.1, 0.05, 0.025]) {
      for (const key of ['up', 'dh', 'lean', 'up', 'dh', 'lean']) {
        for (const sgn of [1, -1]) {
          const tryAim = { ...aim, [key]: aim[key] + sgn * step * (key === 'dh' ? 0.4 : 1) };
          tryAim.up = clamp(tryAim.up, -1.5, 1.5);
          tryAim.dh = clamp(tryAim.dh, -0.58, 0.06);
          tryAim.lean = clamp(tryAim.lean, -0.15, 0.85);
          const r = evaluate(tryAim);
          if (r.cost < best.cost) { best = r; aim = tryAim; }
        }
      }
    }
    root.position.copy(keep);
    this.cur = keepCur;
    this.applyPose(keepCur);
    this.j.handR.quaternion.copy(keepWrist);
    if (TWO_HANDED.has(this.animName)) this.gripTopHand();
    root.updateMatrixWorld(true);
    return { aim, x: best.x, z: best.z, err: Math.sqrt(best.cost) };
  }

  /** world position of the bat's sweet spot */
  sweetWorld(out = new THREE.Vector3()) {
    this.root.updateMatrixWorld(true);
    return this.real(this.bat.localToWorld(out.copy(SWEET)));
  }

  /** world position of a foot's sole (heel when toe=false) */
  footWorld(side = 'L', toe = true, out = new THREE.Vector3()) {
    this.root.updateMatrixWorld(true);
    out.set(0, SOLE_Y, toe ? SOLE_Z[1] : SOLE_Z[0]);
    return this.real(this.j['kn' + side].localToWorld(out));
  }

  dispose() {
    Humanoid.all.delete(this);
    this.root.removeFromParent();
    for (const m of this.meshes) m.geometry.dispose();
    if (this.lowBody) this.lowBody.skeleton.dispose();
    this.torso.geometry.dispose();
    this.jerseyTex.dispose();
    this.jerseyMat.dispose();
  }
}
