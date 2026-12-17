import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { smooth, wrapAngle, clamp } from './utils.js';

const JOINTS = ['hips', 'spine', 'neck', 'shL', 'elL', 'shR', 'elR', 'hipL', 'knL', 'hipR', 'knR'];

// one shared vertex-coloured material for all merged body parts
const BODY_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.02 });

// ------------------------------------------------------------------ base geometries
const G = {
  ball: (r, w = 14, h = 10) => new THREE.SphereGeometry(r, w, h),
  cap: (r, l, s = 10) => new THREE.CapsuleGeometry(r, l, 4, s),
  box: (x, y, z) => new THREE.BoxGeometry(x, y, z),
  cyl: (a, b, h, s = 12) => new THREE.CylinderGeometry(a, b, h, s),
  torus: (r, t, arc = Math.PI * 2) => new THREE.TorusGeometry(r, t, 5, 16, arc),
  dome: (r, cut) => new THREE.SphereGeometry(r, 16, 10, 0, Math.PI * 2, 0, cut),
};

const _foot = new THREE.Vector3();
// bat-local points: the top hand's grip and the middle of the hitting area (front face)
const TOP_GRIP = new THREE.Vector3(0, 0.005, 0);
const SWEET = new THREE.Vector3(0, -0.56, 0.025);
const POLE = new THREE.Vector3(0.45, -1, 0.55).normalize();
const TWO_HANDED = new Set(['stance', 'stanceLift', 'drive', 'pull', 'cut', 'defend', 'leave', 'sweep', 'upperCut', 'scoop', 'flick', 'coverDrive']);
const _T = new THREE.Vector3(), _D = new THREE.Vector3(), _W = new THREE.Vector3(), _U = new THREE.Vector3();
const _E = new THREE.Vector3(), _F = new THREE.Vector3(), _X = new THREE.Vector3(), _Y = new THREE.Vector3();
const _Z = new THREE.Vector3(), _P = new THREE.Vector3(), _S2 = new THREE.Vector3(), _M = new THREE.Matrix4();
const _PL = new THREE.Vector3(), _PR = new THREE.Vector3();
const _Q1 = new THREE.Quaternion(), _Q2 = new THREE.Quaternion(), _QB = new THREE.Quaternion(), _QH = new THREE.Quaternion();
const _QI = new THREE.Quaternion();
// heel and toe of the shoe sole, in knee-joint space
const SOLE_Y = -0.473, SOLE_Z = [-0.085, 0.175];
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

function lerpPose(a, b, t) {
  const out = {};
  for (const j of JOINTS) {
    const pa = a[j] || [0, 0, 0], pb = b[j] || [0, 0, 0];
    out[j] = [pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t, pa[2] + (pb[2] - pa[2]) * t];
  }
  out.hy = (a.hy || 0) + ((b.hy || 0) - (a.hy || 0)) * t;
  if (a.bat && b.bat) {
    out.bat = {};
    for (const k of BAT_KEYS) {
      const pa = a.bat[k] || BAT_DEF[k], pb = b.bat[k] || BAT_DEF[k];
      out.bat[k] = [pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t, pa[2] + (pb[2] - pa[2]) * t];
    }
  } else out.bat = b.bat || null;
  return out;
}
const ARM_JOINTS = ['shL', 'elL', 'shR', 'elR'];
// bat-led pose keys (root frame): s sweet spot, d blade direction (handle -> toe), f face normal,
// pl / pr elbow pole for the top / bottom arm
const BAT_KEYS = ['s', 'd', 'f', 'pl', 'pr'];
const BAT_DEF = { pl: [0.45, -1, 0.55], pr: [-0.4, -1, 0.15] };

