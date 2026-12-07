import { useMemo } from 'react';
import { advise } from '../core/advisor';
import { newSeries } from '../core/fearless';
import { mmss, teamInsights } from '../core/insights';
import { CLIFF_THRESHOLD, comfortPool, coverage, projectCliffs, type CliffProjection } from '../core/pools';
import { downloadText, scoutMarkdown } from '../core/share';
import type { GameBucket, Player, Snapshot, Team } from '../core/types';
import { Card, Meter, RoleTag, SampleChip, pct } from './ui';

const BUCKETS: GameBucket[] = ['1', '2', '3', '4', '5'];
const SMALL_SAMPLE_GAMES = 30;

export interface ScrimStatus {
  rows: number;
  errors: string[];
  unmatched: string[];
}

export function ScoutReport({
  snapshot,
  team,
  us,
  roster,
  onPlan,
  scrimText,
  onScrimText,
  scrimStatus,
}: {
  snapshot: Snapshot;
  team: Team;
  us: Team | undefined;
  roster: { us: Player[]; them: Player[] };
  onPlan: () => void;
  scrimText: string;
  onScrimText: (text: string) => void;
  scrimStatus: ScrimStatus;
}) {
  const insights = useMemo(() => teamInsights(team), [team]);
  const cliffs = useMemo(
    () => new Map(projectCliffs(roster, snapshot.champions, new Set(), 1, 5).map((p) => [p.playerId, p])),
    [roster, snapshot],
  );
  const leagueTeams = Object.values(snapshot.teams).filter((t) => t.leagues.some((l) => team.leagues.includes(l)) && t.games >= 10);
  const eloRank = [...leagueTeams].sort((a, b) => b.elo - a.elo).findIndex((t) => t.id === team.id) + 1;
  const exportReport = () =>
    downloadText(
      `scout-${team.name}.md`,
      scoutMarkdown(
        snapshot,
        team,
        insights,
        roster.them.map((p) => ({ name: p.name, role: p.role, pool: comfortPool(p, snapshot.champions), cliffGame: cliffs.get(p.id)?.cliffGame ?? null })),
      ),
    );

  return (
    <div className="scout">
      <Card className="hero">
        <div className="hero-row">
          <div>
            <p className="eyebrow">Opponent dossier</p>
            <h2 className="hero-title">{team.name}</h2>
            <p className="muted">
              {team.leagues.join(' / ')} &middot; {team.series} series, {team.games} games &middot; {team.firstSeen} to {team.lastSeen}
            </p>
          </div>
          <div className="hero-stats">
            <Stat label="Record" value={`${team.wins}-${team.games - team.wins}`} sub={pct(team.wins / team.games)} />
            <Stat label="Strength rank" value={`#${eloRank} of ${leagueTeams.length}`} sub={`Elo ${Math.round(team.elo)}`} />
            <Stat label="Blue / Red" value={`${pct(team.sides.blue.wins / Math.max(team.sides.blue.games, 1))} / ${pct(team.sides.red.wins / Math.max(team.sides.red.games, 1))}`} sub={`${team.sides.blue.games} / ${team.sides.red.games} games`} />
            <Stat label="With first pick" value={pct(team.order.first.wins / Math.max(team.order.first.games, 1))} sub={`${team.order.first.games} games`} />
          </div>
          <div className="hero-actions">
            <button className="primary" onClick={onPlan}>
              Plan a Fearless series vs {team.name} &rarr;
            </button>
            <button onClick={exportReport}>Export scout report (.md)</button>
          </div>
        </div>
      </Card>

      {team.games < SMALL_SAMPLE_GAMES && (
        <p className="sample-warning" role="status">
          Small sample: {team.name} has only {team.games} official games in the data. Treat every tendency below as a hint, not a pattern.
        </p>
      )}

      <GamePlan snapshot={snapshot} team={team} us={us} roster={roster} cliffs={cliffs} />

      <div className="grid insights">
        {insights.map((insight) => (
          <article key={insight.id} className="insight">
            <h3>{insight.title}</h3>
            <p>{insight.text}</p>
            <SampleChip text={insight.sample} strength={insight.strength} />
          </article>
        ))}
      </div>

      <div className="grid two">
        <Card title="Draft behaviour by game number" subtitle="How their picks change as Fearless drains both pools. Comfort = player had 3+ earlier official games on the champion; new = first official game on it.">
          <ShiftChart team={team} />
        </Card>
        <Card title="Ban tendencies" subtitle="Share of their games in which they ban the champion, split by game number in the series.">
          <BanTable team={team} />
        </Card>
      </div>

      <Card
        title="Player pools and pool cliffs"
        subtitle={`Comfort pool = champions with 2+ official games, weighted by recency (half-life ${snapshot.params.recencyHalfLifeDays} days). The cliff is the game in which a player's open comfort weight drops under ${pct(CLIFF_THRESHOLD)} if both teams keep spending comfort picks${us ? ` (projection vs ${us.name})` : ''}.`}
      >
        <div className="players">
          {roster.them.map((player) => (
            <PlayerCard key={player.id} player={player} snapshot={snapshot} cliff={cliffs.get(player.id)} />
          ))}
        </div>
      </Card>

      <Card
        title="Add scrim games (stays in this browser)"
        subtitle="Official games understate real pools. Paste one line per player and champion: player, champion, games[, wins]. Pools, cliffs and the advisor update immediately for both teams. Nothing is uploaded; the text is kept in this browser only."
      >
        <textarea
          className="scrim-input"
          rows={5}
          value={scrimText}
          placeholder={`# player, champion, games, wins\n${roster.them[0]?.name ?? 'Player'}, Aatrox, 6, 4`}
          onChange={(e) => onScrimText(e.target.value)}
          aria-label="Scrim games"
        />
        <p className="small muted">
          {scrimStatus.rows} scrim line{scrimStatus.rows === 1 ? '' : 's'} applied.
          {scrimStatus.unmatched.length > 0 && ` Not on either roster: ${scrimStatus.unmatched.join(', ')}.`}
          {scrimStatus.errors.length > 0 && ` ${scrimStatus.errors.slice(0, 3).join(' ')}`}
        </p>
      </Card>

      <Card title="Supporting macro context" subtitle="Derived from GRID event feeds (kills, objectives, structures). Context for draft choices, not a full macro review.">
        <div className="macro">
          <Stat label="First dragon" value={pct(team.macro.firstDragonRate)} sub={`avg ${mmss(team.macro.firstDragonTime)}`} />
          <Stat label="First tower" value={pct(team.macro.firstTowerRate)} sub={`avg ${mmss(team.macro.firstTowerTime)}`} />
          <Stat label="First blood" value={pct(team.macro.firstBloodRate)} />
          <Stat label="Void grubs / game" value={team.macro.grubsPerGame.toFixed(2)} />
          <Stat label="Dragons / game" value={team.macro.dragonsPerGame.toFixed(2)} />
          <Stat label="First Scuttle top side" value={pct(team.macro.scuttleTopRate)} sub={`${team.macro.scuttleGames} games`} />
          <Stat label="Avg game length" value={mmss(team.macro.avgDuration)} />
        </div>
      </Card>
    </div>
  );
}

