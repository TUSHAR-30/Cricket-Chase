// Match analysis graphics (drawn to canvases, returned as data URLs for the scorecard tabs):
// wagon wheel, pitch map, runs per over (Manhattan) and run-rate worm.

const C = (w, h) => {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
};
const runColor = (e) => (e.wkt ? '#ff4d5e' : e.runs >= 6 ? '#ffd23f' : e.runs === 4 ? '#4dff95' : e.runs > 0 ? '#7fb2ff' : '#8a93a8');

const K = 2; // drawn at twice the size they're shown at, so they stay crisp on high-DPI screens
const FONT = (px, w = 800) => `${w} ${px * K}px system-ui, -apple-system, Segoe UI, sans-serif`;

/**
 * Wagon wheel: the field from above as the bowler's-end camera sees it (batter near the top, straight
 * shots coming down, off side on the left, leg side on the right), a line from the batter to where
 * each scoring shot finished, and the runs scored in each of six zones around the edge.
 */
export function wagonWheel(log, color = '#7fb2ff') {
  const S = 360 * K, [c, x] = C(S, S), R = S / 2 - 34 * K, cx = S / 2, cy = S / 2;
  // outfield, a mown ring, the 30-yard circle and the pitch
  const g = x.createRadialGradient(cx, cy, R * 0.2, cx, cy, R);
  g.addColorStop(0, '#2f8a49'); g.addColorStop(1, '#1f6b37');
  x.fillStyle = g; x.beginPath(); x.arc(cx, cy, R, 0, Math.PI * 2); x.fill();
  x.strokeStyle = 'rgba(255,255,255,.75)'; x.lineWidth = 2 * K; x.stroke();
  x.setLineDash([5 * K, 6 * K]); x.strokeStyle = 'rgba(255,255,255,.35)'; x.lineWidth = 1.5 * K;
  x.beginPath(); x.arc(cx, cy, R * 0.45, 0, Math.PI * 2); x.stroke(); x.setLineDash([]);
  const by = cy - 14 * K; // the batter
  x.fillStyle = '#d8c79a'; x.fillRect(cx - 5 * K, by - 6 * K, 10 * K, 50 * K);
  // six zones (fine leg ... third man, clockwise from straight behind on the leg side)
  const zones = [0, 0, 0, 0, 0, 0];
  const zoneOf = (a) => Math.floor((((a + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) / (Math.PI / 3));
  for (const e of log) if (e.shot && e.runs > 0) zones[zoneOf(e.shot.a)] += e.runs;
  x.strokeStyle = 'rgba(255,255,255,.12)'; x.lineWidth = 1 * K;
  const toRope = (a) => { // from the batter along a, to the boundary
    const dx = -Math.sin(a), dy = Math.cos(a), oy = by - cy, b = oy * dy, t = -b + Math.sqrt(b * b - (oy * oy - R * R));
    return [cx + dx * t, by + dy * t];
  };
  for (let k = 0; k < 6; k++) { const [ex, ey] = toRope(-Math.PI + (k * Math.PI) / 3); x.beginPath(); x.moveTo(cx, by); x.lineTo(ex, ey); x.stroke(); }
  for (const e of log) {
    if (!e.shot || e.runs === 0) continue;
    const d = Math.min(1, e.shot.d / 64) * (R - 4 * K);
    const ex = cx - Math.sin(e.shot.a) * d, ey = by + Math.cos(e.shot.a) * d;
    x.strokeStyle = runColor(e); x.lineWidth = (e.runs >= 4 ? 3 : 2) * K; x.lineCap = 'round';
    x.beginPath(); x.moveTo(cx, by); x.lineTo(ex, ey); x.stroke();
  }
  x.fillStyle = color; x.strokeStyle = '#fff'; x.lineWidth = 2 * K;
  x.beginPath(); x.arc(cx, by, 6 * K, 0, Math.PI * 2); x.fill(); x.stroke();
  // zone totals round the rope
  x.textAlign = 'center'; x.textBaseline = 'middle';
  for (let k = 0; k < 6; k++) {
    const a = -Math.PI + ((k + 0.5) * Math.PI) / 3, rx = cx - Math.sin(a) * (R + 18 * K), ry = cy + Math.cos(a) * (R + 18 * K);
    x.fillStyle = zones[k] ? '#fff' : 'rgba(255,255,255,.35)'; x.font = FONT(15, 900);
    x.fillText(String(zones[k]), rx, ry);
  }
  x.fillStyle = 'rgba(255,255,255,.7)'; x.font = FONT(11, 900);
  x.fillText('OFF', cx - R * 0.72, cy - R * 0.05); x.fillText('LEG', cx + R * 0.72, cy - R * 0.05); // bowler's-end view: off side on the left
  return c.toDataURL();
}

/**
 * Where each delivery pitched, seen from the front: the bowler's-end view looking down the pitch at
 * the batter's stumps, in perspective (off side on the left, like the game camera).
 */
export function pitchMap(log) {
  const Wd = 360 * K, Hh = 300 * K, [c, x] = C(Wd, Hh);
  const ZC = -18, CH = 5.5; // eye behind the bowler's end, 5.5 m up
  const ZN = -0.5, ZF = 11.2; // nearest and farthest pitch drawn
  const yN = CH / (ZN - ZC), yF = CH / (ZF - ZC);
  // as big as fits: the near end at most 84% of the width, the whole pitch plus the stumps in the height
  const sc = Math.min((Hh - 40 * K) / (yN - yF + 0.75 / (10.06 - ZC)), (0.42 * Wd * (ZN - ZC)) / 1.5);
  const top = (Hh - (yN - yF) * sc + (0.75 / (10.06 - ZC)) * sc) / 2;
  const P = (px, z, h = 0) => { const dp = z - ZC; return [Wd / 2 - (px * sc) / dp, top + (CH / dp - yF) * sc - (h / dp) * sc]; };
  // grass with a little depth shading
  const sky = x.createLinearGradient(0, 0, 0, Hh);
  sky.addColorStop(0, '#1a5a2e'); sky.addColorStop(1, '#2a8045');
  x.fillStyle = sky; x.fillRect(0, 0, Wd, Hh);
  const quad = (x0, z0, x1, z1, fill) => {
    const a = P(x0, z0), b = P(x1, z0), cc = P(x1, z1), d = P(x0, z1);
    x.fillStyle = fill; x.beginPath(); x.moveTo(...a); x.lineTo(...b); x.lineTo(...cc); x.lineTo(...d); x.closePath(); x.fill();
  };
  quad(-1.5, ZN, 1.5, ZF, '#d9c89c');
  // length bands (stumps end first)
  const bands = [[10.06, 7.9, 'YORKER', 'rgba(255,255,255,.12)'], [7.9, 6, 'FULL', 'rgba(0,0,0,0)'], [6, 4, 'GOOD', 'rgba(255,255,255,.12)'], [4, 1.8, 'SHORT', 'rgba(0,0,0,0)'], [1.8, ZN, 'BOUNCER', 'rgba(255,255,255,.12)']];
  for (const [z0, z1, name, col] of bands) {
    quad(-1.5, z0, 1.5, z1, col);
    const [lx, ly0] = P(1.5, z0), [, ly1] = P(1.5, z1);
    x.strokeStyle = 'rgba(0,0,0,.18)'; x.lineWidth = 1 * K;
    const [ax, ay] = P(-1.5, z1), [bx2, by2] = P(1.5, z1); x.beginPath(); x.moveTo(ax, ay); x.lineTo(bx2, by2); x.stroke();
  }
  // creases: popping and bowling crease, return creases
  x.strokeStyle = '#fff'; x.lineWidth = 2 * K;
  const line = (x0, z0, x1, z1) => { x.beginPath(); x.moveTo(...P(x0, z0)); x.lineTo(...P(x1, z1)); x.stroke(); };
  line(-1.5, 8.84, 1.5, 8.84); line(-1.32, 10.06, 1.32, 10.06);
  line(-1.32, 8.84, -1.32, ZF); line(1.32, 8.84, 1.32, ZF);
  for (const [z0, z1, name] of bands) {
    const zm = z0 > 9 ? 9.45 : (z0 + z1) / 2, [lx, ly] = P(1.5, zm);
    x.fillStyle = 'rgba(60,45,20,.6)'; x.font = FONT(z0 > 7 ? 9 : 10, 900); x.textAlign = 'left'; x.textBaseline = 'middle';
    x.fillText(name, lx + 8 * K, ly);
  }
  // the stumps, standing up
  for (const dx of [0.11, 0, -0.11]) {
    const [sx0, sy0] = P(dx, 10.06), [, sy1] = P(dx, 10.06, 0.71);
    x.fillStyle = '#f4f4f4'; x.fillRect(sx0 - 2 * K, sy1, 4 * K, sy0 - sy1);
  }
  { const [l, yb] = P(0.13, 10.06, 0.72), [r] = P(-0.13, 10.06, 0.72); x.fillStyle = '#ffd23f'; x.fillRect(l, yb - 2 * K, r - l, 3 * K); }
  x.fillStyle = 'rgba(255,255,255,.8)'; x.font = FONT(11, 900); x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('OFF', Wd * 0.12, Hh / 2); x.fillText('LEG', Wd * 0.88, Hh / 2);
  // the deliveries: farther balls drawn smaller, flattened by the angle of view
  const ds = log.filter((e) => e.pb).map((e) => ({ e, z: Math.max(ZN + 0.15, Math.min(10.3, e.pb.z)), px: Math.max(-1.7, Math.min(1.7, e.pb.x)) }));
  ds.sort((p, q) => q.z - p.z);
  for (const { e, z, px } of ds) {
    const [u, v] = P(px, z), s = (30 / (z - ZC)) * (e.wkt ? 9 : 7.5) * K;
    x.fillStyle = runColor(e);
    x.beginPath(); x.ellipse(u, v, s, s * 0.62, 0, 0, Math.PI * 2); x.fill();
    x.strokeStyle = e.wkt ? '#fff' : 'rgba(0,0,0,.4)'; x.lineWidth = (e.wkt ? 2 : 1) * K; x.stroke();
  }
  return c.toDataURL();
}

/** runs per over for each innings, side by side bars, wickets as red dots */
export function manhattan(innings, colors) {
  const Wd = 560 * K, Hh = 300 * K, [c, x] = C(Wd, Hh);
  const overs = Math.max(1, ...innings.map((inn) => Math.ceil(inn.log.filter((e) => !e.extra).length / 6)));
  const per = innings.map((inn) => {
    const o = [];
    for (const e of inn.log) { const k = e.o; o[k] = o[k] || { r: 0, w: 0 }; o[k].r += e.runs + (e.extra ? 1 : 0); if (e.wkt) o[k].w++; }
    return o;
  });
  const max = Math.max(6, ...per.flat().filter(Boolean).map((o) => o.r));
  const L = 40 * K, B = Hh - 30 * K, gw = (Wd - L - 10 * K) / overs, bw = Math.min(26 * K, gw / (innings.length + 0.7));
  axes(x, L, B, Wd, max);
  per.forEach((o, i) => {
    for (let k = 0; k < overs; k++) {
      if (!o[k]) continue;
      const h = (o[k].r / max) * (B - 26 * K), x0 = L + k * gw + gw / 2 - (innings.length * bw) / 2 + i * bw;
      x.fillStyle = colors[i]; roundTop(x, x0 + K, B - h, bw - 2 * K, h, 4 * K);
      for (let w = 0; w < o[k].w; w++) { x.fillStyle = '#ff4d5e'; x.beginPath(); x.arc(x0 + bw / 2, B - h - 9 * K - w * 14 * K, 5.5 * K, 0, Math.PI * 2); x.fill(); }
    }
  });
  x.fillStyle = '#b9c6e6'; x.font = FONT(12); x.textAlign = 'center'; x.textBaseline = 'alphabetic';
  for (let k = 0; k < overs; k++) if (overs <= 12 || k % 2 === 1) x.fillText(String(k + 1), L + k * gw + gw / 2, Hh - 10 * K);
  return c.toDataURL();
}

/** cumulative runs ball by ball (the "worm") */
export function worm(innings, colors, maxBalls = 0) {
  const Wd = 560 * K, Hh = 300 * K, [c, x] = C(Wd, Hh);
  const series = innings.map((inn) => {
    let r = 0, b = 0; const pts = [[0, 0]]; const wk = [];
    for (const e of inn.log) { r += e.runs + (e.extra ? 1 : 0); if (!e.extra) b++; pts.push([b, r]); if (e.wkt) wk.push([b, r]); }
    return { pts, wk };
  });
  const maxB = Math.max(6, maxBalls, ...series.map((s) => s.pts[s.pts.length - 1][0]));
  const maxR = Math.max(10, ...series.map((s) => s.pts[s.pts.length - 1][1]));
  const L = 40 * K, B = Hh - 30 * K, W = Wd - L - 14 * K;
  axes(x, L, B, Wd, maxR);
  const px = (b) => L + (b / maxB) * W, py = (r) => B - (r / maxR) * (B - 26 * K);
  series.forEach((s, i) => {
    x.strokeStyle = colors[i]; x.lineWidth = 3.5 * K; x.lineJoin = 'round'; x.beginPath();
    s.pts.forEach(([b, r], k) => (k ? x.lineTo(px(b), py(r)) : x.moveTo(px(b), py(r))));
    x.stroke();
    for (const [b, r] of s.wk) { x.fillStyle = '#ff4d5e'; x.strokeStyle = '#fff'; x.lineWidth = 1.5 * K; x.beginPath(); x.arc(px(b), py(r), 6 * K, 0, Math.PI * 2); x.fill(); x.stroke(); }
  });
  x.fillStyle = '#b9c6e6'; x.font = FONT(12); x.textAlign = 'center'; x.textBaseline = 'alphabetic';
  const overs = Math.ceil(maxB / 6);
  for (let o = 1; o <= overs; o++) if (overs <= 12 || o % 2 === 0) x.fillText(String(o), px(o * 6), Hh - 10 * K);
  return c.toDataURL();
}

function roundTop(x, X, Y, w, h, r) {
  r = Math.min(r, w / 2, h);
  x.beginPath(); x.moveTo(X, Y + h); x.lineTo(X, Y + r); x.quadraticCurveTo(X, Y, X + r, Y);
  x.lineTo(X + w - r, Y); x.quadraticCurveTo(X + w, Y, X + w, Y + r); x.lineTo(X + w, Y + h); x.fill();
}

function axes(x, L, B, Wd, max) {
  x.clearRect(0, 0, Wd, B + 30 * K);
  x.strokeStyle = 'rgba(255,255,255,.1)'; x.lineWidth = 1 * K;
  x.fillStyle = '#8d9cc4'; x.font = FONT(12); x.textAlign = 'right'; x.textBaseline = 'middle';
  const step = max > 60 ? 20 : max > 24 ? 10 : max > 12 ? 4 : 2;
  for (let v = 0; v <= max; v += step) {
    const y = B - (v / max) * (B - 26 * K);
    x.beginPath(); x.moveTo(L, y); x.lineTo(Wd - 6 * K, y); x.stroke();
    x.fillText(String(v), L - 8 * K, y);
  }
  x.strokeStyle = 'rgba(255,255,255,.35)'; x.beginPath(); x.moveTo(L, B); x.lineTo(Wd - 6 * K, B); x.stroke();
}

/** headline numbers for one innings */
function inningsStats(inn) {
  let runs = 0, balls = 0, fours = 0, sixes = 0, dots = 0, wk = 0;
  for (const e of inn.log) {
    runs += e.runs + (e.extra ? 1 : 0);
    if (e.extra) continue;
    balls++;
    if (e.runs === 4) fours++; else if (e.runs >= 6) sixes++;
    if (!e.runs && !e.wkt) dots++;
    if (e.wkt) wk++;
  }
  const rr = balls ? (runs / balls) * 6 : 0;
  return [
    ['Runs', `${runs}/${wk}`], ['Run rate', rr.toFixed(2)], ['Fours', fours], ['Sixes', sixes],
    ['Dot balls', balls ? `${Math.round((dots / balls) * 100)}%` : '0%'], ['In boundaries', runs ? `${Math.round(((fours * 4 + sixes * 6) / runs) * 100)}%` : '0%'],
  ];
}

/**
 * The "Analysis" tab for the scorecard screens: one large chart at a time, picked from a row of
 * buttons, with the innings chosen above it and its headline numbers alongside.
 */
export function analysisTab(match) {
  const inns = match.innings.filter((inn) => !inn.virtual && inn.log && inn.log.length);
  if (!inns.length) return null;
  const team = (inn) => match.teams[inn.batting];
  const colors = inns.map((inn) => team(inn).primary);
  const VIEWS = [
    ['wagon', 'Wagon wheel', 'Where the runs were scored'],
    ['pitch', 'Pitch map', 'Where the bowlers landed it'],
    ['overs', 'Runs per over', 'Both innings, over by over'],
    ['worm', 'Progress', 'Runs as each innings went on'],
  ];
  const item = (c, t) => `<span><i style="--c:${c}"></i>${t}</span>`;
  const legendRuns = [['#8a93a8', 'Dot ball'], ['#7fb2ff', '1–3 runs'], ['#4dff95', 'Four'], ['#ffd23f', 'Six'], ['#ff4d5e', 'Wicket']].map(([c, t]) => item(c, t)).join('');
  const legendTeams = inns.map((inn) => item(team(inn).primary, team(inn).name)).join('') + item('#ff4d5e', 'Wicket');
  const html = `<div class="an">
    ${inns.length > 1 ? `<div class="seg an-inns">${inns.map((inn, i) => `<button data-inn="${i}" style="--tc:${team(inn).primary}">${team(inn).name} <small>${inn.runs}/${inn.wkts}</small></button>`).join('')}</div>` : ''}
    <div class="seg an-views">${VIEWS.map(([k, n]) => `<button data-view="${k}">${n}</button>`).join('')}</div>
    <div class="an-main">
      <div class="an-chart"><img alt=""></div>
      <div class="an-side"><p class="an-sub"></p><div class="an-stats"></div><div class="an-legend"></div></div>
    </div>
  </div>`;
  const cache = {};
  const init = (el) => {
    let inn = inns.length - 1, view = 'wagon';
    const draw = () => {
      const i = inns[inn];
      const key = view === 'overs' || view === 'worm' ? view : `${view}${inn}`;
      cache[key] = cache[key] || (view === 'wagon' ? wagonWheel(i.log, team(i).primary) : view === 'pitch' ? pitchMap(i.log)
        : view === 'overs' ? manhattan(inns, colors) : worm(inns, colors, match.maxBalls));
      const img = el.querySelector('.an-chart img');
      img.src = cache[key];
      img.className = `v-${view}`;
      const v = VIEWS.find((w) => w[0] === view);
      el.querySelector('.an-sub').textContent = view === 'pitch' ? `${v[2]} · ${match.teams[1 - i.batting].name} bowling` : view === 'wagon' ? `${v[2]} · ${team(i).name}` : v[2];
      el.querySelector('.an-legend').innerHTML = view === 'overs' || view === 'worm' ? legendTeams : legendRuns;
      el.querySelector('.an-stats').innerHTML = inningsStats(i).map(([k, val]) => `<div><b>${val}</b><span>${k}</span></div>`).join('');
      el.querySelector('.an-stats').style.setProperty('--tc', team(i).primary);
      el.querySelectorAll('[data-inn]').forEach((b) => b.classList.toggle('sel', +b.dataset.inn === inn));
      el.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('sel', b.dataset.view === view));
      el.querySelector('.an-inns')?.classList.toggle('dim', view === 'overs' || view === 'worm');
    };
    el.querySelectorAll('[data-inn]').forEach((b) => { b.onclick = () => { inn = +b.dataset.inn; draw(); }; });
    el.querySelectorAll('[data-view]').forEach((b) => { b.onclick = () => { view = b.dataset.view; draw(); }; });
    draw();
  };
  return { label: '📊 Analysis', color: '#ffd23f', html, init };
}
