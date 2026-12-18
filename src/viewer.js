// Dev-only character viewer (viewer.html): every kit variant and pose side by side, plus an
// animation player for any clip and scripted run-ups. Uses the game's own Humanoid, so what you
// see here is exactly what the game draws. Not part of the production build.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Humanoid, CLIP_NAMES, BALL_IN_HAND } from './humanoid.js';
import { TEAMS } from './teams.js';
import { Stumps } from './stadium.js';
import { makePitchTexture } from './textures.js';
import { STUMPS_Z } from './constants.js';

const $ = (id) => document.getElementById(id);
const surname = (n) => (n || '').split('. ').pop();

// ------------------------------------------------------------------ scene
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
scene.background = new THREE.Color('#8fb8de');
scene.fog = new THREE.Fog('#8fb8de', 60, 140);
const camera = new THREE.PerspectiveCamera(35, 1, 0.05, 400);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.12;
// never under the ground: no orbiting below the horizon, and the pivot stays above the turf
controls.maxPolarAngle = Math.PI / 2 - 0.04;
controls.minDistance = 0.25;
controls.addEventListener('change', () => {
  if (controls.target.y < 0.05) controls.target.y = 0.05;
  if (camera.position.y < 0.08) camera.position.y = 0.08;
});

scene.add(new THREE.HemisphereLight('#dfefff', '#4a6a3a', 1.1));
const sun = new THREE.DirectionalLight('#fff6e6', 2.2);
sun.position.set(14, 22, 18);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 80 });
scene.add(sun, sun.target);

// grass, a pitch strip and crease lines for scale
const grass = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), new THREE.MeshStandardMaterial({ color: '#4f8f3a', roughness: 0.95 }));
grass.rotation.x = -Math.PI / 2;
grass.receiveShadow = true;
scene.add(grass);
// the square laid out as in the game: pitch along z, striker's stumps at +z, bowler's end at -z
const pitch = new THREE.Mesh(new THREE.PlaneGeometry(3.05, 24), new THREE.MeshStandardMaterial({ map: makePitchTexture(), roughness: 0.9 }));
pitch.rotation.x = -Math.PI / 2;
pitch.position.y = 0.004;
pitch.receiveShadow = true;
scene.add(pitch);
const wickets = [new Stumps(scene, STUMPS_Z), new Stumps(scene, -STUMPS_Z)];

// where each kind of character stands (game coordinates): [x, z, yaw]; the character's own frame has
// its chest (or, for a batter, the bat side) towards +z
const STAGES = {
  batter: [-0.32, 9.3, Math.PI / 2], // at the crease, side-on, facing up the pitch
  batterRun: [-0.6, 0, Math.PI], // running between the wickets, up the pitch
  batterDive: [-0.6, -8.4, Math.PI], // running in and diving for the bowler's end crease
  keeper: [0.12, 13.6, Math.PI],
  bowler: [0.3, -9.9, 0], // run-ups come in along +z to the delivery stride
  fielder: [9, 1.5, -Math.PI / 2], // cover point, facing the pitch
  umpire: [-0.12, -12.3, 0], // behind the bowler's stumps
};
const stage = new THREE.Group();
scene.add(stage);
function setStage(kind) {
  const [x, z, yaw] = STAGES[kind];
  stage.position.set(x, 0, z);
  stage.rotation.set(0, yaw, 0);
  stage.updateMatrixWorld(true);
}
const stageOf = (preset, seqKind) => {
  if (seqKind === 'runbat') return 'batterRun';
  if (seqKind === 'dive') return 'batterDive';
  const r = ROLE_OF[preset];
  return r === 'batterNoBat' ? 'batter' : STAGES[r] ? r : 'fielder';
};
// the gallery stands on the outfield, clear of the pitch
const galleryGroup = new THREE.Group();
galleryGroup.position.set(24, 0, 4);
galleryGroup.updateMatrixWorld(true);
scene.add(galleryGroup);

const ballGeo = new THREE.SphereGeometry(0.036, 16, 12);
const ballMat = new THREE.MeshStandardMaterial({ color: '#b3121f', roughness: 0.45 });
function giveBall(h, on) {
  if (h.ballMesh) { h.ballMesh.removeFromParent(); h.ballMesh = null; }
  if (!on) return;
  const b = new THREE.Mesh(ballGeo, ballMat);
  b.castShadow = true;
  b.position.copy(BALL_IN_HAND); // in the right palm, cradled by the fingers
  h.j.handR.add(b);
  h.ballMesh = b;
}

