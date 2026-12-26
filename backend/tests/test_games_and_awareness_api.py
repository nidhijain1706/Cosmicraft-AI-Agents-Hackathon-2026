"""Unit, privacy, migration, concurrency, and E2E tests for generic games and Focus Awareness."""

from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from threading import Barrier
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.db import db_session, init_db
from app.economy_config import (
    AWAY_THRESHOLD_SEC,
    DEFAULT_AWARENESS_ALLOWLIST,
    DEFAULT_AWARENESS_BLOCKLIST,
    DROWSY_THRESHOLD_SEC,
    FOCUS_CAM_BONUS_COINS,
    GAME_COMPLETION_COINS,
    GAME_DAILY_COIN_CAP,
    HEAD_TURNED_THRESHOLD_SEC,
    PHONE_THRESHOLD_SEC,
    SIGNAL_COOLDOWN_SEC,
    SITE_THRESHOLD_SEC,
    STUDYING_SILENCE_SEC,
    WINDOW_PRESENCE_RATIO,
    YAWN_COUNT_THRESHOLD,
    YAWN_WINDOW_SEC,
)
from app.main import app
from app.repositories.activities_repo import ActivitiesRepository


@pytest.fixture()
def temp_db_path(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Configure an isolated temporary SQLite database with mock LLM and pinned-date support."""
    db_file = tmp_path / "rebot_games_awareness_test.db"
    monkeypatch.setenv("SQLITE_DB_PATH", str(db_file))
    monkeypatch.setenv("LLM_PROVIDER", "mock")
    monkeypatch.delenv("REBOT_ALLOW_DEMO_FAST_COINS", raising=False)
    monkeypatch.setenv("REBOT_MAX_LOCAL_DATE_SKEW_DAYS", "off")
    return db_file


@pytest.fixture()
def api_client(temp_db_path: Path) -> Iterator[TestClient]:
    """Provide a FastAPI TestClient wired to the temporary SQLite database."""
    with TestClient(app) as client:
        yield client


def test_awareness_settings_defaults_and_table_privacy_columns(
    api_client: TestClient,
    temp_db_path: Path,
) -> None:
    """Opt-in defaults are False, match economy_config, and schema holds zero media/URL cols."""
    resp = api_client.get(
        "/v1/focus/awareness/settings",
        params={"session_id": "fresh_student", "local_date": "2026-12-22"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["session_id"] == "fresh_student"
    assert body["focus_cam_enabled"] is False
    assert body["screen_watch_enabled"] is False
    assert body["checkins_today"] == 0
    assert body["checkins_date"] == "2026-12-22"
    assert body["allowlist"] == list(DEFAULT_AWARENESS_ALLOWLIST)
    assert body["blocklist"] == list(DEFAULT_AWARENESS_BLOCKLIST)
    assert "youtube.com" not in body["allowlist"]
    assert "youtube.com" not in body["blocklist"]
    assert body["thresholds"] == {
        "drowsy_threshold_sec": DROWSY_THRESHOLD_SEC,
        "phone_threshold_sec": PHONE_THRESHOLD_SEC,
        "head_turned_threshold_sec": HEAD_TURNED_THRESHOLD_SEC,
        "away_threshold_sec": AWAY_THRESHOLD_SEC,
        "site_threshold_sec": SITE_THRESHOLD_SEC,
        "yawn_count_threshold": YAWN_COUNT_THRESHOLD,
        "yawn_window_sec": YAWN_WINDOW_SEC,
        "window_presence_ratio": WINDOW_PRESENCE_RATIO,
        "signal_cooldown_sec": SIGNAL_COOLDOWN_SEC,
        "studying_silence_sec": STUDYING_SILENCE_SEC,
    }
    assert body["updated_at"].endswith("Z")

    # GET must remain read-only (no row inserted).
    with db_session(temp_db_path) as conn:
        row_count = conn.execute(
            "SELECT COUNT(*) FROM focus_awareness_settings WHERE session_id = ?",
            ("fresh_student",),
        ).fetchone()[0]
        columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(focus_awareness_settings)").fetchall()
        }
    assert row_count == 0
    assert columns == {
        "session_id",
        "focus_cam_enabled",
        "screen_watch_enabled",
        "thresholds_json",
        "allowlist_json",
        "blocklist_json",
        "checkins_today",
        "checkins_date",
        "updated_at",
    }
    forbidden_substrings = ("image", "frame", "video", "screenshot", "url", "title", "history")
    for col in columns:
        assert not any(bad in col.lower() for bad in forbidden_substrings)


def test_awareness_settings_partial_update_and_hostname_normalization(
    api_client: TestClient,
) -> None:
    """PUT supports partial updates, lowercases/dedupes hostnames, and preserves untouched keys."""
    sid = "prefs_student"
    put1 = api_client.put(
        "/v1/focus/awareness/settings",
        json={
            "session_id": sid,
            "focus_cam_enabled": True,
            "allowlist": ["  DOCS.GOOGLE.COM ", "youtube.com", "docs.google.com", "localhost"],
            "thresholds": {"drowsy_threshold_sec": 110, "signal_cooldown_sec": 600},
            "local_date": "2026-12-22",
        },
    )
    assert put1.status_code == 200
    body1 = put1.json()
    assert body1["focus_cam_enabled"] is True
    assert body1["screen_watch_enabled"] is False
    assert body1["allowlist"] == ["docs.google.com", "youtube.com", "localhost"]
    assert body1["blocklist"] == list(DEFAULT_AWARENESS_BLOCKLIST)
    assert body1["thresholds"]["drowsy_threshold_sec"] == 110
    assert body1["thresholds"]["signal_cooldown_sec"] == 600
    assert body1["thresholds"]["phone_threshold_sec"] == PHONE_THRESHOLD_SEC

    # Second partial update toggles screen watch only; prior values must remain intact.
    put2 = api_client.put(
        "/v1/focus/awareness/settings",
        json={"session_id": sid, "screen_watch_enabled": True, "local_date": "2026-12-22"},
    )
    assert put2.status_code == 200
    body2 = put2.json()
    assert body2["focus_cam_enabled"] is True
    assert body2["screen_watch_enabled"] is True
    assert body2["allowlist"] == ["docs.google.com", "youtube.com", "localhost"]
    assert body2["thresholds"]["drowsy_threshold_sec"] == 110

    # Allowing empty list clears allowlist/blocklist cleanly when student wants to.
    put3 = api_client.put(
        "/v1/focus/awareness/settings",
        json={"session_id": sid, "blocklist": [], "local_date": "2026-12-22"},
    )
    assert put3.status_code == 200
    assert put3.json()["blocklist"] == []


@pytest.mark.parametrize(
    "bad_host",
    [
        "",
        "   ",
        "https://youtube.com",
        "http://docs.google.com",
        "chrome://settings",
        "youtube.com/watch?v=dQw4w9WgXcQ",
        "youtube.com?foo=bar",
        "youtube.com#section",
        "user@youtube.com",
        "youtube.com:8080",
        "*.youtube.com",
        "youtube com",
        "-bad.com",
        "bad-.com",
        "bad..com",
        "youtube.com.",
        "notahost",
        f"{'a' * 64}.com",
    ],
)
def test_awareness_settings_rejects_invalid_hostnames(
    api_client: TestClient,
    bad_host: str,
) -> None:
    """Allowlist and blocklist must accept bare hostnames only and reject URLs/paths/etc."""
    resp_allow = api_client.put(
        "/v1/focus/awareness/settings",
        json={"session_id": "host_val", "allowlist": [bad_host]},
    )
    assert resp_allow.status_code == 422

    resp_block = api_client.put(
        "/v1/focus/awareness/settings",
        json={"session_id": "host_val", "blocklist": [bad_host]},
    )
    assert resp_block.status_code == 422


def test_awareness_endpoints_reject_unexpected_fields_and_bad_thresholds(
    api_client: TestClient,
) -> None:
    """extra='forbid' must reject media/URL/title fields and out-of-range thresholds with 422."""
    for extra_field, extra_val in [
        ("frame", "base64data"),
        ("image", "data:image/png;base64,abc"),
        ("screenshot", "blob"),
        ("url", "https://youtube.com/watch?v=1"),
        ("full_url", "https://youtube.com/watch?v=1"),
        ("page_title", "My Secret Tab"),
        ("history", ["youtube.com"]),
    ]:
        put_resp = api_client.put(
            "/v1/focus/awareness/settings",
            json={"session_id": "strict_u", extra_field: extra_val},
        )
        assert put_resp.status_code == 422, f"PUT accepted forbidden field {extra_field}"

        log_resp = api_client.post(
            "/v1/focus/awareness/log",
            json={"session_id": "strict_u", extra_field: extra_val},
        )
        assert log_resp.status_code == 422, f"LOG accepted forbidden field {extra_field}"

    # Out-of-bounds and unknown threshold fields.
    assert (
        api_client.put(
            "/v1/focus/awareness/settings",
            json={"session_id": "strict_u", "thresholds": {"drowsy_threshold_sec": 59}},
        ).status_code
        == 422
    )
    assert (
        api_client.put(
            "/v1/focus/awareness/settings",
            json={"session_id": "strict_u", "thresholds": {"drowsy_threshold_sec": 121}},
        ).status_code
        == 422
    )
    assert (
        api_client.put(
            "/v1/focus/awareness/settings",
            json={"session_id": "strict_u", "thresholds": {"phone_threshold_sec": 181}},
        ).status_code
        == 422
    )
    assert (
        api_client.put(
            "/v1/focus/awareness/settings",
            json={"session_id": "strict_u", "thresholds": {"window_presence_ratio": 0.5}},
        ).status_code
        == 422
    )
    assert (
        api_client.put(
            "/v1/focus/awareness/settings",
            json={"session_id": "strict_u", "thresholds": {"unknown_knob": 10}},
        ).status_code
        == 422
    )

    # URL-like or oversized tuning_hint rejected with 422.
    for bad_hint in [
        "https://youtube.com/watch?v=1",
        "Check out www.example.com",
        "youtube.com/watch?v=abc",
        "data:image/png;base64,AAAA",
        "a" * 121,
    ]:
        assert (
            api_client.post(
                "/v1/focus/awareness/log",
                json={"session_id": "strict_u", "tuning_hint": bad_hint},
            ).status_code
            == 422
        )

    # Benign slash text without a URL (e.g. reads/writes on paper) is allowed.
    ok_slash = api_client.post(
        "/v1/focus/awareness/log",
        json={
            "session_id": "strict_u",
            "increment_checkin": False,
            "tuning_hint": "often reads/writes on paper",
            "local_date": "2026-12-22",
        },
    )
    assert ok_slash.status_code == 200
    assert ok_slash.json()["tuning_hint_saved"] is True


def test_awareness_log_date_scoping_and_tuning_hint_memory(
    api_client: TestClient,
) -> None:
    """checkins_today increments per local_date, resets on new day, and saves tuning_hint."""
    sid = "checkin_u"
    first = api_client.post(
        "/v1/focus/awareness/log",
        json={
            "session_id": sid,
            "increment_checkin": True,
            "tuning_hint": "often reads with head down",
            "local_date": "2026-12-21",
        },
    )
    assert first.status_code == 200
    assert first.json() == {
        "session_id": sid,
        "checkins_today": 1,
        "checkins_date": "2026-12-21",
        "tuning_hint_saved": True,
    }

    second = api_client.post(
        "/v1/focus/awareness/log",
        json={"session_id": sid, "increment_checkin": True, "local_date": "2026-12-21"},
    )
    assert second.status_code == 200
    assert second.json()["checkins_today"] == 2
    assert second.json()["tuning_hint_saved"] is False

    # Delayed request from earlier day must not rewind stored date or count.
    earlier = api_client.post(
        "/v1/focus/awareness/log",
        json={"session_id": sid, "increment_checkin": True, "local_date": "2026-12-20"},
    )
    assert earlier.status_code == 200
    assert earlier.json()["checkins_date"] == "2026-12-21"
    assert earlier.json()["checkins_today"] == 2

    # Next day resets checkins_today on GET and restarts counter on POST.
    next_day_get = api_client.get(
        "/v1/focus/awareness/settings",
        params={"session_id": sid, "local_date": "2026-12-22"},
    )
    assert next_day_get.status_code == 200
    assert next_day_get.json()["checkins_today"] == 0
    assert next_day_get.json()["checkins_date"] == "2026-12-22"

    next_day_post = api_client.post(
        "/v1/focus/awareness/log",
        json={"session_id": sid, "increment_checkin": True, "local_date": "2026-12-22"},
    )
    assert next_day_post.status_code == 200
    assert next_day_post.json()["checkins_today"] == 1
    assert next_day_post.json()["checkins_date"] == "2026-12-22"

    memories = api_client.get("/v1/memory", params={"session_id": sid}).json()["memories"]
    hint_mems = [m for m in memories if m["key"] == "focus_tuning_hint"]
    assert len(hint_mems) == 1
    assert hint_mems[0]["category"] == "preference"
    assert hint_mems[0]["value"] == "often reads with head down"


def test_generic_games_high_scores_legacy_compat_and_daily_coin_cap(
    api_client: TestClient,
    temp_db_path: Path,
) -> None:
    """Generic games log scores, best_metric, memories, and capped positive-only coins."""
    sid = "gamer_student"

    # Empty high scores initially.
    empty = api_client.get("/v1/games/high-scores", params={"session_id": sid})
    assert empty.status_code == 200
    assert empty.json() == {"session_id": sid, "scores": {}}

    # 1. simon_says via generic endpoint preserves legacy memory keys.
    simon = api_client.post(
        "/v1/games/result",
        json={
            "session_id": sid,
            "game_type": "simon_says",
            "won": True,
            "score": 6,
            "rounds": 6,
            "local_date": "2026-12-22",
        },
    )
    assert simon.status_code == 201
    simon_body = simon.json()
    assert simon_body["game_type"] == "simon_says"
    assert simon_body["high_score"] == 6
    assert simon_body["best_metric"] == {"rounds": 6}
    assert simon_body["coins_earned"] == GAME_COMPLETION_COINS
    assert simon_body["total_coins"] == GAME_COMPLETION_COINS
    assert {m["key"] for m in simon_body["memory_updates"]} == {
        "last_simon_says",
        "simon_high_score",
    }

    # 2. star_match wins track lowest moves & elapsed_sec across wins.
    star1 = api_client.post(
        "/v1/games/result",
        json={
            "session_id": sid,
            "game_type": "star_match",
            "won": True,
            "score": 120,
            "rounds": 14,
            "metadata": {"grid": "4x3", "moves": 14, "elapsed_sec": 38},
            "local_date": "2026-12-22",
        },
    )
    assert star1.status_code == 201
    assert star1.json()["best_metric"] == {"moves": 14, "elapsed_sec": 38}
    assert star1.json()["coins_earned"] == GAME_COMPLETION_COINS
    assert star1.json()["total_coins"] == GAME_COMPLETION_COINS * 2
    assert {m["key"] for m in star1.json()["memory_updates"]} == {
        "last_star_match",
        "star_match_high_score",
    }

    star2 = api_client.post(
        "/v1/games/result",
        json={
            "session_id": sid,
            "game_type": "star_match",
            "won": True,
            "score": 100,
            "rounds": 12,
            "metadata": {"grid": "4x3", "moves": 12, "elapsed_sec": 45},
            "local_date": "2026-12-22",
        },
    )
    assert star2.status_code == 201
    assert star2.json()["high_score"] == 120
    assert star2.json()["best_metric"] == {"moves": 12, "elapsed_sec": 38}

    # 3. quiz_dash + future game type work without schema changes.
    quiz = api_client.post(
        "/v1/games/result",
        json={
            "session_id": sid,
            "game_type": "quiz_dash",
            "won": True,
            "score": 80,
            "rounds": 8,
            "metadata": {"best_streak": 5, "topic": "Space & Planets"},
            "local_date": "2026-12-22",
        },
    )
    assert quiz.status_code == 201
    assert quiz.json()["best_metric"] == {"best_streak": 5}

    future = api_client.post(
        "/v1/games/result",
        json={
            "session_id": sid,
            "game_type": "future_puzzle_2",
            "won": True,
            "score": 50,
            "rounds": 4,
            "local_date": "2026-12-22",
        },
    )
    assert future.status_code == 201
    assert future.json()["total_coins"] == GAME_DAILY_COIN_CAP

    # 6th game on same local day hits non-farmable daily cap -> 0 extra coins!
    capped = api_client.post(
        "/v1/games/result",
        json={
            "session_id": sid,
            "game_type": "quiz_dash",
            "won": True,
            "score": 90,
            "rounds": 8,
            "metadata": {"best_streak": 7},
            "local_date": "2026-12-22",
        },
    )
    assert capped.status_code == 201
    assert capped.json()["coins_earned"] == 0
    assert capped.json()["total_coins"] == GAME_DAILY_COIN_CAP

    # Next local day resets daily game coin cap.
    next_day = api_client.post(
        "/v1/games/result",
        json={
            "session_id": sid,
            "game_type": "quiz_dash",
            "won": False,
            "score": 0,
            "rounds": 0,
            "local_date": "2026-12-23",
        },
    )
    # Empty zero-attempt loss earns 0 coins (anti-spam).
    assert next_day.status_code == 201
    assert next_day.json()["coins_earned"] == 0

    real_next_day = api_client.post(
        "/v1/games/result",
        json={
            "session_id": sid,
            "game_type": "quiz_dash",
            "won": True,
            "score": 40,
            "rounds": 4,
            "local_date": "2026-12-23",
        },
    )
    assert real_next_day.status_code == 201
    assert real_next_day.json()["coins_earned"] == GAME_COMPLETION_COINS
    assert real_next_day.json()["total_coins"] == GAME_DAILY_COIN_CAP + GAME_COMPLETION_COINS

    # Legacy /v1/games/simon/result keeps exact backward-compatible response shape.
    legacy = api_client.post(
        "/v1/games/simon/result",
        json={"session_id": sid, "won": True, "score": 9, "rounds": 9},
    )
    assert legacy.status_code == 201
    assert set(legacy.json().keys()) == {
        "game_id",
        "session_id",
        "recorded",
        "high_score",
        "memory_updates",
    }
    assert legacy.json()["high_score"] == 9

    # GET /v1/games/high-scores aggregates all game types cleanly.
    board = api_client.get("/v1/games/high-scores", params={"session_id": sid})
    assert board.status_code == 200
    scores = board.json()["scores"]
    assert set(scores.keys()) == {"simon_says", "star_match", "quiz_dash", "future_puzzle_2"}
    assert scores["simon_says"]["high_score"] == 9
    assert scores["simon_says"]["plays"] == 2
    assert scores["simon_says"]["wins"] == 2
    assert scores["star_match"]["best_metric"] == {"moves": 12, "elapsed_sec": 38}
    assert scores["quiz_dash"]["high_score"] == 90
    assert scores["quiz_dash"]["best_metric"] == {"best_streak": 7}
    assert scores["quiz_dash"]["plays"] == 4
    assert scores["quiz_dash"]["wins"] == 3

    # Wallet balance matches student_wallet directly (single currency).
    store_state = api_client.get("/v1/store/state", params={"session_id": sid}).json()
    assert store_state["coins"] == GAME_DAILY_COIN_CAP + GAME_COMPLETION_COINS

    with db_session(temp_db_path) as conn:
        tx_rows = conn.execute(
            "SELECT delta FROM coin_transactions WHERE session_id = ?",
            (sid,),
        ).fetchall()
    assert all(int(r["delta"]) > 0 for r in tx_rows)


def test_generic_games_validation_rejects_bad_slugs_and_metadata(
    api_client: TestClient,
) -> None:
    """Reject uppercase/invalid slugs, >8 metadata keys, URLs, blobs, and long strings."""
    for bad_slug in ["", "Star_Match", "star-match", "../bad", "a" * 41]:
        resp = api_client.post(
            "/v1/games/result",
            json={"session_id": "v_u", "game_type": bad_slug, "won": True, "score": 1, "rounds": 1},
        )
        assert resp.status_code == 422

    too_many_keys = {f"k{i}": i for i in range(9)}
    for bad_meta in [
        too_many_keys,
        {"bad key": 1},
        {"note": "x" * 65},
        {"url": "https://example.com"},
        {"img": "data:image/png;base64,abc"},
        {"blob": "A" * 40},
        {"nested": {"a": 1}},
    ]:
        resp = api_client.post(
            "/v1/games/result",
            json={
                "session_id": "v_u",
                "game_type": "star_match",
                "won": True,
                "score": 10,
                "rounds": 5,
                "metadata": bad_meta,
            },
        )
        assert resp.status_code == 422


def test_focus_cam_bonus_is_positive_only_and_never_penalizes(
    api_client: TestClient,
    temp_db_path: Path,
) -> None:
    """Real completed sprint with focus_cam_active grants +5 bonus; instant/cancel earn 0."""
    sid = "cam_bonus_u"

    # Real 25m sprint WITH Focus Cam active -> 20 base + 5 Focus Cam bonus = 25 coins.
    start_cam = api_client.post(
        "/v1/focus/start",
        json={"session_id": sid, "duration_sec": 1500, "topic": "Physics"},
    ).json()
    backdated = (
        (datetime.now(UTC) - timedelta(seconds=1500))
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )
    with db_session(temp_db_path) as conn:
        conn.execute(
            "UPDATE focus_sessions SET started_at = ? WHERE id = ?",
            (backdated, start_cam["focus_id"]),
        )
    done_cam = api_client.post(
        "/v1/focus/complete",
        json={
            "session_id": sid,
            "focus_id": start_cam["focus_id"],
            "completed": True,
            "local_date": "2026-12-22",
            "focus_cam_active": True,
        },
    ).json()
    assert done_cam["reward_summary"]["coins_earned"] == 20 + FOCUS_CAM_BONUS_COINS
    assert done_cam["reward_summary"]["total_coins"] == 20 + FOCUS_CAM_BONUS_COINS

    # Instant 0s sprint WITH focus_cam_active=True must NOT farm the bonus.
    start_instant = api_client.post(
        "/v1/focus/start",
        json={"session_id": sid, "duration_sec": 1500},
    ).json()
    done_instant = api_client.post(
        "/v1/focus/complete",
        json={
            "session_id": sid,
            "focus_id": start_instant["focus_id"],
            "completed": True,
            "local_date": "2026-12-22",
            "focus_cam_active": True,
        },
    ).json()
    assert done_instant["reward_summary"]["coins_earned"] == 0
    assert done_instant["reward_summary"]["total_coins"] == 20 + FOCUS_CAM_BONUS_COINS

    # Cancelled sprint WITH focus_cam_active=True earns 0 and never deducts coins.
    start_cancel = api_client.post(
        "/v1/focus/start",
        json={"session_id": sid, "duration_sec": 1500},
    ).json()
    done_cancel = api_client.post(
        "/v1/focus/complete",
        json={
            "session_id": sid,
            "focus_id": start_cancel["focus_id"],
            "completed": False,
            "focus_cam_active": True,
        },
    ).json()
    assert done_cancel["status"] == "cancelled"
    assert "reward_summary" not in done_cancel

    # Awareness logs and disabling Focus Cam never deduct coins or break streaks.
    api_client.post(
        "/v1/focus/awareness/log",
        json={"session_id": sid, "increment_checkin": True, "local_date": "2026-12-22"},
    )
    api_client.put(
        "/v1/focus/awareness/settings",
        json={"session_id": sid, "focus_cam_enabled": False, "screen_watch_enabled": False},
    )
    state = api_client.get("/v1/store/state", params={"session_id": sid}).json()
    assert state["coins"] == 20 + FOCUS_CAM_BONUS_COINS
    with db_session(temp_db_path) as conn:
        tx_rows = conn.execute(
            "SELECT reason, delta FROM coin_transactions WHERE session_id = ?",
            (sid,),
        ).fetchall()
    assert {(r["reason"], int(r["delta"])) for r in tx_rows} == {
        ("focus_sprint", 20),
        ("focus_cam_bonus", FOCUS_CAM_BONUS_COINS),
    }


def test_concurrent_game_results_respect_daily_coin_cap(
    temp_db_path: Path,
) -> None:
    """Concurrent game submissions must never exceed GAME_DAILY_COIN_CAP."""
    init_db(temp_db_path)
    repo = ActivitiesRepository(db_path=temp_db_path, initialize=False)
    worker_count = 10
    barrier = Barrier(worker_count)

    def _submit(i: int) -> int:
        barrier.wait(timeout=5.0)
        res = repo.record_game_result(
            session_id="race_gamer",
            game_type="star_match",
            won=True,
            score=100 + i,
            rounds=12,
            local_date="2026-12-22",
        )
        return res.coins_earned

    with ThreadPoolExecutor(max_workers=worker_count) as pool:
        earned = list(pool.map(_submit, range(worker_count)))

    assert sum(earned) == GAME_DAILY_COIN_CAP


def test_memory_reset_wipes_awareness_settings_scoped_to_session(
    api_client: TestClient,
    temp_db_path: Path,
) -> None:
    """DELETE /v1/memory?session_id=... wipes focus_awareness_settings for target session only."""
    for sid in ("wipe_a", "wipe_b"):
        api_client.put(
            "/v1/focus/awareness/settings",
            json={
                "session_id": sid,
                "focus_cam_enabled": True,
                "screen_watch_enabled": True,
                "allowlist": ["youtube.com"],
            },
        )
        api_client.post(
            "/v1/focus/awareness/log",
            json={
                "session_id": sid,
                "increment_checkin": True,
                "tuning_hint": "reads on paper",
                "local_date": "2026-12-22",
            },
        )

    reset = api_client.delete("/v1/memory", params={"session_id": "wipe_a"})
    assert reset.status_code == 200

    a_settings = api_client.get(
        "/v1/focus/awareness/settings",
        params={"session_id": "wipe_a", "local_date": "2026-12-22"},
    ).json()
    assert a_settings["focus_cam_enabled"] is False
    assert a_settings["screen_watch_enabled"] is False
    assert a_settings["checkins_today"] == 0
    assert a_settings["allowlist"] == list(DEFAULT_AWARENESS_ALLOWLIST)

    b_settings = api_client.get(
        "/v1/focus/awareness/settings",
        params={"session_id": "wipe_b", "local_date": "2026-12-22"},
    ).json()
    assert b_settings["focus_cam_enabled"] is True
    assert b_settings["screen_watch_enabled"] is True
    assert b_settings["checkins_today"] == 1
    assert b_settings["allowlist"] == ["youtube.com"]

    with db_session(temp_db_path) as conn:
        assert (
            conn.execute(
                "SELECT COUNT(*) FROM focus_awareness_settings WHERE session_id = 'wipe_a'"
            ).fetchone()[0]
            == 0
        )


def test_legacy_db_migration_adds_game_scores_metadata_and_awareness_table(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """init_db idempotently migrates an older DB lacking game_scores.metadata_json."""
    monkeypatch.setenv("REBOT_MAX_LOCAL_DATE_SKEW_DAYS", "off")
    legacy_db = tmp_path / "legacy.db"
    with sqlite3.connect(legacy_db) as conn:
        conn.execute(
            """
            CREATE TABLE game_scores (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                game_type TEXT NOT NULL,
                won INTEGER NOT NULL,
                score INTEGER NOT NULL,
                rounds INTEGER NOT NULL,
                played_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            INSERT INTO game_scores (id, session_id, game_type, won, score, rounds, played_at)
            VALUES ('gam_old', 's1', 'simon_says', 1, 4, 4, '2026-12-20T00:00:00Z')
            """
        )

    init_db(legacy_db)
    init_db(legacy_db)

    repo = ActivitiesRepository(db_path=legacy_db, initialize=False)
    scores = repo.get_game_high_scores("s1")
    assert scores.scores["simon_says"].high_score == 4
    res = repo.record_game_result(
        session_id="s1",
        game_type="star_match",
        won=True,
        score=100,
        rounds=10,
        metadata={"moves": 10},
        local_date="2026-12-22",
    )
    assert res.best_metric == {"moves": 10}


def test_new_endpoints_never_call_init_db_per_request(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    """All new game and Focus Awareness endpoints skip per-request init_db (calls == 0)."""
    import app.repositories.activities_repo as activities_repo_module

    monkeypatch.setenv("SQLITE_DB_PATH", str(tmp_path / "no_ddl_awareness.db"))

    calls = 0
    real_init_db = activities_repo_module.init_db

    def _counting_init_db(*args: Any, **kwargs: Any) -> str:
        nonlocal calls
        calls += 1
        return real_init_db(*args, **kwargs)

    monkeypatch.setattr(activities_repo_module, "init_db", _counting_init_db)

    with TestClient(app) as client:
        assert calls == 0
        assert (
            client.get("/v1/focus/awareness/settings", params={"session_id": "noddl"}).status_code
            == 200
        )
        assert (
            client.put(
                "/v1/focus/awareness/settings",
                json={"session_id": "noddl", "focus_cam_enabled": True},
            ).status_code
            == 200
        )
        assert (
            client.post(
                "/v1/focus/awareness/log",
                json={"session_id": "noddl", "increment_checkin": True},
            ).status_code
            == 200
        )
        assert (
            client.post(
                "/v1/games/result",
                json={
                    "session_id": "noddl",
                    "game_type": "star_match",
                    "won": True,
                    "score": 80,
                    "rounds": 10,
                },
            ).status_code
            == 201
        )
        assert (
            client.get("/v1/games/high-scores", params={"session_id": "noddl"}).status_code == 200
        )
        assert calls == 0


def test_focus_cam_checks_in_after_one_minute_and_check_ins_are_five_minutes_apart(
    api_client: TestClient,
) -> None:
    """Focus Cam signals default to 1 minute, Screen Watch to 3, and the cooldown to 5 (min 5)."""
    body = api_client.get("/v1/focus/awareness/settings", params={"session_id": "timings_u"}).json()
    thresholds = body["thresholds"]
    for key in (
        "drowsy_threshold_sec",
        "phone_threshold_sec",
        "head_turned_threshold_sec",
        "away_threshold_sec",
    ):
        assert thresholds[key] == 60, key
    assert thresholds["site_threshold_sec"] == 180
    assert thresholds["signal_cooldown_sec"] == 300

    def put_cooldown(value: int) -> int:
        return api_client.put(
            "/v1/focus/awareness/settings",
            json={"session_id": "timings_u", "thresholds": {"signal_cooldown_sec": value}},
        ).status_code

    assert put_cooldown(299) == 422
    assert put_cooldown(901) == 422
    assert put_cooldown(300) == 200


def test_settings_saved_with_the_old_defaults_read_as_the_new_ones(
    api_client: TestClient,
    temp_db_path: Path,
) -> None:
    """Rows saved before the timing change stored every threshold: old defaults become new ones."""
    old_blob = (
        '{"drowsy_threshold_sec": 90, "phone_threshold_sec": 180, '
        '"head_turned_threshold_sec": 180, "away_threshold_sec": 150, '
        '"site_threshold_sec": 120, "yawn_count_threshold": 3, "yawn_window_sec": 600, '
        '"window_presence_ratio": 0.8, "signal_cooldown_sec": 720, "studying_silence_sec": 1500}'
    )
    with db_session(temp_db_path) as conn:
        conn.execute(
            "INSERT INTO focus_awareness_settings (session_id, focus_cam_enabled, "
            "screen_watch_enabled, thresholds_json, allowlist_json, blocklist_json, "
            "checkins_today, checkins_date, updated_at) "
            "VALUES ('legacy_u', 1, 0, ?, '[]', '[]', 0, NULL, '2026-12-01T00:00:00Z')",
            (old_blob,),
        )

    thresholds = api_client.get(
        "/v1/focus/awareness/settings", params={"session_id": "legacy_u"}
    ).json()["thresholds"]
    # Old defaults: the new ones.
    assert thresholds["drowsy_threshold_sec"] == 60
    assert thresholds["phone_threshold_sec"] == 60
    assert thresholds["head_turned_threshold_sec"] == 60
    assert thresholds["signal_cooldown_sec"] == 300
    # Values that weren't the old defaults were chosen: kept.
    assert thresholds["away_threshold_sec"] == 150
    assert thresholds["site_threshold_sec"] == 120

    # Once saved again (now versioned), a value the student picks is kept even if it
    # equals an old default.
    resp = api_client.put(
        "/v1/focus/awareness/settings",
        json={"session_id": "legacy_u", "thresholds": {"phone_threshold_sec": 180}},
    )
    assert resp.status_code == 200
    again = api_client.get(
        "/v1/focus/awareness/settings", params={"session_id": "legacy_u"}
    ).json()["thresholds"]
    assert again["phone_threshold_sec"] == 180
    assert again["drowsy_threshold_sec"] == 60
    assert again["away_threshold_sec"] == 150
