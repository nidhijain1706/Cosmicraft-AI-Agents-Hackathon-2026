"""End-to-end integration tests for Issue #32 (PR-18): Study Buddy flows.

Exercises the full FastAPI stack (routers -> RebotService -> SQLite repositories ->
real multi-agent Orchestrator) offline under LLM_PROVIDER=mock, plus fallback and
backward-compatibility paths with spy/legacy orchestrators.
"""

from __future__ import annotations

import json
import sys
from collections.abc import AsyncIterator, Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from agents.src.tester_agent import validate_behavior  # noqa: E402

from app.main import app  # noqa: E402
from app.routers.chat import get_rebot_service  # noqa: E402
from app.schemas.chat import SAFE_FALLBACK_BEHAVIOR, BehaviorJSON, MemoryFact  # noqa: E402
from app.services import rebot_service as rebot_service_module  # noqa: E402
from app.services.rebot_service import (  # noqa: E402
    RebotService,
    _build_proactive_fallback_dialogue,
    _extract_study_mode,
    _InMemoryFallbackRepository,
)


@pytest.fixture(autouse=True)
def reset_surprise_rotation() -> Iterator[None]:
    """Keep per-session Surprise rotation state isolated across tests."""
    with rebot_service_module._surprise_lock:
        rebot_service_module._surprise_state.clear()
    yield
    with rebot_service_module._surprise_lock:
        rebot_service_module._surprise_state.clear()


