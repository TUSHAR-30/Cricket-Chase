// Match state & cricket rules (no rendering).

function newInnings(team, battingIdx, bowlingIdx, bowlingTeam) {
  return {
    batting: battingIdx,
    bowling: bowlingIdx,
    runs: 0, wkts: 0, balls: 0, extras: 0,
    batters: team.players.map((p) => ({ name: p.name, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, how: '', batted: false })),
    bowlers: bowlingTeam.players.map((p) => ({ name: p.name, balls: 0, runs: 0, wkts: 0 })),
    striker: 0,
    nonStriker: 1,
    nextBat: 2,
    bowler: -1,
    lastBowler: -1,
    thisOver: [],
    fow: [],
    log: [], // per ball: over, pitch point, runs, wicket, shot direction (analysis graphics)
    reviews: { bat: 2, bowl: 2 }, // unsuccessful DRS reviews left per side
  };
}

export class Match {
  constructor({ overs, teams, userTeam, battingFirst, difficulty, challenge = null }) {
    this.overs = overs;
    this.teams = teams;           // [teamA, teamB]
    this.userTeam = userTeam;     // 0 or 1
    this.difficulty = difficulty;
    this.innings = [];
    this.inningsIdx = -1;
    this.battingFirst = battingFirst;
    this.maxBowlerOvers = Math.max(1, Math.ceil(overs / 5));
    this.maxBalls = overs * 6;
    this.maxWkts = 10;
    this.challenge = challenge;
    if (challenge) {
      // teams[userTeam] is the player. Skip straight to a chase of challenge.target.
      const userBats = challenge.type === 'chase';
      this.overs = Math.ceil(challenge.balls / 6);
      this.maxBalls = challenge.balls;
      this.maxWkts = challenge.wickets;
      this.maxBowlerOvers = 1;
      this.battingFirst = userBats ? 1 - userTeam : userTeam;
      this.startInnings();
      this.inn.runs = challenge.target - 1;
      this.inn.virtual = true;
      this.startInnings();
    } else {
      this.startInnings();
    }
  }

  /** extra life in a challenge: +1 wicket or +3 balls */
  revive(kind) {
    if (kind === 'wicket') this.maxWkts += 1;
    else this.maxBalls += 3;
    this.overs = Math.ceil(this.maxBalls / 6);
    const inn = this.inn;
    if (inn.balls % 6 === 0 && inn.thisOver.length) {
      inn.lastBowler = inn.bowler;
      inn.thisOver = [];
      this.pickBowler();
    }
  }

  oversOf(balls) { return balls % 6 ? `${Math.floor(balls / 6)}.${balls % 6}` : `${balls / 6}`; }

  get inn() { return this.innings[this.inningsIdx]; }
  get target() { return this.inningsIdx === 1 ? this.innings[0].runs + 1 : null; }
  get battingTeam() { return this.teams[this.inn.batting]; }
  get bowlingTeam() { return this.teams[this.inn.bowling]; }
  get userBatting() { return this.inn.batting === this.userTeam; }

  startInnings() {
    this.inningsIdx++;
    const bat = this.inningsIdx === 0 ? this.battingFirst : 1 - this.battingFirst;
    const inn = newInnings(this.teams[bat], bat, 1 - bat, this.teams[1 - bat]);
    inn.batters[0].batted = true;
    inn.batters[1].batted = true;
    this.innings.push(inn);
    this.pickBowler();
  }

  bowlersOf(team) {
    return team.players.map((p, i) => ({ p, i })).filter((x) => x.p.bowl);
  }

  pickBowler() {
    const inn = this.inn;
    const options = this.bowlersOf(this.bowlingTeam)
      .filter((x) => x.i !== inn.lastBowler && Math.floor(inn.bowlers[x.i].balls / 6) < this.maxBowlerOvers);
    const pool = options.length ? options : this.bowlersOf(this.bowlingTeam).filter((x) => x.i !== inn.lastBowler);
    // strike bowlers first, then rotate by fewest overs
    pool.sort((a, b) => (inn.bowlers[a.i].balls - inn.bowlers[b.i].balls) || (b.p.bowl.skill - a.p.bowl.skill));
    inn.bowler = pool[0].i;
  }

  /** every bowler of the fielding side with figures and whether they may bowl the next over */
  bowlerOptions() {
    const inn = this.inn;
    const all = this.bowlersOf(this.bowlingTeam);
    const underQuota = (x) => Math.floor(inn.bowlers[x.i].balls / 6) < this.maxBowlerOvers;
    const anyQuota = all.some((x) => x.i !== inn.lastBowler && underQuota(x));
    return all.map((x) => {
      const f = inn.bowlers[x.i];
      const last = x.i === inn.lastBowler;
      const quota = !underQuota(x);
      return {
        i: x.i, name: x.p.name, bowl: x.p.bowl,
        overs: this.oversOf(f.balls), runs: f.runs, wkts: f.wkts,
        left: Math.max(0, this.maxBowlerOvers - Math.floor(f.balls / 6)),
        max: this.maxBowlerOvers, done: Math.floor(f.balls / 6),
        ok: !last && (!quota || !anyQuota),
        why: last ? 'Bowled last over' : quota && anyQuota ? 'Quota done' : '',
      };
    });
  }

