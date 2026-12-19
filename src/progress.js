// Challenge levels, shop items and the player's saved progress.
import { Platform } from './platform.js';

// type: 'chase' = you bat and chase `target`; 'defend' = you bowl, opponent chases `target`.
const L = (type, target, balls, wickets, diff, title, tut) => ({ type, target, balls, wickets, diff, title, tut });
export const LEVELS = [
  L('chase', 5, 12, 3, 'easy', 'First Steps', 'bat1'), // the very first match: a gentle target and a spare wicket
  L('chase', 12, 12, 2, 'easy', 'Find the Gaps', 'bat2'),
  L('defend', 15, 12, 2, 'easy', 'Ball in Hand', 'bowl1'),
  L('chase', 15, 12, 2, 'easy', 'Warm Up', 'bat3'),
  L('defend', 16, 12, 2, 'easy', 'Line and Length'),
  L('chase', 20, 12, 2, 'medium', 'Power Play'),
  L('chase', 24, 18, 3, 'medium', 'Building an Innings'),
  L('defend', 18, 12, 2, 'medium', 'Pace Attack'),
  L('chase', 14, 6, 1, 'medium', 'Last Over Thriller'),
  L('defend', 15, 12, 3, 'medium', 'Tight Spell'),
  L('chase', 30, 18, 3, 'medium', 'Turning the Screw'),
  L('chase', 36, 24, 3, 'medium', 'Four Over Blitz'),
  L('defend', 12, 6, 2, 'medium', 'Death Over'),
  L('chase', 18, 6, 2, 'medium', 'Six Hitter'),
  L('defend', 24, 18, 3, 'medium', 'Choke the Runs'),
  L('chase', 45, 30, 4, 'medium', 'Anchor Role'),
  L('chase', 20, 12, 1, 'hard', 'One Life'),
  L('defend', 20, 18, 4, 'hard', 'Strike Bowler'),
  L('chase', 40, 24, 3, 'hard', 'Pressure Cooker'),
  L('defend', 10, 6, 2, 'hard', 'Hold Your Nerve'),
  L('chase', 24, 12, 3, 'hard', 'Slog Overs'),
  L('defend', 30, 24, 4, 'hard', 'Captain’s Spell'),
  L('chase', 55, 36, 5, 'hard', 'Big Chase'),
  L('chase', 16, 6, 2, 'hard', 'Final Over'),
  L('defend', 14, 12, 3, 'hard', 'Yorker Machine'),
  L('chase', 60, 36, 4, 'hard', 'Semi-Final'),
  L('defend', 8, 6, 1, 'hard', 'Eight to Defend'),
  L('chase', 30, 12, 3, 'hard', 'Carnage'),
  L('defend', 40, 36, 5, 'hard', 'Defend the Title'),
  L('chase', 75, 48, 5, 'hard', 'The Grand Final'),
].map((l, i) => ({ ...l, id: i + 1 }));

export function starRules(level) {
  if (level.type === 'chase') {
    const spare = Math.max(1, Math.ceil(level.balls * 0.2));
    return ['Win the chase', `Win with ${spare}+ balls to spare`, `…and lose no wickets`];
  }
  return ['Defend the target', `Concede ${Math.floor((level.target - 1) * 0.7)} or fewer`, `Bowl them out or concede ${Math.floor((level.target - 1) * 0.4)} or fewer`];
}

/** r: { won, runs, wkts, ballsLeft } (runs/wkts of the chasing side) */
export function starsFor(level, r) {
  if (!r.won) return 0;
  if (level.type === 'chase') {
    const spare = Math.max(1, Math.ceil(level.balls * 0.2));
    if (r.ballsLeft >= spare && r.wkts === 0) return 3;
    if (r.ballsLeft >= spare) return 2;
    return 1;
  }
  const allOut = r.wkts >= level.wickets;
  if (allOut || r.runs <= Math.floor((level.target - 1) * 0.4)) return 3;
  if (r.runs <= Math.floor((level.target - 1) * 0.7)) return 2;
  return 1;
}

export const BATS = [
  { id: 'classic', name: 'Classic Willow', color: '#e9d3a2', grip: '#232428', sticker: '#151515', stickerHi: '#c9ccd2', power: 1.0, cost: 0 },
  { id: 'panther', name: 'Panther Black', color: '#2b2b30', grip: '#d4a017', sticker: '#d4a017', stickerHi: '#f1f1f1', power: 1.03, cost: 300 },
  { id: 'ember', name: 'Ember', color: '#e2552d', grip: '#1b1b1b', sticker: '#1b1b1b', stickerHi: '#ffd8a8', power: 1.05, cost: 700 },
  { id: 'gold', name: 'Gold Rush', color: '#f3c74b', grip: '#6b3d00', sticker: '#3a2200', stickerHi: '#fff3c4', power: 1.08, cost: 1500 },
  { id: 'neon', name: 'Neon Strike', color: '#39ffb0', grip: '#ff2bd6', sticker: '#141414', stickerHi: '#ff2bd6', power: 1.11, cost: 3000 },
];

export const KITS = [
  { id: 'default', name: 'Team Colours', primary: null, trousers: null, cost: 0 },
  { id: 'midnight', name: 'Midnight', primary: '#1b1f3b', trousers: '#0b0d1c', cost: 250 },
  { id: 'sunset', name: 'Sunset', primary: '#ff6a3d', trousers: '#5c1e0c', cost: 400 },
  { id: 'emerald', name: 'Emerald', primary: '#12a150', trousers: '#063d1f', cost: 600 },
  { id: 'royal', name: 'Royal Gold', primary: '#d9a21b', trousers: '#3a2a07', cost: 1000 },
  { id: 'arctic', name: 'Arctic', primary: '#e9f3ff', trousers: '#8fa6c4', cost: 1500 },
];

export const REVIVE_COST = 100;

const DEFAULT = () => ({ v: 1, coins: 0, stars: {}, bat: 'classic', bats: ['classic'], kit: 'default', kits: ['default'], tut: {}, sound: true, team: 0, played: 0, settings: DEFAULT_SETTINGS() });
export const DEFAULT_SETTINGS = () => ({ volume: 1, replays: 'key', quality: 'auto', time: 'day', scenes: true, pip: true, batCam: 'behind' });

export const Save = {
  data: DEFAULT(),
  load() {
    const d = Platform.load();
    this.data = { ...DEFAULT(), ...(d || {}) };
    this.data.settings = { ...DEFAULT_SETTINGS(), ...((d && d.settings) || {}) };
    return this.data;
  },
  write() { Platform.save(this.data); },

  stars(id) { return this.data.stars[id] || 0; },
  totalStars() { return Object.values(this.data.stars).reduce((a, b) => a + b, 0); },
  unlocked(id) { return id === 1 || this.stars(id - 1) > 0; },
  completedCount() { return LEVELS.filter((l) => this.stars(l.id) > 0).length; },
  nextLevel() {
    const first = LEVELS.find((l) => this.unlocked(l.id) && this.stars(l.id) === 0);
    return first || LEVELS[LEVELS.length - 1];
  },
  bat() { return BATS.find((b) => b.id === this.data.bat) || BATS[0]; },
  kit() { return KITS.find((k) => k.id === this.data.kit) || KITS[0]; },
  addCoins(n) { this.data.coins = Math.max(0, this.data.coins + Math.round(n)); },
  reportProgress() { Platform.progress((this.completedCount() / LEVELS.length) * 100); },
};
