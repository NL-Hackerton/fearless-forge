import type { ChampionStat, Player, Snapshot } from './types';

/** A champion counts as part of a player's comfort pool after this many official games. */
export const COMFORT_MIN_GAMES = 2;
/** Coverage under this share of a player's comfort weight marks the "pool cliff". */
export const CLIFF_THRESHOLD = 0.5;

export interface ComfortChampion {
  champion: string;
  games: number;
  wins: number;
  weight: number;
  last: string;
  ranged: boolean | null;
}

export function comfortPool(player: Player, champions: Record<string, ChampionStat>): ComfortChampion[] {
  return Object.entries(player.pool)
    .filter(([, entry]) => entry.n >= COMFORT_MIN_GAMES)
    .map(([champion, entry]) => ({
      champion,
      games: entry.n,
      wins: entry.w,
      weight: entry.weight,
      last: entry.last,
      ranged: champions[champion]?.ranged ?? null,
    }))
    .sort((a, b) => b.weight - a.weight);
}

export interface Coverage {
  /** Share of recency-weighted comfort games still available (0..1). */
  share: number;
  remaining: ComfortChampion[];
  gone: ComfortChampion[];
  melee: { total: number; remaining: number };
  ranged: { total: number; remaining: number };
}

export function coverage(pool: ComfortChampion[], unavailable: ReadonlySet<string>): Coverage {
  const total = pool.reduce((sum, c) => sum + c.weight, 0);
  const remaining = pool.filter((c) => !unavailable.has(c.champion));
  const gone = pool.filter((c) => unavailable.has(c.champion));
  const left = remaining.reduce((sum, c) => sum + c.weight, 0);
  const count = (list: ComfortChampion[], ranged: boolean) => list.filter((c) => c.ranged === ranged).length;
  return {
    share: total > 0 ? left / total : 0,
    remaining,
    gone,
    melee: { total: count(pool, false), remaining: count(remaining, false) },
    ranged: { total: count(pool, true), remaining: count(remaining, true) },
  };
}

export interface CliffProjection {
  playerId: string;
  /** Coverage at the start of each game, index 0 = the game being planned. */
  byGame: number[];
  /** Champion the player most likely spends in each projected game. */
  likelySpend: (string | null)[];
  /** 1-based game number where coverage first drops under CLIFF_THRESHOLD, or null. */
  cliffGame: number | null;
}

/**
 * Project how comfort pools drain over the rest of a Fearless series.
 *
 * Greedy, deterministic model: in every remaining game each player spends their
 * highest-weight comfort champion still open; both teams' picks lock for everyone.
 * It is a planning heuristic (what is left if both teams play to comfort), not a
 * prediction of the exact picks.
 */
export function projectCliffs(
  playersByTeam: { us: Player[]; them: Player[] },
  champions: Record<string, ChampionStat>,
  alreadyLocked: ReadonlySet<string>,
  startGame: number,
  bestOf: number,
): CliffProjection[] {
  const locked = new Set(alreadyLocked);
  const all = [...playersByTeam.us, ...playersByTeam.them];
  const pools = new Map(all.map((p) => [p.id, comfortPool(p, champions)]));
  const result = new Map<string, CliffProjection>(
    all.map((p) => [p.id, { playerId: p.id, byGame: [], likelySpend: [], cliffGame: null }]),
  );
  for (let game = startGame; game <= bestOf; game++) {
    for (const player of all) {
      const projection = result.get(player.id)!;
      const share = coverage(pools.get(player.id)!, locked).share;
      projection.byGame.push(share);
      if (projection.cliffGame === null && share < CLIFF_THRESHOLD) projection.cliffGame = game;
    }
    // Higher total comfort weight picks first inside a game, a stand-in for draft priority.
    const order = all
      .map((player) => ({ player, top: pools.get(player.id)!.find((c) => !locked.has(c.champion)) }))
      .sort((a, b) => (b.top?.weight ?? 0) - (a.top?.weight ?? 0));
    const spentThisGame = new Set<string>();
    for (const { player } of order) {
      const pick = pools.get(player.id)!.find((c) => !locked.has(c.champion) && !spentThisGame.has(c.champion));
      result.get(player.id)!.likelySpend.push(pick?.champion ?? null);
      if (pick) spentThisGame.add(pick.champion);
    }
    spentThisGame.forEach((c) => locked.add(c));
  }
  return [...result.values()];
}

export function rosterPlayers(snapshot: Snapshot, teamId: string): Player[] {
  const team = snapshot.teams[teamId];
  if (!team) return [];
  return team.roster.map((id) => snapshot.players[id]).filter((p): p is Player => Boolean(p));
}
