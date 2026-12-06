export const ROLES = ['top', 'jungle', 'mid', 'bot', 'support'] as const;
export type Role = (typeof ROLES)[number];

/** Game-number bucket inside a series: "1".."5" (5 means game 5). */
export type GameBucket = '1' | '2' | '3' | '4' | '5';
export type ByGame = Partial<Record<GameBucket, number>>;

export interface Calibration {
  from: number;
  to: number;
  games: number;
  predicted: number;
  observed: number;
}

export interface Evaluation {
  n: number;
  accuracy: number;
  brier: number;
  calibration: Calibration[];
}

export interface EdgeModel {
  kind: string;
  eloLogit: number;
  draftWeight: number;
  sideLogit: number;
  blueRateBeforeHoldout: number;
  champPriorGames: number;
  holdoutFrom: string;
  holdout: Evaluation;
  holdoutEloOnly: Evaluation;
}

export interface CliffBucket {
  playerGames: number;
  comfortPickRate: number;
  firstTimePickRate: number;
}

export interface CliffBacktest {
  threshold: number;
  open: CliffBucket;
  past_cliff: CliffBucket;
}

export interface ChampionStat {
  picks: number;
  wins: number;
  bans: number;
  presence: number | null;
  roles: Partial<Record<Role, { n: number; w: number }>>;
  mainRole: Role | null;
  rating: Partial<Record<Role, number>>;
  tags: string[];
  ranged: boolean | null;
}

export interface PoolEntry {
  n: number;
  w: number;
  last: string;
  weight: number;
}

export interface Player {
  id: string;
  name: string;
  team: string;
  role: Role;
  games: number;
  pool: Record<string, PoolEntry>;
}

export interface Macro {
  games: number;
  avgDuration: number;
  firstBloodRate: number | null;
  firstDragonRate: number | null;
  firstTowerRate: number | null;
  firstDragonTime: number | null;
  firstTowerTime: number | null;
  scuttleTopRate: number | null;
  scuttleGames: number;
  grubsPerGame: number;
  dragonsPerGame: number;
  heraldsPerGame: number;
  baronsPerGame: number;
}

export interface Team {
  id: string;
  name: string;
  leagues: string[];
  games: number;
  wins: number;
  series: number;
  firstSeen: string;
  lastSeen: string;
  elo: number;
  sides: Record<'blue' | 'red', { games: number; wins: number }>;
  roster: string[];
  bans: Record<string, { n: number; phase1: number; phase2: number; byGame: ByGame }>;
  bansAgainst: Record<string, number>;
  picks: Record<string, { n: number; w: number; byGame: ByGame }>;
  firstPicks: Record<string, number>;
  firstPickGames: number;
  order: Record<'first' | 'second', { games: number; wins: number }>;
  rolePicks: Partial<Record<Role, Record<string, ByGame>>>;
  byGame: Partial<Record<GameBucket, { games: number; wins: number; comfortRate: number | null; noveltyRate: number | null }>>;
  macro: Macro;
}

export interface Snapshot {
  schema: number;
  generatedAt: string;
  source: {
    provider: string;
    games: number;
    series: number;
    from: string;
    to: string;
    events: string[];
    patches: string[];
    gamesRepeatingAnEarlierSeriesPick: number;
  };
  params: { recencyHalfLifeDays: number; comfortMinGames: number };
  model: EdgeModel;
  cliffBacktest: CliffBacktest;
  cliffSensitivity: CliffBacktest[];
  champions: Record<string, ChampionStat>;
  teams: Record<string, Team>;
  players: Record<string, Player>;
}
