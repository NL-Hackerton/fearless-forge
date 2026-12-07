# Fearless Forge

**Plan the whole Fearless series, not just the next draft.** A draft-preparation tool for League of Legends coaching staff (built for Cloud9 Kia's LCS staff) that turns official GRID match data into an opponent dossier, a Bo3/Bo5 Fearless series board, and a Ban / Steal / Save advisor that knows which champions each side will run out of first.

- Live demo: https://nl-hackerton.github.io/fearless-forge/ (no login, runs in the browser)
- Demo video (2 min): https://youtu.be/qZl1FPW_PRg
- Category: Cloud9 x JetBrains "Sky's The Limit" Hackathon 2026, Category 2 (LoL): Macro Scouting & Draft Management System
- License: MIT (code). GRID data is not included; see [Data and licensing](#data-and-licensing).

## The problem

Every 2025-2026 LCK, LEC, LTA and LCS series in the official data is Fearless: a champion picked in Game 1 is gone for both teams for the rest of the series. In those 1,697 games the share of picks that are a player's first official game on a champion rises from 24% in Game 1 to 33% in Game 5, and the share of proven comfort picks falls from 47% to 34%. A spreadsheet of pick/ban counts answers "what do they like?" but not "what will they have left in Game 4, and how do we get them there?".

## What it does

| View | Coaching question it answers |
|---|---|
| **Scout report** | What pick/ban tendencies repeat for this opponent, and how does their drafting shift from Game 1 to Games 3-5? Every statement shows its sample size (n) and a sample-strength label. |
| **Player pools and pool cliffs** | How deep is each opponent player's proven pool (2+ official games, recency weighted), how much of it is melee vs. ranged, and in which game does it fall under 50% if both teams keep spending comfort picks? |
| **Series planner** | A full Bo3/Bo5 Fearless board with the 2026 First Selection order (side and first pick chosen separately). Picks lock for both teams in later games; bans do not. Record results to roll into the next game; the loser gets first selection (editable). |
| **Ban / Steal / Save advisor** | For the next step: *Ban* = deny for this game only; *Steal* = pick a champion the opponent relies on, which removes it for the rest of the series; *Save* = our comfort picks nobody on their roster plays, so they can wait; *Contested* = both teams play it, use it or lose it. Each line names the players and their game counts. |
| **Lane form and team strength** | Side by side for the current draft: the team-strength expectation (Elo and side) and, per lane, each pick's champion-in-lane form and how many official games the player has on it ("first time" is flagged). Not merged into a single win %, because on the holdout a draft term did not beat team strength alone. |
| **Export and share** | Scout report and series plan as Markdown for the staff document; a share link reproduces the exact plan. Small samples get a banner. |
| **Method & evidence** | Pipeline, definitions, the holdout table, the pool-cliff backtest with threshold sensitivity, and limits. |

### Does the pool cliff mean anything?

Backtest over every series in the data, with each player's pool frozen at the start of the series (no look-ahead):

| Player state when drafting | Player-games | Pick from pre-series comfort pool | First-time pick |
|---|---:|---:|---:|
| Open comfort share at or above 50% | 13,787 | 68.1% | 16.9% |
| Past the cliff (below 50%) | 1,618 | 42.0% | 33.9% |

Past the cliff, players leave their proven pool far more often. That is the window a Fearless plan can aim at.

Threshold sensitivity: at a 40% line the comfort-pick rate is 67.5% vs 31.3% past the cliff (n = 891); at 60% it is 68.5% vs 50.4% (n = 2,668).

### Case study: Cloud9 Kia's 2026 LCS playoff series

The pool cliff shows up in Cloud9 Kia's own deciding games (each player's pool frozen at the start of the series, official games only):

| Series (2026) | Result | Players past the cliff and what they picked |
|---|---|---|
| Split 3 Playoffs vs LYON, Oct 3 | LYON 3-1 | Game 3: Cloud9's bot laner, at 41% of his comfort pool, picked Cassiopeia (1 earlier game) and the mid laner Vex (first official game). Game 4: the bot laner played Aphelios (first official game). LYON's top laner also went off-pool (Garen) while their support stayed on a 10-game pick. |
| Split 2 Playoffs vs FlyQuest, May 23 | Cloud9 3-2 | Game 5: FlyQuest's top laner was down to 14% of his pool and played Akali (first official game), their support Renata Glasc (1 game). Cloud9 had four players past the cliff too, but three of them were still on proven picks (Gnar 16 games, Alistar 16, Jhin 5). |
| Split 1 Playoffs vs LYON, Mar 1 | LYON 3-1 | Game 4: Cloud9's top laner at 19% of his pool (Rek'Sai, 2 games) and mid laner on Ryze (1 game). |

Observed, not causal: the deciding games are where pools run out, and the side that still has proven picks left looks better placed. That is what the series planner and the pool meters are built to manage.

### Screenshots

| Scout report | Series planner |
|---|---|
| ![Scout report](docs/screenshots/scout.png) | ![Series planner](docs/screenshots/planner.png) |
| **Player pools and cliffs** | **Method and evidence** |
| ![Player pools](docs/screenshots/pools.png) | ![Method page](docs/screenshots/method.png) |

### A coach's walkthrough

1. Open the **Scout report** for the next opponent. The *Game plan* card names the player who reaches the pool cliff first (for Team Liquid Alienware: their jungler, in Game 3) and his top comfort picks, a steal list, and a save list.
2. Read the evidence cards: repeated bans by game number, Game 1 vs. Games 3-5 picks per lane, first-selection openers, early-game context. Every card shows n.
3. Open the **Series planner**, set first selection and side, and draft Game 1 with the advisor: ban for this game, steal to remove a champion for the series, save uncontested picks.
4. Record the result. Game 2 opens with all picks locked for both teams and the pool meters updated; the cliff column shows who is about to run out.
5. Copy the share link or export the Markdown plan into the staff document.

