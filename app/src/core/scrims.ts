import type { Player } from './types';

/**
 * Scrim games a coaching staff pastes in, merged into official pools.
 *
 * Official games understate how deep a pool is; staff know their own scrims (and often
 * the opponent's from scrim partners). The data never leaves the browser: it is kept in
 * localStorage and only changes the pools shown in this tab.
 */
export interface ScrimRow {
  player: string;
  champion: string;
  games: number;
  wins: number;
}

export interface ParseResult {
  rows: ScrimRow[];
  errors: string[];
}

/** Parse "player, champion, games[, wins]" lines. Blank lines and lines starting with # are skipped. */
export function parseScrims(text: string, knownChampions: ReadonlySet<string>): ParseResult {
  const rows: ScrimRow[] = [];
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const parts = line.split(/[,\t;]/).map((p) => p.trim());
    const [player, champion, gamesText, winsText] = parts;
    const games = Number(gamesText);
    const wins = winsText === undefined || winsText === '' ? 0 : Number(winsText);
    if (!player || !champion || !Number.isInteger(games) || games <= 0 || !Number.isInteger(wins) || wins < 0 || wins > games) {
      errors.push(`Line ${index + 1}: expected "player, champion, games[, wins]"`);
      return;
    }
    const match = [...knownChampions].find((c) => c.toLowerCase() === champion.toLowerCase());
    if (!match) {
      errors.push(`Line ${index + 1}: unknown champion "${champion}"`);
      return;
    }
    rows.push({ player, champion: match, games, wins });
  });
  return { rows, errors };
}

/**
 * Return copies of the players with scrim games added to their pools.
 * Scrim games count as recent (weight 1 per game, the same as an official game played today).
 */
export function mergeScrims(players: Player[], rows: ScrimRow[]): { players: Player[]; unmatched: string[] } {
  const byName = new Map(players.map((p) => [p.name.toLowerCase(), p]));
  const unmatched = new Set<string>();
  const pools = new Map(players.map((p) => [p.id, { ...p.pool }]));
  for (const row of rows) {
    const player = byName.get(row.player.toLowerCase());
    if (!player) {
      unmatched.add(row.player);
      continue;
    }
    const pool = pools.get(player.id)!;
    const current = pool[row.champion] ?? { n: 0, w: 0, last: '', weight: 0 };
    pool[row.champion] = { n: current.n + row.games, w: current.w + row.wins, last: current.last || 'scrim', weight: current.weight + row.games };
  }
  return {
    players: players.map((p) => ({ ...p, pool: pools.get(p.id)! })),
    unmatched: [...unmatched],
  };
}
