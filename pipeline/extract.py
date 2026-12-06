"""Extract one compact record per League of Legends game from GRID series feeds.

The output (``games.jsonl``) is a *derived copy of licensed data* and must never be
committed or deployed. ``aggregate.py`` turns it into the aggregate statistics the
web app ships with.

Usage:
    python pipeline/extract.py --data ../stl-hackathon-2026-grid-starter --out .cache/games.jsonl
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import Iterator

try:  # Python 3.14+
    from compression import zstd as _zstd

    def _open_zst(path: Path):
        return _zstd.open(path, "rt", encoding="utf-8")
except ImportError:  # pragma: no cover - older interpreters
    import zstandard as _zstd  # type: ignore

    def _open_zst(path: Path):
        return _zstd.open(path, "rt", encoding="utf-8")

ROLES = ("top", "jungle", "mid", "bot", "support")

# Substrings that mark the only envelopes we need. Checking them before json.loads
# skips most of each feed (item purchases, ability casts, level-ups).
_WANTED = (
    "team-picked-character",
    "team-banned-character",
    "team-!picked-character",
    "team-!banned-character",
    "player-killed-player",
    "player-completed-slay",
    "player-completed-destroyTower",
    "player-killed-BTierNPC",
    "series-ended-game",
    "series-!started-game",
)

OBJECTIVE_TYPES = {
    "player-completed-slayVoidGrub": "grubs",
    "player-completed-slayRiftHerald": "heralds",
    "player-completed-slayBaron": "barons",
    "player-completed-slayElderDragon": "elders",
    "player-completed-slayVoraciousAtakhan": "atakhan",
}
DRAKE_PREFIX = "player-completed-slay"
DRAKE_SUFFIX = "Drake"


def iter_envelopes(path: Path) -> Iterator[dict]:
    with _open_zst(path) as handle:
        for line in handle:
            if any(token in line for token in _WANTED):
                yield json.loads(line)


def _clock(event: dict, game_id: str) -> int | None:
    state = event.get("seriesState") or {}
    for game in state.get("games") or []:
        if game.get("id") == game_id:
            seconds = (game.get("clock") or {}).get("currentSeconds")
            if isinstance(seconds, (int, float)):
                return round(seconds)
            return None
    return None


def _current_game_id(event: dict) -> str | None:
    state = event.get("seriesState") or {}
    games = state.get("games") or []
    return games[-1].get("id") if games else None


def _new_game() -> dict:
    return {
        "first_blood": None,
        "first_dragon": None,
        "first_tower": None,
        "first_scuttle": None,
        "objectives": {},
        "draft_events": [],
    }


def extract_series(path: str) -> list[dict]:
    """Return per-game macro events and drafts for one series feed."""
    games: dict[str, dict] = {}
    final_games: dict[str, dict] = {}
    rolled_back: set[str] = set()

    for envelope in iter_envelopes(Path(path)):
        for event in envelope["events"]:
            kind = event["type"]
            if kind == "series-!started-game":
                gid = (event.get("target") or {}).get("id") or _current_game_id(event)
                if gid:
                    rolled_back.add(gid)
                continue
            if kind == "series-ended-game":
                state = event.get("seriesState") or {}
                for game in state.get("games") or []:
                    if game.get("finished"):
                        final_games[game["id"]] = game
                continue

            gid = _current_game_id(event)
            if gid is None:
                continue
            record = games.setdefault(gid, _new_game())
            actor_state = (event.get("actor") or {}).get("state") or {}
            team_id = actor_state.get("teamId") or actor_state.get("id")
            clock = _clock(event, gid)

            if kind in (
                "team-picked-character",
                "team-banned-character",
                "team-!picked-character",
                "team-!banned-character",
            ):
                record["draft_events"].append(kind)
            elif kind == "player-killed-player" and record["first_blood"] is None:
                record["first_blood"] = {"t": clock, "team": team_id}
            elif kind == "player-completed-destroyTower" and record["first_tower"] is None:
                record["first_tower"] = {"t": clock, "team": team_id}
            elif kind == "player-killed-BTierNPC" and record["first_scuttle"] is None:
                target = (event.get("target") or {}).get("id", "")
                if target.startswith("riftScuttler"):
                    record["first_scuttle"] = {
                        "t": clock,
                        "team": team_id,
                        "side": "top" if target.endswith("Top") else "bot",
                    }
            elif kind in OBJECTIVE_TYPES:
                key = OBJECTIVE_TYPES[kind]
                bucket = record["objectives"].setdefault(key, {})
                bucket[team_id] = bucket.get(team_id, 0) + 1
            elif kind.startswith(DRAKE_PREFIX) and kind.endswith(DRAKE_SUFFIX):
                bucket = record["objectives"].setdefault("dragons", {})
                bucket[team_id] = bucket.get(team_id, 0) + 1
                if record["first_dragon"] is None:
                    record["first_dragon"] = {
                        "t": clock,
                        "team": team_id,
                        "type": kind.removeprefix(DRAKE_PREFIX).removesuffix(DRAKE_SUFFIX).lower(),
                    }

    out = []
    for gid, final in final_games.items():
        if gid in rolled_back:
            continue
        macro = games.get(gid, _new_game())
        draft = []
        for action in final.get("draftActions") or []:
            draftable = action.get("draftable") or {}
            draft.append(
                {
                    "seq": int(action.get("sequenceNumber", 0)),
                    "type": action.get("type"),
                    "team": (action.get("drafter") or {}).get("id"),
                    "champ": draftable.get("name"),
                }
            )
        draft.sort(key=lambda a: a["seq"])
        teams = []
        for team in final.get("teams") or []:
            players = []
            for index, player in enumerate(team.get("players") or []):
                character = player.get("character") or {}
                players.append(
                    {
                        "id": player.get("id"),
                        "name": player.get("name"),
                        "role": ROLES[index] if index < len(ROLES) else "sub",
                        "champ": character.get("name"),
                        "kills": player.get("kills"),
                        "deaths": player.get("deaths"),
                        "assists": player.get("killAssistsGiven"),
                    }
                )
            teams.append(
                {
                    "id": team.get("id"),
                    "name": team.get("name"),
                    "side": team.get("side"),
                    "won": bool(team.get("won")),
                    "kills": team.get("kills"),
                    "players": players,
                }
            )
        clock = final.get("clock") or {}
        out.append(
            {
                "game_id": gid,
                "duration": clock.get("currentSeconds"),
                "teams": teams,
                "draft": draft,
                "first_blood": macro["first_blood"],
                "first_dragon": macro["first_dragon"],
                "first_tower": macro["first_tower"],
                "first_scuttle": macro["first_scuttle"],
                "objectives": macro["objectives"],
            }
        )
    return out


def load_index(data_dir: Path) -> tuple[dict[str, dict[str, str]], dict[str, dict[str, str]]]:
    series: dict[str, dict[str, str]] = {}
    with open(data_dir / "lol" / "series.csv", newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            series[row["series_id"]] = row
    games: dict[str, dict[str, str]] = {}
    with open(data_dir / "meta" / "games.csv", newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            if row["title"] == "lol" and row["session_valid"] == "True" and row["finished"] == "True":
                games[row["game_id"]] = row
    return series, games


def _work(args: tuple[str, str]) -> tuple[str, list[dict] | str]:
    series_id, path = args
    try:
        return series_id, extract_series(path)
    except Exception as exc:  # keep the batch going; report at the end
        return series_id, f"{type(exc).__name__}: {exc}"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Extract one compact record per LoL game from GRID series feeds.")
    parser.add_argument("--data", default=os.environ.get("STL_DATA_DIR", "../stl-hackathon-2026-grid-starter"))
    parser.add_argument("--out", default=".cache/games.jsonl")
    parser.add_argument("--workers", type=int, default=4)
    args = parser.parse_args(argv)

    data_dir = Path(args.data)
    series_index, game_index = load_index(data_dir)
    jobs = [(sid, str(data_dir / row["file"])) for sid, row in series_index.items()]
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    written = errors = 0
    with ProcessPoolExecutor(max_workers=args.workers) as pool, open(out_path, "w", encoding="utf-8") as sink:
        for done, (series_id, result) in enumerate(pool.map(_work, jobs, chunksize=4), 1):
            if isinstance(result, str):
                errors += 1
                print(f"[warn] {series_id}: {result}", file=sys.stderr)
                continue
            meta = series_index[series_id]
            for game in result:
                row = game_index.get(game["game_id"])
                if row is None:  # invalid session or unfinished game
                    continue
                game.update(
                    series_id=series_id,
                    event=meta["event"],
                    stage=meta["stage"],
                    game_number=int(row["game_number"]),
                    patch=row["patch"],
                    started_at=row["started_at"],
                    winner=row["winner_team_id"],
                )
                sink.write(json.dumps(game, ensure_ascii=False) + "\n")
                written += 1
            if done % 50 == 0:
                print(f"{done}/{len(jobs)} series", file=sys.stderr)
    print(f"wrote {written} games to {out_path} ({errors} series failed)", file=sys.stderr)
    return 0 if errors == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