// ------------------------------------------------------------------ characters
let teamIdx = 0;
const team = () => TEAMS[teamIdx];
const opp = () => TEAMS[(teamIdx + 1) % TEAMS.length];
const PRESETS = {
  batter: { label: 'Batter (helmet, gloves, bat)', make: (p, t) => batterOpts(p, t, {}) },
  batterNoGloves: { label: 'Batter · no gloves', make: (p, t) => batterOpts(p, t, { gloves: false }) },
  batterCap: { label: 'Batter · cap, no helmet', make: (p, t) => batterOpts(p, t, { head: 'cap' }) },
  batterBare: { label: 'Batter · no helmet, no gloves', make: (p, t) => batterOpts(p, t, { head: 'none', gloves: false }) },
  batterNoBat: { label: 'Batter · no bat', make: (p, t) => batterOpts(p, t, { bat: false }) },
  keeper: { label: 'Wicket-keeper', make: (p, t) => fielderOpts(p, t, true) },
  bowler: { label: 'Bowler', make: (p, t) => fielderOpts(p, t, false) },
  fielder: { label: 'Fielder', make: (p, t) => fielderOpts(p, t, false) },
  umpire: { label: 'Umpire', make: () => umpireOpts(0) },
  umpire2: { label: 'Umpire (second)', make: () => umpireOpts(1) },
};
function batterOpts(p, t, over) {
  return { shirt: t.primary, secondary: t.secondary, trousers: t.trousers, skin: p.skin, head: 'helmet', gearColor: t.trousers,
    pads: true, gloves: true, bat: true, name: surname(p.name), number: p.look.number, look: p.look, ...over };
}
function fielderOpts(p, t, keeper) {
  return { shirt: t.primary, secondary: t.secondary, trousers: t.trousers, skin: p.skin, head: keeper ? 'helmet' : p.look.head,
    gearColor: keeper ? '#1b1b1b' : t.trousers, keeper, pads: keeper, name: surname(p.name), number: p.look.number, look: p.look };
}
function umpireOpts(i) {
  const [skin, hair] = [['#a8714a', 'short'], ['#e0ac7e', 'bald']][i];
  return { shirt: '#f1f1ee', plainShirt: true, trousers: '#2b2f38', skin, head: 'hat', hatColor: '#f5f2e6', umpire: true, longSleeve: true,
    look: { hair, hairColor: '#3a3a3a', height: 1.02, width: 1.1 } };
}
/** a player of the right kind from the team: keepers are keepers, bowlers bowl */
function playersFor(preset, t) {
  const ps = t.players;
  if (preset === 'keeper') return ps.filter((p) => p.keeper);
  if (preset === 'bowler') return ps.filter((p) => p.bowl);
  if (preset === 'fielder') return ps.filter((p) => !p.keeper);
  return ps;
}
function pickPlayer(preset, t, n = 0) {
  const list = playersFor(preset, t);
  return list.length ? list[n % list.length] : t.players[0];
}
// the gallery dresses the fielding side in the other team's kit for contrast; the player uses the chosen team
function makeHuman(preset, n = 0, sameTeam = false) {
  const def = PRESETS[preset];
  const fielding = preset === 'keeper' || preset === 'bowler' || preset === 'fielder';
  const t = fielding && !sameTeam ? opp() : team();
  const h = new Humanoid(def.make(pickPlayer(preset, t, n), t));
  h.root.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  (sameTeam ? stage : galleryGroup).add(h.root);
  return h;
}

