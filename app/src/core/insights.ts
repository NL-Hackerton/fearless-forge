import type { GameBucket, Snapshot, Team } from './types';
import { ROLES } from './types';

export interface Insight {
  id: string;
  title: string;
  text: string;
  /** Sample behind the statement, always shown next to it. */
  sample: string;
  strength: 'strong' | 'moderate' | 'thin';
}

const pct = (value: number) => `${Math.round(value * 100)}%`;

export const mmss = (seconds: number | null) =>
  seconds == null ? 'n/a' : `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;

function strength(n: number): Insight['strength'] {
  return n >= 40 ? 'strong' : n >= 15 ? 'moderate' : 'thin';
}

function bucketGames(team: Team, buckets: GameBucket[]): number {
  return buckets.reduce((sum, b) => sum + (team.byGame[b]?.games ?? 0), 0);
}

function countIn(byGame: Partial<Record<GameBucket, number>>, buckets: GameBucket[]): number {
  return buckets.reduce((sum, b) => sum + (byGame[b] ?? 0), 0);
}

const EARLY: GameBucket[] = ['1'];
const LATE: GameBucket[] = ['3', '4', '5'];

/** Plain-language, evidence-backed statements about one team's drafting. */
export function teamInsights(team: Team): Insight[] {
  const out: Insight[] = [];
  const games = team.games;

  const bans = Object.entries(team.bans).slice(0, 3);
  if (bans.length) {
    const [champion, ban] = bans[0];
    const g1 = ban.byGame['1'] ?? 0;
    out.push({
      id: 'top-ban',
      title: 'Most repeated ban',
      text:
        `${team.name} ban ${champion} in ${ban.n} of ${games} games (${pct(ban.n / games)}), ` +
        `${ban.phase1 === ban.n ? 'always' : `${ban.phase1} times`} in the first ban phase. ` +
        `In Game 1s it is banned ${g1} of ${team.byGame['1']?.games ?? 0} times. Next most banned: ` +
        bans
          .slice(1)
          .map(([c, b]) => `${c} (${b.n})`)
          .join(', ') +
        '.',
      sample: `${games} games`,
      strength: strength(games),
    });
  }

  const earlyGames = bucketGames(team, EARLY);
  const lateGames = bucketGames(team, LATE);
  const shifted = Object.entries(team.bans)
    .map(([champion, ban]) => ({
      champion,
      early: countIn(ban.byGame, EARLY) / Math.max(earlyGames, 1),
      late: countIn(ban.byGame, LATE) / Math.max(lateGames, 1),
      n: ban.n,
    }))
    .filter((b) => b.n >= 5)
    .sort((a, b) => Math.abs(b.early - b.late) - Math.abs(a.early - a.late))[0];
  if (shifted && lateGames > 0) {
    out.push({
      id: 'ban-shift',
      title: 'Ban priority shifts late in a series',
      text:
        `${shifted.champion} is banned in ${pct(shifted.early)} of their Game 1s but ${pct(shifted.late)} of Games 3-5. ` +
        (shifted.late < shifted.early
          ? 'By the later games the ban slot goes elsewhere, often because the champion is already locked by Fearless.'
          : 'They hold this ban for the deciding games.'),
      sample: `${earlyGames} Game 1s, ${lateGames} Games 3-5`,
      strength: strength(Math.min(earlyGames, lateGames * 2)),
    });
  }

  const early = team.byGame['1'];
  const lateComfort = LATE.map((b) => team.byGame[b]).filter(Boolean) as NonNullable<Team['byGame'][GameBucket]>[];
  if (early?.comfortRate != null && lateComfort.length) {
    const lateSlots = lateComfort.reduce((s, b) => s + b.games, 0);
    const comfortLate = lateComfort.reduce((s, b) => s + (b.comfortRate ?? 0) * b.games, 0) / Math.max(lateSlots, 1);
    const noveltyLate = lateComfort.reduce((s, b) => s + (b.noveltyRate ?? 0) * b.games, 0) / Math.max(lateSlots, 1);
    out.push({
      id: 'fearless-shift',
      title: 'How their picks change under Fearless',
      text:
        `In Game 1, ${pct(early.comfortRate)} of their picks are proven comfort picks (3+ earlier official games). ` +
        `In Games 3-5 that ${comfortLate < early.comfortRate - 0.02 ? 'falls to' : comfortLate > early.comfortRate + 0.02 ? 'rises to' : 'stays at'} ${pct(comfortLate)}, ` +
        `while first-time picks (no earlier official game on the champion) go from ${pct(early.noveltyRate ?? 0)} to ${pct(noveltyLate)}.`,
      sample: `${early.games} Game 1s, ${lateSlots} Games 3-5`,
      strength: strength(lateSlots),
    });
  }

  for (const role of ROLES) {
    const champs = Object.entries(team.rolePicks[role] ?? {});
    if (!champs.length) continue;
    const top = (buckets: GameBucket[]) =>
      champs
        .map(([c, byGame]) => ({ c, n: countIn(byGame, buckets) }))
        .filter((x) => x.n > 0)
        .sort((a, b) => b.n - a.n)
        .slice(0, 2);
    const g1 = top(EARLY);
    const late = top(LATE);
    if (!g1.length || !late.length || g1[0].c === late[0].c) continue;
    out.push({
      id: `role-${role}`,
      title: `${role[0].toUpperCase()}${role.slice(1)}: Game 1 vs. deciders`,
      text:
        `Game 1 ${role} picks lead with ${g1.map((x) => `${x.c} (${x.n})`).join(', ')}; ` +
        `in Games 3-5 they turn to ${late.map((x) => `${x.c} (${x.n})`).join(', ')}.`,
      sample: `${earlyGames} Game 1s, ${lateGames} Games 3-5`,
      strength: strength(Math.min(earlyGames, lateGames * 2)),
    });
  }

  const firstPicks = Object.entries(team.firstPicks).slice(0, 3);
  if (firstPicks.length && team.firstPickGames) {
    const order = team.order;
    out.push({
      id: 'first-pick',
      title: 'With first selection',
      text:
        `When they own first pick (${team.firstPickGames} games) they open with ` +
        firstPicks.map(([c, n]) => `${c} ${n}x`).join(', ') +
        `. Record: ${order.first.wins}-${order.first.games - order.first.wins} with first pick, ` +
        `${order.second.wins}-${order.second.games - order.second.wins} without.`,
      sample: `${team.firstPickGames} first-pick games`,
      strength: strength(team.firstPickGames),
    });
  }

  const respect = Object.entries(team.bansAgainst).slice(0, 3);
  if (respect.length) {
    out.push({
      id: 'respect-bans',
      title: 'What opponents fear',
      text:
        `Opponents most often ban ${respect.map(([c, n]) => `${c} (${n}, ${pct(n / games)})`).join(', ')} against them: ` +
        'the league already treats these as their power picks.',
      sample: `${games} games`,
      strength: strength(games),
    });
  }

  const m = team.macro;
  out.push({
    id: 'macro',
    title: 'Early-game context',
    text:
      `First dragon ${pct(m.firstDragonRate ?? 0)} (average ${mmss(m.firstDragonTime)} when they take it), ` +
      `first tower ${pct(m.firstTowerRate ?? 0)}, first blood ${pct(m.firstBloodRate ?? 0)}, ` +
      `${m.grubsPerGame.toFixed(1)} void grubs per game. When they secure the first Scuttle Crab it is on the top side ` +
      `${pct(m.scuttleTopRate ?? 0)} of the time (${m.scuttleGames} games), a proxy for where their jungler starts.`,
    sample: `${m.games} games`,
    strength: strength(m.games),
  });

  return out;
}

export function sampleLabel(snapshot: Snapshot): string {
  const s = snapshot.source;
  return `${s.games.toLocaleString('en-US')} official games, ${s.from} to ${s.to}`;
}
