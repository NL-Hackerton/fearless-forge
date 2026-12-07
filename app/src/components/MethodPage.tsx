import type { Snapshot } from '../core/types';
import { Card, pct } from './ui';

export function MethodPage({ snapshot }: { snapshot: Snapshot }) {
  const m = snapshot.model;
  const s = snapshot.source;
  const cliff = snapshot.cliffBacktest;
  return (
    <div className="method">
      <Card title="Where the numbers come from">
        <ol className="steps">
          <li>
            <strong>Stream the official GRID feeds.</strong> {s.series} League of Legends series ({s.events.length} events, {s.from} to {s.to}) are read line by line
            from the compressed JSONL files. Only draft, kill, objective, structure and game-end events are parsed.
          </li>
          <li>
            <strong>Rebuild each game.</strong> Picks and bans come from the final <code>draftActions</code>; rolled-back and invalid games are dropped, leaving{' '}
            {s.games.toLocaleString('en-US')} games. All series in the data are Fearless: {s.gamesRepeatingAnEarlierSeriesPick} games re-use a champion picked earlier in
            the same series.
          </li>
          <li>
            <strong>Infer lanes.</strong> GRID lists players in no fixed lane order, so lanes are assigned jointly: each team's five players are matched to five lanes by
            the best of 120 permutations, scoring how often the champion and the player appear in each lane, repeated until stable.
          </li>
          <li>
            <strong>Aggregate.</strong> Team pick/ban counts by game number in the series, pick order (2026 First Selection separates side from first pick), player champion
            pools with a {snapshot.params.recencyHalfLifeDays}-day recency half-life, and early-game context. Only these aggregates ship with the app.
          </li>
        </ol>
      </Card>

      <Card
        title="Does the pool cliff predict anything? Backtest on every series"
        subtitle={`Each player's comfort pool is frozen at the start of the series; open share = part of it not yet locked by earlier games of that series. Split at ${pct(cliff.threshold)}.`}
      >
        <table className="table">
          <thead>
            <tr>
              <th>Player state when drafting</th>
              <th>Player-games</th>
              <th>Pick came from pre-series comfort pool</th>
              <th>First-time pick (no earlier official game)</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Open share {'>='} {pct(cliff.threshold)}</td>
              <td>{cliff.open.playerGames.toLocaleString('en-US')}</td>
              <td>{pct(cliff.open.comfortPickRate, 1)}</td>
              <td>{pct(cliff.open.firstTimePickRate, 1)}</td>
            </tr>
            <tr>
              <td>Past the cliff ({'<'} {pct(cliff.threshold)})</td>
              <td>{cliff.past_cliff.playerGames.toLocaleString('en-US')}</td>
              <td>{pct(cliff.past_cliff.comfortPickRate, 1)}</td>
              <td>{pct(cliff.past_cliff.firstTimePickRate, 1)}</td>
            </tr>
          </tbody>
        </table>
        <p className="small muted">
          Past the cliff, players fall back to champions outside their proven pool far more often. That is the window a Fearless plan can aim at: force the cliff
          early for the opponent's key player, and keep our own players above it.
        </p>
        <p className="small muted">
          Threshold sensitivity (comfort-pool pick rate, open vs. past the cliff):{' '}
          {snapshot.cliffSensitivity
            .map((s) => `${pct(s.threshold)}: ${pct(s.open.comfortPickRate, 1)} vs ${pct(s.past_cliff.comfortPickRate, 1)} (n = ${s.past_cliff.playerGames.toLocaleString('en-US')} past the cliff)`)
            .join('; ')}
          . The gap holds at every threshold, so the 50% line is a convenient marker rather than a tuned value.
        </p>
      </Card>

      <div className="grid two">
        <Card title="Definitions">
          <dl className="defs">
            <dt>Comfort pool</dt>
            <dd>Champions a player has played in 2+ official games, weighted by recency.</dd>
            <dt>Open comfort weight</dt>
            <dd>Share of that weight on champions still available in the current game (not Fearless-locked, not banned or picked).</dd>
            <dt>Pool cliff</dt>
            <dd>The first game in which open comfort weight falls under 50% if both teams keep spending their highest-weight comfort champion each game.</dd>
            <dt>Ban</dt>
            <dd>Denies a champion for one game. Bans do not carry over in Fearless.</dd>
            <dt>Steal</dt>
            <dd>Picking a champion the opponent relies on. The pick locks it for both teams for the rest of the series.</dd>
            <dt>Save</dt>
            <dd>One of our comfort champions that no current opponent player has in their pool, so it can wait for a later game.</dd>
            <dt>Comfort pick / first-time pick</dt>
            <dd>Pick by a player with 3+ / 0 earlier official games on that champion, counted in time order (no look-ahead).</dd>
          </dl>
        </Card>

        <Card title="Why the planner shows no single win %" subtitle={`Holdout: games from ${m.holdoutFrom} onward (${m.holdout.n} games), ratings built only from earlier games.`}>
          <p className="small">
            We tested a merged estimate with no trained model: a fixed weight ({m.draftWeight}) on the summed, shrunk champion-in-lane win-rate gap added to the
            standard Elo expectation and the blue-side rate seen before the holdout ({pct(m.blueRateBeforeHoldout, 1)}).
          </p>
          <table className="table">
            <thead>
              <tr>
                <th>Estimate</th>
                <th>Accuracy</th>
                <th>Brier score</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Team strength + side</td>
                <td>{pct(m.holdoutEloOnly.accuracy, 1)}</td>
                <td>{m.holdoutEloOnly.brier.toFixed(3)}</td>
              </tr>
              <tr>
                <td>+ merged draft term</td>
                <td>{pct(m.holdout.accuracy, 1)}</td>
                <td>{m.holdout.brier.toFixed(3)}</td>
              </tr>
            </tbody>
          </table>
          <table className="table">
            <thead>
              <tr>
                <th>Predicted</th>
                <th>Games</th>
                <th>Mean predicted</th>
                <th>Observed</th>
              </tr>
            </thead>
            <tbody>
              {m.holdout.calibration.map((c) => (
                <tr key={c.from}>
                  <td>
                    {pct(c.from)}-{pct(c.to)}
                  </td>
                  <td>{c.games}</td>
                  <td>{pct(c.predicted, 1)}</td>
                  <td>{pct(c.observed, 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted">
            Reading: the merged draft term did not beat team strength alone (the calibration table above is for the merged version). Published draft-only models sit near
            55-60%. So the planner shows the team-strength number and per-lane form side by side and leaves the judgement to the staff.
          </p>
        </Card>
      </div>

      <Card title="Limits">
        <ul className="limits">
          <li>Official games only. Scrim pools are usually deeper; a coach should treat a pool cliff as the floor of what the opponent has shown on stage.</li>
          <li>Small samples are labelled on every statement (n). Roster changes mid-season split a player's history across teams.</li>
          <li>The GRID LoL feed has no ward events, so vision is not covered. Scuttle side is a proxy for jungle starting side.</li>
          <li>Rule variations (who gets first selection after a loss) differ by league; the planner lets you set it per game.</li>
        </ul>
      </Card>
    </div>
  );
}
