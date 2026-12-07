"""Tests for the GRID extraction and aggregation pipeline.

They use a tiny synthetic feed written on the fly, so no licensed data is needed.
"""

from __future__ import annotations

import json
import math
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

import aggregate
import extract

try:
    from compression import zstd
except ImportError:  # pragma: no cover
    import zstandard as zstd  # type: ignore

CHAMPS_BLUE = ["Gnar", "Vi", "Ahri", "Jinx", "Leona"]
CHAMPS_RED = ["Rumble", "Sejuani", "Azir", "Varus", "Rell"]


def _envelope(events: list[dict]) -> dict:
    return {"id": "env", "occurredAt": "2026-01-01T00:00:00Z", "seriesId": "1", "events": events}


def _game_state(game_id: str, seconds: int, finished: bool = False, draft: list | None = None, teams: list | None = None) -> dict:
    game: dict[str, object] = {"id": game_id, "clock": {"currentSeconds": seconds}, "finished": finished}
    if draft is not None:
        game["draftActions"] = draft
    if teams is not None:
        game["teams"] = teams
    return {"id": "1", "games": [game]}


def _write_feed(path: Path, rolled_back: bool = False) -> None:
    draft = []
    order = "ABABAB" + "ABBAAB" + "BABA" + "BAAB"
    picks = {"A": list(CHAMPS_BLUE), "B": list(CHAMPS_RED)}
    for seq, side in enumerate(order, 1):
        kind = "ban" if seq <= 6 or 13 <= seq <= 16 else "pick"
        champ = picks[side].pop(0) if kind == "pick" else f"Ban{seq}"
        draft.append({"sequenceNumber": seq, "type": kind, "drafter": {"id": "10" if side == "A" else "20"}, "draftable": {"name": champ}})
    teams = [
        {"id": "10", "name": "Blue Team", "side": "blue", "won": True, "kills": 20,
         "players": [{"id": f"b{i}", "name": f"B{i}", "character": {"name": c}, "kills": 1, "deaths": 0, "killAssistsGiven": 2} for i, c in enumerate(CHAMPS_BLUE)]},
        {"id": "20", "name": "Red Team", "side": "red", "won": False, "kills": 5,
         "players": [{"id": f"r{i}", "name": f"R{i}", "character": {"name": c}, "kills": 0, "deaths": 1, "killAssistsGiven": 0} for i, c in enumerate(CHAMPS_RED)]},
    ]
    lines = [
        _envelope([{"type": "team-picked-character", "actor": {"state": {"id": "10"}}, "seriesState": _game_state("g1", 0)}]),
        _envelope([{"type": "player-killed-player", "actor": {"state": {"teamId": "20"}}, "seriesState": _game_state("g1", 200)}]),
        _envelope([{"type": "player-killed-player", "actor": {"state": {"teamId": "10"}}, "seriesState": _game_state("g1", 250)}]),
        _envelope([{"type": "player-killed-BTierNPC", "actor": {"state": {"teamId": "10"}}, "target": {"id": "riftScuttlerTop"}, "seriesState": _game_state("g1", 210)}]),
        _envelope([{"type": "player-completed-slayCloudDrake", "actor": {"state": {"teamId": "10"}}, "seriesState": _game_state("g1", 400)}]),
        _envelope([{"type": "player-completed-slayVoidGrub", "actor": {"state": {"teamId": "20"}}, "seriesState": _game_state("g1", 360)}]),
        _envelope([{"type": "player-completed-destroyTower", "actor": {"state": {"teamId": "10"}}, "seriesState": _game_state("g1", 800)}]),
        _envelope([{"type": "series-ended-game", "seriesState": _game_state("g1", 1800, True, draft, teams)}]),
    ]
    if rolled_back:
        lines.append(_envelope([{"type": "series-!started-game", "target": {"id": "g1"}, "seriesState": {"id": "1", "games": []}}]))
    with zstd.open(path, "wt", encoding="utf-8") as handle:
        for line in lines:
            handle.write(json.dumps(line) + "\n")
        handle.write(json.dumps({"id": "noise", "events": [{"type": "player-purchased-item"}]}) + "\n")


def test_extract_rebuilds_draft_result_and_first_objectives(tmp_path: Path) -> None:
    feed = tmp_path / "events_1_grid.jsonl.zst"
    _write_feed(feed)
    [game] = extract.extract_series(str(feed))
    assert [a["champ"] for a in game["draft"] if a["type"] == "pick"][:2] == ["Gnar", "Rumble"]
    assert game["draft"][0]["seq"] == 1 and len(game["draft"]) == 20
    assert game["first_blood"] == {"t": 200, "team": "20"}
    assert game["first_dragon"] == {"t": 400, "team": "10", "type": "cloud"}
    assert game["first_tower"] == {"t": 800, "team": "10"}
    assert game["first_scuttle"]["side"] == "top"
    assert game["objectives"] == {"dragons": {"10": 1}, "grubs": {"20": 1}}
    assert [p["role"] for p in game["teams"][0]["players"]] == list(extract.ROLES)


