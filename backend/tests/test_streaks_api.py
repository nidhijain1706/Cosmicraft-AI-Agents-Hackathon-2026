"""Unit, anti-cheat, timezone, milestone, freeze, and rest-day tests for Streaks."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.db import db_session
from app.main import app


@pytest.fixture()
def temp_db_path(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Configure an isolated temporary SQLite database per test."""
    db_file = tmp_path / "rebot_streaks_test.db"
    monkeypatch.setenv("SQLITE_DB_PATH", str(db_file))
    monkeypatch.setenv("LLM_PROVIDER", "mock")
    monkeypatch.delenv("REBOT_ALLOW_DEMO_FAST_COINS", raising=False)
    # Most tests here pin fixed calendar dates; the default skew guard is tested separately.
    monkeypatch.setenv("REBOT_MAX_LOCAL_DATE_SKEW_DAYS", "off")
    return db_file


@pytest.fixture()
def api_client(temp_db_path: Path) -> Iterator[TestClient]:
    """Provide a FastAPI TestClient wired to the temporary SQLite database."""
    with TestClient(app) as client:
        yield client


def _run_active_sprint(
    client: TestClient,
    db_path: Path,
    *,
    session_id: str,
    minutes: int,
    local_date: str,
    topic: str | None = None,
) -> dict[str, Any]:
    """Start a sprint, backdate started_at by exact active minutes, and complete it."""
    duration_sec = minutes * 60
    start_resp = client.post(
        "/v1/focus/start",
        json={"session_id": session_id, "duration_sec": duration_sec, "topic": topic},
    )
    assert start_resp.status_code == 201
    focus_id = start_resp.json()["focus_id"]

    started_dt = datetime.now(UTC) - timedelta(seconds=duration_sec)
    started_iso = started_dt.isoformat(timespec="milliseconds").replace("+00:00", "Z")
    with db_session(db_path) as conn:
        conn.execute(
            "UPDATE focus_sessions SET started_at = ? WHERE id = ?",
            (started_iso, focus_id),
        )

    done_resp = client.post(
        "/v1/focus/complete",
        json={
            "session_id": session_id,
            "focus_id": focus_id,
            "completed": True,
            "local_date": local_date,
        },
    )
    assert done_resp.status_code == 200
    return done_resp.json()