// ------------------------------------------------------------------ gallery
const G = (preset, clip, label, o = {}) => ({ preset, clip, label, ...o });
const CATS = [
  { id: 'batter', name: 'Batters', items: [
    G('batter', 'idle', 'Standing · helmet, gloves, bat'),
    G('batter', 'stance', 'Batting stance', { hold: 0.5 }),
    G('batter', 'stanceLift', 'Trigger / backlift'),
    G('batterNoGloves', 'idle', 'No gloves'),
    G('batterCap', 'idle', 'Cap, no helmet'),
    G('batterBare', 'idle', 'No helmet, no gloves'),
    G('batterNoBat', 'idle', 'No bat'),
    G('batter', 'leanBat', 'Leaning on the bat'),
    G('batter', 'raiseBat', 'Raising the bat'),
    G('batter', 'gloves', 'Adjusting gloves'),
    G('batter', 'dejected', 'Dejected'),
    G('batter', 'hurt', 'Hit by the ball'),
  ] },
  { id: 'shots', name: 'Batting shots (contact frame)', items: [
    G('batter', 'drive', 'Straight drive', { params: { a: 0 }, hold: 0.2 }),
    G('batter', 'coverDrive', 'Cover drive', { params: { a: 0.7 }, hold: 0.2 }),
    G('batter', 'drive', 'Lofted drive', { params: { a: 0.1, loft: true }, hold: 0.4 }),
    G('batter', 'flick', 'Flick', { params: { a: -0.7 }, hold: 0.2 }),
    G('batter', 'defend', 'Forward defence', { params: { a: 0 }, hold: 0.25 }),
    G('batter', 'pull', 'Pull', { params: { a: -1.4 }, hold: 0.2 }),
    G('batter', 'pull', 'Hook (high pull)', { params: { a: -1.6, high: true }, hold: 0.2 }),
    G('batter', 'cut', 'Cut', { params: { a: 1.4 }, hold: 0.2 }),
    G('batter', 'upperCut', 'Upper cut', { params: { a: 1.8 }, hold: 0.2 }),
    G('batter', 'sweep', 'Sweep', { params: { a: -1.6 }, hold: 0.2 }),
    G('batter', 'scoop', 'Scoop', { params: { a: 3 }, hold: 0.2 }),
    G('batter', 'leave', 'Leave', { hold: 0.4 }),
    G('batter', 'batDive', 'Diving for the crease', { hold: 0.5 }),
  ] },
  { id: 'keeper', name: 'Wicket-keeper', items: [
    G('keeper', 'keepWait', 'Between balls (hands on knees)'),
    G('keeper', 'keep', 'Crouched'),
    G('keeper', 'keepRise', 'Rising to take it', { ball: true, hold: 0.25 }),
    G('keeper', 'catch', 'Taking the ball', { ball: true }),
    G('keeper', 'ready', 'Ready'),
    G('keeper', 'dive', 'Diving', { params: { side: 1 }, hold: 0.5, ball: true }),
    G('keeper', 'whip', 'Whipping the bails off', { ball: true, hold: 0.22 }),
    G('keeper', 'appeal', 'Appeal'),
    G('keeper', 'celebrate', 'Celebrating'),
  ] },
  { id: 'bowler', name: 'Bowlers', items: [
    G('bowler', 'idle', 'Standing'),
    G('bowler', 'idle', 'Ball in hand', { ball: true }),
    G('bowler', 'spinGather', 'Spinner, ball cradled', { ball: true }),
    G('bowler', 'bowl', 'Pace: load-up', { ball: true, hold: 0.3 }),
    G('bowler', 'bowl', 'Pace: release', { hold: 0.5 }),
    G('bowler', 'bowl', 'Pace: follow-through', { hold: 0.8 }),
    G('bowler', 'bowlSpin', 'Spin: load-up', { ball: true, hold: 0.35 }),
    G('bowler', 'bowlSpin', 'Spin: release', { hold: 0.55 }),
    G('bowler', 'appeal', 'Appeal'),
    G('bowler', 'fistPump', 'Fist pump'),
    G('bowler', 'dejected', 'Dejected'),
  ] },
  { id: 'fielder', name: 'Fielders', items: [
    G('fielder', 'idle', 'Standing'),
    G('fielder', 'ready', 'Walking in / ready'),
    G('fielder', 'catch', 'Catch (chest high)', { ball: true }),
    G('fielder', 'lowcatch', 'Catch (low)', { ball: true }),
    G('fielder', 'pickup', 'Picking up', { ball: true, hold: 0.25 }),
    G('fielder', 'throw', 'Overarm throw', { ball: true, hold: 0.18 }),
    G('fielder', 'throwUnder', 'Underarm flick', { ball: true, hold: 0.2 }),
    G('fielder', 'dive', 'Diving stop', { params: { side: -1 }, hold: 0.5 }),
    G('fielder', 'diveRise', 'Getting up', { ball: true, hold: 0.2 }),
    G('fielder', 'run', 'Sprinting', { runSpeed: 7 }),
    G('fielder', 'clap', 'Clapping'),
    G('fielder', 'celebrate', 'Celebrating'),
  ] },
  { id: 'umpire', name: 'Umpires', items: [
    G('umpire', 'idle', 'Standing'),
    G('umpire2', 'idle', 'Second umpire'),
    G('umpire', 'umpOut', 'Out'),
    G('umpire', 'umpFour', 'Four'),
    G('umpire', 'umpSix', 'Six'),
    G('umpire', 'umpWide', 'Wide'),
    G('umpire', 'umpTV', 'Third umpire (TV)', { hold: 1.2 }),
    G('umpire', 'shakeHead', 'Not out'),
    G('umpire', 'check', 'Checking (physio)'),
  ] },
];
let showCat = new URLSearchParams(location.search).get('cat') || 'batter'; // one category at a time, or 'all'
const SPACING = 1.6, PER_ROW = 6, SUBROW = 2.6, CAT_GAP = 3.4;
let figures = [];
const labelsEl = $('labels');
let catLabels = [];
let galleryDepth = 0;