### How it compares

| Capability | Free draft simulators (Drafter.lol, scoutahead.pro, uDrafter) | Public hackathon Fearless boards | Fearless Forge |
|---|---|---|---|
| Fearless locks across a Bo3/Bo5 | Yes | Yes | Yes, with 2026 First Selection order and loser-gets-first-selection rolls |
| Opponent tendencies from official data | Limited or none | Yes | Yes, split by game number in the series, each with n |
| Per-player pool depth, melee/ranged, projected pool cliff | Not found | Some show remaining pools | Yes, plus a backtest of the cliff on every series |
| Ban vs. steal vs. save economy | No | Ban suggestions | Yes, three separate lists with named evidence |
| Win estimate | Some | Yes | Shown as experimental, with a published holdout where it does not beat team strength |

Based on the public pages and repositories reviewed on 2026-12-06; paid team tools may offer more than their marketing pages show.

## How it works

```mermaid
flowchart LR
  A[GRID series feeds<br/>745 .jsonl.zst files] -->|stream, filter 10 event types| B[extract.py<br/>one record per game]
  B --> C[aggregate.py<br/>lane inference, Elo, pools,<br/>game-number splits, backtests]
  C -->|aggregates only| D[snapshot.json]
  D --> E[React app<br/>pure TypeScript core:<br/>fearless rules, pools, advisor, edge]
```

1. **Extract** (`pipeline/extract.py`): streams each compressed feed line by line and only parses envelopes that carry draft, kill, objective, structure, Scuttle Crab or game-end events. Drafts come from the final `draftActions`; rolled-back games (`series-!started-game`) and invalid sessions are dropped. All 745 series feeds run in about 7 seconds on a laptop; 728 series contain at least one valid finished game (1,697 games).
2. **Aggregate** (`pipeline/aggregate.py`):
   - Lane inference: GRID does not list players in lane order, so each team's five players are matched to lanes by the best of 120 permutations using champion-lane and player-lane frequencies, iterated until stable.
   - First Selection: since 2026 side and first pick are chosen separately, so pick order is read from the draft sequence (verified on all 1,683 complete drafts), not from side.
   - Team splits by game number in the series, ban phases, first-pick openers, respect bans, early-game context (first dragon/tower/blood, void grubs, first Scuttle Crab side as a proxy for jungle start).
   - Player pools with a 120-day recency half-life; "comfort" and "first-time" counted in time order.
   - Team strength and lane form: the standard Elo expectation plus the blue-side rate gives the team-strength number; each pick's shrunk champion-in-lane win rate gives the lane form. An earlier version merged both into one win %, but on the latest 20% of games that merged number did not beat team strength alone (63.2% vs 65.9% accuracy), so the planner now shows them side by side. Nothing is trained; the holdout table is on the Method page.
3. **App** (`app/`): React 19 + TypeScript + Vite. All rules and scoring live in a framework-free core (`app/src/core`) covered by Vitest; the UI only renders it. Plans are encoded in the URL, so there is no server.

## JetBrains tools: what each one did

| Tool | What it did in this project |
|---|---|
| **PyCharm 2026.3** (free tier) | Project model in `.idea/` (Python 3.15 SDK, source and excluded folders), shared run configurations for the whole workflow (`Extract GRID feeds` with the `STL_DATA_DIR` variable, `Aggregate snapshot` chained to it, `pytest: pipeline`, `Web: tests (vitest)`, `Web: build`), and a project inspection profile. PyCharm's inspection engine was run headlessly on the pipeline after each change; the first run reported 21 findings (shadowed names in nested closures, unchecked optionals, untyped CSV loaders, a PEP 8 slice), the pipeline was refactored until the run came back clean. Reports: [`docs/jetbrains/`](docs/jetbrains/). |

More detail on how AI coding agents and the IDE were combined: [AI_SHOWCASE.md](AI_SHOWCASE.md).

## Run it

Prebuilt aggregates are committed, so the app runs without the GRID data:

```bash
cd app
npm install
npm run dev        # or: npm run build && npm run preview
npm test           # core rules, pools, advisor, share links
```

Rebuild the snapshot from the official data (Python 3.14+; on older versions `pip install zstandard`):

```bash
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git ../stl-hackathon-2026-grid-starter
(cd ../stl-hackathon-2026-grid-starter && git sparse-checkout set lol meta)
python3 pipeline/extract.py --data ../stl-hackathon-2026-grid-starter --out .cache/games.jsonl
python3 pipeline/aggregate.py --games .cache/games.jsonl --out app/public/data/snapshot.json
python3 -m pytest pipeline     # synthetic feed, no licensed data needed
```

In PyCharm, open this folder and use the shared run configurations instead.

## Data and licensing

- GRID event feeds are licensed for this hackathon only. They are never committed: `.gitignore` covers the data repo, `*.zst`, `*.jsonl` and the `.cache/` folder with the per-game extract. `app/public/data/snapshot.json` contains aggregate statistics only (counts, rates, ratings, sample sizes) and cannot be used to rebuild the feeds.
- No model is trained on the data. The snapshot will be taken offline at the end of the hackathon period, as the data license requires.
- Champion classes (`tags`) and melee/ranged come from Riot Data Dragon `champion.json`, downloaded at build time into the ignored cache. No Riot artwork is used; champions are shown by name.

Fearless Forge isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc. Match data provided by GRID.
