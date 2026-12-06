/**
 * Fearless draft rules for one series.
 *
 * Tournament draft order with 2026 "First Selection": the team that owns first pick
 * ("A") is not necessarily on blue side, so the order is expressed by pick priority.
 * Verified against all 1,683 complete GRID LoL drafts in the snapshot period.
 *
 * Fearless: every champion *picked* by either team in an earlier game of the series
 * is unavailable to both teams for the rest of the series. Bans do not carry over.
 */

export type Slot = 'A' | 'B';
export type ActionType = 'ban' | 'pick';

export interface DraftStep {
  seq: number;
  type: ActionType;
  team: Slot;
  phase: 1 | 2;
}

const PATTERN = 'ABABAB' + 'ABBAAB' + 'BABA' + 'BAAB';

export const DRAFT_ORDER: DraftStep[] = [...PATTERN].map((team, index) => {
  const seq = index + 1;
  const type: ActionType = seq <= 6 || (seq >= 13 && seq <= 16) ? 'ban' : 'pick';
  return { seq, type, team: team as Slot, phase: seq <= 12 ? 1 : 2 };
});

export interface GameDraft {
  /** Champion chosen at each step, in DRAFT_ORDER; null = not yet decided, '' = skipped ban. */
  actions: (string | null)[];
  /** Which of our two teams holds first selection in this game. */
  firstSelection: 'us' | 'them';
  side: { us: 'blue' | 'red' };
  /** Result once the game is played; null while planning. */
  winner: 'us' | 'them' | null;
}

export interface SeriesState {
  bestOf: 1 | 3 | 5;
  us: string;
  them: string;
  games: GameDraft[];
}

export function emptyGame(firstSelection: 'us' | 'them' = 'us'): GameDraft {
  return {
    actions: DRAFT_ORDER.map(() => null),
    firstSelection,
    side: { us: firstSelection === 'us' ? 'blue' : 'red' },
    winner: null,
  };
}

export function newSeries(us: string, them: string, bestOf: 1 | 3 | 5 = 5): SeriesState {
  return { bestOf, us, them, games: [emptyGame('us')] };
}

export function ownerOf(step: DraftStep, game: GameDraft): 'us' | 'them' {
  const usIsA = game.firstSelection === 'us';
  return (step.team === 'A') === usIsA ? 'us' : 'them';
}

export interface Lock {
  champion: string;
  game: number; // 1-based game where it was picked
  by: 'us' | 'them';
}

/** Champions picked in games before `gameIndex` (0-based); unavailable to both teams. */
export function fearlessLocks(series: SeriesState, gameIndex: number): Map<string, Lock> {
  const locks = new Map<string, Lock>();
  series.games.slice(0, gameIndex).forEach((game, index) => {
    DRAFT_ORDER.forEach((step, i) => {
      const champion = game.actions[i];
      if (step.type === 'pick' && champion) {
        locks.set(champion, { champion, game: index + 1, by: ownerOf(step, game) });
      }
    });
  });
  return locks;
}

export type Availability =
  | { state: 'open' }
  | { state: 'locked'; lock: Lock }
  | { state: 'banned'; by: 'us' | 'them' }
  | { state: 'picked'; by: 'us' | 'them' };

export function availability(series: SeriesState, gameIndex: number, champion: string): Availability {
  const lock = fearlessLocks(series, gameIndex).get(champion);
  if (lock) return { state: 'locked', lock };
  const game = series.games[gameIndex];
  for (let i = 0; i < DRAFT_ORDER.length; i++) {
    if (game.actions[i] === champion) {
      const step = DRAFT_ORDER[i];
      return step.type === 'ban' ? { state: 'banned', by: ownerOf(step, game) } : { state: 'picked', by: ownerOf(step, game) };
    }
  }
  return { state: 'open' };
}

export function nextStepIndex(game: GameDraft): number {
  return game.actions.findIndex((value) => value === null);
}

export function isComplete(game: GameDraft): boolean {
  return nextStepIndex(game) === -1;
}

export function picksOf(game: GameDraft, who: 'us' | 'them'): string[] {
  return DRAFT_ORDER.flatMap((step, i) =>
    step.type === 'pick' && ownerOf(step, game) === who && game.actions[i] ? [game.actions[i] as string] : [],
  );
}

export function bansOf(game: GameDraft, who: 'us' | 'them'): string[] {
  return DRAFT_ORDER.flatMap((step, i) =>
    step.type === 'ban' && ownerOf(step, game) === who && game.actions[i] ? [game.actions[i] as string] : [],
  );
}

export function seriesScore(series: SeriesState): { us: number; them: number } {
  return series.games.reduce(
    (score, game) => {
      if (game.winner) score[game.winner] += 1;
      return score;
    },
    { us: 0, them: 0 },
  );
}

export function seriesOver(series: SeriesState): boolean {
  const need = Math.ceil(series.bestOf / 2);
  const score = seriesScore(series);
  return score.us >= need || score.them >= need;
}

/**
 * Apply a champion to the current step. Returns a new state; throws when the champion
 * is not available, so callers cannot silently break Fearless rules.
 */
export function applyAction(series: SeriesState, gameIndex: number, champion: string): SeriesState {
  const game = series.games[gameIndex];
  const index = nextStepIndex(game);
  if (index === -1) throw new Error('Draft already complete');
  if (champion !== '') {
    const status = availability(series, gameIndex, champion);
    if (status.state !== 'open') throw new Error(`${champion} is not available (${status.state})`);
  }
  const actions = game.actions.slice();
  actions[index] = champion;
  return replaceGame(series, gameIndex, { ...game, actions });
}

export function undoAction(series: SeriesState, gameIndex: number): SeriesState {
  const game = series.games[gameIndex];
  const next = nextStepIndex(game);
  const last = next === -1 ? DRAFT_ORDER.length - 1 : next - 1;
  if (last < 0) return series;
  const actions = game.actions.slice();
  actions[last] = null;
  return replaceGame(series, gameIndex, { ...game, actions });
}

export function setWinner(series: SeriesState, gameIndex: number, winner: 'us' | 'them' | null): SeriesState {
  let next = replaceGame(series, gameIndex, { ...series.games[gameIndex], winner });
  // A completed game with a result opens the next one, unless the series is decided.
  if (winner && gameIndex === next.games.length - 1 && !seriesOver(next) && next.games.length < next.bestOf) {
    // In LCS/LEC-style rules the loser of the previous game gets first selection.
    next = { ...next, games: [...next.games, emptyGame(winner === 'us' ? 'them' : 'us')] };
  }
  return next;
}

export function setFirstSelection(series: SeriesState, gameIndex: number, holder: 'us' | 'them'): SeriesState {
  const game = series.games[gameIndex];
  return replaceGame(series, gameIndex, { ...game, firstSelection: holder });
}

export function setSide(series: SeriesState, gameIndex: number, side: 'blue' | 'red'): SeriesState {
  const game = series.games[gameIndex];
  return replaceGame(series, gameIndex, { ...game, side: { us: side } });
}

function replaceGame(series: SeriesState, gameIndex: number, game: GameDraft): SeriesState {
  const games = series.games.slice();
  games[gameIndex] = game;
  return { ...series, games };
}
