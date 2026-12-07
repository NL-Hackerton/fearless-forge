import { DRAFT_ORDER, ownerOf, type GameDraft } from './fearless';
import { ROLES, type Player, type Role, type Snapshot } from './types';

export interface EdgeBreakdown {
  /** Probability that "us" wins this game, 0..1. */
  probability: number;
  /** Same estimate without the draft term: team strength and side only. */
  baseline: number;
  eloGap: number;
  draftGap: number;
  picksRated: number;
  lanes: LaneMatchup[];
}

function logistic(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

/** Assign each pick to a lane: the roster player who plays it most, else its usual lane. */
export function assignLanes(picks: string[], roster: Player[], snapshot: Snapshot): Map<string, Role> {
  const lanes = new Map<string, Role>();
  const taken = new Set<Role>();
  const ranked = picks
    .map((champion) => {
      const best = roster
        .map((player) => ({ player, weight: player.pool[champion]?.weight ?? 0 }))
        .sort((a, b) => b.weight - a.weight)[0];
      return { champion, best };
    })
    .sort((a, b) => (b.best?.weight ?? 0) - (a.best?.weight ?? 0));
  for (const { champion, best } of ranked) {
    let role: Role | null | undefined = best && best.weight > 0 && !taken.has(best.player.role) ? best.player.role : null;
    if (!role) {
      const roles = snapshot.champions[champion]?.roles ?? {};
      role = (Object.entries(roles) as [Role, { n: number }][])
        .filter(([r]) => !taken.has(r))
        .sort((a, b) => b[1].n - a[1].n)[0]?.[0];
    }
    if (role) {
      lanes.set(champion, role);
      taken.add(role);
    }
  }
  return lanes;
}

/**
 * Transparent draft-edge estimate, mirroring pipeline/aggregate.py:
 * logit = eloLogit * (Elo gap) + draftWeight * (summed smoothed champion-in-lane win-rate gap) + side term.
 * Nothing here is a trained model; the holdout check is shown on the Method page.
 */
export function draftEdge(
  snapshot: Snapshot,
  game: GameDraft,
  teams: { us: string; them: string },
  roster: { us: Player[]; them: Player[] },
): EdgeBreakdown {
  const model = snapshot.model;
  const elo = (id: string) => snapshot.teams[id]?.elo ?? 1500;
  const picks = { us: [] as string[], them: [] as string[] };
  DRAFT_ORDER.forEach((step, i) => {
    const champion = game.actions[i];
    if (step.type === 'pick' && champion) picks[ownerOf(step, game)].push(champion);
  });
  const lanes: LaneMatchup[] = ROLES.map((role) => ({ role, us: null, them: null }));
  const draftScore = (who: 'us' | 'them') => {
    let total = 0;
    assignLanes(picks[who], roster[who], snapshot).forEach((role, champion) => {
      const rating = snapshot.champions[champion]?.rating[role] ?? 0;
      const player = roster[who].find((p) => p.role === role);
      lanes[ROLES.indexOf(role)][who] = { champion, rating, playerGames: player?.pool[champion]?.n ?? 0 };
      total += rating;
    });
    return total;
  };
  const eloGap = elo(teams.us) - elo(teams.them);
  const draftGap = draftScore('us') - draftScore('them');
  const side = game.side.us === 'blue' ? model.sideLogit : -model.sideLogit;
  const base = model.eloLogit * eloGap + side;
  return {
    probability: logistic(base + model.draftWeight * draftGap),
    baseline: logistic(base),
    eloGap,
    draftGap,
    picksRated: picks.us.length + picks.them.length,
    lanes,
  };
}

export interface LaneSide {
  champion: string;
  /** Shrunk champion-in-lane win rate minus 50%, from all official games. */
  rating: number;
  /** Official games the lane's roster player has on this champion. */
  playerGames: number;
}

export interface LaneMatchup {
  role: Role;
  us: LaneSide | null;
  them: LaneSide | null;
}