function clearGallery() {
  for (const f of figures) { f.h.dispose(); f.label.remove(); }
  for (const c of catLabels) c.el.remove();
  figures = []; catLabels = [];
}
function buildGallery() {
  clearGallery();
  // each category: rows of up to seven, the row behind staggered by half a place so nobody hides
  let z = 0;
  for (const cat of CATS) {
    if (showCat !== 'all' && showCat !== cat.id) continue;
    const rows = Math.ceil(cat.items.length / PER_ROW);
    if (showCat === 'all') {
      const ce = document.createElement('div');
      ce.className = 'lbl cat'; ce.textContent = cat.name; labelsEl.appendChild(ce);
      catLabels.push({ el: ce, pos: galleryGroup.localToWorld(new THREE.Vector3(0, 0, z + 1.1)) });
    }
    cat.items.forEach((it, i) => {
      const r = Math.floor(i / PER_ROW), c = i % PER_ROW;
      const n = Math.min(PER_ROW, cat.items.length - r * PER_ROW);
      const h = makeHuman(it.preset, i);
      h.root.position.set((c - (n - 1) / 2) * SPACING + (r % 2) * SPACING * 0.5, 0, z - r * SUBROW);
      giveBall(h, !!it.ball);
      if (it.runSpeed) h.runSpeed = it.runSpeed;
      h.play(it.clip, it.params || {}, { force: true, blend: 0 });
      const el = document.createElement('div');
      el.className = 'lbl'; el.textContent = it.label; labelsEl.appendChild(el);
      figures.push({ h, it, label: el, wait: 0 });
    });
    z -= rows * SUBROW + CAT_GAP;
  }
  galleryDepth = -z - CAT_GAP;
  applyStill();
}
function applyStill() {
  const anim = $('g-animate').checked;
  for (const f of figures) {
    const a = f.h.anim;
    if (!anim) { a.t = f.it.hold ?? 0; a.speed = 0; f.h.update(0); } else { a.speed = 1; }
  }
}
function updateGallery(dt) {
  const anim = $('g-animate').checked;
  for (const f of figures) {
    const a = f.h.anim;
    if (anim && !a.loop && a.t >= a.dur) {
      f.wait += dt;
      if (f.wait > 0.9) { f.wait = 0; f.h.play(f.it.clip, f.it.params || {}, { force: true, blend: 0.2 }); }
    }
    f.h.update(anim ? dt : 0);
  }
}

// ------------------------------------------------------------------ animation player
let mode = 'gallery';
let ph = null, pPreset = 'batter', pWho = 0, playing = true, looping = true, speed = 1;
let seq = null; // scripted run-ups
const trailN = 90, trailPos = new Float32Array(trailN * 3);
const trail = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#ffd23f' }));
trail.geometry.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
trail.frustumCulled = false;
scene.add(trail);
let trailCount = 0;

function buildPlayer() {
  if (ph) ph.dispose();
  setStage(stageOf(pPreset));
  ph = makeHuman(pPreset, pWho, true);
  ph.root.position.set(0, 0, 0);
  giveBall(ph, $('p-ball').checked);
  playClip(true);
}
function clipParams() {
  let p = {};
  try { p = JSON.parse($('p-params').value || '{}'); } catch { /* keep {} */ }
  if (p.a === undefined) p.a = +$('p-angle').value;
  return p;
}
function playClip(reset = false) {
  if (!ph) return;
  seq = null;
  setStage(stageOf(pPreset));
  ph.root.position.set(0, 0, 0);
  ph.root.rotation.set(0, 0, 0);
  const clip = $('p-clip').value;
  if (clip === 'run' || clip === 'walkOff') ph.runSpeed = clip === 'run' ? 6 : 1.6;
  ph.play(clip, clipParams(), { force: true, blend: reset ? 0 : 0.15 });
  trailCount = 0;
  syncButtons();
}
function syncButtons() {
  $('p-play').textContent = playing ? 'Pause' : 'Play';
  $('p-loop').classList.toggle('on', looping);
}

