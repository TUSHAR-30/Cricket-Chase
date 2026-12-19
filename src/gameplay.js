import * as THREE from 'three';
import {
  STUMPS_Z, STUMP_HW, STUMP_H, BOUNDARY_R, BALL_R, CONTACT_Z, PAD_Z, WIDE_OFF, WIDE_LEG, CREASE_Z, AIM_PAD,
  PLUS_SPOT, MINUS_SPOT, RUN_LEN, RUN_SPEED, THROW_SPEED, SWING_DELAY, DIFFICULTY,
} from './constants.js';
import { makeBall, stepBall, cloneBall, aimDelivery, standCollide, standFloor } from './physics.js';
import { Humanoid } from './humanoid.js';
import { makeBallTexture } from './textures.js';
import { Recorder } from './replay.js';
import { Fireworks } from './fx.js';
import { BigScreen } from './bigscreen.js';
import { Review } from './review.js';
import { Highlights } from './highlights.js';
import { clamp, lerp, rand, chance, gauss, weighted, wrapAngle, smooth } from './utils.js';

const STEP = 1 / 240;
// the ball reaches the stumps in the frame being recorded now, and the bails only start to fly on the
// following frame (the stumps are animated after the game update): freeze about two frames later
const BREAK_LAG = 0.035;
const STRIKER_POS = { x: -0.32, z: 9.3 };
const surname = (n) => (n || '').split('. ').pop();
// a pace bowler's bound and gather start this long before the end of the run-up
const PACE_LEAD = 0.25;
const JOINT_NAMES = ['hips', 'spine', 'neck', 'shL', 'elL', 'shR', 'elR', 'hipL', 'knL', 'hipR', 'knR', 'handR', 'handL'];

// ------------------------------------------------------------------ Actor
// what runners steer round: everyone on the field, and both sets of stumps
const AVOID = { actors: [], stumps: [STUMPS_Z, -STUMPS_Z] };
const _steer = new THREE.Vector3();

class Actor {
  constructor(scene, opts, info = {}) {
    this.h = new Humanoid(opts);
    scene.add(this.h.root);
    this.info = info;
    // a left-hander's body is simulated mirror-imaged (see Humanoid.setMirror): its root holds the
    // mirrored position, and the actor keeps the real one
    this.pos = this.h.mirror ? new THREE.Vector3() : this.h.root.position;
    this.target = null;
    this.speed = 7;
    this.moveSpeed = 7;
    this.facing = 0;
    this.yaw = 0;
    this.idleAnim = 'idle';
    this.busy = 0;
    this.slide = null;
    this.carryBat = !!opts.bat;
  }

  place(x, z, face) {
    this.pos.set(x, 0, z);
    this.target = null;
    this.onArrive = null;
    this.faceOnArrive = null;
    this.slide = null;
    if (face !== undefined) this.setYaw(face);
  }

  lookAt(x, z) { this.facing = Math.atan2(x - this.pos.x, z - this.pos.z); }

  /** face a direction immediately */
  setYaw(a) {
    this.facing = a;
    this.yaw = a;
    this.syncRoot();
  }

  /** the body's root from our position and yaw (mirrored for a left-hander) */
  syncRoot() {
    const r = this.h.root;
    if (this.h.mirror) { r.position.set(-this.pos.x, this.pos.y, this.pos.z); r.rotation.set(0, -this.yaw, 0); }
    else r.rotation.set(0, this.yaw, 0);
  }

  moveTo(x, z, speed = this.speed, idle) {
    this.target = { x, z };
    this.thenTo = null;
    this.moveSpeed = speed;
    if (idle) this.idleAnim = idle;
  }

  /**
   * Steer round whatever is in the way (other players, umpires, the stumps) instead of running through
   * it: each obstacle a little ahead and close to the line of running pushes the heading sideways,
   * more the closer it is. Obstacles at the destination itself are ignored (reaching the stumps, the ball).
   */
  steer(ux, uz, dist) {
    let sx = 0, sz = 0;
    const tx = this.target.x, tz = this.target.z;
    const consider = (ox, oz, R) => {
      if (Math.hypot(tx - ox, tz - oz) < R + 0.35) return;
      const rx = ox - this.pos.x, rz = oz - this.pos.z;
      const along = rx * ux + rz * uz;
      const rr = Math.hypot(rx, rz);
      if (rr < R * 0.9) { sx -= (rx / (rr || 1)) * 1.2; sz -= (rz / (rr || 1)) * 1.2; return; } // already touching: step apart
      if (along <= 0 || along > Math.min(3, dist + R)) return;
      const px = rx - along * ux, pz = rz - along * uz, perp = Math.hypot(px, pz);
      if (perp >= R) return;
      const w = ((R - perp) / R) * (1 - along / 3.2);
      // go round on the side we're already on (or the left, dead ahead)
      const nx = perp > 1e-3 ? -px / perp : -uz, nz = perp > 1e-3 ? -pz / perp : ux;
      sx += nx * w * 1.6; sz += nz * w * 1.6;
    };
    for (const a of AVOID.actors) {
      if (a === this || !a.h.root.visible) continue;
      consider(a.pos.x, a.pos.z, 0.6);
    }
    for (const z of AVOID.stumps) consider(0, z, 0.45);
    const x = ux + sx, z = uz + sz, l = Math.hypot(x, z) || 1;
    return _steer.set(x / l, 0, z / l);
  }

  slideTo(x, z, dur, easeOut = false) { this.slide = { x0: this.pos.x, z0: this.pos.z, x, z, t: 0, dur, easeOut }; }

  update(dt) {
    if (this.busy > 0) this.busy -= dt;
    if (this.slide) {
      const s = this.slide;
      s.t += dt;
      const k = Math.min(1, s.t / s.dur);
      const u = s.easeOut ? 1 - (1 - k) * (1 - k) : smooth(k); // easeOut: arrives moving, slows to a stop (a dive's slide)
      this.pos.x = lerp(s.x0, s.x, u); this.pos.z = lerp(s.z0, s.z, u);
      if (s.t >= s.dur) this.slide = null;
    } else if (this.target) {
      const dx = this.target.x - this.pos.x, dz = this.target.z - this.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.06) {
        const step = Math.min(d, this.moveSpeed * dt);
        const dir = this.steer(dx / d, dz / d, d);
        this.pos.x += dir.x * step; this.pos.z += dir.z * step;
        this.facing = Math.atan2(dir.x, dir.z);
        if (this.busy <= 0) { this.h.runSpeed = this.moveSpeed; this.h.play('run', { carry: this.carryBat, arms: this.runArms || null }); }
      } else if (this.thenTo) {
        // a second leg of the same move (no stop in between)
        const n = this.thenTo;
        this.thenTo = null;
        this.moveTo(n.x, n.z, n.speed, n.idle);
      } else {
        this.target = null;
        if (this.busy <= 0) this.h.play(this.idleAnim);
        if (this.faceOnArrive) { this.lookAt(this.faceOnArrive.x, this.faceOnArrive.z); this.faceOnArrive = null; }
        if (this.onArrive) { const cb = this.onArrive; this.onArrive = null; cb(); }
      }
    }
    // keep our own yaw and rebuild the whole rotation: replays restore quaternions, and reading
    // rotation.y back from those can come out as an equivalent (pi, y', pi) Euler that faces the wrong way
    this.yaw = wrapAngle(this.yaw + wrapAngle(this.facing - this.yaw) * Math.min(1, dt * 9));
    this.syncRoot();
    this.h.update(dt);
  }

  dispose() { this.h.dispose(); }
}

/**
 * Spinners' run-ups. len: metres, dur: seconds, x0: start (wide of the stumps), curve: how much the
 * approach bends in from wide, hop: gather jump height, prog(τ): distance covered at time fraction τ.
 */
const SPIN_STYLES = [
  // 0 classic: a few walking steps that build into a light jog, slightly angled
  { len: 6.5, dur: 2.0, x0: 1.3, curve: 0, hop: 0.08, prog: (t) => Math.pow(t, 1.3) },
  // 1 leg-spinner's angled, bouncing approach from wide that straightens at the crease
  { len: 7.5, dur: 2.15, x0: 3.4, curve: 1, hop: 0.1, prog: (t) => Math.pow(t, 1.15) },
  // 2 bounding strides into a big leap
  { len: 6.0, dur: 1.9, x0: 0.85, curve: 0, hop: 0.2, prog: (t) => t },
  // 3 short walk, a moment of stillness at the crease, then deliver
  { len: 4.0, dur: 2.05, x0: 0.95, curve: 0, hop: 0.03, pause: [0.66, 0.86], prog: (t) => (t < 0.66 ? (t / 0.66) * 0.9 : t < 0.86 ? 0.9 : 0.9 + ((t - 0.86) / 0.14) * 0.1) },
];

function fieldSpots(spin) {
  const P = (a, r) => ({ x: Math.sin(a) * r, z: 9 - Math.cos(a) * r });
  return spin
    ? [P(1.9, 13), P(1.35, 23), P(0.8, 24), P(0.2, 26), P(-0.22, 26), P(-1.1, 22), P(-1.85, 50), P(0.5, 53), P(-0.55, 53)]
    : [{ x: 1.7, z: 13.6 }, P(1.6, 24), P(0.95, 25), P(0.25, 27), P(-0.25, 27), P(-1.0, 24), P(-2.55, 48), P(0.75, 52), P(-0.75, 52)];
}

// ------------------------------------------------------------------ Game
export class Game {
  constructor({ scene, camera, rig, ui, audio, stadium, input }) {
    Object.assign(this, { scene, camera, rig, ui, audio, stadium, input });
    this.ball = makeBall();
    this.ballPos = new THREE.Vector3(0, 1, 0);
    this.prevBallPos = new THREE.Vector3();
    this.actors = [];
    AVOID.actors = this.actors;
    this.fielders = [];
    this.state = 'idle';
    this.paused = false;
    this.autoplay = false;
    this.timers = [];
    this.onInningsOver = () => {};
    this.onMatchOver = () => {};
    this.onEvent = () => {};
    this.userBat = { power: 1, color: null, grip: null };
    this.screen = new BigScreen(scene);
    this.review = new Review(this);
    this.highlights = new Highlights(this);
    this.replaysOn = true;
    this.recorder = new Recorder();
    // the bowling camera keeps the bowler in shot from the top of his run-up
    // (not while the player is placing the pitch marker, which needs the tight view)
    rig.bowlerTrack = () => (this.bowler && (this.state === 'prep' || this.state === 'runup') ? this.bowler.pos : null);
    rig.eyeTrack = () => (this.striker ? this.striker.h.eyeWorld(this._eye || (this._eye = new THREE.Vector3())) : null);
    this.fireworks = new Fireworks(scene);
    this.raycaster = new THREE.Raycaster();
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.buildBallVisuals();

    input.on('action', (a) => this.onAction(a));
    input.on('aimDelta', (dx, dy) => this.onAimDelta(dx, dy));
    input.on('aimHover', (x, y) => this.onAimHover(x, y));
    input.on('aimSet', (x, y) => this.onAimSet(x, y));
    input.on('aimLeave', () => { this.ghostAt = null; });
    input.on('aimPad', (u, v) => this.onAimPad(u, v));
    input.on('variation', (i) => this.selectVariation(i));
    input.on('side', () => this.toggleSide());
  }

