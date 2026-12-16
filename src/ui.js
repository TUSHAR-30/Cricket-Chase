import { TEAMS } from './teams.js';
import { LEVELS, BATS, KITS, Save, starRules } from './progress.js';

const $ = (id) => document.getElementById(id);

/** Little bowler's-eye diagram of a delivery: swing curves in the air, spin kinks off the pitch.
 *  +x (off side) appears on the left from behind the bowler. */
function pathIcon(v) {
  const stumps = '<path d="M15 2v6M18 2v6M21 2v6" stroke="#fff" stroke-width="1.4" opacity=".55"/>';
  let d, extra = '', end;
  if (v.sp !== undefined) {
    const ex = 18 - v.sp * 10;
    d = `M18 38 L18 21 L${ex} 9`;
    extra = '<circle cx="18" cy="21" r="2.2" fill="#fff" opacity=".8"/>';
    end = [ex, 9];
  } else {
    const ex = 18 - (v.sw || 0) * 10;
    d = `M18 38 C18 26 18 18 ${ex} 9`;
    end = [ex, 9];
  }
  return `<svg viewBox="0 0 36 40" class="var-ic">${stumps}<path d="${d}" fill="none" stroke="var(--vc)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${extra}<circle cx="${end[0]}" cy="${end[1]}" r="3.4" fill="#ff4d5e" stroke="#fff" stroke-width="1"/></svg>`;
}

export class UI {
  constructor() {
    this.sel = { team: 0, opp: 1, overs: 2, diff: 'medium' };
    this.toastTimer = null;
    this.subTimer = null;
    this.timingTimer = null;
  }

  // ------------------------------------------------ menu
  buildQuick(onPlay) {
    const teamChips = (el, key, other) => {
      el.innerHTML = '';
      TEAMS.forEach((t, i) => {
        const b = document.createElement('button');
        b.className = 'chip' + (this.sel[key] === i ? ' sel' : '');
        b.innerHTML = `<span class="dot" style="background:${t.primary}"></span>${t.name}`;
        b.disabled = this.sel[other] === i;
        b.onclick = () => { this.sel[key] = i; refresh(); };
        el.appendChild(b);
      });
    };
    const simple = (el, key, items) => {
      el.innerHTML = '';
      items.forEach(([v, label]) => {
        const b = document.createElement('button');
        b.className = 'chip' + (this.sel[key] === v ? ' sel' : '');
        b.textContent = label;
        b.onclick = () => { this.sel[key] = v; refresh(); };
        el.appendChild(b);
      });
    };
    const refresh = () => {
      teamChips($('team-pick'), 'team', 'opp');
      teamChips($('opp-pick'), 'opp', 'team');
      simple($('overs-pick'), 'overs', [[1, '1'], [2, '2'], [3, '3'], [5, '5'], [10, '10'], [20, '20']]);
      simple($('diff-pick'), 'diff', [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']]);
      document.documentElement.style.setProperty('--team', TEAMS[this.sel.team].primary);
    };
    refresh();
    $('quick-go').onclick = () => onPlay({ ...this.sel });
    document.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => this.hide(b.dataset.close)));
    document.querySelectorAll('[data-back]').forEach((b) => (b.onclick = () => this.show(b.dataset.back)));
  }

  // ------------------------------------------------ main menu & progression
  setLoading(p) { $('load-fill').style.width = `${Math.round(p * 100)}%`; }

  refreshCoins() { document.querySelectorAll('.coins-val').forEach((e) => (e.textContent = Save.data.coins)); }

  showMenu() {
    const next = Save.nextLevel();
    $('play-sub').textContent = `Level ${next.id} · ${next.title}`;
    $('stars-sub').textContent = `${Save.totalStars()} / ${LEVELS.length * 3} ★`;
    this.refreshCoins();
    this.show('menu');
  }

  showLevels(onPick) {
    const next = Save.nextLevel();
    const grid = $('level-grid');
    grid.innerHTML = '';
    for (const l of LEVELS) {
      const open = Save.unlocked(l.id);
      const st = Save.stars(l.id);
      const b = document.createElement('button');
      b.className = `lvl ${l.type === 'chase' ? 'bat' : 'bowl'}${open ? '' : ' locked'}${l.id === next.id ? ' next' : ''}`;
      const goal = l.type === 'chase' ? `🏏 Chase ${l.target} off ${l.balls}` : `🎯 Defend ${l.target - 1} in ${l.balls}`;
      b.innerHTML = `<div class="n">${open ? l.id : '🔒'}</div><div class="t">${l.title}</div><div class="g">${goal}</div>
        <div class="st">${'★'.repeat(st)}<i>${'★'.repeat(3 - st)}</i></div>`;
      b.disabled = !open;
      b.onclick = () => onPick(l);
      grid.appendChild(b);
    }
    this.refreshCoins();
    this.show('levels');
    const el = grid.querySelector('.next');
    if (el) el.scrollIntoView({ block: 'center' });
  }

