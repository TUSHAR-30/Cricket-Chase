// World units are metres. Pitch runs along Z.
// Striker's stumps at +Z, bowler's end at -Z. Off side (right-handed batter) is +X.
export const STUMPS_Z = 10.06;
export const CREASE_Z = 8.84;
export const STUMP_HW = 0.115;
export const STUMP_H = 0.71;
export const BOUNDARY_R = 62;
export const INNER_R = 27.4;
export const BALL_R = 0.036;
export const G = 9.81;

export const CONTACT_Z = 8.6;   // where the bat meets the ball
export const PAD_Z = 9.05;      // front pad plane
export const WIDE_OFF = 1.0;
export const WIDE_LEG = -0.8;
// the line-and-length pad (bowling, mainly for touch screens): the batter's half seen from above the
// way the bowler sees it, batter's stumps at the top and the off side on the left; edges in metres
export const AIM_PAD = { xL: 1.8, xR: -1.8, zT: 10.6, zB: -3.5 };

export const PLUS_SPOT = { x: -0.35, z: 9.4 };   // striker's end, in the crease
export const MINUS_SPOT = { x: -1.25, z: -9.4 };  // non-striker's end
export const RUN_LEN = 18.8;
export const RUN_SPEED = 7.0;
export const THROW_SPEED = 27;
export const SWING_DELAY = 0.2;  // seconds from button press to bat contact

export const DIFFICULTY = {
  easy:   { window: 0.21, aiBowlSigma: 0.5,  aiBatSigma: 0.095, catchAdj: -0.12, hint: true,  spot: true, slow: 0.72 },
  medium: { window: 0.165, aiBowlSigma: 0.32, aiBatSigma: 0.075, catchAdj: 0,    hint: true,  spot: true, slow: 0.85 },
  hard:   { window: 0.13, aiBowlSigma: 0.2,  aiBatSigma: 0.06,  catchAdj: 0.05, hint: false, spot: false, slow: 1 },
};