/** Three concrete actions for the staff, derived from the same engine as the planner. */
function GamePlan({
  snapshot,
  team,
  us,
  roster,
  cliffs,
}: {
  snapshot: Snapshot;
  team: Team;
  us: Team | undefined;
  roster: { us: Player[]; them: Player[] };
  cliffs: Map<string, CliffProjection>;
}) {
  const advice = useMemo(() => advise(newSeries(us?.id ?? '', team.id, 5), 0, roster, snapshot.champions), [us, team, roster, snapshot]);
  const target = roster.them
    .map((player) => ({ player, cliff: cliffs.get(player.id) }))
    .filter((x) => x.cliff)
    .sort((a, b) => (a.cliff!.cliffGame ?? 9) - (b.cliff!.cliffGame ?? 9) || (a.cliff!.byGame[1] ?? 1) - (b.cliff!.byGame[1] ?? 1))[0];
  const topComfort = target ? comfortPool(target.player, snapshot.champions).slice(0, 3) : [];
  const names = (items: { champion: string }[]) => items.slice(0, 3).map((a) => a.champion).join(', ') || 'none';
  return (
    <Card title={`Game plan${us ? ` for ${us.name}` : ''}: three actions`} subtitle="Generated from the opponent's official pools and ours, before Game 1 of a best-of-five.">
      <ol className="plan-actions">
        {target && (
          <li>
            <strong>Pressure {target.player.name}.</strong> Their {target.player.role} reaches the pool cliff first
            {target.cliff?.cliffGame ? ` (Game ${target.cliff.cliffGame})` : ''}. Their top comfort picks are{' '}
            {topComfort.map((c) => `${c.champion} (${c.games} games)`).join(', ')}: ban or steal them in Games 1-2 to bring the cliff forward.
          </li>
        )}
        <li>
          <strong>Steal, don't just ban:</strong> {names(advice.steals)}. Our players play these and the opponent relies on them; picking one removes it for the
          whole series.
        </li>
        <li>
          <strong>Save for the deciders:</strong> {names(advice.saves)}. Comfort picks of ours that nobody on their roster plays, so they are unlikely to be burned
          early.
        </li>
      </ol>
    </Card>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <strong>{value}</strong>
      {sub && <span className="muted small">{sub}</span>}
    </div>
  );
}