function keyframes(keys) {
  return (t) => {
    if (t <= keys[0][0]) return keys[0][1];
    for (let i = 0; i < keys.length - 1; i++) {
      const [t0, p0] = keys[i], [t1, p1] = keys[i + 1];
      if (t <= t1) return lerpPose(p0, p1, smooth((t - t0) / (t1 - t0)));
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
const SWEEP_FEET = { hy: -0.42, hips: [0, 0.35, 0], hipL: [-1.25, 0.9, 0.2], knL: [1.55, 0, 0], hipR: [0.3, 0.2, -0.3], knR: [1.95, 0, 0] };
const SCOOP_FEET = { hy: -0.3, hips: [0, 0.55, 0], hipL: [-0.95, 0.6, 0.25], knL: [1.25, 0, 0], hipR: [-0.2, -0.3, -0.2], knR: [1.1, 0, 0] };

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
    : merge(st, DRIVE_THROUGH, { hips: [0, 0.45 + av * 0.3, 0], spine: [0.2, 0.35 + av * 0.35, -0.12], neck: [-0.2, 0.7 - av * 0.3, 0],
      bat: BAT([0.3 + av * 0.05, loft ? 1.75 : 1.6, 0.18 - av * 0.05], [-0.45, 0.62, -0.62 - av * 0.2], [0.2, -0.3, -1], [0.9, 0.6, 0.1], [0.1, -1, 0.3]) });
  const hold = merge(end, { bat: { ...end.bat, s: [end.bat.s[0] - 0.03, end.bat.s[1] - 0.04, end.bat.s[2]] } });
  return keyframes([[0, liftOf(st)], [0.11, top], [0.2, aimed(contact, aim)], [0.4, end], [0.85, hold]]);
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
      : BAT([0.18, 1.15, 0.5], [-0.5, -0.35, -0.8], [0.1, -1, 0.1], [0.5, -1, 0.5], [-0.3, -1, 0.3]) });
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
  return keyframes([[0, liftOf(st)], [0.12, from], [0.2, aimed(contact, aim)], [0.38, to], [0.85, hold]]);
}

/** forward defence: big stride to the pitch, head over the ball, bat angled down with soft hands */
function defendClip({ style = 0, aim = null }) {
  const st = STANCES[style] || STANCE;
  const block = aimed(merge(st, FRONT_STRIDE, { hy: -0.22, spine: [0.48, 0.05, -0.38], neck: [-0.45, 0.95, 0],
    bat: BATS([0.46, 0.3, 0.3], [-0.38, -0.92, 0], [1, -0.3, 0.1], [1, 0.5, 0.25], [-0.3, -1, 0.45]) }), aim);
  const top = merge(st, { hy: -0.1, bat: BAT([-0.06, 1.12, 0.26], [-0.4, 0.88, 0.1], [0.4, 0.1, 1], [0.8, -0.6, 0.5], [-0.6, -1, 0]) });
  return keyframes([[0, liftOf(st)], [0.1, top], [0.2, block], [0.8, block]]);
}