// scripted sequences ---------------------------------------------------
const SPIN_STYLES = [
  { len: 6.5, dur: 2.0, x0: 1.3, curve: 0, hop: 0.08, prog: (t) => Math.pow(t, 1.3) },
  { len: 7.5, dur: 2.15, x0: 3.4, curve: 1, hop: 0.1, prog: (t) => Math.pow(t, 1.15) },
  { len: 6.0, dur: 1.9, x0: 0.85, curve: 0, hop: 0.2, prog: (t) => t },
  { len: 4.0, dur: 2.05, x0: 0.95, curve: 0, hop: 0.03, pause: [0.66, 0.86], prog: (t) => (t < 0.66 ? (t / 0.66) * 0.9 : t < 0.86 ? 0.9 : 0.9 + ((t - 0.86) / 0.14) * 0.1) },
];
function startSeq(kind) {
  const want = SEQ_ROLE[kind];
  const fits = want === 'fielder' ? ['fielder', 'keeper'].includes(pPreset) : want === 'batter' ? String(ROLE_OF[pPreset]).startsWith('batter') : pPreset === want;
  if (!fits || !ph) { pPreset = want; pWho = 0; $('p-preset').value = pPreset; fillWho(); fillRole(); buildPlayer(); }
  seq = { kind, t: 0, phase: '' };
  setStage(stageOf(pPreset, kind));
  ph.root.position.set(0, 0, 0);
  ph.root.rotation.set(0, 0, 0);
  lastRoot = null;
  trailCount = 0;
  const ball = kind === 'pace' || kind.startsWith('spin');
  $('p-ball').checked = ball;
  giveBall(ph, ball);
}
function seqPlay(name, params = {}, blend = 0.15) {
  if (seq.phase === name) return;
  seq.phase = name;
  ph.play(name, params, { force: true, blend });
}
function updateSeq(dt) {
  const s = seq, h = ph, root = h.root;
  s.t += dt;
  const t = s.t;
  if (s.kind === 'pace') {
    // as in the game: the bound starts 0.25 s before the end of the run-up, release 0.42 s after it,
    // then the bowler runs on a few strides, slowing
    const L = 13, rd = 2.1, lead = 0.25;
    if (t < rd) {
      root.position.set(0.3 - 0.3 * (t / rd), 0, -L + L * (t / rd)); h.runSpeed = L / rd;
      seqPlay(t < rd - lead ? 'run' : 'bowl', {}, t < rd - lead ? 0.2 : 0.08);
    } else {
      const t2 = t - rd;
      if (t2 < 0.42) root.position.z = (t2 / 0.45) * 1.35;
      else if (t2 < 1.0) root.position.z = 1.26 + (t2 - 0.42) * 5.2 * (1 - (t2 - 0.42) * 0.45);
      else { root.position.z += dt * 2.4 * Math.max(0, 1 - (t2 - 1.0) / 1.2); if (t2 > 1.2) { h.runSpeed = 2.4; seqPlay('run', {}, 0.25); } }
      if (h.ballMesh && t2 > 0.42) h.ballMesh.visible = false;
      if (t2 > 2.6) startSeq('pace');
    }
  } else if (s.kind.startsWith('spin')) {
    const ss = SPIN_STYLES[+s.kind.slice(4)], u = t / ss.dur;
    if (u < 1) {
      const d = ss.prog(u), px = root.position.x, pz = root.position.z;
      root.position.z = -ss.len + ss.len * d;
      root.position.x = ss.curve ? ss.x0 * (1 - d) * (1 - d) : ss.x0 * (1 - d);
      const sp = dt > 0 ? Math.hypot(root.position.x - px, root.position.z - pz) / dt : 0;
      if (ss.pause && u >= ss.pause[0] && u < ss.pause[1]) seqPlay('spinGather', {}, 0.18);
      else if (sp > 0.2) {
        root.rotation.y = Math.atan2(root.position.x - px, root.position.z - pz);
        h.runSpeed = sp;
        seqPlay('run', { spin: +s.kind.slice(4) }, 0.2);
      }
    } else {
      const t2 = t - ss.dur;
      root.rotation.y = 0;
      seqPlay('bowlSpin', { hop: ss.hop }, 0.1);
      root.position.z = Math.min(0.6, (t2 / 0.5) * 0.6);
      if (h.ballMesh && t2 > 0.5) h.ballMesh.visible = false;
      if (t2 > 2.2) startSeq(s.kind);
    }
  } else if (s.kind === 'runbat' || s.kind === 'runfield') {
    const v = s.kind === 'runbat' ? 6.2 : 7.4, L = 17.7;
    h.runSpeed = v;
    seqPlay('run', { carry: s.kind === 'runbat' }, 0.2);
    root.position.z = -L / 2 + ((t * v) % L);
  } else if (s.kind === 'dive') {
    const v = 6.2, L = 9;
    if (t * v < L - 2.6) { h.runSpeed = v; seqPlay('run', { carry: true }, 0.2); root.position.z = -L + t * v; } else {
      seqPlay('batDive', {}, 0.08);
      const td = t - (L - 2.6) / v;
      // carries on at running speed into the slide, then eases to a stop
      const slide = td < 0.42 ? td * v : 0.42 * v + 0.75 * (1 - Math.pow(1 - Math.min(1, (td - 0.42) / 0.5), 2));
      root.position.z = -2.6 + slide;
      if (td > 3.8) startSeq('dive');
    }
  }
}

function updatePlayer(dt) {
  if (!ph) return;
  if (seq) {
    if (playing) updateSeq(dt * speed);
    ph.update(playing ? dt * speed : 0);
  } else {
    const a = ph.anim;
    if (playing) {
      a.speed = speed;
      ph.update(dt);
      if (!a.loop && a.t >= a.dur && looping) {
        ph.play($('p-clip').value, clipParams(), { force: true, blend: 0 });
        trailCount = 0;
      }
    } else { a.speed = 0; ph.update(0); }
    $('p-time').value = a.dur ? (a.loop ? (a.t % a.dur) : a.t) / a.dur : 0;
  }
  const a = ph.anim;
  $('p-time-v').textContent = (a.loop ? a.t % a.dur : a.t).toFixed(2);
  // bat path
  const showTrail = $('p-trail').checked && ph.bat;
  trail.visible = !!showTrail;
  if (showTrail && playing) {
    const p = ph.sweetWorld();
    if (trailCount < trailN) trailCount++;
    trailPos.copyWithin(3, 0, (trailN - 1) * 3);
    trailPos[0] = p.x; trailPos[1] = p.y; trailPos[2] = p.z;
    trail.geometry.setDrawRange(0, trailCount);
    trail.geometry.attributes.position.needsUpdate = true;
  }
  // follow: carry the camera along with the character's movement, keeping the framing you chose
  const rp = ph.root.getWorldPosition(new THREE.Vector3());
  if (lastRoot && $('p-follow').checked) {
    const d = new THREE.Vector3(rp.x - lastRoot.x, 0, rp.z - lastRoot.z);
    if (d.lengthSq() < 25) { controls.target.add(d); camera.position.add(d); } // (a sequence restarting jumps back: don't follow that)
    else camPreset(lastCam);
  }
  lastRoot = rp.clone();
}

