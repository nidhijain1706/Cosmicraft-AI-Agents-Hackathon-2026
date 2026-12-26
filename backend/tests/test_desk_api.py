"""GET /v1/desk: the landing page's desk shows the student's own facts, not an example."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.db import db_session
from app.main import app


@pytest.fixture()
def temp_db_path(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """An isolated SQLite database per test, with the mock LLM."""
    db_file = tmp_path / "rebot_desk_test.db"
    monkeypatch.setenv("SQLITE_DB_PATH", str(db_file))
    monkeypatch.setenv("LLM_PROVIDER", "mock")
    monkeypatch.delenv("REBOT_ALLOW_DEMO_FAST_COINS", raising=False)
    monkeypatch.setenv("REBOT_MAX_LOCAL_DATE_SKEW_DAYS", "off")
    return db_file


@pytest.fixture()
def api_client(temp_db_path: Path) -> Iterator[TestClient]:
    with TestClient(app) as client:
        yield client


def remember(client: TestClient, session_id: str, category: str, key: str, value: str) -> None:
    resp = client.post(
        "/v1/memory",
        json={"session_id": session_id, "category": category, "key": key, "value": value},
    )
    assert resp.status_code in (200, 201), resp.text


def desk(client: TestClient, session_id: str, **params: str) -> dict:
    resp = client.get("/v1/desk", params={"session_id": session_id, **params})
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_a_new_student_gets_an_empty_desk_not_an_example(api_client: TestClient) -> None:
    assert desk(api_client, "new_u", local_date="2026-12-23") == {
        "session_id": "new_u",
        "name": None,
        "subject": None,
        "exam": None,
        "weak_topic": None,
        "likes": None,
        "simon_high_score": 0,
        "current_streak": 0,
        "today_minutes": 0,
        "daily_goal_minutes": 60,
        "coins": 0,
    }


def test_the_notebook_shows_what_rebot_remembers(api_client: TestClient) -> None:
    sid = "facts_u"
    remember(api_client, sid, "profile", "name", "  Nidhi  ")
    remember(api_client, sid, "subject", "current_subject", "Organic Chemistry")
    remember(api_client, sid, "subject", "weak_topic", "SN2 reactions")
    remember(api_client, sid, "goal", "exam_date", "Monday")
    remember(api_client, sid, "preference", "user_preference", "worked examples")
    # REBOT's own tuning note is not something the student told her.
    remember(api_client, sid, "preference", "focus_tuning_hint", "often reads with head down")

    body = desk(api_client, sid)
    assert body["name"] == "Nidhi"
    assert body["subject"] == "Organic Chemistry"
    assert body["weak_topic"] == "SN2 reactions"
    assert body["exam"] == "Monday"
    assert body["likes"] == "worked examples"


def test_falls_back_to_other_memories_of_the_same_kind(api_client: TestClient) -> None:
    sid = "fallback_u"
    remember(api_client, sid, "subject", "physics_unit", "Kinematics")
    remember(api_client, sid, "subject", "weak_topic", "eigenvectors")  # the newest
    remember(api_client, sid, "goal", "goal", "Finals on the 9th")
    remember(api_client, sid, "preference", "focus_tuning_hint", "often reads with head down")

    body = desk(api_client, sid)
    assert body["subject"] == "Kinematics"  # never the weak topic
    assert body["exam"] == "Finals on the 9th"
    assert body["likes"] is None  # only REBOT's private note: nothing to show


def test_long_facts_are_tidied_for_the_notebook(api_client: TestClient) -> None:
    sid = "long_u"
    remember(api_client, sid, "subject", "current_subject", "Linear   Algebra " + "x" * 80)
    body = desk(api_client, sid)
    assert body["subject"].startswith("Linear Algebra x")
    assert len(body["subject"]) <= 40


def test_counts_come_from_the_games_streak_and_wallet(
    api_client: TestClient, temp_db_path: Path
) -> None:
    sid = "counts_u"
    for score in (3, 7, 5):
        resp = api_client.post(
            "/v1/games/simon/result",
            json={"session_id": sid, "won": True, "score": score, "rounds": score},
        )
        assert resp.status_code in (200, 201), resp.text

    # One honest 25-minute sprint today.
    start = api_client.post(
        "/v1/focus/start", json={"session_id": sid, "duration_sec": 25 * 60, "topic": None}
    )
    assert start.status_code == 201
    focus_id = start.json()["focus_id"]
    started = (datetime.now(UTC) - timedelta(minutes=25)).isoformat(timespec="milliseconds")
    with db_session(temp_db_path) as conn:
        conn.execute(
            "UPDATE focus_sessions SET started_at = ? WHERE id = ?",
            (started.replace("+00:00", "Z"), focus_id),
        )
    done = api_client.post(
        "/v1/focus/complete",
        json={
            "session_id": sid,
            "focus_id": focus_id,
            "completed": True,
            "local_date": "2026-12-23",
        },
    )
    assert done.status_code == 200

    body = desk(api_client, sid, local_date="2026-12-23")
    streak = api_client.get(
        "/v1/streaks", params={"session_id": sid, "local_date": "2026-12-23"}
    ).json()
    assert body["simon_high_score"] == 7
    assert body["today_minutes"] == 25
    assert body["coins"] == streak["coins"] > 0
    assert body["current_streak"] == streak["current_streak"]
    assert body["daily_goal_minutes"] == streak["daily_goal_minutes"]


def test_rejects_a_bad_local_date(api_client: TestClient) -> None:
    resp = api_client.get("/v1/desk", params={"session_id": "u", "local_date": "23-12-2026"})
    assert resp.status_code == 422
