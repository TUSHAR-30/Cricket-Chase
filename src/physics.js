// Pure ball physics (no three.js) so it can be used for prediction and AI planning.
import { G, BALL_R, BOUNDARY_R } from './constants.js';

const DRAG = 0.0062;

export function makeBall() {
  return {
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
    swing: 0,          // lateral acceleration in the air (delivery only, before bounce)
    spin: 0,           // lateral velocity change on first bounce (delivery only)
    seam: 0,           // extra sideways jag off the seam on first bounce
    bounceK: 1,        // pitch variability: >1 kicks up, <1 keeps low
    delivery: false,
    bounces: 0,
    rolling: false,
    stopped: false,
    bouncedSinceHit: false,
    firstBounce: null, // {x, z}
  };
}

export const cloneBall = (b) => ({ ...b, firstBounce: b.firstBounce ? { ...b.firstBounce } : null });

export function stepBall(b, dt, onBounce) {
  if (b.stopped) return;
  if (!b.rolling) {
    const sp = Math.hypot(b.vx, b.vy, b.vz);
    const k = DRAG * sp * dt;
    b.vx -= b.vx * k; b.vy -= b.vy * k; b.vz -= b.vz * k;
    b.vy -= G * dt;
    if (b.delivery && b.bounces === 0) b.vx += b.swing * dt;
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;

    if (b.y <= BALL_R) {
      b.y = BALL_R;
      const onPitch = Math.abs(b.x) < 1.6 && Math.abs(b.z) < 11.5;
      if (-b.vy > 1.4) {
        const e = onPitch ? (b.delivery ? 0.56 : 0.45) : 0.36;
        const f = onPitch ? (b.delivery ? 0.9 : 0.8) : 0.7;
        b.vy = -b.vy * e;
        b.vx *= f; b.vz *= f;
        if (b.delivery && b.bounces === 0) {
          b.vx += b.spin + (b.seam || 0);
          b.vy *= b.bounceK || 1;
          b.firstBounce = { x: b.x, z: b.z };
        }
        b.bounces++;
        b.bouncedSinceHit = true;
        if (onBounce) onBounce(b, onPitch);
      } else {
        b.vy = 0;
        b.rolling = true;
        b.bounces++;
        b.bouncedSinceHit = true;
      }
    }
  } else {
    const sp = Math.hypot(b.vx, b.vz);
    const dec = (2.6 + 0.045 * sp) * dt;
    if (sp <= dec) {
      b.vx = 0; b.vz = 0; b.stopped = true;
    } else {
      const s = (sp - dec) / sp;
      b.vx *= s; b.vz *= s;
    }
    b.x += b.vx * dt; b.z += b.vz * dt;
  }
}

// ---- beyond the rope: the advertising boards, the stands (a front wall then stepped tiers of seats,
// shared with stadium.js, which builds them from these numbers), the back wall and the sight screens.
export const STAND = { r0: 67, wall: 1.4, tread: 2.2, rise: 1.15, tiers: 14 };
export const BOARD_R = BOUNDARY_R + 3.5, BOARD_H = 1.0;
const STAND_END = STAND.r0 + STAND.tiers * STAND.tread;
/** height of the stand's floor (the seats' tread) at distance r from the middle; 0 on the grass */
export function standFloor(r) {
  if (r < STAND.r0) return 0;
  return STAND.wall + Math.min(STAND.tiers - 1, Math.floor((r - STAND.r0) / STAND.tread)) * STAND.rise;
}
/** bounce a radial-velocity component off a cylindrical face (n = outward normal), e restitution */
function offRadial(b, nx, nz, e, keep = 0.7) {
  const vr = b.vx * nx + b.vz * nz;
  if (vr <= 0) return false;
  const tx = b.vx - vr * nx, tz = b.vz - vr * nz;
  b.vx = tx * keep - vr * e * nx; b.vz = tz * keep - vr * e * nz;
  b.vy *= keep;
  return true;
}
/**
 * After a free step of the ball from (px, py, pz): keep it out of the boards, the stands and the sight
 * screens, so a six is seen to land: clattering off the seats, bouncing up the tiers and coming to rest
 * among them. Returns true when it hit something (for a sound).
 */
export function standCollide(b, px, py, pz) {
  const r = Math.hypot(b.x, b.z);
  if (r < BOARD_R - 0.5) return false;
  const nx = b.x / r, nz = b.z / r, pr = Math.hypot(px, pz);
  // sight screens (boxes behind each end, 18 m wide, 8 m high)
  if (Math.abs(b.x) < 9 && b.y < 8 + BALL_R && Math.abs(b.z) > 68.2 - BALL_R && Math.abs(pz) <= 68.2 - BALL_R && b.vz * Math.sign(b.z) > 0) {
    b.z = pz; b.vz = -b.vz * 0.3; b.vx *= 0.7; b.vy *= 0.7; b.rolling = false;
    return true;
  }
  // advertising boards: a low wall at BOARD_R
  if (pr < BOARD_R && r >= BOARD_R - BALL_R && b.y < BOARD_H + BALL_R) {
    if (offRadial(b, nx, nz, 0.35)) { b.x = px; b.z = pz; return true; }
  }
  if (r < STAND.r0 - BALL_R) return false;
  // the back wall
  if (r > STAND_END - BALL_R) {
    if (offRadial(b, nx, nz, 0.3)) { b.x = px; b.z = pz; b.rolling = false; return true; }
    return false;
  }
  const fl = standFloor(r + BALL_R * 0.5);
  if (b.y - BALL_R >= fl) return false;
  if (py - BALL_R >= fl - 0.02) {
    // came down onto a row of seats: bounce, losing a lot to the seats; settle once it's slow
    b.y = fl + BALL_R;
    if (-b.vy > 1.6) { b.vy = -b.vy * 0.38; b.vx *= 0.55; b.vz *= 0.55; b.bounces++; }
    else { b.vy = 0; b.vx = 0; b.vz = 0; b.rolling = false; b.stopped = true; }
    return true;
  }
  // ran into the front wall or the riser of the next tier
  b.x = px; b.z = pz;
  if (!offRadial(b, nx, nz, 0.3)) { b.vx *= 0.5; b.vz *= 0.5; }
  if (b.rolling && b.y > BALL_R + 0.01) b.rolling = false;
  return true;
}

/** Compute launch velocity so a delivery pitches at target (accounts for drag & swing iteratively). */
export function aimDelivery(release, target, speed, swing, spin) {
  let tx = target.x, tz = target.z;
  let ball;
  for (let iter = 0; iter < 4; iter++) {
    const dx = tx - release.x, dz = tz - release.z;
    const d = Math.hypot(dx, dz);
    const t = d / speed;
    ball = makeBall();
    ball.x = release.x; ball.y = release.y; ball.z = release.z;
    ball.vx = dx / t - 0.5 * swing * t;
    ball.vz = dz / t;
    ball.vy = (-(release.y - BALL_R) + 0.5 * G * t * t) / t;
    ball.swing = swing; ball.spin = spin; ball.delivery = true;
    const sim = cloneBall(ball);
    let guard = 0;
    while (sim.bounces === 0 && guard++ < 2000) stepBall(sim, 1 / 480);
    if (!sim.firstBounce) break;
    tx += target.x - sim.firstBounce.x;
    tz += target.z - sim.firstBounce.z;
  }
  return ball;
}