// ------------------------------------------------------------------ camera presets
function camTo(pos, look) { camera.position.copy(pos); controls.target.copy(look); controls.update(); }
let lastRoot = null, lastCam = 'front';
function camPreset(k) {
  lastCam = k;
  // offsets in the character's stage frame (front = +z), turned into the world
  const p = ph ? ph.root.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3();
  const q = stage.getWorldQuaternion(new THREE.Quaternion());
  const at = (x, y, z) => new THREE.Vector3(x, 0, z).applyQuaternion(q).add(p).setY(y);
  const L = new THREE.Vector3(p.x, 1.0, p.z);
  if (k === 'front') camTo(at(0, 1.35, 4.4), L);
  if (k === 'back') camTo(at(0, 1.5, -4.4), L);
  if (k === 'side') camTo(at(-4.4, 1.35, 0), L);
  if (k === 'bowler') camTo(at(5.2, 1.5, 0.4), L);
  if (k === 'top') camTo(at(0.01, 6.5, 0.01), new THREE.Vector3(p.x, 0, p.z));
  if ((k === 'face' || k === 'face34') && ph) {
    ph.update(0);
    const hp = ph.j.neck.localToWorld(new THREE.Vector3(0, 0.13, 0.02));
    const d = k === 'face' ? new THREE.Vector3(0, 0.02, 0.62) : new THREE.Vector3(0.42, 0.04, 0.45);
    camTo(hp.clone().add(d.applyQuaternion(ph.root.getWorldQuaternion(new THREE.Quaternion()))), hp);
  }
  if (k === 'hands' && ph) {
    ph.update(0); // make sure the current pose is applied before finding the hands
    const hp = ph.handWorld('L').add(ph.handWorld('R')).multiplyScalar(0.5);
    const q = stage.getWorldQuaternion(new THREE.Quaternion());
    camTo(hp.clone().add(new THREE.Vector3(0.25, 0.25, 0.75).applyQuaternion(q)), hp);
  }
}
function galleryCam() {
  const d = galleryDepth;
  // a little to the right of centre: the control panel covers the left of the screen
  const g = (x, y, z) => galleryGroup.localToWorld(new THREE.Vector3(x, y, z));
  if (showCat === 'all') camTo(g(0, 9 + d * 0.25, 12 + d * 0.3), g(0, 0.6, -d / 2));
  else camTo(g(0, 4.2, 14.5), g(0, 0.75, -d / 2 + 0.4));
}

// ------------------------------------------------------------------ UI wiring
function setMode(m) {
  mode = m;
  $('tab-gallery').classList.toggle('on', m === 'gallery');
  $('tab-player').classList.toggle('on', m === 'player');
  $('gallery-ui').classList.toggle('hidden', m !== 'gallery');
  $('player-ui').classList.toggle('hidden', m !== 'player');
  if (m === 'gallery') {
    if (ph) { ph.dispose(); ph = null; }
    trail.visible = false;
    buildGallery(); galleryCam();
  } else {
    clearGallery();
    buildPlayer(); camPreset('front');
  }
}
$('tab-gallery').onclick = () => setMode('gallery');
$('tab-player').onclick = () => setMode('player');

// gallery controls
$('cats').innerHTML = [...CATS.map((c) => [c.id, c.name.split(' (')[0]]), ['all', 'Everything']]
  .map(([id, n]) => `<button class="btn${id === showCat ? ' on' : ''}" data-cat="${id}">${n}</button>`).join('');
$('cats').querySelectorAll('button').forEach((b) => {
  b.onclick = () => {
    showCat = b.dataset.cat;
    $('cats').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    buildGallery(); galleryCam();
  };
});
$('g-animate').onchange = applyStill;
$('g-labels').onchange = () => labelsEl.classList.toggle('hidden', !$('g-labels').checked);
for (const id of ['g-team', 'p-team']) {
  $(id).innerHTML = TEAMS.map((t, i) => `<option value="${i}">${t.name}</option>`).join('');
  $(id).onchange = () => { teamIdx = +$(id).value; $('g-team').value = $('p-team').value = teamIdx; if (mode === 'gallery') buildGallery(); else { fillWho(); buildPlayer(); } };
}