  showLocker(onAction) {
    const render = () => {
      const d = Save.data;
      const mk = (list, el, ownedKey, eqKey, kind) => {
        el.innerHTML = '';
        for (const it of list) {
          const owned = d[ownedKey].includes(it.id);
          const eq = d[eqKey] === it.id;
          const div = document.createElement('div');
          div.className = 'item' + (eq ? ' eq' : '');
          const sw = kind === 'bat'
            ? `<div class="sw" style="background:rgba(0,0,0,.25)"><i style="background:linear-gradient(90deg, ${it.grip} 0 22%, ${it.color} 22%)"></i></div>`
            : `<div class="sw" style="background:linear-gradient(${it.primary || TEAMS[d.team].primary} 0 60%, ${it.trousers || TEAMS[d.team].trousers} 60%)"></div>`;
          const sub = kind === 'bat' ? `Power +${Math.round((it.power - 1) * 100)}%` : '&nbsp;';
          const btn = eq ? `<button class="eqb" disabled>EQUIPPED</button>`
            : owned ? `<button class="eqb" data-a="equip">EQUIP</button>`
            : `<button data-a="buy" ${d.coins < it.cost ? 'disabled' : ''}><span class="coin">●</span> ${it.cost}</button>`;
          div.innerHTML = `${sw}<div class="nm">${it.name}</div><div class="pw">${sub}</div>${btn}`;
          const bt = div.querySelector('button[data-a]');
          if (bt) bt.onclick = () => { onAction(kind, bt.dataset.a, it); render(); };
          el.appendChild(div);
        }
      };
      mk(BATS, $('bat-list'), 'bats', 'bat', 'bat');
      mk(KITS, $('kit-list'), 'kits', 'kit', 'kit');
      this.refreshCoins();
    };
    render();
    this.show('locker');
  }

  setLevelBadge(level) {
    const el = $('level-badge');
    if (!level) { el.classList.add('hidden'); return; }
    el.innerHTML = `LEVEL <b>${level.id}</b> · ${level.title}`;
    el.classList.remove('hidden');
  }

  showRevive({ kind, need, balls, adOk, adNote, canCoins, cost }, { onAd, onCoins, onNo }) {
    const what = kind === 'wicket' ? '+1 wicket' : '+3 balls';
    $('revive-title').textContent = kind === 'wicket' ? 'All out — so close!' : 'Out of balls — so close!';
    $('revive-text').textContent = `You needed just ${need} more run${need === 1 ? '' : 's'}. Keep going?`;
    $('revive-ad-sub').textContent = what;
    $('revive-coin-sub').textContent = what;
    $('revive-coins').innerHTML = `<span><span class="coin">●</span> ${cost}</span><small>${what}</small>`;
    $('revive-ad').classList.toggle('hidden', !adOk);
    $('revive-coins').disabled = !canCoins;
    $('revive-note').textContent = adNote || (canCoins ? '' : `You need ${cost} coins to continue with coins.`);
    $('revive-ad').onclick = onAd;
    $('revive-coins').onclick = onCoins;
    $('revive-no').onclick = onNo;
    this.show('revive');
  }

  setReviveNote(t) { $('revive-note').textContent = t; }

  showChallengeResult({ level, won, stars, prevBest, text, coins, hasNext, rules }, { onNext, onRetry, onMenu }) {
    $('cr-level').textContent = `Level ${level.id} · ${level.title}`;
    $('cr-title').textContent = won ? (stars === 3 ? 'Perfect!' : 'Level complete!') : 'Level failed';
    const sEl = $('cr-stars');
    sEl.innerHTML = '<span>★</span><span>★</span><span>★</span>';
    [...sEl.children].forEach((c, i) => setTimeout(() => { c.classList.add('show'); if (i < stars) c.classList.add('on'); }, 250 + i * 280));
    $('cr-rules').innerHTML = rules.map((r, i) => `<li class="${i < stars ? 'ok' : ''}">${i < stars ? '✔' : '○'} ${r}</li>`).join('');
    $('cr-text').textContent = text + (won && stars > prevBest && prevBest > 0 ? ' · New best!' : '');
    $('cr-coins').innerHTML = coins ? `+${coins} <span class="coin">●</span>` : '';
    $('cr-next').classList.toggle('hidden', !(won && hasNext));
    $('cr-next').onclick = onNext;
    $('cr-retry').onclick = onRetry;
    $('cr-menu').onclick = onMenu;
    this.show('cresult');
  }

