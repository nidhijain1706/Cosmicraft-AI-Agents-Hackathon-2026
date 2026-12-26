"""Tests for the hackathon demo seed script (backend/scripts/seed_demo_streak.py)."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import date
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.main import app
from scripts.seed_demo_streak import SeedError, main, seed_demo_streak

TODAY = date(2026, 3, 18)
OFFSET_MIN = 330


@pytest.fixture()
def demo_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("SQLITE_DB_PATH", str(tmp_path / "rebot_seed_test.db"))
    monkeypatch.setenv("LLM_PROVIDER", "mock")
    monkeypatch.setenv("REBOT_ALLOW_DEMO_FAST_COINS", "true")
    monkeypatch.delenv("REBOT_DAILY_GOAL_MINUTES", raising=False)
    monkeypatch.delenv("REBOT_COINS_PER_25M", raising=False)
    # TODAY is a fixed date; the default ±2-day guard is covered in test_streaks_api.py.
    monkeypatch.setenv("REBOT_MAX_LOCAL_DATE_SKEW_DAYS", "off")
    with TestClient(app) as client:
        yield client


def _requester(client: TestClient):
    def _request(method: str, path: str, body: dict[str, Any] | None) -> tuple[int, Any]:
        resp = client.request(method, path, json=body)
        return resp.status_code, resp.json()

    return _request


def _complete_live_demo_sprint(client: TestClient) -> dict[str, Any]:
    """What the UI does for one finished 25-minute sprint."""
    start = client.post(
        "/v1/focus/start",
        json={"session_id": "student_default", "duration_sec": 1500, "topic": "Eigenvalues"},
    )
    assert start.status_code == 201
    done = client.post(
        "/v1/focus/complete",
        json={
            "session_id": "student_default",
            "focus_id": start.json()["focus_id"],
            "completed": True,
            "local_date": TODAY.isoformat(),
            "timezone_offset_min": OFFSET_MIN,
        },
    )
    assert done.status_code == 200
    return done.json()["reward_summary"]


def test_seed_then_one_live_sprint_reaches_the_day_3_milestone(demo_client: TestClient) -> None:
    status = seed_demo_streak(_requester(demo_client), today=TODAY, offset_min=OFFSET_MIN)
    assert status["current_streak"] == 2
    assert status["today_minutes"] == 59
    assert status["daily_goal_minutes"] == 60
    assert status["coins"] >= 120  # enough for the Star Helmet in demo flow 2
    assert status["next_milestone"]["days"] == 3

    reward = _complete_live_demo_sprint(demo_client)
    assert reward["minutes_added"] == 25
    assert reward["today_minutes"] == 84
    assert reward["daily_goal_just_completed"] is True
    assert reward["streak"] == 3
    assert reward["milestone_reached"] == 3
    assert reward["milestone_bonus_coins"] == 50
    assert reward["reaction"]["validation_status"] == "passed"
    assert "3" in reward["reaction"]["dialogue"]


def test_seed_refuses_a_session_that_already_has_progress(demo_client: TestClient) -> None:
    request = _requester(demo_client)
    seed_demo_streak(request, today=TODAY, offset_min=OFFSET_MIN)
    with pytest.raises(SeedError, match="Reset All"):
        seed_demo_streak(request, today=TODAY, offset_min=OFFSET_MIN)
    # The refused second run changed nothing.
    _complete_live_demo_sprint(demo_client)
    status = demo_client.get(
        "/v1/streaks",
        params={"session_id": "student_default", "local_date": TODAY.isoformat()},
    ).json()
    assert status["current_streak"] == 3
    assert status["claimed_milestones"] == [3]


def test_seed_explains_missing_demo_flag(
    demo_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("REBOT_ALLOW_DEMO_FAST_COINS", raising=False)
    with pytest.raises(SeedError, match="REBOT_ALLOW_DEMO_FAST_COINS=true"):
        seed_demo_streak(_requester(demo_client), today=TODAY, offset_min=OFFSET_MIN)


def test_seed_explains_a_rejected_local_date(
    demo_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("REBOT_MAX_LOCAL_DATE_SKEW_DAYS", "0")
    # Seeding needs dates 1-2 days back, which a zero-day guard rejects with HTTP 422.
    with pytest.raises(SeedError, match="REBOT_MAX_LOCAL_DATE_SKEW_DAYS=off"):
        seed_demo_streak(_requester(demo_client))


def test_cli_reports_an_unreachable_backend(capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["--api", "http://127.0.0.1:9"]) == 1
    assert "cannot reach the backend" in capsys.readouterr().err


def test_seed_with_a_one_minute_goal_logs_nothing_today(
    demo_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("REBOT_DAILY_GOAL_MINUTES", "1")
    status = seed_demo_streak(_requester(demo_client), today=TODAY, offset_min=OFFSET_MIN)
    assert status["current_streak"] == 2
    assert status["today_minutes"] == 0
    assert _complete_live_demo_sprint(demo_client)["milestone_reached"] == 3


def test_seed_encodes_unusual_session_ids(demo_client: TestClient) -> None:
    status = seed_demo_streak(
        _requester(demo_client), session_id="demo & co", today=TODAY, offset_min=OFFSET_MIN
    )
    assert status["session_id"] == "demo & co"
    assert status["current_streak"] == 2
