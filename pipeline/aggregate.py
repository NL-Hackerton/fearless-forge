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
from collections import Counter, defaultdict
from datetime import datetime, timezone
from itertools import permutations
from pathlib import Path

ROLES = ("top", "jungle", "mid", "bot", "support")
RECENCY_HALF_LIFE_DAYS = 120
COMFORT_MIN_GAMES = 3
ELO_K = 24
CHAMP_PRIOR_GAMES = 10
BAN_PHASE_ONE = range(1, 7)
FIRST_PICK_SEQ = 7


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
        self.player_champ: dict[tuple[str, str], int] = defaultdict(int)

    def features(self, game: dict) -> tuple[list[float], dict[str, float]]:
        blue, red = sorted(game["teams"], key=lambda t: t["side"] != "blue")
        elo_diff = (self.elo[blue["id"]] - self.elo[red["id"]]) / 400.0

        def champ_score(team: dict) -> float:
            total = 0.0
            for player in team["players"]:
                wins, games = self.champ_role[(player["champ"], player["role"])]
                total += smoothed(wins, games)
            return total

        def comfort(team: dict) -> float:
            return sum(
                math.log1p(self.player_champ[(player["id"], player["champ"])]) for player in team["players"]
            )

        return [elo_diff, champ_score(blue) - champ_score(red), comfort(blue) - comfort(red)], {
            "blue": blue["id"],
            "red": red["id"],
        }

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
                self.player_champ[(player["id"], player["champ"])] += 1


def fit_logistic(rows: list[tuple[list[float], int]], epochs: int = 4000, rate: float = 0.5, l2: float = 1e-3):
    """Plain batch gradient descent; three features, a bias, small L2 penalty."""
    weights = [0.0] * (len(rows[0][0]) + 1)
    n = len(rows)
    for _ in range(epochs):
        grad = [0.0] * len(weights)
        for features, label in rows:
            z = weights[0] + sum(w * x for w, x in zip(weights[1:], features))
            error = logistic(z) - label
            grad[0] += error
            for i, x in enumerate(features, 1):
                grad[i] += error * x
        for i in range(len(weights)):
            penalty = l2 * weights[i] if i else 0.0
            weights[i] -= rate * (grad[i] / n + penalty)
    return weights


def evaluate(weights: list[float], rows: list[tuple[list[float], int]]) -> dict:
    correct = 0
    brier = 0.0
    for features, label in rows:
        p = logistic(weights[0] + sum(w * x for w, x in zip(weights[1:], features)))
        correct += int((p >= 0.5) == bool(label))
        brier += (p - label) ** 2
    return {"n": len(rows), "accuracy": round(correct / len(rows), 4), "brier": round(brier / len(rows), 4)}


def build_model(games: list[dict]) -> tuple[dict, RollingState]:
    state = RollingState()
    rows = []
    for game in games:
        features, _ = state.features(game)
        blue = next(t for t in game["teams"] if t["side"] == "blue")
        rows.append((features, 1 if blue["won"] else 0))
        state.update(game)
    split = int(len(rows) * 0.8)
    warmup = 150  # first games have no rating history
    train, holdout = rows[warmup:split], rows[split:]
    weights = fit_logistic(train)
    baseline_blue = sum(label for _, label in holdout) / len(holdout)
    elo_only = fit_logistic([([f[0]], y) for f, y in train])
    model = {
        "intercept": round(weights[0], 4),
        "eloScale": round(weights[1], 4),
        "champWeight": round(weights[2], 4),
        "comfortWeight": round(weights[3], 4),
        "champPriorGames": CHAMP_PRIOR_GAMES,
        "trainGames": len(train),
        "holdout": evaluate(weights, holdout),
        "holdoutEloOnly": evaluate(elo_only, [([f[0]], y) for f, y in holdout]),
        "holdoutBlueRate": round(baseline_blue, 4),
        "holdoutFrom": games[split]["t"].date().isoformat(),
    }
    return model, state


def recency_weight(when: datetime, end: datetime) -> float:
    days = (end - when).total_seconds() / 86400.0
    return 0.5 ** (days / RECENCY_HALF_LIFE_DAYS)


def rate(numerator: float, denominator: float) -> float | None:
    return round(numerator / denominator, 4) if denominator else None


