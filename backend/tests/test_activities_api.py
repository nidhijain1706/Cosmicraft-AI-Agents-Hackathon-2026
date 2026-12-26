"""Unit, API, and E2E tests for Focus Mode and Simon Says activity endpoints."""

from __future__ import annotations

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.db import db_session
from app.main import app
from app.repositories.activities_repo import ActivitiesRepository
from app.repositories.memory_repo import MemoryRepository


@pytest.fixture()
def temp_db_path(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Configure an isolated temporary SQLite database and mock LLM provider per test."""
    db_file = tmp_path / "rebot_activities_test.db"
    monkeypatch.setenv("SQLITE_DB_PATH", str(db_file))
    monkeypatch.setenv("LLM_PROVIDER", "mock")
    return db_file


@pytest.fixture()
def api_client(temp_db_path: Path) -> Iterator[TestClient]:
    """Provide a FastAPI TestClient wired to the temporary SQLite database."""
    with TestClient(app) as client:
        yield client


def test_focus_start_and_complete_updates_sessions_and_memories(
    api_client: TestClient,
    temp_db_path: Path,
) -> None:
    """Verify POST /v1/focus/start and /v1/focus/complete persist sprints and focus_stat memory."""
    start1 = api_client.post(
        "/v1/focus/start",
        json={
            "session_id": "aarav_focus",
            "duration_sec": 1500,
            "topic": "  Linear Algebra  ",
        },
    )
    assert start1.status_code == 201
    start1_body = start1.json()
    assert start1_body["focus_id"].startswith("foc_")
    assert start1_body["session_id"] == "aarav_focus"
    assert start1_body["status"] == "in_progress"
    assert start1_body["duration_sec"] == 1500
    assert start1_body["topic"] == "Linear Algebra"
    assert start1_body["started_at"].endswith("Z")

    complete1 = api_client.post(
        "/v1/focus/complete",
        json={
            "session_id": "aarav_focus",
            "focus_id": start1_body["focus_id"],
            "completed": True,
        },
    )
    assert complete1.status_code == 200
    comp1_body = complete1.json()
    assert comp1_body["focus_id"] == start1_body["focus_id"]
    assert comp1_body["status"] == "completed"
    assert comp1_body["completed_sprints_total"] == 1
    assert len(comp1_body["memory_updates"]) == 1
    assert comp1_body["memory_updates"][0]["category"] == "focus_stat"
    assert comp1_body["memory_updates"][0]["key"] == "completed_focus_sprints"
    assert comp1_body["memory_updates"][0]["value"] == "1"

    # Start and complete a second sprint; memory row should upsert in place with count 2.
    start2 = api_client.post(
        "/v1/focus/start",
        json={"session_id": "aarav_focus", "duration_sec": 15, "topic": "   "},
    )
    assert start2.status_code == 201
    assert start2.json()["topic"] is None

    complete2 = api_client.post(
        "/v1/focus/complete",
        json={
            "session_id": "aarav_focus",
            "focus_id": start2.json()["focus_id"],
            "completed": True,
        },
    )
    assert complete2.status_code == 200
    comp2_body = complete2.json()
    assert comp2_body["completed_sprints_total"] == 2
    assert comp2_body["memory_updates"][0]["id"] == comp1_body["memory_updates"][0]["id"]
    assert comp2_body["memory_updates"][0]["value"] == "2"

    with db_session(temp_db_path) as conn:
        rows = conn.execute(
            "SELECT status, completed_at FROM focus_sessions WHERE session_id = ?",
            ("aarav_focus",),
        ).fetchall()
    assert len(rows) == 2
    assert all(row["status"] == "completed" and row["completed_at"] is not None for row in rows)


def test_focus_cancel_and_404_and_idempotent_complete(api_client: TestClient) -> None:
    """Verify cancelled sprints, 404 on unknown/other-session IDs, and repeat complete safety."""
    started = api_client.post(
        "/v1/focus/start",
        json={"session_id": "session_a", "duration_sec": 60, "topic": "Biology"},
    )
    assert started.status_code == 201
    focus_id = started.json()["focus_id"]

    # Another session must not be able to complete session_a's sprint.
    wrong_session = api_client.post(
        "/v1/focus/complete",
        json={"session_id": "session_b", "focus_id": focus_id, "completed": True},
    )
    assert wrong_session.status_code == 404

    missing = api_client.post(
        "/v1/focus/complete",
        json={"session_id": "session_a", "focus_id": "foc_missing", "completed": True},
    )
    assert missing.status_code == 404
    assert "not found" in missing.json()["detail"].lower()

    # Cancel session_a sprint -> status cancelled, no memory updates, total stays 0.
    cancelled = api_client.post(
        "/v1/focus/complete",
        json={"session_id": "session_a", "focus_id": focus_id, "completed": False},
    )
    assert cancelled.status_code == 200
    assert cancelled.json() == {
        "focus_id": focus_id,
        "status": "cancelled",
        "completed_sprints_total": 0,
        "memory_updates": [],
    }

    # Complete a real sprint, then repeat complete call -> idempotent, total remains 1.
    started_win = api_client.post(
        "/v1/focus/start",
        json={"session_id": "session_a", "duration_sec": 60},
    )
    win_id = started_win.json()["focus_id"]

    first_done = api_client.post(
        "/v1/focus/complete",
        json={"session_id": "session_a", "focus_id": win_id, "completed": True},
    )
    assert first_done.status_code == 200
    assert first_done.json()["completed_sprints_total"] == 1

    repeat_done = api_client.post(
        "/v1/focus/complete",
        json={"session_id": "session_a", "focus_id": win_id, "completed": True},
    )
    assert repeat_done.status_code == 200
    assert repeat_done.json()["status"] == "completed"
    assert repeat_done.json()["completed_sprints_total"] == 1
    assert repeat_done.json()["memory_updates"] == []


def test_simon_result_logs_scores_keeps_high_score_and_upserts_memories(
    api_client: TestClient,
    temp_db_path: Path,
) -> None:
    """Verify POST /v1/games/simon/result logs game_scores and updates last/high memories."""
    win_resp = api_client.post(
        "/v1/games/simon/result",
        json={"session_id": "aarav_game", "won": True, "score": 5, "rounds": 5},
    )
    assert win_resp.status_code == 201
    win_body = win_resp.json()
    assert win_body["game_id"].startswith("gam_")
    assert win_body["session_id"] == "aarav_game"
    assert win_body["recorded"] is True
    assert win_body["high_score"] == 5
    updates_by_key = {m["key"]: m for m in win_body["memory_updates"]}
    assert updates_by_key["last_simon_says"]["category"] == "game_result"
    assert updates_by_key["last_simon_says"]["value"] == "Student won (score 5, 5 rounds)"
    assert updates_by_key["simon_high_score"]["value"] == "5"

    # Subsequent loss with lower score must preserve high_score=5 and upsert existing keys.
    loss_resp = api_client.post(
        "/v1/games/simon/result",
        json={"session_id": "aarav_game", "won": False, "score": 2, "rounds": 3},
    )
    assert loss_resp.status_code == 201
    loss_body = loss_resp.json()
    assert loss_body["high_score"] == 5
    loss_by_key = {m["key"]: m for m in loss_body["memory_updates"]}
    assert loss_by_key["last_simon_says"]["id"] == updates_by_key["last_simon_says"]["id"]
    assert loss_by_key["last_simon_says"]["value"] == "Student lost (score 2, 3 rounds)"
    assert loss_by_key["simon_high_score"]["id"] == updates_by_key["simon_high_score"]["id"]
    assert loss_by_key["simon_high_score"]["value"] == "5"

    # Boundary zero score/rounds in a different session remains isolated.
    zero_resp = api_client.post(
        "/v1/games/simon/result",
        json={"session_id": "other_user", "won": False, "score": 0, "rounds": 0},
    )
    assert zero_resp.status_code == 201
    assert zero_resp.json()["high_score"] == 0

    with db_session(temp_db_path) as conn:
        count = conn.execute(
            "SELECT COUNT(*) FROM game_scores WHERE session_id = ?",
            ("aarav_game",),
        ).fetchone()[0]
    assert count == 2


def test_activities_validation_rejects_invalid_inputs(api_client: TestClient) -> None:
    """Verify 422 validation errors on invalid focus and Simon Says payloads."""
    assert (
        api_client.post(
            "/v1/focus/start",
            json={"session_id": "student_default", "duration_sec": 0},
        ).status_code
        == 422
    )
    assert (
        api_client.post(
            "/v1/focus/start",
            json={"session_id": "   ", "duration_sec": 60},
        ).status_code
        == 422
    )
    assert (
        api_client.post(
            "/v1/focus/complete",
            json={"session_id": "student_default", "focus_id": "   ", "completed": True},
        ).status_code
        == 422
    )
    assert (
        api_client.post(
            "/v1/games/simon/result",
            json={"session_id": "student_default", "won": True, "score": -1, "rounds": 1},
        ).status_code
        == 422
    )
    assert (
        api_client.post(
            "/v1/games/simon/result",
            json={"session_id": "student_default", "won": False, "score": 0, "rounds": -1},
        ).status_code
        == 422
    )
    assert (
        api_client.post(
            "/v1/focus/start",
            json={"session_id": "student_default", "duration_sec": 4 * 3600 + 1},
        ).status_code
        == 422
    )
    assert (
        api_client.post(
            "/v1/focus/start",
            json={"session_id": "student_default", "duration_sec": 60, "topic": "a" * 121},
        ).status_code
        == 422
    )

    # Exact upper boundaries (4h duration and 120-char topic after trimming) must succeed.
    boundary_ok = api_client.post(
        "/v1/focus/start",
        json={
            "session_id": "student_default",
            "duration_sec": 4 * 3600,
            "topic": f"  {'a' * 120}  ",
        },
    )
    assert boundary_ok.status_code == 201
    assert boundary_ok.json()["duration_sec"] == 4 * 3600
    assert boundary_ok.json()["topic"] == "a" * 120


def test_e2e_activities_persist_across_reload_and_feed_proactive_greeting(
    temp_db_path: Path,
) -> None:
    """Verify focus and Simon Says results persist across reloads and inform /v1/proactive."""
    session_id = "proactive_student"

    with TestClient(app) as client1:
        focus_start = client1.post(
            "/v1/focus/start",
            json={"session_id": session_id, "duration_sec": 300, "topic": "Calculus"},
        )
        assert focus_start.status_code == 201
        focus_done = client1.post(
            "/v1/focus/complete",
            json={
                "session_id": session_id,
                "focus_id": focus_start.json()["focus_id"],
                "completed": True,
            },
        )
        assert focus_done.status_code == 200

        simon_done = client1.post(
            "/v1/games/simon/result",
            json={"session_id": session_id, "won": True, "score": 6, "rounds": 6},
        )
        assert simon_done.status_code == 201

    # Simulate backend restart / fresh client + repository re-instantiation.
    repo = ActivitiesRepository(db_path=temp_db_path)
    mem_repo = MemoryRepository(db_path=temp_db_path, initialize=False)
    stored_keys = {m.key for m in mem_repo.list_memories(session_id)}
    assert {"completed_focus_sprints", "last_simon_says", "simon_high_score"}.issubset(stored_keys)
    assert repo.db_path == str(temp_db_path)

    with TestClient(app) as client2:
        mem_resp = client2.get("/v1/memory", params={"session_id": session_id})
        assert mem_resp.status_code == 200
        assert len(mem_resp.json()["memories"]) == 3

        proactive_resp = client2.get("/v1/proactive", params={"session_id": session_id})
        assert proactive_resp.status_code == 200
        proactive = proactive_resp.json()
        assert proactive["is_returning_user"] is True
        ref_keys = {m["key"] for m in proactive["referenced_memories"]}
        assert "last_simon_says" in ref_keys or "completed_focus_sprints" in ref_keys

        # Reset All cleans up memories, focus_sessions, and game_scores.
        reset_resp = client2.delete("/v1/memory", params={"session_id": session_id})
        assert reset_resp.status_code == 200
        assert reset_resp.json()["deleted_count"] == 3

        proactive_after_reset = client2.get("/v1/proactive", params={"session_id": session_id})
        assert proactive_after_reset.status_code == 200
        assert proactive_after_reset.json()["is_returning_user"] is False


def test_activity_requests_do_not_call_init_db_per_request(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    """Default get_activities_repo skips per-request init_db; lifespan initializes schema."""
    import app.repositories.activities_repo as activities_repo_module

    monkeypatch.setenv("SQLITE_DB_PATH", str(tmp_path / "no_ddl_activities.db"))

    calls = 0
    real_init_db = activities_repo_module.init_db

    def _counting_init_db(*args: Any, **kwargs: Any) -> str:
        nonlocal calls
        calls += 1
        return real_init_db(*args, **kwargs)

    monkeypatch.setattr(activities_repo_module, "init_db", _counting_init_db)

    with TestClient(app) as client:
        assert calls == 0
        start_resp = client.post(
            "/v1/focus/start",
            json={"session_id": "no_ddl_user", "duration_sec": 60, "topic": "Physics"},
        )
        assert start_resp.status_code == 201
        assert (
            client.post(
                "/v1/focus/complete",
                json={
                    "session_id": "no_ddl_user",
                    "focus_id": start_resp.json()["focus_id"],
                    "completed": True,
                },
            ).status_code
            == 200
        )
        assert (
            client.post(
                "/v1/games/simon/result",
                json={"session_id": "no_ddl_user", "won": True, "score": 3, "rounds": 3},
            ).status_code
            == 201
        )
        assert calls == 0


def test_concurrent_focus_complete_emits_memory_update_once(
    api_client: TestClient,
    temp_db_path: Path,
) -> None:
    """Verify overlapping or repeated focus completions emit memory_updates exactly once."""
    # Back-to-back API requests on one sprint.
    started_seq = api_client.post(
        "/v1/focus/start",
        json={"session_id": "race_user", "duration_sec": 60, "topic": "Chemistry"},
    )
    assert started_seq.status_code == 201
    seq_id = started_seq.json()["focus_id"]

    resp_a = api_client.post(
        "/v1/focus/complete",
        json={"session_id": "race_user", "focus_id": seq_id, "completed": True},
    )
    resp_b = api_client.post(
        "/v1/focus/complete",
        json={"session_id": "race_user", "focus_id": seq_id, "completed": True},
    )
    assert resp_a.status_code == 200
    assert resp_b.status_code == 200
    non_empty_seq = [r for r in (resp_a.json(), resp_b.json()) if r["memory_updates"]]
    assert len(non_empty_seq) == 1
    assert resp_a.json()["completed_sprints_total"] == 1
    assert resp_b.json()["completed_sprints_total"] == 1

    # 8 simultaneous repository completions hitting SQLite concurrently.
    started_conc = api_client.post(
        "/v1/focus/start",
        json={"session_id": "race_user", "duration_sec": 120, "topic": "Physics"},
    )
    assert started_conc.status_code == 201
    conc_id = started_conc.json()["focus_id"]

    repo = ActivitiesRepository(db_path=temp_db_path, initialize=False)
    worker_count = 8
    barrier = Barrier(worker_count)

    def _complete_once() -> tuple[str, int, int]:
        barrier.wait(timeout=5.0)
        res = repo.complete_focus(session_id="race_user", focus_id=conc_id, completed=True)
        assert res is not None
        return (res.status, res.completed_sprints_total, len(res.memory_updates))

    with ThreadPoolExecutor(max_workers=worker_count) as pool:
        results = list(pool.map(lambda _: _complete_once(), range(worker_count)))

    assert all(status == "completed" and total == 2 for status, total, _ in results)
    assert sum(update_count for _, _, update_count in results) == 1


def test_focus_presets_are_pomodoro_pairs_without_demo_lengths() -> None:
    """GET /v1/focus/presets: focus/break pairs for the Focus page, 25/5 first."""
    from fastapi.testclient import TestClient

    from app.main import app

    body = TestClient(app).get("/v1/focus/presets").json()
    assert body["default_id"] == "25-5"
    pairs = [(p["id"], p["focus_minutes"], p["break_minutes"]) for p in body["presets"]]
    assert pairs == [("25-5", 25, 5), ("45-5", 45, 5), ("50-10", 50, 10), ("90-15", 90, 15)]
    assert [p["label"] for p in body["presets"]] == ["Pomodoro", "Deep work", "Long", "Flow"]
