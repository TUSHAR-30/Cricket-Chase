import * as THREE from 'three';
import {
  STUMPS_Z, STUMP_HW, STUMP_H, BOUNDARY_R, BALL_R, CONTACT_Z, PAD_Z, WIDE_OFF, WIDE_LEG,
  PLUS_SPOT, MINUS_SPOT, RUN_LEN, RUN_SPEED, THROW_SPEED, SWING_DELAY, DIFFICULTY,
} from './constants.js';
import { makeBall, stepBall, cloneBall, aimDelivery } from './physics.js';
import { Humanoid } from './humanoid.js';
import { makeBallTexture } from './textures.js';
import { Recorder } from './replay.js';
import { Fireworks } from './fx.js';
import { clamp, lerp, rand, chance, gauss, weighted, wrapAngle, smooth } from './utils.js';

const STEP = 1 / 240;
const STRIKER_POS = { x: -0.32, z: 9.3 };
const surname = (n) => (n || '').split('. ').pop();
const JOINT_NAMES = ['hips', 'spine', 'neck', 'shL', 'elL', 'shR', 'elR', 'hipL', 'knL', 'hipR', 'knR'];

// ------------------------------------------------------------------ Actor
class Actor {
  constructor(scene, opts, info = {}) {
    this.h = new Humanoid(opts);
    scene.add(this.h.root);
    this.info = info;
    this.pos = this.h.root.position;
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
    this.h.root.rotation.set(0, a, 0);
  }

  moveTo(x, z, speed = this.speed, idle) {
    this.target = { x, z };
    this.moveSpeed = speed;
    if (idle) this.idleAnim = idle;
  }

  slideTo(x, z, dur) { this.slide = { x0: this.pos.x, z0: this.pos.z, x, z, t: 0, dur }; }

  update(dt) {
    if (this.busy > 0) this.busy -= dt;
    if (this.slide) {
      const s = this.slide;
      s.t += dt;
      const u = smooth(Math.min(1, s.t / s.dur));
      this.pos.x = lerp(s.x0, s.x, u); this.pos.z = lerp(s.z0, s.z, u);
      if (s.t >= s.dur) this.slide = null;
    } else if (this.target) {
      const dx = this.target.x - this.pos.x, dz = this.target.z - this.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.06) {
        const step = Math.min(d, this.moveSpeed * dt);
        this.pos.x += (dx / d) * step; this.pos.z += (dz / d) * step;
        this.facing = Math.atan2(dx, dz);
        if (this.busy <= 0) { this.h.runSpeed = this.moveSpeed; this.h.play('run', { carry: this.carryBat, arms: this.runArms || null }); }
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
    this.h.root.rotation.set(0, this.yaw, 0);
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
    this.fielders = [];
    this.state = 'idle';
    this.paused = false;
    this.autoplay = false;
    this.timers = [];
    this.onInningsOver = () => {};
    this.onMatchOver = () => {};
    this.onEvent = () => {};
    this.userBat = { power: 1, color: null, grip: null };
    this.replaysOn = true;
    this.recorder = new Recorder();
    // the bowling camera keeps the bowler in shot from the top of his run-up
    // (not while the player is placing the pitch marker, which needs the tight view)
    rig.bowlerTrack = () => (this.bowler && (this.state === 'prep' || this.state === 'runup') ? this.bowler.pos : null);
    this.fireworks = new Fireworks(scene);
    this.raycaster = new THREE.Raycaster();
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.buildBallVisuals();

    input.on('action', (a) => this.onAction(a));
    input.on('aimDelta', (dx, dy) => this.onAimDelta(dx, dy));
    input.on('aimHover', (x, y) => this.onAimHover(x, y));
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

    this.marker = new THREE.Mesh(
      new THREE.RingGeometry(0.17, 0.27, 32),
      new THREE.MeshBasicMaterial({ color: '#ffd23f', transparent: true, opacity: 0.95, depthWrite: false }),
    );
    this.marker.rotation.x = -Math.PI / 2;
    this.marker.visible = false;
    s.add(this.marker);
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.06, 16), this.marker.material);
    this.marker.add(dot);

