import { describe, expect, it } from 'vitest';
import { advise } from './advisor';
import { draftEdge } from './edge';
import {
  DRAFT_ORDER,
  applyAction,
  availability,
  fearlessLocks,
  newSeries,
  seriesOver,
  setWinner,
  type SeriesState,
} from './fearless';
import { comfortPool, coverage, projectCliffs } from './pools';
import { mergeScrims, parseScrims } from './scrims';
import { decodeSeries, encodeSeries, scoutMarkdown } from './share';
import type { ChampionStat, Player, Role, Snapshot } from './types';

const champ = (ranged: boolean, role: Role): ChampionStat => ({
  picks: 10,
  wins: 5,
  bans: 0,
  presence: 0.1,
  roles: { [role]: { n: 10, w: 5 } },
  mainRole: role,
  rating: { [role]: 0 },
  tags: [],
  ranged,
});

const champions: Record<string, ChampionStat> = {
  Aatrox: champ(false, 'top'),
  Gnar: champ(true, 'top'),
  Renekton: champ(false, 'top'),
  Jayce: champ(true, 'top'),
  Rumble: champ(false, 'top'),
};
const filler = Array.from({ length: 20 }, (_, i) => `Filler${i}`);
filler.forEach((name) => (champions[name] = champ(true, 'mid')));

function player(id: string, role: Role, pool: Record<string, number>): Player {
  return {
    id,
    name: id,
    team: id.startsWith('u') ? 'U' : 'T',
    role,
    games: 50,
    pool: Object.fromEntries(Object.entries(pool).map(([c, n]) => [c, { n, w: Math.floor(n / 2), last: '2026-09-01', weight: n }])),
  };
}

/** Fill one whole game: the given picks for each side, filler for everything else. */
function playGame(series: SeriesState, gameIndex: number, usPicks: string[], themPicks: string[]): SeriesState {
  let state = series;
  let fill = 0;
  const queues = { us: [...usPicks], them: [...themPicks] };
  DRAFT_ORDER.forEach((step) => {
    const game = state.games[gameIndex];
    const who = (step.team === 'A') === (game.firstSelection === 'us') ? 'us' : 'them';
    let champion = step.type === 'pick' ? queues[who].shift() : undefined;
    while (!champion || availability(state, gameIndex, champion).state !== 'open') champion = `Filler${fill++}`;
    state = applyAction(state, gameIndex, champion);
  });
  return state;
}

describe('fearless rules', () => {
  it('locks every pick from earlier games for both teams, but not bans', () => {
    let series = newSeries('U', 'T', 5);
    series = playGame(series, 0, ['Rumble'], ['Gnar']);
    const bannedInG1 = series.games[0].actions[0]!;
    series = setWinner(series, 0, 'us');
    expect(fearlessLocks(series, 1).get('Rumble')).toMatchObject({ game: 1, by: 'us' });
    expect(availability(series, 1, 'Gnar')).toMatchObject({ state: 'locked' });
    expect(availability(series, 1, bannedInG1).state).toBe('open');
    expect(() => applyAction(series, 1, 'Rumble')).toThrow(/not available/);
  });

  it('gives the loser of a game first selection in the next one and stops at the clinch', () => {
    let series = newSeries('U', 'T', 3);
    series = playGame(series, 0, [], []);
    series = setWinner(series, 0, 'us');
    expect(series.games[1].firstSelection).toBe('them');
    series = playGame(series, 1, [], []);
    series = setWinner(series, 1, 'us');
    expect(seriesOver(series)).toBe(true);
    expect(series.games).toHaveLength(2);
  });

  it('uses the verified pick-priority order (6 bans, 6 picks, 4 bans, 4 picks)', () => {
    expect(DRAFT_ORDER.map((s) => s.type[0]).join('')).toBe('bbbbbbppppppbbbbpppp');
    expect(DRAFT_ORDER.filter((s) => s.type === 'pick').map((s) => s.team).join('')).toBe('ABBAABBAAB');
  });
});

describe('pools', () => {
  const top = player('t-top', 'top', { Aatrox: 6, Gnar: 4, Renekton: 2, Jayce: 1 });

  it('counts only champions with at least two games as comfort and tracks melee/ranged', () => {
    const pool = comfortPool(top, champions);
    expect(pool.map((c) => c.champion)).toEqual(['Aatrox', 'Gnar', 'Renekton']);
    const cov = coverage(pool, new Set(['Aatrox', 'Renekton']));
    expect(cov.share).toBeCloseTo(4 / 12);
    expect(cov.melee).toEqual({ total: 2, remaining: 0 });
  });

  it('projects the game where a pool falls under half its comfort weight', () => {
    const [projection] = projectCliffs({ us: [], them: [top] }, champions, new Set(), 1, 5);
    expect(projection.likelySpend.slice(0, 3)).toEqual(['Aatrox', 'Gnar', 'Renekton']);
    expect(projection.byGame.slice(0, 3)).toEqual([1, 0.5, 2 / 12]);
    expect(projection.cliffGame).toBe(3);
  });
});