/** leave: front pad across, hands and bat lifted high out of the line */
function leaveClip({ style = 0 }) {
  const st = STANCES[style] || STANCE;
  const up = merge(st, { hy: -0.12, hipL: [-0.45, 0.65, 0.12], knL: [0.55, 0, 0], spine: [0.28, -0.15, -0.1], neck: [-0.25, 1.2, 0],
    bat: BAT([-0.02, 1.78, 0.18], [-0.35, 0.9, -0.25], [0.3, 0, 1], [0.7, 0.3, 0.6], [-0.5, -0.2, 0.6]) });
  return keyframes([[0, liftOf(st)], [0.2, up], [0.9, up]]);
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

function fastBowlClip({ arm = 0 }) {
  return keyframes([
    [0, { spine: [0.25, 0, 0], shL: [-0.6, 0, 0.1], shR: [0.6, 0, -0.1], elL: [-1.2, 0, 0], elR: [-1.2, 0, 0], hipL: [-0.6, 0, 0], knL: [0.7, 0, 0], hipR: [0.5, 0, 0], knR: [0.9, 0, 0] }],
    // big leap into the gather
    [0.18, { hy: 0.16, spine: [-0.3, -0.85, 0], neck: [0, 0.75, 0], shL: [-3.0, 0, 0.25], elL: [-0.15, 0, 0], shR: [0.75, 0, -0.35], elR: [-0.2, 0, 0], hipL: [-1.1, 0, 0], knL: [1.1, 0, 0], hipR: [0.35, 0, 0], knR: [1.0, 0, 0] }],
    [0.3, { hy: 0.05, spine: [-0.35, -0.9, 0], neck: [0, 0.8, 0], shL: [-2.9, 0, 0.3], elL: [-0.1, 0, 0], shR: [1.2, 0, -0.35], elR: [-0.1, 0, 0], hipL: [-0.9, 0, 0], knL: [0.2, 0, 0], hipR: [0.4, 0, 0], knR: [0.5, 0, 0] }],
    [0.42, { hy: 0, spine: [0.3, 0.3, 0], neck: [0, 0, 0], shL: [0.45, 0, 0.35], elL: [-0.7, 0, 0], shR: [3.45, 0, -0.12 + arm], elR: [0, 0, 0], hipL: [-0.6, 0, 0], knL: [0.05, 0, 0], hipR: [0.6, 0, 0], knR: [0.6, 0, 0] }],
    // deep follow-through
    [0.64, { hy: -0.16, spine: [0.8, 0.6, 0], neck: [-0.3, 0, 0], shL: [0.9, 0, 0.25], elL: [-0.7, 0, 0], shR: [4.85, 0, 0.55], elR: [-0.2, 0, 0], hipL: [-0.15, 0, 0], knL: [0.3, 0, 0], hipR: [-1.0, 0, 0], knR: [0.4, 0, 0] }],
    [0.95, { hy: -0.05, spine: [0.35, 0.2, 0], shL: [0.3, 0, 0.15], shR: [5.6, 0, 0.1], elL: [-0.8, 0, 0], elR: [-0.8, 0, 0], hipL: [-0.3, 0, 0], knL: [0.4, 0, 0], hipR: [0.2, 0, 0], knR: [0.5, 0, 0] }],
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

const DIVE_DOWN = { hy: -0.6, spine: [1.35, 0, 0], neck: [-1.0, 0, 0], shR: [-2.95, 0, 0.1], elR: [0, 0, 0], shL: [-2.7, 0, -0.15], elL: [-0.1, 0, 0], hipL: [0.55, 0, 0.05], knL: [0.35, 0, 0], hipR: [0.75, 0, -0.05], knR: [0.45, 0, 0] };
const batDiveClip = keyframes([
  [0, { hy: -0.05, spine: [0.5, 0, 0], shR: [-1.2, 0, 0], elR: [-0.4, 0, 0], shL: [-0.9, 0, 0], hipL: [-0.6, 0, 0], knL: [0.5, 0, 0], hipR: [0.4, 0, 0], knR: [0.6, 0, 0] }],
  [0.28, DIVE_DOWN],
  [2.0, DIVE_DOWN],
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
  const k = Math.sin(t * 18);
  return { hy: -0.05, spine: [0.15, 0, 0], neck: [-0.15, 0, 0], shL: [-1.25, 0, -0.35 + k * 0.25], shR: [-1.25, 0, 0.35 - k * 0.25], elL: [-0.9, 0, 0], elR: [-0.9, 0, 0], hipL: [-0.15, 0, 0.12], knL: [0.25, 0, 0], hipR: [-0.15, 0, -0.12], knR: [0.25, 0, 0] };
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
const umpireFour = (t) => ({ shR: [-0.3 + Math.sin(t * 9) * 0.45, 0, -1.45], elR: [0, 0, 0], shL: [0, 0, 0.1], elL: [-0.15, 0, 0] });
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
  stanceLift: (p) => ({ fn: () => liftOf(STANCES[p.style || 0] || STANCE), dur: 1, loop: true }),
  ready: () => ({ fn: () => READY, dur: 1, loop: true }),
  keep: () => ({ fn: () => KEEP, dur: 1, loop: true }),
  keepRise: () => ({ fn: keyframes([[0, KEEP], [0.25, CATCH]]), dur: 0.25 }),
  drive: (p) => ({ fn: driveClip(p), dur: 0.85 }),
  // down on one knee, bat swept flat across the line to leg
  sweep: (p) => ({ fn: horizClip({ ...p, kind: 'sweep' }), dur: 0.9 }),
  // short and wide: bat angled up to run the ball over the slips
  upperCut: (p) => ({ fn: horizClip({ ...p, kind: 'upperCut' }), dur: 0.85 }),
  // full ball: crouch and flip it over the keeper
  scoop: (p) => ({ fn: horizClip({ ...p, kind: 'scoop' }), dur: 0.85 }),
  // wristy whip off the pads through midwicket
  flick: (p) => ({ fn: driveClip({ ...p, finish: 'wrap' }), dur: 0.8 }),
  // big front stride and a high finish through the covers
  coverDrive: (p) => ({ fn: driveClip({ ...p, stride: COVER_STRIDE }), dur: 0.9 }),
  pull: (p) => ({ fn: horizClip({ ...p, kind: 'pull' }), dur: 0.85 }),
  cut: (p) => ({ fn: horizClip({ ...p, kind: 'cut' }), dur: 0.85 }),
  defend: (p) => ({ fn: defendClip(p), dur: 0.8 }),
  leave: (p) => ({ fn: leaveClip(p), dur: 0.9 }),
  bowl: (p) => ({ fn: fastBowlClip(p), dur: 0.95 }),
  bowlSpin: (p) => ({ fn: spinBowlClip(p), dur: 0.95 }),
  throw: () => ({ fn: throwClip, dur: 0.5 }),
  throwUnder: () => ({ fn: throwUnderClip, dur: 0.45 }),
  pickup: () => ({ fn: pickupClip, dur: 0.4 }),
  catch: () => ({ fn: () => CATCH, dur: 1, loop: true }),
  lowcatch: () => ({ fn: () => LOWCATCH, dur: 1, loop: true }),
  whip: () => ({ fn: whipClip, dur: 0.6 }),
  batDive: () => ({ fn: batDiveClip, dur: 2.0 }),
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

export class Humanoid {
  /**
   * opts: { shirt, secondary, trousers, skin, head: 'helmet'|'cap'|'hat'|'none', gearColor, hatColor,
   *         pads, gloves, bat, keeper, umpire, longSleeve, batColor, gripColor,
   *         name, number, plainShirt, look: { height, width, hair, hairColor, beard, shades, bands, longSleeve, stance, arm } }
   */
  constructor(o = {}) {
    this.o = o;
    const look = o.look || {};
    this.root = new THREE.Group();
    const J = (this.j = {});
    const parts = {};
    const add = (joint, geo) => (parts[joint] = parts[joint] || []).push(geo);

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

    // ---- pelvis & torso
    add('hips', piece(G.ball(0.16, 12, 8), trousers, [0, 0.01, 0], [0, 0, 0], [1.05 * width, 0.72, 0.72]));
    add('hips', piece(G.cyl(0.152 * width, 0.152 * width, 0.035, 14), '#1d1d1d', [0, 0.075, 0], [0, 0, 0], [1, 1, 0.72]));
    add('spine', piece(G.ball(0.072, 10, 8), shirt, [0.19 * width, 0.44, 0]));
    add('spine', piece(G.ball(0.072, 10, 8), shirt, [-0.19 * width, 0.44, 0]));
    if (!o.plainShirt) add('spine', piece(G.torus(0.068, 0.016), sec, [0, 0.545, 0.008], [Math.PI / 2, 0, 0], [1, 0.85, 1]));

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

    // ---- head
    const hy = 0.14;
    add('neck', piece(G.cyl(0.045, 0.052, 0.12, 10), skin, [0, 0.03, 0]));
    // skull, then a narrower jaw and chin so the head isn't a plain ball
    add('neck', piece(G.ball(0.108, 16, 12), skin, [0, hy + 0.008, -0.004], [0, 0, 0], [0.9, 1.0, 0.98]));
    add('neck', piece(G.ball(0.09, 14, 10), skin, [0, hy - 0.036, 0.016], [0, 0, 0], [0.86, 0.78, 0.92]));
    add('neck', piece(G.ball(0.03, 10, 8), skin, [0, hy - 0.086, 0.06], [0, 0, 0], [1.2, 0.8, 0.9]));
    // ears
    add('neck', piece(G.ball(0.024, 8, 6), skin, [0.099, hy - 0.002, -0.006], [0, 0, 0], [0.55, 1.15, 0.9]));
    add('neck', piece(G.ball(0.024, 8, 6), skin, [-0.099, hy - 0.002, -0.006], [0, 0, 0], [0.55, 1.15, 0.9]));
    // eyes: whites, dark irises, and brows
    for (const sx of [1, -1]) {
      add('neck', piece(G.ball(0.0145, 10, 8), '#f3efe6', [sx * 0.036, hy + 0.017, 0.09], [0, 0, 0], [1.1, 0.68, 0.5]));
      add('neck', piece(G.ball(0.0085, 8, 6), '#2a1a10', [sx * 0.035, hy + 0.017, 0.0965]));
      add('neck', piece(G.box(0.036, 0.008, 0.012), hairC, [sx * 0.037, hy + 0.041, 0.096], [0.15, 0, sx * -0.12]));
    }
    // nose: bridge and tip
    add('neck', piece(G.box(0.02, 0.042, 0.022), skin, [0, hy + 0.0, 0.1], [-0.28, 0, 0]));
    add('neck', piece(G.ball(0.014, 8, 6), skinDark, [0, hy - 0.02, 0.112], [0, 0, 0], [1.25, 0.8, 1]));
    // lips
    add('neck', piece(G.box(0.042, 0.008, 0.012), '#7e4136', [0, hy - 0.044, 0.097]));
    add('neck', piece(G.box(0.036, 0.01, 0.012), '#9a5547', [0, hy - 0.053, 0.094]));
    if (look.beard) add('neck', piece(G.ball(0.1, 12, 8), hairC, [0, hy - 0.045, 0.012], [0, 0, 0], [0.98, 0.62, 0.92]));
    if (look.shades && o.head !== 'helmet') add('neck', piece(G.box(0.17, 0.034, 0.02), '#0c0c10', [0, hy + 0.018, 0.103]));

    const hair = look.hair || 'short';
    if (o.head !== 'helmet' && hair !== 'bald') {
      add('neck', piece(G.dome(0.115, Math.PI * 0.55), hairC, [0, hy + 0.006, -0.01]));
      if (hair === 'spiky') for (let k = 0; k < 5; k++) add('neck', piece(G.cyl(0, 0.03, 0.07, 5), hairC, [(k - 2) * 0.035, hy + 0.11, -0.02 + (k % 2) * 0.03], [-0.3, 0, (k - 2) * 0.2]));
      if (hair === 'bun') add('neck', piece(G.ball(0.045, 8, 6), hairC, [0, hy + 0.08, -0.09]));
      if (hair === 'long') add('neck', piece(G.ball(0.1, 12, 8), hairC, [0, hy - 0.035, -0.05], [0, 0, 0], [1.0, 1.1, 0.75]));
    }

    if (o.head === 'helmet') {
      add('neck', piece(G.dome(0.132, Math.PI * 0.56), gear, [0, hy + 0.008, -0.008]));
      add('neck', piece(G.box(0.22, 0.018, 0.1), gear, [0, hy + 0.035, 0.12], [-0.12, 0, 0]));
      add('neck', piece(G.box(0.13, 0.065, 0.02), gear, [0, hy - 0.07, -0.115], [0.25, 0, 0]));
      add('neck', piece(G.ball(0.045, 10, 8), gear, [0.112, hy - 0.035, 0.02], [0, 0, 0], [0.45, 1, 1]));
      add('neck', piece(G.ball(0.045, 10, 8), gear, [-0.112, hy - 0.035, 0.02], [0, 0, 0], [0.45, 1, 1]));
      for (const [dy, rr] of [[-0.025, 0.118], [-0.06, 0.112], [-0.095, 0.1]]) {
        add('neck', piece(G.torus(rr, 0.006, Math.PI), '#c9ced6', [0, hy + dy, 0], [Math.PI / 2, 0, 0]));
      }
      for (const x of [-0.045, 0, 0.045]) add('neck', piece(G.cyl(0.005, 0.005, 0.08, 5), '#c9ced6', [x, hy - 0.06, 0.112]));
    } else if (o.head === 'cap') {
      add('neck', piece(G.dome(0.12, Math.PI * 0.47), gear, [0, hy + 0.015, 0]));
      add('neck', piece(G.box(0.17, 0.014, 0.12), gear, [0, hy + 0.03, 0.125], [-0.15, 0, 0]));
      add('neck', piece(G.ball(0.016, 6, 4), sec, [0, hy + 0.135, 0]));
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
      const hand = 'hand' + side;
      if (o.keeper) {
        add(hand, piece(G.box(0.13, 0.15, 0.11), '#f4f4f4', [0, -0.01, 0.01]));
        add(hand, piece(G.box(0.132, 0.04, 0.112), gear, [0, 0.055, 0.01]));
      } else if (o.gloves) {
        add(hand, piece(G.box(0.1, 0.12, 0.09), '#f7f7f7'));
        add(hand, piece(G.box(0.102, 0.03, 0.092), o.gripColor || sec, [0, 0.03, 0]));
        add(hand, piece(G.box(0.03, 0.08, 0.095), '#e2e2e2', [side === 'L' ? 0.035 : -0.035, -0.02, 0]));
      } else {
        add(hand, piece(G.ball(0.048, 10, 8), skin, [0, -0.005, 0], [0, 0, 0], [0.9, 1.15, 0.8]));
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
      add(kn, piece(G.cap(0.05, 0.15, 8), '#f4f4f4', [0, -0.425, 0.045], [Math.PI / 2, 0, 0], [1, 1, 0.72]));
      add(kn, piece(G.box(0.1, 0.022, 0.26), '#4a4a4a', [0, -0.462, 0.045]));
      add(kn, piece(G.box(0.104, 0.02, 0.1), sec, [0, -0.425, 0.02]));
    }

    // ---- merge each joint's parts into one mesh (keeps draw calls low on phones)
    this.meshes = [];
    for (const [joint, list] of Object.entries(parts)) {
      const geo = mergeGeometries(list, false);
      for (const p of list) p.dispose();
      const m = new THREE.Mesh(geo, BODY_MAT);
      m.castShadow = true;
      J[joint].add(m);
      this.meshes.push(m);
    }

    // ---- bat
    if (o.bat) {
      const willow = o.batColor || '#e8cf98';
      const willowDark = '#' + new THREE.Color(willow).multiplyScalar(0.8).getHexString();
      const grip = o.gripColor || '#202020';
      const batParts = [
        piece(G.cyl(0.018, 0.018, 0.3, 8), grip, [0, -0.08, 0]),
        piece(G.box(0.108, 0.56, 0.042), willow, [0, -0.5, 0]),
        piece(G.box(0.05, 0.46, 0.02), willowDark, [0, -0.52, -0.028]),
        piece(G.box(0.11, 0.06, 0.045), grip, [0, -0.27, 0]),
        piece(G.box(0.11, 0.05, 0.045), willowDark, [0, -0.765, 0]),
      ];
      const bat = new THREE.Mesh(mergeGeometries(batParts, false), BODY_MAT);
      for (const p of batParts) p.dispose();
      bat.castShadow = true;
      bat.rotation.x = 0.35;
      bat.position.y = 0.1; // bottom hand lower on the handle, room for the top hand above it
      J.handR.add(bat);
      this.bat = bat;
      this.meshes.push(bat);
    }

    this.root.scale.setScalar(look.height || 1);

    const st = { style: look.stance || 0 };
    const arm = { arm: look.arm || 0 };
    this.defaults = { stance: st, stanceLift: st, drive: st, pull: st, cut: st, defend: st, leave: st, sweep: st, upperCut: st, scoop: st, flick: st, coverDrive: st, bowl: arm, bowlSpin: arm };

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
        wrist = _Q2.copy(this.wristFrom).slerp(_QI, w).clone();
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
    this.groundFeet(this.cur.hy > 0.02);
    if (!this.bat) return;
    if (pose.bat) this.applyBat(pose.bat);
    else this.j.handR.quaternion.identity();
    if (TWO_HANDED.has(this.animName)) this.gripTopHand(pose.bat ? pose.bat.pl : null);
  }

  /**
   * Keep the feet on the turf: find the lowest heel/toe point and shift the hips so it touches the
   * ground. Poses only approximate the hip drop for bent knees, which otherwise sinks feet into the grass.
   * When airborne (jumps, the bowler's leap) feet are only lifted out of the ground, never pulled down.
   */
  groundFeet(airborne) {
    this.root.updateMatrixWorld(true);
    let minY = Infinity;
    for (const k of [this.j.knL, this.j.knR]) {
      for (const z of SOLE_Z) {
        _foot.set(0, SOLE_Y, z);
        k.localToWorld(_foot);
        if (_foot.y < minY) minY = _foot.y;
      }
    }
    const gap = minY - this.root.position.y; // root sits on the ground
    if (gap < 0 || !airborne) this.j.hips.position.y -= gap / this.root.scale.y;
  }

  handWorld(side = 'R', out = new THREE.Vector3()) {
    this.root.updateMatrixWorld(true);
    return this.j['hand' + side].getWorldPosition(out);
  }

  /**
   * Two-bone IK for the left (top) arm so that hand holds the bat handle above the bottom hand.
   * Worked in the spine's local space: shoulder S, target T, upper arm a, forearm b.
   */
  gripTopHand(pole = null) {
    this.root.updateMatrixWorld(true);
    _T.copy(TOP_GRIP);
    this.bat.localToWorld(_T);
    this.j.spine.worldToLocal(_T);
    this.solveArm('L', _T, pole ? this.rootDirToSpine(pole, _PL) : POLE);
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
    return this.bat.localToWorld(out.copy(SWEET));
  }

  /** world position of a foot's sole (heel when toe=false) */
  footWorld(side = 'L', toe = true, out = new THREE.Vector3()) {
    this.root.updateMatrixWorld(true);
    out.set(0, SOLE_Y, toe ? SOLE_Z[1] : SOLE_Z[0]);
    return this.j['kn' + side].localToWorld(out);
  }

  dispose() {
    this.root.removeFromParent();
    for (const m of this.meshes) m.geometry.dispose();
    this.torso.geometry.dispose();
    this.jerseyTex.dispose();
    this.jerseyMat.dispose();
  }
}
