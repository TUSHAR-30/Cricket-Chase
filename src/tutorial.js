// In-game coaching for the first challenge levels.
import { Save } from './progress.js';
import { Platform } from './platform.js';

// phone / tablet or keyboard wording (the SDK's device type; a coarse pointer when testing outside it)
const touch = () => {
  const d = Platform.deviceType;
  return d ? d !== 'desktop' : matchMedia('(pointer: coarse)').matches;
};
const say = (phone, keys) => (touch() ? phone : keys);
// keys and buttons named in a tip look like the real thing: a coloured chip for an on-screen button,
// a keycap for a keyboard key
const btn = (label, kind) => `<span class="kc kc-${kind}">${label}</span>`;
const key = (...ks) => ks.map((k) => `<kbd>${k}</kbd>`).join('');

/*
 * Tips teach one thing where it's used, and stay on screen until that step is done. On a batting
 * tutorial ball the bowler waits at his mark until you're ready (tap READY, the button, or any key),
 * so you read at your own pace; the first balls are also bowled a little slower. When it's time to
 * act, the button itself pulses ("NOW") rather than the tip changing under you.
 *
 * Level 1 shows only HIT (and RUN once it's hit); level 2 adds aiming and LOFT; level 4 adds
 * footwork, BLOCK and the landing marker (see controlLocks in main.js).
 */
const SCRIPTS = {
  bat1: {
    balls: 3, hold: true, slow: 0.72,
    on: {
      ball: (t) => t.tip(say(`Tap ${btn('HIT', 'hit')} when the ball reaches you`, `Press ${key('Space')} when the ball reaches you`), '.act.ground'),
      release: (t) => t.ui.coachPulse('.act.ground'),
      hit: (t, d) => d.user && t.tip(say(`Great! Tap ${btn('RUN', 'run')} when it glows`, `Great! Press ${key('R')} when RUN glows`), '#run-btn'),
      runhint: (t) => t.ui.coachPulse('#run-btn'),
    },
  },
  bat2: {
    balls: 2, hold: true, slow: 0.85,
    on: {
      ball: (t) => (t.balls === 1
        ? t.tip(say(`Aim with the ${btn('joystick', 'joy')} to find gaps`, `Aim with ${key('W', 'A', 'S', 'D')} to find gaps`), '#joy-ring')
        : t.tip(say(`${btn('LOFT', 'loft')} hits it over the fielders`, `Press ${key('K')} to loft it over fielders`), '.act.loft')),
      release: (t) => t.ui.coachPulse(t.balls === 1 ? '.act.ground' : '.act.loft'),
      hit: (t) => t.ui.coach(null),
    },
  },
  bat3: {
    balls: 3, hold: true,
    on: {
      ball: (t) => (t.balls === 1
        ? t.tip(`The ball will bounce on the ${btn('orange marker', 'mark')}`)
        : t.balls === 2
          ? t.tip(say(`Hold ${btn('◀', 'move')} ${btn('▶', 'move')} to get in line`, `Hold ${key('←', '→')} to get in line`), '#shuffle')
          : t.tip(say(`${btn('BLOCK', 'block')} keeps a tough ball out`, `Press ${key('L')} to block a tough ball`), '.act.defend')),
      hit: (t) => t.ui.coach(null),
    },
  },
  bowl1: {
    balls: 2,
    on: {
      ball: (t) => t.tip(say(`Tap the ${btn('pitch pad', 'pad')} where it should bounce`, 'Click where the ball should bounce'), '#aim-pad'),
      aimed: (t) => t.tip(say(`Pick a delivery, then tap ${btn('BOWL', 'bowl')}`, `Pick a delivery, then press ${key('Space')}`), '#variations, #bowl-btn'),
      runup: (t) => t.tip(say(`Tap ${btn('BOWL', 'bowl')} again to set the pace`, `Press ${key('Space')} again to set the pace`), '#pace, #bowl-btn'),
      release: (t) => t.ui.coach(null),
    },
  },
};

export class Tutorial {
  constructor(ui, game) {
    this.ui = ui;
    this.game = game;
    this.kind = null;
  }

  /** show a tip; on a batting tutorial ball the bowler also waits at his mark until you're ready */
  tip(text, target) {
    const sc = SCRIPTS[this.kind];
    const hold = !!(sc && sc.hold && this.holdBall === this.balls && this.game && this.game.state === 'prep');
    this.ui.coach(text, target, { ready: hold });
    if (hold) this.game.holdForTip();
  }

  start(kind) {
    this.ui.coach(null);
    this.kind = kind && SCRIPTS[kind] && !Save.data.tut[kind] ? kind : null;
    this.balls = 0;
    if (this.game) this.game.tutSlow = 1;
  }

  stop() {
    this.kind = null;
    this.ui.coach(null);
    if (this.game) { this.game.tutSlow = 1; this.game.releaseTipHold(); }
  }

  onEvent(name, data) {
    if (!this.kind) return;
    const sc = SCRIPTS[this.kind];
    if (name === 'ball') {
      this.balls++;
      this.holdBall = this.balls;
      if (this.game) this.game.tutSlow = sc.slow || 1;
      if (this.balls > sc.balls) {
        Save.data.tut[this.kind] = true;
        Save.write();
        this.stop();
        return;
      }
    }
    if (name === 'aimed') { if (this.aimedAt === this.balls) return; this.aimedAt = this.balls; }
    const fn = sc.on[name];
    if (fn) fn(this, data || {});
  }
}
