"""Unit and integration tests for SQLite persistence and Memory CRUD endpoints."""

from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.db import db_session, init_db
from app.main import app
from app.repositories.memory_repo import MemoryRepository


@pytest.fixture()
def temp_db_path(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Configure an isolated temporary SQLite database per test."""
    db_file = tmp_path / "reva_test.db"
    monkeypatch.setenv("SQLITE_DB_PATH", str(db_file))
    return db_file


@pytest.fixture()
def api_client(temp_db_path: Path) -> Iterator[TestClient]:
    """Provide a FastAPI TestClient wired to the temporary SQLite database."""
    with TestClient(app) as client:
        yield client


def test_init_db_is_idempotent_and_creates_all_tables(temp_db_path: Path) -> None:
    """Verify init_db creates all required tables and can be called repeatedly."""
    init_db(temp_db_path)
    init_db(temp_db_path)

    with sqlite3.connect(temp_db_path) as conn:
        rows = conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
    table_names = {row[0] for row in rows}
    assert {
        "memories",
        "personality_state",
        "focus_sessions",
        "game_scores",
        "conversation_turns",
    }.issubset(table_names)


def test_get_memory_empty_state(api_client: TestClient) -> None:
    """Verify GET /v1/memory returns empty list and default personality_state."""
    response = api_client.get("/v1/memory")
    assert response.status_code == 200

    payload = response.json()
    assert payload["session_id"] == "student_default"
    assert payload["memories"] == []
    state = payload["personality_state"]
    assert state["session_id"] == "student_default"
    assert state["mood"] == "curious"
    assert 0 <= state["energy"] <= 100
    assert 0 <= state["playfulness"] <= 100
    assert 0 <= state["warmth"] <= 100
    assert state["updated_at"].endswith("Z")


def test_post_upsert_resolves_conflicts_and_isolates_sessions(api_client: TestClient) -> None:
    """Verify POST /v1/memory upserts on (session_id, key) without duplicating."""
    first = api_client.post(
        "/v1/memory",
        json={
            "session_id": "aarav_session",
            "category": "goal",
            "key": "exam_date",
            "value": "2026-12-20",
            "confidence": 0.8,
        },
    )
    assert first.status_code == 201
    first_mem = first.json()["memory"]
    assert first_mem["id"].startswith("mem_")
    assert first_mem["value"] == "2026-12-20"
    assert first_mem["confidence"] == 0.8

    # Same (session_id, key) with updated value and category must update in place.
    updated = api_client.post(
        "/v1/memory",
        json={
            "session_id": "aarav_session",
            "category": "subject",
            "key": "exam_date",
            "value": "2026-12-22",
            "confidence": 1.0,
        },
    )
    assert updated.status_code == 201
    updated_mem = updated.json()["memory"]
    assert updated_mem["id"] == first_mem["id"]
    assert updated_mem["category"] == "subject"
    assert updated_mem["value"] == "2026-12-22"
    assert updated_mem["confidence"] == 1.0

    # Same key under another session must stay isolated.
    other = api_client.post(
        "/v1/memory",
        json={
            "session_id": "maya_session",
            "category": "goal",
            "key": "exam_date",
            "value": "2026-12-25",
        },
    )
    assert other.status_code == 201
    assert other.json()["memory"]["id"] != first_mem["id"]

    aarav_list = api_client.get("/v1/memory", params={"session_id": "aarav_session"}).json()
    assert len(aarav_list["memories"]) == 1
    assert aarav_list["memories"][0]["value"] == "2026-12-22"

    maya_list = api_client.get("/v1/memory", params={"session_id": "maya_session"}).json()
    assert len(maya_list["memories"]) == 1
    assert maya_list["memories"][0]["value"] == "2026-12-25"


def test_patch_and_delete_single_memory_and_404_handling(api_client: TestClient) -> None:
    """Verify PATCH and DELETE /v1/memory/{memory_id}, including 404 responses."""
    created = api_client.post(
        "/v1/memory",
        json={
            "session_id": "student_default",
            "category": "subject",
            "key": "current_subject",
            "value": "Linear Algebra",
        },
    )
    assert created.status_code == 201
    memory_id = created.json()["memory"]["id"]

    # Patch value + category.
    patched = api_client.patch(
        f"/v1/memory/{memory_id}",
        json={"value": "Differential Equations", "category": "goal"},
    )
    assert patched.status_code == 200
    assert patched.json()["memory"]["value"] == "Differential Equations"
    assert patched.json()["memory"]["category"] == "goal"

    # Patch value only.
    patched_value_only = api_client.patch(
        f"/v1/memory/{memory_id}",
        json={"value": "Multivariable Calculus"},
    )
    assert patched_value_only.status_code == 200
    assert patched_value_only.json()["memory"]["value"] == "Multivariable Calculus"
    assert patched_value_only.json()["memory"]["category"] == "goal"

    # Patch category only.
    patched_category_only = api_client.patch(
        f"/v1/memory/{memory_id}",
        json={"category": "subject"},
    )
    assert patched_category_only.status_code == 200
    assert patched_category_only.json()["memory"]["value"] == "Multivariable Calculus"
    assert patched_category_only.json()["memory"]["category"] == "subject"

    # Delete single memory.
    deleted = api_client.delete(f"/v1/memory/{memory_id}")
    assert deleted.status_code == 200
    assert deleted.json() == {"deleted": True, "id": memory_id}

    # Confirm removal and 404 on subsequent operations.
    listed = api_client.get("/v1/memory", params={"session_id": "student_default"}).json()
    assert listed["memories"] == []
    assert api_client.patch(f"/v1/memory/{memory_id}", json={"value": "X"}).status_code == 404
    missing_del = api_client.delete(f"/v1/memory/{memory_id}")
    assert missing_del.status_code == 404
    assert "not found" in missing_del.json()["detail"].lower()


def test_reset_session_memories_requires_session_id_and_is_scoped(
    api_client: TestClient,
    temp_db_path: Path,
) -> None:
    """Verify DELETE /v1/memory?session_id=... wipes all session tables for target session only."""
    assert api_client.delete("/v1/memory").status_code == 422

    for key, val in [("name", "Aarav"), ("favorite_music", "lo-fi beats")]:
        resp = api_client.post(
            "/v1/memory",
            json={
                "session_id": "session_a",
                "category": "profile",
                "key": key,
                "value": val,
            },
        )
        assert resp.status_code == 201

    other = api_client.post(
        "/v1/memory",
        json={
            "session_id": "session_b",
            "category": "profile",
            "key": "name",
            "value": "Maya",
        },
    )
    assert other.status_code == 201

    repo = MemoryRepository(db_path=temp_db_path, initialize=False)
    for sid, name in [("session_a", "Aarav"), ("session_b", "Maya")]:
        repo.add_conversation_turn(
            session_id=sid,
            role="user",
            content=f"Hi, I'm {name}!",
            mood="happy",
        )
        repo.upsert_personality_state(
            session_id=sid,
            mood="playful",
            energy=88,
            playfulness=91,
            warmth=84,
        )
    with db_session(temp_db_path) as conn:
        for sid in ("session_a", "session_b"):
            conn.execute(
                """
                INSERT INTO focus_sessions (id, session_id, duration_sec, topic, status, started_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (f"foc_{sid}", sid, 1500, "Math", "completed", "2026-12-18T00:00:00Z"),
            )
            conn.execute(
                """
                INSERT INTO game_scores (id, session_id, game_type, won, score, rounds, played_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (f"gam_{sid}", sid, "simon_says", 1, 5, 5, "2026-12-18T00:05:00Z"),
            )

    reset_resp = api_client.delete("/v1/memory", params={"session_id": "session_a"})
    assert reset_resp.status_code == 200
    assert reset_resp.json() == {"session_id": "session_a", "deleted_count": 2}

    session_a_payload = api_client.get("/v1/memory", params={"session_id": "session_a"}).json()
    assert session_a_payload["memories"] == []
    assert session_a_payload["personality_state"]["mood"] == "curious"
    assert session_a_payload["personality_state"]["energy"] == 70
    assert repo.get_recent_turns("session_a") == []

    with db_session(temp_db_path) as conn:
        assert (
            conn.execute(
                "SELECT COUNT(*) FROM focus_sessions WHERE session_id = ?", ("session_a",)
            ).fetchone()[0]
            == 0
        )
        assert (
            conn.execute(
                "SELECT COUNT(*) FROM game_scores WHERE session_id = ?", ("session_a",)
            ).fetchone()[0]
            == 0
        )
        assert (
            conn.execute(
                "SELECT COUNT(*) FROM focus_sessions WHERE session_id = ?", ("session_b",)
            ).fetchone()[0]
            == 1
        )
        assert (
            conn.execute(
                "SELECT COUNT(*) FROM game_scores WHERE session_id = ?", ("session_b",)
            ).fetchone()[0]
            == 1
        )

    session_b_payload = api_client.get("/v1/memory", params={"session_id": "session_b"}).json()
    assert len(session_b_payload["memories"]) == 1
    assert session_b_payload["memories"][0]["value"] == "Maya"
    assert session_b_payload["personality_state"]["mood"] == "playful"
    assert session_b_payload["personality_state"]["energy"] == 88
    assert len(repo.get_recent_turns("session_b")) == 1


def test_validation_rejects_invalid_categories_bounds_and_blank_fields(
    api_client: TestClient,
) -> None:
    """Verify strict MemoryCategory enum and field validations return 422."""
    invalid_category = api_client.post(
        "/v1/memory",
        json={
            "session_id": "student_default",
            "category": "unknown_category",
            "key": "hobby",
            "value": "chess",
        },
    )
    assert invalid_category.status_code == 422

    invalid_confidence = api_client.post(
        "/v1/memory",
        json={
            "session_id": "student_default",
            "category": "preference",
            "key": "hobby",
            "value": "chess",
            "confidence": 1.5,
        },
    )
    assert invalid_confidence.status_code == 422

    blank_value = api_client.post(
        "/v1/memory",
        json={
            "session_id": "student_default",
            "category": "preference",
            "key": "hobby",
            "value": "   ",
        },
    )
    assert blank_value.status_code == 422

    created = api_client.post(
        "/v1/memory",
        json={
            "session_id": "student_default",
            "category": "preference",
            "key": "hobby",
            "value": "chess",
        },
    )
    memory_id = created.json()["memory"]["id"]

    empty_patch = api_client.patch(f"/v1/memory/{memory_id}", json={})
    assert empty_patch.status_code == 422

    invalid_patch_cat = api_client.patch(
        f"/v1/memory/{memory_id}",
        json={"category": "invalid_cat"},
    )
    assert invalid_patch_cat.status_code == 422

    assert api_client.get("/v1/memory", params={"session_id": "   "}).status_code == 422
    assert api_client.delete("/v1/memory", params={"session_id": "   "}).status_code == 422


def test_persistence_across_repository_reinstantiation_and_helpers(temp_db_path: Path) -> None:
    """Verify memories, personality state, and turns persist across repository instances."""
    repo1 = MemoryRepository(db_path=temp_db_path)
    repo1.upsert_memory(
        session_id="persist_user",
        category="profile",
        key="name",
        value="Aarav",
        confidence=0.95,
    )
    repo1.upsert_memory(
        session_id="persist_user",
        category="preference",
        key="music",
        value="lo-fi",
        confidence=0.7,
    )
    repo1.upsert_personality_state(
        session_id="persist_user",
        mood="encouraging",
        energy=75,
        playfulness=65,
        warmth=92,
    )
    repo1.add_conversation_turn(
        session_id="persist_user",
        role="user",
        content="Help me with eigenvalues",
        mood="tired",
    )
    repo1.add_conversation_turn(
        session_id="persist_user",
        role="assistant",
        content="Let's break it down step by step!",
        mood="encouraging",
    )

    # Re-instantiate repository pointing at the same SQLite DB file.
    repo2 = MemoryRepository(db_path=temp_db_path)
    top = repo2.get_top_memories("persist_user", limit=1)
    assert len(top) == 1
    assert top[0].key == "name"

    all_mems = repo2.list_memories("persist_user")
    assert len(all_mems) == 2

    state = repo2.get_personality_state("persist_user")
    assert state.mood == "encouraging"
    assert state.energy == 75
    assert state.playfulness == 65
    assert state.warmth == 92

    turns = repo2.get_recent_turns("persist_user", limit=10)
    assert [t.role for t in turns] == ["user", "assistant"]
    assert turns[0].content == "Help me with eigenvalues"

    # Also verify a fresh FastAPI TestClient reads the persisted records.
    with TestClient(app) as fresh_client:
        resp = fresh_client.get("/v1/memory", params={"session_id": "persist_user"})
        assert resp.status_code == 200
        body = resp.json()
        assert len(body["memories"]) == 2
        assert body["personality_state"]["mood"] == "encouraging"


def test_all_memory_categories_and_boundaries(api_client: TestClient, temp_db_path: Path) -> None:
    """Verify all MemoryCategory enum values and boundary values are accepted."""
    categories = ["profile", "subject", "preference", "game_result", "focus_stat", "goal"]
    for idx, cat in enumerate(categories):
        resp = api_client.post(
            "/v1/memory",
            json={
                "session_id": "enum_session",
                "category": cat,
                "key": f"key_{idx}",
                "value": f"value_{idx}",
                "confidence": 0.0 if idx == 0 else 1.0,
            },
        )
        assert resp.status_code == 201
        assert resp.json()["memory"]["category"] == cat

    repo = MemoryRepository(db_path=temp_db_path)
    assert repo.list_memories("enum_session", limit=0) == []
    assert repo.get_top_memories("enum_session", limit=0) == []
    assert repo.get_recent_turns("enum_session", limit=0) == []
    bounded_state = repo.upsert_personality_state(
        session_id="enum_session",
        mood="focused",
        energy=0,
        playfulness=100,
        warmth=50,
    )
    assert bounded_state.energy == 0
    assert bounded_state.playfulness == 100


def test_welcome_says_hello_with_the_remembered_name(api_client: TestClient) -> None:
    """The Today page's welcome is one line, with the newest remembered name."""
    session = "welcome_session"
    empty = api_client.get("/v1/memory/welcome", params={"session_id": session})
    assert empty.status_code == 200
    assert empty.json() == {
        "session_id": session,
        "name": None,
        "text": "Hello there, Welcome back!",
    }

    for key, value in [("weak_topic", "photosynthesis"), ("name", "  Nidhi  ")]:
        response = api_client.post(
            "/v1/memory",
            json={"session_id": session, "category": "profile", "key": key, "value": value},
        )
        assert response.status_code in (200, 201)

    named = api_client.get("/v1/memory/welcome", params={"session_id": session}).json()
    assert named == {"session_id": session, "name": "Nidhi", "text": "Hello Nidhi, Welcome back!"}

    # Other sessions don't share the name.
    other = api_client.get("/v1/memory/welcome", params={"session_id": "someone_else"}).json()
    assert other["text"] == "Hello there, Welcome back!"


def test_welcome_rejects_a_blank_session(api_client: TestClient) -> None:
    """A blank session id is a validation error, like the other memory endpoints."""
    response = api_client.get("/v1/memory/welcome", params={"session_id": "  "})
    assert response.status_code == 422
