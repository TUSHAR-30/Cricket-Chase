// Match analysis graphics (drawn to canvases, returned as data URLs for the scorecard tabs):
// wagon wheel, pitch map, runs per over (Manhattan) and run-rate worm.

const C = (w, h) => {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
};
const runColor = (e) => (e.wkt ? '#ff4d5e' : e.runs >= 6 ? '#ffd23f' : e.runs === 4 ? '#4dff95' : e.runs > 0 ? '#7fb2ff' : '#8a93a8');

/** lines from the batter to where each scoring shot went */
export function wagonWheel(log, color = '#7fb2ff') {
  const S = 260, [c, x] = C(S, S), R = S / 2 - 8, cx = S / 2, cy = S / 2;
  x.fillStyle = '#1d6b34';
  x.beginPath(); x.arc(cx, cy, R, 0, Math.PI * 2); x.fill();
  x.strokeStyle = 'rgba(255,255,255,.5)'; x.lineWidth = 2; x.stroke();
  x.setLineDash([4, 5]); x.strokeStyle = 'rgba(255,255,255,.35)';
  x.beginPath(); x.arc(cx, cy, R * 0.45, 0, Math.PI * 2); x.stroke(); x.setLineDash([]);
  x.fillStyle = '#d8c79a'; x.fillRect(cx - 4, cy - 26, 8, 52);
  // the batter's end is at the bottom of the pitch strip, so straight hits go up the picture
  for (const e of log) {
    if (!e.shot || e.runs === 0) continue;
    const d = Math.min(1, e.shot.d / 64) * R;
    const ex = cx + Math.sin(e.shot.a) * d, ey = cy + 20 - Math.cos(e.shot.a) * d;
    x.strokeStyle = runColor(e); x.lineWidth = e.runs >= 4 ? 2.5 : 1.6;
    x.beginPath(); x.moveTo(cx, cy + 20); x.lineTo(ex, ey); x.stroke();
  }
  x.fillStyle = color; x.beginPath(); x.arc(cx, cy + 20, 4, 0, Math.PI * 2); x.fill();
  return c.toDataURL();
}

/** where each delivery pitched, seen from above (batter at the top) */
export function pitchMap(log) {
  const Wd = 150, Hh = 300, [c, x] = C(Wd, Hh);
  x.fillStyle = '#1d6b34'; x.fillRect(0, 0, Wd, Hh);
  const sx = (v) => Wd / 2 - v * 32, sz = (z) => 14 + ((11 - z) / 22) * (Hh - 28); // world x to the left = off side
  x.fillStyle = '#d8c79a'; x.fillRect(sx(1.5), sz(11), 3 * 32, sz(-11) - sz(11));
  x.strokeStyle = '#fff'; x.lineWidth = 1.5;
  for (const z of [8.84, -8.84]) { x.beginPath(); x.moveTo(sx(1.5), sz(z)); x.lineTo(sx(-1.5), sz(z)); x.stroke(); }
  x.fillStyle = '#fff';
  for (const z of [10.06, -10.06]) x.fillRect(Wd / 2 - 4, sz(z) - 2, 8, 4);
  // length bands
  x.fillStyle = 'rgba(255,255,255,.55)'; x.font = '700 9px system-ui'; x.textAlign = 'left';
  for (const [z, l] of [[7.2, 'FULL'], [4.5, 'GOOD'], [1.5, 'SHORT']]) x.fillText(l, 3, sz(z));
  for (const e of log) {
    if (!e.pb) continue;
    x.fillStyle = runColor(e);
    x.beginPath(); x.arc(sx(e.pb.x), sz(e.pb.z), e.wkt ? 5 : 3.6, 0, Math.PI * 2); x.fill();
    if (e.wkt) { x.strokeStyle = '#fff'; x.lineWidth = 1; x.stroke(); }
  }
  return c.toDataURL();
}

/** runs per over for each innings, side by side bars, wickets as red dots */
export function manhattan(innings, colors) {
  const Wd = 300, Hh = 170, [c, x] = C(Wd, Hh);
  const overs = Math.max(1, ...innings.map((inn) => Math.ceil(inn.log.filter((e) => !e.extra).length / 6)));
  const per = innings.map((inn) => {
    const o = [];
    for (const e of inn.log) { const k = e.o; o[k] = o[k] || { r: 0, w: 0 }; o[k].r += e.runs + (e.extra ? 1 : 0); if (e.wkt) o[k].w++; }
    return o;
  });
  const max = Math.max(6, ...per.flat().filter(Boolean).map((o) => o.r));
  const L = 24, B = Hh - 18, gw = (Wd - L - 6) / overs, bw = Math.min(14, gw / (innings.length + 0.6));
  axes(x, L, B, Wd, max, 'RUNS PER OVER');
  per.forEach((o, i) => {
    for (let k = 0; k < overs; k++) {
      if (!o[k]) continue;
      const h = (o[k].r / max) * (B - 18), x0 = L + k * gw + gw / 2 - (innings.length * bw) / 2 + i * bw;
      x.fillStyle = colors[i]; x.fillRect(x0, B - h, bw - 1, h);
      for (let w = 0; w < o[k].w; w++) { x.fillStyle = '#ff4d5e'; x.beginPath(); x.arc(x0 + bw / 2, B - h - 6 - w * 9, 3.5, 0, Math.PI * 2); x.fill(); }
    }
  });
  x.fillStyle = '#9fb0d8'; x.font = '700 9px system-ui'; x.textAlign = 'center';
  for (let k = 0; k < overs; k++) if (overs <= 12 || k % 2 === 1) x.fillText(String(k + 1), L + k * gw + gw / 2, Hh - 5);
  return c.toDataURL();
}

