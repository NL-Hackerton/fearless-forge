import { useEffect, useMemo, useState } from 'react';
import { MethodPage } from './components/MethodPage';
import { ScoutReport } from './components/ScoutReport';
import { SeriesPlanner } from './components/SeriesPlanner';
import { newSeries, type SeriesState } from './core/fearless';
import { sampleLabel } from './core/insights';
import { rosterPlayers } from './core/pools';
import { mergeScrims, parseScrims } from './core/scrims';
import { decodeSeries, encodeSeries } from './core/share';
import type { Snapshot, Team } from './core/types';

type Tab = 'scout' | 'planner' | 'method';

const DEFAULT_US = 'Cloud9 Kia';
const DEFAULT_THEM = 'Team Liquid Alienware';
const MIN_GAMES = 10;
const SCRIM_KEY = 'fearless-forge.scrims';

function readHash(): { tab: Tab; plan: SeriesState | null } {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const tab = (params.get('tab') as Tab) ?? 'scout';
  const plan = params.get('plan');
  return { tab: ['scout', 'planner', 'method'].includes(tab) ? tab : 'scout', plan: plan ? decodeSeries(plan) : null };
}

export default function App() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const initial = useMemo(readHash, []);
  const [tab, setTab] = useState<Tab>(initial.tab);
  const [series, setSeries] = useState<SeriesState | null>(initial.plan);
  const [scrimText, setScrimText] = useState<string>(() => localStorage.getItem(SCRIM_KEY) ?? '');
  const updateScrims = (text: string) => {
    setScrimText(text);
    localStorage.setItem(SCRIM_KEY, text);
  };

  useEffect(() => {
    fetch('./data/snapshot.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data: Snapshot) => {
        setSnapshot(data);
        setSeries((current) => {
          if (current && data.teams[current.us] && data.teams[current.them]) return current;
          const byName = (name: string) => Object.values(data.teams).find((t) => t.name === name)?.id;
          return newSeries(byName(DEFAULT_US) ?? '', byName(DEFAULT_THEM) ?? '', 5);
        });
      })
      .catch((e: Error) => setError(`Could not load the data snapshot (${e.message}).`));
  }, []);

  useEffect(() => {
    if (!series) return;
    const params = new URLSearchParams({ tab, plan: encodeSeries(series) });
    window.history.replaceState(null, '', `#${params.toString()}`);
  }, [tab, series]);

  const teams = useMemo(() => {
    if (!snapshot) return [];
    return Object.values(snapshot.teams)
      .filter((t) => t.games >= MIN_GAMES)
      .sort((a, b) => leagueRank(a) - leagueRank(b) || b.lastSeen.localeCompare(a.lastSeen) || a.name.localeCompare(b.name));
  }, [snapshot]);

  if (error) return <div className="fatal">{error}</div>;
  if (!snapshot || !series) return <div className="loading">Loading official match data...</div>;

  const us = snapshot.teams[series.us];
  const them = snapshot.teams[series.them];
  const scrims = parseScrims(scrimText, new Set(Object.keys(snapshot.champions)));
  const merged = {
    us: mergeScrims(rosterPlayers(snapshot, series.us), scrims.rows),
    them: mergeScrims(rosterPlayers(snapshot, series.them), scrims.rows),
  };
  const roster = { us: merged.us.players, them: merged.them.players };
  const scrimStatus = {
    rows: scrims.rows.length,
    errors: scrims.errors,
    unmatched: merged.us.unmatched.filter((name) => merged.them.unmatched.includes(name)),
  };
  const pickTeam = (side: 'us' | 'them', id: string) => {
    const next = side === 'us' ? newSeries(id, series.them === id ? series.us : series.them, series.bestOf) : newSeries(series.us === id ? series.them : series.us, id, series.bestOf);
    setSeries(next);
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden>
            F
          </span>
          <div>
            <h1>Fearless Forge</h1>
            <p className="tagline">Plan the whole series, not just the next draft.</p>
          </div>
        </div>
        <div className="matchup" role="group" aria-label="Matchup">
          <TeamSelect label="Our team" value={series.us} teams={teams} onChange={(id) => pickTeam('us', id)} />
          <span className="vs">vs</span>
          <TeamSelect label="Opponent" value={series.them} teams={teams} onChange={(id) => pickTeam('them', id)} />
        </div>
        <nav className="tabs" aria-label="Views">
          {(
            [
              ['scout', 'Scout report'],
              ['planner', 'Series planner'],
              ['method', 'Method & evidence'],
            ] as [Tab, string][]
          ).map(([key, label]) => (
            <button key={key} className={tab === key ? 'tab active' : 'tab'} onClick={() => setTab(key)} aria-current={tab === key}>
              {label}
            </button>
          ))}
        </nav>
      </header>

      <main>
        {tab === 'scout' && them && (
          <ScoutReport
            snapshot={snapshot}
            team={them}
            us={us}
            roster={roster}
            onPlan={() => setTab('planner')}
            scrimText={scrimText}
            onScrimText={updateScrims}
            scrimStatus={scrimStatus}
          />
        )}
        {tab === 'planner' && <SeriesPlanner snapshot={snapshot} series={series} onChange={setSeries} roster={roster} />}
        {tab === 'method' && <MethodPage snapshot={snapshot} />}
      </main>

      <footer className="footer">
        <span>{sampleLabel(snapshot)} &middot; GRID official esports data, used under the hackathon data license. Aggregates only.</span>
        <span>
          Fearless Forge isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or
          managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.
        </span>
      </footer>
    </div>
  );
}

function leagueRank(team: Team): number {
  if (team.leagues.includes('LCS')) return 0;
  if (team.leagues.some((l) => l.startsWith('LTA'))) return 1;
  if (team.leagues.includes('LEC')) return 2;
  return 3;
}

function TeamSelect({ label, value, teams, onChange }: { label: string; value: string; teams: Team[]; onChange: (id: string) => void }) {
  return (
    <label className="team-select">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {teams.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name} ({t.leagues.filter((l) => !l.startsWith('LTA Cross')).join('/')}, {t.games} games)
          </option>
        ))}
      </select>
    </label>
  );
}