  get bowlerInfo() { return this.bowlingTeam.players[this.inn.bowler]; }

  ballsLeft() { return this.maxBalls - this.inn.balls; }

  /**
   * outcome: { runs, wide, wicket: {kind, outPlayer, fielder} | null, boundary }
   * runsSwap: whether odd runs were physically run (strike changes)
   */
  recordBall(o) {
    const inn = this.inn;
    const events = { overComplete: false, inningsOver: false, matchOver: false, newBatter: null };
    const legal = !o.wide;
    const extras = o.wide ? 1 : 0;
    const striker = inn.batters[inn.striker];
    const bowler = inn.bowlers[inn.bowler];

    inn.runs += o.runs + extras;
    inn.extras += extras;
    bowler.runs += o.runs + extras;
    if (legal) {
      inn.balls++;
      bowler.balls++;
      striker.balls++;
    }
    striker.runs += o.runs;
    if (o.boundary === 4) striker.fours++;
    if (o.boundary === 6) striker.sixes++;

    // symbol for this over
    let sym = o.wide ? 'Wd' : (o.runs === 0 ? '•' : String(o.runs));
    if (o.wicket) sym = 'W';
    inn.thisOver.push({ sym, kind: o.wicket ? 'w' : o.boundary ? 'b' : o.wide ? 'x' : 'r' });

    // strike rotation from runs actually run
    if (o.ranRuns % 2 === 1) [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];

    if (o.wicket) {
      const w = o.wicket;
      const outIdx = w.outPlayer;
      const b = inn.batters[outIdx];
      b.out = true;
      b.how = w.kind === 'caught' ? (w.fielder === bowler.name ? `c & b ${bowler.name}` : `c ${w.fielder} b ${bowler.name}`)
        : w.kind === 'bowled' ? `b ${bowler.name}`
        : w.kind === 'lbw' ? `lbw b ${bowler.name}`
        : w.kind === 'runout' ? `run out (${w.fielder})`
        : w.kind === 'stumped' ? `st ${w.fielder} b ${bowler.name}` : 'out';
      if (w.kind !== 'runout') bowler.wkts++;
      inn.wkts++;
      inn.fow.push(`${inn.runs}-${inn.wkts}`);
      if (inn.wkts < Math.min(10, this.maxWkts + 1) && inn.nextBat < 11) {
        const nb = inn.nextBat++;
        inn.batters[nb].batted = true;
        if (inn.striker === outIdx) inn.striker = nb; else inn.nonStriker = nb;
        events.newBatter = inn.batters[nb].name;
      }
    }

    if (legal && inn.balls % 6 === 0) {
      events.overComplete = true;
      [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
    }

    const chaseDone = this.inningsIdx === 1 && inn.runs >= this.target;
    if (inn.wkts >= this.maxWkts || inn.balls >= this.maxBalls || chaseDone) {
      events.inningsOver = true;
      if (this.inningsIdx === 1) events.matchOver = true;
    } else if (events.overComplete) {
      inn.lastBowler = inn.bowler;
      inn.thisOverDone = inn.thisOver;
      inn.thisOver = [];
      this.pickBowler();
    }
    return events;
  }

  oversText(inn = this.inn) {
    return `${Math.floor(inn.balls / 6)}.${inn.balls % 6}`;
  }

  runRate(inn = this.inn) {
    return inn.balls ? (inn.runs / (inn.balls / 6)) : 0;
  }

  requiredRate() {
    if (this.inningsIdx !== 1) return null;
    const need = this.target - this.inn.runs;
    const left = this.ballsLeft();
    return left > 0 ? need / (left / 6) : Infinity;
  }

  result() {
    const [a, b] = this.innings;
    const tA = this.teams[a.batting], tB = this.teams[b.batting];
    if (b.runs >= a.runs + 1) {
      const w = (this.maxWkts ?? 10) - b.wkts; // a challenge has fewer wickets than a full side
      return { winner: b.batting, text: `${tB.name} won by ${w} wicket${w === 1 ? '' : 's'}` + (this.ballsLeft() > 0 ? ` (${this.ballsLeft()} balls left)` : '') };
    }
    if (b.runs === a.runs) return { winner: -1, text: 'Match tied!' };
    const r = a.runs - b.runs;
    return { winner: a.batting, text: `${tA.name} won by ${r} run${r === 1 ? '' : 's'}` };
  }
}
