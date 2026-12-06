import { DRAFT_ORDER, fearlessLocks, ownerOf, picksOf, type SeriesState } from './fearless';
import { comfortPool, type ComfortChampion } from './pools';
import type { ChampionStat, Player, Role } from './types';

/**
 * Ban / Steal / Save advice for the next draft step.
 *
 * Fearless changes what a draft action is worth:
 * - Ban: denies a champion for this game only (bans do not carry over).
 * - Steal: picking a champion the opponent relies on denies it for the rest of the
 *   series, and we get to play it.
 * - Save: our comfort champions nobody on the other team plays cannot be stolen, so
 *   they can wait for a later game, while contested ones are use-it-or-lose-it.
 */

export interface Evidence {
  player: string;
  role: Role;
  games: number;
  wins: number;
  share: number;
}

export interface Advice {
  champion: string;
  score: number;
  reason: string;
  evidence: Evidence[];
}

export interface AdviceSet {
  bans: Advice[];
  steals: Advice[];
  saves: Advice[];
  contested: Advice[];
  likelyOpponentPicks: { player: string; role: Role; champion: string; share: number }[];
  remainingGamesAfterThis: number;
}

interface PlayerPool {
  player: Player;
  pool: ComfortChampion[];
}

/** Win rate shrunk towards 50% by five pseudo-games, mapped to a 0.5..1.5 multiplier. */
function quality(games: number, wins: number): number {
  return 1 + 2 * ((wins + 2.5) / (games + 5) - 0.5);
}

function availableShare(entry: PlayerPool, champion: string, unavailable: ReadonlySet<string>): number {
  const open = entry.pool.filter((c) => !unavailable.has(c.champion));
  const total = open.reduce((sum, c) => sum + c.weight, 0);
  const hit = open.find((c) => c.champion === champion);
  return hit && total > 0 ? hit.weight / total : 0;
}

function threat(
  champion: string,
  opponents: PlayerPool[],
  unavailable: ReadonlySet<string>,
): { score: number; evidence: Evidence[] } {
  let score = 0;
  const evidence: Evidence[] = [];
  for (const entry of opponents) {
    const share = availableShare(entry, champion, unavailable);
    if (share <= 0) continue;
    const comfort = entry.pool.find((c) => c.champion === champion)!;
    score += share * quality(comfort.games, comfort.wins);
    evidence.push({ player: entry.player.name, role: entry.player.role, games: comfort.games, wins: comfort.wins, share });
  }
  return { score, evidence };
}

function describe(evidence: Evidence[]): string {
  return evidence
    .map((e) => `${e.player} (${e.role}) ${e.games} games, ${e.wins}W, ${Math.round(e.share * 100)}% of open comfort`)
    .join('; ');
}