describe('advisor', () => {
  it('separates uncontested comfort picks (save) from contested ones and offers steals', () => {
    const ours = player('u-top', 'top', { Rumble: 8, Aatrox: 5 });
    const theirs = player('t-top', 'top', { Aatrox: 9, Gnar: 3 });
    const advice = advise(newSeries('U', 'T', 5), 0, { us: [ours], them: [theirs] }, champions);
    expect(advice.saves.map((a) => a.champion)).toContain('Rumble');
    expect(advice.contested.map((a) => a.champion)).toContain('Aatrox');
    expect(advice.steals[0].champion).toBe('Aatrox');
    expect(advice.bans[0].champion).toBe('Aatrox');
    expect(advice.remainingGamesAfterThis).toBe(4);
  });
});

describe('share link', () => {
  it('round-trips a series plan', () => {
    let series = newSeries('U', 'T', 5);
    series = playGame(series, 0, ['Rumble'], ['Gnar']);
    series = setWinner(series, 0, 'them');
    expect(decodeSeries(encodeSeries(series))).toEqual(series);
    expect(decodeSeries('not-a-plan')).toBeNull();
  });
});

describe('draft edge', () => {
  it('reduces to team strength and side when no picks are made', () => {
    const snapshot = {
      model: { eloLogit: Math.log(10) / 400, draftWeight: 2, sideLogit: 0 },
      teams: { U: { elo: 1600 }, T: { elo: 1500 } },
      champions,
    } as unknown as Snapshot;
    const edge = draftEdge(snapshot, newSeries('U', 'T').games[0], { us: 'U', them: 'T' }, { us: [], them: [] });
    expect(edge.probability).toBeCloseTo(1 / (1 + 10 ** (-100 / 400)));
    expect(edge.probability).toBe(edge.baseline);
  });
});

describe('lane form breakdown', () => {
  it('assigns each pick to the lane of the roster player who plays it and flags first-time picks', () => {
    const top = player('u-top', 'top', { Rumble: 8 });
    const mid = player('u-mid', 'mid', { Filler0: 3 });
    const snapshot = {
      model: { eloLogit: Math.log(10) / 400, draftWeight: 2, sideLogit: 0 },
      teams: { U: { elo: 1500 }, T: { elo: 1500 } },
      champions: { ...champions, Rumble: { ...champions.Rumble, rating: { top: 0.05 } } },
    } as unknown as Snapshot;
    let series = newSeries('U', 'T', 3);
    // fill bans, then our first pick Rumble, their picks filler
    for (let i = 0; i < 6; i++) series = applyAction(series, 0, `Filler${10 + i}`);
    series = applyAction(series, 0, 'Rumble');
    series = applyAction(series, 0, 'Gnar');
    const edge = draftEdge(snapshot, series.games[0], { us: 'U', them: 'T' }, { us: [top, mid], them: [] });
    const lane = edge.lanes.find((l) => l.role === 'top')!;
    expect(lane.us).toEqual({ champion: 'Rumble', rating: 0.05, playerGames: 8 });
    expect(lane.them?.champion).toBe('Gnar');
    expect(lane.them?.playerGames).toBe(0);
    expect(edge.draftGap).toBeCloseTo(0.05);
  });
});

describe('scout export', () => {
  it('lists every tendency with its sample and each player pool with the projected cliff', () => {
    const md = scoutMarkdown(
      { source: { from: '2025-01-01', to: '2026-10-01' } } as unknown as Snapshot,
      { name: 'Team T', games: 40, series: 15, firstSeen: '2025-01-01', lastSeen: '2026-09-01' },
      [{ title: 'Most repeated ban', text: 'They ban X.', sample: '40 games' }],
      [{ name: 'P1', role: 'top', pool: [{ champion: 'Gnar', games: 5, wins: 3 }], cliffGame: 3 }],
    );
    expect(md).toContain('- **Most repeated ban.** They ban X. (n = 40 games)');
    expect(md).toContain('| P1 | top | Gnar (5, 3W) | Game 3 |');
  });
});

describe('scrim import', () => {
  it('parses lines, rejects bad ones and merges games into the matching roster player', () => {
    const known = new Set(Object.keys(champions));
    const parsed = parseScrims('# comment\nt-top, aatrox, 4, 3\nt-top, Unknown, 2\nnobody, Gnar, 1\nbad line', known);
    expect(parsed.rows).toEqual([
      { player: 't-top', champion: 'Aatrox', games: 4, wins: 3 },
      { player: 'nobody', champion: 'Gnar', games: 1, wins: 0 },
    ]);
    expect(parsed.errors).toHaveLength(2);
    const top = player('t-top', 'top', { Aatrox: 2, Gnar: 1 });
    const merged = mergeScrims([top], parsed.rows);
    expect(merged.unmatched).toEqual(['nobody']);
    expect(merged.players[0].pool.Aatrox).toMatchObject({ n: 6, w: 4, weight: 6 });
    expect(top.pool.Aatrox.n).toBe(2); // input is not mutated
    expect(comfortPool(merged.players[0], champions).map((c) => c.champion)).toEqual(['Aatrox']);
  });
});
