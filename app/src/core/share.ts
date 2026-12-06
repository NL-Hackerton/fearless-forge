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
      `- Draft edge estimate: ${Math.round(edge.probability * 100)}% (team strength and side alone: ${Math.round(edge.baseline * 100)}%)`,
      `- Result: ${game.winner ? (game.winner === 'us' ? name(series.us) : name(series.them)) + ' won' : 'not played'}`,
      '',
    );
  });
  return lines.join('\n');
}