  // ------------------------------------------------ tutorial coach
  coach(text, target) {
    document.querySelectorAll('.coach-target').forEach((e) => e.classList.remove('coach-target'));
    if (!text) { $('coach').classList.add('hidden'); return; }
    $('coach-text').innerHTML = text;
    const c = $('coach');
    c.classList.add('hidden'); void c.offsetWidth; c.classList.remove('hidden');
    if (target) document.querySelectorAll(target).forEach((e) => e.classList.add('coach-target'));
  }

  showReplay(on) {
    $('replay-badge').classList.toggle('hidden', !on);
    document.body.classList.toggle('replaying', on);
  }

  adBlock(on) { $('ad-block').classList.toggle('hidden', !on); }

  show(id, overlay = false) {
    if (!overlay) document.querySelectorAll('.screen').forEach((s) => s.classList.add('hidden'));
    $(id).classList.remove('hidden');
  }
  hide(id) { $(id).classList.add('hidden'); }
  hideScreens() { document.querySelectorAll('.screen').forEach((s) => s.classList.add('hidden')); }

  // ------------------------------------------------ toss
  runToss(userTeam, oppTeam, done) {
    this.show('toss');
    const text = $('toss-text');
    $('toss-call').classList.remove('hidden');
    $('toss-choose').classList.add('hidden');
    $('toss-continue').classList.add('hidden');
    text.textContent = `${userTeam.name} captain, call it!`;
    document.querySelectorAll('[data-call]').forEach((b) => {
      b.onclick = () => {
        $('toss-call').classList.add('hidden');
        const coin = $('coin');
        coin.classList.remove('flip'); void coin.offsetWidth; coin.classList.add('flip');
        text.textContent = '...';
        const result = Math.random() < 0.5 ? 'heads' : 'tails';
        setTimeout(() => {
          if (result === b.dataset.call) {
            text.textContent = `It's ${result}! You won the toss. Bat or bowl?`;
            $('toss-choose').classList.remove('hidden');
            document.querySelectorAll('[data-choose]').forEach((c) => (c.onclick = () => done(c.dataset.choose === 'bat')));
          } else {
            const oppBats = Math.random() < 0.5;
            text.textContent = `It's ${result}. ${oppTeam.name} won the toss and chose to ${oppBats ? 'bat' : 'bowl'}.`;
            $('toss-continue').classList.remove('hidden');
            $('toss-go').onclick = () => done(!oppBats);
          }
        }, 1250);
      };
    });
  }

  // ------------------------------------------------ HUD
  showHud(on) { $('hud').classList.toggle('hidden', !on); }

  setControls(mode) {
    $('bat-controls').classList.toggle('hidden', mode !== 'bat');
    $('bowl-controls').classList.toggle('hidden', mode !== 'bowl');
  }

  updateHud(match) {
    const inn = match.inn;
    const bat = match.battingTeam, bowl = match.bowlingTeam;
    document.documentElement.style.setProperty('--team', bat.primary);
    $('sb-team').textContent = bat.code;
    $('sb-score').textContent = `${inn.runs}/${inn.wkts}`;
    $('sb-overs').innerHTML = `${match.oversText()}<small style="opacity:.6;margin-left:4px">/${match.oversOf(match.maxBalls)}</small>`;
    let info;
    if (match.target) {
      const need = match.target - inn.runs;
      const left = match.ballsLeft();
      info = need > 0 ? `Need <b style="color:#fff">${need}</b> off ${left} ball${left === 1 ? '' : 's'}${left > 0 ? `<br>RRR ${match.requiredRate().toFixed(2)}` : ''}` : 'Target reached!';
    } else {
      info = `CRR ${match.runRate().toFixed(2)}<br>vs ${bowl.code}`;
    }
    $('sb-info').innerHTML = `<span>${info}</span>`;
    const s = inn.batters[inn.striker], n = inn.batters[inn.nonStriker];
    $('pl-bat1').innerHTML = `<span><b>${s.name}</b> *</span><span>${s.runs} (${s.balls})</span>`;
    $('pl-bat1').className = 'pl on';
    $('pl-bat2').innerHTML = `<span>${n.name}</span><span>${n.runs} (${n.balls})</span>`;
    $('pl-bat2').className = 'pl';
    const bw = inn.bowlers[inn.bowler];
    const bi = bowl.players[inn.bowler].bowl;
    const label = bi.type === 'spin' ? (bi.dir === 'leg' ? 'Leg spin' : 'Off spin') : bi.type === 'fast' ? 'Fast' : 'Medium';
    $('pl-bowler').innerHTML = `<span>🎯 ${bw.name} <small style="opacity:.6">${label}</small></span><span>${bw.wkts}-${bw.runs} (${Math.floor(bw.balls / 6)}.${bw.balls % 6})</span>`;
    $('over-balls').innerHTML = inn.thisOver.map((b) => `<div class="ob ${b.kind}">${b.sym}</div>`).join('');
  }