def aggregate(games: list[dict]) -> dict:
    end = games[-1]["t"]
    model, state = build_model(games)

    champions: dict[str, dict] = defaultdict(
        lambda: {"picks": 0, "wins": 0, "bans": 0, "roles": defaultdict(lambda: [0, 0])}
    )
    teams: dict[str, dict] = {}
    players: dict[str, dict] = {}
    prior_counts: dict[tuple[str, str], int] = defaultdict(int)

    def team_entry(team: dict) -> dict:
        entry = teams.get(team["id"])
        if entry is None:
            entry = teams[team["id"]] = {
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
                "byGame": defaultdict(lambda: {"games": 0, "wins": 0, "comfort": 0, "novel": 0, "slots": 0}),
                "macro": defaultdict(float),
                "lastRoster": [],
            }
        entry["name"] = team["name"]
        return entry

    for game in games:
        number = game["game_number"]
        bucket = str(min(number, 5))
        league = league_of(game["event"])
        day = game["t"].date().isoformat()
        for action in game["draft"]:
            if action["type"] == "ban":
                champions[action["champ"]]["bans"] += 1
        by_id = {t["id"]: t for t in game["teams"]}
        for team in game["teams"]:
            opponent = next(t for t in game["teams"] if t["id"] != team["id"])
            entry = team_entry(team)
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
            if own_picks and own_picks[0]["seq"] == FIRST_PICK_SEQ:
                entry["firstPicks"][own_picks[0]["champ"]] += 1
                entry["firstPickGames"] += 1

            by_game = entry["byGame"][bucket]
            by_game["games"] += 1
            by_game["wins"] += int(team["won"])
            for player in team["players"]:
                champ = player["champ"]
                pick = entry["picks"][champ]
                pick["n"] += 1
                pick["w"] += int(team["won"])
                pick["byGame"][bucket] += 1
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
                event = game.get(key)
                if event:
                    macro[key] += int(event["team"] == team["id"])
                    if event["team"] == team["id"] and event.get("t") is not None:
                        macro[key + "_t"] += event["t"]
                        macro[key + "_tn"] += 1
            scuttle = game.get("first_scuttle")
            if scuttle and scuttle["team"] == team["id"]:
                macro["scuttle_n"] += 1
                macro["scuttle_top"] += int(scuttle["side"] == "top")
            objectives = game.get("objectives") or {}
            for key in ("grubs", "dragons", "heralds", "barons"):
                macro[key] += (objectives.get(key) or {}).get(team["id"], 0)
        del by_id

    def finish_team(entry: dict) -> dict:
        macro = entry["macro"]
        games_n = macro["games"] or 1

        def avg_time(key: str) -> float | None:
            return round(macro[key + "_t"] / macro[key + "_tn"]) if macro[key + "_tn"] else None

        by_game = {}
        for bucket, stat in sorted(entry["byGame"].items()):
            by_game[bucket] = {
                "games": stat["games"],
                "wins": stat["wins"],
                "comfortRate": rate(stat["comfort"], stat["slots"]),
                "noveltyRate": rate(stat["novel"], stat["slots"]),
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
            "elo": round(state.elo[entry["id"]], 1),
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

    champion_rows = {}
    total_games = len(games)
    for name, stat in sorted(champions.items()):
        roles = {role: {"n": n, "w": w} for role, (n, w) in stat["roles"].items()}
        champion_rows[name] = {
            "picks": stat["picks"],
            "wins": stat["wins"],
            "bans": stat["bans"],
            "presence": rate(stat["picks"] + stat["bans"], total_games),
            "roles": roles,
            "mainRole": max(roles, key=lambda r: roles[r]["n"]) if roles else None,
            "rating": {
                role: round(smoothed(*state.champ_role[(name, role)]), 4)
                for role in roles
            },
        }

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
            "fearlessRepeatRate": None,
        },
        "params": {
            "recencyHalfLifeDays": RECENCY_HALF_LIFE_DAYS,
            "comfortMinGames": COMFORT_MIN_GAMES,
        },
        "model": model,
        "champions": champion_rows,
        "teams": {tid: finish_team(entry) for tid, entry in teams.items()},
        "players": players,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--games", default=".cache/games.jsonl")
    parser.add_argument("--out", default="app/public/data/snapshot.json")
    args = parser.parse_args(argv)
    games = load_games(Path(args.games))
    snapshot = aggregate(games)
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