function ShiftChart({ team }: { team: Team }) {
  const rows = BUCKETS.map((b) => ({ b, stat: team.byGame[b] })).filter((r) => r.stat && r.stat.games > 0);
  const width = 520;
  const height = 210;
  const barW = 26;
  const groupW = width / Math.max(rows.length, 1);
  const y = (v: number) => height - 40 - v * (height - 70);
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Comfort and new-champion pick rates by game number">
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <g key={t}>
            <line x1={0} x2={width} y1={y(t)} y2={y(t)} className="gridline" />
            <text x={2} y={y(t) - 3} className="axis">
              {Math.round(t * 100)}%
            </text>
          </g>
        ))}
        {rows.map(({ b, stat }, i) => {
          const x = i * groupW + groupW / 2;
          const comfort = stat!.comfortRate ?? 0;
          const novel = stat!.noveltyRate ?? 0;
          const win = stat!.wins / stat!.games;
          return (
            <g key={b}>
              <rect x={x - barW - 2} y={y(comfort)} width={barW} height={y(0) - y(comfort)} className="bar comfort" />
              <rect x={x + 2} y={y(novel)} width={barW} height={y(0) - y(novel)} className="bar novel" />
              <circle cx={x} cy={y(win)} r={5} className="dot win" />
              <text x={x} y={height - 22} className="axis center">
                Game {b}
              </text>
              <text x={x} y={height - 8} className="axis center faint">
                n={stat!.games}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className="legend">
        <span className="swatch comfort" /> comfort picks <span className="swatch novel" /> first-time picks <span className="swatch win round" /> win rate
      </figcaption>
    </figure>
  );
}

function BanTable({ team }: { team: Team }) {
  const g = (b: GameBucket) => team.byGame[b]?.games ?? 0;
  const late = g('3') + g('4') + g('5');
  const rows = Object.entries(team.bans).slice(0, 10);
  const heat = (v: number) => ({ background: `rgba(83, 199, 255, ${Math.min(0.85, v * 1.6)})` });
  return (
    <table className="table">
      <thead>
        <tr>
          <th>Champion</th>
          <th>All games</th>
          <th>Game 1</th>
          <th>Game 2</th>
          <th>Games 3-5</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([champion, ban]) => {
          const g1 = (ban.byGame['1'] ?? 0) / Math.max(g('1'), 1);
          const g2 = (ban.byGame['2'] ?? 0) / Math.max(g('2'), 1);
          const g3 = ((ban.byGame['3'] ?? 0) + (ban.byGame['4'] ?? 0) + (ban.byGame['5'] ?? 0)) / Math.max(late, 1);
          return (
            <tr key={champion}>
              <td>{champion}</td>
              <td>
                {ban.n} <span className="muted small">({pct(ban.n / team.games)})</span>
              </td>
              <td style={heat(g1)}>{pct(g1)}</td>
              <td style={heat(g2)}>{pct(g2)}</td>
              <td style={heat(g3)}>{pct(g3)}</td>
            </tr>
          );
        })}
      </tbody>
      <caption className="muted small">
        Game 1: {g('1')} games &middot; Game 2: {g('2')} &middot; Games 3-5: {late}
      </caption>
    </table>
  );
}

function PlayerCard({ player, snapshot, cliff }: { player: Player; snapshot: Snapshot; cliff?: { cliffGame: number | null; byGame: number[]; likelySpend: (string | null)[] } }) {
  const pool = comfortPool(player, snapshot.champions);
  const cov = coverage(pool, new Set());
  return (
    <article className="player">
      <header>
        <RoleTag role={player.role} />
        <h3>{player.name}</h3>
        <span className="muted small">{player.games} games</span>
      </header>
      <p className="small">
        Comfort pool <strong>{pool.length}</strong> &middot; melee {cov.melee.total} / ranged {cov.ranged.total}
      </p>
      <ul className="pool">
        {pool.slice(0, 6).map((c) => (
          <li key={c.champion}>
            <span>{c.champion}</span>
            <span className="muted small">
              {c.games}g {c.wins}-{c.games - c.wins} &middot; {c.last === 'scrim' ? 'scrim only' : c.last.slice(0, 7)}
            </span>
          </li>
        ))}
      </ul>
      {cliff && (
        <div className="cliff">
          <div className="cliff-row">
            {cliff.byGame.map((share, i) => (
              <div key={i} className="cliff-cell" title={`Game ${i + 1}: ${pct(share)} of comfort weight open${cliff.likelySpend[i] ? `; likely spends ${cliff.likelySpend[i]}` : ''}`}>
                <Meter value={share} marker={CLIFF_THRESHOLD} tone={share < CLIFF_THRESHOLD ? 'bad' : share < 0.75 ? 'warn' : 'good'} />
                <span className="small muted">G{i + 1}</span>
              </div>
            ))}
          </div>
          <p className="small">{cliff.cliffGame ? <>Pool cliff in <strong>Game {cliff.cliffGame}</strong></> : 'No pool cliff within five games'}</p>
        </div>
      )}
    </article>
  );
}
