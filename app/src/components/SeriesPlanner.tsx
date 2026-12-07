import { useMemo, useState } from 'react';
import { advise, nextActor, type Advice } from '../core/advisor';
import { draftEdge } from '../core/edge';
import {
  DRAFT_ORDER,
  applyAction,
  availability,
  emptyGame,
  fearlessLocks,
  isComplete,
  newSeries,
  ownerOf,
  picksOf,
  seriesOver,
  seriesScore,
  setFirstSelection,
  setSide,
  setWinner,
  undoAction,
  type SeriesState,
} from '../core/fearless';
import { CLIFF_THRESHOLD, comfortPool, coverage, projectCliffs } from '../core/pools';
import { downloadText, encodeSeries, seriesMarkdown } from '../core/share';
import type { Player, Role, Snapshot } from '../core/types';
import { ROLES } from '../core/types';
import { Card, Meter, RoleTag, pct } from './ui';

type AdviceTab = 'ban' | 'steal' | 'save' | 'contested';

export function SeriesPlanner({
  snapshot,
  series,
  onChange,
  roster,
}: {
  snapshot: Snapshot;
  series: SeriesState;
  onChange: (s: SeriesState) => void;
  roster: { us: Player[]; them: Player[] };
}) {
  const [gameIndex, setGameIndex] = useState(series.games.length - 1);
  const [query, setQuery] = useState('');
  const [role, setRole] = useState<Role | 'all'>('all');
  const [adviceTab, setAdviceTab] = useState<AdviceTab | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const current = Math.min(gameIndex, series.games.length - 1);
  const game = series.games[current];
  const teamName = (who: 'us' | 'them') => snapshot.teams[who === 'us' ? series.us : series.them]?.name ?? who;
  const actor = nextActor(series, current);
  const score = seriesScore(series);
  const locks = useMemo(() => fearlessLocks(series, current), [series, current]);
  const advice = useMemo(() => advise(series, current, roster, snapshot.champions), [series, current, roster, snapshot]);
  const edge = useMemo(() => draftEdge(snapshot, game, { us: series.us, them: series.them }, roster), [snapshot, game, series, roster]);
  const unavailableNow = useMemo(() => {
    const set = new Set(locks.keys());
    game.actions.forEach((c) => c && set.add(c));
    return set;
  }, [locks, game]);
  // Future games only inherit picks (Fearless locks), never this game's bans.
  const projections = useMemo(() => {
    const carried = new Set(locks.keys());
    picksOf(game, 'us').forEach((c) => carried.add(c));
    picksOf(game, 'them').forEach((c) => carried.add(c));
    return new Map(projectCliffs(roster, snapshot.champions, carried, current + 2, series.bestOf).map((p) => [p.playerId, p]));
  }, [roster, snapshot, locks, game, current, series.bestOf]);

  const recordWinner = (winner: 'us' | 'them') => {
    const next = setWinner(series, current, winner);
    update(next);
    if (next.games.length > series.games.length) setGameIndex(next.games.length - 1);
  };

  const activeAdvice: AdviceTab = adviceTab ?? (actor?.who === 'us' && actor.type === 'pick' ? 'steal' : 'ban');

  const update = (next: SeriesState, message?: string) => {
    onChange(next);
    setNotice(message ?? null);
  };

  const choose = (champion: string) => {
    if (!actor) return;
    try {
      update(applyAction(series, current, champion));
      setQuery('');
    } catch (e) {
      setNotice((e as Error).message);
    }
  };

  const champions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return Object.entries(snapshot.champions)
      .filter(([name, stat]) => (!q || name.toLowerCase().includes(q)) && (role === 'all' || (stat.roles[role]?.n ?? 0) >= 3))
      .sort((a, b) => (b[1].presence ?? 0) - (a[1].presence ?? 0))
      .map(([name, stat]) => ({ name, stat, status: availability(series, current, name) }));
  }, [snapshot, query, role, series, current]);

  const copyLink = async () => {
    const url = `${window.location.origin}${window.location.pathname}#tab=planner&plan=${encodeSeries(series)}`;
    await navigator.clipboard.writeText(url).catch(() => undefined);
    setNotice('Share link copied. Anyone with the link sees this exact plan.');
  };

  const download = () => downloadText(`fearless-plan-${teamName('us')}-vs-${teamName('them')}.md`, seriesMarkdown(snapshot, series, roster));

  const addGame = () => {
    if (series.games.length >= series.bestOf || seriesOver(series)) return;
    const last = series.games[series.games.length - 1];
    const loser = last.winner === 'us' ? 'them' : 'us';
    update({ ...series, games: [...series.games, emptyGame(last.winner ? loser : 'us')] });
    setGameIndex(series.games.length);
  };

  const adviceList: Record<AdviceTab, { items: Advice[]; empty: string; hint: string }> = {
    ban: { items: advice.bans, empty: 'No opponent comfort picks left open.', hint: 'Denies the champion this game only. Bans do not carry over in Fearless.' },
    steal: { items: advice.steals, empty: 'None of our open lanes play an opponent comfort champion.', hint: `Our pick removes it from them for the rest of the series (${advice.remainingGamesAfterThis} more game${advice.remainingGamesAfterThis === 1 ? '' : 's'} possible).` },
    save: { items: advice.saves, empty: 'Every open comfort pick of ours is also in an opponent pool.', hint: 'Uncontested comfort: nobody on their roster plays it, so it can wait for a later game.' },
    contested: { items: advice.contested, empty: 'No overlap between the two comfort pools.', hint: 'Both teams play it. Spend it, ban it, or expect it to be burned.' },
  };

  return (
    <div className="planner">
      <Card className="series-bar">
        <div className="series-row">
          <div className="segmented" role="group" aria-label="Series length">
            {[3, 5].map((n) => (
              <button key={n} className={series.bestOf === n ? 'active' : ''} onClick={() => update({ ...series, bestOf: n as 3 | 5, games: series.games.slice(0, n) })}>
                Bo{n}
              </button>
            ))}
          </div>
          <div className="score" aria-label="Series score">
            <span>{teamName('us')}</span>
            <strong>
              {score.us} - {score.them}
            </strong>
            <span>{teamName('them')}</span>
          </div>
          <div className="game-tabs" role="tablist">
            {series.games.map((g, i) => (
              <button key={i} role="tab" aria-selected={i === current} className={i === current ? 'active' : ''} onClick={() => setGameIndex(i)}>
                Game {i + 1}
                {g.winner && <span className={`result ${g.winner}`}>{g.winner === 'us' ? 'W' : 'L'}</span>}
              </button>
            ))}
            {series.games.length < series.bestOf && !seriesOver(series) && (
              <button className="ghost" onClick={addGame} title="Plan the next game before this one is decided">
                + Game {series.games.length + 1}
              </button>
            )}
          </div>
          <div className="actions">
            <button onClick={copyLink}>Copy share link</button>
            <button onClick={download}>Export plan (.md)</button>
            <button className="ghost" onClick={() => update(newSeries(series.us, series.them, series.bestOf), 'Series reset.')}>
              Reset
            </button>
          </div>
        </div>
        {notice && <p className="notice" role="status">{notice}</p>}
      </Card>

      <div className="planner-grid">
        <div className="col-main">
          <Card
            title={`Game ${current + 1} draft`}
            subtitle={
              actor
                ? `Step ${actor.seq} of 20: ${actor.who === 'us' ? teamName('us') : teamName('them')} ${actor.type}`
                : game.winner
                  ? `${game.winner === 'us' ? teamName('us') : teamName('them')} won this game.`
                  : 'Draft complete. Record the result to carry the picks into the next game.'
            }
            actions={
              <div className="game-controls">
                <label>
                  First selection
                  <select value={game.firstSelection} onChange={(e) => update(setFirstSelection(series, current, e.target.value as 'us' | 'them'))}>
                    <option value="us">{teamName('us')}</option>
                    <option value="them">{teamName('them')}</option>
                  </select>
                </label>
                <label>
                  Our side
                  <select value={game.side.us} onChange={(e) => update(setSide(series, current, e.target.value as 'blue' | 'red'))}>
                    <option value="blue">Blue</option>
                    <option value="red">Red</option>
                  </select>
                </label>
                <button className="ghost" onClick={() => update(undoAction(series, current))}>
                  Undo
                </button>
              </div>
            }
          >
            <DraftBoard series={series} gameIndex={current} teamName={teamName} />
            {isComplete(game) && (
              <div className="result-bar">
                <span>Result:</span>
                <button className={game.winner === 'us' ? 'primary' : ''} onClick={() => recordWinner('us')}>
                  {teamName('us')} won
                </button>
                <button className={game.winner === 'them' ? 'primary' : ''} onClick={() => recordWinner('them')}>
                  {teamName('them')} won
                </button>
                <span className="muted small">The loser of a game gets first selection in the next one (editable).</span>
              </div>
            )}
          </Card>

          <Card title="Champion pool" subtitle="Click a champion to fill the highlighted step. Greyed champions show why they are gone.">
            <div className="picker-controls">
              <input type="search" placeholder="Search champion" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search champion" />
              <div className="segmented small" role="group" aria-label="Lane filter">
                {(['all', ...ROLES] as const).map((r) => (
                  <button key={r} className={role === r ? 'active' : ''} onClick={() => setRole(r)}>
                    {r === 'all' ? 'All' : r[0].toUpperCase() + r.slice(1)}
                  </button>
                ))}
              </div>
              <button className="ghost" disabled={!actor || actor.type !== 'ban'} onClick={() => choose('')} title="Skip this ban">
                No ban
              </button>
            </div>
            <div className="champ-grid">
              {champions.map(({ name, stat, status }) => {
                const gone = status.state !== 'open';
                const why =
                  status.state === 'locked'
                    ? `G${status.lock.game} ${status.lock.by === 'us' ? teamName('us') : teamName('them')}`
                    : status.state === 'banned'
                      ? 'banned'
                      : status.state === 'picked'
                        ? 'picked'
                        : `${pct(stat.presence)} presence`;
                return (
                  <button key={name} className="champ" data-state={status.state} disabled={gone || !actor} onClick={() => choose(name)} title={why}>
                    <span className="champ-name">{name}</span>
                    <span className="champ-why">{why}</span>
                  </button>
                );
              })}
            </div>
          </Card>
        </div>

        <div className="col-side">
          <Card title="Ban / Steal / Save" subtitle={actor ? adviceList[activeAdvice].hint : 'This draft is complete. Advice resumes in the next game.'}>
            {actor && (
            <>
            <div className="segmented small" role="tablist">
              {(['ban', 'steal', 'save', 'contested'] as AdviceTab[]).map((t) => (
                <button key={t} role="tab" aria-selected={activeAdvice === t} className={activeAdvice === t ? 'active' : ''} onClick={() => setAdviceTab(t)}>
                  {t[0].toUpperCase() + t.slice(1)} ({adviceList[t].items.length})
                </button>
              ))}
            </div>
            <ol className="advice">
              {adviceList[activeAdvice].items.length === 0 && <li className="muted">{adviceList[activeAdvice].empty}</li>}
              {adviceList[activeAdvice].items.map((item) => {
                const canApply = actor?.who === 'us' && ((activeAdvice === 'ban' && actor.type === 'ban') || (activeAdvice !== 'ban' && actor.type === 'pick'));
                return (
                  <li key={item.champion}>
                    <div className="advice-head">
                      <strong>{item.champion}</strong>
                      {canApply && (
                        <button className="mini" onClick={() => choose(item.champion)}>
                          {actor?.type === 'ban' ? 'Ban' : 'Pick'}
                        </button>
                      )}
                    </div>
                    <p className="small">{item.reason}</p>
                  </li>
                );
              })}
            </ol>
            {advice.likelyOpponentPicks.length > 0 && (
              <p className="small muted">
                Their most likely open comfort picks:{' '}
                {advice.likelyOpponentPicks.map((p) => `${p.player} ${p.champion} (${pct(p.share)})`).join(', ')}.
              </p>
            )}
            </>
            )}
          </Card>

          <Card title="Pool status" subtitle={`Open comfort weight this game and the projected cliff (under ${pct(CLIFF_THRESHOLD)}) for later games.`}>
            <PoolStatus title={teamName('them')} players={roster.them} snapshot={snapshot} unavailable={unavailableNow} projections={projections} startGame={current + 2} />
            <PoolStatus title={teamName('us')} players={roster.us} snapshot={snapshot} unavailable={unavailableNow} projections={projections} startGame={current + 2} />
          </Card>

          <Card
            title="Lane form and team strength"
            subtitle="Champion-in-lane form from all official games (shrunk win rate vs. 50%) and how often the player has played the pick. Shown side by side, not merged into a win %: on the holdout a draft term did not beat team strength alone (Method page)."
          >
            <p className="small">
              Team strength and side: <strong>{teamName('us')} {pct(edge.baseline)}</strong> expected before draft (Elo gap {edge.eloGap >= 0 ? '+' : ''}
              {Math.round(edge.eloGap)}). Summed lane form gap: <strong>{edge.draftGap >= 0 ? '+' : ''}{(edge.draftGap * 100).toFixed(1)} pts</strong>.
            </p>
            <table className="table lanes">
              <thead>
                <tr>
                  <th>Lane</th>
                  <th>{teamName('us')}</th>
                  <th>{teamName('them')}</th>
                </tr>
              </thead>
              <tbody>
                {edge.lanes.map((lane) => (
                  <tr key={lane.role}>
                    <td>
                      <RoleTag role={lane.role} />
                    </td>
                    {(['us', 'them'] as const).map((who) => {
                      const side = lane[who];
                      return (
                        <td key={who}>
                          {side ? (
                            <>
                              {side.champion}{' '}
                              <span className={side.rating >= 0 ? 'pos small' : 'neg small'}>
                                {side.rating >= 0 ? '+' : ''}
                                {(side.rating * 100).toFixed(1)}
                              </span>{' '}
                              <span className={side.playerGames === 0 ? 'neg small' : 'muted small'}>
                                {side.playerGames === 0 ? 'first time' : `${side.playerGames}g`}
                              </span>
                            </>
                          ) : (
                            <span className="muted small">-</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <Card title="Fearless locks" subtitle="Picked in earlier games: unavailable to both teams.">
            {locks.size === 0 ? (
              <p className="muted small">Nothing locked yet. Game 1 is open.</p>
            ) : (
              <ul className="locks">
                {[...locks.values()].map((lock) => (
                  <li key={lock.champion} className={lock.by}>
                    <span>{lock.champion}</span>
                    <span className="muted small">
                      G{lock.game} &middot; {lock.by === 'us' ? teamName('us') : teamName('them')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

function DraftBoard({ series, gameIndex, teamName }: { series: SeriesState; gameIndex: number; teamName: (w: 'us' | 'them') => string }) {
  const game = series.games[gameIndex];
  const nextIndex = game.actions.findIndex((v) => v === null);
  const slots = (who: 'us' | 'them', type: 'ban' | 'pick') =>
    DRAFT_ORDER.map((step, i) => ({ step, i })).filter(({ step }) => step.type === type && ownerOf(step, game) === who);
  const column = (who: 'us' | 'them') => (
    <div className={`board-col ${who}`}>
      <h3>
        {teamName(who)} <span className={`side ${who === 'us' ? game.side.us : game.side.us === 'blue' ? 'red' : 'blue'}`}>{who === 'us' ? game.side.us : game.side.us === 'blue' ? 'red' : 'blue'}</span>
        {game.firstSelection === who && <span className="fp">first pick</span>}
      </h3>
      <div className="bans">
        {slots(who, 'ban').map(({ step, i }) => (
          <div key={i} className={`slot ban ${i === nextIndex ? 'next' : ''}`} title={`Step ${step.seq}`}>
            {game.actions[i] === '' ? 'none' : (game.actions[i] ?? `B${step.seq}`)}
          </div>
        ))}
      </div>
      <div className="picks">
        {slots(who, 'pick').map(({ step, i }) => (
          <div key={i} className={`slot pick ${i === nextIndex ? 'next' : ''} ${game.actions[i] ? 'filled' : ''}`} title={`Step ${step.seq}`}>
            <span className="seq">{step.seq}</span>
            {game.actions[i] ?? 'Pick'}
          </div>
        ))}
      </div>
    </div>
  );
  return (
    <div className="board">
      {column('us')}
      {column('them')}
    </div>
  );
}

function PoolStatus({
  title,
  players,
  snapshot,
  unavailable,
  projections,
  startGame,
}: {
  title: string;
  players: Player[];
  snapshot: Snapshot;
  unavailable: ReadonlySet<string>;
  projections: Map<string, { cliffGame: number | null; byGame: number[] }>;
  startGame: number;
}) {
  return (
    <div className="pool-status">
      <h4>{title}</h4>
      {players.map((player) => {
        const cov = coverage(comfortPool(player, snapshot.champions), unavailable);
        const projection = projections.get(player.id);
        const meleeOut = cov.melee.total > 0 && cov.melee.remaining === 0;
        const rangedOut = cov.ranged.total > 0 && cov.ranged.remaining === 0;
        return (
          <div key={player.id} className="pool-row">
            <RoleTag role={player.role} />
            <span className="pool-name">{player.name}</span>
            <Meter value={cov.share} marker={CLIFF_THRESHOLD} tone={cov.share < CLIFF_THRESHOLD ? 'bad' : cov.share < 0.75 ? 'warn' : 'good'} />
            <span className="small">{pct(cov.share)}</span>
            <span className="small muted pool-note">
              {cov.remaining.length} open
              {meleeOut && ' · no melee left'}
              {rangedOut && ' · no ranged left'}
              {projection?.cliffGame && projection.cliffGame >= startGame ? ` · cliff G${projection.cliffGame}` : ''}
            </span>
          </div>
        );
      })}
    </div>
  );
}
