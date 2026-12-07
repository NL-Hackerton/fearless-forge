"""Turn extracted games into the aggregate snapshot the web app loads.

Only aggregate statistics leave this script (counts, rates, ratings, sample sizes).
No per-game rows are written, so the snapshot cannot be used to reconstruct the
licensed GRID feeds.

Usage:
    python pipeline/aggregate.py --games .cache/games.jsonl --out app/public/data/snapshot.json
"""

from __future__ import annotations

import argparse
import json
import math
from collections import defaultdict
from datetime import datetime, timezone
from itertools import permutations
from pathlib import Path
from urllib.request import urlopen

ROLES = ("top", "jungle", "mid", "bot", "support")
RECENCY_HALF_LIFE_DAYS = 120
COMFORT_MIN_GAMES = 3
ELO_K = 24
CHAMP_PRIOR_GAMES = 10
BAN_PHASE_ONE = range(1, 7)
FIRST_PICK_SEQ = 7
ELO_LOGIT = math.log(10) / 400.0
# Fixed in advance, not fitted: a +0.10 summed champion-in-role win-rate gap moves the
# estimate by +0.2 logit (about +5 percentage points near even).
DRAFT_WEIGHT = 2.0
MELEE_RANGE_MAX = 300
DDRAGON_VERSIONS = "https://ddragon.leagueoflegends.com/api/versions.json"
DDRAGON_CHAMPIONS = "https://ddragon.leagueoflegends.com/cdn/{version}/data/en_US/champion.json"