export function advise(
  series: SeriesState,
  gameIndex: number,
  roster: { us: Player[]; them: Player[] },
  champions: Record<string, ChampionStat>,
): AdviceSet {
  const game = series.games[gameIndex];
  const locks = fearlessLocks(series, gameIndex);
  const unavailable = new Set<string>(locks.keys());
  game.actions.forEach((champion) => champion && unavailable.add(champion));

  const opponents: PlayerPool[] = roster.them.map((player) => ({ player, pool: comfortPool(player, champions) }));
  const ours: PlayerPool[] = roster.us.map((player) => ({ player, pool: comfortPool(player, champions) }));
  const remainingGamesAfterThis = Math.max(0, series.bestOf - (gameIndex + 1));

  // Roles we still have to fill in this game: assign each of our picks to the roster
  // player who plays it most, falling back to the champion's usual lane.
  const filled = new Set<Role>();
  for (const champion of picksOf(game, 'us')) {
    const owner = ours
      .filter((o) => !filled.has(o.player.role))
      .sort((a, b) => (b.player.pool[champion]?.weight ?? 0) - (a.player.pool[champion]?.weight ?? 0))[0];
    const role = owner && owner.player.pool[champion] ? owner.player.role : champions[champion]?.mainRole;
    if (role) filled.add(role);
  }
  const openOurs = ours.filter((o) => !filled.has(o.player.role));

  const candidates = new Set<string>();
  opponents.forEach((o) => o.pool.forEach((c) => !unavailable.has(c.champion) && candidates.add(c.champion)));
  ours.forEach((o) => o.pool.forEach((c) => !unavailable.has(c.champion) && candidates.add(c.champion)));

  const bans: Advice[] = [];
  const steals: Advice[] = [];
  for (const champion of candidates) {
    const now = threat(champion, opponents, unavailable);
    if (now.score > 0) {
      bans.push({
        champion,
        score: now.score,
        reason: `Denies it for this game only. ${describe(now.evidence)}.`,
        evidence: now.evidence,
      });
    }
    const mine = openOurs
      .map((o) => ({ o, share: availableShare(o, champion, unavailable) }))
      .filter((x) => x.share > 0)
      .sort((a, b) => b.share - a.share)[0];
    if (mine && now.score > 0) {
      const comfort = mine.o.pool.find((c) => c.champion === champion)!;
      const future = now.score * remainingGamesAfterThis * 0.5;
      steals.push({
        champion,
        score: now.score + future + mine.share * quality(comfort.games, comfort.wins),
        reason:
          `${mine.o.player.name} plays it (${comfort.games} games, ${comfort.wins}W); picking it removes it from the opponent ` +
          `for ${remainingGamesAfterThis > 0 ? `this game and the ${remainingGamesAfterThis} after` : 'this final game'}. ` +
          `Opponent usage: ${describe(now.evidence)}.`,
        evidence: now.evidence,
      });
    }
  }

  const saves: Advice[] = [];
  const contested: Advice[] = [];
  for (const entry of ours) {
    for (const comfort of entry.pool.slice(0, 6)) {
      if (unavailable.has(comfort.champion)) continue;
      const rival = threat(comfort.champion, opponents, unavailable);
      const own: Evidence = {
        player: entry.player.name,
        role: entry.player.role,
        games: comfort.games,
        wins: comfort.wins,
        share: availableShare(entry, comfort.champion, unavailable),
      };
      if (rival.score === 0) {
        saves.push({
          champion: comfort.champion,
          score: own.share * quality(comfort.games, comfort.wins),
          reason: `${entry.player.name}'s comfort pick (${comfort.games} games, ${comfort.wins}W). No current opponent player has it in their pool, so it is unlikely to be stolen: it can wait for a later game.`,
          evidence: [own],
        });
      } else {
        contested.push({
          champion: comfort.champion,
          score: rival.score,
          reason: `${entry.player.name} plays it (${comfort.games} games), and so does ${describe(rival.evidence)}. Use it or ban it before they burn it.`,
          evidence: [own, ...rival.evidence],
        });
      }
    }
  }

  const likelyOpponentPicks = opponents.flatMap((o) => {
    const filledByThem = picksOf(game, 'them').some((c) => o.player.pool[c]);
    if (filledByThem) return [];
    const top = o.pool.find((c) => !unavailable.has(c.champion));
    return top
      ? [{ player: o.player.name, role: o.player.role, champion: top.champion, share: availableShare(o, top.champion, unavailable) }]
      : [];
  });

  const byScore = (a: Advice, b: Advice) => b.score - a.score;
  return {
    bans: bans.sort(byScore).slice(0, 6),
    steals: steals.sort(byScore).slice(0, 6),
    saves: saves.sort(byScore).slice(0, 6),
    contested: contested.sort(byScore).slice(0, 6),
    likelyOpponentPicks,
    remainingGamesAfterThis,
  };
}

/** Who acts at the next step of the given game, or null when the draft is complete. */
export function nextActor(series: SeriesState, gameIndex: number): { who: 'us' | 'them'; type: 'ban' | 'pick'; seq: number } | null {
  const game = series.games[gameIndex];
  const index = game.actions.findIndex((value) => value === null);
  if (index === -1) return null;
  const step = DRAFT_ORDER[index];
  return { who: ownerOf(step, game), type: step.type, seq: step.seq };
}
