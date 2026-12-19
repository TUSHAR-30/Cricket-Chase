// Stadium video screens: live score, event animations (FOUR / SIX / WICKET), third-umpire states.
// Drawn on a canvas and shown on two screens in the stands (one shared texture).
import * as THREE from 'three';

const W = 640, H = 320;

export class BigScreen {
  constructor(scene) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    this.ctx = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    const screenMat = new THREE.MeshBasicMaterial({ map: this.tex, toneMapped: false });
    const frameMat = new THREE.MeshStandardMaterial({ color: '#15171c', roughness: 0.6, metalness: 0.3 });
    this.group = new THREE.Group();
    // main screen above the stands behind the batter's end, a second one at square leg
    for (const [x, z, ry, s] of [[0, 79, Math.PI, 1], [-79, 6, Math.PI / 2, 0.8]]) {
      const g = new THREE.Group();
      const w = 22 * s, h = 11 * s;
      const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 1.2, h + 1.2, 0.8), frameMat);
      frame.position.z = -0.45;
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(w, h), screenMat);
      const legs = new THREE.Mesh(new THREE.BoxGeometry(1, 10, 1), frameMat);
      legs.position.set(0, -h / 2 - 4.5, -0.6);
      g.add(frame, scr, legs);
      g.position.set(x, 20, z);
      g.rotation.y = ry;
      this.group.add(g);
    }
    this.mainPos = new THREE.Vector3(0, 20, 79);
    scene.add(this.group);
    this.mode = 'score';
    this.t = 0;
    this.redrawIn = 0;
    this.info = null;
  }

  /** score line from the match (called after every ball) */
  setScore(match) {
    const inn = match.inn;
    const bat = match.battingTeam, bowl = match.bowlingTeam;
    const s = inn.batters[inn.striker], ns = inn.batters[inn.nonStriker];
    const bw = inn.bowlers[inn.bowler];
    this.info = {
      code: bat.code, color: bat.primary, oppCode: bowl.code, runs: inn.runs, wkts: inn.wkts, overs: match.oversText(inn),
      maxOvers: match.overs, target: match.target, need: match.target ? match.target - inn.runs : null, left: match.ballsLeft(),
      crr: match.runRate(inn), rrr: match.requiredRate(),
      bat1: s ? `${s.name}  ${s.runs} (${s.balls})` : '', bat2: ns ? `${ns.name}  ${ns.runs} (${ns.balls})` : '',
      bowler: bw ? `${bw.name}  ${bw.wkts}-${bw.runs} (${match.oversOf(bw.balls)})` : '',
      thisOver: inn.thisOver.map((b) => b.sym),
    };
    if (this.mode === 'score') this.draw();
  }

  /** big animated message for a few seconds, then back to the score */
  flash(kind, text, sub = '', secs = 3) {
    this.mode = 'flash';
    this.msg = { kind, text, sub };
    this.modeT = secs;
    this.t = 0;
    this.draw();
  }

  /** third-umpire states: 'pending' | 'out' | 'notout' | 'review' (title, sub) */
  decision(state, sub = '') {
    this.mode = 'decision';
    this.dec = { state, sub };
    this.modeT = state === 'pending' || state === 'review' ? Infinity : 4;
    this.t = 0;
    this.draw();
  }

  toScore() { this.mode = 'score'; this.draw(); }

  update(dt) {
    this.t += dt;
    if (this.mode !== 'score') {
      this.modeT -= dt;
      if (this.modeT <= 0) { this.toScore(); return; }
      this.redrawIn -= dt;
      if (this.redrawIn <= 0) { this.redrawIn = 1 / 12; this.draw(); }
    }
  }

  draw() {
    const c = this.ctx;
    c.save();
    c.fillStyle = '#05070d';
    c.fillRect(0, 0, W, H);
    if (this.mode === 'score') this.drawScore(c);
    else if (this.mode === 'flash') this.drawFlash(c);
    else this.drawDecision(c);
    // LED pixel grid look
    c.fillStyle = 'rgba(0,0,0,0.22)';
    for (let y = 0; y < H; y += 4) c.fillRect(0, y, W, 1);
    c.restore();
    this.tex.needsUpdate = true;
  }

  drawScore(c) {
    const i = this.info;
    c.fillStyle = '#0d1630';
    c.fillRect(0, 0, W, H);
    c.fillStyle = '#ffd23f';
    c.font = '900 26px system-ui, sans-serif';
    c.textAlign = 'left';
    c.fillText('CRICKET CHASE', 22, 40);
    c.textAlign = 'right';
    c.fillStyle = '#9fb0d8';
    c.font = '700 20px system-ui, sans-serif';
    c.fillText('LIVE', W - 22, 38);
    c.fillStyle = '#ff3b4e';
    c.beginPath(); c.arc(W - 78, 31, 7, 0, Math.PI * 2); c.fill();
    if (!i) return;
    c.fillStyle = i.color;
    c.fillRect(22, 62, 150, 74);
    c.fillStyle = '#fff';
    c.textAlign = 'center';
    c.font = '900 40px system-ui, sans-serif';
    c.fillText(i.code, 97, 114);
    c.textAlign = 'left';
    c.font = '900 72px system-ui, sans-serif';
    const score = `${i.runs}/${i.wkts}`;
    c.fillText(score, 192, 124);
    const sw = c.measureText(score).width;
    c.font = '800 28px system-ui, sans-serif';
    c.fillStyle = '#ffd23f';
    c.fillText(`${i.overs} / ${i.maxOvers} ov`, 192 + sw + 18, 122);
    c.fillStyle = '#cfd8ee';
    c.font = '700 24px system-ui, sans-serif';
    c.fillText(i.bat1 + '*', 26, 178);
    c.fillText(i.bat2, 26, 210);
    c.fillStyle = '#9fb0d8';
    c.fillText(i.bowler, 26, 244);
    c.textAlign = 'right';
    c.fillStyle = '#fff';
    c.font = '800 24px system-ui, sans-serif';
    if (i.target) {
      c.fillText(`NEED ${Math.max(0, i.need)} OFF ${i.left}`, W - 24, 178);
      c.fillStyle = '#ffd23f';
      c.fillText(`RRR ${i.rrr === Infinity ? '-' : i.rrr.toFixed(2)}`, W - 24, 210);
    } else {
      c.fillText(`RUN RATE ${i.crr.toFixed(2)}`, W - 24, 178);
    }
    // this over
    let x = W - 24;
    for (let k = i.thisOver.length - 1; k >= 0; k--) {
      const sym = i.thisOver[k];
      const col = sym === 'W' ? '#e0253a' : sym === '4' || sym === '6' ? '#1fa85b' : '#2a3557';
      c.fillStyle = col;
      c.beginPath(); c.arc(x - 18, 282, 18, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#fff';
      c.font = '800 17px system-ui, sans-serif';
      c.textAlign = 'center';
      c.fillText(sym, x - 18, 288);
      x -= 42;
    }
    c.textAlign = 'left';
    c.fillStyle = '#6f7fa8';
    c.font = '700 18px system-ui, sans-serif';
    c.fillText('THIS OVER', 26, 288);
  }

  drawFlash(c) {
    const m = this.msg, t = this.t;
    const pal = { four: ['#0f7a3c', '#4dff95'], six: ['#7a5a00', '#ffd23f'], out: ['#7a0d1a', '#ff5a6c'], info: ['#13306e', '#9fd3ff'] }[m.kind] || ['#13306e', '#fff'];
    // pulsing rays
    c.fillStyle = pal[0];
    c.fillRect(0, 0, W, H);
    c.save();
    c.translate(W / 2, H / 2);
    c.rotate(t * 0.6);
    c.fillStyle = 'rgba(255,255,255,0.08)';
    for (let k = 0; k < 12; k++) {
      c.rotate(Math.PI / 6);
      c.beginPath(); c.moveTo(0, 0); c.lineTo(W, -60); c.lineTo(W, 60); c.closePath(); c.fill();
    }
    c.restore();
    const s = 1 + Math.max(0, 0.35 - t) * 1.4 + Math.sin(t * 6) * 0.03;
    c.save();
    c.translate(W / 2, H / 2 - 10);
    c.scale(s, s);
    c.textAlign = 'center';
    c.font = 'italic 900 112px system-ui, sans-serif';
    c.lineWidth = 10;
    c.strokeStyle = 'rgba(0,0,0,0.45)';
    c.strokeText(m.text, 0, 36);
    c.fillStyle = pal[1];
    c.fillText(m.text, 0, 36);
    c.restore();
    if (m.sub) {
      c.textAlign = 'center';
      c.fillStyle = '#fff';
      c.font = '800 28px system-ui, sans-serif';
      c.fillText(m.sub, W / 2, H - 34);
    }
  }

  drawDecision(c) {
    const d = this.dec, t = this.t;
    c.textAlign = 'center';
    if (d.state === 'pending' || d.state === 'review') {
      c.fillStyle = '#10204a';
      c.fillRect(0, 0, W, H);
      c.fillStyle = '#9fb0d8';
      c.font = '800 30px system-ui, sans-serif';
      c.fillText(d.state === 'review' ? 'DRS REVIEW' : 'THIRD UMPIRE', W / 2, 70);
      const on = Math.floor(t * 2.5) % 2 === 0;
      c.fillStyle = on ? '#ffd23f' : '#c99a00';
      c.font = 'italic 900 64px system-ui, sans-serif';
      c.fillText('DECISION', W / 2, 160);
      c.fillText('PENDING', W / 2, 230);
      c.fillStyle = '#cfd8ee';
      c.font = '700 24px system-ui, sans-serif';
      c.fillText(d.sub, W / 2, 285);
      return;
    }
    const out = d.state === 'out';
    c.fillStyle = out ? '#b0101f' : '#0f8a43';
    c.fillRect(0, 0, W, H);
    const s = 1 + Math.max(0, 0.3 - t) * 2;
    c.save();
    c.translate(W / 2, H / 2);
    c.scale(s, s);
    c.fillStyle = '#fff';
    c.font = 'italic 900 128px system-ui, sans-serif';
    c.fillText(out ? 'OUT' : 'NOT OUT', 0, 40);
    c.restore();
    c.fillStyle = 'rgba(255,255,255,.85)';
    c.font = '800 26px system-ui, sans-serif';
    c.fillText(d.sub, W / 2, H - 28);
  }
}
