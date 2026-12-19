import { TEAMS } from './teams.js';
import { LEVELS, BATS, KITS, Save, starRules } from './progress.js';
import { analysisTab } from './analysis.js';
import { AIM_PAD } from './constants.js';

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
    // extra scorecard tabs (pause, innings break, result)
    this.extraTabs = (match) => { const t = analysisTab(match); return t ? [t] : []; };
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
    $('cr-title').textContent = won ? (stars === 3 ? 'Perfect!' : 'Well played!') : 'Try again!';
    const cb = $('cr-banner');
    cb.textContent = won ? '✔ CHALLENGE COMPLETE' : '✘ CHALLENGE FAILED';
    cb.className = 'res-banner ' + (won ? 'win' : 'lose');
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
  coach(text, target, { ready = false } = {}) {
    document.querySelectorAll('.coach-target').forEach((e) => e.classList.remove('coach-target'));
    if (!text) { $('coach').classList.add('hidden'); return; }
    $('coach-text').innerHTML = text;
    this.coachReady(ready);
    const c = $('coach');
    c.classList.add('hidden'); void c.offsetWidth; c.classList.remove('hidden');
    if (target) document.querySelectorAll(target).forEach((e) => e.classList.add('coach-target'));
  }

  /** the tip's READY button (shown while the bowler waits for you) */
  coachReady(on) { $('coach-ready').classList.toggle('hidden', !on); }

  /** "now!": a control bursts for a moment, at the moment to use it */
  coachPulse(sel) {
    document.querySelectorAll(sel).forEach((e) => {
      e.classList.remove('now-pulse'); void e.offsetWidth; e.classList.add('now-pulse');
      setTimeout(() => e.classList.remove('now-pulse'), 1100);
    });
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

  // ------------------------------------------------ DRS prompt
  /** ask the user whether to review; calls back with true/false (timeout = accept) */
  showDrs(title, sub, secs, cb) {
    const el = $('drs-prompt');
    $('drs-title').textContent = title;
    $('drs-sub').textContent = sub;
    el.classList.remove('hidden');
    const fill = $('drs-fill');
    fill.style.transition = 'none'; fill.style.width = '100%';
    void fill.offsetWidth;
    fill.style.transition = `width ${secs}s linear`; fill.style.width = '0%';
    let done = false;
    const finish = (yes) => {
      if (done) return;
      done = true;
      el.classList.add('hidden');
      clearTimeout(this.drsTimer);
      this.drsAnswer = null;
      cb(yes);
    };
    this.drsAnswer = finish;
    $('drs-yes').onclick = () => finish(true);
    $('drs-no').onclick = () => finish(false);
    clearTimeout(this.drsTimer);
    this.drsTimer = setTimeout(() => finish(false), secs * 1000);
  }

  hideDrs() { if (this.drsAnswer) this.drsAnswer(false); }

  /** drop a pending prompt without answering (leaving the match) */
  cancelDrs() { clearTimeout(this.drsTimer); this.drsAnswer = null; $('drs-prompt').classList.add('hidden'); }

  // ------------------------------------------------ highlights
  /** hl: Highlights store; play(list, mode, title) starts the theatre */
  showHighlights(hl, play) {
    const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    // older clips (no structured fields) fall back to their one-line description
    const tagOf = (c) => c.tag || ({ wicket: 'WICKET', boundary: c.desc.includes('SIX') ? 'SIX' : 'FOUR', milestone: '50', review: 'REVIEW' }[c.key] || '•');
    const cls = (t) => ({ WICKET: 'w', SIX: 's6', FOUR: 's4', 50: 'ms', 100: 'ms', REVIEW: 'rv' }[t] || 'n');
    const row = (c, i) => {
      const t = tagOf(c);
      const title = c.what ? `${esc(c.batter)} · ${esc(c.what)}` : esc(c.desc);
      const sub = c.over ? `Over ${esc(c.over)} · ${esc(c.bowler)} to ${esc(c.batter)}` : '';
      return `<button class="hl-row" data-i="${i}"><span class="hl-tag t-${cls(t)}">${t}</span>`
        + `<span class="hl-txt"><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span><span class="hl-play">▶</span></button>`;
    };
    const tabs = [
      { label: 'Key moments', n: hl.keys.length, key: 'keys' },
      { label: 'Last balls', n: hl.recent.length, key: 'recent' },
      { label: 'By player', key: 'players' },
    ];
    const body = $('hl-body'), bar = $('hl-tabs');
    const empty = (icon, text) => `<div class="hl-empty"><div>${icon}</div><p>${text}</p></div>`;
    const draw = (sel) => {
      bar.innerHTML = tabs.map((t, i) => `<button class="${i === sel ? 'sel' : ''}" data-t="${i}">${t.label}${t.n != null ? ` <small>${t.n}</small>` : ''}</button>`).join('');
      bar.querySelectorAll('button').forEach((b) => { b.onclick = () => draw(+b.dataset.t); });
      const k = tabs[sel].key;
      if (k === 'players') {
        const ps = hl.players();
        body.innerHTML = ps.length
          ? `<div class="hl-players">${ps.map((p) => {
            const mine = hl.keys.filter((c) => c.batter === p.name);
            const count = (t) => mine.filter((c) => tagOf(c) === t).length;
            const bits = [['SIX', 's6'], ['FOUR', 's4'], ['WICKET', 'w']].filter(([t]) => count(t)).map(([t, c]) => `<span class="hl-tag t-${c}">${count(t)} × ${t}</span>`).join('');
            return `<button class="hl-player" data-p="${esc(p.name)}"><span class="hl-pname">${esc(p.name)}</span><span class="hl-pbits">${bits}</span><span class="hl-pplay">▶ Watch ${p.n} moment${p.n > 1 ? 's' : ''}</span></button>`;
          }).join('')}</div>`
          : empty('🏏', 'No highlights yet. Boundaries and wickets will show up here.');
        body.querySelectorAll('.hl-player').forEach((b) => {
          b.onclick = () => play(hl.keys.filter((c) => c.batter === b.dataset.p), 'player', `${b.dataset.p}: innings highlights`);
        });
        return;
      }
      const list = k === 'keys' ? hl.keys : [...hl.recent].reverse();
      const secs = Math.round(list.reduce((t, c) => t + (c.dur || 4) + 1.5, 0));
      body.innerHTML = list.length
        ? (k === 'keys' ? `<button class="hl-all"><span class="hl-all-icon">▶</span><span><b>Play all highlights</b><small>${list.length} moment${list.length > 1 ? 's' : ''} · about ${secs}s</small></span></button>` : '')
          + `<div class="hl-list">${list.map(row).join('')}</div>`
        : empty(k === 'keys' ? '🏏' : '⏱', k === 'keys' ? 'Boundaries, wickets and milestones will show up here.' : 'Bowl a few balls first.');
      const all = body.querySelector('.hl-all');
      if (all) all.onclick = () => play(list, 'broadcast', 'Match highlights');
      body.querySelectorAll('.hl-row').forEach((b) => { b.onclick = () => play([list[+b.dataset.i]], 'broadcast', 'Replay'); });
    };
    draw(hl.keys.length ? 0 : 1);
    this.show('highlights', true);
  }

  // ------------------------------------------------ settings
  /** joystick direction labels follow the camera: the off side is on the left from the bowler's end */
  setAimLabels(behind, hand = 1) {
    // (a left-hander's off side is the other way round)
    const l = document.querySelector('.jl-left'), r = document.querySelector('.jl-right');
    const offRight = behind === hand > 0;
    if (l) l.textContent = offRight ? 'LEG' : 'OFF';
    if (r) r.textContent = offRight ? 'OFF' : 'LEG';
    // the behind-the-batter view needs the middle of the screen clear for the ball's flight
    document.body.classList.toggle('batcam', !!behind);
  }

  showCamBtn(on) {
    $('cam-btn').classList.toggle('hidden', !on);
    document.body.classList.toggle('camui', !!on); // makes room for it in the top-right corner
  }

  /** brief label under the camera button after a switch */
  camTag(text) {
    const el = $('cam-tag');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this.camTagTimer);
    this.camTagTimer = setTimeout(() => el.classList.remove('show'), 1400);
  }

  showSettings(onChange) {
    const st = Save.data.settings;
    const defs = [
      { key: 'sound', label: 'Sound', get: () => Save.data.sound !== false, opts: [[true, 'On'], [false, 'Off']] },
      { key: 'volume', label: 'Volume', opts: [[0.4, 'Low'], [0.7, 'Medium'], [1, 'High']] },
      { key: 'replays', label: 'Replays', hint: 'Sixes, wickets and close calls', opts: [['key', 'Key moments'], ['off', 'Off']] },
      { key: 'batCam', label: 'Batting camera', hint: 'You can also press C or tap the camera button', opts: [['behind', 'Behind batter'], ['eye', "Batter's eye"], ['broadcast', 'Broadcast']] },
      { key: 'pip', label: 'Batters window', hint: 'Side view of the runners', opts: [[true, 'On'], [false, 'Off']] },
      { key: 'scenes', label: 'Cut-scenes', hint: 'Walk-offs, physio, celebrations', opts: [[true, 'On'], [false, 'Off']] },
      { key: 'time', label: 'Match time', opts: [['day', 'Day'], ['night', 'Night'], ['random', 'Random']] },
      { key: 'quality', label: 'Graphics', opts: [['auto', 'Auto'], ['low', 'Low'], ['high', 'High']] },
    ];
    const el = $('set-rows');
    const draw = () => {
      el.innerHTML = defs.map((d) => {
        const cur = d.get ? d.get() : st[d.key];
        return `<div class="set-row"><div class="set-lbl">${d.label}${d.hint ? `<small>${d.hint}</small>` : ''}</div><div class="seg">${
          d.opts.map(([v, l], i) => `<button data-k="${d.key}" data-i="${i}" class="${v === cur ? 'on' : ''}">${l}</button>`).join('')}</div></div>`;
      }).join('');
      el.querySelectorAll('.seg button').forEach((b) => {
        b.onclick = () => {
          const d = defs.find((x) => x.key === b.dataset.k);
          const v = d.opts[+b.dataset.i][0];
          if (d.key === 'sound') Save.data.sound = v; else st[d.key] = v;
          Save.write();
          onChange(d.key, v);
          draw();
        };
      });
    };
    draw();
    this.show('settings', true);
  }

  // ------------------------------------------------ how to play (swipeable cards)
  showHowto() {
    const track = $('ht-track'), cards = track.children, n = cards.length;
    const dots = $('ht-dots');
    dots.innerHTML = Array.from({ length: n }, (_, i) => `<i data-i="${i}"></i>`).join('');
    let idx = 0;
    const go = (i) => {
      idx = Math.max(0, Math.min(n - 1, i));
      track.style.transform = `translateX(${-idx * 100}%)`;
      dots.querySelectorAll('i').forEach((d, k) => d.classList.toggle('on', k === idx));
      $('ht-prev').disabled = idx === 0;
      $('ht-next').disabled = idx === n - 1;
      $('ht-go').textContent = idx === n - 1 ? "LET'S PLAY" : 'NEXT';
    };
    $('ht-prev').onclick = () => go(idx - 1);
    $('ht-next').onclick = () => go(idx + 1);
    $('ht-go').onclick = () => (idx === n - 1 ? this.hide('howto') : go(idx + 1));
    dots.querySelectorAll('i').forEach((d) => { d.onclick = () => go(+d.dataset.i); });
    // swipe
    let sx = null;
    track.onpointerdown = (e) => { sx = e.clientX; };
    track.onpointerup = (e) => {
      if (sx == null) return;
      const dx = e.clientX - sx; sx = null;
      if (Math.abs(dx) > 40) go(idx + (dx < 0 ? 1 : -1));
    };
    this.howtoKeys = (e) => {
      if ($('howto').classList.contains('hidden')) return;
      if (e.key === 'ArrowRight') go(idx + 1);
      if (e.key === 'ArrowLeft') go(idx - 1);
    };
    window.removeEventListener('keydown', this._htk);
    this._htk = this.howtoKeys;
    window.addEventListener('keydown', this._htk);
    go(0);
    this.show('howto', true);
  }

  // ------------------------------------------------ toss
  runToss(userTeam, oppTeam, done) {
    // clear last toss's animation first: re-showing the screen would otherwise replay the flip
    // before the user has even called
    $('coin').classList.remove('flip');
    $('coin').querySelector('.coin-face').textContent = '?';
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
        // the face lands on the result as the spin finishes
        setTimeout(() => { coin.querySelector('.coin-face').textContent = result === 'heads' ? 'H' : 'T'; }, 600);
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

  /**
   * What the batting controls show: 'ready' (footwork, aim and the shot buttons; no RUN yet), 'shot'
   * (shot played: nothing more to press) and 'run' (the ball's in play: just RUN, bigger)
   */
  setBatPhase(phase) { $('bat-controls').dataset.phase = phase; }

  /** hide batting controls that haven't been taught yet ({ aim, loft, move, block }: true = locked) */
  setBatLocks(l = {}) {
    const c = $('bat-controls');
    for (const k of ['aim', 'loft', 'move', 'block']) c.classList.toggle('no-' + k, !!l[k]);
  }

  /** the BACK button: shown while a called run can still be called off */
  setBackState(on) {
    if (on === this.backOn) return;
    this.backOn = on;
    $('back-btn').classList.toggle('hidden', !on);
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
      b.innerHTML = `${pathIcon(v)}<span class="v-full">${v.label}</span><span class="v-short">${v.short || v.label}</span><small>${i + 1}</small>`;
      b.title = v.label;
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
  showBowlerPicker(list, suggested, overLabel, tip, onPick) {
    $('bp-over').textContent = overLabel;
    $('bp-tip').textContent = tip || '';
    $('bp-tip').classList.toggle('hidden', !tip);
    const el = $('bp-list');
    el.innerHTML = '';
    const typeName = (b) => (b.type === 'spin' ? (b.dir === 'leg' ? 'LEG SPIN' : 'OFF SPIN') : b.type === 'fast' ? 'FAST' : 'MEDIUM');
    list.forEach((o, n) => {
      const b = document.createElement('button');
      b.className = `bp-row t-${o.bowl.type}` + (o.i === suggested ? ' sug' : '');
      b.disabled = !o.ok;
      const stars = Math.round(o.bowl.skill * 5);
      // one pip per over of his quota: filled = bowled
      const pips = Array.from({ length: Math.min(o.max, 10) }, (_, k) => `<i class="${k < o.done ? 'used' : ''}"></i>`).join('');
      b.innerHTML =
        `<span class="bp-badge">${typeName(o.bowl)}</span>` +
        `<span class="bp-who"><b>${o.name}</b><span class="bp-stars">${'★'.repeat(stars)}<i>${'★'.repeat(5 - stars)}</i></span></span>` +
        `<span class="bp-fig"><b>${o.overs}-${o.runs}-${o.wkts}</b>` +
        (o.ok ? `<span class="bp-pips">${pips}</span>` : `<span class="bp-why">${o.why}</span>`) + '</span>' +
        (o.i === suggested ? '<span class="bp-sug">SUGGESTED</span>' : '') +
        `<small class="bp-key">${n + 1}</small>`;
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

  setAimHint(on, hand = 1) {
    $('aim-hint').classList.toggle('hidden', !on);
    if (on && this.aimPadHand !== hand) { this.aimPadHand = hand; drawAimPad($('aim-pad-c'), hand); } // OFF / LEG for this batter
    $('aim-pad').classList.toggle('hidden', !on);
    $('variations').classList.toggle('hidden', !on);
    $('side-btn').classList.toggle('hidden', !on);
  }

  /** the dot on the line-and-length pad at the current target (world x, z) */
  setAimPadDot(x, z) {
    const u = (x - AIM_PAD.xL) / (AIM_PAD.xR - AIM_PAD.xL), v = (z - AIM_PAD.zT) / (AIM_PAD.zB - AIM_PAD.zT);
    const d = $('aim-pad-dot');
    d.style.left = `${(u * 100).toFixed(2)}%`; d.style.top = `${(v * 100).toFixed(2)}%`;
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

  /** tab strip + one scrolling body (avoids two scorecards side by side and nested scrollbars) */
  renderTabs(el, tabs, sel = 0) {
    sel = Math.min(sel, tabs.length - 1);
    const bar = tabs.length > 1
      ? `<div class="tabs">${tabs.map((t, i) => `<button class="tab${i === sel ? ' sel' : ''}" data-i="${i}" style="--tc:${t.color || '#ffd23f'}">${t.label}</button>`).join('')}</div>`
      : '';
    el.innerHTML = `${bar}<div class="tab-body">${tabs[sel].html}</div>`;
    el.querySelectorAll('.tab').forEach((b) => { b.onclick = () => this.renderTabs(el, tabs, +b.dataset.i); });
    if (tabs[sel].init) tabs[sel].init(el.querySelector('.tab-body'));
  }

  /** one tab per innings played (latest first unless told otherwise), plus any extra tabs (e.g. analysis) */
  inningsTabs(match, extra = []) {
    const tabs = match.innings
      .filter((inn) => !inn.virtual)
      .map((inn) => {
        const t = match.teams[inn.batting];
        return { label: `${t.name} ${inn.runs}/${inn.wkts}`, color: t.primary, html: this.scorecard(match, inn), inn };
      });
    return tabs.concat(extra);
  }

  showBreak(match, onGo) {
    const inn = match.innings[0];
    const chasing = match.teams[1 - inn.batting];
    $('break-title').textContent = 'Innings Break';
    $('break-text').textContent = `${chasing.name} need ${inn.runs + 1} runs to win from ${match.overs} over${match.overs > 1 ? 's' : ''}.`;
    this.renderTabs($('break-card'), this.inningsTabs(match, this.extraTabs ? this.extraTabs(match) : []));
    $('break-go').textContent = match.innings[0].batting === match.userTeam ? 'DEFEND IT!' : 'START CHASE';
    $('break-go').onclick = onGo;
    this.show('break');
  }

  showResult(match, onAgain, onMenu) {
    const r = match.result();
    const userWon = r.winner === match.userTeam;
    $('result-title').textContent = r.winner === -1 ? "It's a tie!" : userWon ? '🏆 Victory!' : 'Defeat';
    const rb = $('result-banner');
    rb.textContent = r.winner === -1 ? 'MATCH TIED' : userWon ? '✔ YOU WON' : '✘ YOU LOST';
    rb.className = 'res-banner ' + (r.winner === -1 ? 'tie' : userWon ? 'win' : 'lose');
    $('result-text').textContent = r.text;
    const tabs = this.inningsTabs(match, this.extraTabs ? this.extraTabs(match) : []);
    // open on the user's own batting card
    const mine = tabs.findIndex((t) => t.inn && t.inn.batting === match.userTeam);
    this.renderTabs($('result-cards'), tabs, window.__resTab ?? Math.max(0, mine));
    $('result-coins').innerHTML = match.coinsEarned ? `+${match.coinsEarned} <span class="coin">●</span>` : '';
    $('again-btn').onclick = onAgain;
    $('menu-btn').onclick = onMenu;
    this.show('result');
  }

  showPause(match, { onResume, onQuit, onSettings }) {
    if (match) {
      const tabs = this.inningsTabs(match, this.extraTabs ? this.extraTabs(match) : []);
      const cur = tabs.findIndex((t) => t.inn === match.inn);
      this.renderTabs($('pause-card'), tabs, Math.max(0, cur));
    } else $('pause-card').innerHTML = '';
    $('resume-btn').onclick = onResume;
    $('quit-btn').onclick = onQuit;
    $('settings-btn').onclick = onSettings;
    this.show('pause', true);
  }
}

/**
 * The line-and-length pad: the batter's half of the pitch from above, as the bowler looks down it
 * (batter's stumps at the top, off side on the left), with the length bands named.
 */
function drawAimPad(c, hand = 1) {
  const x = c.getContext('2d'), W = c.width, H = c.height;
  const X = (wx) => ((wx - AIM_PAD.xL) / (AIM_PAD.xR - AIM_PAD.xL)) * W, Y = (wz) => ((wz - AIM_PAD.zT) / (AIM_PAD.zB - AIM_PAD.zT)) * H;
  x.clearRect(0, 0, W, H);
  x.fillStyle = '#2b7a40'; x.fillRect(0, 0, W, H);
  const pl = X(1.52), pr = X(-1.52);
  x.fillStyle = '#d9c89c'; x.fillRect(pl, 0, pr - pl, H);
  const bands = [[10.06, 7.9, 'YORKER'], [7.9, 6, 'FULL'], [6, 4, 'GOOD'], [4, 1.8, 'SHORT'], [1.8, AIM_PAD.zB, 'BOUNCER']];
  x.textAlign = 'center'; x.textBaseline = 'middle';
  bands.forEach(([a, b, name], i) => {
    if (i % 2 === 0) { x.fillStyle = 'rgba(120,90,40,.16)'; x.fillRect(pl, Y(a), pr - pl, Y(b) - Y(a)); }
    x.fillStyle = 'rgba(60,44,18,.72)'; x.font = `900 ${name.length > 6 ? 22 : 25}px system-ui, sans-serif`;
    x.fillText(name, W / 2, (Y(a > 9 ? 8.84 : a) + Y(b)) / 2); // the yorker's name below the crease line
    x.strokeStyle = 'rgba(70,52,22,.25)'; x.lineWidth = 2;
    x.beginPath(); x.moveTo(pl, Y(b)); x.lineTo(pr, Y(b)); x.stroke();
  });
  // creases and the stumps
  x.strokeStyle = '#fff'; x.lineWidth = 3;
  x.beginPath(); x.moveTo(pl, Y(8.84)); x.lineTo(pr, Y(8.84)); x.stroke();
  x.beginPath(); x.moveTo(X(1.32), Y(10.06)); x.lineTo(X(-1.32), Y(10.06)); x.stroke();
  x.setLineDash([6, 8]); x.strokeStyle = 'rgba(255,255,255,.35)'; x.lineWidth = 2;
  x.beginPath(); x.moveTo(X(0), Y(10.06)); x.lineTo(X(0), H); x.stroke(); x.setLineDash([]);
  x.fillStyle = '#fff';
  for (const s of [-0.11, 0, 0.11]) { x.beginPath(); x.arc(X(s), Y(10.06), 4, 0, Math.PI * 2); x.fill(); }
  x.font = '900 21px system-ui, sans-serif'; x.lineWidth = 4; x.strokeStyle = 'rgba(0,0,0,.55)'; x.fillStyle = '#fff';
  for (const [t, u] of hand > 0 ? [['OFF', 0.16], ['LEG', 0.84]] : [['LEG', 0.16], ['OFF', 0.84]]) { x.strokeText(t, W * u, H - 16); x.fillText(t, W * u, H - 16); }
}