// player controls
$('p-preset').innerHTML = Object.entries(PRESETS).map(([k, d]) => `<option value="${k}">${d.label}</option>`).join('');
function fillWho() {
  const ps = playersFor(pPreset, team());
  const ump = ROLE_OF[pPreset] === 'umpire';
  $('row-who').classList.toggle('hidden', ump); // the two umpires are fixed characters
  $('row-team').classList.toggle('hidden', ump);
  $('p-who').innerHTML = ps.map((p, i) => `<option value="${i}">${p.name}${p.keeper ? ' (wk)' : p.bowl ? ` (${p.bowl.type})` : ''}</option>`).join('');
  $('p-who').value = pWho;
}
$('p-preset').onchange = () => { pPreset = $('p-preset').value; pWho = 0; fillWho(); fillRole(); buildPlayer(); };
$('p-who').onchange = () => { pWho = +$('p-who').value; buildPlayer(); };
$('p-ball').onchange = () => giveBall(ph, $('p-ball').checked);
// ---- what each kind of character can do: the player only offers that role's clips and sequences
const ROLE_OF = { batter: 'batter', batterNoGloves: 'batter', batterCap: 'batter', batterBare: 'batter', batterNoBat: 'batterNoBat',
  keeper: 'keeper', bowler: 'bowler', fielder: 'fielder', umpire: 'umpire', umpire2: 'umpire' };
const SHOTS = ['drive', 'coverDrive', 'flick', 'defend', 'pull', 'cut', 'upperCut', 'sweep', 'scoop', 'leave'];
const ROLES = {
  batter: { clips: ['idle', 'stance', 'stanceLift', ...SHOTS, 'batDive', 'run', 'walkOff', 'leanBat', 'raiseBat', 'gloves', 'fistPump', 'dejected', 'hurt', 'celebrate'],
    seqs: ['runbat', 'dive'], ball: false, shots: true },
  batterNoBat: { clips: ['idle', 'run', 'walkOff', 'gloves', 'fistPump', 'dejected', 'hurt', 'celebrate', 'clap'], seqs: ['runbat'], ball: false, shots: false },
  keeper: { clips: ['keepWait', 'keep', 'keepRise', 'catch', 'lowcatch', 'ready', 'dive', 'diveRise', 'whip', 'throwUnder', 'run', 'appeal', 'celebrate', 'fistPump', 'dejected', 'idle'],
    seqs: ['runfield'], ball: true, shots: false },
  bowler: { clips: ['idle', 'spinGather', 'bowl', 'bowlSpin', 'run', 'ready', 'catch', 'throw', 'appeal', 'celebrate', 'fistPump', 'dejected'],
    seqs: ['pace', 'spin0', 'spin1', 'spin2', 'spin3'], ball: true, shots: false },
  fielder: { clips: ['idle', 'ready', 'catch', 'lowcatch', 'pickup', 'throw', 'throwUnder', 'dive', 'diveRise', 'whip', 'run', 'clap', 'celebrate', 'appeal', 'dejected'],
    seqs: ['runfield'], ball: true, shots: false },
  umpire: { clips: ['idle', 'umpOut', 'umpFour', 'umpSix', 'umpWide', 'umpTV', 'shakeHead', 'check'], seqs: [], ball: false, shots: false },
};
const SEQ_ROLE = { pace: 'bowler', spin0: 'bowler', spin1: 'bowler', spin2: 'bowler', spin3: 'bowler', runbat: 'batter', dive: 'batter', runfield: 'fielder' };
const role = () => ROLES[ROLE_OF[pPreset]] || ROLES.batter;
/** show only what fits the chosen character */
function fillRole() {
  const r = role(), cur = $('p-clip').value;
  const clips = r.clips.filter((c) => CLIP_NAMES.includes(c));
  $('p-clip').innerHTML = clips.map((n) => `<option>${n}</option>`).join('');
  $('p-clip').value = clips.includes(cur) ? cur : clips[0];
  document.querySelectorAll('[data-seq]').forEach((b) => b.classList.toggle('hidden', !r.seqs.includes(b.dataset.seq)));
  $('seq-title').classList.toggle('hidden', !r.seqs.length);
  $('seq-grid').classList.toggle('hidden', !r.seqs.length);
  $('row-angle').classList.toggle('hidden', !r.shots);
  $('row-trail').classList.toggle('hidden', !r.shots);
  $('shot-note').classList.toggle('hidden', !r.shots);
  $('row-ball').classList.toggle('hidden', !r.ball);
  if (!r.ball) $('p-ball').checked = false;
}
$('p-clip').onchange = () => playClip();
$('p-params').onchange = () => playClip();
$('p-angle').oninput = () => { $('p-angle-v').textContent = (+$('p-angle').value).toFixed(2); };
$('p-angle').onchange = () => playClip();
$('p-speed').oninput = () => { speed = +$('p-speed').value; $('p-speed-v').textContent = speed.toFixed(2); };
$('p-time').oninput = () => {
  if (!ph || seq) return;
  playing = false; syncButtons();
  const a = ph.anim; a.t = +$('p-time').value * a.dur; a.speed = 0; ph.update(0);
};
$('p-play').onclick = () => { playing = !playing; syncButtons(); };
$('p-restart').onclick = () => { if (seq) startSeq(seq.kind); else playClip(true); playing = true; syncButtons(); };
$('p-loop').onclick = () => { looping = !looping; syncButtons(); };
document.querySelectorAll('[data-seq]').forEach((b) => { b.onclick = () => { playing = true; syncButtons(); startSeq(b.dataset.seq); camPreset('side'); }; });
document.querySelectorAll('[data-cam]').forEach((b) => { b.onclick = () => camPreset(b.dataset.cam); });