  toast(text, cls = 'info', dur = 1800, sub = '') {
    const t = $('toast');
    t.className = cls;
    t.textContent = text;
    void t.offsetWidth;
    t.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => t.classList.remove('show'), dur);
    if (sub) this.sub(sub, dur + 400);
  }

  sub(text, dur = 2200) {
    const s = $('subtoast');
    s.textContent = text;
    s.classList.add('show');
    clearTimeout(this.subTimer);
    this.subTimer = setTimeout(() => s.classList.remove('show'), dur);
  }

  timing(text, cls) {
    const t = $('timing');
    t.textContent = text;
    t.className = cls + ' show';
    clearTimeout(this.timingTimer);
    this.timingTimer = setTimeout(() => t.classList.remove('show'), 900);
  }

  setRunState(state) {
    const b = $('run-btn');
    b.classList.toggle('hint', state === 'hint');
    b.classList.toggle('go', state === 'go');
  }

  setVariations(list, selected, onSelect) {
    const el = $('variations');
    el.innerHTML = '';
    list.forEach((v, i) => {
      const b = document.createElement('button');
      b.className = 'var' + (i === selected ? ' sel' : '');
      b.style.setProperty('--vc', v.color);
      b.innerHTML = `${pathIcon(v)}<span>${v.label}</span><small>${i + 1}</small>`;
      b.onpointerdown = (e) => { e.stopPropagation(); onSelect(i); };
      el.appendChild(b);
    });
  }

  showPace(on, lo, hi) {
    $('pace').classList.toggle('hidden', !on);
    if (on) {
      $('pace').classList.remove('locked');
      $('pace-lo').textContent = lo;
      $('pace-hi').textContent = hi;
    }
  }

  setPace(v, kmh, locked) {
    $('pace-cover').style.height = `${(1 - v) * 100}%`;
    $('pace-kmh').firstChild.textContent = kmh;
    $('pace').classList.toggle('locked', locked);
    $('pace').classList.toggle('max', v > 0.82);
  }
  showBowlerPicker(list, suggested, overLabel, onPick) {
    $('bp-over').textContent = overLabel;
    const el = $('bp-list');
    el.innerHTML = '';
    const typeName = (b) => (b.type === 'spin' ? (b.dir === 'leg' ? 'Leg-spin' : 'Off-spin') : b.type === 'fast' ? 'Fast' : 'Medium');
    list.forEach((o, n) => {
      const b = document.createElement('button');
      b.className = `bp-card t-${o.bowl.type}` + (o.i === suggested ? ' sug' : '');
      b.disabled = !o.ok;
      const stars = Math.round(o.bowl.skill * 5);
      b.innerHTML =
        `<small class="bp-key">${n + 1}</small>` +
        `<span class="bp-type">${typeName(o.bowl)}</span>` +
        `<b class="bp-name">${o.name}</b>` +
        `<span class="bp-stars">${'★'.repeat(stars)}<i>${'★'.repeat(5 - stars)}</i></span>` +
        `<span class="bp-fig">${o.overs}-${o.runs}-${o.wkts}</span>` +
        `<span class="bp-left">${o.ok ? `${o.left} over${o.left === 1 ? '' : 's'} left` : o.why}</span>`;
      b.onpointerdown = (e) => { e.stopPropagation(); e.preventDefault(); if (o.ok) onPick(o.i); };
      el.appendChild(b);
    });
    $('bowler-pick').classList.remove('hidden');
    $('bowl-btn').classList.add('hidden');
  }

  hideBowlerPicker() {
    $('bowler-pick').classList.add('hidden');
    $('bowl-btn').classList.remove('hidden');
  }

  setAimHint(on) {
    $('aim-hint').classList.toggle('hidden', !on);
    $('variations').classList.toggle('hidden', !on);
    $('side-btn').classList.toggle('hidden', !on);
  }

  setSide(side) {
    $('side-lbl').textContent = side > 0 ? 'OVER' : 'AROUND';
    $('side-btn').classList.toggle('around', side < 0);
  }
  setBowlBtn(label) { $('bowl-btn').firstChild.textContent = label; }

  // ------------------------------------------------ scorecards
  scorecard(match, inn) {
    const bat = match.teams[inn.batting], bowl = match.teams[inn.bowling];
    const rows = inn.batters
      .map((b, i) => ({ b, i }))
      .filter(({ b }) => b.batted)
      .map(({ b }) => `<tr><td>${b.name}<div class="how">${b.out ? b.how : 'not out'}</div></td><td class="num"><b>${b.runs}</b></td><td class="num">${b.balls}</td><td class="num">${b.fours}</td><td class="num">${b.sixes}</td><td class="num">${b.balls ? ((b.runs / b.balls) * 100).toFixed(0) : '-'}</td></tr>`)
      .join('');
    const brows = inn.bowlers
      .filter((b) => b.balls > 0)
      .map((b) => `<tr><td>${b.name}</td><td class="num">${Math.floor(b.balls / 6)}.${b.balls % 6}</td><td class="num">${b.runs}</td><td class="num"><b>${b.wkts}</b></td><td class="num">${(b.runs / (b.balls / 6)).toFixed(1)}</td></tr>`)
      .join('');
    return `
      <div class="ttl" style="background:${bat.primary}"><span>${bat.name}</span><span>${inn.runs}/${inn.wkts} (${match.oversText(inn)})</span></div>
      <table><tr><th>Batter</th><th class="num">R</th><th class="num">B</th><th class="num">4s</th><th class="num">6s</th><th class="num">SR</th></tr>${rows}</table>
      <div class="how">Extras: ${inn.extras}${inn.fow.length ? ' · FoW: ' + inn.fow.join(', ') : ''}</div>
      <table><tr><th>${bowl.name} bowling</th><th class="num">O</th><th class="num">R</th><th class="num">W</th><th class="num">Econ</th></tr>${brows}</table>`;
  }

  showBreak(match, onGo) {
    const inn = match.innings[0];
    const chasing = match.teams[1 - inn.batting];
    $('break-title').textContent = 'Innings Break';
    $('break-text').textContent = `${chasing.name} need ${inn.runs + 1} runs to win from ${match.overs} over${match.overs > 1 ? 's' : ''}.`;
    $('break-card').innerHTML = this.scorecard(match, inn);
    $('break-go').textContent = match.innings[0].batting === match.userTeam ? 'DEFEND IT!' : 'START CHASE';
    $('break-go').onclick = onGo;
    this.show('break');
  }

  showResult(match, onAgain, onMenu) {
    const r = match.result();
    const userWon = r.winner === match.userTeam;
    $('result-title').textContent = r.winner === -1 ? "It's a tie!" : userWon ? '🏆 Victory!' : 'Defeat';
    $('result-text').textContent = r.text;
    $('result-cards').innerHTML = `<div class="cards2"><div>${this.scorecard(match, match.innings[0])}</div><div>${this.scorecard(match, match.innings[1])}</div></div>`;
    $('result-coins').innerHTML = match.coinsEarned ? `+${match.coinsEarned} <span class="coin">●</span>` : '';
    $('again-btn').onclick = onAgain;
    $('menu-btn').onclick = onMenu;
    this.show('result');
  }

  showPause(match, { onResume, onQuit, onSound, soundOn }) {
    $('pause-card').innerHTML = match ? this.scorecard(match, match.inn) : '';
    $('resume-btn').onclick = onResume;
    $('quit-btn').onclick = onQuit;
    const sb = $('sound-btn');
    sb.textContent = `SOUND: ${soundOn ? 'ON' : 'OFF'}`;
    sb.onclick = () => { const on = onSound(); sb.textContent = `SOUND: ${on ? 'ON' : 'OFF'}`; };
    this.show('pause', true);
  }
}
