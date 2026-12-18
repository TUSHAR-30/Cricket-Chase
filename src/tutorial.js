// In-game coaching for the first challenge levels.
import { Save } from './progress.js';

const SCRIPTS = {
  bat1: {
    balls: 3,
    on: {
      ball: (t) => t.ui.coach('The bowler is coming in… press <b>HIT</b> (or Space) just as the ball reaches your batter!', '.act.ground'),
      release: (t) => t.ui.coach('Now… <b>HIT!</b>', '.act.ground'),
      hit: (t, d) => d.user && t.ui.coach('Nice shot! Tap <b>RUN</b> (R) when it glows to steal a run.', '#run-btn'),
      runhint: (t) => t.ui.coach('Tap <b>RUN</b> now!', '#run-btn'),
    },
  },
  bat2: {
    balls: 2,
    on: {
      ball: (t) => t.ui.coach('Move into line with <b>◀ ▶</b> (← →) as the bowler runs in, then aim with the <b>joystick</b> (or W A S D) to hit into the gaps. <b>LOFT</b> (K) goes over the fielders — but can be caught!', '#shuffle, #joy-ring, .act.loft'),
      hit: (t) => t.ui.coach(null),
    },
  },
  bowl1: {
    balls: 2,
    on: {
      ball: (t) => t.ui.coach('Click the pitch or tap the <b>pitch pad</b> to place the <b>blue marker</b>, pick <b>Straight / Inswing / Outswing</b>, then press <b>BOWL</b>.', '#variations, #bowl-btn'),
      runup: (t) => t.ui.coach('Tap <b>BOWL</b> again to lock your <b>pace</b>! Higher = faster, but the red zone is less accurate.', '#pace, #bowl-btn'),
      release: (t) => t.ui.coach(null),
    },
  },
};

export class Tutorial {
  constructor(ui) {
    this.ui = ui;
    this.kind = null;
  }

  start(kind) {
    this.ui.coach(null);
    this.kind = kind && SCRIPTS[kind] && !Save.data.tut[kind] ? kind : null;
    this.balls = 0;
  }

  stop() {
    this.kind = null;
    this.ui.coach(null);
  }

  onEvent(name, data) {
    if (!this.kind) return;
    const sc = SCRIPTS[this.kind];
    if (name === 'ball') {
      this.balls++;
      if (this.balls > sc.balls) {
        Save.data.tut[this.kind] = true;
        Save.write();
        this.stop();
        return;
      }
    }
    const fn = sc.on[name];
    if (fn) fn(this, data || {});
  }
}