// click a gallery figure to open it in the player
const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
let downAt = null;
canvas.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', (e) => {
  if (mode !== 'gallery' || !downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) return;
  mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const hit = ray.intersectObjects(figures.map((f) => f.h.root), true)[0];
  if (!hit) return;
  const f = figures.find((x) => { let o = hit.object; while (o) { if (o === x.h.root) return true; o = o.parent; } return false; });
  if (!f) return;
  const it = f.it;
  pPreset = it.preset; pWho = 0;
  setMode('player');
  $('p-preset').value = pPreset; fillWho(); fillRole();
  $('p-clip').value = it.clip;
  $('p-params').value = it.params ? JSON.stringify(it.params) : '';
  $('p-ball').checked = !!it.ball;
  buildPlayer();
  if (it.hold != null) { playing = false; const a = ph.anim; a.t = it.hold; a.speed = 0; ph.update(0); syncButtons(); }
});

// ------------------------------------------------------------------ loop
const _v = new THREE.Vector3();
function placeLabels() {
  if (mode !== 'gallery' || labelsEl.classList.contains('hidden')) return;
  const w = innerWidth, h = innerHeight;
  const put = (el, p) => {
    _v.copy(p).project(camera);
    const vis = _v.z < 1 && Math.abs(_v.x) < 1.1 && Math.abs(_v.y) < 1.1;
    el.style.display = vis ? '' : 'none';
    if (vis) { el.style.left = `${(_v.x * 0.5 + 0.5) * w}px`; el.style.top = `${(-_v.y * 0.5 + 0.5) * h}px`; }
  };
  for (const f of figures) { f.h.root.getWorldPosition(_v); _v.y = 2.05; put(f.label, _v); }
  for (const c of catLabels) put(c.el, c.pos);
}
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  // centre the view in the space right of the control panel
  const pw = innerWidth > 700 && !document.body.classList.contains('nopanel') ? 300 : 0, w = innerWidth - pw;
  camera.aspect = w / innerHeight;
  camera.setViewOffset(w, innerHeight, -pw, 0, innerWidth, innerHeight);
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();
fillWho();
fillRole();
const qs = new URLSearchParams(location.search);
setMode(qs.get('mode') === 'player' ? 'player' : 'gallery');
// deep links: ?mode=player&preset=bowler&clip=bowl or &seq=pace&cam=side
if (mode === 'player') {
  if (qs.get('team')) { teamIdx = +qs.get('team'); $('g-team').value = $('p-team').value = teamIdx; fillWho(); }
  if (qs.get('who')) { pWho = +qs.get('who'); }
  if (qs.get('params')) $('p-params').value = qs.get('params');
  if (qs.get('preset')) { pPreset = qs.get('preset'); $('p-preset').value = pPreset; fillWho(); fillRole(); buildPlayer(); }
  if (qs.get('clip')) { $('p-clip').value = qs.get('clip'); playClip(true); }
  if (qs.has('ball')) { $('p-ball').checked = true; giveBall(ph, true); }
  if (qs.get('seq')) startSeq(qs.get('seq'));
  if (qs.get('t')) { playing = false; const a = ph.anim; a.t = +qs.get('t'); a.speed = 0; ph.update(0); syncButtons(); }
  if (qs.get('cam')) camPreset(qs.get('cam'));
  // free camera: vcam=x,y,z,tx,ty,tz (relative to the character's feet)
  if (qs.get('vcam')) {
    const v = qs.get('vcam').split(',').map(Number);
    camTo(stage.localToWorld(new THREE.Vector3(v[0], v[1], v[2])), stage.localToWorld(new THREE.Vector3(v[3], v[4], v[5])));
  }
  if (qs.get('fov')) { camera.fov = +qs.get('fov'); resize(); }
  if (qs.has('nopanel')) { document.body.classList.add('nopanel'); resize(); }
}

const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(0.05, clock.getDelta());
  if (mode === 'gallery') updateGallery(dt); else updatePlayer(dt);
  controls.update();
  renderer.render(scene, camera);
  placeLabels();
});
// dev hook for headless checks
window.__viewer = { setMode, startSeq, camPreset, figures: () => figures };