def test_anti_cheat_rejects_instant_complete_and_supports_demo_env(
    api_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Instant start->complete awards 0 coins/minutes unless demo fast-coin flag is enabled."""
    start1 = api_client.post(
        "/v1/focus/start",
        json={"session_id": "cheater", "duration_sec": 1500, "topic": "Math"},
    ).json()
    comp1 = api_client.post(
        "/v1/focus/complete",
        json={
            "session_id": "cheater",
            "focus_id": start1["focus_id"],
            "completed": True,
            "local_date": "2026-12-20",
        },
    ).json()
    assert comp1["status"] == "completed"
    assert comp1["reward_summary"]["minutes_added"] == 0
    assert comp1["reward_summary"]["coins_earned"] == 0
    assert comp1["reward_summary"]["total_coins"] == 0

    # Enabling REBOT_ALLOW_DEMO_FAST_COINS allows short demo sprints to credit demo rewards.
    monkeypatch.setenv("REBOT_ALLOW_DEMO_FAST_COINS", "true")
    start_demo = api_client.post(
        "/v1/focus/start",
        json={"session_id": "demo_user", "duration_sec": 15, "topic": "Quick Demo"},
    ).json()
    comp_demo = api_client.post(
        "/v1/focus/complete",
        json={
            "session_id": "demo_user",
            "focus_id": start_demo["focus_id"],
            "completed": True,
            "local_date": "2026-12-20",
        },
    ).json()
    assert comp_demo["reward_summary"]["minutes_added"] >= 1
    assert comp_demo["reward_summary"]["coins_earned"] >= 5


def test_daily_accumulation_local_dates_and_streak_milestones(
    api_client: TestClient,
    temp_db_path: Path,
) -> None:
    """Verify multi-session 60m accumulation, extra sessions, and milestones 3 & 7 (+freeze)."""
    sid = "aarav_streak"

    # Initial status.
    init_status = api_client.get(
        "/v1/streaks", params={"session_id": sid, "local_date": "2026-12-01"}
    ).json()
    assert init_status["current_streak"] == 0
    assert init_status["daily_goal_minutes"] == 60
    assert init_status["next_milestone"] == {"days": 3, "bonus_coins": 50, "days_remaining": 3}

    # Day 1: 25m + 17m -> 42 of 60 minutes today -> nudge.
    r1 = _run_active_sprint(
        api_client, temp_db_path, session_id=sid, minutes=25, local_date="2026-12-01"
    )
    assert r1["reward_summary"]["coins_earned"] == 20
    assert r1["reward_summary"]["today_minutes"] == 25
    assert r1["reward_summary"]["daily_goal_just_completed"] is False

    _run_active_sprint(
        api_client, temp_db_path, session_id=sid, minutes=17, local_date="2026-12-01"
    )
    mid_status = api_client.get(
        "/v1/streaks", params={"session_id": sid, "local_date": "2026-12-01"}
    ).json()
    assert mid_status["today_minutes"] == 42
    assert mid_status["status_note"] == "18 minutes more and today counts!"

    # Day 1 final 18m -> reaches 60m -> streak 1.
    r3 = _run_active_sprint(
        api_client, temp_db_path, session_id=sid, minutes=18, local_date="2026-12-01"
    )
    assert r3["reward_summary"]["today_minutes"] == 60
    assert r3["reward_summary"]["daily_goal_just_completed"] is True
    assert r3["reward_summary"]["streak"] == 1

    # Extra sprint on Day 1 adds coins/minutes without incrementing streak twice.
    extra = _run_active_sprint(
        api_client, temp_db_path, session_id=sid, minutes=25, local_date="2026-12-01"
    )
    assert extra["reward_summary"]["streak"] == 1
    assert extra["reward_summary"]["daily_goal_just_completed"] is False
    assert extra["reward_summary"]["coins_earned"] == 20

    # Days 2 & 3 -> Day 3 milestone (+50 bonus coins).
    _run_active_sprint(
        api_client, temp_db_path, session_id=sid, minutes=60, local_date="2026-12-02"
    )
    day3 = _run_active_sprint(
        api_client, temp_db_path, session_id=sid, minutes=60, local_date="2026-12-03"
    )
    assert day3["reward_summary"]["streak"] == 3
    assert day3["reward_summary"]["milestone_reached"] == 3
    assert day3["reward_summary"]["milestone_bonus_coins"] == 50

    # Days 4..7 -> Day 7 milestone (+120 bonus coins AND +1 streak freeze).
    for day in ("2026-12-04", "2026-12-05", "2026-12-06"):
        _run_active_sprint(api_client, temp_db_path, session_id=sid, minutes=60, local_date=day)
    day7 = _run_active_sprint(
        api_client, temp_db_path, session_id=sid, minutes=60, local_date="2026-12-07"
    )
    assert day7["reward_summary"]["streak"] == 7
    assert day7["reward_summary"]["milestone_reached"] == 7
    assert day7["reward_summary"]["milestone_bonus_coins"] == 120
    assert day7["reward_summary"]["freeze_earned"] == 1
    assert day7["reward_summary"]["freezes_available"] == 1
    assert day7["reward_summary"]["next_milestone"] == {
        "days": 12,
        "bonus_coins": 200,
        "days_remaining": 5,
    }


def test_freeze_rest_day_comeback_and_one_time_milestone_anti_farm(
    api_client: TestClient,
    temp_db_path: Path,
) -> None:
    """Verify freeze saves a missed day, rest day limit 409, comeback bonus, and no farming."""
    sid = "resilient_student"

    # Build a 7-day streak (Dec 1..7) -> earns 1 freeze + claimed [3, 7].
    for d in range(1, 8):
        _run_active_sprint(
            api_client, temp_db_path, session_id=sid, minutes=60, local_date=f"2026-12-0{d}"
        )

    # Miss Dec 8, study Dec 9 -> 1 freeze automatically consumed, streak continues to 8!
    day9 = _run_active_sprint(
        api_client, temp_db_path, session_id=sid, minutes=60, local_date="2026-12-09"
    )
    assert day9["reward_summary"]["streak"] == 8
    assert day9["reward_summary"]["freezes_available"] == 0
    assert day9["reward_summary"]["comeback_bonus"] == 0

    # Claim Weekly Rest Day for Dec 10, miss Dec 10, study Dec 11 -> streak saved at 9!
    rest_ok = api_client.post(
        "/v1/streaks/rest-day",
        json={"session_id": sid, "local_date": "2026-12-10"},
    )
    assert rest_ok.status_code == 200
    assert rest_ok.json()["rest_day_available_this_week"] is False

    # Second rest day within 7 days returns 409 Conflict.
    rest_dup = api_client.post(
        "/v1/streaks/rest-day",
        json={"session_id": sid, "local_date": "2026-12-12"},
    )
    assert rest_dup.status_code == 409

    day11 = _run_active_sprint(
        api_client, temp_db_path, session_id=sid, minutes=60, local_date="2026-12-11"
    )
    assert day11["reward_summary"]["streak"] == 9
    assert day11["reward_summary"]["longest_streak"] == 9

    # Miss Dec 12..13 without coverage -> streak resets to 1 + comeback 15.
    comeback = _run_active_sprint(
        api_client, temp_db_path, session_id=sid, minutes=60, local_date="2026-12-14"
    )
    assert comeback["reward_summary"]["streak"] == 1
    assert comeback["reward_summary"]["longest_streak"] == 9
    assert comeback["reward_summary"]["comeback_bonus"] == 15

    # Reach streak 3 again on Dec 16 -> milestone 3 must NOT pay out a second time.
    _run_active_sprint(
        api_client, temp_db_path, session_id=sid, minutes=60, local_date="2026-12-15"
    )
    repeat_day3 = _run_active_sprint(
        api_client, temp_db_path, session_id=sid, minutes=60, local_date="2026-12-16"
    )
    assert repeat_day3["reward_summary"]["streak"] == 3
    assert repeat_day3["reward_summary"]["milestone_reached"] is None
    assert repeat_day3["reward_summary"]["milestone_bonus_coins"] == 0
    assert repeat_day3["reward_summary"]["next_milestone"] == {
        "days": 12,
        "bonus_coins": 200,
        "days_remaining": 9,
    }

    # After 7+ days (Dec 18), rest day is available again.
    rest_later = api_client.post(
        "/v1/streaks/rest-day",
        json={"session_id": sid, "local_date": "2026-12-18"},
    )
    assert rest_later.status_code == 200


def test_streaks_validation_reset_and_no_per_request_init_db(
    monkeypatch: pytest.MonkeyPatch,
    temp_db_path: Path,
) -> None:
    """Verify invalid local_date 422, DELETE /v1/memory reset scoping, and zero per-request DDL."""
    import app.repositories.streaks_repo as streaks_repo_module

    calls = 0
    real_init_db = streaks_repo_module.init_db

    def _counting_init_db(*args: Any, **kwargs: Any) -> str:
        nonlocal calls
        calls += 1
        return real_init_db(*args, **kwargs)

    monkeypatch.setattr(streaks_repo_module, "init_db", _counting_init_db)

    with TestClient(app) as client:
        assert calls == 0
        assert (
            client.get(
                "/v1/streaks", params={"session_id": "u1", "local_date": "2026-99-99"}
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/v1/streaks/rest-day",
                json={"session_id": "u1", "local_date": "bad-date"},
            ).status_code
            == 422
        )

        _run_active_sprint(
            client, temp_db_path, session_id="u1", minutes=60, local_date="2026-12-20"
        )
        _run_active_sprint(
            client, temp_db_path, session_id="u2", minutes=60, local_date="2026-12-20"
        )
        assert client.delete("/v1/memory", params={"session_id": "u1"}).status_code == 200

        s1 = client.get(
            "/v1/streaks", params={"session_id": "u1", "local_date": "2026-12-20"}
        ).json()
        assert s1["current_streak"] == 0
        assert s1["today_minutes"] == 0
        assert s1["coins"] == 0

        s2 = client.get(
            "/v1/streaks", params={"session_id": "u2", "local_date": "2026-12-20"}
        ).json()
        assert s2["current_streak"] == 1
        assert s2["today_minutes"] == 60

        # Deriving local date from timezone_offset_min works cleanly when local_date is omitted.
        expected_ist_date = (datetime.now(UTC) + timedelta(minutes=330)).date().isoformat()
        tz_resp = client.get("/v1/streaks", params={"session_id": "u2", "timezone_offset_min": 330})
        assert tz_resp.status_code == 200
        assert tz_resp.json()["today_date"] == expected_ist_date
        assert calls == 0


def test_earlier_local_date_cannot_inflate_streak_or_rewind_last_goal(
    api_client: TestClient,
    temp_db_path: Path,
) -> None:
    """Alternating local_date (12-20 -> 12-19 -> 12-20) must never advance streak."""
    sid = "clock_shifter"
    d20_first = _run_active_sprint(
        api_client, temp_db_path, session_id=sid, minutes=60, local_date="2026-12-20"
    )
    assert d20_first["reward_summary"]["streak"] == 1
    assert d20_first["reward_summary"]["daily_goal_just_completed"] is True

    for d in ("2026-12-19", "2026-12-20", "2026-12-19", "2026-12-20"):
        step = _run_active_sprint(
            api_client, temp_db_path, session_id=sid, minutes=60, local_date=d
        )
        assert step["reward_summary"]["streak"] == 1
        assert step["reward_summary"]["daily_goal_just_completed"] is False
        assert step["reward_summary"]["milestone_reached"] is None
        assert step["reward_summary"]["milestone_bonus_coins"] == 0

    status_resp = api_client.get(
        "/v1/streaks", params={"session_id": sid, "local_date": "2026-12-20"}
    ).json()
    assert status_resp["current_streak"] == 1
    assert status_resp["last_goal_date"] == "2026-12-20"
    assert status_resp["claimed_milestones"] == []
    assert status_resp["today_minutes"] == 180


def test_get_streaks_reports_broken_streak_accurately_and_respects_freeze(
    api_client: TestClient,
    temp_db_path: Path,
) -> None:
    """GET /v1/streaks reports current_streak=0 and streak_broken=True after uncovered gaps."""
    sid = "gap_checker"
    for d in ("2026-12-01", "2026-12-02", "2026-12-03"):
        _run_active_sprint(api_client, temp_db_path, session_id=sid, minutes=60, local_date=d)

    # Next day is still alive.
    alive = api_client.get(
        "/v1/streaks", params={"session_id": sid, "local_date": "2026-12-04"}
    ).json()
    assert alive["current_streak"] == 3
    assert alive["streak_broken"] is False

    # Uncovered gap by 2026-12-20 shows current_streak=0, longest_streak=3, streak_broken=True.
    broken = api_client.get(
        "/v1/streaks", params={"session_id": sid, "local_date": "2026-12-20"}
    ).json()
    assert broken["current_streak"] == 0
    assert broken["longest_streak"] == 3
    assert broken["streak_broken"] is True
    assert broken["next_milestone"] == {"days": 7, "bonus_coins": 120, "days_remaining": 7}
    assert "comeback bonus" in broken["status_note"].lower()

    # With a freeze available at day 7, a 1-day missed gap stays alive until missed > freezes.
    sid_freeze = "freeze_checker"
    for d in range(1, 8):
        _run_active_sprint(
            api_client,
            temp_db_path,
            session_id=sid_freeze,
            minutes=60,
            local_date=f"2026-12-0{d}",
        )
    covered = api_client.get(
        "/v1/streaks", params={"session_id": sid_freeze, "local_date": "2026-12-09"}
    ).json()
    assert covered["current_streak"] == 7
    assert covered["streak_broken"] is False

    uncovered = api_client.get(
        "/v1/streaks", params={"session_id": sid_freeze, "local_date": "2026-12-10"}
    ).json()
    assert uncovered["current_streak"] == 0
    assert uncovered["streak_broken"] is True


def test_optional_local_date_skew_guard_rejects_far_dates(
    api_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """When REBOT_MAX_LOCAL_DATE_SKEW_DAYS=1 is set, far-future/past dates fail with 422."""
    monkeypatch.setenv("REBOT_MAX_LOCAL_DATE_SKEW_DAYS", "1")
    far_date = "2030-01-01"

    assert (
        api_client.get(
            "/v1/streaks", params={"session_id": "skew_u", "local_date": far_date}
        ).status_code
        == 422
    )
    assert (
        api_client.post(
            "/v1/streaks/rest-day",
            json={"session_id": "skew_u", "local_date": far_date},
        ).status_code
        == 422
    )

    started = api_client.post(
        "/v1/focus/start", json={"session_id": "skew_u", "duration_sec": 60}
    ).json()
    comp = api_client.post(
        "/v1/focus/complete",
        json={
            "session_id": "skew_u",
            "focus_id": started["focus_id"],
            "completed": True,
            "local_date": far_date,
        },
    )
    assert comp.status_code == 422

    # Valid UTC-today request still works cleanly.
    today_iso = datetime.now(UTC).date().isoformat()
    ok = api_client.post(
        "/v1/focus/complete",
        json={
            "session_id": "skew_u",
            "focus_id": started["focus_id"],
            "completed": True,
            "local_date": today_iso,
        },
    )
    assert ok.status_code == 200


def test_default_skew_guard_blocks_future_date_that_would_freeze_streak(
    api_client: TestClient,
    temp_db_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """By default a far-future local_date is rejected, so real days keep growing the streak."""
    monkeypatch.delenv("REBOT_MAX_LOCAL_DATE_SKEW_DAYS", raising=False)
    sid = "skew_default"
    today = datetime.now(UTC).date()
    far_future = (today + timedelta(days=1000)).isoformat()

    started = api_client.post("/v1/focus/start", json={"session_id": sid, "duration_sec": 60})
    rejected = api_client.post(
        "/v1/focus/complete",
        json={
            "session_id": sid,
            "focus_id": started.json()["focus_id"],
            "completed": True,
            "local_date": far_future,
        },
    )
    assert rejected.status_code == 422
    assert (
        api_client.get(
            "/v1/streaks", params={"session_id": sid, "local_date": far_future}
        ).status_code
        == 422
    )

    day1 = _run_active_sprint(
        api_client, temp_db_path, session_id=sid, minutes=60, local_date=today.isoformat()
    )
    day2 = _run_active_sprint(
        api_client,
        temp_db_path,
        session_id=sid,
        minutes=60,
        local_date=(today + timedelta(days=1)).isoformat(),
    )
    assert day1["reward_summary"]["streak"] == 1
    assert day2["reward_summary"]["streak"] == 2
    assert day2["reward_summary"]["today_minutes"] == 60


def test_streak_status_reports_the_sprint_reward_from_the_server_setting(
    api_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The Study card shows "+N coins" from this field, so it follows REBOT_COINS_PER_25M."""
    params = {"session_id": "coins_per_sprint", "local_date": "2026-12-01"}
    assert api_client.get("/v1/streaks", params=params).json()["coins_per_25_minutes"] == 20

    monkeypatch.setenv("REBOT_COINS_PER_25M", "35")
    assert api_client.get("/v1/streaks", params=params).json()["coins_per_25_minutes"] == 35