def parse_time(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def league_of(event: str) -> str:
    return event.split(" - ")[0].strip()


def load_games(path: Path) -> list[dict]:
    games = []
    with open(path, encoding="utf-8") as handle:
        for line in handle:
            game = json.loads(line)
            if len(game.get("teams", [])) != 2:
                continue
            picks = {a["champ"] for a in game["draft"] if a["type"] == "pick"}
            for team in game["teams"]:
                # Substitutes appear as a sixth player; keep the five who played.
                for player in team["players"]:
                    player["name"] = (player["name"] or "").strip()
                team["players"] = [p for p in team["players"] if p["champ"] in picks][:5]
            game["t"] = parse_time(game["started_at"])
            games.append(game)
    games.sort(key=lambda g: (g["t"], g["game_number"]))
    assign_roles(games)
    return games


def assign_roles(games: list[dict], rounds: int = 6) -> None:
    """Infer each player's lane.

    GRID lists the five players of a team in no guaranteed lane order, so lanes are
    inferred jointly: a champion tends to be played in one lane and a player almost
    always stays in one lane. Starting from the listed order (correct in most games),
    each round assigns the best of the 120 lane permutations per team and game, then
    re-estimates both distributions.
    """
    lineups = [team for game in games for team in game["teams"] if len(team["players"]) == 5]
    assignment = [list(range(5)) for _ in lineups]
    perms = list(permutations(range(5)))
    for _ in range(rounds):
        champ_role: dict[str, list[float]] = defaultdict(lambda: [1.0] * 5)
        player_role: dict[str, list[float]] = defaultdict(lambda: [1.0] * 5)
        for team, roles in zip(lineups, assignment):
            for player, role in zip(team["players"], roles):
                champ_role[player["champ"]][role] += 1
                player_role[player["id"]][role] += 3
        champ_log = {c: [math.log(v / sum(r)) for v in r] for c, r in champ_role.items()}
        player_log = {p: [math.log(v / sum(r)) for v in r] for p, r in player_role.items()}
        changed = 0
        for index, team in enumerate(lineups):
            scores = [
                [champ_log[p["champ"]][role] + player_log[p["id"]][role] for role in range(5)]
                for p in team["players"]
            ]
            best = max(perms, key=lambda perm: sum(scores[i][perm[i]] for i in range(5)))
            if list(best) != assignment[index]:
                assignment[index] = list(best)
                changed += 1
        if changed == 0:
            break
    for team, roles in zip(lineups, assignment):
        for player, role in zip(team["players"], roles):
            player["role"] = ROLES[role]
        team["players"].sort(key=lambda p: ROLES.index(p["role"]))


def smoothed(wins: float, games: float, prior: float = CHAMP_PRIOR_GAMES) -> float:
    """Win rate shrunk towards 50% by ``prior`` pseudo-games, centred on zero."""
    return (wins + prior * 0.5) / (games + prior) - 0.5


def logistic(x: float) -> float:
    return 1.0 / (1.0 + math.exp(-x))


class RollingState:
    """Pre-game ratings computed only from games that happened earlier."""

    def __init__(self) -> None:
        self.elo: dict[str, float] = defaultdict(lambda: 1500.0)
        self.champ_role: dict[tuple[str, str], list[float]] = defaultdict(lambda: [0.0, 0.0])

    def features(self, game: dict) -> tuple[float, float]:
        """Blue-minus-red Elo gap and draft (champion-in-role) gap before this game."""
        blue, red = sorted(game["teams"], key=lambda t: t["side"] != "blue")

        def champ_score(team: dict) -> float:
            total = 0.0
            for player in team["players"]:
                wins, games = self.champ_role[(player["champ"], player["role"])]
                total += smoothed(wins, games)
            return total

        return self.elo[blue["id"]] - self.elo[red["id"]], champ_score(blue) - champ_score(red)

    def update(self, game: dict) -> None:
        blue, red = sorted(game["teams"], key=lambda t: t["side"] != "blue")
        expected = 1.0 / (1.0 + 10 ** ((self.elo[red["id"]] - self.elo[blue["id"]]) / 400.0))
        outcome = 1.0 if blue["won"] else 0.0
        self.elo[blue["id"]] += ELO_K * (outcome - expected)
        self.elo[red["id"]] -= ELO_K * (outcome - expected)
        for team in game["teams"]:
            for player in team["players"]:
                record = self.champ_role[(player["champ"], player["role"])]
                record[0] += 1.0 if team["won"] else 0.0
                record[1] += 1.0


def edge_probability(elo_gap: float, draft_gap: float, side_logit: float, draft_weight: float) -> float:
    """Transparent draft-edge estimate (no fitted model).

    Standard Elo expectation on the logit scale, plus a fixed weight on the summed
    smoothed champion-in-role win-rate gap, plus the observed blue-side advantage.
    """
    return logistic(ELO_LOGIT * elo_gap + draft_weight * draft_gap + side_logit)


def evaluate(rows: list[tuple[float, float, int]], side_logit: float, draft_weight: float) -> dict:
    correct = 0
    brier = 0.0
    bins = [[0, 0.0, 0] for _ in range(5)]  # games, sum of predictions, blue wins
    for elo_gap, draft_gap, label in rows:
        p = edge_probability(elo_gap, draft_gap, side_logit, draft_weight)
        correct += int((p >= 0.5) == bool(label))
        brier += (p - label) ** 2
        b = bins[min(int(p * 5), 4)]
        b[0] += 1
        b[1] += p
        b[2] += label
    return {
        "n": len(rows),
        "accuracy": round(correct / len(rows), 4),
        "brier": round(brier / len(rows), 4),
        "calibration": [
            {"from": i / 5, "to": (i + 1) / 5, "games": n, "predicted": round(s / n, 3), "observed": round(w / n, 3)}
            for i, (n, s, w) in enumerate(bins)
            if n
        ],
    }


def build_model(games: list[dict]) -> tuple[dict, RollingState]:
    """Replay games in time order; evaluate the edge estimate on the most recent 20%."""
    state = RollingState()
    rows = []
    for game in games:
        elo_gap, draft_gap = state.features(game)
        blue = next(t for t in game["teams"] if t["side"] == "blue")
        rows.append((elo_gap, draft_gap, 1 if blue["won"] else 0))
        state.update(game)
    split = int(len(rows) * 0.8)
    earlier, holdout = rows[:split], rows[split:]
    blue_rate = sum(label for *_, label in earlier) / len(earlier)
    side_logit = math.log(blue_rate / (1 - blue_rate))
    model = {
        "kind": "transparent-elo-plus-draft",
        "eloLogit": round(ELO_LOGIT, 6),
        "draftWeight": DRAFT_WEIGHT,
        "sideLogit": round(side_logit, 4),
        "blueRateBeforeHoldout": round(blue_rate, 4),
        "champPriorGames": CHAMP_PRIOR_GAMES,
        "holdoutFrom": games[split]["t"].date().isoformat(),
        "holdout": evaluate(holdout, side_logit, DRAFT_WEIGHT),
        "holdoutEloOnly": evaluate(holdout, side_logit, 0.0),
    }
    return model, state


def recency_weight(when: datetime, end: datetime) -> float:
    days = (end - when).total_seconds() / 86400.0
    return 0.5 ** (days / RECENCY_HALF_LIFE_DAYS)


def cliff_backtest(games: list[dict], comfort_min_games: int = 2, threshold: float = 0.5) -> dict:
    """Check the pool-cliff idea against what players actually picked.

    For every player in every game, the comfort pool is frozen at the start of the
    series: champions with ``comfort_min_games``+ earlier official games, recency
    weighted. The open share is the part of that pool not yet locked by earlier games
    of the same series. Players are split at ``threshold``. For each side we report how
    often the actual pick came from the pre-series comfort pool. We also report how
    often it was a champion the player had never played in an official game.
    """
    history: dict[str, dict[str, list[datetime]]] = defaultdict(lambda: defaultdict(list))
    by_series: dict[str, list[dict]] = defaultdict(list)
    for game in games:
        by_series[game["series_id"]].append(game)
    buckets = {"open": [0, 0, 0], "past_cliff": [0, 0, 0]}  # player-games, comfort picks, first-time picks
    for series in sorted(by_series.values(), key=lambda gs: gs[0]["t"]):
        series.sort(key=lambda g: g["game_number"])
        start = series[0]["t"]
        pools = {}
        for game in series:
            for team in game["teams"]:
                for player in team["players"]:
                    if player["id"] not in pools:
                        played = history[player["id"]]
                        pools[player["id"]] = {
                            champ: sum(recency_weight(when, start) for when in dates)
                            for champ, dates in played.items()
                            if len(dates) >= comfort_min_games
                        }
        locked: set[str] = set()
        for game in series:
            for team in game["teams"]:
                for player in team["players"]:
                    pool = pools[player["id"]]
                    total = sum(pool.values())
                    if total == 0:
                        continue
                    share = sum(w for champ, w in pool.items() if champ not in locked) / total
                    bucket = buckets["past_cliff" if share < threshold else "open"]
                    bucket[0] += 1
                    bucket[1] += int(player["champ"] in pool)
                    bucket[2] += int(not history[player["id"]][player["champ"]])
            locked |= {player["champ"] for team in game["teams"] for player in team["players"]}
        for game in series:
            for team in game["teams"]:
                for player in team["players"]:
                    history[player["id"]][player["champ"]].append(game["t"])
    return {
        "threshold": threshold,
        **{
            name: {"playerGames": n, "comfortPickRate": rate(c, n), "firstTimePickRate": rate(f, n)}
            for name, (n, c, f) in buckets.items()
        },
    }


def rate(numerator: float, denominator: float) -> float | None:
    return round(numerator / denominator, 4) if denominator else None


def load_champion_classes(path: Path) -> dict[str, dict]:
    """Champion class tags and melee/ranged flag from Riot Data Dragon ``champion.json``.

    Only ``name``, ``tags`` and attack range are used; no artwork. The file is
    downloaded on demand into the git-ignored cache.
    """
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        with urlopen(DDRAGON_VERSIONS, timeout=30) as response:
            version = json.load(response)[0]
        with urlopen(DDRAGON_CHAMPIONS.format(version=version), timeout=30) as response:
            path.write_bytes(response.read())
    data = json.loads(path.read_text(encoding="utf-8"))["data"]
    return {
        champ["name"]: {"tags": champ["tags"], "ranged": champ["stats"]["attackrange"] > MELEE_RANGE_MAX}
        for champ in data.values()
    }


def new_team_entry(team: dict) -> dict:
    return {
        "id": team["id"],
        "name": team["name"],
        "leagues": set(),
        "games": 0,
        "wins": 0,
        "series": set(),
        "firstSeen": None,
        "lastSeen": None,
        "sides": {"blue": [0, 0], "red": [0, 0]},
        "bans": defaultdict(lambda: {"n": 0, "phase1": 0, "phase2": 0, "byGame": defaultdict(int)}),
        "bansAgainst": defaultdict(int),
        "picks": defaultdict(lambda: {"n": 0, "w": 0, "byGame": defaultdict(int)}),
        "firstPicks": defaultdict(int),
        "firstPickGames": 0,
        "order": {"first": [0, 0], "second": [0, 0]},
        "rolePicks": defaultdict(lambda: defaultdict(lambda: defaultdict(int))),
        "byGame": defaultdict(lambda: {"games": 0, "wins": 0, "comfort": 0, "novel": 0, "slots": 0}),
        "macro": defaultdict(float),
        "lastRoster": [],
    }


def finish_team(entry: dict, elo: float) -> dict:
    """Turn running counters into the JSON shape the app reads (types.ts ``Team``)."""
    macro = entry["macro"]
    games_n = macro["games"] or 1

    def avg_time(name: str) -> float | None:
        return round(macro[name + "_t"] / macro[name + "_tn"]) if macro[name + "_tn"] else None

    by_game = {
        bucket: {
            "games": stat["games"],
            "wins": stat["wins"],
            "comfortRate": rate(stat["comfort"], stat["slots"]),
            "noveltyRate": rate(stat["novel"], stat["slots"]),
        }
        for bucket, stat in sorted(entry["byGame"].items(), key=lambda kv: kv[0])
    }
    return {
        "id": entry["id"],
        "name": entry["name"],
        "leagues": sorted(entry["leagues"]),
        "games": entry["games"],
        "wins": entry["wins"],
        "series": len(entry["series"]),
        "firstSeen": entry["firstSeen"],
        "lastSeen": entry["lastSeen"],
        "elo": round(elo, 1),
        "sides": {side: {"games": n, "wins": w} for side, (n, w) in entry["sides"].items()},
        "roster": entry["lastRoster"],
        "bans": {
            champ: {"n": b["n"], "phase1": b["phase1"], "phase2": b["phase2"], "byGame": dict(b["byGame"])}
            for champ, b in sorted(entry["bans"].items(), key=lambda kv: -kv[1]["n"])
        },
        "bansAgainst": dict(sorted(entry["bansAgainst"].items(), key=lambda kv: -kv[1])),
        "picks": {
            champ: {"n": p["n"], "w": p["w"], "byGame": dict(p["byGame"])}
            for champ, p in sorted(entry["picks"].items(), key=lambda kv: -kv[1]["n"])
        },
        "firstPicks": dict(sorted(entry["firstPicks"].items(), key=lambda kv: -kv[1])),
        "firstPickGames": entry["firstPickGames"],
        "order": {name: {"games": n, "wins": w} for name, (n, w) in entry["order"].items()},
        "rolePicks": {
            role: {
                champ: dict(buckets)
                for champ, buckets in sorted(champs.items(), key=lambda kv: -sum(kv[1].values()))
            }
            for role, champs in entry["rolePicks"].items()
        },
        "byGame": by_game,
        "macro": {
            "games": int(macro["games"]),
            "avgDuration": round(macro["duration"] / games_n),
            "firstBloodRate": rate(macro["first_blood"], games_n),
            "firstDragonRate": rate(macro["first_dragon"], games_n),
            "firstTowerRate": rate(macro["first_tower"], games_n),
            "firstDragonTime": avg_time("first_dragon"),
            "firstTowerTime": avg_time("first_tower"),
            "scuttleTopRate": rate(macro["scuttle_top"], macro["scuttle_n"]),
            "scuttleGames": int(macro["scuttle_n"]),
            "grubsPerGame": round(macro["grubs"] / games_n, 2),
            "dragonsPerGame": round(macro["dragons"] / games_n, 2),
            "heraldsPerGame": round(macro["heralds"] / games_n, 2),
            "baronsPerGame": round(macro["barons"] / games_n, 2),
        },
    }


def aggregate(games: list[dict], classes: dict[str, dict]) -> dict:
    end = games[-1]["t"]
    model, state = build_model(games)

    champions: dict[str, dict] = defaultdict(
        lambda: {"picks": 0, "wins": 0, "bans": 0, "roles": defaultdict(lambda: [0, 0])}
    )
    teams: dict[str, dict] = {}
    players: dict[str, dict] = {}
    prior_counts: dict[tuple[str, str], int] = defaultdict(int)

    for game in games:
        number = game["game_number"]
        bucket = str(min(number, 5))
        league = league_of(game["event"])
        day = game["t"].date().isoformat()
        for action in game["draft"]:
            if action["type"] == "ban":
                champions[action["champ"]]["bans"] += 1
        for team in game["teams"]:
            opponent = next(t for t in game["teams"] if t["id"] != team["id"])
            entry = teams.setdefault(team["id"], new_team_entry(team))
            entry["name"] = team["name"]
            entry["leagues"].add(league)
            entry["games"] += 1
            entry["wins"] += int(team["won"])
            entry["series"].add(game["series_id"])
            entry["firstSeen"] = entry["firstSeen"] or day
            entry["lastSeen"] = day
            entry["sides"][team["side"]][0] += 1
            entry["sides"][team["side"]][1] += int(team["won"])
            entry["lastRoster"] = [p["id"] for p in team["players"]]

            for action in game["draft"]:
                if action["type"] == "ban" and action["team"] == team["id"]:
                    ban = entry["bans"][action["champ"]]
                    ban["n"] += 1
                    ban["phase1" if action["seq"] in BAN_PHASE_ONE else "phase2"] += 1
                    ban["byGame"][bucket] += 1
                elif action["type"] == "ban" and action["team"] == opponent["id"]:
                    entry["bansAgainst"][action["champ"]] += 1
            own_picks = [a for a in game["draft"] if a["type"] == "pick" and a["team"] == team["id"]]
            # 2026 "First Selection" decouples side from pick order, so use draft order.
            first_selection = bool(own_picks) and own_picks[0]["seq"] == FIRST_PICK_SEQ
            if first_selection:
                entry["firstPicks"][own_picks[0]["champ"]] += 1
                entry["firstPickGames"] += 1
            order = entry["order"]["first" if first_selection else "second"]
            order[0] += 1
            order[1] += int(team["won"])

            by_game = entry["byGame"][bucket]
            by_game["games"] += 1
            by_game["wins"] += int(team["won"])
            for player in team["players"]:
                champ = player["champ"]
                pick = entry["picks"][champ]
                pick["n"] += 1
                pick["w"] += int(team["won"])
                pick["byGame"][bucket] += 1
                entry["rolePicks"][player["role"]][champ][bucket] += 1
                champions[champ]["picks"] += 1
                champions[champ]["wins"] += int(team["won"])
                role_stat = champions[champ]["roles"][player["role"]]
                role_stat[0] += 1
                role_stat[1] += int(team["won"])

                seen = prior_counts[(player["id"], champ)]
                by_game["slots"] += 1
                by_game["comfort"] += int(seen >= COMFORT_MIN_GAMES)
                by_game["novel"] += int(seen == 0)
                prior_counts[(player["id"], champ)] += 1

                record = players.setdefault(
                    player["id"],
                    {"id": player["id"], "name": player["name"], "team": team["id"], "role": player["role"], "games": 0, "pool": {}},
                )
                record["name"] = player["name"]
                record["team"] = team["id"]
                record["role"] = player["role"]
                record["games"] += 1
                pool = record["pool"].setdefault(champ, {"n": 0, "w": 0, "last": day, "weight": 0.0})
                pool["n"] += 1
                pool["w"] += int(team["won"])
                pool["last"] = day
                pool["weight"] += recency_weight(game["t"], end)

            macro = entry["macro"]
            macro["games"] += 1
            macro["duration"] += game["duration"] or 0
            for key in ("first_blood", "first_dragon", "first_tower"):
                event = game[key]
                if event is not None:
                    macro[key] += int(event["team"] == team["id"])
                    if event["team"] == team["id"] and event.get("t") is not None:
                        macro[key + "_t"] += event["t"]
                        macro[key + "_tn"] += 1
            scuttle = game["first_scuttle"]
            if scuttle is not None and scuttle["team"] == team["id"]:
                macro["scuttle_n"] += 1
                macro["scuttle_top"] += int(scuttle["side"] == "top")
            objectives = game.get("objectives") or {}
            for key in ("grubs", "dragons", "heralds", "barons"):
                macro[key] += (objectives.get(key) or {}).get(team["id"], 0)

    champion_rows = {}
    total_games = len(games)
    for name, stat in sorted(champions.items()):
        roles = {role: {"n": n, "w": w} for role, (n, w) in stat["roles"].items()}
        meta = classes.get(name, {})
        champion_rows[name] = {
            "picks": stat["picks"],
            "wins": stat["wins"],
            "bans": stat["bans"],
            "presence": rate(stat["picks"] + stat["bans"], total_games),
            "roles": roles,
            "mainRole": max(roles, key=lambda r: roles[r]["n"]) if roles else None,
            "rating": {role: round(smoothed(*state.champ_role[(name, role)]), 4) for role in roles},
            "tags": meta.get("tags", []),
            "ranged": meta.get("ranged"),
        }

    repeats = 0
    seen_in_series: dict[str, set[str]] = defaultdict(set)
    for game in games:
        picks = {a["champ"] for a in game["draft"] if a["type"] == "pick"}
        repeats += int(bool(picks & seen_in_series[game["series_id"]]))
        seen_in_series[game["series_id"]] |= picks

    for record in players.values():
        for stat in record["pool"].values():
            stat["weight"] = round(stat["weight"], 3)
        record["pool"] = dict(sorted(record["pool"].items(), key=lambda kv: -kv[1]["weight"]))

    events = sorted({g["event"] for g in games})
    return {
        "schema": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": {
            "provider": "GRID official esports data (Sky's The Limit 2026 starter)",
            "games": total_games,
            "series": len({g["series_id"] for g in games}),
            "from": games[0]["t"].date().isoformat(),
            "to": end.date().isoformat(),
            "events": events,
            "patches": sorted({g["patch"] for g in games}, key=lambda p: [int(x) for x in p.split(".") if x.isdigit()]),
            "gamesRepeatingAnEarlierSeriesPick": repeats,
        },
        "params": {
            "recencyHalfLifeDays": RECENCY_HALF_LIFE_DAYS,
            "comfortMinGames": COMFORT_MIN_GAMES,
        },
        "model": model,
        "cliffBacktest": cliff_backtest(games),
        "cliffSensitivity": [cliff_backtest(games, threshold=t) for t in (0.4, 0.6)],
        "champions": champion_rows,
        "teams": {tid: finish_team(entry, state.elo[tid]) for tid, entry in teams.items()},
        "players": players,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build the aggregate snapshot loaded by the web app.")
    parser.add_argument("--games", default=".cache/games.jsonl")
    parser.add_argument("--champions", default=".cache/ddragon-champion.json")
    parser.add_argument("--out", default="app/public/data/snapshot.json")
    args = parser.parse_args(argv)
    games = load_games(Path(args.games))
    snapshot = aggregate(games, load_champion_classes(Path(args.champions)))
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    model = snapshot["model"]
    print(
        f"{snapshot['source']['games']} games, {len(snapshot['teams'])} teams, {len(snapshot['players'])} players; "
        f"holdout acc {model['holdout']['accuracy']} (elo-only {model['holdoutEloOnly']['accuracy']}), "
        f"size {out.stat().st_size // 1024} KiB"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