  buildBallVisuals() {
    const s = this.scene;
    this.ballMesh = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_R * 1.9, 16, 12),
      new THREE.MeshStandardMaterial({ map: makeBallTexture(), roughness: 0.4, emissive: '#ffffff', emissiveIntensity: 0.12 }),
    );
    this.ballMesh.castShadow = true;
    s.add(this.ballMesh);

    this.ballShadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.09, 16),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }),
    );
    this.ballShadow.rotation.x = -Math.PI / 2;
    s.add(this.ballShadow);

    this.trailN = 14;
    this.trail = new THREE.InstancedMesh(
      new THREE.SphereGeometry(BALL_R * 1.6, 6, 4),
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.3, depthWrite: false }),
      this.trailN,
    );
    this.trail.frustumCulled = false;
    this.trailPts = [];
    s.add(this.trail);

    // pitch marker: a bright electric-blue target with a dark outline, so it stands out on the
    // light pitch in sun and shade alike (not tone-mapped, so it keeps its full colour)
    const mk = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false });
    const target = (main, dark) => {
      const root = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.25, 40), main);
      root.rotation.x = -Math.PI / 2;
      root.visible = false;
      const outline = new THREE.Mesh(new THREE.RingGeometry(0.25, 0.29, 40), dark);
      const inline = new THREE.Mesh(new THREE.RingGeometry(0.13, 0.16, 40), dark);
      const dot = new THREE.Mesh(new THREE.CircleGeometry(0.055, 20), main);
      const dotRim = new THREE.Mesh(new THREE.RingGeometry(0.055, 0.075, 20), dark);
      for (const m of [outline, inline, dot, dotRim]) { m.renderOrder = 1; root.add(m); }
      // four crosshair ticks
      for (let k = 0; k < 4; k++) {
        const t = new THREE.Mesh(new THREE.PlaneGeometry(0.035, 0.09), main);
        const a = (k * Math.PI) / 2;
        t.position.set(Math.cos(a) * 0.335, Math.sin(a) * 0.335, 0);
        t.rotation.z = a + Math.PI / 2;
        root.add(t);
      }
      s.add(root);
      return root;
    };
    this.marker = target(mk('#12a8ff', 1), mk('#04121f', 0.55));
    // mouse preview: a faint copy of the marker under the cursor (a click moves the real one there)
    const ghostMat = mk('#d8f0ff', 0.38);
    this.ghost = this.marker.clone();
    this.ghost.traverse((o) => { if (o.isMesh) o.material = ghostMat; });
    this.ghost.visible = false;
    s.add(this.ghost);
    this.ghostAt = null;

    // batting: where the computer's delivery will pitch, the same kind of target in vivid orange,
    // shown from the start of the run-up (easy / medium)
    this.spotMats = [mk('#ff6a13', 0), mk('#2a0d00', 0)];
    this.spot = target(this.spotMats[0], this.spotMats[1]);
    this.spot.visible = true;
    this.spotA = 0; // current opacity
    this.spotOn = false;
    this.ballMesh.visible = this.ballShadow.visible = this.trail.visible = false;
  }

  later(sec, fn) { this.timers.push({ t: sec, fn }); }

  /** you're batting and chose a camera at the batting end: behind the batter or the batter's eye */
  get batCamOn() { return !!this.match && ((this.match.userBatting && !this.autoplay) || (this.forceBatCam && this.match.userBatting)) && this.batCamPref !== 'broadcast'; }

  /** point the batting view and the aim controls at the chosen camera (each ball, or on a switch) */
  updateBatCam() {
    const on = this.batCamOn;
    this.rig.batCam = on;
    this.rig.batEye = on && this.batCamPref === 'eye';
    this.rig.keeperZ = this.keeperZ || 13.6;
    this.ui.setAimLabels(on, this.hand);
    this.ui.showCamBtn(!!this.match && this.match.userBatting && !this.autoplay);
  }

  /** switch the batting camera now; between deliveries the view glides over, mid-play it waits */
  setBatCam(pref) {
    this.batCamPref = pref;
    if (!this.match || this.theatreActive) return;
    if (this.state === 'prep' || this.state === 'runup' || this.state === 'aim') {
      this.updateBatCam();
      this.rig.setBowlView();
    } else if (this.state !== 'delivery') this.ui.setAimLabels(this.batCamOn, this.hand);
  }

  /** show the side-on mini view while the ball is in play after a hit */
  get pipVisible() {
    if (!this.match || this.theatreActive) return false;
    return this.contactMade && (this.state === 'play' || (this.state === 'dead' && this.run.completed > 0));
  }

  // ================================================================ setup
  clearActors() {
    this.timers = [];
    for (const a of this.actors) a.dispose();
    this.actors = [];
    AVOID.actors = this.actors;
    this.fielders = [];
    this.batters = [];
    this.batterActors = new Map();
    this.umpires = [];
  }

  addActor(opts, info) {
    const a = new Actor(this.scene, opts, info);
    this.actors.push(a);
    return a;
  }

  startMatch(match) {
    this.match = match;
    this.highlights.reset();
    this.stadium.setTeams(match.teams[match.userTeam].primary, match.teams[1 - match.userTeam].primary);
    const tm = this.matchTime || 'day';
    this.stadium.setTime(tm === 'random' ? (Math.random() < 0.5 ? 'night' : 'day') : tm);
    this.diff = DIFFICULTY[match.difficulty];
    this.varIdx = 0;
    this.userSides = {};
    this.side = 1;
    this.aim = { x: 0.15, z: 3.8 };
    this.beginInnings();
  }

  quit() {
    this.ui.cancelDrs();
    if (this.review.running) { this.review.active = null; this.review.clearTracking(); }
    document.getElementById('review-ui').classList.add('hidden');
    this.clearActors();
    this.state = 'idle';
    this.paused = false;
    this.stadium.freezeStumps = false;
    this.trail.visible = false;
    this.marker.visible = false;
    this.ui.hideBowlerPicker();
    this.ballMesh.visible = false;
    this.ballShadow.visible = false;
    this.trail.visible = false;
    this.match = null;
  }

  beginInnings() {
    this.clearActors();
    const m = this.match;
    const bowlTeam = m.bowlingTeam, batTeam = m.battingTeam;
    this.fielders = bowlTeam.players.map((p, i) => {
      const keeper = !!p.keeper;
      const a = this.addActor(
        {
          shirt: bowlTeam.primary, secondary: bowlTeam.secondary, trousers: bowlTeam.trousers, skin: p.skin,
          head: keeper ? 'helmet' : p.look.head, gearColor: keeper ? '#1b1b1b' : bowlTeam.trousers, keeper, pads: keeper,
          name: surname(p.name), number: p.look.number, look: p.look,
        },
        { name: p.name, idx: i },
      );
      a.speed = keeper ? 6.2 : rand(6.6, 7.6);
      a.role = keeper ? 'keeper' : 'field';
      return a;
    });
    this.keeper = this.fielders.find((f) => f.role === 'keeper');
    this.batterActors = new Map();
    this.batters = [];
    this.umpires = [['#a8714a', 'short'], ['#e0ac7e', 'bald']].map(([skin, hair]) => this.addActor({
      shirt: '#f1f1ee', plainShirt: true, trousers: '#2b2f38', skin, head: 'hat', hatColor: '#f5f2e6', umpire: true, longSleeve: true,
      look: { hair, hairColor: '#3a3a3a', height: 1.02, width: 1.1 },
    }));
    this.ballMesh.visible = true;
    this.ballShadow.visible = true;
    this.trail.visible = true;
    this.ui.showHud(true);
    this.firstBall = true;
    this.newBall();
  }

  /** each batter gets their own body (skin, build, name and number on the shirt) */
  batterActor(idx) {
    let a = this.batterActors.get(idx);
    if (a) return a;
    const m = this.match;
    const team = m.battingTeam;
    const p = team.players[idx];
    const myBat = m.userBatting && !this.autoplay ? this.userBat : {};
    a = this.addActor(
      {
        shirt: team.primary, secondary: team.secondary, trousers: team.trousers, skin: p.skin, head: 'helmet', gearColor: team.trousers,
        pads: true, gloves: true, bat: true, lefty: !!p.lefty, gripColor: myBat.grip, batColor: myBat.color, stickerColor: myBat.sticker, stickerHi: myBat.stickerHi,
        name: surname(p.name), number: p.look.number, look: p.look,
      },
      { idx, name: p.name },
    );
    a.carryBat = true;
    this.batterActors.set(idx, a);
    this.recorderDirty = true;
    return a;
  }

  refreshRecorderTargets() {
    const targets = [this.ballMesh, this.ballShadow];
    for (const a of this.actors) { targets.push(a.h.root, a.h.handGripL, a.h.handFreeL, a.h.handOpenR && a.h.handPointR ? a.h.handOpenR : null, a.h.handPointR); for (const j of JOINT_NAMES) targets.push(a.h.j[j]); }
    for (const st of [this.stadium.strikerStumps, this.stadium.bowlerStumps]) {
      for (const x of st.stumps) targets.push(x.mesh);
      for (const x of st.bails) targets.push(x.mesh);
    }
    this.recorder.setTargets(targets);
    this.recorderDirty = false;
  }

  /** dev test modes that make the batters run every ball */
  get tvRun() { return this.forceTV === 'runout' || this.forceTV === 'runnotout'; }

  get aiBats() { return !this.match.userBatting || this.autoplay; }
  /** batting controls not taught yet (early challenge levels): hidden, and their keys do nothing */
  setLocks(l = {}) { this.locks = l; this.ui.setBatLocks(l); }
  /** the striker's side: +1 right-handed, -1 left-handed (off side at +x / -x) */
  get hand() { return this.striker && this.striker.h.mirror ? -1 : 1; }
  /** where the ball reaches the batter, in his own frame (+x is always his off side) */
  get cB() { const c = this.pred.contact; return { x: c.x * this.hand, y: c.y }; }
  get aiBowls() { return this.match.userBatting || this.autoplay; }

  newBall() {
    const m = this.match, inn = m.inn;
    this.tipHold = false;
    const milestone = this.milestoneIdx;
    this.state = 'prep';
    this.timer = 0;
    this.stadium.strikerStumps.reset();
    this.stadium.bowlerStumps.reset();
    Object.assign(this.ball, makeBall());
    this.shot = null; this.aiShot = null; this.contactMade = false; this.contactRecT = null;
    this.flags = { contact: false, pad: false, stumps: false };
    this.plan = null; this.holder = null; this.holdTimer = null; this.thrown = null; this.pendingRunout = null; this.fielded = false;
    this.ballReturned = false; this.outcomeDecided = false; this.pendingOutcome = null; this.pendingAIRun = null; this.awaitingTV = false;
    this.run = { active: false, p: 0, completed: 0, queued: 0, delay: 0 };
    this.playT = 0;
    this.atBat = null;
    this.meter = null;
    this.trailPts.length = 0;
    this.runHintState = null;
    this.ui.setRunState(null);
    this.ui.setBackState(false);
    this.recorder.clear();
    this.replayInfo = null;
    this.releaseRecT = null;

    this.bowlerP = m.bowlerInfo;
    if (this.forceAISpin && m.userBatting) { // dev: &aispin, the computer bowls spin
      const sp = m.bowlingTeam.players.find((p) => p.bowl && p.bowl.type === 'spin');
      if (sp) this.bowlerP = sp;
    }
    this.bowlType = this.bowlerP.bowl.type;
    const spin = this.bowlType === 'spin';

    // fielding roles
    this.bowler = this.fielders[inn.bowler];
    const others = this.fielders.filter((f) => f !== this.bowler && f !== this.keeper);
    this.dropper = null;
    for (const f of this.fielders) { f.role = f === this.keeper ? 'keeper' : f === this.bowler ? 'bowler' : 'field'; f.busy = 0; f.planBlock = 0; f.willDive = false; f.dived = false; }
    // the field is set for the striker: mirrored for a left-hander
    const hs = this.batterActor(inn.striker).h.mirror ? -1 : 1;
    const spots = fieldSpots(spin).map((p) => ({ ...p, x: p.x * hs }));
    others.forEach((f, i) => {
      const s = spots[i];
      f.home = s;
      f.place(s.x, s.z);
      f.lookAt(0, 8.6);
      f.setYaw(f.facing);
      f.idleAnim = 'ready';
      f.h.play('idle', {}, { force: true, blend: 0 });
    });
    this.keeperZ = spin ? 10.95 : 13.6;
    this.keeper.place(0.12 * hs, this.keeperZ, Math.PI);
    this.keeper.idleAnim = 'keep';
    this.keeper.h.play('keep', {}, { force: true, blend: 0 });
    // every spinner has his own approach: off-spinners 0/2/3, leg-spinners 1/2
    this.spinStyle = null;
    if (spin) {
      const opts = this.bowlerP.bowl.dir === 'leg' ? [1, 2] : [0, 3, 2];
      this.spinStyle = opts[((this.bowlerP.look && this.bowlerP.look.number) || inn.bowler) % opts.length];
      if (this.forceSpinStyle != null) this.spinStyle = this.forceSpinStyle;
    }
    // over or around the wicket: the user picks per bowler; the computer decides at the start of each over
    if (this.aiBowls) {
      const key = `${m.inningsIdx}-${Math.floor(inn.balls / 6)}`;
      if (key !== this.aiSideKey) {
        this.aiSideKey = key;
        this.aiSide = chance(spin ? 0.3 : 0.15) ? -1 : 1;
        if (this.aiSide < 0) this.later(0.6, () => this.ui.sub('Around the wicket', 1500));
      }
      this.side = this.aiSide;
    } else {
      this.side = this.userSides[inn.bowler] || 1;
    }

    // batters (dismissed batters leave the field)
    for (const [idx, a] of this.batterActors) {
      if (idx !== inn.striker && idx !== inn.nonStriker) {
        a.dispose();
        this.actors.splice(this.actors.indexOf(a), 1);
        this.batterActors.delete(idx);
        this.recorderDirty = true;
      }
    }
    this.striker = this.batterActor(inn.striker);
    this.nonStriker = this.batterActor(inn.nonStriker);
    this.batters = [this.striker, this.nonStriker];
    if (this.recorderDirty) this.refreshRecorderTargets();
    for (const b of this.batters) { b.target = null; b.onArrive = null; b.diving = false; b.busy = 0; b.runArms = null; b.afterDive = null; }
    this.diveDown = false;
    this.striker.place(STRIKER_POS.x * this.hand, STRIKER_POS.z, this.hand * Math.PI / 2); // a left-hander takes guard and faces the other way
    this.guardB = STRIKER_POS.x; this.shuffling = false; // back to his guard for each ball
    this.striker.idleAnim = 'stance';
    // between balls the striker is already at the crease in his stance (tapping the bat), watching the bowler
    this.striker.h.play('stance', {}, { force: true, blend: 0 });
    this.placeBowlingEnd();
    this.nonStriker.idleAnim = 'leanBat';
    this.nonStriker.h.play('leanBat', {}, { force: true, blend: 0 });
    for (const f of this.fielders) f.runArms = null;
    // keeper waits, hands on knees, and only crouches as the bowler runs in
    this.keeper.h.play('keepWait', {}, { force: true, blend: 0 });
    // milestone: the batter raises the bat to the crowd
    this.prepTime = 1.3;
    if (this.milestoneIdx != null) {
      const a = this.batters.find((b) => b.info.idx === this.milestoneIdx);
      if (a) { a.h.play('raiseBat', {}, { force: true }); this.prepTime = 2.6; }
      this.milestoneIdx = null;
    }
    this.atPlus = this.striker;
    this.atMinus = this.nonStriker;

    this.umpires[0].h.play('idle', {}, { force: true });
    this.umpires[1].place(-24, 9.2, Math.PI / 2);
    this.umpires[1].h.play('idle', {}, { force: true });

    this.updateBatCam();
    this.rig.setBowlView(this.firstBall);
    this.firstBall = false;
    this.ui.updateHud(m);
    this.screen.setScore(m);

    if (this.aiBowls) {
      this.pendingSpec = this.planAIDelivery();
      this.timer = 0;
    }
    if (m.userBatting && !this.autoplay) {
      this.ui.setControls('bat');
      this.ui.setBatPhase('ready');
      this.input.enabled = { bat: true, bowl: false };
      this.state = 'prep';
    } else if (!m.userBatting && !this.autoplay) {
      this.ui.setControls('bowl');
      this.input.enabled = { bat: false, bowl: true };
      // start of an over: the captain (you) chooses who bowls it
      if (inn.balls % 6 === 0 && inn.thisOver.length === 0 && inn.pickedAt !== inn.balls) {
        this.milestoneIdx = milestone; // keep the celebration for when the over actually starts
        this.showBowlerPicker();
        return;
      }
      this.ui.hideBowlerPicker();
      this.setupUserBowling();
      this.state = 'aim';
    } else {
      this.ui.setControls(null);
      this.input.enabled = { bat: false, bowl: false };
      this.state = 'prep';
    }
    this.onEvent('ball', { userBatting: m.userBatting && !this.autoplay });
  }

  resumeAfterRevive() {
    this.ui.updateHud(this.match);
    this.newBall();
  }

  // ================================================================ bowling (user)
  /** Deliveries the user can pick. sw/sp: direction of the movement (+x = towards off side) for the card icon. */
  variationList() {
    const p = this.bowlerP.bowl;
    if (p.type === 'spin') {
      const d = p.dir === 'leg' ? 1 : -1;
      return p.dir === 'leg'
        ? [{ label: 'Leg break', short: 'Leg br.', key: 'turn', sp: d, color: '#c48bff' }, { label: 'Googly', short: 'Googly', key: 'other', sp: -d, color: '#ff6fae' }, { label: 'Top-spinner', short: 'Top', key: 'straight', sp: 0, color: '#8fd0ff' }]
        : [{ label: 'Off break', short: 'Off br.', key: 'turn', sp: d, color: '#c48bff' }, { label: 'Arm ball', short: 'Arm', key: 'other', sw: -d, color: '#ff6fae' }, { label: 'Straighter', short: 'Str.', key: 'straight', sp: 0, color: '#8fd0ff' }];
    }
    return [
      { label: 'Straight', short: 'Str.', key: 'straight', sw: 0, color: '#4fb4ff' },
      { label: 'Inswing', short: 'In', key: 'in', sw: -1, color: '#5cf09e' },
      { label: 'Outswing', short: 'Out', key: 'out', sw: 1, color: '#ffa94d' },
    ];
  }

  /**
   * Bowler at the top of his run-up, non-striker and umpire, for the current side.
   * Over the wicket (side 1) the right-arm bowler runs in on the off side (+x) with his arm next to the
   * stumps; around the wicket (-1) he comes in on the other side, arm away from the stumps, and the
   * non-striker swaps sides to keep out of his way. The umpire stands straight behind the stumps.
   */
  placeBowlingEnd() {
    const side = this.side;
    const spin = this.bowlType === 'spin';
    const ss = spin ? SPIN_STYLES[this.spinStyle] : null;
    this.runupLen = spin ? ss.len : 17;
    this.endX = side > 0 ? 0.45 : -0.7;
    this.releaseX = side > 0 ? 0.28 : -0.9;
    this.startX = this.endX + side * ((spin ? ss.x0 : 0.6) - 0.45);
    // the whole delivery stride sits this far back so the front foot lands just behind the popping
    // crease (measured: unshifted, the front toe landed ~0.95 m (pace) / ~0.8 m (spin) over the line)
    this.strideBack = spin ? 0.8 : 0.97;
    this.bowler.place(this.startX, -9.9 - this.strideBack - this.runupLen, Math.atan2(this.endX - this.startX, this.runupLen));
    this.bowler.idleAnim = 'idle';
    this.bowler.h.play('idle', {}, { force: true, blend: 0 });
    this.nsX = side > 0 ? MINUS_SPOT.x : -MINUS_SPOT.x;
    this.nonStriker.place(this.nsX, MINUS_SPOT.z, 0);
    this.umpires[0].place(-side * 0.12, -12.3, 0);
  }

  toggleSide() {
    if (this.state !== 'aim' || !this.match || this.aiBowls) return;
    this.side = -this.side;
    this.userSides[this.match.inn.bowler] = this.side;
    this.audio.click();
    this.placeBowlingEnd();
    this.nonStriker.h.play('leanBat', {}, { force: true, blend: 0 });
    this.ui.setSide(this.side);
  }

  showBowlerPicker() {
    const m = this.match;
    this.state = 'pick';
    this.marker.visible = false;
    this.ui.setAimHint(false);
    this.ui.showPace(false);
    // display order (also the 1-9 keys): suggested bowler, other available bowlers by skill, then unavailable
    const sug = m.inn.bowler;
    this.bowlerOpts = m.bowlerOptions().sort((a, b) =>
      (b.i === sug) - (a.i === sug) || b.ok - a.ok || b.bowl.skill - a.bowl.skill);
    const overNo = Math.floor(m.inn.balls / 6) + 1;
    this.ui.showBowlerPicker(this.bowlerOpts, sug, `Over ${overNo} of ${m.overs}`, this.captainTip(this.bowlerOpts, overNo), (i) => this.chooseBowler(i));
  }

  /** one line of captain's advice for the picker, from the match so far */
  captainTip(opts, overNo) {
    const m = this.match;
    const ok = opts.filter((o) => o.ok);
    const eco = (o) => { const f = m.inn.bowlers[o.i]; return f.balls ? f.runs / (f.balls / 6) : null; };
    const star = ok.filter((o) => o.wkts >= 2).sort((a, b) => b.wkts - a.wkts)[0];
    if (overNo === 1) return 'New ball: open with your quickest bowler.';
    if (overNo === m.overs) return 'Last over: back your most accurate bowler.';
    if (star) return `${star.name} has ${star.wkts} wickets. Keep him on!`;
    const group = (type) => {
      const fs = opts.filter((o) => (type === 'spin' ? o.bowl.type === 'spin' : o.bowl.type !== 'spin')).map((o) => m.inn.bowlers[o.i]).filter((f) => f.balls);
      const balls = fs.reduce((s, f) => s + f.balls, 0), runs = fs.reduce((s, f) => s + f.runs, 0);
      return balls >= 6 ? runs / (balls / 6) : null;
    };
    const pace = group('pace'), spin = group('spin');
    if (pace != null && spin != null && Math.abs(pace - spin) >= 2) {
      return pace < spin ? `Pace is cheaper (${pace.toFixed(1)} an over vs ${spin.toFixed(1)} for spin).` : `Spin is cheaper (${spin.toFixed(1)} an over vs ${pace.toFixed(1)} for pace).`;
    }
    const exp = ok.filter((o) => eco(o) != null && eco(o) > 11)[0];
    if (exp) return `${exp.name} is going at ${eco(exp).toFixed(1)} an over. Maybe rest him.`;
    const fresh = ok.find((o) => !m.inn.bowlers[o.i].balls);
    if (fresh) return `${fresh.name} hasn't bowled yet: a fresh face can surprise the batters.`;
    return 'Mix pace and spin to keep the batters guessing.';
  }

  chooseBowler(i) {
    if (this.state !== 'pick' || !this.bowlerOpts) return;
    const o = this.bowlerOpts.find((x) => x.i === i);
    if (!o || !o.ok) return;
    this.audio.init();
    this.audio.click();
    this.match.inn.bowler = i;
    this.match.inn.pickedAt = this.match.inn.balls;
    this.ui.hideBowlerPicker();
    this.newBall();
  }

  setupUserBowling() {
    this.variations = this.variationList();
    if (this.varIdx >= this.variations.length) this.varIdx = 0;
    this.ui.setVariations(this.variations, this.varIdx, (i) => this.selectVariation(i));
    this.ui.setAimHint(true, this.hand);
    this.ui.showPace(false);
    this.ui.setBowlBtn('BOWL');
    this.ui.setSide(this.side);
    this.marker.visible = true;
  }

  selectVariation(i) {
    if (this.state === 'pick') { if (this.bowlerOpts && this.bowlerOpts[i]) this.chooseBowler(this.bowlerOpts[i].i); return; }
    if (this.state !== 'aim' || !this.variations || i >= this.variations.length) return;
    this.varIdx = i;
    this.audio.click();
    this.ui.setVariations(this.variations, this.varIdx, (k) => this.selectVariation(k));
  }

  clampAim() {
    this.aim.x = this.hand > 0 ? clamp(this.aim.x, -1.3, 1.5) : clamp(this.aim.x, -1.5, 1.3);
    this.aim.z = clamp(this.aim.z, -3.5, 9.6);
  }

  onAimDelta(dx, dy) {
    if (this.state !== 'aim') return;
    this.onEvent('aimed', {});
    this.aim.x -= dx * 0.008;
    this.aim.z -= dy * 0.04;
    this.clampAim();
  }

  /** the line-and-length pad: u, v in 0..1 across / down it (see AIM_PAD) */
  onAimPad(u, v) {
    if (this.state !== 'aim') return;
    this.onEvent('aimed', {});
    this.aim.x = AIM_PAD.xL + (AIM_PAD.xR - AIM_PAD.xL) * u;
    this.aim.z = AIM_PAD.zT + (AIM_PAD.zB - AIM_PAD.zT) * v;
    this.clampAim();
  }

  /** where the mouse points on the ground, clamped to the places a delivery can pitch (or null) */
  aimPoint(cx, cy) {
    const ndc = new THREE.Vector2((cx / window.innerWidth) * 2 - 1, -(cy / window.innerHeight) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const p = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.groundPlane, p)) return null;
    return { x: clamp(p.x, -1.3, 1.5), z: clamp(p.z, -3.5, 9.6) };
  }

  /** mouse over the field: only a faint preview of where a click would put the marker */
  onAimHover(cx, cy) {
    this.ghostAt = this.state === 'aim' ? this.aimPoint(cx, cy) : null;
  }

  /** mouse click (or drag with the button held): the marker goes there and stays put afterwards */
  onAimSet(cx, cy) {
    if (this.state !== 'aim') return;
    this.onEvent('aimed', {});
    const p = this.aimPoint(cx, cy);
    if (!p) return;
    this.aim.x = p.x; this.aim.z = p.z;
    this.clampAim();
    this.ghostAt = null;
  }

  /** km/h range of the pace bar for the current bowler */
  paceRange() {
    const t = this.bowlerP.bowl.type;
    return t === 'spin' ? [72, 98] : t === 'fast' ? [118, 151] : [112, 140];
  }

  paceKmh(s) {
    const [lo, hi] = this.paceRange();
    return Math.round(lo + (hi - lo) * s);
  }

  /** s: pace-bar value 0..1. rnd=false gives the nominal delivery. */
  buildUserSpec(s, rnd = true) {
    const p = this.bowlerP.bowl;
    const r = (lo, hi) => (rnd ? rand(lo, hi) : (lo + hi) / 2);
    const vr = this.variations[this.varIdx];
    const v = vr.key;
    const spec = { speed: this.paceKmh(s) / 3.6, swing: 0, spin: 0, target: { ...this.aim }, label: vr.label };
    if (p.type === 'spin') {
      const dir = p.dir === 'leg' ? 1 : -1;
      const flight = 1.2 - s * 0.4; // slower, loopier balls turn more
      if (v === 'turn') spec.spin = dir * r(1.0, 1.4) * flight;
      if (v === 'other') {
        if (p.dir === 'leg') spec.spin = -dir * r(0.7, 1.0) * flight;
        else spec.swing = -dir * r(1.0, 1.4); // arm ball drifts away
      }
      if (v === 'straight') spec.spin = dir * r(0, 0.2);
    } else {
      if (v === 'straight') spec.swing = rnd ? rand(-0.4, 0.4) : 0;
      if (v === 'in') spec.swing = -r(2.8, 3.8);
      if (v === 'out') spec.swing = r(2.8, 3.8);
    }
    spec.swing *= this.hand; spec.spin *= this.hand; // in / out, off / leg break: relative to the batter
    if (rnd) {
      // small natural scatter; bowling flat out in the red zone costs accuracy
      const effort = Math.max(0, s - 0.82) / 0.18;
      const dm = { easy: 0.8, medium: 1, hard: 1.2 }[this.match.difficulty] || 1;
      const sigma = (0.06 + (1 - p.skill) * 0.12 + effort * 0.38) * dm;
      spec.target.z += gauss() * sigma;
      spec.target.x += gauss() * sigma * 0.45;
      if (s < 0.25 && p.type !== 'spin') spec.label = vr.key === 'straight' ? 'Slower ball' : `Slower ${vr.label.toLowerCase()}`;
    }
    return spec;
  }

  // ================================================================ bowling (AI)
  planAIDelivery() {
    const p = this.bowlerP.bowl;
    const spin = p.type === 'spin';
    const length = weighted([['yorker', spin ? 5 : 10], ['full', 22], ['good', 44], ['short', spin ? 10 : 15], ['bouncer', spin ? 0 : 9]]);
    const Z = spin
      ? { yorker: 8.6, full: 6.2, good: 4.6, short: 2.6, bouncer: 2.6 }
      : { yorker: 9.0, full: 6.4, good: 3.8, short: 1.2, bouncer: -1.0 };
    const line = weighted([[0.12, 45], [0.35, 20], [0.0, 18], [-0.15, 10], [0.7, 7]]);
    const sig = this.diff.aiBowlSigma * (1.25 - p.skill * 0.5);
    const spec = { target: { x: (line + gauss() * sig * 0.45) * this.hand, z: Z[length] + gauss() * sig }, swing: 0, spin: 0, speed: 0, label: '' };
    if (this.forceDelivery) spec.target = { ...this.forceDelivery };
    if (spin) {
      const dir = p.dir === 'leg' ? 1 : -1;
      spec.speed = rand(21, 23.5);
      spec.spin = dir * rand(0.7, 1.5);
      spec.label = p.dir === 'leg' ? 'Leg break' : 'Off break';
      if (chance(0.18)) { spec.spin = -spec.spin * 0.6; spec.label = p.dir === 'leg' ? 'Googly' : 'Arm ball'; }
      else if (chance(0.15)) { spec.speed = rand(25, 26.5); spec.spin *= 0.25; spec.label = 'Quicker one'; }
    } else {
      spec.speed = p.type === 'fast' ? rand(37, 41) : rand(33, 36);
      const sw = weighted([[0, 40], [1, 30], [-1, 30]]);
      spec.swing = sw * rand(2, 3.8);
      spec.label = sw > 0 ? 'Outswinger' : sw < 0 ? 'Inswinger' : '';
      if (chance(0.12)) { spec.speed *= 0.78; spec.label = 'Slower ball'; }
      if (length === 'yorker') spec.label = 'Yorker';
      if (length === 'bouncer') spec.label = 'Bouncer';
    }
    // swing and turn are named for the batter (an outswinger leaves him): mirrored for a left-hander
    spec.swing *= this.hand; spec.spin *= this.hand;
    if (this.forceTV === 'lbw') this.tvLbwTarget(spec);
    return spec;
  }

  /**
   * dev (&tv=lbw): the batter shuffles to a random spot, the ball pitches anywhere (full to short,
   * sometimes outside leg) and the line is solved so it strikes the pad at a chosen point. That gives
   * a spread of in line / outside, hitting / missing, and umpire's calls.
   */
  tvLbwTarget(spec) {
    const lx = rand(-0.22, 0.22);
    this.striker.pos.x = lx;
    const ix = lx + rand(-0.2, 0.15);
    const rel = { x: this.releaseX ?? 0.28, y: spec.speed < 28 ? 2.05 : 2.2, z: -8.7 - (this.strideBack || 0) };
    const strikeAt = (tx, tz) => {
      const b = aimDelivery(rel, { x: tx, z: tz }, spec.speed, spec.swing, spec.spin);
      let g = 0;
      while (b.z < PAD_Z && g++ < 4000) stepBall(b, STEP);
      return b;
    };
    let tz = spec.speed < 28 ? rand(3.0, 7.2) : rand(2.4, 7.6), tx = ix;
    for (let k = 0; k < 8; k++) {
      const b = strikeAt(tx, tz);
      if (b.y > 0.66) { tz = Math.min(8.4, tz + 0.7); continue; } // would go over the pad: pitch it fuller
      const err = ix - b.x;
      if (Math.abs(err) < 0.005) break;
      tx += err;
    }
    spec.target = { x: tx, z: tz };
  }

  // ================================================================ input
  /** a tutorial tip asks the bowler to wait at his mark (see Tutorial.tip) */
  holdForTip() { if (!this.noTipHold) this.tipHold = true; }
  releaseTipHold() { if (!this.tipHold) return; this.tipHold = false; this.ui.coachReady(false); }

  onAction(a) {
    if (this.paused || !this.match) return;
    if (this.tipHold && this.state === 'prep') { this.releaseTipHold(); return; } // "ready": the bowler sets off
    if (this.state === 'replay') { this.endReplay(); return; }
    this.audio.init();
    if (this.match.userBatting && !this.autoplay) {
      const lk = this.locks || {};
      if ((a === 'loft' && lk.loft) || (a === 'defend' && lk.block)) return;
      if (a === 'ground' || a === 'loft' || a === 'defend') this.userShot(a);
      if (a === 'run' && !(lk.loft && !this.runHintState && !this.run.active)) this.callRun(); // first level: only when a run is on (RUN glows)
      if (a === 'back') this.sendBack();
    } else if (!this.match.userBatting && !this.autoplay && a === 'bowl') {
      if (this.state === 'pick') this.chooseBowler(this.match.inn.bowler);
      else if (this.state === 'aim') this.startRunup();
      else if (this.state === 'runup' && this.meter && !this.meter.locked) {
        this.meter.locked = true;
        this.paceS = this.meter.v;
        const kmh = this.paceKmh(this.meter.v);
        this.ui.setPace(this.meter.v, kmh, true);
        this.ui.setBowlBtn(`${kmh}`);
        this.audio.click();
      }
    }
  }

  userShot(type) {
    if (this.state !== 'delivery' || this.shot) return;
    if (this.flags.contact) { this.ui.timing('LATE', 'late'); return; }
    const dir = this.locks && this.locks.aim ? null : this.input.getDir(); // not taught aiming yet: the game picks the gap
    // from behind the batter the off side is on the right of the screen; from the bowler's end, the left
    // (a left-hander's off side is the other way round on screen)
    const angle = dir ? Math.atan2((this.rig.batCam ? 1 : -1) * this.hand * dir.x, dir.y) : this.chooseShotAngle(type);
    this.playShot({ type, angle, tPress: this.tBall, user: true });
    this.ui.setBatPhase('shot'); // the shot's played: the aim and shot buttons go
  }

  /**
   * Your footwork: hold the move buttons (← →) to shuffle across the crease, from the end of the last
   * ball until you play your shot. Left / right are on screen, whichever camera is in use. Where you
   * stand is where the shot is played from (playShot only steps a little further), and it decides
   * LBWs and balls sneaking past your legs too.
   */
  updateFootwork(dt) {
    const st = this.striker;
    const live = this.match.userBatting && !this.autoplay && st && !this.shot && st.busy <= 0 && !st.slide && !st.target
      && (this.state === 'prep' || this.state === 'runup' || this.state === 'delivery');
    const sh = live && !(this.locks && this.locks.move) ? this.input.getShuffle() : 0;
    if (!sh) {
      if (this.shuffling) {
        this.shuffling = false;
        if (live) st.h.play(this.state === 'delivery' ? 'stanceLift' : 'stance', {}, { blend: 0.15 });
      }
      return;
    }
    const H = this.hand, right = Math.sign(this.camera.matrixWorld.elements[0]) || 1; // the camera's right, in world x
    this.guardB = clamp((this.guardB ?? STRIKER_POS.x) + right * sh * H * 1.6 * dt, -1.05, 0.55); // batter's frame
    st.pos.x = this.guardB * H;
    this.shuffling = true;
    if (st.h.animName !== 'shuffle') st.h.play('shuffle', {}, { blend: 0.1 });
  }

  // ================================================================ run-up & release
  startRunup() {
    this.highlights.begin();
    this.state = 'runup';
    this.timer = 0;
    this.runupDur = this.bowlType === 'spin' ? SPIN_STYLES[this.spinStyle].dur : 2.1;
    if (!this.striker.busy || this.striker.busy <= 0) this.striker.h.play('stance', {}, { force: true, blend: 0.35 });
    this.keeper.h.play('keep', {}, { force: true, blend: 0.6 });
    this.released = false;
    this.bowlAnimStarted = false;
    for (const f of this.fielders) {
      if (f.role !== 'field') continue;
      const dx = 0 - f.pos.x, dz = 8.6 - f.pos.z, d = Math.hypot(dx, dz);
      const walk = Math.min(2.2, d * 0.08);
      f.moveTo(f.pos.x + (dx / d) * walk, f.pos.z + (dz / d) * walk, 1.6, 'ready');
      f.faceOnArrive = { x: 0, z: 8.6 };
    }
    this.onEvent('runup', {});
    // batting (easy / medium): the landing spot of the delivery that's coming, from the first stride
    this.spotOn = false;
    if (this.match.userBatting && this.diff.spot && !this.autoplay && this.pendingSpec && this.pendingSpec.target) {
      const t = this.pendingSpec.target;
      this.spot.position.set(t.x, 0.013, t.z);
      this.spotGoal = { x: t.x, z: t.z };
      this.spotOn = true;
    }
    if (!this.aiBowls) {
      this.meter = { v: 0, locked: false };
      const [lo, hi] = this.paceRange();
      this.ui.showPace(true, lo, hi);
      this.ui.setAimHint(false);
      this.ui.setBowlBtn('TAP!');
    }
  }

  updateRunup(dt) {
    this.timer += dt;
    const bw = this.bowler;
    const rd = this.runupDur;
    if (this.meter && !this.meter.locked) {
      // pace bar rises and falls; slower on easier difficulties
      const w = 4.6 * this.diff.slow;
      this.meter.v = 0.5 + 0.5 * Math.sin(this.timer * w - Math.PI / 2);
      this.ui.setPace(this.meter.v, this.paceKmh(this.meter.v), false);
    }
    const sb = this.strideBack || 0;
    const z0 = -9.9 - sb - this.runupLen, zDel = -9.9 - sb;
    const ss = this.bowlType === 'spin' ? SPIN_STYLES[this.spinStyle] : null;
    if (this.timer < rd) {
      const u = this.timer / rd;
      if (!ss) {
        bw.pos.z = lerp(z0, zDel, u);
        bw.pos.x = lerp(this.startX, this.endX, u);
        bw.facing = Math.atan2(this.endX - this.startX, this.runupLen);
        bw.h.runSpeed = this.runupLen / rd;
        // the bound and gather start a quarter of a second before the delivery stride
        if (this.timer >= rd - PACE_LEAD) this.startBowlAnim(null);
        else bw.h.play('run');
      } else {
        const px = bw.pos.x, pz = bw.pos.z;
        const d = ss.prog(u);
        bw.pos.z = lerp(z0, zDel, d);
        // angled approaches bend in from wide and straighten for the last strides
        bw.pos.x = ss.curve ? this.endX + (this.startX - this.endX) * (1 - d) * (1 - d) : lerp(this.startX, this.endX, d);
        const idt = dt > 1e-5 ? 1 / dt : 0;
        const vx = (bw.pos.x - px) * idt, vz = (bw.pos.z - pz) * idt;
        const sp = Math.hypot(vx, vz);
        if (ss.pause && u >= ss.pause[0] && u < ss.pause[1]) {
          bw.h.play('spinGather', {}, { blend: 0.18 });
        } else if (sp > 0.2) {
          bw.facing = Math.atan2(vx, vz);
          bw.h.runSpeed = sp;
          bw.h.play('run', { spin: this.spinStyle }, { blend: 0.2 });
        }
      }
    } else {
      const t2 = this.timer - rd;
      this.startBowlAnim(ss);
      bw.facing = 0;
      bw.pos.z = lerp(zDel, -8.55 - sb, Math.min(1, t2 / 0.45));
      if (this.footLog) {
        const fl = bw.h.footWorld('L'), fr = bw.h.footWorld('R');
        this.footLog.push([+t2.toFixed(3), +bw.pos.z.toFixed(2), +fl.z.toFixed(2), +fl.y.toFixed(2), +fr.z.toFixed(2), +fr.y.toFixed(2)]);
      }
      if (t2 >= 0.42 && !this.released) {
        this.released = true;
        let spec = this.pendingSpec;
        if (!this.aiBowls) {
          // no tap: a stock medium-pace delivery
          const s = this.meter.locked ? this.meter.v : 0.55;
          this.paceS = s;
          spec = this.buildUserSpec(s);
          this.ui.showPace(false);
          this.marker.visible = false;
        }
        this.releaseBall(spec);
        if (ss) {
          bw.moveTo(this.side * 1.7, -4.8, 3.5, 'ready');
          bw.busy = 0.5;
        } else {
          // a fast bowler runs on through his follow-through, veering off the pitch, and slows down
          bw.moveTo(this.side * 0.9, -6.6, 5.2);
          bw.thenTo = { x: this.side * 1.7, z: -4.6, speed: 2.4, idle: 'ready' };
          bw.busy = 0.5;
        }
        bw.faceOnArrive = { x: 0, z: 8.6 };
      }
    }
  }

  /**
   * TV cut to the umpire making his signal (four, six, out, wide): a shot from the batting end, a
   * little to the side so the bowler's end stumps don't hide him. Held until the next camera change.
   */
  umpireCam(delay, fov) {
    this.later(delay, () => {
      if (this.state !== 'dead' || this.inCutscene || this.rig.mode === 'replay') return;
      const u = this.umpires[0].pos;
      // of a few angles in front of him, the one whose view of him nobody is standing in
      let best = null, bestClear = -1;
      for (const deg of [0, -30, 30, -55, 55]) {
        const az = (deg * Math.PI) / 180;
        const cx = u.x + Math.sin(az) * 5.2, cz = u.z + Math.cos(az) * 5.2;
        let clear = 9;
        for (const a of this.actors) {
          if (a === this.umpires[0] || !a.h.root.visible) continue;
          const vx = u.x - cx, vz = u.z - cz, L2 = vx * vx + vz * vz;
          const t = clamp(((a.pos.x - cx) * vx + (a.pos.z - cz) * vz) / L2, 0, 1);
          if (t > 0.97) continue; // behind him
          clear = Math.min(clear, Math.hypot(a.pos.x - (cx + vx * t), a.pos.z - (cz + vz * t)), Math.hypot(a.pos.x - cx, a.pos.z - cz) - 1.2);
        }
        if (clear > bestClear + 0.3) { bestClear = clear; best = [cx, cz]; }
      }
      this.rig.setShot(new THREE.Vector3(best[0], 2.3, best[1]), new THREE.Vector3(u.x, 1.35, u.z), fov, true);
    });
  }

  /** the bowler's delivery: the bound, gather and release (pace: started PACE_LEAD early) */
  startBowlAnim(ss) {
    if (this.bowlAnimStarted) return;
    this.bowlAnimStarted = true;
    const bw = this.bowler;
    if (ss) bw.h.play('bowlSpin', { hop: ss.hop }, { blend: 0.1 });
    else bw.h.play('bowl', {}, { blend: 0.08 });
    if (!this.shot && this.striker.busy <= 0) this.striker.h.play('stanceLift', {}, { blend: 0.3 });
    bw.busy = 1.4;
  }

  releaseBall(spec) {
    const rel = { x: this.releaseX ?? 0.28, y: spec.speed < 28 ? 2.05 : 2.2, z: -8.7 - (this.strideBack || 0) };
    const b = aimDelivery(rel, spec.target, spec.speed, spec.swing, spec.spin);
    Object.assign(this.ball, b);
    // the pitch: seam movement for the quicks, and bounce that gets less even as the surface wears
    const inn = this.match.inn, wear = inn.balls / Math.max(6, this.match.maxBalls);
    const spinB = this.bowlType === 'spin';
    this.ball.seam = spinB || this.forceTV === 'lbw' ? 0 : gauss() * 0.32;
    this.ball.bounceK = this.forceTV === 'lbw' ? 1 : clamp(1 + gauss() * (0.04 + wear * (spinB ? 0.1 : 0.06)), 0.82, 1.18);
    this.deliveryStart = cloneBall(this.ball); // for ball tracking
    this.spec = spec;
    this.paceChange = this.lastSpeed ? Math.abs(spec.speed - this.lastSpeed) : 0;
    this.lastSpeed = spec.speed;
    this.tBall = 0;
    this.pred = this.predictDelivery();
    this.lengthCat = this.lengthCategory();
    this.ballPitch = this.pred.bounce ? { x: this.pred.bounce.x, z: this.pred.bounce.z } : null;
    this.shotEnd = null;
    this.reviewed = false;
    this.state = 'delivery';
    this.nonStriker.moveTo(this.nsX ?? MINUS_SPOT.x, MINUS_SPOT.z + 1.2, 1.8, 'idle');
    if (this.spotOn && this.pred.bounce) this.spotGoal = { x: this.pred.bounce.x, z: this.pred.bounce.z }; // the exact bounce
    const kmh = Math.round(spec.speed * 3.6);
    this.ui.sub(`${kmh} km/h${spec.label ? ' · ' + spec.label : ''}`, 1600);
    if (this.aiBats) this.planAIShot();
    this.releaseRecT = this.recorder.time;
    this.onEvent('release', {});
  }

  predictDelivery() {
    const s = cloneBall(this.ball);
    let t = 0;
    const out = { contact: null, tContact: 0.6, bounce: null };
    while (t < 3 && s.z < STUMPS_Z + 0.5) {
      stepBall(s, STEP);
      t += STEP;
      if (!out.contact && s.z >= CONTACT_Z) { out.contact = { x: s.x, y: s.y }; out.tContact = t; }
      if (s.firstBounce && !out.bounce) out.bounce = { ...s.firstBounce };
    }
    if (!out.contact) out.contact = { x: s.x, y: s.y };
    return out;
  }

  lengthCategory() {
    const bz = this.pred.bounce && this.pred.bounce.z < CONTACT_Z ? this.pred.bounce.z : 99;
    if (bz > 7.9) return 'yorker';
    if (bz > 5.5) return 'full';
    if (bz > 2.4) return 'good';
    if (bz > 0.0) return 'short';
    return 'bouncer';
  }

  // ================================================================ AI batting
  aiAggression() {
    const m = this.match, inn = m.inn;
    const left = m.ballsLeft();
    let a;
    if (m.target) {
      const need = m.target - inn.runs;
      const rrr = (need / Math.max(1, left)) * 6;
      a = 0.22 + (rrr - 6) * 0.075;
      if (left <= 12) a += 0.12;
    } else {
      a = 0.35 + (inn.balls / m.maxBalls) * 0.35;
    }
    a -= Math.max(0, inn.wkts - 5) * 0.05;
    return clamp(a, 0.08, 0.95);
  }

  deliveryDifficulty() {
    const c = this.cB, s = this.spec;
    let d = 0.3 + { yorker: 0.3, full: -0.15, good: 0.2, short: 0.0, bouncer: 0.15 }[this.lengthCat];
    if (Math.abs(c.x - 0.05) < 0.25) d += 0.12;
    else if (c.x > 0.7 || c.x < -0.5) d -= 0.1;
    d += clamp((s.speed - 30) / 50, 0, 0.2);
    d += clamp((this.paceChange || 0) / 45, 0, 0.14); // a change of pace is harder to time
    d += clamp(Math.abs(s.swing) / 20 + Math.abs(s.spin) / 8, 0, 0.2);
    return clamp(d, 0, 1);
  }

  gapScore(a, type) {
    let best = Infinity;
    for (const f of this.fielders) {
      if (f.role === 'keeper') continue;
      const fx = f.pos.x, fz = f.pos.z - CONTACT_Z;
      const fa = Math.atan2(fx * this.hand, -fz); // in the batter's frame (+ = his off side)
      const fd = Math.hypot(fx, fz);
      let w;
      if (type === 'loft') w = fd > 38 ? 1 : 0.3;
      else w = fd < 38 ? 1 : 0.6;
      best = Math.min(best, Math.abs(wrapAngle(a - fa)) / w);
    }
    return best;
  }

  chooseShotAngle(type) {
    const c = this.cB, len = this.lengthCat;
    let lo, hi;
    if (type === 'defend') { lo = -0.35; hi = 0.35; }
    else if (c.y > 0.95 && (len === 'short' || len === 'bouncer')) {
      if (c.x > 0.35) { lo = 1.1; hi = 2.3; } else { lo = -2.4; hi = -0.9; }
    } else if (len === 'yorker') { lo = -0.5; hi = 0.5; }
    else if (len === 'full') {
      if (c.x > 0.3) { lo = 0.1; hi = 1.2; } else if (c.x < -0.05) { lo = -1.3; hi = -0.1; } else { lo = -0.6; hi = 0.6; }
    } else {
      if (c.x > 0.45) { lo = 0.7; hi = 2.0; } else if (c.x < -0.05) { lo = -1.7; hi = -0.4; } else { lo = -0.7; hi = 0.7; }
    }
    if (type === 'defend') return rand(lo, hi);
    let best = (lo + hi) / 2, bestScore = -1;
    for (let i = 0; i <= 12; i++) {
      const a = lo + ((hi - lo) * i) / 12;
      const sc = this.gapScore(a, type) * rand(0.85, 1.15);
      if (sc > bestScore) { bestScore = sc; best = a; }
    }
    return best;
  }

  planAIShot() {
    const m = this.match;
    const batter = m.battingTeam.players[m.inn.striker];
    const skill = batter.bat;
    const aggr = this.aiAggression();
    const D = this.deliveryDifficulty();
    const c = this.cB;
    // dev (&tv=edge): half the balls nicked behind, half played and missed
    if (this.forceTV === 'edge') {
      this.tvNick = chance(0.5);
      this.aiShot = { type: 'ground', angle: 0.6, tPress: this.pred.tContact - SWING_DELAY - (this.tvNick ? 0 : this.diff.window + 0.03) }; // misses on timing, looks beaten by the line
      return;
    }
    // dev (&tv=runout / runnotout): pushed along the ground straight to a fielder in the ring
    if (this.tvRun) {
      let best = null, bd = Infinity;
      for (const f of this.fielders) {
        if (f.role !== 'field') continue;
        const d = Math.hypot(f.pos.x, f.pos.z - CONTACT_Z);
        if (d > 14 && d < 34 && Math.abs(d - 22) < bd) { bd = Math.abs(d - 22); best = f; }
      }
      const angle = best ? Math.atan2(best.pos.x, -(best.pos.z - CONTACT_Z)) : 0.6;
      this.aiShot = { type: 'ground', angle, tPress: this.pred.tContact - SWING_DELAY };
      return;
    }
    if ((c.x > 0.8 || c.x < -0.65) && chance(0.55 - aggr * 0.4)) {
      this.aiShot = { type: 'leave', angle: 0, tPress: this.pred.tContact - 0.3 };
      return;
    }
    let type;
    if (this.forceShot === 'none') { this.aiShot = null; return; }
    if (this.forceShot) {
      this.aiShot = { type: this.forceShot, angle: this.forceAngle || 0, tPress: this.pred.tContact - SWING_DELAY };
      return;
    }
    if (D > 0.55 && chance(0.65 - aggr * 0.55)) type = 'defend';
    else {
      const loftP = clamp(aggr * 0.7 - D * 0.25 + (this.lengthCat === 'full' || this.lengthCat === 'short' ? 0.1 : 0), 0.04, 0.85);
      type = chance(loftP) ? 'loft' : 'ground';
    }
    const angle = this.chooseShotAngle(type);
    const sigma = this.diff.aiBatSigma * (0.75 + D * 0.8) * (1.25 - skill * 0.5) * (type === 'defend' ? 0.8 : 1);
    const e = gauss() * sigma;
    this.aiShot = { type, angle, tPress: this.pred.tContact - SWING_DELAY + e };
  }

  // ================================================================ shots
  playShot(s) {
    this.shot = s;
    const st = this.striker;
    const H = this.hand, c = this.cB; // c in the batter's own frame; H turns it back into the world
    if (s.type === 'leave') {
      st.h.play('leave', {}, { blend: 0.1 });
      st.busy = 1;
      return;
    }
    const a = s.angle;
    let clip = 'drive';
    const params = {};
    const len = this.lengthCat, spinner = this.bowlType === 'spin';
    if (s.type === 'defend') clip = 'defend';
    else if (Math.abs(a) > 2.5 && s.type === 'loft' && c.y < 0.9) clip = 'scoop';
    else if (a > 0.95) { clip = s.type === 'loft' && c.y > 0.9 && a > 1.5 ? 'upperCut' : 'cut'; params.high = c.y > 1.1; }
    else if (a < -0.95) {
      // low and full, especially to spin: down on one knee and sweep; otherwise pull
      clip = c.y < 0.62 && (spinner || len === 'full' || len === 'good') ? 'sweep' : 'pull';
      params.high = c.y > 1.1;
    } else if (a < -0.3 && c.x < 0.2 && c.y < 1.0) clip = 'flick';
    else if (a > 0.3 && c.y < 0.9 && len !== 'short') clip = 'coverDrive';
    // the bat face is turned towards where the shot goes; lofted drives finish higher
    params.a = a;
    if (s.type === 'loft') params.loft = true;
    s.clip = clip;
    // footwork: where his feet go for this ball (batter's frame). The computer steps right to it; you
    // move yourself and the game only steps the rest of the way, less on harder levels
    const ideal = clamp(c.x - 0.42, -1.0, 0.4);
    let fx = ideal;
    if (s.user) {
      const g = this.guardB ?? STRIKER_POS.x, A = { easy: 0.5, medium: 0.28, hard: 0.1 }[this.match.difficulty] ?? 0.28;
      fx = clamp(ideal, g - A, g + A);
    }
    const back = clip === 'pull' || clip === 'cut';
    const fz = back ? 9.55 : c.y < 0.75 ? 8.95 : 9.2;
    s.fx = fx; // reach is judged from this classic footwork, so hit/miss rules are unchanged
    const k = this.match.userBatting && !this.autoplay ? this.diff.slow : 1;

    // Visual timing: when the shot will connect, time the swing so its contact frame (TC into the
    // clip) lands exactly as the ball arrives, instead of a fixed delay after the press.
    const TC = 0.2;
    const dtC = this.pred.tContact - this.tBall;
    const e = s.tPress + SWING_DELAY - this.pred.tContact;
    const willHit = Math.abs(e) <= this.diff.window && Math.abs(c.x - (fx + 0.42)) <= 0.62 && c.y <= 2.0;
    let speed = k, startAt = 0;
    // a computer batter who is going to miss still brings the bat through on time and just misses
    // (beaten by the line), which is what a play-and-miss looks like in a slow-motion replay
    const aiMiss = !willHit && !s.user && dtC > 0.1;
    if ((willHit || aiMiss) && dtC > 0.02) {
      speed = TC / dtC;
      if (speed > 2.2) { speed = 2.2; startAt = Math.max(0, TC - dtC * 2.2); }
      speed = Math.max(speed, 0.45);
    }
    // where the bat should be at contact: the ball itself; the outside edge for a nick; just inside
    // the line of the ball for a play-and-miss
    let aimX = c.x;
    if (aiMiss) aimX = c.x - 0.14;
    if (this.forceTV === 'edge' && this.tvNick) aimX = c.x - 0.045;
    if (!willHit && s.user) aimX = clamp(c.x, fx + 0.42 - 0.62, fx + 0.42 + 0.62); // out of reach: the bat goes as far as it can
    // Aim: hand height, crouch and footwork that bring the bat's sweet spot onto the ball (world)
    const lim = H > 0 ? { x0: -1.25, x1: 0.95 } : { x0: -0.95, x1: 1.25 };
    const sol = st.h.aimShot(clip, params, TC, { x: aimX * H, y: c.y, z: CONTACT_Z }, fx * H, fz, { ...lim, z0: 8.55, z1: 9.75 });
    params.aim = sol.aim;
    st.slideTo(sol.x, sol.z, clamp(dtC * 0.9, 0.08, 0.24));
    st.h.play(clip, params, { blend: 0.05, speed, startAt });
    st.busy = 0.9;
  }

  tryContact() {
    const s = this.shot;
    const b = this.ball;
    if (!s || s.type === 'leave') return false;
    // the follow-through plays at normal speed whatever the swing was retimed to
    if (this.striker.h.anim && this.striker.h.animName === s.clip) this.striker.h.anim.speed = 1;
    if (this.batLog && this.striker.h.bat) {
      const sw = this.striker.h.sweetWorld();
      this.batLog.push({ L: this.hand < 0, clip: s.clip, t: +(this.striker.h.anim.t).toFixed(3), d: +sw.distanceTo(new THREE.Vector3(b.x, b.y, b.z)).toFixed(3),
        dy: +(sw.y - b.y).toFixed(2), dx: +(sw.x - b.x).toFixed(2), dz: +(sw.z - b.z).toFixed(2), by: +b.y.toFixed(2), bx: +b.x.toFixed(2), e: +(s.tPress + SWING_DELAY - this.tBall).toFixed(3) });
    }
    const e = s.tPress + SWING_DELAY - this.tBall;
    const win = this.diff.window;
    const reach = Math.abs(b.x * this.hand - ((s.fx ?? this.striker.pos.x * this.hand) + 0.42)); // batter's frame
    const userish = this.match.userBatting && !this.autoplay;
    if (Math.abs(e) > win || reach > 0.62 || b.y > 2.0) {
      if (userish) {
        if (reach > 0.62 || b.y > 2.0) this.ui.timing('MISSED', 'miss');
        else this.ui.timing(e > 0 ? 'TOO LATE' : 'TOO EARLY', 'miss');
      }
      return false;
    }
    this.hit(e / win, s);
    return true;
  }

  hit(en, s) {
    const b = this.ball;
    const H = this.hand;
    const c = { x: b.x * H, y: b.y }; // batter's frame; shot angles too (+ = off side)
    const ballSpeed = Math.hypot(b.vx, b.vz);
    const ae = Math.abs(en);
    let q = clamp(1 - ae * ae * 0.4 - ae * 0.6, 0, 1);
    // your footwork: reaching for a ball well away from where you stand costs timing (and edges)
    if (s.user && s.fx != null) q *= 1 - clamp((Math.abs(c.x - (s.fx + 0.42)) - 0.18) / 0.44, 0, 1) * 0.5;
    const a0 = s.angle;
    if (s.type !== 'defend') {
      if (a0 < -0.4 && c.x > 0.55) q *= 0.72;
      if (a0 > 0.7 && c.x < -0.15) q *= 0.75;
      if (c.y < 0.25 && s.type === 'loft') q *= 0.78;
      if (Math.abs(a0) < 0.9 && c.y > 1.15) q *= 0.78;
      if (Math.abs(a0) > 2.3) q *= 0.82;
    }
    let a = a0 + en * 0.9 + gauss() * 0.12 * (1 - q);
    let speed, elev;
    let edge = false;
    if (s.type === 'defend') {
      speed = 5 + 5 * q;
      elev = rand(-0.08, 0.04);
      if (q < 0.25 && chance(0.4)) edge = true;
    } else if (s.type === 'ground') {
      speed = 15 + 18 * q + ballSpeed * 0.12;
      elev = rand(0.0, 0.06) + (1 - q) * 0.1;
      if (q < 0.3 && chance(0.55)) edge = true;
    } else {
      speed = 17 + 19 * Math.pow(q, 1.5) + ballSpeed * 0.06;
      elev = 0.48 + (1 - q) * 0.5 + rand(-0.05, 0.05);
      if (q < 0.3 && chance(0.55)) edge = true;
    }
    if (this.forceTV === 'edge' && this.tvNick) edge = true;
    if (this.tvRun) { edge = false; speed = rand(12.5, 15.5); elev = rand(0.0, 0.03); a = s.angle + rand(-0.04, 0.04); } // dev: firm push along the ground
    if (edge) {
      if (this.forceTV === 'edge' && this.tvNick) {
        // dev: a thin nick carrying to the keeper
        a = rand(2.92, 3.08) * (c.x > 0 ? 1 : -1); speed = rand(11, 13); elev = rand(0.16, 0.24);
      } else if (s.type !== 'defend' && c.y > 0.9 && chance(0.5)) {
        // top edge — skier
        a = rand(-2.6, 2.6); speed = rand(14, 21); elev = rand(1.0, 1.25);
      } else if (c.x > 0.05) {
        a = rand(2.45, 2.95); speed = rand(12, 22); elev = rand(0.02, 0.22);
      } else {
        if (Math.abs(c.x) < 0.16 && chance(0.35)) {
          // played on
          this.audio.edge();
          b.vx = rand(-0.5, 0.5); b.vz = Math.abs(b.vz) * 0.4; b.vy = 0.2;
          this.contactMade = true;
          this.flags.stumps = false;
          this.flags.playedOn = true;
          this.ui.timing('INSIDE EDGE', 'miss');
          return;
        }
        a = -rand(2.4, 3.0); speed = rand(8, 16); elev = rand(-0.05, 0.1);
      }
      this.audio.edge();
      if (s.user) this.ui.timing('EDGE!', 'miss');
    } else {
      this.audio.bat(q);
      if (s.user) {
        if (q > 0.86) this.ui.timing('PERFECT', 'perfect');
        else if (q > 0.62) this.ui.timing('GOOD', 'good');
        else this.ui.timing(en < 0 ? 'EARLY' : 'LATE', en < 0 ? 'early' : 'late');
      }
    }
    this.edgeBall = edge;
    this.contactRecT = this.recorder.time;
    if (s.user && !edge) speed *= this.userBat.power || 1;
    const h = speed * Math.cos(elev);
    b.vx = Math.sin(a) * h * H;
    b.vz = -Math.cos(a) * h;
    b.vy = speed * Math.sin(elev);
    b.delivery = false; b.bouncedSinceHit = false; b.rolling = false; b.stopped = false; b.bounces = 0;
    if (b.y < 0.1) b.y = 0.1;
    this.contactMade = true;
    this.contactRecT = this.recorder.time;
    this.hitQ = q;
    this.startPlay();
    this.onEvent('hit', { q, user: !!s.user });
  }

  // ================================================================ checks in delivery
  checkPad() {
    if (this.contactMade) return false;
    const b = this.ball, H = this.hand;
    const lx = this.striker.pos.x * H, bx = b.x * H; // batter's frame
    if (b.y < 0.78 && bx > lx - 0.26 && bx < lx + 0.22) {
      this.audio.pad();
      const tr = this.lbwTrack(b);
      b.vz = -Math.abs(b.vz) * 0.12; b.vx = rand(-1.5, 1.5); b.vy = 1.2; b.delivery = false;
      this.state = 'dead';
      if (tr.wicketsRes === 'MISSING' && tr.impactRes === 'OUTSIDE' && this.forceTV !== 'lbw') {
        this.endBallIn(1.6, { runs: 0 });
        return true;
      }
      this.appeal();
      this.deadTimer = 99;
      // the on-field umpire mostly gets it right, but marginal ones are a coin toss
      const pOut = tr.truth === 'out' ? (tr.marginal ? 0.6 : 0.93) : (tr.marginal ? 0.4 : 0.06);
      const onfield = chance(pOut);
      this.later(0.9, () => this.umpireCall('lbw', onfield, tr));
      return true;
    }
    return false;
  }

  /** a short ball the batter neither hits nor gets out of the way of */
  checkBody() {
    if (this.contactMade) return false;
    const b = this.ball, H = this.hand, lx = this.striker.pos.x * H, bx = b.x * H;
    if (b.y < 1.0 || b.y > 1.85 || bx < lx - 0.3 || bx > lx + 0.25) return false;
    if (this.shot && this.shot.type === 'leave') return false; // ducked or swayed out of the way
    if (!chance(0.5)) return false;
    const helmet = b.y > 1.5;
    this.audio.pad();
    b.vz = -Math.abs(b.vz) * 0.15; b.vx = rand(-2, 2); b.vy = 2; b.delivery = false;
    this.state = 'dead';
    this.striker.h.play('hurt', {}, { force: true });
    this.striker.busy = 9;
    this.ui.sub(helmet ? 'Ouch! Struck on the helmet' : 'Hit on the body', 1600);
    if (helmet && this.cutScenesOn) {
      this.deadTimer = 99;
      this.later(1.1, () => this.startPhysioScene(() => this.endBallIn(0.3, { runs: 0 })));
    } else this.endBallIn(2.2, { runs: 0 });
    return true;
  }

  /** everything Hawk-Eye would show for an LBW: real path, projection, and the three checks */
  lbwTrack(b) {
    const off = STUMP_HW + BALL_R;
    const fb = b.firstBounce;
    const H = this.hand; // leg and off for this batter
    const pitchRes = !fb ? 'IN LINE' : fb.x * H < -off ? 'OUTSIDE LEG' : fb.x * H > off ? 'OUTSIDE OFF' : 'IN LINE';
    const shotPlayed = !!this.shot && this.shot.type !== 'leave';
    let impactRes = Math.abs(b.x) <= STUMP_HW ? 'IN LINE' : Math.abs(b.x) <= off ? "UMPIRE'S CALL" : 'OUTSIDE';
    if (impactRes !== 'IN LINE' && b.x * H > 0 && !shotPlayed) impactRes = 'IN LINE'; // no shot offered outside off
    // projected path on to the stumps
    const sim = cloneBall(b);
    sim.delivery = false;
    const projected = [{ x: b.x, y: b.y, z: b.z }];
    let guard = 0;
    while (sim.z < STUMPS_Z + 0.25 && guard++ < 500) {
      stepBall(sim, STEP);
      if (guard % 3 === 0) projected.push({ x: sim.x, y: sim.y, z: sim.z });
    }
    // where it crosses the stumps
    const at = cloneBall(b); at.delivery = false; guard = 0;
    while (at.z < STUMPS_Z && guard++ < 500) stepBall(at, STEP);
    const wicketsRes = Math.abs(at.x) <= STUMP_HW && at.y <= STUMP_H ? 'HITTING'
      : Math.abs(at.x) <= off && at.y <= STUMP_H + BALL_R ? "UMPIRE'S CALL" : 'MISSING';
    // real path from the hand to the pad
    const actual = [];
    if (this.deliveryStart) {
      const r = cloneBall(this.deliveryStart);
      guard = 0;
      while (r.z < b.z && guard++ < 3000) {
        if (guard % 4 === 0) actual.push({ x: r.x, y: r.y, z: r.z });
        stepBall(r, STEP);
      }
    }
    actual.push({ x: b.x, y: b.y, z: b.z });
    const notOut = pitchRes === 'OUTSIDE LEG' || impactRes === 'OUTSIDE' || wicketsRes === 'MISSING';
    const marginal = !notOut && (impactRes === "UMPIRE'S CALL" || wicketsRes === "UMPIRE'S CALL");
    return {
      pitch: fb ? { x: fb.x, z: fb.z } : null, pitchRes, impactRes, wicketsRes, actual, projected,
      truth: notOut ? 'notout' : 'out', marginal, recT: this.recorder.time, releaseT: this.releaseRecT,
      impact: { x: b.x, y: b.y, z: b.z },
      // DRS keeps the on-field call when it comes down to umpire's call
      decide: (onfield) => (notOut ? false : marginal ? onfield : true),
    };
  }

  /**
   * The on-field umpire gives his decision; then the side it went against may review (DRS).
   * kind: 'lbw' | 'edge' (caught behind). d: tracking / edge data with truth info.
   */
  umpireCall(kind, out, d) {
    if (!this.match || this.state === 'review') return;
    const ump = this.umpires[0];
    if (out) { ump.h.play('umpOut', {}, { force: true }); this.ui.sub('OUT! The finger goes up', 1600); }
    else { ump.h.play('shakeHead', {}, { force: true }); this.ui.sub('Not out', 1300); this.bowler.h.play('ready'); this.keeper.h.play('ready'); }
    const side = out ? 'bat' : 'bowl';
    const inn = this.match.inn;
    const left = inn.reviews[side];
    const team = side === 'bat' ? this.match.battingTeam : this.match.bowlingTeam;
    const userSide = !this.autoplay && (side === 'bat') === this.match.userBatting;
    const go = (review) => (review ? this.runDrs(kind, out, d, side) : this.applyDecision(kind, out, d));
    if ((left <= 0 && !this.forceTV) || (!userSide && !this.aiWantsReview(out, d))) { this.later(1.3, () => go(false)); return; }
    if (userSide) {
      this.ui.showDrs(out ? 'Given OUT!' : 'Not out!', `${out ? 'Review it?' : 'Send it upstairs?'} ${left} review${left > 1 ? 's' : ''} left`, 6, (yes) => go(yes));
    } else {
      this.later(1.2, () => { this.ui.sub(`${team.name} review it!`, 1500); this.screen.decision('review', team.name); });
      this.later(2.0, () => go(true));
    }
  }

  aiWantsReview(out, d) {
    if (this.forceReview) return true;
    if (out) return d.truth === 'notout' ? chance(d.marginal ? 0.35 : 0.75) : chance(0.04);
    return d.truth === 'out' ? chance(d.marginal ? 0.2 : 0.6) : chance(0.03);
  }

  runDrs(kind, onfield, d, side) {
    if (!this.match || this.state === 'review') return;
    const final = kind === 'lbw' ? d.decide(onfield) : d.truth === 'out';
    const overturned = final !== onfield;
    const umpiresCall = kind === 'lbw' && !overturned && d.marginal;
    if (!overturned && !umpiresCall && !this.forceTV) this.match.inn.reviews[side]--;
    this.state = 'review';
    this.review.start({
      type: kind === 'lbw' ? 'lbw' : 'edge',
      onfield: onfield ? 'out' : 'notout',
      title: 'DRS REVIEW',
      sub: kind === 'lbw' ? 'Ball tracking' : 'UltraEdge',
      screenSub: kind === 'lbw' ? 'LBW' : 'CAUGHT BEHIND',
      out: final, recT: d.recT, track: d, edge: d.edge, releaseT: d.releaseT, gloveT: d.gloveT,
      decisionSub: overturned ? 'DECISION OVERTURNED' : umpiresCall ? "UMPIRE'S CALL" : 'ON-FIELD CALL STANDS',
      onDone: (o) => {
        this.reviewed = true;
        this.state = 'dead';
        this.rig.setBowlView(true);
        this.applyDecision(kind, o, d);
      },
    });
  }

  applyDecision(kind, out, d) {
    if (!this.match) return;
    if (out) {
      if (kind === 'lbw') this.wicket('lbw', {});
      else this.wicket('caught', { fielder: d.fielder.info.name, catcher: d.fielder });
    } else {
      this.endBallIn(1.0, { runs: 0 });
    }
  }

  /** how far past (+) or short of (-) the crease the runner heading to `key` is, in metres */
  runMargin(key) {
    const r = this.run;
    if (!r.active) return 9;
    return (this.runProg() - (r.dive === key ? 0.92 : 0.97)) * RUN_LEN;
  }

  /** how far the runners are towards the creases they're now making for (sent back: back to their own) */
  runProg() { const r = this.run; return r.back ? 1 - r.p : r.p; }

  /** the batter heading for end `key` ('plus' / 'minus') right now */
  runnerTo(key) {
    const r = this.run;
    return (key === 'plus') !== !!r.back ? r.toPlus : r.toMinus;
  }

  /** can a called run still be called off? (until about halfway, and not once the ball's dead) */
  get canSendBack() {
    const r = this.run;
    return r.active && !r.back && !r.finishing && !r.dive && (r.delay > 0 || r.p < 0.5);
  }

  /** "no! go back": both batters turn round and make their ground again; no run */
  sendBack() {
    if (!this.canSendBack) return;
    const r = this.run;
    r.queued = 0;
    if (r.delay > 0 && r.p === 0) { // hadn't set off yet: just stay
      r.active = false;
      for (const a of [r.toPlus, r.toMinus]) a.h.play('idle');
    } else r.back = true;
    this.ui.setRunState(null);
    this.ui.setBackState(false);
    this.ui.sub('Back!', 900);
  }

  /** close run out: the third umpire decides with a side-on replay of the crease */
  thirdUmpireRunout(end, fielder, out) {
    // the fielders go up for it and the batters carry on; a moment later the umpire sends it upstairs
    const recT = this.recorder.time + BREAK_LAG; // first recorded frame with the bails off
    const runner = this.runnerTo(end.key);
    this.ballReturned = true; // no more runs while this is decided
    this.awaitingTV = true;
    const ranAtBreak = this.run.completed; // a run finished after the stumps were broken doesn't count if out
    this.appeal();
    if (this.holder && this.holder !== this.bowler && this.holder !== this.keeper) { this.holder.h.play('appeal', {}, { force: true }); this.holder.busy = 2; }
    this.later(1.2, () => { if (this.match && this.state === 'play') this.startRunoutReview(end, fielder, out, recT, runner, ranAtBreak); });
  }

  startRunoutReview(end, fielder, out, recT, runner, ranAtBreak) {
    this.state = 'review';
    const z = end.key === 'plus' ? STUMPS_Z : -STUMPS_Z;
    this.review.start({
      type: 'runout', z, runner, title: 'THIRD UMPIRE', sub: 'Run out check', screenSub: 'RUN OUT', out, recT,
      decisionSub: out ? 'Short of the crease' : 'Just made it',
      onDone: (o) => {
        this.state = 'play';
        this.rig.setFollow(() => this.ballPos);
        this.awaitingTV = false;
        if (o) { this.reviewed = true; this.run.completed = ranAtBreak; this.runOut(end, fielder); } else { this.ballReturned = true; }
      },
    });
  }

  /** skip a replay, review or cut-scene */
  skipCinematic() {
    if (this.state === 'replay') this.endReplay();
    else if (this.review.running) this.review.skip();
    else if (this.inCutscene) this.endCutscene();
  }

  checkBowled() {
    const b = this.ball;
    if (this.contactMade && this.shot && !(this.flags.playedOn)) {
      // only a played-on ball can hit the stumps after contact
      if (Math.hypot(b.vx, b.vz) > 12) return false;
    }
    if (Math.abs(b.x) < STUMP_HW + BALL_R && b.y < STUMP_H + BALL_R) {
      this.stadium.strikerStumps.break(clamp(b.vz / 25, 0.5, 1.4), b.vx * 0.2);
      this.audio.stumps();
      b.vz *= 0.35; b.vy = Math.abs(b.vy) * 0.3 + 0.5; b.vx += rand(-1, 1);
      this.state = 'dead';
      this.deadTimer = 99;
      this.wicket('bowled', {});
      return true;
    }
    return false;
  }

  appeal(denied = false) {
    this.bowler.h.play('appeal', {}, { force: true });
    this.bowler.busy = denied ? 1.2 : 3;
    this.keeper.h.play('appeal', {}, { force: true });
    this.keeper.busy = denied ? 1.2 : 3;
    if (denied) this.later(1.1, () => { this.bowler.h.play('ready'); this.keeper.h.play('ready'); });
    this.ui.sub(denied ? 'Appeal... not out!' : 'HOWZAT!!', 1400);
  }

  keeperTakes() {
    this.audio.glove();
    this.holder = this.keeper;
    this.keeper.h.play('catch', {}, { force: true });
    const ab = this.atBat;
    const wide = !this.contactMade && ab && (ab.x * this.hand > WIDE_OFF || ab.x * this.hand < WIDE_LEG || ab.y > 2.05);
    this.state = 'dead';
    if (wide) {
      this.umpires[0].h.play('umpWide', {}, { force: true });
      this.umpireCam(0.25, 26);
      this.ui.toast('WIDE', 'info', 1200, '+1 extra');
      this.endBallIn(1.8, { runs: 0, wide: true });
    } else {
      const s = this.shot;
      const beaten = !this.contactMade && s && s.type !== 'leave' && ab && Math.abs(ab.x * this.hand - ((s.fx ?? this.striker.pos.x * this.hand) + 0.42)) < 0.62 && ab.y < 1.6; // batter's frame
      const devEdge = this.forceTV === 'edge';
      if (beaten && (devEdge || chance(0.45))) {
        this.appeal();
        this.deadTimer = 99;
        // no edge: the umpire usually says not out, sometimes he's fooled by the sound off the pad
        const d = { truth: 'notout', marginal: false, edge: false, recT: this.contactRecT, fielder: this.keeper, releaseT: this.releaseRecT, gloveT: this.recorder.time + 0.017 };
        this.later(0.9, () => this.umpireCall('edge', chance(devEdge ? 0.5 : 0.2), d));
        return;
      }
      this.endBallIn(1.3, { runs: 0 });
    }
  }

  // ================================================================ fielding
  startPlay() {
    this.state = 'play';
    if (this.match.userBatting && !this.autoplay) this.ui.setBatPhase('run'); // off the bat: now only RUN
    this.playT = 0;
    this.rig.setFollow(() => this.ballPos);
    this.planFielding();
    const chaser = this.plan && this.plan.f;
    if (chaser !== this.keeper) { this.keeper.moveTo(0.1, STUMPS_Z + 0.9, 6, 'ready'); this.keeper.faceOnArrive = { x: this.ball.x, z: this.ball.z }; }
    if (chaser !== this.bowler) { this.bowler.moveTo(0.4, -STUMPS_Z - 0.9, 6.5, 'ready'); this.bowler.busy = 0; }
    if (this.aiBats) this.aiRunDecision(0.35);
  }

  planFielding() {
    const sim = cloneBall(this.ball);
    const samples = [];
    let t = 0;
    for (let i = 0; i < 600; i++) {
      samples.push({ t, x: sim.x, y: sim.y, z: sim.z, air: !sim.bouncedSinceHit });
      for (let k = 0; k < 4; k++) stepBall(sim, STEP);
      t += 1 / 60;
    }
    const bIdx = samples.findIndex((s) => Math.hypot(s.x, s.z) > BOUNDARY_R - 0.4);
    const limit = bIdx >= 0 ? bIdx : samples.length;
    let best = null;
    // after a dropped catch the fielder who dropped it goes after the ball himself, unless a
    // team-mate would clearly (0.6 s) beat him to it
    const drop = this.dropper && this.fielders.includes(this.dropper) ? this.dropper : null;
    const order = drop ? [drop, ...this.fielders.filter((g) => g !== drop)] : this.fielders;
    for (const f of order) {
      if (f.planBlock > this.playT) continue;
      const edge = best && best.f === drop ? 0.6 : 0;
      const reach = f.role === 'keeper' ? 1.6 : f.role === 'bowler' ? 1.0 : 1.35;
      const react = f.role === 'keeper' ? 0.08 : f.role === 'bowler' ? 0.45 : 0.3;
      for (let i = 1; i < limit; i++) {
        const s = samples[i];
        if (best && s.t >= best.t - edge) break;
        const d = Math.hypot(s.x - f.pos.x, s.z - f.pos.z);
        const need = react + Math.max(0, d - reach) / f.speed;
        if (need > s.t) continue;
        if (s.air && s.y > 0.35 && s.y < 2.7 && i > 3) { best = { kind: 'catch', t: s.t, f, s, slack: s.t - need, d }; break; }
        if (!s.air && s.y < 0.9) { best = { kind: 'field', t: s.t, f, s, slack: s.t - need, d }; break; }
      }
    }
    if (!best) {
      const end = samples[bIdx >= 0 ? bIdx : samples.length - 1];
      let f = null, bd = Infinity;
      for (const g of this.fielders) {
        if (g.role === 'keeper') continue;
        const d = Math.hypot(end.x - g.pos.x, end.z - g.pos.z);
        if (d < bd) { bd = d; f = g; }
      }
      best = { kind: 'chase', t: end.t, f, s: end, slack: 0, d: bd };
    }
    best.at = this.playT + best.t;
    this.plan = best;
    const f = best.f;
    f.busy = 0; f.willDive = false; f.dived = false;
    f.moveTo(best.s.x, best.s.z, f.speed, best.kind === 'catch' ? (best.s.y < 0.8 ? 'lowcatch' : 'catch') : 'ready');
    if (best.kind !== 'chase' && best.slack < 0.22 && best.d > 2.2 && best.s.y < 1.6) {
      // The earliest intercept always has little slack, so slack alone doesn't mean the ball is out of
      // reach. Only dive for a ground ball that is going past him: if he could take it comfortably a
      // moment later on its path, he simply attacks it and picks it up on the run.
      let easy = false;
      if (best.kind === 'field') {
        const reach = f.role === 'keeper' ? 1.6 : f.role === 'bowler' ? 1.0 : 1.35;
        const react = f.role === 'keeper' ? 0.08 : f.role === 'bowler' ? 0.45 : 0.3;
        const i0 = samples.indexOf(best.s);
        for (let i = i0 + 1; i < Math.min(limit, i0 + 45); i++) {
          const s = samples[i];
          if (s.air || s.y >= 0.9) continue;
          const need = react + Math.max(0, Math.hypot(s.x - f.pos.x, s.z - f.pos.z) - reach) / f.speed;
          if (s.t - need > 0.3) { easy = true; break; }
        }
      }
      if (!easy) f.willDive = true;
    }
    f.faceOnArrive = { x: this.ball.x, z: this.ball.z };

    // backup fielder & everyone else watches
    let backup = null, bd = Infinity;
    for (const g of this.fielders) {
      if (g === f || g.role !== 'field') continue;
      const d = Math.hypot(best.s.x - g.pos.x, best.s.z - g.pos.z);
      if (d < bd) { bd = d; backup = g; }
    }
    for (const g of this.fielders) {
      if (g === f || g.role !== 'field') continue;
      if (g === backup && bd < 30) {
        const dirx = best.s.x - g.pos.x, dirz = best.s.z - g.pos.z;
        g.moveTo(g.pos.x + dirx * 0.6, g.pos.z + dirz * 0.6, g.speed * 0.8, 'ready');
      } else if (!g.target) {
        g.lookAt(this.ball.x, this.ball.z);
        if (g.busy <= 0) g.h.play('ready');
      }
    }
  }

  resolveCatch() {
    const p = this.plan, f = p.f, b = this.ball;
    if (!this.shotEnd) this.shotEnd = { x: b.x, z: b.z };
    const sp = Math.hypot(b.vx, b.vy, b.vz);
    let prob = 0.93 - Math.max(0, 0.3 - p.slack) * 1.3 - Math.max(0, sp - 22) * 0.03 - (p.s.y > 2.1 ? 0.12 : 0) - (p.s.y < 0.6 ? 0.22 : 0) + (f.role === 'keeper' ? 0.04 : 0) - (f.role === 'bowler' ? 0.12 : 0);
    prob += this.match.userBatting ? this.diff.catchAdj : -this.diff.catchAdj;
    prob = clamp(prob, 0.2, 0.96);
    if (this.forceTV === 'edge') prob = 1; // dev: the keeper holds every nick
    if (this.forceDrop) prob = 0; // dev: every catch goes down
    f.target = null;
    if (chance(prob)) {
      const behind = f.role === 'keeper' || f.pos.z > STUMPS_Z + 1.5;
      if (this.edgeBall && behind && (this.forceTV === 'edge' || chance(0.12))) {
        // a faint nick the umpire doesn't hear: not out, unless the fielding side reviews
        this.holder = f;
        this.audio.glove();
        f.target = null;
        f.h.play(p.s.y < 0.8 ? 'lowcatch' : 'catch', {}, { force: true });
        this.state = 'dead';
        this.deadTimer = 99;
        this.appeal();
        const d = { truth: 'out', marginal: false, edge: true, recT: this.contactRecT, fielder: f, releaseT: this.releaseRecT, gloveT: this.recorder.time + 0.017 };
        const onfield = this.forceTV === 'edge' ? chance(0.5) : false; // dev: the umpire may hear it or not
        this.later(0.9, () => this.umpireCall('edge', onfield, d));
        return;
      }
      this.holder = f;
      this.audio.glove();
      f.h.play(p.s.y < 0.8 ? 'lowcatch' : 'catch', {}, { force: true });
      f.busy = 0.5;
      this.later(0.45, () => { if (this.holder === f) { f.h.play('celebrate', {}, { force: true }); f.busy = 3; } });
      this.wicket('caught', { fielder: f.info.name, catcher: f });
    } else {
      this.audio.glove();
      this.ui.toast('DROPPED!', 'info', 1300);
      if (this.trace) { this.trace.length = 0; this.trace.push(['DROP by', 'f' + this.fielders.indexOf(f), +this.playT.toFixed(2)]); this.devDropped = f; } // dev: trace from the drop on
      b.vx *= -0.2; b.vz *= -0.2; b.vy = Math.abs(b.vy) * 0.2 + 1.2;
      b.bouncedSinceHit = true;
      // a moment's reaction, then the fielding is planned again with him in it: the ball is at his
      // feet, so he's normally the one who gathers it and throws it in (not a team-mate from afar)
      f.h.play('dejected', {}, { force: true });
      f.busy = 0.4;
      this.plan = null;
      this.dropper = f;
      this.replanAt = this.playT + 0.4;
    }
  }

  collect(f) {
    const b = this.ball;
    if (!this.shotEnd && this.contactMade) this.shotEnd = { x: b.x, z: b.z };
    this.fielded = true;
    this.holder = f;
    const wasRunning = !!f.target && !f.dived;
    f.target = null;
    const dive = f.dived;
    const high = b.y > 0.9;
    if (!dive) {
      // one flowing movement: gather (a little faster than the stand-alone pickup), carry the
      // running momentum a stride forward and already turn towards the throw
      f.h.play(high ? 'catch' : 'pickup', {}, { force: true, blend: 0.08, speed: high ? 1 : 1.35 });
      f.busy = 0.3;
      if (wasRunning) {
        const m = Math.min(0.9, (f.moveSpeed || 5) * 0.12);
        f.slideTo(f.pos.x + Math.sin(f.facing) * m, f.pos.z + Math.cos(f.facing) * m, 0.3);
      }
      const end = this.pickThrowEnd(f);
      f.facing = Math.atan2(end.x - f.pos.x, end.z - f.pos.z);
    }
    else {
      // after a dive: scramble up to the knees, then rise into the throw (no lying still)
      this.later(0.12, () => {
        if (this.holder !== f) return;
        f.h.play('diveRise', {}, { force: true, blend: 0.22 });
        const end = this.pickThrowEnd(f);
        f.facing = Math.atan2(end.x - f.pos.x, end.z - f.pos.z);
      });
    }
    this.audio.glove();
    const nearEnd = Math.min(Math.hypot(f.pos.x, f.pos.z - STUMPS_Z), Math.hypot(f.pos.x, f.pos.z + STUMPS_Z));
    // throw as he comes up out of the pickup rather than after standing still
    this.holdTimer = dive ? 0.5 : nearEnd < 3 ? 0.08 : high ? 0.14 : 0.2;
    if (this.forceTV === 'runnotout' && this.run.active) {
      const left = (1 - this.run.p) * RUN_LEN / RUN_SPEED + Math.max(0, this.run.delay);
      const e = this.pickThrowEnd(f);
      const flight = 0.24 + Math.hypot(e.x - f.pos.x, e.z - f.pos.z) / THROW_SPEED;
      this.holdTimer = Math.max(this.holdTimer, left - flight + 0.3);
    }
  }

  /** the end a holder will throw to (run in progress: the nearer end; otherwise the keeper, or the
   *  bowler when he's much closer) */
  pickThrowEnd(f, ends) {
    ends = ends || [
      { key: 'plus', x: 0, z: STUMPS_Z, recv: this.keeper },
      { key: 'minus', x: 0, z: -STUMPS_Z, recv: this.bowler },
    ];
    const dist = (e) => Math.hypot(e.x - f.pos.x, e.z - f.pos.z);
    if (this.run.active) return dist(ends[0]) < dist(ends[1]) ? ends[0] : ends[1];
    return dist(ends[1]) < dist(ends[0]) * 0.55 ? ends[1] : ends[0];
  }

  /** Where a receiver stands to take a throw at `end`: just beyond the stumps, facing the thrower. */
  receiveSpot(end, fromX, fromZ) {
    let dx = fromX - end.x, dz = fromZ - end.z;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d; dz /= d;
    return { x: end.x - dx * 0.6, z: end.z - dz * 0.6 };
  }

  throwBall() {
    const f = this.holder;
    const hp = f.h.handWorld('R');
    const ends = [
      { key: 'plus', x: 0, z: STUMPS_Z, recv: this.keeper },
      { key: 'minus', x: 0, z: -STUMPS_Z, recv: this.bowler },
    ];
    const dist = (e) => Math.hypot(e.x - f.pos.x, e.z - f.pos.z);
    // a keeper/bowler who chased the ball himself can't also receive at his own stumps
    for (const e of ends) if (e.recv === f && dist(e) > 2.2) e.recv = null;
    const end = this.pickThrowEnd(f, ends);
    this.holdTimer = null;

    // already standing at the stumps with the ball: break them (or just hold on)
    if (dist(end) < 2.2) {
      if (!this.runnerSafe(end.key) && !this.outcomeDecided) this.attemptRunout(f, end, f);
      else this.ballReturned = true;
      return;
    }

    const recv = end.recv;
    const d = Math.hypot(end.x - hp.x, end.z - hp.z);
    const delay = 0.24;
    let T = Math.max(0.25, d / THROW_SPEED);
    const spot = this.receiveSpot(end, f.pos.x, f.pos.z);
    let toHands = false;
    if (recv) {
      // receiver gets in behind the stumps, facing the thrower, hands up
      const reach = 0.15 + Math.hypot(recv.pos.x - spot.x, recv.pos.z - spot.z) / recv.speed;
      // if he needs a little longer, throw it with more air so it arrives just after he's there
      // (rather than firing it past a team-mate who hasn't made it yet)
      toHands = reach < T + delay + 1.3;
      if (toHands) T = Math.max(T, reach - delay + 0.12);
      recv.busy = 0;
      recv.slide = null;
      recv.moveTo(spot.x, spot.z, recv.speed, 'catch');
      recv.faceOnArrive = { x: f.pos.x, z: f.pos.z };
    }
    this.holder = null;
    f.target = null;
    f.setYaw(Math.atan2(end.x - f.pos.x, end.z - f.pos.z));
    f.h.play(d < 12 ? 'throwUnder' : 'throw', {}, { force: true, onEnd: () => f.h.play('ready') });
    f.busy = 0.5;
    this.thrown = {
      thrower: f, recv, toHands, end,
      from: hp.clone(),
      // into the receiver's hands, or straight at the stumps for a direct hit
      to: toHands ? new THREE.Vector3(spot.x, 1.2, spot.z) : new THREE.Vector3(end.x, 0.45, end.z),
      spot: new THREE.Vector3(spot.x, 1.2, spot.z),
      t: 0, T, delay,
      // a slower, looping throw needs more height (apex of a real arc of that flight time)
      h: Math.max(Math.min(7, d * 0.06), Math.min(8, (9.8 * T * T) / 8 * 0.85)),
    };
  }

  throwArrived() {
    const th = this.thrown;
    this.thrown = null;
    const end = th.end;
    // dev (&tv=runnotout): the stumps are broken anyway once he's made his ground
    const tvNotOut = this.forceTV === 'runnotout' && (this.run.active || this.run.completed > 0);
    const running = (!this.runnerSafe(end.key) || tvNotOut) && !this.outcomeDecided;
    if (th.toHands) {
      const r = th.recv;
      const miss = r.h.handWorld('R').distanceTo(this.ballPos);
      if (miss > 2.6) {
        // nowhere near it: the ball runs on past the stumps and someone backs up
        this.ui.sub('Nobody at the stumps!', 1100);
        this.ballCarriesOn(th);
        return;
      }
      if (miss > 1.0) {
        // a little out of position: he stretches out and takes it
        r.lookAt(this.ballPos.x, this.ballPos.z);
        r.setYaw(r.facing);
        r.h.play(this.ballPos.y < 0.8 ? 'lowcatch' : 'catch', {}, { force: true, blend: 0.06 });
        r.slideTo(r.pos.x + (this.ballPos.x - r.pos.x) * 0.45, r.pos.z + (this.ballPos.z - r.pos.z) * 0.45, 0.15);
      }
      this.holder = r;
      this.audio.glove();
      r.target = null;
      r.lookAt(th.thrower.pos.x, th.thrower.pos.z);
      const toStumps = Math.hypot(r.pos.x - end.x, r.pos.z - end.z);
      if (running && toStumps > 1.4) {
        // gathered a little way from the stumps: run in with the ball and break them
        r.busy = 0;
        r.moveTo(end.x + ((r.pos.x - end.x) / toStumps) * 0.6, end.z + ((r.pos.z - end.z) / toStumps) * 0.6, 7, 'catch');
        r.onArrive = () => {
          if (this.outcomeDecided || this.holder !== r || this.state !== 'play') return;
          if (!this.runnerSafe(end.key) || tvNotOut) this.attemptRunout(r, end, th.thrower); else this.ballReturned = true;
        };
        return;
      }
      if (running) this.attemptRunout(r, end, th.thrower);
      else {
        r.h.play('catch', {}, { force: true });
        r.busy = 0.4;
        this.ballReturned = true;
      }
      return;
    }
    // aimed straight at the stumps: direct hit or miss
    if (running && tvNotOut && this.runnerSafe(end.key)) {
      // dev: hits the stumps after he's home, referred anyway
      this.breakStumps(end);
      this.thirdUmpireRunout(end, th.thrower, false);
      return;
    }
    if (running) {
      const remaining = (1 - this.run.p) * RUN_LEN / RUN_SPEED + Math.max(0, this.run.delay);
      if (chance(clamp(0.25 + remaining * 0.4, 0.25, 0.7))) {
        // the ball deflects gently off the stumps rather than flying on, so it is still there when the
        // bails come off in the replay
        const dx = th.to.x - th.from.x, dz = th.to.z - th.from.z, dl = Math.hypot(dx, dz) || 1;
        Object.assign(this.ball, { x: end.x, y: 0.4, z: end.z, vx: -(dx / dl) * 1.2 + rand(-0.8, 0.8), vy: 1.4, vz: -(dz / dl) * 1.2, rolling: false, stopped: false, bouncedSinceHit: true });
        this.breakStumps(end);
        if (remaining * RUN_SPEED < 0.9) { this.thirdUmpireRunout(end, th.thrower, true); return; }
        this.runOut(end, th.thrower);
        return;
      }
      this.ui.sub('Missed the stumps!', 1200);
    }
    this.ballCarriesOn(th);
  }

  /** a throw nobody takes runs on past the stumps; the nearest fielder backs up */
  ballCarriesOn(th) {
    const dx = th.to.x - th.from.x, dz = th.to.z - th.from.z, dl = Math.hypot(dx, dz) || 1;
    Object.assign(this.ball, {
      x: th.to.x, y: 0.35, z: th.to.z, vx: (dx / dl) * 9, vy: 0.6, vz: (dz / dl) * 9,
      rolling: false, stopped: false, bouncedSinceHit: true,
    });
    this.planFielding();
  }

  /** receiver swipes the ball onto the stumps; resolved a moment later in updatePlay */
  attemptRunout(r, end, thrower) {
    this.holder = r;
    r.target = null;
    r.slide = null;
    r.lookAt(end.x, end.z);
    r.setYaw(r.facing);
    r.h.play('whip', {}, { force: true });
    r.busy = 0.7;
    this.pendingRunout = { at: this.playT + 0.22, end, fielder: thrower, fumble: !this.tvRun && chance(0.15) };
  }

  breakStumps(end) {
    (end.key === 'plus' ? this.stadium.strikerStumps : this.stadium.bowlerStumps).break(1, 0);
    this.audio.stumps();
  }

  runOut(end, fielder) {
    const outActor = this.runnerTo(end.key);
    this.wicket('runout', { outActor, fielder: fielder.info.name });
  }

  // ================================================================ running
  callRun() {
    if (this.state !== 'play' || this.outcomeDecided || this.ballReturned) return;
    if (this.diveDown) return; // a batter is still on the ground after a dive
    if (!this.run.active) this.startRun(0.1);
    else if (this.run.queued < 1) { this.run.queued = 1; this.ui.setRunState('go'); }
  }

  startRun(delay = 0.15) {
    const r = this.run;
    r.active = true; r.p = 0; r.delay = delay; r.dive = null; r.finishing = false; r.outActor = null; r.back = false;
    r.toPlus = this.atMinus;
    r.toMinus = this.atPlus;
    r.fromPlus = { x: this.atPlus.pos.x, z: this.atPlus.pos.z };
    r.fromMinus = { x: this.atMinus.pos.x, z: this.atMinus.pos.z };
    for (const a of [r.toPlus, r.toMinus]) { a.busy = 0; a.slide = null; a.target = null; a.onArrive = null; }
  }

  /** which end ('plus'|'minus') a throw / stump-breaking is threatening right now, if any */
  runoutThreat() {
    if (this.pendingRunout) return this.pendingRunout.end.key;
    const th = this.thrown;
    if (th && th.delay <= 0 && th.T - th.t < 0.55) return th.end.key;
    return null;
  }

  /** ball is dead: batters still running carry on to their crease */
  finishRunners(outActor) {
    const r = this.run;
    r.queued = 0;
    this.pendingAIRun = null;
    if (!r.active) return;
    r.finishing = true;
    r.outActor = outActor;
  }

  /** has the runner heading to this end made his ground? (a dive buys about a metre) */
  runnerSafe(key) {
    const r = this.run;
    if (!r.active) return true;
    return this.runProg() >= (r.dive === key ? 0.92 : 0.97);
  }

  updateRunners(dt) {
    const r = this.run;
    if (!r.active) return;
    if (r.delay > 0) {
      r.delay -= dt;
      if (!r.finishing) return;
      r.delay = 0; // ball is dead: don't wait to set off
    }
    const speed = r.finishing ? RUN_SPEED * 0.8 : RUN_SPEED;
    // sent back: the same path in reverse (slower to turn round and get going again)
    if (r.back) r.p = Math.max(0, r.p - (speed * 0.85 * dt) / RUN_LEN);
    else r.p = Math.min(1, r.p + (speed * dt) / RUN_LEN);
    this.ui.setBackState(this.canSendBack);
    const u = r.p;
    const lane = Math.sin(Math.PI * u);
    const A = r.toPlus, B = r.toMinus;
    A.pos.x = lerp(r.fromMinus.x, PLUS_SPOT.x, u) - lane * 1.2;
    A.pos.z = lerp(r.fromMinus.z, PLUS_SPOT.z, u);
    A.facing = r.back ? Math.PI : 0;
    B.pos.x = lerp(r.fromPlus.x, MINUS_SPOT.x, u) + lane * 1.9;
    B.pos.z = lerp(r.fromPlus.z, MINUS_SPOT.z, u);
    B.facing = r.back ? 0 : Math.PI;
    // automatic dive when the throw is about to arrive and the crease is close
    const threat = r.finishing ? null : this.runoutThreat();
    if (threat && !r.dive && (1 - this.runProg()) * RUN_LEN < 2.6) {
      r.dive = threat;
      const diver = this.runnerTo(threat);
      diver.diving = true;
      diver.h.play('batDive', {}, { force: true, blend: 0.08 });
      this.diveDown = true;
    }
    for (const a of [A, B]) {
      if (a.diving) continue;
      a.h.runSpeed = speed;
      a.h.play('run', { carry: true });
    }
    if (r.back && r.p <= 0) {
      // made it back: no run, both at their own crease again
      r.active = false; r.back = false; r.queued = 0;
      for (const a of [A, B]) { a.diving = false; a.idleAnim = 'idle'; a.h.play('idle', {}, { blend: 0.25 }); }
      A.facing = Math.PI; B.facing = 0;
      this.ui.setBackState(false);
      if (r.finishing) r.finishing = false;
      return;
    }
    if (r.p >= 1) {
      r.active = false;
      this.ui.setBackState(false);
      // a batter who dived slides on over the crease, stays down a moment, then gets up: whatever
      // comes next for him (walking back, the next run, looking dejected) waits until he's on his feet
      const divers = new Set();
      for (const [a, dir] of [[A, 1], [B, -1]]) {
        if (!a.diving) continue;
        a.diving = false;
        const h = a.h, left = h.animName === 'batDive' && h.anim ? Math.max(0, h.anim.dur - h.anim.t) : 0;
        if (left <= 0) continue;
        divers.add(a);
        a.slideTo(a.pos.x, a.pos.z + dir * 0.75, 0.5, true);
        a.busy = left;
        r.queued = 0; // no more runs after a dive
        a.afterDive = [];
        this.later(left, () => { if (this.match) { this.diveDown = false; const fs = a.afterDive || []; a.afterDive = null; for (const f of fs) f(); } });
      }
      // run fn for an actor now, or once he's up from his dive
      const whenUp = (a, fn) => { if (divers.has(a) && a.afterDive) a.afterDive.push(fn); else fn(); };
      // turn back down the pitch; a batter still down from a dive turns once he's up
      const turnBack = () => { whenUp(A, () => { A.facing = Math.PI; }); whenUp(B, () => { B.facing = 0; }); };
      if (r.finishing) {
        // ball already dead (wicket / boundary): batters just complete the run, no run is added
        r.finishing = false;
        for (const a of [A, B]) {
          a.idleAnim = a === r.outActor ? 'dejected' : 'idle';
          whenUp(a, () => { a.h.play(a.idleAnim, {}, { force: true, blend: 0.3 }); a.busy = 0; });
        }
        turnBack();
        return;
      }
      r.completed++;
      this.atPlus = A; this.atMinus = B;
      for (const a of [A, B]) { a.idleAnim = 'idle'; if (!divers.has(a)) a.h.play('idle'); }
      turnBack();
      this.ui.sub(`${r.completed} run${r.completed > 1 ? 's' : ''}`, 1000);
      this.ui.setRunState(null);
      if (this.ballReturned || this.outcomeDecided) r.queued = 0;
      if (!r.queued) {
        // carry on a couple of strides past the crease, then turn and walk back
        const settle = (a, spot, dir) => {
          a.moveTo(spot.x - 0.25, spot.z + dir * 1.6, 3.2, 'leanBat');
          a.onArrive = () => { a.moveTo(spot.x, spot.z - dir * 0.15, 1.3, 'leanBat'); a.faceOnArrive = { x: 0, z: 0 }; };
        };
        whenUp(A, () => settle(A, PLUS_SPOT, 1));
        whenUp(B, () => settle(B, MINUS_SPOT, -1));
      }
      else if (r.queued > 0) { r.queued--; this.startRun(0.2); }
      else if (this.aiBats && !divers.size) this.aiRunDecision(0.1);
    }
  }

  estimateBallTime() {
    const minD = (x, z) => Math.min(Math.hypot(x, z - STUMPS_Z), Math.hypot(x, z + STUMPS_Z));
    if (this.ballReturned) return 0;
    if (this.pendingRunout) return Math.max(0, this.pendingRunout.at - this.playT);
    if (this.thrown) return (this.thrown.T - this.thrown.t) + (this.thrown.delay || 0);
    if (this.holder) return Math.max(0, this.holdTimer || 0) + 0.24 + minD(this.holder.pos.x, this.holder.pos.z) / THROW_SPEED;
    const p = this.plan;
    if (!p || p.kind === 'catch') return 30;
    if (p.kind === 'chase') {
      const b = this.ball;
      if (Math.hypot(b.x, b.z) > BOUNDARY_R - 12 && !b.stopped) return 30;
      const d = Math.hypot(p.f.pos.x - b.x, p.f.pos.z - b.z);
      return d / p.f.speed + 0.4 + 0.24 + minD(b.x, b.z) / THROW_SPEED;
    }
    return Math.max(0, p.at - this.playT) + 0.4 + 0.24 + minD(p.s.x, p.s.z) / THROW_SPEED;
  }

  aiRunDecision(delay) {
    if (this.tvRun && !this.outcomeDecided && !this.ballReturned) { // dev: always run (just the one for runnotout)
      if (this.forceTV === 'runout' || this.run.completed === 0) this.pendingAIRun = this.playT + delay;
      return;
    }
    if (this.outcomeDecided || this.ballReturned || this.forceShot) return;
    const tBall = this.estimateBallTime();
    const need = 0.3 + RUN_LEN / RUN_SPEED;
    const aggr = this.aiAggression();
    const margin = 0.12 - aggr * 0.4 + gauss() * 0.15;
    if (tBall - need > margin) this.pendingAIRun = this.playT + delay;
  }

  // ================================================================ outcomes
  boundary(n) {
    this.outcomeDecided = true;
    if (!this.shotEnd) this.shotEnd = { x: this.ball.x, z: this.ball.z };
    this.finishRunners(null);
    if (!this.run.active) for (const a of this.batters) a.h.play('idle');
    const big = n === 6;
    this.ui.toast(big ? 'SIX!' : 'FOUR!', big ? 'six' : 'four', 2200, big ? `${Math.round(Math.hypot(this.ball.x, this.ball.z - CONTACT_Z))}m · ${this.striker.info.name}` : this.striker.info.name);
    this.audio.cheer(big ? 1 : 0.8, 3.5);
    this.stadium.celebrate(big ? 1 : 0.7, 3.5);
    this.umpires[0].h.play(big ? 'umpSix' : 'umpFour', {}, { force: true });
    this.umpireCam(big ? 1.8 : 0.9, big ? 26 : 22); // a six: first see it land in the stands
    this.screen.flash(big ? 'six' : 'four', big ? 'SIX!' : 'FOUR!', this.striker.info.name, 3.2);
    this.stadium.flashBoards(big ? 'six' : 'four', 3);
    if (!this.run.active) { this.striker.h.play(big ? 'fistPump' : 'leanBat', {}, { force: true }); this.striker.busy = 2; }
    if (big) {
      this.replayInfo = { kind: 'six', t: this.recorder.time };
      this.fireworks.show(Math.atan2(this.ball.x, this.ball.z), 6);
      this.rig.shake = 0.6;
    }
    this.onEvent('boundary', { runs: n });
    if (!this.match.userBatting && !this.autoplay) this.bowler.h.play('dejected');
    this.endBallIn(2.8, { runs: n, boundary: n, ranRuns: 0 });
  }

  wicket(kind, extra) {
    if (this.outcomeDecided && kind !== 'lbw') return;
    this.outcomeDecided = true;
    const outActor = extra.outActor || this.striker;
    const wasRunning = this.run.active;
    const ran = kind === 'runout' ? this.run.completed : 0;
    this.finishRunners(outActor);
    const outIdx = outActor.info.idx;
    const inn = this.match.inn;
    const name = inn.batters[outIdx].name;
    const titles = { bowled: 'BOWLED!', caught: 'CAUGHT!', lbw: 'LBW!', runout: 'RUN OUT!' };
    const subs = {
      bowled: `${name} b ${this.bowlerP.name}`,
      caught: extra.fielder === this.bowlerP.name ? `${name} c & b ${this.bowlerP.name}` : `${name} c ${extra.fielder} b ${this.bowlerP.name}`,
      lbw: `${name} lbw b ${this.bowlerP.name}`,
      runout: `${name} run out (${extra.fielder})`,
    };
    const b = inn.batters[outIdx];
    this.ui.toast(titles[kind], 'out', 2400, `${subs[kind]} · ${b.runs}${kind === 'runout' ? '+' : ''} (${b.balls + (kind === 'runout' && outIdx !== this.striker.info.idx ? 0 : 1)})`);
    if (!this.reviewed) { this.umpires[0].h.play('umpOut', {}, { force: true }); if (kind !== 'runout') this.umpireCam(0.7, 24); }
    this.screen.flash('out', 'WICKET!', subs[kind], 3.5);
    this.stadium.flashBoards('out', 3);
    // bowler wheels away arms out, team-mates run in to join him
    const bw = this.bowler;
    bw.busy = 0;
    bw.slide = null;
    const away = Math.atan2(bw.pos.x - 0.5, bw.pos.z + 2) + rand(-0.6, 0.6);
    const bx = bw.pos.x + Math.sin(away) * 7, bz = bw.pos.z + Math.cos(away) * 7;
    if (extra.catcher !== bw) {
      bw.runArms = 'out';
      bw.moveTo(bx, bz, 5.2, 'celebrate');
      bw.onArrive = () => { bw.runArms = null; };
    } else { bw.target = null; bw.h.play('celebrate', {}, { force: true }); bw.busy = 3; }
    const cheers = ['celebrate', 'fistPump', 'clap'];
    for (const f of this.fielders) {
      if (f === bw || f === extra.catcher) continue;
      const d = Math.hypot(f.pos.x - bx, f.pos.z - bz);
      const pick = cheers[(Math.random() * cheers.length) | 0];
      if (d < 34 && chance(0.7)) {
        // jog over for the huddle
        const a = rand(0, Math.PI * 2);
        f.busy = 0; f.slide = null;
        f.moveTo(bx + Math.sin(a) * 1.3, bz + Math.cos(a) * 1.3, rand(4, 5.5), pick);
        f.faceOnArrive = { x: bx, z: bz };
      } else {
        f.target = null;
        f.h.play(pick, {}, { force: true });
        f.busy = 3;
      }
    }
    if (!wasRunning) {
      outActor.h.play('dejected', {}, { force: true });
      outActor.busy = 3;
    }
    if (this.match.userBatting && !this.autoplay) this.audio.groan(); else this.audio.cheer(0.9, 3);
    this.stadium.celebrate(0.6, 2.5);
    const endZ = kind === 'runout' && outActor === this.run.toMinus ? -STUMPS_Z : STUMPS_Z;
    // a decision already shown by the third umpire doesn't need the replay again
    this.replayInfo = this.reviewed ? null : { kind, t: this.recorder.time - (kind === 'lbw' ? 0.7 : 0) + (kind === 'runout' ? BREAK_LAG : 0), z: endZ, runner: kind === 'runout' ? outActor : null };
    this.onEvent('wicket', { kind });
    this.state = 'dead';
    this.endBallIn(3.2, { runs: ran, ranRuns: ran, wicket: { kind, outPlayer: outIdx, fielder: extra.fielder } });
  }

  finishPlay() {
    this.outcomeDecided = true;
    const runs = this.run.completed;
    this.endBallIn(1.1, { runs, ranRuns: runs });
  }

  endBallIn(delay, outcome) {
    this.state = 'dead';
    this.deadTimer = delay;
    this.pendingOutcome = outcome;
    this.input.enabled = { ...this.input.enabled, bat: false };
    this.ui.setRunState(null);
  }

  commitBall() {
    const o = this.pendingOutcome || { runs: 0 };
    const m = this.match;
    const pre = [m.inn.striker, m.inn.nonStriker].map((i) => [i, m.inn.batters[i].runs]);
    const ballNo = m.inn.balls;
    // analysis log (wagon wheel, pitch map, runs per over)
    {
      const end = this.shotEnd || (this.contactMade ? { x: this.ball.x, z: this.ball.z } : null);
      const H = this.hand; // charts are drawn for the batter: his off side the same way for both hands
      const shot = end ? { a: Math.atan2(end.x * H, CONTACT_Z - end.z), d: Math.hypot(end.x, end.z - CONTACT_Z) } : null;
      const pb = this.ballPitch ? { x: this.ballPitch.x * H, z: this.ballPitch.z } : null;
      m.inn.log.push({ o: Math.floor(m.inn.balls / 6), pb, runs: o.runs || 0, wkt: !!o.wicket, extra: !!o.wide, shot });
    }
    const ev = m.recordBall({ runs: o.runs || 0, wide: !!o.wide, wicket: o.wicket || null, boundary: o.boundary || 0, ranRuns: o.ranRuns || 0 });
    if (this.stats) this.stats.push({ shot: this.shot ? this.shot.type : 'none', contact: this.contactMade, q: this.contactMade ? +(this.hitQ || 0).toFixed(2) : null, len: this.lengthCat, plan: this.plan ? this.plan.kind : null, catcher: this.plan && this.plan.f ? this.plan.f.role : null, runs: o.runs || 0, wide: !!o.wide, w: o.wicket ? o.wicket.kind : null, userBat: m.userBatting });
    this.ui.updateHud(m);
    this.screen.setScore(m);
    let milestone = false;
    for (const [i, before] of pre) {
      const after = m.inn.batters[i].runs;
      const hit = [100, 50].find((n) => before < n && after >= n);
      if (hit && !m.inn.batters[i].out) {
        this.milestoneIdx = i;
        milestone = hit;
        this.ui.toast(hit === 100 ? 'HUNDRED!' : 'FIFTY!', 'six', 2200, `${m.inn.batters[i].name} · ${after} off ${m.inn.batters[i].balls}`);
        this.screen.flash('six', hit === 100 ? 'HUNDRED!' : 'FIFTY!', `${m.inn.batters[i].name} ${after}*`, 4);
        this.audio.cheer(0.9, 3);
        this.stadium.celebrate(0.8, 3);
      }
    }
    // keep this delivery for rewatching (and as a highlight if it was one)
    {
      const label = `${Math.floor(ballNo / 6)}.${(ballNo % 6) + 1}`;
      const dist = this.shotEnd ? Math.round(Math.hypot(this.shotEnd.x, this.shotEnd.z - CONTACT_Z)) : 0;
      const what = o.wicket ? `OUT, ${{ bowled: 'bowled', caught: 'caught', lbw: 'lbw', runout: 'run out' }[o.wicket.kind] || o.wicket.kind}`
        : o.boundary === 6 ? `SIX (${dist}m)` : o.boundary === 4 ? 'FOUR' : o.wide ? 'wide' : o.runs ? `${o.runs} run${o.runs > 1 ? 's' : ''}` : 'no run';
      const key = o.wicket ? 'wicket' : o.boundary ? 'boundary' : milestone ? 'milestone' : this.reviewed ? 'review' : null;
      const tag = o.wicket ? 'WICKET' : o.boundary === 6 ? 'SIX' : o.boundary === 4 ? 'FOUR' : milestone ? String(milestone) : this.reviewed ? 'REVIEW' : o.wide ? 'WD' : String(o.runs || 0);
      this.highlights.finish({
        key, desc: `${label} · ${this.bowlerP.name} to ${this.striker.info.name} · ${what}`,
        tag, over: label, bowler: this.bowlerP.name, what,
        batter: this.striker.info.name, team: m.battingTeam.code, innings: m.inningsIdx,
      });
    }
    if (ev.inningsOver) {
      this.state = 'over';
      this.input.enabled = { bat: false, bowl: false };
      this.ui.setControls(null);
      this.ui.coach(null); // no tutorial tip hanging over the result
      if (ev.matchOver) {
        // say straight away who won (the result screen follows): gold for a win, red for a loss
        const res = m.result(), won = res.winner === m.userTeam, tie = res.winner === -1;
        // (a lost chase can still be revived, so a challenge loss only says what happened)
        const sub = m.challenge && won ? `Challenge complete · ${res.text}` : res.text;
        const lost = m.challenge ? (m.challenge.type === 'chase' ? 'TARGET MISSED' : 'THEY CHASED IT') : 'YOU LOSE';
        this.ui.toast(tie ? 'MATCH TIED' : won ? 'YOU WIN!' : lost, won ? 'six' : tie ? 'info' : 'out', 2100, sub);
        this.screen.flash(won ? 'six' : 'out', tie ? 'TIED' : won ? 'YOU WIN!' : lost, res.text, 3);
        this.stadium.flashBoards(won ? 'six' : 'out', 2.5);
      } else this.ui.toast('INNINGS OVER', 'info', 2000);
      this.later(2.1, () => (ev.matchOver ? this.onMatchOver() : this.onInningsOver()));
      return;
    }
    if (ev.overComplete && !milestone) {
      const b = m.bowlerInfo;
      this.ui.toast('END OF OVER', 'info', 1500, `${m.bowlingTeam.code}: ${b.name} to bowl`);
    } else if (ev.newBatter) {
      this.ui.sub(`New batter: ${ev.newBatter}`, 1800);
    }
    // the dismissed batter walks off and the new one walks out to the middle
    if (ev.newBatter && o.wicket && this.cutScenesOn) {
      this.startWalkScene(o.wicket.outPlayer, m.inn.nextBat - 1, () => this.newBall());
      return;
    }
    this.newBall();
  }

  // ================================================================ cut-scenes (skippable)
  get cutScenesOn() { return this.cutScenes !== false && !this.stats; }

  /** where a team comes on to the field from: the gate in front of its dugout */
  dugoutGate() {
    const m = this.match;
    const d = this.stadium.dugoutPos[m.inn.batting === m.userTeam ? 0 : 1];
    return { x: d.x * 0.92, z: d.z * 0.92 };
  }

  startWalkScene(outIdx, newIdx, done) {
    const m = this.match, inn = m.inn;
    const gate = this.dugoutGate();
    const outA = this.batterActors.get(outIdx);
    const newA = this.batterActor(newIdx);
    // the new batter takes the dismissed batter's end
    const dest = inn.striker === newIdx ? { x: STRIKER_POS.x * (newA.h.mirror ? -1 : 1), z: STRIKER_POS.z } : { x: this.nsX ?? MINUS_SPOT.x, z: MINUS_SPOT.z };
    // a jump cut: both are already part of the way, as on TV
    newA.place(lerp(gate.x, dest.x, 0.72), lerp(gate.z, dest.z, 0.72));
    newA.busy = 0; newA.runArms = null;
    newA.moveTo(dest.x, dest.z, 2.3, 'idle');
    if (outA) {
      outA.busy = 0; outA.slide = null;
      const from = outA.pos;
      outA.place(lerp(from.x, gate.x, 0.3), lerp(from.z, gate.z, 0.3));
      outA.moveTo(gate.x, gate.z, 1.7, 'idle');
    }
    this.audio.cheer(0.45, 3);
    this.stadium.celebrate(0.25, 3); // applause for both
    this.ui.setControls(null);
    this.ui.sub(`${inn.batters[newIdx].name} walks out to bat`, 2400);
    this.cut = { t: 0, dur: 5, done, follow: newA, other: outA };
    this.state = 'cutscene';
    this.inCutscene = true;
  }

  /** hit on the helmet: the physio runs on, checks him over and jogs back */
  startPhysioScene(done) {
    const m = this.match, team = m.battingTeam, st = this.striker;
    const gate = this.dugoutGate();
    const ph = this.addActor({ shirt: team.primary, plainShirt: true, trousers: team.trousers, skin: '#c58c5c', head: 'cap', gearColor: team.secondary, longSleeve: true }, { name: 'Physio' });
    ph.place(lerp(gate.x, st.pos.x, 0.74), lerp(gate.z, st.pos.z, 0.74));
    const spot = { x: st.pos.x + 0.85, z: st.pos.z - 0.55 };
    ph.moveTo(spot.x, spot.z, 6.5, 'check');
    ph.faceOnArrive = { x: st.pos.x, z: st.pos.z };
    st.lookAt(ph.pos.x, ph.pos.z);
    this.ui.sub('The physio comes on to check him', 2200);
    this.ui.setControls(null);
    this.cut = {
      t: 0, dur: 8, done, follow: st, physio: ph, gate,
      cleanup: () => { ph.dispose(); this.actors.splice(this.actors.indexOf(ph), 1); this.recorderDirty = true; },
    };
    this.state = 'cutscene';
    this.inCutscene = true;
  }

  updateCutscene(dt) {
    const c = this.cut;
    if (!c) return;
    c.t += dt;
    const f = c.follow;
    if (c.physio) {
      const ph = c.physio, st = this.striker;
      if (!c.checked && !ph.target) { c.checked = c.t; ph.h.play('check', {}, { force: true }); }
      if (c.checked && c.t > c.checked + 2.4 && !c.leaving) {
        c.leaving = true;
        st.h.play('idle', {}, { force: true }); st.busy = 0;
        this.ui.sub("He's OK to carry on", 1600);
        this.audio.cheer(0.35, 2);
        ph.moveTo(c.gate.x, c.gate.z, 5, 'idle');
      }
      if (c.leaving && c.t > c.checked + 4.2) this.endCutscene();
      // follow the physio running on, then frame the two of them
      const near = Math.hypot(ph.pos.x - st.pos.x, ph.pos.z - st.pos.z) < 6;
      const fx = near ? (ph.pos.x + st.pos.x) / 2 : ph.pos.x, fz = near ? (ph.pos.z + st.pos.z) / 2 : ph.pos.z;
      this.rig.setShot(new THREE.Vector3(fx + 6, 2.6, fz - 6), new THREE.Vector3(fx, 1.0, fz), 34, c.t < dt * 1.5);
    } else {
      this.rig.setShot(new THREE.Vector3(f.pos.x + 6.5, 2.8, f.pos.z - 8), new THREE.Vector3(f.pos.x, 1.1, f.pos.z), 34, c.t < dt * 1.5);
    }
    if (c.t >= c.dur) this.endCutscene();
  }

  endCutscene() {
    const c = this.cut;
    if (!c) return;
    this.cut = null;
    this.inCutscene = false;
    this.state = 'dead';
    this.deadTimer = Infinity;
    if (c.cleanup) c.cleanup();
    c.done();
  }

  // ================================================================ replay
  startReplay() {
    const info = this.replayInfo;
    if (info.kind === 'runout' && info.runner) {
      // a run out is replayed with the same camera work as the third umpire uses, minus the referral
      this.state = 'review';
      this.trail.visible = false;
      this.review.start({
        type: 'runout', replayOnly: true, z: info.z, runner: info.runner, recT: info.t, out: true, title: 'REPLAY',
        onDone: () => {
          this.replayInfo = null;
          this.trail.visible = true;
          this.state = 'dead';
          this.deadTimer = Infinity;
          this.rig.endReplay();
          this.commitBall();
        },
      });
      return;
    }
    this.state = 'replay';
    this.replayStart = Math.max(this.recorder.startTime, this.releaseRecT - 0.45);
    this.replayEnd = Math.min(this.recorder.endTime, info.t + (info.kind === 'six' ? 2.2 : 1.4));
    this.replayT = this.replayStart;
    this.trail.visible = false;
    this.spotOn = false; this.spotA = 0; this.spot.visible = false;
    this.stadium.freezeStumps = true;
    this.ui.showReplay(true);
    this.ui.setControls(null);
    const ballFn = () => this.ballMesh.position;
    this.rig.setReplay(info.kind, ballFn, info.z);
    this.replayKind = info.kind;
    // sixes are sometimes shown from the spider-cam hanging over the ground
    if (info.kind === 'six' && this.stadium.spider && chance(0.5)) this.rig.useSpider(this.stadium.spider.pos);
  }

  updateReplay(dt) {
    this.replayT += dt * 0.42;
    this.recorder.apply(this.replayT);
    // the shot itself is shown close up, side-on to the batter, until just after the ball leaves the
    // bat; then the camera picks up the ball's flight
    const close = (this.replayKind === 'six' || this.replayKind === 'caught') && this.contactRecT != null && this.replayT < this.contactRecT + 0.5;
    this.rig.replayClose(close ? this.striker.pos : null, this.hand);
    // the recorded scale was chosen for the live broadcast camera; resize for the replay camera
    const camD = this.camera.position.distanceTo(this.ballMesh.position);
    this.ballMesh.scale.setScalar(clamp(camD * 0.022 * (this.camera.fov / 30), 1, 3.2));
    if (this.replayT >= this.replayEnd) this.endReplay();
  }

  endReplay() {
    if (this.state !== 'replay') return;
    this.ui.showReplay(false);
    this.trail.visible = true;
    for (const act of this.actors) act.syncRoot();
    this.stadium.freezeStumps = false;
    this.rig.endReplay();
    this.replayInfo = null;
    this.state = 'dead';
    this.deadTimer = Infinity;
    this.commitBall();
  }

  // ================================================================ update
  update(dt) {
    if (!this.match || this.paused) return;
    this.screen.update(dt);
    if (this.timers.length) {
      const due = [];
      this.timers = this.timers.filter((tm) => ((tm.t -= dt) > 0 ? true : (due.push(tm), false)));
      for (const tm of due) tm.fn();
      if (!this.match) return;
    }
    switch (this.state) {
      case 'prep':
        this.timer += dt;
        // a tutorial tip holds the bowler at his mark until you're ready (READY, a button or any key)
        if (this.timer >= (this.prepTime || 1.3) && !(this.tipHold && this.timer < 30)) { this.releaseTipHold(); this.startRunup(); }
        break;
      case 'aim': {
        const k = this.input.getAimKeys();
        if (k.x || k.y) { this.aim.x -= k.x * dt * 1.4; this.aim.z += k.y * dt * 6; this.clampAim(); }
        this.ui.setAimPadDot(this.aim.x, this.aim.z);
        break;
      }
      case 'runup':
        this.updateRunup(dt);
        break;
      case 'delivery':
        // gentle slow-motion on the delivery so human timing is fair on a screen
        this.updateDelivery(this.match.userBatting && !this.autoplay ? dt * this.diff.slow * (this.tutSlow || 1) : dt); // (a little slower still on the first coached balls)
        break;
      case 'play':
        this.updatePlay(dt);
        break;
      case 'dead':
        this.updateDead(dt);
        break;
      case 'replay':
        this.updateReplay(dt);
        return;
      case 'review':
        this.review.update(dt);
        return;
      case 'cutscene':
        this.updateCutscene(dt);
        break;
    }
    this.updateFootwork(dt);
    for (const a of this.actors) a.update(dt);
    // batter's eye: the striker's own head is hidden while the camera sits in it (until the follow cam)
    {
      const st = this.rig.batEye && this.rig.mode === 'bowl' ? this.striker : null;
      if (this.eyeHidden && this.eyeHidden !== st) this.eyeHidden.h.setHeadHidden(false);
      if (st) st.h.setHeadHidden(true);
      this.eyeHidden = st;
    }
    this.syncBall(dt);
    if (this.trace && (this.state === 'play' || this.state === 'dead') && this.trace.length < 400) {
      const f = (this.plan && this.plan.f) || this.holder || (this.thrown && this.thrown.thrower);
      if (f) {
        const sp = f._lp ? Math.hypot(f.pos.x - f._lp.x, f.pos.z - f._lp.z) / dt : 0;
        f._lp = { x: f.pos.x, z: f.pos.z };
        this.trace.push([+this.playT.toFixed(3), this.plan ? this.plan.kind : '-', 'f' + this.fielders.indexOf(f), f.h.animName, +sp.toFixed(2),
          +Math.hypot(this.ball.x - f.pos.x, this.ball.z - f.pos.z).toFixed(2), this.holder === f ? 'H' : '', this.holdTimer != null ? +this.holdTimer.toFixed(2) : '',
          this.thrown ? +this.thrown.delay.toFixed(2) : '', f.target ? 'T' : '', f.busy > 0 ? +f.busy.toFixed(2) : '',
          'ball', +Math.hypot(this.ball.x, this.ball.z).toFixed(1), +this.ball.y.toFixed(2), this.ball.stopped ? 'S' : '']);
      }
    }
    if (this.state === 'delivery' || this.state === 'play' || this.state === 'dead' || (this.state === 'runup' && this.timer > this.runupDur - 0.8)) {
      this.recorder.record(dt);
      if (this.state !== 'runup' || this.timer > this.runupDur - 0.6) this.highlights.record(dt);
    }
  }

  stepFree(dt) {
    let acc = dt;
    const b = this.ball;
    while (acc > 1e-6) {
      const h = Math.min(STEP, acc);
      acc -= h;
      const pb = b.bounces;
      const vy = b.vy, px = b.x, py = b.y, pz = b.z, sp = Math.hypot(b.vx, b.vy, b.vz);
      stepBall(b, h);
      if (b.bounces > pb && -vy > 3) this.audio.bounce(Math.min(3, -vy / 4));
      // over the rope: the boards, the seats and the sight screens are solid
      else if (standCollide(b, px, py, pz) && sp > 3) this.audio.bounce(Math.min(3, sp / 8));
    }
  }

  updateDelivery(dt) {
    let acc = dt;
    const b = this.ball;
    // keeper tracks the ball line
    if (this.tBall > this.pred.tContact - 0.15) {
      if (this.keeper.h.animName === 'keep') this.keeper.h.play('keepRise');
      this.keeper.pos.x += (clamp(b.x, -1.5, 1.8) - this.keeper.pos.x) * Math.min(1, dt * 6);
    }
    while (acc > 1e-6) {
      const h = Math.min(STEP, acc);
      acc -= h;
      const pb = b.bounces;
      stepBall(b, h);
      if (b.bounces > pb) this.audio.bounce(1.5);
      this.tBall += h;
      if (this.aiShot && !this.shot && this.tBall >= this.aiShot.tPress) this.playShot(this.aiShot);
      if (!this.flags.contact && b.z >= CONTACT_Z) {
        this.flags.contact = true;
        this.contactRecT = this.recorder.time;
        this.atBat = { x: b.x, y: b.y };
        if (this.tryContact()) return;
      }
      if (!this.flags.pad && b.z >= PAD_Z) { this.flags.pad = true; if (this.checkPad()) return; if (this.checkBody()) return; }
      if (!this.flags.stumps && b.z >= STUMPS_Z - 0.03) { this.flags.stumps = true; if (this.checkBowled()) return; }
      if (b.z >= this.keeperZ - 0.35 || this.tBall > 3.5 || b.stopped) { this.keeperTakes(); return; }
    }
  }

  updatePlay(dt) {
    this.playT += dt;
    const b = this.ball;
    const free = !this.holder && !this.thrown;
    if (free) this.stepFree(dt);

    if (free && !this.outcomeDecided && Math.hypot(b.x, b.z) > BOUNDARY_R) {
      this.boundary(b.bouncedSinceHit ? 4 : 6);
      return;
    }
    // played-on check (ball dribbling back onto stumps)
    if (free && !this.fielded && this.playT < 2 && b.vz > 0 && !this.flags.stumps && b.z >= STUMPS_Z - 0.03 && b.z < STUMPS_Z + 0.3) {
      this.flags.stumps = true;
      if (Math.abs(b.x) < STUMP_HW + BALL_R && b.y < STUMP_H + BALL_R && Math.hypot(b.vx, b.vz) < 12) {
        this.stadium.strikerStumps.break(0.6, 0);
        this.audio.stumps();
        this.wicket('bowled', {});
        return;
      }
    }

    if (this.replanAt && this.playT >= this.replanAt) { this.replanAt = null; if (free) this.planFielding(); }

    const p = this.plan;
    if (p && free && !this.outcomeDecided) {
      if (p.f.willDive && !p.f.dived && this.playT >= p.at - 0.3) {
        p.f.dived = true;
        const side = Math.sign((b.x - p.f.pos.x) * Math.cos(p.f.facing) - (b.z - p.f.pos.z) * Math.sin(p.f.facing)) || 1;
        p.f.h.play('dive', { side }, { force: true });
        p.f.busy = 1.4;
        p.f.slideTo(p.s.x, p.s.z, 0.28);
        p.f.target = null;
      }
      if (p.kind === 'catch' && this.playT >= p.at - 0.55 && !p.f.dived && p.f.busy <= 0 && !p.posed) {
        p.posed = true;
      }
      if (p.kind === 'catch' && this.playT >= p.at) this.resolveCatch();
      else if (p.kind === 'field') {
        const d = Math.hypot(p.f.pos.x - b.x, p.f.pos.z - b.z);
        if ((this.playT >= p.at - 0.02 && d < 2.6 && b.y < 2.2) || (d < 1.4 && b.y < 1.1)) this.collect(p.f);
        else if (this.playT > p.at + 0.4) this.planFielding();
        else if (!p.f.target && !p.f.dived && p.f.busy <= 0 && d > 1.2) {
          // got there early: keep walking in to meet the ball rather than standing and waiting for it
          p.f.moveTo(b.x, b.z, Math.min(3.2, d * 1.5), 'ready');
        }
      } else if (p.kind === 'chase' && b.stopped) {
        this.planFielding();
      }
    }

    if (this.holder && this.holdTimer != null) {
      this.holdTimer -= dt;
      if (this.holdTimer <= 0 && !this.outcomeDecided) this.throwBall();
    }
    if (this.thrown) this.updateThrow(dt);

    if (this.pendingRunout && this.playT >= this.pendingRunout.at) {
      const pr = this.pendingRunout;
      this.pendingRunout = null;
      if (!this.outcomeDecided) {
        const margin = this.runMargin(pr.end.key);
        if (!pr.fumble && (this.run.active || this.forceTV === 'runnotout') && (Math.abs(margin) < 0.9 || this.tvRun)) {
          this.breakStumps(pr.end);
          this.thirdUmpireRunout(pr.end, pr.fielder, margin < 0);
          return;
        }
        if (!this.runnerSafe(pr.end.key) && !pr.fumble) {
          this.breakStumps(pr.end);
          this.runOut(pr.end, pr.fielder);
          return;
        }
        if (pr.fumble && this.run.active) this.ui.sub('Fumbled it!', 1200);
        this.ballReturned = true;
      }
    }

    if (this.pendingAIRun && this.playT >= this.pendingAIRun) {
      this.pendingAIRun = null;
      if (!this.diveDown && !this.run.active && !this.ballReturned && !this.outcomeDecided) this.startRun(0);
    }
    this.updateRunners(dt);

    // run hint for the user
    if (this.match.userBatting && !this.autoplay && this.diff.hint && !this.outcomeDecided) {
      let st = null;
      if (this.run.queued) st = 'go';
      else if (!this.ballReturned) {
        const spare = this.estimateBallTime() - (0.3 + (RUN_LEN * (this.run.active ? 1 + (1 - this.run.p) : 1)) / RUN_SPEED);
        if (spare > 0.3) st = 'hint';
      }
      if (st !== this.runHintState) { this.runHintState = st; this.ui.setRunState(st); if (st === 'hint') this.onEvent('runhint', {}); }
    }

    if (!this.outcomeDecided && !this.awaitingTV) {
      if (this.ballReturned && !this.run.active) this.finishPlay();
      else if (this.playT > 22) this.finishPlay();
    }
  }

  updateThrow(dt) {
    const th = this.thrown;
    if (th.delay > 0) {
      th.delay -= dt;
      th.from.copy(th.thrower.h.handWorld('R'));
      Object.assign(this.ball, { x: th.from.x, y: th.from.y, z: th.from.z });
      return;
    }
    th.t += dt;
    if (th.toHands && th.recv) {
      // home in on the receiver's hands so the ball arrives exactly in the gloves, but only once he
      // is actually there: a fielder still running in shouldn't pull the ball round to him
      const hand = th.recv.h.handWorld('R');
      if (hand.distanceTo(th.spot) < 1.3) th.to.lerp(hand, Math.min(1, dt * 12));
    }
    const u = Math.min(1, th.t / th.T);
    const x = lerp(th.from.x, th.to.x, u);
    const z = lerp(th.from.z, th.to.z, u);
    const y = lerp(th.from.y, th.to.y, u) + 4 * th.h * u * (1 - u);
    Object.assign(this.ball, { x, y, z });
    if (u >= 1) this.throwArrived();
  }

  updateDead(dt) {
    this.updateRunners(dt);
    if (!this.holder && !this.thrown) this.stepFree(dt);
    if (this.thrown) this.updateThrow(dt);
    this.deadTimer -= dt;
    if (this.deadTimer <= 0) {
      this.deadTimer = Infinity;
      if (this.replayInfo && this.replaysOn && this.releaseRecT != null) this.startReplay();
      else this.commitBall();
    }
  }

  syncBall(dt) {
    const b = this.ball;
    const pre = this.state === 'prep' || this.state === 'aim' || this.state === 'runup';
    if (pre && this.bowler) {
      const hp = this.bowler.h.ballWorld();
      b.x = hp.x; b.y = hp.y; b.z = hp.z;
    } else if (this.holder) {
      const hp = this.holder.h.ballWorld();
      b.x = hp.x; b.y = hp.y; b.z = hp.z;
    }
    this.prevBallPos.copy(this.ballPos);
    this.ballPos.set(b.x, b.y, b.z);
    this.ballMesh.position.copy(this.ballPos);
    this.ballMesh.rotation.x += dt * 20;
    // keep the ball readable from far-away cameras
    const camD = this.camera.position.distanceTo(this.ballPos);
    const fovK = this.camera.fov / 30;
    const bs = clamp(camD * 0.022 * fovK, 1, 3.2);
    this.ballMesh.scale.setScalar(bs);
    this.trail.scale.setScalar(1);
    this.trailScale = bs;
    this.ballShadow.position.set(b.x, standFloor(Math.hypot(b.x, b.z)) + 0.012, b.z); // on the seats once it's in the stands
    const sc = clamp(1 - (b.y - this.ballShadow.position.y) / 12, 0.3, 1);
    this.ballShadow.scale.setScalar(sc);
    this.ballShadow.material.opacity = 0.35 * sc;

    // trail when moving fast
    const v = this.ballPos.distanceTo(this.prevBallPos) / Math.max(dt, 1e-4);
    if (v > 8 && !pre && !this.holder) this.trailPts.unshift(this.ballPos.clone());
    else if (this.trailPts.length) this.trailPts.pop();
    if (this.trailPts.length > this.trailN) this.trailPts.length = this.trailN;
    const m = new THREE.Matrix4();
    for (let i = 0; i < this.trailN; i++) {
      const p = this.trailPts[i];
      if (p) {
        const s = (1 - i / this.trailN) * this.trailScale;
        m.makeScale(s, s, s).setPosition(p);
      } else m.makeScale(0, 0, 0);
      this.trail.setMatrixAt(i, m);
    }
    this.trail.instanceMatrix.needsUpdate = true;

    const g = this.ghostAt;
    this.ghost.visible = !!g && this.state === 'aim' && this.marker.visible && Math.hypot(g.x - this.aim.x, g.z - this.aim.z) > 0.12;
    if (this.ghost.visible) this.ghost.position.set(g.x, 0.012, g.z);
    if (this.marker.visible) {
      this.marker.position.set(this.aim.x, 0.014, this.aim.z);
      const s = 1 + Math.sin(performance.now() / 180) * 0.08;
      this.marker.scale.setScalar(s);
    }
    // batting spot: fades in over the run-up, holds until the ball has pitched, then fades away
    {
      const want = this.spotOn && (this.state === 'runup' || (this.state === 'delivery' && this.ball.bounces === 0)) ? 1 : 0;
      this.spotA += (want - this.spotA) * Math.min(1, dt * (want ? 4 : 6));
      if (this.spotA < 0.01) this.spotA = 0;
      this.spotMats[0].opacity = this.spotA;
      this.spotMats[1].opacity = this.spotA * 0.6;
      this.spot.visible = this.spotA > 0;
      if (this.spot.visible && this.spotGoal) {
        const p = this.spot.position, k = Math.min(1, dt * 10);
        p.x += (this.spotGoal.x - p.x) * k; p.z += (this.spotGoal.z - p.z) * k;
        this.spot.scale.setScalar((this.rig.batEye ? 1 : 1.55) * (1 + Math.sin(performance.now() / 200) * 0.07)); // normal size when seen from the batter's own eyes // a gentle pulse, a touch bigger than the bowling marker (seen from the far end)
      }
    }
  }
}
