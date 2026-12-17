// Pure ball physics (no three.js) so it can be used for prediction and AI planning.
import { G, BALL_R } from './constants.js';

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