@pytest.fixture()
def study_db_path(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Isolate SQLite DB and run offline mock LLM for each E2E test."""
    db_file = tmp_path / "rebot_study_e2e.db"
    monkeypatch.setenv("SQLITE_DB_PATH", str(db_file))
    monkeypatch.setenv("LLM_PROVIDER", "mock")
    for env_key in ("GOOGLE_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"):
        monkeypatch.delenv(env_key, raising=False)
    return db_file


@pytest.fixture()
def client(study_db_path: Path) -> Iterator[TestClient]:
    """Provide a FastAPI TestClient bound to the isolated E2E SQLite database."""
    with TestClient(app) as test_client:
        yield test_client


def _parse_sse_events(raw_text: str) -> list[tuple[str, dict[str, Any]]]:
    events: list[tuple[str, dict[str, Any]]] = []
    for block in raw_text.strip().split("\n\n"):
        if not block.strip():
            continue
        event_name = ""
        data_lines: list[str] = []
        for line in block.splitlines():
            if line.startswith("event:"):
                event_name = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data_lines.append(line.split(":", 1)[1].strip())
        assert event_name, f"Missing SSE event header: {block!r}"
        assert data_lines, f"Missing SSE data payload: {block!r}"
        events.append((event_name, json.loads("\n".join(data_lines))))
    return events


def _assert_tester_approved(behavior_data: dict[str, Any]) -> BehaviorJSON:
    parsed = BehaviorJSON.model_validate(behavior_data)
    result = validate_behavior(behavior_data)
    assert result.passed is True, f"Tester rejected behavior: {result.errors}"
    return parsed


def _sample_ok_result(dialogue: str, behavior_id: str = "beh_spy_01") -> dict[str, Any]:
    behavior = SAFE_FALLBACK_BEHAVIOR.model_copy(
        update={"behavior_id": behavior_id, "name": behavior_id, "dialogue": dialogue}
    ).model_dump()
    return {
        "dialogue": dialogue,
        "behavior": behavior,
        "validation_status": "passed",
        "retry_count": 0,
        "trace": [],
        "memory_updates": [],
    }


def test_socratic_chat_and_stream_persist_ordered_turns_on_reload(client: TestClient) -> None:
    session_id = "student_socratic_reload"

    first_res = client.post(
        "/v1/chat",
        json={
            "session_id": session_id,
            "message": "Explain eigenvalues in simple words.",
            "mood": "curious",
            "context": {"study_mode": "socratic", "time_of_day": "evening"},
        },
    )
    assert first_res.status_code == 200
    first_data = first_res.json()
    assert first_data["validation_status"] == "passed"
    assert first_data["status"] == "completed"
    first_behavior = _assert_tester_approved(first_data["behavior"])
    assert first_behavior.name == "socratic_study_tutor"
    assert "?" in first_data["dialogue"]

    second_res = client.post(
        "/v1/chat",
        json={
            "session_id": session_id,
            "message": "Can you give me a quick example?",
            "context": {"study_mode": "socratic"},
        },
    )
    assert second_res.status_code == 200
    second_data = second_res.json()
    assert second_data["validation_status"] == "passed"
    _assert_tester_approved(second_data["behavior"])

    stream_res = client.post(
        "/v1/chat/stream",
        json={
            "session_id": session_id,
            "message": "Let's check my understanding with a quiz.",
            "context": {"study_mode": "socratic"},
        },
    )
    assert stream_res.status_code == 200
    events = _parse_sse_events(stream_res.text)
    event_names = [name for name, _ in events]
    assert "agent_step" in event_names
    assert event_names[-3:] == ["behavior", "memory_update", "done"]
    stream_behavior = next(payload for name, payload in events if name == "behavior")
    parsed_stream_behavior = _assert_tester_approved(stream_behavior["behavior"])
    assert parsed_stream_behavior.name == "socratic_study_tutor"
    assert stream_behavior["validation_status"] == "passed"

    turns_res = client.get(f"/v1/turns?session_id={session_id}&limit=20")
    assert turns_res.status_code == 200
    turns_payload = turns_res.json()
    assert turns_payload["session_id"] == session_id
    turns = turns_payload["turns"]
    assert len(turns) == 6
    assert [t["role"] for t in turns] == [
        "user",
        "assistant",
        "user",
        "assistant",
        "user",
        "assistant",
    ]
    assert turns[0]["content"] == "Explain eigenvalues in simple words."
    assert turns[1]["content"] == first_data["dialogue"]
    assert turns[2]["content"] == "Can you give me a quick example?"
    assert turns[3]["content"] == second_data["dialogue"]
    assert turns[4]["content"] == "Let's check my understanding with a quiz."
    assert turns[5]["content"] == stream_behavior["dialogue"]


def test_focus_checkin_weak_topic_surfaces_in_proactive_greeting(client: TestClient) -> None:
    session_id = "student_focus_weak_topic"

    start_res = client.post(
        "/v1/focus/start",
        json={"session_id": session_id, "duration_sec": 300, "topic": "Eigenvalues"},
    )
    assert start_res.status_code == 201
    focus_id = start_res.json()["focus_id"]

    complete_res = client.post(
        "/v1/focus/complete",
        json={"session_id": session_id, "focus_id": focus_id, "completed": True},
    )
    assert complete_res.status_code == 200
    assert complete_res.json()["status"] == "completed"

    checkin_res = client.post(
        "/v1/focus/checkin",
        json={
            "session_id": session_id,
            "focus_id": focus_id,
            "topic": "Eigenvalues",
            "achieved": False,
        },
    )
    assert checkin_res.status_code == 200
    checkin_updates = checkin_res.json()["memory_updates"]
    assert any(m["key"] == "weak_topic" and m["value"] == "Eigenvalues" for m in checkin_updates)

    proactive_res = client.get(f"/v1/proactive?session_id={session_id}&time_of_day=morning")
    assert proactive_res.status_code == 200
    proactive = proactive_res.json()
    assert proactive["is_returning_user"] is True
    assert proactive["validation_status"] == "passed"
    assert "eigenvalues" in proactive["dialogue"].lower()
    assert "quiz" in proactive["dialogue"].lower()
    assert any(
        m["key"] == "weak_topic" and m["value"] == "Eigenvalues"
        for m in proactive["referenced_memories"]
    )
    _assert_tester_approved(proactive["behavior"])


def test_focus_checkin_achieved_true_persists_goal_without_weak_topic(client: TestClient) -> None:
    session_id = "student_focus_achieved"

    start_res = client.post(
        "/v1/focus/start",
        json={"session_id": session_id, "duration_sec": 120, "topic": "Determinants"},
    )
    assert start_res.status_code == 201
    focus_id = start_res.json()["focus_id"]

    complete_res = client.post(
        "/v1/focus/complete",
        json={"session_id": session_id, "focus_id": focus_id, "completed": True},
    )
    assert complete_res.status_code == 200

    checkin_res = client.post(
        "/v1/focus/checkin",
        json={
            "session_id": session_id,
            "focus_id": focus_id,
            "topic": "Determinants",
            "achieved": True,
        },
    )
    assert checkin_res.status_code == 200
    updates = checkin_res.json()["memory_updates"]
    assert any(m["key"] == "last_completed_goal" and m["value"] == "Determinants" for m in updates)
    assert all(m["key"] != "weak_topic" for m in updates)


def test_proactive_fallback_prioritizes_weak_topic_and_goal_beyond_top_ten(
    study_db_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("LLM_PROVIDER", "google")
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    session_id = "student_offline_many_memories"

    with TestClient(app) as offline_client:
        # Insert 11 high-confidence filler facts so weak_topic (0.9) and exam_date (0.85)
        # would be dropped if proactive only loaded 10 memories sorted by confidence DESC.
        for idx in range(11):
            mem_res = offline_client.post(
                "/v1/memory",
                json={
                    "session_id": session_id,
                    "category": "preference",
                    "key": f"pref_{idx:02d}",
                    "value": f"Preference {idx}",
                    "confidence": 1.0,
                },
            )
            assert mem_res.status_code == 201

        weak_res = offline_client.post(
            "/v1/memory",
            json={
                "session_id": session_id,
                "category": "subject",
                "key": "weak_topic",
                "value": "Bayes Theorem",
                "confidence": 0.9,
            },
        )
        assert weak_res.status_code == 201

        goal_res = offline_client.post(
            "/v1/memory",
            json={
                "session_id": session_id,
                "category": "goal",
                "key": "exam_date",
                "value": "Stats Midterm Friday",
                "confidence": 0.85,
            },
        )
        assert goal_res.status_code == 201

        proactive_res = offline_client.get(f"/v1/proactive?session_id={session_id}")
        assert proactive_res.status_code == 200
        proactive = proactive_res.json()
        assert proactive["is_returning_user"] is True
        assert proactive["validation_status"] == "fallback"
        dialogue_lower = proactive["dialogue"].lower()
        assert "bayes theorem" in dialogue_lower
        assert "60-second recall quiz" in dialogue_lower
        assert "stats midterm friday" in dialogue_lower
        ref_keys = [m["key"] for m in proactive["referenced_memories"]]
        assert ref_keys[0] == "weak_topic"
        assert ref_keys[1] == "exam_date"
        _assert_tester_approved(proactive["behavior"])


def test_consecutive_surprise_calls_rotate_with_valid_behaviors(client: TestClient) -> None:
    session_id = "student_surprise_rotate"
    dialogues: list[str] = []
    behavior_ids: list[str] = []

    for _ in range(6):
        res = client.post(
            "/v1/surprise",
            json={"session_id": session_id, "mood": "bored"},
        )
        assert res.status_code == 200
        data = res.json()
        assert data["validation_status"] == "passed"
        behavior = _assert_tester_approved(data["behavior"])
        assert behavior.trigger.type == "surprise_me"
        dialogues.append(data["dialogue"])
        behavior_ids.append(behavior.behavior_id)

    assert len(set(behavior_ids)) == 6
    assert len(set(dialogues)) == 6

    # Surprise Me should not pollute conversation_turns chat history.
    turns_res = client.get(f"/v1/turns?session_id={session_id}")
    assert turns_res.status_code == 200
    assert turns_res.json()["turns"] == []


class SpyModernOrchestrator:
    """Tracks study_mode and surprise rotation kwargs forwarded by RebotService."""

    def __init__(self) -> None:
        self.turn_calls: list[tuple[Any, str | bool | None]] = []
        self.stream_calls: list[tuple[Any, str | bool | None]] = []
        self.surprise_calls: list[dict[str, Any]] = []

    def run_turn(self, payload: Any, *, study_mode: str | bool | None = None) -> dict[str, Any]:
        self.turn_calls.append((payload, study_mode))
        return _sample_ok_result(f"mode={study_mode}")

    async def stream_turn(
        self,
        payload: Any,
        *,
        study_mode: str | bool | None = None,
    ) -> AsyncIterator[dict[str, Any]]:
        self.stream_calls.append((payload, study_mode))
        yield {
            "step_index": 0,
            "agent": "memory",
            "status": "completed",
            "attempt": 1,
            "duration_ms": 2,
            "summary": "Loaded context.",
            "errors": [],
        }
        yield _sample_ok_result(f"stream_mode={study_mode}")

    def run_surprise_me(
        self,
        memories: list[dict[str, Any]],
        personality_state: dict[str, Any],
        *,
        mood: str | None = None,
        recent_surprises: list[str] | None = None,
        rotation_index: int | None = None,
    ) -> dict[str, Any]:
        self.surprise_calls.append(
            {
                "memories": memories,
                "personality_state": personality_state,
                "mood": mood,
                "recent_surprises": list(recent_surprises or []),
                "rotation_index": rotation_index,
            }
        )
        beh_id = f"beh_spy_surprise_{rotation_index}"
        return _sample_ok_result(f"surprise #{rotation_index}", behavior_id=beh_id)


def test_rebot_service_forwards_study_mode_and_surprise_rotation_kwargs() -> None:
    spy = SpyModernOrchestrator()
    repo = _InMemoryFallbackRepository()
    app.dependency_overrides[get_rebot_service] = lambda: RebotService(
        memory_repo=repo,
        orchestrator=spy,
    )
    try:
        with TestClient(app) as spy_client:
            # 1) Explicit socratic mode (case-insensitive) via /v1/chat
            res1 = spy_client.post(
                "/v1/chat",
                json={
                    "session_id": "spy_s1",
                    "message": "Teach me chain rule",
                    "context": {"study_mode": "SOCRATIC"},
                },
            )
            assert res1.status_code == 200
            payload1, kw1 = spy.turn_calls[-1]
            assert payload1.study_mode == "socratic"
            assert payload1.context["study_mode"] == "socratic"
            assert kw1 == "socratic"

            # 2) Unknown study_mode safely normalizes to concise
            res2 = spy_client.post(
                "/v1/chat",
                json={
                    "session_id": "spy_s1",
                    "message": "Hello",
                    "context": {"study_mode": "pirate_mode"},
                },
            )
            assert res2.status_code == 200
            payload2, kw2 = spy.turn_calls[-1]
            assert payload2.study_mode == "concise"
            assert payload2.context["study_mode"] == "concise"
            assert kw2 == "concise"

            # 3) Omitted context leaves study_mode=None for backward compatibility
            res3 = spy_client.post(
                "/v1/chat",
                json={"session_id": "spy_s1", "message": "Hi"},
            )
            assert res3.status_code == 200
            payload3, kw3 = spy.turn_calls[-1]
            assert payload3.study_mode is None
            assert "study_mode" not in payload3.context
            assert kw3 is None

            # 4) Streaming endpoint forwards study_mode
            stream_res = spy_client.post(
                "/v1/chat/stream",
                json={
                    "session_id": "spy_s1",
                    "message": "Walk me through BFS",
                    "context": {"study_mode": "study"},
                },
            )
            assert stream_res.status_code == 200
            stream_payload, stream_kw = spy.stream_calls[-1]
            assert stream_payload.study_mode == "socratic"
            assert stream_kw == "socratic"

            # 5) Surprise forwards mood, recent_surprises, and per-session rotation_index
            s_a1 = spy_client.post("/v1/surprise", json={"session_id": "sess_a", "mood": "tired"})
            s_a2 = spy_client.post("/v1/surprise", json={"session_id": "sess_a", "mood": "bored"})
            s_b1 = spy_client.post("/v1/surprise", json={"session_id": "sess_b", "mood": "happy"})
            assert s_a1.status_code == 200
            assert s_a2.status_code == 200
            assert s_b1.status_code == 200

            assert spy.surprise_calls[0]["mood"] == "tired"
            assert spy.surprise_calls[0]["rotation_index"] == 0
            assert spy.surprise_calls[0]["recent_surprises"] == []

            assert spy.surprise_calls[1]["mood"] == "bored"
            assert spy.surprise_calls[1]["rotation_index"] == 1
            assert spy.surprise_calls[1]["recent_surprises"] == ["beh_spy_surprise_0"]

            # Independent session counter for sess_b
            assert spy.surprise_calls[2]["mood"] == "happy"
            assert spy.surprise_calls[2]["rotation_index"] == 0
            assert spy.surprise_calls[2]["recent_surprises"] == []
    finally:
        app.dependency_overrides.clear()


class LegacyMinimalOrchestrator:
    """Orchestrator accepting only legacy positional args (no new kwargs)."""

    def run_turn(self, payload: Any) -> dict[str, Any]:
        return _sample_ok_result(f"legacy:{payload.study_mode}")

    def run_surprise_me(
        self,
        _memories: list[dict[str, Any]],
        _personality_state: dict[str, Any],
    ) -> dict[str, Any]:
        return _sample_ok_result("legacy surprise", behavior_id="beh_legacy_surprise")


def test_legacy_orchestrator_signatures_remain_backward_compatible() -> None:
    repo = _InMemoryFallbackRepository()
    app.dependency_overrides[get_rebot_service] = lambda: RebotService(
        memory_repo=repo,
        orchestrator=LegacyMinimalOrchestrator(),
    )
    try:
        with TestClient(app) as legacy_client:
            chat_res = legacy_client.post(
                "/v1/chat",
                json={
                    "session_id": "legacy_s1",
                    "message": "Explain recursion",
                    "context": {"study_mode": "socratic"},
                },
            )
            assert chat_res.status_code == 200
            assert chat_res.json()["dialogue"] == "legacy:socratic"

            surprise_res = legacy_client.post(
                "/v1/surprise",
                json={"session_id": "legacy_s1", "mood": "bored"},
            )
            assert surprise_res.status_code == 200
            assert surprise_res.json()["dialogue"] == "legacy surprise"
    finally:
        app.dependency_overrides.clear()


@pytest.mark.parametrize(
    ("context", "expected"),
    [
        (None, None),
        ({}, None),
        ({"study_mode": None}, None),
        ({"study_mode": "   "}, None),
        ({"study_mode": True}, True),
        ({"study_mode": False}, False),
        ({"study_mode": "socratic"}, "socratic"),
        ({"study_mode": "Tutor"}, "socratic"),
        ({"study_mode": "concise"}, "concise"),
        ({"study_mode": "unknown"}, "concise"),
        ({"study_mode": 42}, "concise"),
        ({"study_mode": ["socratic"]}, "concise"),
    ],
)
def test_extract_study_mode_normalizes_edge_cases(
    context: dict[str, Any] | None,
    expected: str | bool | None,
) -> None:
    assert _extract_study_mode(context) == expected


def test_proactive_fallback_dialogue_variants() -> None:
    def _fact(key: str, value: str, category: str = "subject") -> MemoryFact:
        return MemoryFact(
            id=f"mem_{key}",
            session_id="s1",
            category=category,  # type: ignore[arg-type]
            key=key,
            value=value,
            confidence=0.9,
            updated_at="2026-12-20T12:00:00Z",
        )

    assert "What's your name" in _build_proactive_fallback_dialogue([], is_returning=False)

    weak_and_goal = _build_proactive_fallback_dialogue(
        [
            _fact("name", "Aarav", category="profile"),
            _fact("weak_topic", "Eigenvalues", category="subject"),
            _fact("exam_date", "Linear Algebra Final", category="goal"),
        ],
        is_returning=True,
    )
    assert "Aarav" in weak_and_goal
    assert "Eigenvalues" in weak_and_goal
    assert "60-second recall quiz" in weak_and_goal
    assert "Linear Algebra Final" in weak_and_goal

    goal_only = _build_proactive_fallback_dialogue(
        [_fact("exam_date", "Calculus Quiz", category="goal")],
        is_returning=True,
    )
    assert "Calculus Quiz" in goal_only
    assert "60-second recall quiz" in goal_only

    same_subject_and_weak = _build_proactive_fallback_dialogue(
        [
            _fact("weak_topic", "Eigenvalues", category="subject"),
            _fact("current_subject", "eigenvalues", category="subject"),
        ],
        is_returning=True,
    )
    assert same_subject_and_weak.lower().count("eigenvalues") == 1

    name_only = _build_proactive_fallback_dialogue(
        [_fact("name", "Maya", category="profile")],
        is_returning=True,
    )
    assert "Maya" in name_only
    assert "focused study sprint" in name_only