def test_extract_drops_rolled_back_games(tmp_path: Path) -> None:
    feed = tmp_path / "events_1_grid.jsonl.zst"
    _write_feed(feed, rolled_back=True)
    assert extract.extract_series(str(feed)) == []


def _game(t: datetime, blue_lineup: list[tuple[str, str]], red_lineup: list[tuple[str, str]], blue_won: bool, series: str = "s", number: int = 1) -> dict:
    def team(tid: str, side: str, lineup: list[tuple[str, str]], won: bool) -> dict:
        return {"id": tid, "name": tid, "side": side, "won": won, "players": [{"id": pid, "name": pid, "champ": c} for pid, c in lineup]}

    return {
        "t": t,
        "series_id": series,
        "game_number": number,
        "teams": [team("A", "blue", blue_lineup, blue_won), team("B", "red", red_lineup, not blue_won)],
        "draft": [],
    }


def test_assign_roles_recovers_lanes_from_shuffled_rosters() -> None:
    lanes = ["top", "jungle", "mid", "bot", "support"]
    a_players = [(f"a-{lane}", f"{lane}Champ{i}") for i, lane in enumerate(lanes)]
    b_players = [(f"b-{lane}", f"{lane}Champ{i}") for i, lane in enumerate(lanes)]
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    games = []
    for k in range(12):
        # GRID order is usually canonical; shuffle a minority of games.
        a = a_players if k % 4 else list(reversed(a_players))
        b = b_players if k % 3 else a_players[:0] + b_players[2:] + b_players[:2]
        games.append(_game(start + timedelta(days=k), a, b, blue_won=k % 2 == 0))
    aggregate.assign_roles(games)
    for game in games:
        for team in game["teams"]:
            for player in team["players"]:
                assert player["role"] == player["id"].split("-", 1)[1]


def test_edge_probability_matches_elo_expectation_without_draft_term() -> None:
    p = aggregate.edge_probability(elo_gap=100, draft_gap=0.0, side_logit=0.0, draft_weight=2.0)
    assert p == pytest.approx(1 / (1 + 10 ** (-100 / 400)))
    shifted = aggregate.edge_probability(elo_gap=0, draft_gap=0.1, side_logit=0.0, draft_weight=2.0)
    assert math.log(shifted / (1 - shifted)) == pytest.approx(0.2)


def test_rolling_state_uses_only_earlier_games() -> None:
    state = aggregate.RollingState()
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    lineup_a = [(f"a{i}", c) for i, c in enumerate(CHAMPS_BLUE)]
    lineup_b = [(f"b{i}", c) for i, c in enumerate(CHAMPS_RED)]
    game = _game(start, lineup_a, lineup_b, blue_won=True)
    aggregate.assign_roles([game])
    assert state.features(game) == (0.0, 0.0)
    state.update(game)
    elo_gap, draft_gap = state.features(game)
    assert elo_gap == pytest.approx(2 * aggregate.ELO_K * 0.5)
    assert draft_gap > 0


def test_cliff_backtest_splits_players_by_open_pool_share() -> None:
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    history_games = []
    # Player "a0" builds a pool of exactly two champions, two games each, before the series.
    for k, champ in enumerate(["Aatrox", "Aatrox", "Gnar", "Gnar"]):
        lineup_a = [("a0", champ)] + [(f"a{i}", f"FillA{k}{i}") for i in range(1, 5)]
        lineup_b = [(f"b{i}", f"FillB{k}{i}") for i in range(5)]
        history_games.append(_game(start + timedelta(days=k), lineup_a, lineup_b, True, series=f"h{k}"))
    # Series: Game 1 spends Aatrox (pool still fully open), Game 2 a0 is at 50% open and
    # Game 3 at 0% after Gnar is used, forcing a first-time pick.
    series = []
    for number, champ in enumerate(["Aatrox", "Gnar", "Jax"], 1):
        lineup_a = [("a0", champ)] + [(f"a{i}", f"SerA{number}{i}") for i in range(1, 5)]
        lineup_b = [(f"b{i}", f"SerB{number}{i}") for i in range(5)]
        series.append(_game(start + timedelta(days=10, hours=number), lineup_a, lineup_b, True, series="s", number=number))
    games = history_games + series
    aggregate.assign_roles(games)
    result = aggregate.cliff_backtest(games, threshold=0.6)
    # a0 is past the cliff in Games 2 and 3: one comfort pick (Gnar) and one first-time pick (Jax).
    assert result["past_cliff"]["playerGames"] == 2
    assert result["past_cliff"]["comfortPickRate"] == 0.5
    assert result["past_cliff"]["firstTimePickRate"] == 0.5
    # Open bucket: history games 3-4 (Gnar not yet comfort) and series Game 1 (Aatrox, comfort).
    assert result["open"]["playerGames"] == 3
    assert result["open"]["comfortPickRate"] == 0.3333