    this.spot = new THREE.Mesh(
      new THREE.RingGeometry(0.1, 0.17, 24),
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.0, depthWrite: false }),
    );
    this.spot.rotation.x = -Math.PI / 2;
    this.spot.position.y = 0.012;
    s.add(this.spot);
    this.spotT = 0;
    this.ballMesh.visible = this.ballShadow.visible = this.trail.visible = false;
  }

  later(sec, fn) { this.timers.push({ t: sec, fn }); }

  /** show the side-on mini view while the ball is in play after a hit */
  get pipVisible() {
    if (!this.match) return false;
    return this.contactMade && (this.state === 'play' || (this.state === 'dead' && this.run.completed > 0));
  }

  // ================================================================ setup
  clearActors() {
    this.timers = [];
    for (const a of this.actors) a.dispose();
    this.actors = [];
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
    this.diff = DIFFICULTY[match.difficulty];
    this.varIdx = 0;
    this.userSides = {};
    this.side = 1;
    this.aim = { x: 0.15, z: 3.8 };
    this.beginInnings();
  }

  quit() {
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
        pads: true, gloves: true, bat: true, gripColor: myBat.grip || team.secondary, batColor: myBat.color,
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
    for (const a of this.actors) { targets.push(a.h.root); for (const j of JOINT_NAMES) targets.push(a.h.j[j]); }
    for (const st of [this.stadium.strikerStumps, this.stadium.bowlerStumps]) {
      for (const x of st.stumps) targets.push(x.mesh);
      for (const x of st.bails) targets.push(x.mesh);
    }
    this.recorder.setTargets(targets);
    this.recorderDirty = false;
  }

  get aiBats() { return !this.match.userBatting || this.autoplay; }
  get aiBowls() { return this.match.userBatting || this.autoplay; }

  newBall() {
    const m = this.match, inn = m.inn;
    const milestone = this.milestoneIdx;
    this.state = 'prep';
    this.timer = 0;
    this.stadium.strikerStumps.reset();
    this.stadium.bowlerStumps.reset();
    Object.assign(this.ball, makeBall());
    this.shot = null; this.aiShot = null; this.contactMade = false;
    this.flags = { contact: false, pad: false, stumps: false };
    this.plan = null; this.holder = null; this.holdTimer = null; this.thrown = null; this.pendingRunout = null; this.fielded = false;
    this.ballReturned = false; this.outcomeDecided = false; this.pendingOutcome = null; this.pendingAIRun = null;
    this.run = { active: false, p: 0, completed: 0, queued: 0, delay: 0 };
    this.playT = 0;
    this.atBat = null;
    this.meter = null;
    this.trailPts.length = 0;
    this.runHintState = null;
    this.ui.setRunState(null);
    this.recorder.clear();
    this.replayInfo = null;
    this.releaseRecT = null;

    this.bowlerP = m.bowlerInfo;
    this.bowlType = this.bowlerP.bowl.type;
    const spin = this.bowlType === 'spin';

    // fielding roles
    this.bowler = this.fielders[inn.bowler];
    const others = this.fielders.filter((f) => f !== this.bowler && f !== this.keeper);
    for (const f of this.fielders) { f.role = f === this.keeper ? 'keeper' : f === this.bowler ? 'bowler' : 'field'; f.busy = 0; f.planBlock = 0; f.willDive = false; f.dived = false; }
    const spots = fieldSpots(spin);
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
    this.keeper.place(0.12, this.keeperZ, Math.PI);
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
    for (const b of this.batters) { b.target = null; b.onArrive = null; b.diving = false; b.busy = 0; b.runArms = null; }
    this.striker.place(STRIKER_POS.x, STRIKER_POS.z, Math.PI / 2);
    this.striker.idleAnim = 'stance';
    // between balls the striker fiddles with his gloves; he settles into his stance as the bowler runs in
    this.striker.h.play('gloves', {}, { force: true, blend: 0 });
    this.placeBowlingEnd();
    this.nonStriker.idleAnim = 'leanBat';
    this.nonStriker.h.play('leanBat', {}, { force: true, blend: 0 });
    for (const f of this.fielders) f.runArms = null;
    // keeper claps encouragement before settling
    this.keeper.h.play('clap', {}, { force: true, blend: 0 });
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

    this.rig.setBowlView(this.firstBall);
    this.firstBall = false;
    this.ui.updateHud(m);

    if (this.aiBowls) {
      this.pendingSpec = this.planAIDelivery();
      this.timer = 0;
    }
    if (m.userBatting && !this.autoplay) {
      this.ui.setControls('bat');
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
        ? [{ label: 'Leg break', key: 'turn', sp: d, color: '#c48bff' }, { label: 'Googly', key: 'other', sp: -d, color: '#ff6fae' }, { label: 'Top-spinner', key: 'straight', sp: 0, color: '#8fd0ff' }]
        : [{ label: 'Off break', key: 'turn', sp: d, color: '#c48bff' }, { label: 'Arm ball', key: 'other', sw: -d, color: '#ff6fae' }, { label: 'Straighter', key: 'straight', sp: 0, color: '#8fd0ff' }];
    }
    return [
      { label: 'Straight', key: 'straight', sw: 0, color: '#4fb4ff' },
      { label: 'Inswing', key: 'in', sw: -1, color: '#5cf09e' },
      { label: 'Outswing', key: 'out', sw: 1, color: '#ffa94d' },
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
    this.bowler.place(this.startX, -9.9 - this.runupLen, Math.atan2(this.endX - this.startX, this.runupLen));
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
    this.bowlerOpts = m.bowlerOptions();
    this.ui.showBowlerPicker(this.bowlerOpts, m.inn.bowler, `Over ${Math.floor(m.inn.balls / 6) + 1}`, (i) => this.chooseBowler(i));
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
    this.ui.setAimHint(true);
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
    this.aim.x = clamp(this.aim.x, -1.3, 1.5);
    this.aim.z = clamp(this.aim.z, -3.5, 9.6);
  }

  onAimDelta(dx, dy) {
    if (this.state !== 'aim') return;
    this.aim.x -= dx * 0.008;
    this.aim.z -= dy * 0.04;
    this.clampAim();
  }

  onAimHover(cx, cy) {
    if (this.state !== 'aim') return;
    const ndc = new THREE.Vector2((cx / window.innerWidth) * 2 - 1, -(cy / window.innerHeight) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const p = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(this.groundPlane, p)) {
      this.aim.x = p.x; this.aim.z = p.z;
      this.clampAim();
    }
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
    const spec = { target: { x: line + gauss() * sig * 0.45, z: Z[length] + gauss() * sig }, swing: 0, spin: 0, speed: 0, label: '' };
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
    return spec;
  }

  // ================================================================ input
  onAction(a) {
    if (this.paused || !this.match) return;
    if (this.state === 'replay') { this.endReplay(); return; }
    this.audio.init();
    if (this.match.userBatting && !this.autoplay) {
      if (a === 'ground' || a === 'loft' || a === 'defend') this.userShot(a);
      if (a === 'run') this.callRun();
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
    const dir = this.input.getDir();
    const angle = dir ? Math.atan2(-dir.x, dir.y) : this.chooseShotAngle(type);
    this.playShot({ type, angle, tPress: this.tBall, user: true });
  }

  // ================================================================ run-up & release
  startRunup() {
    this.state = 'runup';
    this.timer = 0;
    this.runupDur = this.bowlType === 'spin' ? SPIN_STYLES[this.spinStyle].dur : 2.1;
    if (!this.striker.busy || this.striker.busy <= 0) this.striker.h.play('stance', {}, { force: true, blend: 0.35 });
    this.keeper.h.play('keep', {}, { force: true, blend: 0.3 });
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
    const z0 = -9.9 - this.runupLen, zDel = -9.9;
    const ss = this.bowlType === 'spin' ? SPIN_STYLES[this.spinStyle] : null;
    if (this.timer < rd) {
      const u = this.timer / rd;
      if (!ss) {
        bw.pos.z = lerp(z0, zDel, u);
        bw.pos.x = lerp(this.startX, this.endX, u);
        bw.facing = Math.atan2(this.endX - this.startX, this.runupLen);
        bw.h.runSpeed = this.runupLen / rd;
        bw.h.play('run');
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
      if (!this.bowlAnimStarted) {
        this.bowlAnimStarted = true;
        bw.facing = 0;
        if (ss) bw.h.play('bowlSpin', { hop: ss.hop }, { blend: 0.1 });
        else bw.h.play('bowl', {}, { blend: 0.08 });
        if (!this.shot && this.striker.busy <= 0) this.striker.h.play('stanceLift', {}, { blend: 0.3 });
        bw.busy = 1;
      }
      bw.pos.z = lerp(zDel, -8.55, Math.min(1, t2 / 0.45));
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
        bw.moveTo(this.side * 1.7, -4.8, 3.5, 'ready');
        bw.faceOnArrive = { x: 0, z: 8.6 };
        bw.busy = 0.5;
      }
    }
  }

  releaseBall(spec) {
    const rel = { x: this.releaseX ?? 0.28, y: spec.speed < 28 ? 2.05 : 2.2, z: -8.7 };
    const b = aimDelivery(rel, spec.target, spec.speed, spec.swing, spec.spin);
    Object.assign(this.ball, b);
    this.spec = spec;
    this.paceChange = this.lastSpeed ? Math.abs(spec.speed - this.lastSpeed) : 0;
    this.lastSpeed = spec.speed;
    this.tBall = 0;
    this.pred = this.predictDelivery();
    this.lengthCat = this.lengthCategory();
    this.state = 'delivery';
    this.nonStriker.moveTo(this.nsX ?? MINUS_SPOT.x, MINUS_SPOT.z + 1.2, 1.8, 'idle');
    if (this.match.userBatting && this.diff.spot && this.pred.bounce && !this.autoplay) {
      this.spot.position.x = this.pred.bounce.x;
      this.spot.position.z = this.pred.bounce.z;
      this.spotT = 0.7;
    }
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
    const c = this.pred.contact, s = this.spec;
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
      const fa = Math.atan2(fx, -fz);
      const fd = Math.hypot(fx, fz);
      let w;
      if (type === 'loft') w = fd > 38 ? 1 : 0.3;
      else w = fd < 38 ? 1 : 0.6;
      best = Math.min(best, Math.abs(wrapAngle(a - fa)) / w);
    }
    return best;
  }

  chooseShotAngle(type) {
    const c = this.pred.contact, len = this.lengthCat;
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
    const c = this.pred.contact;
    if ((c.x > 0.8 || c.x < -0.65) && chance(0.55 - aggr * 0.4)) {
      this.aiShot = { type: 'leave', angle: 0, tPress: this.pred.tContact - 0.3 };
      return;
    }
    let type;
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
    const c = this.pred.contact;
    if (s.type === 'leave') {
      st.h.play('leave', {}, { blend: 0.1 });
      st.busy = 1;
      return;
    }
    const a = s.angle;
    let clip = 'drive';
    const params = {};
    if (s.type === 'defend') clip = 'defend';
    else if (a > 0.95) { clip = 'cut'; params.high = c.y > 1.1; }
    else if (a < -0.95) { clip = 'pull'; params.high = c.y > 1.1; }
    else { params.yaw = -a * 0.7; params.finish = s.type === 'loft' ? 2.8 : 2.2; }
    s.clip = clip;
    const fx = clamp(c.x - 0.42, -1.0, 0.4);
    const back = clip === 'pull' || clip === 'cut';
    const fz = back ? 9.55 : c.y < 0.75 ? 8.95 : 9.2;
    const k = this.match.userBatting && !this.autoplay ? this.diff.slow : 1;
    st.slideTo(fx, fz, 0.18 / k);
    st.h.play(clip, params, { blend: 0.05, speed: k });
    st.busy = 0.9;
  }

  tryContact() {
    const s = this.shot;
    const b = this.ball;
    if (!s || s.type === 'leave') return false;
    const e = s.tPress + SWING_DELAY - this.tBall;
    const win = this.diff.window;
    const reach = Math.abs(b.x - (this.striker.pos.x + 0.42));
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
    const c = { x: b.x, y: b.y };
    const ballSpeed = Math.hypot(b.vx, b.vz);
    const ae = Math.abs(en);
    let q = clamp(1 - ae * ae * 0.4 - ae * 0.6, 0, 1);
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
    if (edge) {
      if (s.type !== 'defend' && c.y > 0.9 && chance(0.5)) {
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
    if (s.user && !edge) speed *= this.userBat.power || 1;
    const h = speed * Math.cos(elev);
    b.vx = Math.sin(a) * h;
    b.vz = -Math.cos(a) * h;
    b.vy = speed * Math.sin(elev);
    b.delivery = false; b.bouncedSinceHit = false; b.rolling = false; b.stopped = false; b.bounces = 0;
    if (b.y < 0.1) b.y = 0.1;
    this.contactMade = true;
    this.hitQ = q;
    this.startPlay();
    this.onEvent('hit', { q, user: !!s.user });
  }

  // ================================================================ checks in delivery
  checkPad() {
    if (this.contactMade) return false;
    const b = this.ball;
    const lx = this.striker.pos.x;
    if (b.y < 0.78 && b.x > lx - 0.26 && b.x < lx + 0.22) {
      this.audio.pad();
      const sim = cloneBall(b);
      sim.delivery = false;
      let guard = 0;
      while (sim.z < STUMPS_Z && guard++ < 400) stepBall(sim, STEP);
      const hitting = Math.abs(sim.x) < STUMP_HW + BALL_R && sim.y < STUMP_H + 0.02;
      const fb = b.firstBounce;
      const outsideLeg = fb && fb.x < -(STUMP_HW + BALL_R);
      const inLine = Math.abs(b.x) < STUMP_HW + 0.1 || (b.x > 0 && !this.shot);
      b.vz = -Math.abs(b.vz) * 0.12; b.vx = rand(-1.5, 1.5); b.vy = 1.2; b.delivery = false;
      this.state = 'dead';
      if (hitting && !outsideLeg && inLine && chance(0.92)) {
        this.appeal();
        this.later(0.7, () => this.wicket('lbw', {}));
        this.deadTimer = 99;
      } else {
        if (hitting || inLine) this.appeal(true);
        this.endBallIn(1.6, { runs: 0 });
      }
      return true;
    }
    return false;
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
    const wide = !this.contactMade && ab && (ab.x > WIDE_OFF || ab.x < WIDE_LEG || ab.y > 2.05);
    this.state = 'dead';
    if (wide) {
      this.umpires[0].h.play('umpWide', {}, { force: true });
      this.ui.toast('WIDE', 'info', 1200, '+1 extra');
      this.endBallIn(1.8, { runs: 0, wide: true });
    } else {
      this.endBallIn(1.3, { runs: 0 });
    }
  }

  // ================================================================ fielding
  startPlay() {
    this.state = 'play';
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
    for (const f of this.fielders) {
      if (f.planBlock > this.playT) continue;
      const reach = f.role === 'keeper' ? 1.6 : f.role === 'bowler' ? 1.0 : 1.35;
      const react = f.role === 'keeper' ? 0.08 : f.role === 'bowler' ? 0.45 : 0.3;
      for (let i = 1; i < limit; i++) {
        const s = samples[i];
        if (best && s.t >= best.t) break;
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
    const sp = Math.hypot(b.vx, b.vy, b.vz);
    let prob = 0.93 - Math.max(0, 0.3 - p.slack) * 1.3 - Math.max(0, sp - 22) * 0.03 - (p.s.y > 2.1 ? 0.12 : 0) - (p.s.y < 0.6 ? 0.22 : 0) + (f.role === 'keeper' ? 0.04 : 0) - (f.role === 'bowler' ? 0.12 : 0);
    prob += this.match.userBatting ? this.diff.catchAdj : -this.diff.catchAdj;
    prob = clamp(prob, 0.2, 0.96);
    f.target = null;
    if (chance(prob)) {
      this.holder = f;
      this.audio.glove();
      f.h.play(p.s.y < 0.8 ? 'lowcatch' : 'catch', {}, { force: true });
      f.busy = 0.5;
      this.later(0.45, () => { if (this.holder === f) { f.h.play('celebrate', {}, { force: true }); f.busy = 3; } });
      this.wicket('caught', { fielder: f.info.name, catcher: f });
    } else {
      this.audio.glove();
      this.ui.toast('DROPPED!', 'info', 1300);
      b.vx *= -0.2; b.vz *= -0.2; b.vy = Math.abs(b.vy) * 0.2 + 1.2;
      b.bouncedSinceHit = true;
      f.planBlock = this.playT + 0.7;
      f.h.play('dejected', {}, { force: true });
      f.busy = 0.7;
      this.plan = null;
      this.replanAt = this.playT + 0.08;
    }
  }

  collect(f) {
    const b = this.ball;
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
    const T = Math.max(0.25, d / THROW_SPEED);
    const spot = this.receiveSpot(end, f.pos.x, f.pos.z);
    let toHands = false;
    if (recv) {
      // receiver gets in behind the stumps, facing the thrower, hands up
      const reach = Math.hypot(recv.pos.x - spot.x, recv.pos.z - spot.z) / recv.speed;
      toHands = reach < T + delay;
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
      t: 0, T, delay,
      h: Math.min(7, d * 0.06),
    };
  }

  throwArrived() {
    const th = this.thrown;
    this.thrown = null;
    const end = th.end;
    const running = !this.runnerSafe(end.key) && !this.outcomeDecided;
    if (th.toHands) {
      const r = th.recv;
      this.holder = r;
      this.audio.glove();
      r.target = null;
      r.lookAt(th.thrower.pos.x, th.thrower.pos.z);
      if (running) this.attemptRunout(r, end, th.thrower);
      else {
        r.h.play('catch', {}, { force: true });
        r.busy = 0.4;
        this.ballReturned = true;
      }
      return;
    }
    // aimed straight at the stumps: direct hit or miss
    if (running) {
      const remaining = (1 - this.run.p) * RUN_LEN / RUN_SPEED + Math.max(0, this.run.delay);
      if (chance(clamp(0.25 + remaining * 0.4, 0.25, 0.7))) {
        this.breakStumps(end);
        this.runOut(end, th.thrower);
        return;
      }
      this.ui.sub('Missed the stumps!', 1200);
    }
    // the ball carries on past the stumps; the nearest fielder backs up and collects it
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
    this.pendingRunout = { at: this.playT + 0.22, end, fielder: thrower, fumble: chance(0.15) };
  }

  breakStumps(end) {
    (end.key === 'plus' ? this.stadium.strikerStumps : this.stadium.bowlerStumps).break(1, 0);
    this.audio.stumps();
  }

  runOut(end, fielder) {
    const outActor = end.key === 'plus' ? this.run.toPlus : this.run.toMinus;
    this.wicket('runout', { outActor, fielder: fielder.info.name });
  }

  // ================================================================ running
  callRun() {
    if (this.state !== 'play' || this.outcomeDecided || this.ballReturned) return;
    if (!this.run.active) this.startRun(0.1);
    else if (this.run.queued < 1) { this.run.queued = 1; this.ui.setRunState('go'); }
  }

  startRun(delay = 0.15) {
    const r = this.run;
    r.active = true; r.p = 0; r.delay = delay; r.dive = null; r.finishing = false; r.outActor = null;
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
    return r.p >= (r.dive === key ? 0.92 : 0.97);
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
    r.p = Math.min(1, r.p + (speed * dt) / RUN_LEN);
    const u = r.p;
    const lane = Math.sin(Math.PI * u);
    const A = r.toPlus, B = r.toMinus;
    A.pos.x = lerp(r.fromMinus.x, PLUS_SPOT.x, u) - lane * 1.2;
    A.pos.z = lerp(r.fromMinus.z, PLUS_SPOT.z, u);
    A.facing = 0;
    B.pos.x = lerp(r.fromPlus.x, MINUS_SPOT.x, u) + lane * 1.9;
    B.pos.z = lerp(r.fromPlus.z, MINUS_SPOT.z, u);
    B.facing = Math.PI;
    // automatic dive when the throw is about to arrive and the crease is close
    const threat = r.finishing ? null : this.runoutThreat();
    if (threat && !r.dive && (1 - r.p) * RUN_LEN < 2.6) {
      r.dive = threat;
      const diver = threat === 'plus' ? A : B;
      diver.diving = true;
      diver.h.play('batDive', {}, { force: true, blend: 0.08 });
    }
    for (const a of [A, B]) {
      if (a.diving) continue;
      a.h.runSpeed = speed;
      a.h.play('run', { carry: true });
    }
    if (r.p >= 1) {
      r.active = false;
      for (const a of [A, B]) a.diving = false;
      if (r.finishing) {
        // ball already dead (wicket / boundary): batters just complete the run, no run is added
        r.finishing = false;
        for (const a of [A, B]) {
          a.idleAnim = a === r.outActor ? 'dejected' : 'idle';
          a.h.play(a.idleAnim, {}, { force: true, blend: 0.3 });
          a.busy = 0;
        }
        A.facing = Math.PI; B.facing = 0;
        return;
      }
      r.completed++;
      this.atPlus = A; this.atMinus = B;
      for (const a of [A, B]) { a.h.play('idle'); a.idleAnim = 'idle'; }
      A.facing = Math.PI; B.facing = 0;
      this.ui.sub(`${r.completed} run${r.completed > 1 ? 's' : ''}`, 1000);
      this.ui.setRunState(null);
      if (this.ballReturned || this.outcomeDecided) r.queued = 0;
      if (!r.queued) {
        // carry on a couple of strides past the crease, then turn and walk back
        const settle = (a, spot, dir) => {
          a.moveTo(spot.x - 0.25, spot.z + dir * 1.6, 3.2, 'leanBat');
          a.onArrive = () => { a.moveTo(spot.x, spot.z - dir * 0.15, 1.3, 'leanBat'); a.faceOnArrive = { x: 0, z: 0 }; };
        };
        settle(A, PLUS_SPOT, 1);
        settle(B, MINUS_SPOT, -1);
      }
      else if (r.queued > 0) { r.queued--; this.startRun(0.2); }
      else if (this.aiBats) this.aiRunDecision(0.1);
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
    this.finishRunners(null);
    if (!this.run.active) for (const a of this.batters) a.h.play('idle');
    const big = n === 6;
    this.ui.toast(big ? 'SIX!' : 'FOUR!', big ? 'six' : 'four', 2200, big ? `${Math.round(Math.hypot(this.ball.x, this.ball.z - CONTACT_Z))}m · ${this.striker.info.name}` : this.striker.info.name);
    this.audio.cheer(big ? 1 : 0.8, 3.5);
    this.stadium.celebrate(big ? 1 : 0.7, 3.5);
    this.umpires[0].h.play(big ? 'umpSix' : 'umpFour', {}, { force: true });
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
    this.umpires[0].h.play('umpOut', {}, { force: true });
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
    this.replayInfo = { kind, t: this.recorder.time - (kind === 'lbw' ? 0.7 : 0), z: endZ };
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
    const ev = m.recordBall({ runs: o.runs || 0, wide: !!o.wide, wicket: o.wicket || null, boundary: o.boundary || 0, ranRuns: o.ranRuns || 0 });
    if (this.stats) this.stats.push({ shot: this.shot ? this.shot.type : 'none', contact: this.contactMade, q: this.contactMade ? +(this.hitQ || 0).toFixed(2) : null, len: this.lengthCat, plan: this.plan ? this.plan.kind : null, catcher: this.plan && this.plan.f ? this.plan.f.role : null, runs: o.runs || 0, wide: !!o.wide, w: o.wicket ? o.wicket.kind : null, userBat: m.userBatting });
    this.ui.updateHud(m);
    let milestone = false;
    for (const [i, before] of pre) {
      const after = m.inn.batters[i].runs;
      const hit = [100, 50].find((n) => before < n && after >= n);
      if (hit && !m.inn.batters[i].out) {
        this.milestoneIdx = i;
        milestone = true;
        this.ui.toast(hit === 100 ? 'HUNDRED!' : 'FIFTY!', 'six', 2200, `${m.inn.batters[i].name} · ${after} off ${m.inn.batters[i].balls}`);
        this.audio.cheer(0.9, 3);
        this.stadium.celebrate(0.8, 3);
      }
    }
    if (ev.inningsOver) {
      this.state = 'over';
      this.input.enabled = { bat: false, bowl: false };
      this.ui.setControls(null);
      this.ui.toast(ev.matchOver ? 'MATCH OVER' : 'INNINGS OVER', 'info', 2000);
      this.later(2.1, () => (ev.matchOver ? this.onMatchOver() : this.onInningsOver()));
      return;
    }
    if (ev.overComplete && !milestone) {
      const b = m.bowlerInfo;
      this.ui.toast('END OF OVER', 'info', 1500, `${m.bowlingTeam.code}: ${b.name} to bowl`);
    } else if (ev.newBatter) {
      this.ui.sub(`New batter: ${ev.newBatter}`, 1800);
    }
    this.newBall();
  }

  // ================================================================ replay
  startReplay() {
    const info = this.replayInfo;
    this.state = 'replay';
    this.replayStart = Math.max(this.recorder.startTime, this.releaseRecT - 0.45);
    this.replayEnd = Math.min(this.recorder.endTime, info.t + (info.kind === 'six' ? 2.2 : 1.4));
    this.replayT = this.replayStart;
    this.trail.visible = false;
    this.spot.material.opacity = 0;
    this.stadium.freezeStumps = true;
    this.ui.showReplay(true);
    this.ui.setControls(null);
    const ballFn = () => this.ballMesh.position;
    this.rig.setReplay(info.kind, ballFn, info.z);
  }

  updateReplay(dt) {
    this.replayT += dt * 0.42;
    this.recorder.apply(this.replayT);
    // the recorded scale was chosen for the live broadcast camera; resize for the replay camera
    const camD = this.camera.position.distanceTo(this.ballMesh.position);
    this.ballMesh.scale.setScalar(clamp(camD * 0.022 * (this.camera.fov / 30), 1, 3.2));
    if (this.replayT >= this.replayEnd) this.endReplay();
  }

  endReplay() {
    if (this.state !== 'replay') return;
    this.ui.showReplay(false);
    this.trail.visible = true;
    for (const act of this.actors) act.h.root.rotation.set(0, act.yaw, 0);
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
    if (this.timers.length) {
      const due = [];
      this.timers = this.timers.filter((tm) => ((tm.t -= dt) > 0 ? true : (due.push(tm), false)));
      for (const tm of due) tm.fn();
      if (!this.match) return;
    }
    switch (this.state) {
      case 'prep':
        this.timer += dt;
        if (this.timer >= (this.prepTime || 1.3)) this.startRunup();
        break;
      case 'aim': {
        const k = this.input.getAimKeys();
        if (k.x || k.y) { this.aim.x -= k.x * dt * 1.4; this.aim.z += k.y * dt * 6; this.clampAim(); }
        break;
      }
      case 'runup':
        this.updateRunup(dt);
        break;
      case 'delivery':
        // gentle slow-motion on the delivery so human timing is fair on a screen
        this.updateDelivery(this.match.userBatting && !this.autoplay ? dt * this.diff.slow : dt);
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
    }
    for (const a of this.actors) a.update(dt);
    this.syncBall(dt);
    if (this.trace && (this.state === 'play' || this.state === 'dead') && this.trace.length < 400) {
      const f = (this.plan && this.plan.f) || this.holder || (this.thrown && this.thrown.thrower);
      if (f) {
        const sp = f._lp ? Math.hypot(f.pos.x - f._lp.x, f.pos.z - f._lp.z) / dt : 0;
        f._lp = { x: f.pos.x, z: f.pos.z };
        this.trace.push([+this.playT.toFixed(3), this.plan ? this.plan.kind : '-', f.h.animName, +sp.toFixed(2),
          +Math.hypot(this.ball.x - f.pos.x, this.ball.z - f.pos.z).toFixed(2), this.holder === f ? 'H' : '', this.holdTimer != null ? +this.holdTimer.toFixed(2) : '',
          this.thrown ? +this.thrown.delay.toFixed(2) : '', f.target ? 'T' : '', f.busy > 0 ? +f.busy.toFixed(2) : '']);
      }
    }
    if (this.state === 'delivery' || this.state === 'play' || this.state === 'dead' || (this.state === 'runup' && this.timer > this.runupDur - 0.8)) {
      this.recorder.record(dt);
    }
  }

  stepFree(dt) {
    let acc = dt;
    const b = this.ball;
    while (acc > 1e-6) {
      const h = Math.min(STEP, acc);
      acc -= h;
      const pb = b.bounces;
      const vy = b.vy;
      stepBall(b, h);
      if (b.bounces > pb && -vy > 3) this.audio.bounce(Math.min(3, -vy / 4));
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
        this.atBat = { x: b.x, y: b.y };
        if (this.tryContact()) return;
      }
      if (!this.flags.pad && b.z >= PAD_Z) { this.flags.pad = true; if (this.checkPad()) return; }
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
      if (!this.run.active && !this.ballReturned && !this.outcomeDecided) this.startRun(0);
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

    if (!this.outcomeDecided) {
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
      // home in on the receiver's hands so the ball arrives exactly in the gloves
      const hand = th.recv.h.handWorld('R');
      th.to.lerp(hand, Math.min(1, dt * 12));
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
      const hp = this.bowler.h.handWorld('R');
      b.x = hp.x; b.y = hp.y; b.z = hp.z;
    } else if (this.holder) {
      const hp = this.holder.h.handWorld('R');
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
    this.ballShadow.position.set(b.x, 0.012, b.z);
    const sc = clamp(1 - b.y / 12, 0.3, 1);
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

    if (this.marker.visible) {
      this.marker.position.set(this.aim.x, 0.014, this.aim.z);
      const s = 1 + Math.sin(performance.now() / 180) * 0.08;
      this.marker.scale.setScalar(s);
    }
    if (this.spotT > 0) {
      this.spotT -= dt;
      this.spot.material.opacity = clamp(this.spotT / 0.7, 0, 1) * 0.85;
    } else this.spot.material.opacity = 0;
  }
}
