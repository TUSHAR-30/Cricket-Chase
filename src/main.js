import * as THREE from 'three';
import { Theatre } from './highlights.js';
import { Stadium } from './stadium.js';
import { CameraRig } from './cameraRig.js';
import { UI } from './ui.js';
import { Audio } from './audio.js';
import { Input } from './input.js';
import { Game } from './gameplay.js';
import { Humanoid } from './humanoid.js';
import { Match } from './match.js';
import { TEAMS } from './teams.js';
import { Platform } from './platform.js';
import { Save, LEVELS, starRules, starsFor, REVIVE_COST } from './progress.js';
import { Tutorial } from './tutorial.js';
import { isTouch } from './utils.js';

const DEV = import.meta.env.DEV;
const params = new URLSearchParams(DEV ? location.search : '');
// dev: &seed=N makes every random choice repeatable (trailer recording, covers)
if (DEV && params.has('seed')) {
  let a = (+params.get('seed') || 1) >>> 0;
  Math.random = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// keep arrow keys / space from scrolling the page that hosts the game iframe
window.addEventListener('keydown', (e) => {
  if ([' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && !(e.target instanceof HTMLInputElement)) e.preventDefault();
}, { passive: false });

const nextFrame = () => new Promise((r) => setTimeout(r, 16));

async function boot() {
  const ui = new UI();
  ui.setLoading(0.1);
  Platform.loadingStart();
  if (!params.has('nosdk')) await Platform.init();
  Save.load();
  ui.setLoading(0.35);
  await nextFrame();

  const device = Platform.deviceType;
  const autoLow = device ? device !== 'desktop' : (isTouch || Math.min(window.innerWidth, window.innerHeight) < 600);
  if (DEV && params.has('hq')) Save.data.settings.quality = 'high'; // dev: same quality at any window size (repeatable recordings)
  const q = Save.data.settings.quality;
  const lowSpec = q === 'auto' ? autoLow : q === 'low';
  // the batters window starts on everywhere (the player can turn it off in Settings). Saves from
  // builds that switched it off on phones get it back on once.
  if (!Save.data.settings.pipDefaultOn) { Save.data.settings.pipDefaultOn = true; Save.data.settings.pip = true; Save.write(); }

  const canvas = document.getElementById('c');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !lowSpec, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, lowSpec ? 1.5 : 2));
  renderer.shadowMap.enabled = true;
  // phones: plain shadow filtering, and only the full-detail (near) characters cast shadows
  renderer.shadowMap.type = lowSpec ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
  Humanoid.config.lowShadows = !lowSpec;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 2000);
  ui.setLoading(0.5);
  await nextFrame();
  const stadium = new Stadium(scene, { lowSpec });
  ui.setLoading(0.85);
  await nextFrame();
  const rig = new CameraRig(camera);
  const audio = new Audio();
  audio.enabled = Save.data.sound !== false;
  audio.volume = Save.data.settings.volume;
  const input = new Input(canvas);
  const game = new Game({ scene, camera, rig, ui, audio, stadium, input });

  // ------------------------------------------------------------------ automatic quality
  // On 'auto', watch the real frame time in play; if the device can't keep up (under ~40 fps for a few
  // seconds), step the quality down: 1) render at 1x resolution, 2) only very close characters in full
  // detail and no shadows from the others, 3) no shadows at all and no flag wavers.
  const perf = { level: 0, hold: 4, acc: 0, n: 0, detailPx: lowSpec ? 150 : 90 };
  if (DEV && params.has('lod')) perf.detailPx = params.get('lod') === 'lo' ? 1e9 : 0; // dev: force one detail level
  function autoQuality(raw) {
    if (Save.data.settings.quality !== 'auto' || perf.level >= 3 || raw > 0.25 || game.paused || document.hidden) return;
    if (perf.hold > 0) { perf.hold -= raw; return; } // let it settle after loading or a change
    perf.acc += raw; perf.n++;
    if (perf.acc < 3) return;
    const avg = perf.acc / perf.n;
    perf.acc = 0; perf.n = 0;
    if (avg < 1 / 40) return;
    perf.level++; perf.hold = 2;
    if (perf.level === 1) { renderer.setPixelRatio(1); renderer.setSize(window.innerWidth, window.innerHeight, false); }
    if (perf.level === 2) { perf.detailPx = 260; Humanoid.setLowShadows(false); }
    if (perf.level === 3) {
      renderer.shadowMap.enabled = false;
      scene.traverse((o) => { if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true; });
      if (stadium.crowdFx && stadium.crowdFx.flags) stadium.crowdFx.flags.visible = false;
    }
  }

  // ------------------------------------------------------------------ settings
  function applySetting(key, v) {
    if (key === 'sound') audio.setEnabled(v);
    if (key === 'volume') audio.setVolume(v);
    if (key === 'replays') game.replaysOn = v !== 'off';
    if (key === 'pip') game.pipEnabled = v;
    if (key === 'scenes') game.cutScenes = v;
    if (key === 'time') game.matchTime = v;
    if (key === 'batCam') game.setBatCam(v);
    if (key === 'quality') {
      perf.level = 0; perf.hold = 4; // a manual change starts the automatic step-down afresh
      const low = v === 'auto' ? autoLow : v === 'low';
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, low ? (v === 'low' ? 1 : 1.5) : 2));
      renderer.setSize(window.innerWidth, window.innerHeight, false);
    }
  }
  if (DEV && params.has('eyecam')) Save.data.settings.batCam = 'eye'; // dev: batter's-eye camera
  for (const k of ['volume', 'replays', 'pip', 'scenes', 'quality', 'time', 'batCam']) applySetting(k, Save.data.settings[k]);
  const openSettings = () => ui.showSettings(applySetting);

  // ------------------------------------------------------------------ highlights / rewatch
  const theatre = new Theatre(game, rig, ui);
  function openHighlights(from) {
    ui.showHighlights(game.highlights, (list, mode, title) => {
      ui.hide('highlights');
      if (from) ui.hide(from);
      const wasPaused = game.paused;
      game.paused = true;
      theatre.play(list, {
        mode, title,
        onClose: () => {
          game.paused = wasPaused;
          if (from) ui.show(from, true);
          openHighlights(from);
        },
      });
    });
  }
  document.getElementById('hl-btn-pause').onclick = () => openHighlights('pause');
  document.getElementById('hl-btn-result').onclick = () => openHighlights('result');
  document.getElementById('th-next').addEventListener('pointerdown', (e) => { e.stopPropagation(); theatre.next(); });
  document.getElementById('th-close').addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    const cb = theatre.onClose;
    theatre.onClose = null;
    theatre.close();
    if (cb) cb();
  });
  document.getElementById('gear-btn').onclick = openSettings;
  const tutorial = new Tutorial(ui, game);
  input.on('anyKey', () => game.releaseTipHold()); // any key: ready, the bowler can come in
  document.getElementById('coach').addEventListener('pointerdown', (e) => { if (e.target.closest('#coach-ready')) { e.preventDefault(); game.releaseTipHold(); } });
  game.onEvent = (name, data) => tutorial.onEvent(name, data);

  const applyMute = () => audio.setForceMuted(Platform.muted || Platform.adPlaying);
  Platform.onChange(applyMute);
  applyMute();

  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (rig.mode === 'bowl') rig.setBowlView();
  }
  window.addEventListener('resize', resize);
  resize();

  // ------------------------------------------------------------------ state
  let match = null;
  let mode = null;          // 'challenge' | 'quick'
  let level = null;
  let lastSel = null;
  let reviveUsed = false;
  let reviveOffered = false;
  let lastAttemptOffered = false;

  const kitTeam = (team) => {
    const k = Save.kit();
    return k.primary ? { ...team, primary: k.primary, trousers: k.trousers } : team;
  };
  const applyBat = () => {
    const b = Save.bat();
    game.userBat = { power: b.power, color: b.color, grip: b.grip, sticker: b.sticker, stickerHi: b.stickerHi };
  };

  async function withMidgame(fn) {
    if (!Platform.enabled) { fn(); return; }
    ui.adBlock(true);
    await Platform.requestAd('midgame');
    ui.adBlock(false);
    fn();
  }

  function enterGame() {
    ui.hideScreens();
    Platform.gameplayStart();
  }

  // ------------------------------------------------------------------ challenge
  function startLevel(l) {
    // don't offer a revive on two attempts in a row of the same level
    lastAttemptOffered = reviveOffered && level && level.id === l.id;
    mode = 'challenge';
    level = l;
    reviveUsed = false;
    reviveOffered = false;
    const mine = Save.data.team;
    let oi = (mine + l.id) % TEAMS.length;
    if (oi === mine) oi = (oi + 1) % TEAMS.length;
    match = new Match({ overs: 1, teams: [kitTeam(TEAMS[mine]), TEAMS[oi]], userTeam: 0, battingFirst: 0, difficulty: l.diff, challenge: l });
    applyBat();
    game.autoplay = false;
    enterGame();
    ui.setLevelBadge(l);
    tutorial.start(l.tut);
    game.setLocks(controlLocks(l));
    game.startMatch(match);
    Platform.setContext({ level: l.id });
    const goal = l.type === 'chase' ? `NEED ${l.target} OFF ${l.balls}` : `DEFEND ${l.target - 1}`;
    const sub = l.type === 'chase'
      ? `${l.wickets} wicket${l.wickets > 1 ? 's' : ''} in hand · ${TEAMS[oi].name} bowling`
      : `${TEAMS[oi].name} need ${l.target} off ${l.balls} · take ${l.wickets} wicket${l.wickets > 1 ? 's' : ''}`;
    ui.toast(goal, 'info', 2200, sub);
  }

  function challengeOutcome() {
    const inn = match.inn;
    const target = match.target;
    const won = level.type === 'chase' ? inn.runs >= target : inn.runs < target;
    return { won, runs: inn.runs, wkts: inn.wkts, ballsLeft: match.ballsLeft(), target };
  }

  function challengeEnded() {
    const r = challengeOutcome();
    if (!r.won && level.type === 'chase' && !reviveUsed && !lastAttemptOffered) {
      const need = r.target - r.runs;
      const close = need <= Math.max(6, Math.ceil(level.target * 0.35));
      if (close) { offerRevive(r, need); return; }
    }
    finishChallenge(r);
  }

  function offerRevive(r, need) {
    reviveOffered = true;
    const kind = match.inn.wkts >= match.maxWkts ? 'wicket' : 'balls';
    const adOk = Platform.rewardedAvailable;
    const adNote = Platform.enabled && Platform.adblock ? 'Video revive is unavailable while an adblocker is on.' : '';
    const doRevive = () => {
      reviveUsed = true;
      match.revive(kind);
      enterGame();
      ui.toast('REVIVED!', 'four', 1500, kind === 'wicket' ? '+1 wicket' : '+3 balls');
      game.resumeAfterRevive();
    };
    ui.showRevive(
      { kind, need, adOk, adNote, canCoins: Save.data.coins >= REVIVE_COST, cost: REVIVE_COST },
      {
        onAd: async () => {
          ui.adBlock(true);
          const res = await Platform.requestAd('rewarded');
          ui.adBlock(false);
          if (res.ok) doRevive();
          else {
            ui.setReviveNote('No video is available right now — please try again later.');
            if (!Platform.rewardedAvailable) document.getElementById('revive-ad').classList.add('hidden');
          }
        },
        onCoins: () => {
          if (Save.data.coins < REVIVE_COST) return;
          Save.addCoins(-REVIVE_COST);
          Save.write();
          ui.refreshCoins();
          doRevive();
        },
        onNo: () => finishChallenge(r),
      },
    );
  }

  function finishChallenge(r) {
    tutorial.stop();
    const stars = starsFor(level, r);
    const prev = Save.stars(level.id);
    let coins = level.type === 'chase'
      ? r.runs + stars * 20
      : r.wkts * 15 + Math.max(0, r.target - 1 - r.runs) + stars * 20;
    if (stars > 0 && prev === 0) coins += 50;
    Save.data.stars[level.id] = Math.max(prev, stars);
    Save.data.played = (Save.data.played || 0) + 1;
    Save.addCoins(coins);
    Save.write();
    Save.reportProgress();
    if (r.won) {
      game.fireworks.show(null, 8);
      audio.cheer(1, 4);
      stadium.celebrate(1, 5);
      if (level.id % 10 === 0 && prev === 0) Platform.happytime();
    }
    const short = r.target - r.runs;
    const text = level.type === 'chase'
      ? (r.won ? `Chased ${r.target} with ${r.ballsLeft} ball${r.ballsLeft === 1 ? '' : 's'} to spare` : `Fell ${short} run${short === 1 ? '' : 's'} short`)
      : (r.won ? `Restricted them to ${r.runs}/${r.wkts}` : `They chased it down (${r.runs}/${r.wkts})`);
    const offeredThisAttempt = reviveOffered;
    ui.showChallengeResult(
      { level, won: r.won, stars, prevBest: prev, text, coins, hasNext: level.id < LEVELS.length, rules: starRules(level) },
      {
        onNext: () => withMidgame(() => startLevel(LEVELS[level.id])),
        // a rewarded "keep playing" was already offered on this attempt: no midgame on top of it
        onRetry: () => (offeredThisAttempt ? startLevel(level) : withMidgame(() => startLevel(level))),
        onMenu: toMenu,
      },
    );
  }

  // ------------------------------------------------------------------ quick match
  /**
   * New players meet one control at a time: level 1 is HIT (and RUN), level 2 adds aiming and LOFT,
   * level 4 footwork and BLOCK. Anyone who has already gone past a level has them all when replaying it.
   */
  function controlLocks(l) {
    let reached = l.id;
    for (const x of LEVELS) if (Save.stars(x.id) > 0) reached = Math.max(reached, x.id + 1);
    return { aim: reached < 2, loft: reached < 2, move: reached < 4, block: reached < 4 };
  }

  function startQuick(sel, userBats, autoplay = false) {
    mode = 'quick';
    level = null;
    game.setLocks({}); // a quick match has every control
    const teams = [kitTeam(TEAMS[sel.team]), TEAMS[sel.opp]];
    match = new Match({ overs: sel.overs, teams, userTeam: 0, battingFirst: userBats ? 0 : 1, difficulty: sel.diff });
    applyBat();
    game.autoplay = autoplay;
    enterGame();
    ui.setLevelBadge(null);
    tutorial.stop();
    Platform.clearContext();
    game.startMatch(match);
  }

  function quickToss(sel) {
    lastSel = sel;
    Save.data.team = sel.team;
    Save.write();
    ui.runToss(TEAMS[sel.team], TEAMS[sel.opp], (userBats) => startQuick(sel, userBats));
  }

  game.onInningsOver = () => {
    ui.setControls(null);
    if (game.autoplay) { match.startInnings(); game.beginInnings(); return; }
    Platform.gameplayStop();
    ui.showBreak(match, () => withMidgame(() => {
      enterGame();
      match.startInnings();
      game.beginInnings();
    }));
  };

  game.onMatchOver = () => {
    ui.setControls(null);
    Platform.gameplayStop();
    if (mode === 'challenge') {
      if (game.autoplay) { finishChallenge(challengeOutcome()); return; }
      challengeEnded();
      return;
    }
    const res = match.result();
    const userInn = match.innings.find((i) => i.batting === match.userTeam);
    const won = res.winner === match.userTeam;
    const coins = Math.round(userInn.runs / 2) + (won ? 100 : 25);
    match.coinsEarned = coins;
    Save.addCoins(coins);
    Save.write();
    if (won) { audio.cheer(1, 5); stadium.celebrate(1, 6); game.fireworks.show(null, 10); if (match.overs >= 5) Platform.happytime(); }
    ui.showResult(match, () => withMidgame(() => quickToss(lastSel)), toMenu);
  };

  function toMenu() {
    game.quit();
    match = null;
    mode = null;
    tutorial.stop();
    ui.showHud(false);
    ui.setControls(null);
    ui.setLevelBadge(null);
    ui.showReplay(false);
    rig.setOrbit();
    Platform.gameplayStop();
    Platform.clearContext();
    ui.showMenu();
  }

  // ------------------------------------------------------------------ menus
  ui.buildQuick(quickToss);
  document.getElementById('play-btn').onclick = () => { audio.init(); startLevel(Save.nextLevel()); };
  document.getElementById('levels-btn').onclick = () => { audio.init(); ui.showLevels((l) => startLevel(l)); };
  document.getElementById('quick-btn').onclick = () => { audio.init(); ui.show('quick'); };
  document.getElementById('howto-btn').onclick = () => ui.showHowto();
  document.getElementById('locker-btn').onclick = () => {
    audio.init();
    ui.showLocker((kind, action, item) => {
      const d = Save.data;
      const owned = kind === 'bat' ? 'bats' : 'kits';
      if (action === 'buy') {
        if (d.coins < item.cost || d[owned].includes(item.id)) return;
        Save.addCoins(-item.cost);
        d[owned].push(item.id);
        audio.cheer(0.4, 1.5);
      }
      d[kind] = item.id;
      audio.click();
      Save.write();
    });
  };

  // ------------------------------------------------------------------ pause & replay skip
  function pause(fromVisibility = false) {
    if (!match || game.paused || game.state === 'over') return;
    game.paused = true;
    if (!fromVisibility) Platform.gameplayStop();
    ui.showPause(match, {
      onResume: () => { game.paused = false; ui.hide('pause'); Platform.gameplayStart(); },
      onQuit: () => { game.paused = false; ui.hide('pause'); toMenu(); },
      onSettings: openSettings,
    });
  }
  document.getElementById('pause-btn').addEventListener('click', () => pause());
  // batting camera: behind the batter -> batter's eye -> broadcast (button or C)
  const CAMS = ['behind', 'eye', 'broadcast'], CAM_TAG = { behind: 'BEHIND BATTER', eye: "BATTER'S EYE", broadcast: 'BROADCAST' };
  const toggleCam = () => {
    if (!match || game.paused || theatre.active) return;
    const v = CAMS[(CAMS.indexOf(Save.data.settings.batCam) + 1) % CAMS.length];
    Save.data.settings.batCam = v;
    Save.write();
    game.setBatCam(v);
    ui.camTag(CAM_TAG[v]);
  };
  document.getElementById('cam-btn').addEventListener('click', (e) => { e.currentTarget.blur(); toggleCam(); });
  input.on('camera', toggleCam);
  input.on('pause', () => {
    if (!document.getElementById('settings').classList.contains('hidden')) { ui.hide('settings'); return; }
    if (!document.getElementById('highlights').classList.contains('hidden')) { ui.hide('highlights'); return; }
    if (theatre.active) return;
    if (game.paused) { game.paused = false; ui.hide('pause'); Platform.gameplayStart(); } else pause();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(true); });
  // replays, reviews and cut-scenes: tap, click or any key skips
  const cinematic = () => game.state === 'replay' || game.state === 'review' || game.inCutscene;
  window.addEventListener('keydown', (e) => {
    if (!theatre.active || e.repeat) return;
    if (e.key === 'Escape') { e.stopImmediatePropagation(); document.getElementById('th-close').dispatchEvent(new Event('pointerdown')); }
    else theatre.next();
  }, true);
  document.getElementById('skip-replay').addEventListener('click', () => game.skipCinematic());
  document.getElementById('review-ui').addEventListener('pointerdown', () => game.skipCinematic());
  canvas.addEventListener('pointerdown', () => { if (cinematic()) game.skipCinematic(); });
  window.addEventListener('keydown', (e) => {
    if (cinematic() && !game.paused && !e.repeat && e.key !== 'Escape' && e.key.toLowerCase() !== 'p') game.skipCinematic();
  });
  // DRS: V (or the button) asks for a review while the prompt is up
  input.on('review', () => { if (ui.drsAnswer) ui.drsAnswer(true); });

  // ------------------------------------------------------------------ ready
  ui.setLoading(1);
  Platform.loadingStop();
  ui.hide('loading');
  ui.showMenu();
  Save.reportProgress();

  // dev shortcuts (stripped from production): ?auto=1 ?bat=1 ?bowl=1 ?level=N &warp=S &stats &cam=...
  if (DEV) {
    window.__game = game;
    if (params.has('cam')) {
      const v = params.get('cam').split(',').map(Number);
      rig.debug = { pos: new THREE.Vector3(v[0], v[1], v[2]), look: new THREE.Vector3(v[3], v[4], v[5]), fov: v[6] || 30 };
    }
    if (params.has('noreplay')) game.replaysOn = false;
    if (params.has('batcam')) game.forceBatCam = true; // behind-the-batter camera even when the computer bats
    if (params.has('aispin')) game.forceAISpin = true; // the computer bowls spin
    if (params.has('restab')) window.__resTab = +params.get('restab');
    if (params.has('time')) game.matchTime = params.get('time');
    if (params.has('force')) { game.forceShot = params.get('force'); game.forceAngle = +(params.get('angle') || 0); }
    if (params.has('deliv')) { const [x, z] = params.get('deliv').split(',').map(Number); game.forceDelivery = { x, z }; }
    if (params.has('forcereview')) game.forceReview = true;
    // &tv=runout | runnotout | lbw | edge : set up third-umpire / DRS decisions for a quick check
    const tv = params.get('tv');
    if (tv) {
      game.forceTV = tv;
      game.forceReview = true;
      if (tv === 'lbw') game.forceShot = 'leave';
      if (tv === 'edge') game.forceDelivery = { x: 0.38, z: 4.2 };
      if (tv === 'runout' || tv === 'runnotout') game.forceDelivery = { x: 0.12, z: 4.6 };
    }
    if (params.has('cover')) {
      document.body.classList.add('cover-mode');
      const t = document.createElement('div');
      t.id = 'cover-title';
      t.innerHTML = '<h1 class="logo">CRICKET<span>CHASE</span><em>3D</em></h1>';
      document.body.appendChild(t);
      game.pipEnabled = false; // the batters window is drawn in 3D: keep it out of the cover
    }
    if (params.has('debug')) {
      const box = document.createElement('pre');
      box.style.cssText = 'position:fixed;left:8px;bottom:8px;max-width:70vw;color:#fff;background:rgba(150,0,0,.85);padding:8px;font-size:12px;z-index:99;white-space:pre-wrap;display:none';
      document.body.appendChild(box);
      const show = (m) => { box.style.display = 'block'; box.textContent += m + '\n'; };
      window.addEventListener('error', (e) => show('ERR ' + e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno));
      window.addEventListener('unhandledrejection', (e) => show('REJ ' + e.reason));
    }
    if (params.has('coins')) { Save.data.coins = +params.get('coins'); }
    if (params.has('stars')) { const n = +params.get('stars'); for (let i = 1; i <= n; i++) Save.data.stars[i] = 1 + (i % 3); }
    const scr = params.get('screen');
    if (scr === 'levels') ui.showLevels(() => {});
    if (scr === 'locker') document.getElementById('locker-btn').onclick();
    if (scr === 'menu') ui.showMenu();
    if (scr === 'settings') { ui.showMenu(); openSettings(); }
    if (scr === 'howto') { ui.showMenu(); ui.showHowto(); }
    if (scr === 'toss') quickToss({ team: 0, opp: 1, overs: 2, diff: 'medium' });
    if (scr === 'drs') setTimeout(() => ui.showDrs('Given OUT!', 'Review it? 2 reviews left', 60, () => {}), 3000);
    if (scr === 'revive') ui.showRevive({ kind: 'wicket', need: 4, adOk: true, adNote: '', canCoins: true, cost: REVIVE_COST }, {});
    if (scr === 'cresult') ui.showChallengeResult({ level: LEVELS[5], won: true, stars: 2, prevBest: 0, text: 'Chased 20 with 3 balls to spare', coins: 98, hasNext: true, rules: starRules(LEVELS[5]) }, {});
    let started = false;
    if (params.has('level')) {
      startLevel(LEVELS[+params.get('level') - 1]);
      if (params.has('auto')) { game.autoplay = true; game.beginInnings(); }
      started = true;
    } else if (params.has('auto') || params.has('bat') || params.has('bowl')) {
      const sel = { team: 0, opp: 1, overs: +(params.get('overs') || 2), diff: params.get('diff') || 'medium' };
      lastSel = sel;
      startQuick(sel, !params.has('bowl'), params.has('auto'));
      started = true;
    }
    if (started) {
      if (params.has('stats')) game.stats = [];
      if (params.has('trace')) game.trace = [];
      if (params.has('drop')) game.forceDrop = true; // dev: every catch is dropped
      if (params.has('ushot') || params.has('auto') || params.has('botbowl')) game.noTipHold = true; // dev runs don't wait for READY
      if (params.has('shuf')) input.shuf[params.get('shuf') === 'l' ? 'l' : 'r'] = true; // dev: hold a footwork button
      if (params.has('footlog')) game.footLog = [];
      if (params.has('batlog')) game.batLog = [];
      if (params.has('stats')) game.devReviews = [];
      const warp = +(params.get('warp') || 0);
      const until = params.get('until');
      let after = -1;
      // &botbowl: a bot drives the user's bowling controls (random delivery, aim and pace tap)
      const botbowl = params.has('botbowl');
      let tapAt = 0;
      for (let i = 0; i < warp * 60; i++) {
        if (botbowl && game.state === 'pick') {
          const ok = game.bowlerOpts.filter((o) => o.ok);
          game.chooseBowler(ok[Math.floor(Math.random() * ok.length)].i);
        }
        if (botbowl && game.state === 'aim') {
          game.selectVariation(Math.floor(Math.random() * 3));
          game.aim.x = -0.2 + Math.random() * 0.8; game.aim.z = 1 + Math.random() * 7;
          game.onAction('bowl');
          tapAt = 0.3 + Math.random() * 1.5;
        } else if (botbowl && game.state === 'runup' && game.timer > tapAt && game.meter && !game.meter.locked) game.onAction('bowl');
        // &ushot=ground|loft|defend: press that shot button on time when you're batting (dev)
        if (params.has('uback') && game.run.active && !game.run.back && game.run.p > 0.15) game.onAction('back'); // dev: then send him back
        if (params.has('urun') && game.state === 'play' && !game.run.active && game.playT > 0.2 && (params.get('urun') !== 'hint' || game.runHintState)) game.onAction('run'); // dev: and call a run (=hint: only when RUN glows)
        // (&usherr=S: a human's timing error, S seconds sd; drawn once per ball)
        if (params.has('ushot') && game.state === 'delivery' && game.tBall < 0.05) game._usErr = (+params.get('usherr') || 0) * (Math.random() + Math.random() + Math.random() - 1.5) * 2;
        if (params.has('ushot') && game.state === 'delivery' && !game.shot && game.pred && game.tBall >= game.pred.tContact - 0.2 + (game._usErr || 0)) game.onAction(params.get('ushot'));
        game.update(1 / 60); stadium.update(1 / 60); rig.update(1 / 60); game.fireworks.update(1 / 60);
        if (until && after < 0 && (until === 'whip' ? !!game.pendingRunout : until === 'drop' ? !!game.devDropped : until === 'wkt' ? !!(game.state === 'dead' && game.pendingOutcome && game.pendingOutcome.wicket) : until === 'bdry' ? !!(game.state === 'dead' && game.pendingOutcome && game.pendingOutcome.boundary) : game.state === until)) after = +(params.get('after') || 0) * 60;
        if (after >= 0 && after-- === 0) break;
      }
      // &mclick=x,y / &mhover=x,y: a mouse click / hover at screen fractions (dev check of mouse aiming)
      for (const [k, fn] of [['mclick', 'onAimSet'], ['mhover', 'onAimHover']]) if (params.has(k) && game.state === 'aim') { const [u, v] = params.get(k).split(',').map(Number); game[fn](u * window.innerWidth, v * window.innerHeight); game.update(1 / 60); }
      // &padtap=u,v: a tap on the line-and-length pad (dev check of the mapping)
      if (params.has('padtap') && game.state === 'aim') { const [u, v] = params.get('padtap').split(',').map(Number); game.onAimPad(u, v); game.update(1 / 60); }
      // &runup=T[&var=i&lock=T2]: start a user run-up and stop T seconds in (optionally locking pace at T2)
      // &pick: stay on the bowler picker; otherwise accept the suggested bowler
      // &bowler=leg|off picks that spinner, &sstyle=N forces his run-up style
      if (params.has('sstyle')) game.forceSpinStyle = +params.get('sstyle');
      if (game.state === 'pick' && params.has('bowler')) {
        const o = game.bowlerOpts.find((x) => x.ok && x.bowl.type === 'spin' && x.bowl.dir === params.get('bowler'));
        if (o) game.chooseBowler(o.i);
      }
      if (game.state === 'pick' && !params.has('pick')) game.onAction('bowl');
      if (params.get('side') === 'around' && game.state === 'aim') game.toggleSide();
      if (params.has('spin') && game.state === 'aim') {
        // preview the spinner's controls (UI only: the bowler model stays the same)
        const sp = match.bowlingTeam.players.find((p) => p.bowl && p.bowl.type === 'spin' && (p.bowl.dir === params.get('spin')));
        if (sp) { game.bowlerP = sp; game.bowlType = 'spin'; game.setupUserBowling(); }
      }
      if (params.has('runup') && game.state === 'aim') {
        game.selectVariation(+(params.get('var') || 0));
        game.onAction('bowl');
        const T = +params.get('runup'), L = params.has('lock') ? +params.get('lock') : -1;
        for (let i = 0; i < T * 60; i++) {
          if (L >= 0 && game.timer >= L && !game.meter.locked) game.onAction('bowl');
          game.update(1 / 60); stadium.update(1 / 60); rig.update(1 / 60);
        }
      } else if (params.has('var')) game.selectVariation(+params.get('var'));
      if (game.batLog) {
        const pre = document.createElement('pre');
        pre.textContent = 'BATLOG' + JSON.stringify(game.batLog) + 'ENDBAT';
        document.body.appendChild(pre);
      }
      if (game.footLog) {
        const pre = document.createElement('pre');
        pre.textContent = 'FOOT' + JSON.stringify(game.footLog) + 'ENDFOOT';
        document.body.appendChild(pre);
      }
      if (game.trace) {
        const pre = document.createElement('pre');
        pre.textContent = 'TRACE' + JSON.stringify(game.trace) + 'ENDTRACE';
        document.body.appendChild(pre);
      }
      if (params.has('camdbg')) {
        const pre = document.createElement('pre');
        const f = (v) => v.toArray().map((n) => +n.toFixed(1)).join(',');
        pre.textContent = `CAMDBG state=${game.state} ball=${f(game.ballPos)} v=${[game.ball.vx, game.ball.vy, game.ball.vz].map((n) => +n.toFixed(1))} cam=${f(rig.pos)} tpos=${f(rig.targetPos)} look=${f(rig.look)} tlook=${f(rig.targetLook)} fov=${rig.fov.toFixed(1)} mode=${rig.mode} pip=${game.pipVisible} ENDCAM`;
        document.body.appendChild(pre);
      }
      // &posetest={"shR":[x,y,z],...}&postclip=stance : hold the striker in a test pose
      if (params.has('posetest') && game.striker) {
        game.striker.h.play(params.get('poseclip') || 'stance', JSON.parse(params.get('poseparams') || '{}'), { force: true, blend: 0, startAt: +(params.get('poset') || 0), speed: 0 });
        game.striker.h.poseOverride = JSON.parse(params.get('posetest'));
        game.striker.busy = 99;
        for (let i = 0; i < 5; i++) { game.striker.h.update(1 / 60); }
      }
      // &sheet=clip@t@{params}|clip@t|... : contact sheet of striker poses (rows) from three views (columns)
      // &sheetwho=keeper poses the keeper instead; &sheetfocus=hands frames close-ups of the hands
      if (params.has('sheet') && game.striker) {
        const sw = params.get('sheetwho');
        const who = sw === 'keeper' ? game.keeper : sw === 'bowler' ? game.bowler : sw === 'umpire' ? game.umpires[1] : game.striker;
        const h = who.h, root = h.root, focus = params.get('sheetfocus'), handsCam = focus === 'hands' || focus === 'feet';
        const H = canvas.height, pr = renderer.getPixelRatio(), cw = 400, ch = 300;
        renderer.setViewport(0, 0, cw, ch); renderer.setScissor(0, 0, cw, ch); renderer.setScissorTest(true);
        const rows = params.get('sheet').split('|').map((s) => s.split('@'));
        const out = document.createElement('canvas');
        out.width = cw * 3; out.height = ch * rows.length;
        out.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;background:#000';
        const g = out.getContext('2d');
        who.busy = 99; who.target = null;
        if (params.get('lod') === 'lo') h.setDetail(false);
        const views = (p) => [
          [p.x + 3.4, 1.15, p.z - 0.1, 36], // square on the off side (coaching view)
          [p.x + 0.35, 1.35, p.z - 5.2, 30], // from the bowler's end
          [p.x - 3.4, 1.15, p.z - 0.6, 36], // square on the leg side
        ];
        rows.forEach(([clip, t, pj], r) => {
          h.play(clip, JSON.parse(pj || '{}'), { force: true, blend: 0, startAt: +t || 0, speed: 0 });
          for (let i = 0; i < 30; i++) h.update(1 / 60); // let eased details (keeper's wrists) settle
          const p = root.position;
          const hp = focus === 'feet' ? h.footWorld('L', true).add(h.footWorld('R', true)).multiplyScalar(0.5).setY(0.08) : handsCam ? h.handWorld('L').add(h.handWorld('R')).multiplyScalar(0.5) : null;
          const vs = handsCam ? [[hp.x + 0.75, hp.y + 0.2, hp.z - 0.1, 30], [hp.x + 0.1, hp.y + 0.25, hp.z - 0.8, 30], [hp.x - 0.75, hp.y + 0.2, hp.z + 0.1, 30]] : views(p);
          vs.forEach(([x, y, z, fov], c) => {
            camera.position.set(x, y, z); camera.fov = fov; camera.aspect = cw / ch; camera.updateProjectionMatrix();
            if (hp) camera.lookAt(hp); else camera.lookAt(p.x + 0.1, 0.85, p.z - 0.15);
            renderer.render(scene, camera);
            g.drawImage(canvas, 0, H - ch * pr, cw * pr, ch * pr, c * cw, r * ch, cw, ch);
          });
          g.fillStyle = '#fff'; g.font = 'bold 16px sans-serif';
          g.fillText(`${clip} t=${t} ${pj || ''}`, 8, r * ch + 20);
        });
        document.body.appendChild(out);
        window.__sheetDone = true;
      }
      if (params.has('physio') && game.striker) {
        game.state = 'dead';
        game.striker.h.play('hurt', {}, { force: true }); game.striker.busy = 9;
        game.startPhysioScene(() => game.endBallIn(0.3, { runs: 0 }));
        for (let i = 0; i < +params.get('physio') * 60; i++) { game.update(1 / 60); stadium.update(1 / 60); rig.update(1 / 60); }
      }
      // &hlplay=T[&hlmode=player]: play the recorded highlights (or recent balls) for T seconds
      if (params.has('hlplay')) {
        const hl = game.highlights, list = hl.keys.length ? hl.keys : hl.recent;
        game.paused = true;
        theatre.play(list, { mode: params.get('hlmode') || 'broadcast', title: 'Match highlights' });
        for (let i = 0; i < +params.get('hlplay') * 60; i++) { theatre.update(1 / 60); rig.update(1 / 60); stadium.update(1 / 60); }
        if (params.has('hlscreen')) { theatre.close(); ui.showHighlights(hl, () => {}); }
      }
      // &pausetab=N: open the pause menu on its Nth tab (dev check of the scorecard / analysis)
      if (params.has('pausetab')) { pause(); const b = document.querySelectorAll('#pause-card .tab')[+params.get('pausetab')]; if (b) b.click(); const v = document.querySelector(`[data-view="${params.get('anview')}"]`); if (v) v.click(); }
      if (params.has('freeze')) game.paused = true;
      if (game.stats && match) {
        const pre = document.createElement('pre');
        pre.id = 'stats';
        pre.textContent = 'STATS' + JSON.stringify({ innings: match.innings.map((i) => ({ runs: i.runs, wkts: i.wkts, balls: i.balls })), reviews: game.devReviews, balls: game.stats }) + 'ENDSTATS';
        document.body.appendChild(pre);
      }
    }
  }

  // ------------------------------------------------------------------ loop
  const clock = new THREE.Clock();
  // picture-in-picture: side-on view of the pitch so you can watch the batters run
  // while the main camera follows the ball
  const pipCam = new THREE.PerspectiveCamera(34, 2, 0.5, 400);
  pipCam.position.set(19, 3.6, 0.3);
  pipCam.lookAt(0, 0.9, 0.3);
  const PIP_HFOV = 2 * Math.atan(12.5 / 19); // keep both creases (+ a little margin) in view
  const pipFrame = document.getElementById('pip-frame');
  let pipOn = false;
  // the window sits bottom-centre, but moves up to the top whenever the ball (or where it is about to
  // be) would be hidden behind it, e.g. a straight lofted hit coming back towards the camera
  let pipUp = false, pipUpHold = 0, pipT = 0, pipBlink = 0; // pipT: 0 = bottom, 1 = top
  let markBall = null;
  if (DEV && params.has('markball')) {
    markBall = document.createElement('div');
    markBall.style.cssText = 'position:fixed;width:14px;height:14px;border:2px solid #f0f;border-radius:50%;z-index:50;pointer-events:none';
    document.body.appendChild(markBall);
  }
  const _bp = new THREE.Vector3();
  const runGrid = document.querySelector('#bat-controls .btn-grid');
  function pipRect() {
    const w = window.innerWidth, h = window.innerHeight;
    // bottom-centre. It's up while the batters run, when only the RUN button is left on screen (the
    // joystick and shot buttons have gone), so it can be big: on a phone over half the width, up to 40%
    // of the height
    let pw = Math.min(560, Math.max(220, w - 260), w * (h <= 480 ? 0.6 : 0.45));
    // keep clear of the RUN / BACK buttons in the bottom-right corner (centred, so both sides shrink)
    const g = runGrid.offsetParent ? runGrid.getBoundingClientRect() : null;
    if (g && g.width) pw = Math.min(pw, Math.max(160, 2 * (g.left - 10) - w));
    let ph = pw / 2.6;
    if (ph > h * 0.4) { ph = h * 0.4; pw = ph * 2.6; }
    pw = Math.round(pw); ph = Math.round(ph);
    const low = h - ph - 14, high = h <= 480 ? 8 : 12;
    return { x: Math.round((w - pw) / 2), top: Math.round(low + (high - low) * pipT), w: pw, h: ph, low };
  }
  /** is the ball, now or in the next moment, inside the bottom-centre spot (with a margin)? */
  function ballUnderPip(r, dt) {
    const w = window.innerWidth, h = window.innerHeight, m = 36;
    const b = game.ball;
    for (const k of [0, 0.35]) {
      _bp.set(b.x + (b.vx || 0) * k, Math.max(0, b.y + (b.vy || 0) * k), b.z + (b.vz || 0) * k);
      if (game.holder || game.thrown) _bp.set(game.ballPos.x, game.ballPos.y, game.ballPos.z);
      _bp.project(camera);
      if (_bp.z > 1) continue; // behind the camera
      const sx = (_bp.x * 0.5 + 0.5) * w, sy = (-_bp.y * 0.5 + 0.5) * h;
      if (sx > r.x - m && sx < r.x + r.w + m && sy > r.low - m && sy < r.low + r.h + m) return true;
    }
    return false;
  }
  function renderPip(dt) {
    const show = game.pipVisible && !rig.debug && game.pipEnabled !== false;
    if (show !== pipOn) {
      pipOn = show;
      pipFrame.classList.toggle('hidden', !show);
      document.body.classList.toggle('pip', show);
      if (show) { pipUp = false; pipT = 0; pipUpHold = 0; pipBlink = 0; }
    }
    if (!show) return;
    const was = pipUp;
    if (ballUnderPip(pipRect(), dt)) { pipUp = true; pipUpHold = 1.2; }
    else if ((pipUpHold -= dt) <= 0) pipUp = false; // stay up a moment so it doesn't flicker
    // jump rather than slide (sliding would drag it across the action): blink out, reappear
    if (pipUp !== was) pipBlink = 0.14;
    if (pipBlink > 0) {
      pipBlink -= dt;
      pipFrame.style.visibility = 'hidden';
      if (pipBlink > 0) return;
      pipT = pipUp ? 1 : 0;
    }
    pipFrame.style.visibility = '';
    if (markBall) {
      _bp.copy(game.ballPos).project(camera);
      markBall.style.left = `${(_bp.x * 0.5 + 0.5) * window.innerWidth - 9}px`;
      markBall.style.top = `${(-_bp.y * 0.5 + 0.5) * window.innerHeight - 9}px`;
    }
    const r = pipRect();
    pipFrame.style.cssText = `left:${r.x}px;top:${r.top}px;width:${r.w}px;height:${r.h}px`;
    const H = window.innerHeight;
    const y = H - r.top - r.h; // WebGL viewport origin is bottom-left
    pipCam.aspect = r.w / r.h;
    pipCam.fov = (2 * Math.atan(Math.tan(PIP_HFOV / 2) / pipCam.aspect) * 180) / Math.PI;
    pipCam.updateProjectionMatrix();
    renderer.setScissorTest(true);
    renderer.setScissor(r.x, y, r.w, r.h);
    renderer.setViewport(r.x, y, r.w, r.h);
    renderer.shadowMap.autoUpdate = false; // reuse this frame's shadow map
    renderer.render(scene, pipCam);
    renderer.shadowMap.autoUpdate = true;
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, window.innerWidth, H);
  }

  // dev: &perf shows draw calls, triangles and CPU time per frame (to tune for phones)
  let perfBox = null, perfN = 0, perfCpu = 0, perfRender = 0;
  if (DEV && params.has('perf')) {
    perfBox = document.createElement('pre');
    perfBox.id = 'perf';
    perfBox.style.cssText = 'position:fixed;right:8px;top:60px;color:#0f0;background:rgba(0,0,0,.75);padding:6px;font:11px monospace;z-index:99999';
    document.body.appendChild(perfBox);
    renderer.info.autoReset = false;
  }
  function frame() {
    if (window.__sheetDone) return;
    const raw = clock.getDelta(), dt = Math.min(0.05, raw);
    autoQuality(raw);
    const t0 = performance.now();
    if (perfBox) renderer.info.reset();
    game.update(dt);
    theatre.update(dt);
    stadium.update(dt);
    rig.update(dt);
    game.fireworks.update(dt);
    const t1 = performance.now();
    // characters in full detail only when they're big enough on screen (phones: bigger still)
    Humanoid.updateDetail(camera, window.innerHeight, perf.detailPx);
    renderer.render(scene, camera);
    renderPip(dt);
    if (perfBox) {
      perfN++; perfCpu += t1 - t0; perfRender += performance.now() - t1;
      const i = renderer.info;
      if (perfN === 3) { // once: where the triangles are (per mesh kind; instanced counted per instance; shadow casters marked)
        const by = {};
        scene.traverse((o) => {
          if (!o.isMesh || !o.visible) return;
          const g = o.geometry, n = (g.index ? g.index.count : g.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1);
          let k = o.isInstancedMesh ? 'instanced:' + (o.name || g.type) : o.material === o.material && o.material.vertexColors && o.parent && o.parent.type === 'Bone' ? 'player' : (o.name || g.type);
          let p = o; while (p.parent && p.parent !== scene) p = p.parent;
          if (p.userData && p.userData.humanoid) k = 'player';
          k += o.castShadow ? ' [shadow]' : '';
          by[k] = by[k] || [0, 0]; by[k][0] += n; by[k][1]++;
        });
        perfBox.dataset.by = Object.entries(by).sort((a, b) => b[1][0] - a[1][0]).slice(0, 18).map(([k, [n, c]]) => `${k} ${(n / 1000).toFixed(0)}k x${c}`).join(' | ');
      }
      perfBox.textContent = `calls ${i.render.calls}  tris ${(i.render.triangles / 1000).toFixed(0)}k\nupdate ${(perfCpu / perfN).toFixed(1)}ms  render-submit ${(perfRender / perfN).toFixed(1)}ms\npx ${renderer.domElement.width}x${renderer.domElement.height}  geos ${i.memory.geometries}  tex ${i.memory.textures}`;
    }
    requestAnimationFrame(frame);
  }

  /**
   * dev: &trailer — the store preview video. Steps the game at exactly 30 fps (no real clock), two
   * balls: a lofted shot seen from behind the batter, then (cut) a drive in the broadcast view. Each
   * captured frame is posted to a local receiver (&rec=PORT); without &rec it's a dry run that just
   * reports what happened (to pick a &seed where the shots come off). The game's HTML buttons and
   * text aren't in the frames: only the 3D view is captured.
   */
  async function runTrailer() {
    const dt = 1 / 30, port = params.get('rec');
    const shots = [{ type: params.get('s1') || 'loft', angle: +(params.get('a1') ?? -0.35) }, { type: params.get('s2') || 'ground', angle: +(params.get('a2') ?? 0.75) }];
    game.pipEnabled = false;
    game.forceBatCam = true; game.updateBatCam(); rig.setBowlView(true);
    const log = [];
    let n = 0, ball = 0, cap = false, capT = 0, deadT = 0, seenRunup = false;
    const step = () => {
      game.update(dt); theatre.update(dt); stadium.update(dt); rig.update(dt); game.fireworks.update(dt);
      Humanoid.updateDetail(camera, window.innerHeight, 90);
      renderer.render(scene, camera);
    };
    for (let guard = 0; guard < 30 * 120 && ball < 2; guard++) {
      if (game.state === 'runup' && !seenRunup) {
        seenRunup = true;
        game.forceShot = shots[ball].type; game.forceAngle = shots[ball].angle;
      }
      step();
      if (!cap && seenRunup && game.state === 'runup' && game.timer >= (ball === 0 ? 0.7 : 1.0)) { cap = true; capT = 0; deadT = 0; }
      if (cap) {
        capT += dt;
        if (port) {
          const url = renderer.domElement.toDataURL('image/jpeg', 0.93);
          await fetch(`http://localhost:${port}/f?i=${n}`, { method: 'POST', body: url });
        }
        n++;
        if (game.state !== 'runup' && game.state !== 'delivery' && game.state !== 'play') deadT += dt;
        if (deadT >= (ball === 0 ? 2.0 : 2.4) || capT > (ball === 0 ? 10.5 : 10)) {
          const o = game.pendingOutcome || {};
          log.push({ ball, frames: n, secs: +capT.toFixed(1), runs: o.runs, boundary: o.boundary || 0, wicket: o.wicket ? o.wicket.kind : null });
          cap = false; seenRunup = false; ball++;
          game.forceBatCam = false; // the second ball in the broadcast view
        }
      }
      if (!port && guard % 30 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    const pre = document.createElement('pre'); pre.id = 'trailer-log';
    pre.textContent = 'TRAILER' + JSON.stringify({ frames: n, log }) + 'ENDTRAILER';
    document.body.appendChild(pre);
    if (port) await fetch(`http://localhost:${port}/done`, { method: 'POST', body: JSON.stringify({ frames: n, log }) });
  }

  if (DEV && params.has('trailer')) runTrailer();
  else requestAnimationFrame(frame);
}

boot();