/** cumulative runs ball by ball (the "worm") */
export function worm(innings, colors, maxBalls = 0) {
  const Wd = 300, Hh = 170, [c, x] = C(Wd, Hh);
  const series = innings.map((inn) => {
    let r = 0, b = 0; const pts = [[0, 0]]; const wk = [];
    for (const e of inn.log) { r += e.runs + (e.extra ? 1 : 0); if (!e.extra) b++; pts.push([b, r]); if (e.wkt) wk.push([b, r]); }
    return { pts, wk };
  });
  const maxB = Math.max(6, maxBalls, ...series.map((s) => s.pts[s.pts.length - 1][0]));
  const maxR = Math.max(10, ...series.map((s) => s.pts[s.pts.length - 1][1]));
  const L = 28, B = Hh - 18;
  axes(x, L, B, Wd, maxR, 'RUNS');
  series.forEach((s, i) => {
    x.strokeStyle = colors[i]; x.lineWidth = 2.5; x.beginPath();
    s.pts.forEach(([b, r], k) => { const px = L + (b / maxB) * (Wd - L - 8), py = B - (r / maxR) * (B - 18); if (k) x.lineTo(px, py); else x.moveTo(px, py); });
    x.stroke();
    for (const [b, r] of s.wk) { x.fillStyle = '#ff4d5e'; x.beginPath(); x.arc(L + (b / maxB) * (Wd - L - 8), B - (r / maxR) * (B - 18), 3.5, 0, Math.PI * 2); x.fill(); }
  });
  x.fillStyle = '#9fb0d8'; x.font = '700 9px system-ui'; x.textAlign = 'center';
  const overs = Math.ceil(maxB / 6);
  for (let o = 1; o <= overs; o++) if (overs <= 12 || o % 2 === 0) x.fillText(String(o), L + ((o * 6) / maxB) * (Wd - L - 8), Hh - 5);
  return c.toDataURL();
}

function axes(x, L, B, Wd, max, label) {
  x.fillStyle = '#0d1630'; x.fillRect(0, 0, Wd, B + 18);
  x.strokeStyle = 'rgba(255,255,255,.12)'; x.lineWidth = 1;
  x.fillStyle = '#6f7fa8'; x.font = '700 9px system-ui'; x.textAlign = 'right';
  const step = max > 40 ? 20 : max > 16 ? 5 : 2;
  for (let v = 0; v <= max; v += step) {
    const y = B - (v / max) * (B - 18);
    x.beginPath(); x.moveTo(L, y); x.lineTo(Wd - 4, y); x.stroke();
    x.fillText(String(v), L - 4, y + 3);
  }
  x.textAlign = 'left'; x.fillStyle = '#9fb0d8'; x.fillText(label, L, 10);
}

/** the "Analysis" tab for the scorecard screens */
export function analysisTab(match) {
  const inns = match.innings.filter((inn) => !inn.virtual && inn.log && inn.log.length);
  if (!inns.length) return null;
  const colors = inns.map((inn) => match.teams[inn.batting].primary);
  const head = (inn) => `<div class="an-h" style="--c:${match.teams[inn.batting].primary}">${match.teams[inn.batting].name}</div>`;
  const legend = '<div class="an-legend"><i style="--c:#8a93a8"></i>dot <i style="--c:#7fb2ff"></i>1-3 <i style="--c:#4dff95"></i>four <i style="--c:#ffd23f"></i>six <i style="--c:#ff4d5e"></i>wicket</div>';
  const html = `
    <div class="an-grid">
      ${inns.map((inn) => `<figure>${head(inn)}<img src="${wagonWheel(inn.log, match.teams[inn.batting].primary)}" alt="Wagon wheel"><figcaption>Wagon wheel</figcaption></figure>`).join('')}
      ${inns.map((inn) => `<figure>${head(inn)}<img class="an-pitch" src="${pitchMap(inn.log)}" alt="Pitch map"><figcaption>Pitch map (bowled at ${match.teams[inn.batting].code})</figcaption></figure>`).join('')}
      <figure class="an-wide"><img src="${manhattan(inns, colors)}" alt="Runs per over"></figure>
      <figure class="an-wide"><img src="${worm(inns, colors, match.maxBalls)}" alt="Run-rate worm"></figure>
    </div>${legend}`;
  return { label: '📊 Analysis', color: '#ffd23f', html };
}
