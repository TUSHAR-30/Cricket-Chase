// Fictional teams and players.
const SURNAMES = [
  'Mehra', 'Rao', 'Khanna', 'Iyer', 'Bose', 'Gill', 'Patel', 'Nair', 'Desai', 'Joshi', 'Kulkarni', 'Sethi',
  'Malik', 'Sandhu', 'Pillai', 'Menon', 'Bhat', 'Chawla', 'Saini', 'Thakur', 'Verma', 'Hegde', 'Rawat', 'Dutta',
  'Walker', 'Fletcher', 'Hughes', 'Carter', 'Bennett', 'Okafor', 'Mensah', 'Lindqvist', 'Moreau', 'Silva',
  'Fernando', 'Perera', 'Hassan', 'Qureshi', 'Ahmed', 'Brooks', 'Dawson', 'Reid', 'Grant', 'Shaw', 'Holt',
];
const INITIALS = 'ABCDEGHJKLMNPRSTVY';

function seeded(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

function makePlayers(seed) {
  const r = seeded(seed);
  const used = new Set();
  const name = () => {
    let n;
    do { n = INITIALS[(r() * INITIALS.length) | 0] + '. ' + SURNAMES[(r() * SURNAMES.length) | 0]; } while (used.has(n));
    used.add(n);
    return n;
  };
  const roles = [
    { bat: 0.85, bowl: null },
    { bat: 0.82, bowl: null },
    { bat: 0.88, bowl: null },
    { bat: 0.8, bowl: { type: 'spin', dir: 'off', skill: 0.55 } },
    { bat: 0.72, bowl: null, keeper: true },
    { bat: 0.7, bowl: { type: 'medium', skill: 0.65 } },
    { bat: 0.6, bowl: { type: 'spin', dir: 'leg', skill: 0.75 } },
    { bat: 0.45, bowl: { type: 'fast', skill: 0.78 } },
    { bat: 0.35, bowl: { type: 'spin', dir: 'off', skill: 0.72 } },
    { bat: 0.25, bowl: { type: 'fast', skill: 0.8 } },
    { bat: 0.2, bowl: { type: 'fast', skill: 0.82 } },
  ];
  const players = roles.map((p) => ({ ...p, bat: Math.min(0.95, p.bat + (r() - 0.5) * 0.1), name: name(), skin: ['#8d5a3b', '#b07650', '#c58c5c', '#e0ac7e', '#6b4429', '#f1c9a5'][(r() * 6) | 0] }));
  // looks come from a separate random stream so names stay stable
  const q = seeded(seed * 7 + 11);
  const pickQ = (arr) => arr[(q() * arr.length) | 0];
  const numbers = new Set();
  for (const p of players) {
    let n;
    do { n = 1 + ((q() * 98) | 0); } while (numbers.has(n));
    numbers.add(n);
    p.look = {
      number: n,
      height: 0.94 + q() * 0.12,
      width: 0.92 + q() * 0.18,
      hair: pickQ(['short', 'short', 'spiky', 'bun', 'long', 'bald']),
      hairColor: pickQ(['#1a1410', '#2b1d14', '#3b2a1e', '#0e0e0e', '#5a3c22', '#a77b4a']),
      beard: q() < 0.35,
      shades: q() < 0.25,
      bands: q() < 0.35,
      longSleeve: q() < 0.15,
      head: p.keeper ? 'helmet' : pickQ(['cap', 'cap', 'hat', 'none', 'none']),
      stance: (q() * 3) | 0,
      arm: (q() - 0.5) * 0.4,
    };
  }
  // batting hand from its own random stream (names and looks above are unchanged): about a third left-handed
  const hq = seeded(seed * 13 + 5);
  for (const p of players) p.lefty = hq() < 0.32;
  // and every side has a couple of them in the top order
  while (players.slice(0, 7).filter((p) => p.lefty).length < 2) players[(hq() * 7) | 0].lefty = true;
  return players;
}

export const TEAMS = [
  { name: 'Thunder Hawks', code: 'THK', primary: '#1e5bd8', secondary: '#ffd23f', trousers: '#1b2f66' },
  { name: 'Crimson Tigers', code: 'CRT', primary: '#c8202f', secondary: '#ffcc66', trousers: '#5a0d14' },
  { name: 'Teal Cobras', code: 'TCB', primary: '#0aa5a8', secondary: '#ffffff', trousers: '#064d52' },
  { name: 'Royal Panthers', code: 'RYP', primary: '#6b2fbf', secondary: '#f6c945', trousers: '#2d124f' },
  { name: 'Desert Falcons', code: 'DSF', primary: '#f08a1c', secondary: '#1d1d1d', trousers: '#4a2a08' },
  { name: 'Night Owls', code: 'NTO', primary: '#23305a', secondary: '#9fd3ff', trousers: '#10152a' },
].map((t, i) => ({ ...t, players: makePlayers(1009 * (i + 3)) }));
