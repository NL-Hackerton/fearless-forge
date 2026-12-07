# Methodology

## Approach

Fearless Forge treats a Fearless series as one resource-allocation problem instead of five separate drafts. Every champion a team picks is spent for both teams for the rest of the series, so the useful questions for a coach are: what does the opponent repeat, what will each of their players still have in Game 3, 4 or 5, and which of our actions denies them the most for the longest.

1. **Rebuild the games from the official feeds.** 745 GRID League of Legends series (LCK, LEC, LTA, LCS; January 2025 to October 2026) are streamed from compressed JSONL. Only draft, kill, objective, structure, Scuttle Crab and game-end events are parsed. Rolled-back and invalid games are dropped, leaving 1,697 games. None of them re-uses a champion picked earlier in the same series, so the whole dataset is Fearless.
2. **Recover what the feed does not state.** Lanes are inferred jointly from champion-lane and player-lane frequencies (best of 120 permutations per team-game, iterated). Pick order is read from the draft sequence, because the 2026 First Selection rule separates side from first pick.
3. **Describe tendencies with their evidence.** For each team: ban rates by game number in the series and by ban phase, first-pick openers, bans opponents use against them, comfort and first-time pick rates by game number, lane picks in Game 1 versus Games 3-5, and early-game context. Every statement in the app carries n.
4. **Model the series, not the game.** Each player's comfort pool (2+ official games, 120-day recency half-life) is tracked against the Fearless locks. The *pool cliff* is the first game in which a player's open comfort weight falls under 50% if both teams keep spending comfort picks. A backtest on all series, with pools frozen at series start, shows the cliff matters: past it, only 42% of picks come from the player's proven pool (68% before it) and first-time picks double (34% vs 17%).
5. **Turn it into actions.** The advisor scores the next step three ways. A ban denies a champion for one game. A steal picks a champion the opponent relies on and removes it for the rest of the series, weighted by how many games may remain. A save is one of our comfort picks no opponent plays, so it can wait. Contested champions (both sides play them) are flagged as use-it-or-lose-it.
6. **Keep the numbers honest.** We tested a merged draft win %: Elo plus a fixed weight on champion-in-lane form plus the blue-side rate, with no fitted model. On the most recent 20% of games it did not beat team strength alone. So the planner shows team strength and per-lane form side by side, and the Method page publishes the holdout table. Draft data is used to compare options, not to promise outcomes.
7. **Check it against real series.** Cloud9 Kia played five LCS playoff series in 2026 that reached Game 4. In them, players past the cliff repeatedly played champions with zero or one earlier official game. Examples are the bot lane in the Oct 3 loss to LYON and FlyQuest's top laner in Game 5 of the May 23 series Cloud9 won. The README lists all five, including two counter-examples where the side with a first-time pick still won. They are illustrations, not causal claims.

## How it solves the category problem

- **"What pick/ban tendencies repeat most often for this opponent?"** The Scout report ranks repeated bans and first picks with counts and game-number splits, plus the bans other teams use against them.
- **"How does the opponent's draft strategy shift in a Fearless Game 3, 4, or 5?"** Comfort versus first-time pick rates by game number, lane-by-lane Game 1 versus Games 3-5 picks, and projected pool cliffs per player.
- **Spreadsheet chaos.** One page per opponent, a series board that enforces the rules, a share link that reproduces the plan exactly, and a Markdown export for the staff document.

## Limits

No Cloud9 staff member has evaluated the tool yet; the impact case rests on the backtest and the case study. Official games only by default; staff can add their own scrim games in the browser, which stay local; no ward events exist in the LoL feed, so vision is out of scope; first-selection rules after a loss differ by league and are editable per game.
