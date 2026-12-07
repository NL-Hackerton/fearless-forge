import { DRAFT_ORDER, picksOf, bansOf, seriesScore, type SeriesState } from './fearless';
import { draftEdge } from './edge';
import type { Player, Snapshot } from './types';

const VERSION = 1;

/** Encode a series plan into a URL-safe string (base64url of compact JSON). */
export function encodeSeries(series: SeriesState): string {
  const compact = {
    v: VERSION,
    b: series.bestOf,
    u: series.us,
    t: series.them,
    g: series.games.map((g) => [g.actions.map((a) => a ?? null), g.firstSelection, g.side.us, g.winner]),
  };
  const bytes = new TextEncoder().encode(JSON.stringify(compact));
  let binary = '';
  bytes.forEach((b) => (binary += String.fromCharCode(b)));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeSeries(text: string): SeriesState | null {
  try {
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const data = JSON.parse(new TextDecoder().decode(bytes));
    if (data.v !== VERSION || ![1, 3, 5].includes(data.b) || !Array.isArray(data.g)) return null;
    return {
      bestOf: data.b,
      us: String(data.u),
      them: String(data.t),
      games: data.g.map(([actions, firstSelection, side, winner]: [unknown[], string, string, string | null]) => ({
        actions: DRAFT_ORDER.map((_, i) => (typeof actions[i] === 'string' ? (actions[i] as string) : null)),
        firstSelection: firstSelection === 'them' ? 'them' : 'us',
        side: { us: side === 'red' ? 'red' : 'blue' },
        winner: winner === 'us' || winner === 'them' ? winner : null,
      })),
    };
  } catch {
    return null;
  }
}

/** A Markdown game plan a coach can paste into a doc or a team chat. */
export function seriesMarkdown(snapshot: Snapshot, series: SeriesState, roster: { us: Player[]; them: Player[] }): string {
  const name = (id: string) => snapshot.teams[id]?.name ?? id;
  const score = seriesScore(series);
  const lines = [
    `# Fearless series plan: ${name(series.us)} vs ${name(series.them)} (Bo${series.bestOf})`,
    '',
    `Score so far: ${score.us}-${score.them}. Data: GRID official games ${snapshot.source.from} to ${snapshot.source.to}.`,
    '',
  ];
  series.games.forEach((game, index) => {
    const edge = draftEdge(snapshot, game, { us: series.us, them: series.them }, roster);
    lines.push(
      `## Game ${index + 1}`,
      '',
      `- First selection: ${game.firstSelection === 'us' ? name(series.us) : name(series.them)}; ${name(series.us)} on ${game.side.us} side`,
      `- ${name(series.us)} bans: ${bansOf(game, 'us').join(', ') || '-'}`,
      `- ${name(series.them)} bans: ${bansOf(game, 'them').join(', ') || '-'}`,
      `- ${name(series.us)} picks: ${picksOf(game, 'us').join(', ') || '-'}`,
      `- ${name(series.them)} picks: ${picksOf(game, 'them').join(', ') || '-'}`,
      `- Team strength and side: ${name(series.us)} ${Math.round(edge.baseline * 100)}% before draft; summed lane form gap ${edge.draftGap >= 0 ? '+' : ''}${(edge.draftGap * 100).toFixed(1)} pts`,
      `- Result: ${game.winner ? (game.winner === 'us' ? name(series.us) : name(series.them)) + ' won' : 'not played'}`,
      '',
    );
  });
  return lines.join('\n');
}

/** The scout report as Markdown, for the staff document. */
export function scoutMarkdown(
  snapshot: Snapshot,
  team: { name: string; games: number; series: number; firstSeen: string; lastSeen: string },
  insights: { title: string; text: string; sample: string }[],
  players: { name: string; role: string; pool: { champion: string; games: number; wins: number }[]; cliffGame: number | null }[],
): string {
  const lines = [
    `# Scout report: ${team.name}`,
    '',
    `${team.series} series, ${team.games} games, ${team.firstSeen} to ${team.lastSeen}. Source: GRID official data, ${snapshot.source.from} to ${snapshot.source.to}.`,
    '',
    '## Tendencies',
    '',
    ...insights.map((i) => `- **${i.title}.** ${i.text} (n = ${i.sample})`),
    '',
    '## Player pools',
    '',
    '| Player | Lane | Top comfort picks (games, wins) | Projected pool cliff |',
    '|---|---|---|---|',
    ...players.map(
      (p) =>
        `| ${p.name} | ${p.role} | ${p.pool
          .slice(0, 5)
          .map((c) => `${c.champion} (${c.games}, ${c.wins}W)`)
          .join(', ')} | ${p.cliffGame ? `Game ${p.cliffGame}` : 'none in five games'} |`,
    ),
    '',
  ];
  return lines.join('\n');
}

/** Trigger a browser download of a text file. */
export function downloadText(filename: string, text: string, type = 'text/markdown'): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = filename.replace(/\s+/g, '-');
  link.click();
  URL.revokeObjectURL(link.href);
}
