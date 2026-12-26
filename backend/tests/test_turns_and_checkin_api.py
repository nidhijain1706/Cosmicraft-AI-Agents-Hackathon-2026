"""Unit, migration, API, and E2E tests for GET /v1/turns and POST /v1/focus/checkin."""

from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.db import db_session, init_db
from app.main import app
from app.repositories.memory_repo import MemoryRepository


@pytest.fixture()
def temp_db_path(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Configure an isolated temporary SQLite database and mock LLM provider per test."""
    db_file = tmp_path / "rebot_turns_checkin_test.db"
    monkeypatch.setenv("SQLITE_DB_PATH", str(db_file))
    monkeypatch.setenv("LLM_PROVIDER", "mock")
    return db_file


@pytest.fixture()
def api_client(temp_db_path: Path) -> Iterator[TestClient]:
    """Provide a FastAPI TestClient wired to the temporary SQLite database."""
    with TestClient(app) as client:
        yield client


def test_init_db_migrates_legacy_focus_sessions_idempotently(tmp_path: Path) -> None:
    """Verify init_db safely adds check-in columns to pre-existing focus_sessions tables."""
    legacy_db = tmp_path / "legacy_rebot.db"
    with sqlite3.connect(legacy_db) as conn:
        conn.executescript(
            """
            CREATE TABLE focus_sessions (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                duration_sec INTEGER NOT NULL,
                topic TEXT,
                status TEXT NOT NULL,
                started_at TEXT NOT NULL,
                completed_at TEXT
            );
            INSERT INTO focus_sessions (
                id, session_id, duration_sec, topic, status, started_at, completed_at
            )
            VALUES (
                'foc_legacy_1', 'legacy_user', 1500, 'Linear Algebra', 'completed',
                '2026-12-19T10:00:00Z', '2026-12-19T10:25:00Z'
            );
            """
        )

    init_db(legacy_db)
    init_db(legacy_db)

    with sqlite3.connect(legacy_db) as conn:
        conn.row_factory = sqlite3.Row
        cols = {row["name"] for row in conn.execute("PRAGMA table_info(focus_sessions)").fetchall()}
        assert {"goal_achieved", "checked_in_at"}.issubset(cols)
        row = conn.execute(
            "SELECT * FROM focus_sessions WHERE id = ?", ("foc_legacy_1",)
        ).fetchone()
        assert row is not None
        assert row["topic"] == "Linear Algebra"
        assert row["goal_achieved"] is None
        assert row["checked_in_at"] is None


def test_get_turns_empty_chronological_limit_and_reset(
    api_client: TestClient,
    temp_db_path: Path,
) -> None:
    """Verify GET /v1/turns returns chronological history, respects limit, and clears on reset."""
    empty_resp = api_client.get("/v1/turns")
    assert empty_resp.status_code == 200
    assert empty_resp.json() == {"session_id": "student_default", "turns": []}

    repo = MemoryRepository(db_path=temp_db_path, initialize=False)
    for idx in range(4):
        repo.add_conversation_turn(
            session_id="turns_user",
            role="user" if idx % 2 == 0 else "assistant",
            content=f"Message {idx}",
            mood="focused",
        )
    repo.add_conversation_turn(
        session_id="other_user",
        role="user",
        content="Other session message",
        mood="happy",
    )

    all_resp = api_client.get("/v1/turns", params={"session_id": "turns_user"})
    assert all_resp.status_code == 200
    all_body = all_resp.json()
    assert all_body["session_id"] == "turns_user"
    assert [t["content"] for t in all_body["turns"]] == [
        "Message 0",
        "Message 1",
        "Message 2",
        "Message 3",
    ]
    assert [t["role"] for t in all_body["turns"]] == ["user", "assistant", "user", "assistant"]

    limited_resp = api_client.get("/v1/turns", params={"session_id": "turns_user", "limit": 2})
    assert limited_resp.status_code == 200
    assert [t["content"] for t in limited_resp.json()["turns"]] == ["Message 2", "Message 3"]

    assert api_client.delete("/v1/memory", params={"session_id": "turns_user"}).status_code == 200
    assert api_client.get("/v1/turns", params={"session_id": "turns_user"}).json()["turns"] == []
    assert (
        len(api_client.get("/v1/turns", params={"session_id": "other_user"}).json()["turns"]) == 1
    )


def test_get_turns_validation_and_boundaries(api_client: TestClient) -> None:
    """Verify GET /v1/turns enforces session_id and limit [1, 100] bounds."""
    assert api_client.get("/v1/turns", params={"limit": 1}).status_code == 200
    assert api_client.get("/v1/turns", params={"limit": 100}).status_code == 200
    assert api_client.get("/v1/turns", params={"limit": 0}).status_code == 422
    assert api_client.get("/v1/turns", params={"limit": -5}).status_code == 422
    assert api_client.get("/v1/turns", params={"limit": 101}).status_code == 422
    assert api_client.get("/v1/turns", params={"session_id": "   "}).status_code == 422


def test_focus_checkin_achieved_and_weak_topic_persistence(
    api_client: TestClient,
    temp_db_path: Path,
) -> None:
    """Verify POST /v1/focus/checkin updates focus_sessions and milestone/weak_topic memories."""
    session_id = "checkin_student"

    # 1) Achieved=True with omitted topic falls back to stored sprint topic.
    s1 = api_client.post(
        "/v1/focus/start",
        json={"session_id": session_id, "duration_sec": 300, "topic": "Linear Algebra"},
    ).json()["focus_id"]
    api_client.post(
        "/v1/focus/complete",
        json={"session_id": session_id, "focus_id": s1, "completed": True},
    )
    c1 = api_client.post(
        "/v1/focus/checkin",
        json={"session_id": session_id, "focus_id": s1, "achieved": True},
    )
    assert c1.status_code == 200
    c1_body = c1.json()
    assert c1_body["focus_id"] == s1
    assert c1_body["achieved"] is True
    assert len(c1_body["memory_updates"]) == 1
    assert c1_body["memory_updates"][0]["category"] == "focus_stat"
    assert c1_body["memory_updates"][0]["key"] == "last_completed_goal"
    assert c1_body["memory_updates"][0]["value"] == "Linear Algebra"

    # 2) Achieved=True with no topic anywhere uses canonical default value.
    s2 = api_client.post(
        "/v1/focus/start",
        json={"session_id": session_id, "duration_sec": 60},
    ).json()["focus_id"]
    c2 = api_client.post(
        "/v1/focus/checkin",
        json={"session_id": session_id, "focus_id": s2, "achieved": True},
    )
    assert c2.status_code == 200
    assert c2.json()["memory_updates"][0]["value"] == "Completed focus sprint"

    # 3) Achieved=False with explicit topic overrides stored topic and upserts weak_topic.
    s3 = api_client.post(
        "/v1/focus/start",
        json={"session_id": session_id, "duration_sec": 60, "topic": "Linear Algebra"},
    ).json()["focus_id"]
    c3 = api_client.post(
        "/v1/focus/checkin",
        json={
            "session_id": session_id,
            "focus_id": s3,
            "topic": "  Eigenvalues  ",
            "achieved": False,
        },
    )
    assert c3.status_code == 200
    c3_body = c3.json()
    assert c3_body["achieved"] is False
    assert len(c3_body["memory_updates"]) == 1
    assert c3_body["memory_updates"][0]["category"] == "subject"
    assert c3_body["memory_updates"][0]["key"] == "weak_topic"
    assert c3_body["memory_updates"][0]["value"] == "Eigenvalues"
    assert c3_body["memory_updates"][0]["confidence"] == 0.9

    # 4) Achieved=False with no topic updates focus_sessions without writing empty weak_topic.
    s4 = api_client.post(
        "/v1/focus/start",
        json={"session_id": session_id, "duration_sec": 60},
    ).json()["focus_id"]
    c4 = api_client.post(
        "/v1/focus/checkin",
        json={"session_id": session_id, "focus_id": s4, "topic": "   ", "achieved": False},
    )
    assert c4.status_code == 200
    assert c4.json() == {"focus_id": s4, "achieved": False, "memory_updates": []}

    with db_session(temp_db_path) as conn:
        rows = {
            row["id"]: dict(row)
            for row in conn.execute(
                "SELECT id, goal_achieved, checked_in_at FROM focus_sessions WHERE session_id = ?",
                (session_id,),
            ).fetchall()
        }
    assert rows[s1]["goal_achieved"] == 1 and rows[s1]["checked_in_at"] is not None
    assert rows[s3]["goal_achieved"] == 0 and rows[s3]["checked_in_at"] is not None
    assert rows[s4]["goal_achieved"] == 0 and rows[s4]["checked_in_at"] is not None


def test_focus_checkin_404_cross_session_and_422_validation(api_client: TestClient) -> None:
    """Verify POST /v1/focus/checkin enforces session ownership (404) and payload bounds (422)."""
    started = api_client.post(
        "/v1/focus/start",
        json={"session_id": "owner_session", "duration_sec": 60, "topic": "Physics"},
    )
    assert started.status_code == 201
    focus_id = started.json()["focus_id"]

    missing = api_client.post(
        "/v1/focus/checkin",
        json={"session_id": "student_default", "focus_id": "foc_missing", "achieved": False},
    )
    assert missing.status_code == 404
    assert missing.json()["detail"] == (
        "Focus session 'foc_missing' not found for session 'student_default'."
    )

    cross_session = api_client.post(
        "/v1/focus/checkin",
        json={"session_id": "other_session", "focus_id": focus_id, "achieved": True},
    )
    assert cross_session.status_code == 404

    assert (
        api_client.post(
            "/v1/focus/checkin",
            json={"session_id": "owner_session", "focus_id": focus_id},
        ).status_code
        == 422
    )
    assert (
        api_client.post(
            "/v1/focus/checkin",
            json={"session_id": "   ", "focus_id": focus_id, "achieved": True},
        ).status_code
        == 422
    )
    assert (
        api_client.post(
            "/v1/focus/checkin",
            json={"session_id": "owner_session", "focus_id": "   ", "achieved": True},
        ).status_code
        == 422
    )
    assert (
        api_client.post(
            "/v1/focus/checkin",
            json={
                "session_id": "owner_session",
                "focus_id": focus_id,
                "topic": "a" * 121,
                "achieved": False,
            },
        ).status_code
        == 422
    )


def test_e2e_chat_turns_and_focus_checkin_persist_across_reload(temp_db_path: Path) -> None:
    """E2E: chat turns and focus goal check-in persist across reload and surface in APIs."""
    session_id = "e2e_turns_checkin"

    with TestClient(app) as client1:
        chat_resp = client1.post(
            "/v1/chat",
            json={"session_id": session_id, "message": "Help me understand eigenvalues!"},
        )
        assert chat_resp.status_code == 200
        expected_reply = chat_resp.json()["dialogue"]

        focus_start = client1.post(
            "/v1/focus/start",
            json={"session_id": session_id, "duration_sec": 60, "topic": "Eigenvalues"},
        )
        assert focus_start.status_code == 201
        focus_id = focus_start.json()["focus_id"]

        assert (
            client1.post(
                "/v1/focus/complete",
                json={"session_id": session_id, "focus_id": focus_id, "completed": True},
            ).status_code
            == 200
        )
        assert (
            client1.post(
                "/v1/focus/checkin",
                json={"session_id": session_id, "focus_id": focus_id, "achieved": False},
            ).status_code
            == 200
        )

    assert temp_db_path.exists()
    with TestClient(app) as client2:
        turns_resp = client2.get("/v1/turns", params={"session_id": session_id})
        assert turns_resp.status_code == 200
        turns = turns_resp.json()["turns"]
        assert [(t["role"], t["content"]) for t in turns] == [
            ("user", "Help me understand eigenvalues!"),
            ("assistant", expected_reply),
        ]

        mem_resp = client2.get("/v1/memory", params={"session_id": session_id})
        assert mem_resp.status_code == 200
        by_key = {m["key"]: m for m in mem_resp.json()["memories"]}
        assert by_key["weak_topic"]["value"] == "Eigenvalues"
        assert by_key["completed_focus_sprints"]["value"] == "1"


def test_turns_and_checkin_do_not_call_init_db_per_request(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    """Verify GET /v1/turns and POST /v1/focus/checkin skip per-request init_db."""
    import app.repositories.activities_repo as activities_repo_module
    import app.repositories.memory_repo as memory_repo_module

    monkeypatch.setenv("SQLITE_DB_PATH", str(tmp_path / "no_ddl_turns_checkin.db"))

    calls = 0
    real_init_db = activities_repo_module.init_db

    def _counting_init_db(*args: Any, **kwargs: Any) -> str:
        nonlocal calls
        calls += 1
        return real_init_db(*args, **kwargs)

    monkeypatch.setattr(activities_repo_module, "init_db", _counting_init_db)
    monkeypatch.setattr(memory_repo_module, "init_db", _counting_init_db)

    with TestClient(app) as client:
        assert calls == 0
        assert client.get("/v1/turns", params={"session_id": "no_ddl"}).status_code == 200
        focus_id = client.post(
            "/v1/focus/start",
            json={"session_id": "no_ddl", "duration_sec": 60, "topic": "Math"},
        ).json()["focus_id"]
        assert (
            client.post(
                "/v1/focus/checkin",
                json={"session_id": "no_ddl", "focus_id": focus_id, "achieved": True},
            ).status_code
            == 200
        )
        assert calls == 0
