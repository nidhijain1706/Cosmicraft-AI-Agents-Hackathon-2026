"""Unit and E2E tests for REVA orchestration endpoints."""

from __future__ import annotations

import asyncio
import json
import re
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.routers.chat import get_reva_service
from app.schemas.chat import SAFE_FALLBACK_BEHAVIOR, BehaviorJSON, MemoryCategory
from app.services.reva_service import RevaService, _InMemoryFallbackRepository

HEX_COLOR_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")


def _assert_behavior_safety_bounds(behavior_data: dict[str, Any]) -> None:
    """Assert BehaviorJSON obeys all deterministic Tester safety bounds."""
    parsed = BehaviorJSON.model_validate(behavior_data)
    assert 1 <= len(parsed.keyframes) <= 12
    total_ms = sum(kf.duration_ms for kf in parsed.keyframes)
    assert 400 <= total_ms <= 15000
    sound_count = sum(1 for kf in parsed.keyframes if kf.sound.value != "none")
    assert sound_count <= 3
    for idx, kf in enumerate(parsed.keyframes):
        assert HEX_COLOR_RE.match(kf.color)
        assert 250 <= kf.duration_ms <= 5000
        assert -25.0 <= kf.tilt_deg <= 25.0
        if idx > 0:
            assert abs(kf.tilt_deg - parsed.keyframes[idx - 1].tilt_deg) <= 30.0


def _parse_sse_events(raw_text: str) -> list[tuple[str, dict[str, Any]]]:
    """Parse raw text/event-stream body into (event_name, json_data) tuples."""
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
        assert event_name, f"Missing SSE event line in block: {block!r}"
        events.append((event_name, json.loads("\n".join(data_lines))))
    return events


class FakeHappyOrchestrator:
    """Deterministic orchestrator stub simulating PR-06 contracts."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, Any]] = []

    async def run_turn(self, request: Any) -> dict[str, Any]:
        self.calls.append(("run_turn", request))
        is_studio = request.trigger_type == "manual_studio"
        if is_studio:
            return {
                "behavior": {
                    "behavior_id": "beh_studio_disco_01",
                    "name": "safe_disco_celebration",
                    "version": "1.0",
                    "trigger": {"type": "manual_studio", "condition": "studio_prompt"},
                    "mood_tag": "excited",
                    "dialogue": "Disco mode activated—smooth and eye-safe!",
                    "keyframes": [
                        {
                            "eyes": "excited",
                            "tilt_deg": -15,
                            "color": "#EC4899",
                            "sound": "fanfare",
                            "duration_ms": 450,
                        },
                        {
                            "eyes": "happy",
                            "tilt_deg": 15,
                            "color": "#8B5CF6",
                            "sound": "chirp",
                            "duration_ms": 450,
                        },
                    ],
                },
                "validation_status": "passed",
                "retry_count": 1,
                "personality_state": {
                    "mood": "excited",
                    "energy": 88,
                    "playfulness": 85,
                    "warmth": 90,
                },
                "trace": [
                    {
                        "step_index": 0,
                        "agent": "author",
                        "status": "completed",
                        "attempt": 1,
                        "duration_ms": 120,
                        "summary": "Generated initial draft behavior.",
                        "errors": [],
                    },
                    {
                        "step_index": 1,
                        "agent": "tester",
                        "status": "failed",
                        "attempt": 1,
                        "duration_ms": 2,
                        "summary": "Rejected draft behavior.",
                        "errors": [
                            "RuleViolation(ANTI_FLICKER): Keyframe 0 duration_ms 80 < 250ms."
                        ],
                    },
                    {
                        "step_index": 2,
                        "agent": "author",
                        "status": "completed",
                        "attempt": 2,
                        "duration_ms": 110,
                        "summary": "Revised keyframe durations to >= 450ms.",
                        "errors": [],
                    },
                    {
                        "step_index": 3,
                        "agent": "tester",
                        "status": "passed",
                        "attempt": 2,
                        "duration_ms": 2,
                        "summary": "All safety and schema checks passed.",
                        "errors": [],
                    },
                ],
                "memory_updates": [],
            }

        dialogue = (
            "Hey Aarav! Linear Algebra can be heavy late at night—"
            "want a quick 10-minute focus sprint?"
        )
        return {
            "behavior": {
                "behavior_id": "beh_study_support_01",
                "name": "gentle_encouragement",
                "version": "1.0",
                "trigger": {"type": "user_chat", "condition": f"mood:{request.mood or 'neutral'}"},
                "mood_tag": "encouraging",
                "dialogue": dialogue,
                "keyframes": [
                    {
                        "eyes": "curious",
                        "tilt_deg": -6,
                        "color": "#38BDF8",
                        "sound": "chime",
                        "duration_ms": 500,
                    },
                    {
                        "eyes": "happy",
                        "tilt_deg": 4,
                        "color": "#34D399",
                        "sound": "none",
                        "duration_ms": 650,
                    },
                ],
            },
            "validation_status": "passed",
            "retry_count": 0,
            "personality_state": {
                "mood": "encouraging",
                "energy": 65,
                "playfulness": 60,
                "warmth": 92,
            },
            "trace": [
                {
                    "step_index": 0,
                    "agent": "memory",
                    "status": "completed",
                    "attempt": 1,
                    "duration_ms": 5,
                    "summary": f"Loaded {len(request.memories)} prior memories.",
                    "errors": [],
                },
                {
                    "step_index": 1,
                    "agent": "personality",
                    "status": "completed",
                    "attempt": 1,
                    "duration_ms": 4,
                    "summary": "Selected encouraging tone for tired mood.",
                    "errors": [],
                },
                {
                    "step_index": 2,
                    "agent": "author",
                    "status": "completed",
                    "attempt": 1,
                    "duration_ms": 95,
                    "summary": "Drafted gentle_encouragement behavior.",
                    "errors": [],
                },
                {
                    "step_index": 3,
                    "agent": "tester",
                    "status": "passed",
                    "attempt": 1,
                    "duration_ms": 2,
                    "summary": "All safety and schema checks passed.",
                    "errors": [],
                },
            ],
            "memory_updates": [
                {
                    "category": "profile",
                    "key": "name",
                    "value": "Aarav",
                    "confidence": 0.99,
                },
                {
                    "category": "subject",
                    "key": "current_subject",
                    "value": "Linear Algebra",
                    "confidence": 0.95,
                },
            ],
        }

    async def stream_turn(self, request: Any) -> AsyncIterator[dict[str, Any]]:
        self.calls.append(("stream_turn", request))
        yield {
            "step_index": 0,
            "agent": "memory",
            "status": "completed",
            "attempt": 1,
            "duration_ms": 4,
            "summary": "Loaded prior memories.",
            "errors": [],
        }
        yield {
            "step_index": 1,
            "agent": "personality",
            "status": "completed",
            "attempt": 1,
            "duration_ms": 6,
            "summary": "Selected encouraging tone.",
            "errors": [],
        }
        yield {
            "step_index": 2,
            "agent": "tester",
            "status": "failed",
            "attempt": 1,
            "duration_ms": 2,
            "summary": "Rejected flicker draft.",
            "errors": ["Keyframe 0 duration_ms below 250ms."],
        }
        yield {
            "step_index": 3,
            "agent": "tester",
            "status": "passed",
            "attempt": 2,
            "duration_ms": 2,
            "summary": "Retry passed safety checks.",
            "errors": [],
        }
        result = await self.run_turn(request)
        result["retry_count"] = 1
        yield result

    def run_proactive_greeting(
        self,
        memories: list[dict[str, Any]],
        personality_state: dict[str, Any],
        time_of_day: str,
    ) -> dict[str, Any]:
        self.calls.append(("run_proactive_greeting", (memories, personality_state, time_of_day)))
        if not memories:
            dialogue = "Hi! I'm REVA—what are we studying today?"
            return {
                "behavior": {
                    "behavior_id": "beh_onboard_01",
                    "name": "friendly_onboarding",
                    "version": "1.0",
                    "trigger": {"type": "proactive_memory", "condition": "first_session"},
                    "mood_tag": "curious",
                    "dialogue": dialogue,
                    "keyframes": [
                        {
                            "eyes": "happy",
                            "tilt_deg": 5,
                            "color": "#38BDF8",
                            "sound": "chime",
                            "duration_ms": 500,
                        }
                    ],
                },
                "validation_status": "passed",
                "personality_state": personality_state,
                "referenced_memories": [],
            }

        dialogue = "Welcome back, Aarav! Ready for Linear Algebra or a Simon Says rematch?"
        return {
            "behavior": {
                "behavior_id": "beh_rematch_01",
                "name": "playful_rematch_invite",
                "version": "1.0",
                "trigger": {"type": "proactive_memory", "condition": "returning_session"},
                "mood_tag": "excited",
                "dialogue": dialogue,
                "keyframes": [
                    {
                        "eyes": "curious",
                        "tilt_deg": -10,
                        "color": "#38BDF8",
                        "sound": "chirp",
                        "duration_ms": 450,
                    },
                    {
                        "eyes": "excited",
                        "tilt_deg": 10,
                        "color": "#F59E0B",
                        "sound": "fanfare",
                        "duration_ms": 700,
                    },
                ],
            },
            "validation_status": "passed",
            "personality_state": {
                **personality_state,
                "mood": "playful",
                "energy": 78,
                "playfulness": 80,
                "warmth": 86,
            },
            "referenced_memories": memories[:2],
        }

    async def run_surprise_me(
        self,
        memories: list[dict[str, Any]],
        personality_state: dict[str, Any],
    ) -> dict[str, Any]:
        self.calls.append(("run_surprise_me", (memories, personality_state)))
        dialogue = (
            "Brain-break challenge! What has keys but opens no locks? "
            "(Hint: not Linear Algebra matrices!)"
        )
        return {
            "behavior": {
                "behavior_id": "beh_surprise_01",
                "name": "playful_riddle_wink",
                "version": "1.0",
                "trigger": {"type": "surprise_me", "condition": "button_click"},
                "mood_tag": "playful",
                "dialogue": dialogue,
                "keyframes": [
                    {
                        "eyes": "thinking",
                        "tilt_deg": -8,
                        "color": "#A78BFA",
                        "sound": "boop",
                        "duration_ms": 500,
                    },
                    {
                        "eyes": "wink",
                        "tilt_deg": 8,
                        "color": "#34D399",
                        "sound": "chirp",
                        "duration_ms": 600,
                    },
                ],
            },
            "validation_status": "passed",
            "retry_count": 0,
            "trace": [
                {
                    "step_index": 0,
                    "agent": "author",
                    "status": "completed",
                    "attempt": 1,
                    "duration_ms": 80,
                    "summary": "Generated playful riddle behavior.",
                    "errors": [],
                }
            ],
            "personality_state": {
                **personality_state,
                "mood": "playful",
                "energy": 82,
                "playfulness": 88,
            },
        }


class FailingOrchestrator:
    """Orchestrator stub simulating LLM timeout / API failure."""

    async def run_turn(self, _request: Any) -> dict[str, Any]:
        await asyncio.sleep(0.05)
        raise RuntimeError("Simulated upstream LLM rate limit")

    async def stream_turn(self, _request: Any) -> AsyncIterator[dict[str, Any]]:
        yield {
            "step_index": 0,
            "agent": "memory",
            "status": "completed",
            "attempt": 1,
            "duration_ms": 3,
            "summary": "Loaded memories before timeout.",
            "errors": [],
        }
        raise TimeoutError("Simulated LLM stream timeout")

    async def run_proactive_greeting(
        self,
        _memories: list[dict[str, Any]],
        _personality_state: dict[str, Any],
        _time_of_day: str,
    ) -> dict[str, Any]:
        raise ConnectionError("Simulated network outage")

    async def run_surprise_me(
        self,
        _memories: list[dict[str, Any]],
        _personality_state: dict[str, Any],
    ) -> dict[str, Any]:
        raise TimeoutError("Simulated surprise timeout")


@pytest.fixture()
def isolated_repo() -> _InMemoryFallbackRepository:
    """Provide an isolated repository per test."""
    return _InMemoryFallbackRepository()


@pytest.fixture()
def happy_client(isolated_repo: _InMemoryFallbackRepository) -> TestClient:
    """Provide a TestClient wired to FakeHappyOrchestrator and an isolated repo."""
    orchestrator = FakeHappyOrchestrator()
    service = RevaService(memory_repo=isolated_repo, orchestrator=orchestrator)
    app.dependency_overrides[get_reva_service] = lambda: service
    try:
        with TestClient(app) as client:
            yield client
    finally:
        app.dependency_overrides.clear()


def test_e2e_chat_persists_memories_personality_and_turns(
    happy_client: TestClient,
    isolated_repo: _InMemoryFallbackRepository,
) -> None:
    """POST /v1/chat returns BehaviorJSON, persists memories/personality, and feeds next turn."""
    response = happy_client.post(
        "/v1/chat",
        json={
            "session_id": "aarav_e2e",
            "message": "Hi, I'm Aarav. I'm studying Linear Algebra tonight and feeling tired.",
            "mood": "tired",
            "context": {"time_of_day": "night"},
        },
    )
    assert response.status_code == 200
    data = response.json()

    assert data["run_id"].startswith("run_")
    assert data["session_id"] == "aarav_e2e"
    assert data["status"] == "completed"
    assert data["validation_status"] == "passed"
    assert data["retry_count"] == 0
    assert "Aarav" in data["dialogue"]
    _assert_behavior_safety_bounds(data["behavior"])
    assert len(data["trace"]) == 4

    memory_keys = {m["key"]: m["value"] for m in data["memory_updates"]}
    assert memory_keys == {"name": "Aarav", "current_subject": "Linear Algebra"}
    assert all(m["id"].startswith("mem_") for m in data["memory_updates"])
    assert data["personality_state"]["mood"] == "encouraging"
    assert data["personality_state"]["warmth"] == 92

    # Verify persistence across turns in repository.
    stored_memories = isolated_repo.list_memories("aarav_e2e")
    assert {m.key for m in stored_memories} == {"name", "current_subject"}
    turns = isolated_repo.get_recent_turns("aarav_e2e")
    assert len(turns) == 2
    assert turns[0]["role"] == "user"
    assert turns[1]["role"] == "assistant"

    # Subsequent proactive greeting sees stored memories and marks returning user.
    proactive = happy_client.get("/v1/proactive", params={"session_id": "aarav_e2e"})
    assert proactive.status_code == 200
    p_data = proactive.json()
    assert p_data["is_returning_user"] is True
    assert p_data["validation_status"] == "passed"
    assert len(p_data["referenced_memories"]) == 2
    _assert_behavior_safety_bounds(p_data["behavior"])


def test_e2e_chat_stream_emits_ordered_sse_events(happy_client: TestClient) -> None:
    """POST /v1/chat/stream emits ordered agent_step, behavior, memory_update, and done."""
    with happy_client.stream(
        "POST",
        "/v1/chat/stream",
        json={
            "session_id": "stream_session",
            "message": "Let's do a focus sprint!",
            "mood": "focused",
        },
    ) as response:
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("text/event-stream")
        raw_body = "".join(response.iter_text())

    events = _parse_sse_events(raw_body)
    event_names = [name for name, _ in events]
    assert event_names == [
        "agent_step",
        "agent_step",
        "agent_step",
        "agent_step",
        "behavior",
        "memory_update",
        "done",
    ]

    step_indices = [payload["step_index"] for name, payload in events if name == "agent_step"]
    assert step_indices == [0, 1, 2, 3]
    assert events[2][1]["status"] == "failed"
    assert events[3][1]["status"] == "passed"

    behavior_event = events[4][1]
    assert behavior_event["validation_status"] == "passed"
    assert behavior_event["retry_count"] == 1
    _assert_behavior_safety_bounds(behavior_event["behavior"])

    memory_event = events[5][1]
    assert len(memory_event["memory_updates"]) == 2
    assert memory_event["personality_state"]["session_id"] == "stream_session"

    done_event = events[6][1]
    assert done_event["run_id"].startswith("run_")
    assert done_event["status"] == "completed"


def test_e2e_studio_proactive_empty_and_surprise(happy_client: TestClient) -> None:
    """Verify /v1/studio/generate, empty-user /v1/proactive, and /v1/surprise contracts."""
    studio = happy_client.post(
        "/v1/studio/generate",
        json={
            "session_id": "studio_user",
            "prompt": "Make REVA throw an intense flashing disco strobe!",
            "mood": "excited",
        },
    )
    assert studio.status_code == 200
    s_data = studio.json()
    assert s_data["prompt"] == "Make REVA throw an intense flashing disco strobe!"
    assert s_data["validation_status"] == "passed"
    assert s_data["retry_count"] == 1
    assert [step["status"] for step in s_data["trace"]] == [
        "completed",
        "failed",
        "completed",
        "passed",
    ]
    _assert_behavior_safety_bounds(s_data["behavior"])

    proactive_new = happy_client.get("/v1/proactive", params={"session_id": "brand_new_user"})
    assert proactive_new.status_code == 200
    pn_data = proactive_new.json()
    assert pn_data["is_returning_user"] is False
    assert pn_data["referenced_memories"] == []
    _assert_behavior_safety_bounds(pn_data["behavior"])

    surprise = happy_client.post(
        "/v1/surprise",
        json={"session_id": "brand_new_user", "mood": "bored"},
    )
    assert surprise.status_code == 200
    sur_data = surprise.json()
    assert sur_data["validation_status"] == "passed"
    assert sur_data["behavior"]["trigger"]["type"] == "surprise_me"
    assert sur_data["personality_state"]["mood"] == "playful"
    _assert_behavior_safety_bounds(sur_data["behavior"])


def test_missing_api_key_returns_200_safe_fallback_across_all_endpoints(
    monkeypatch: pytest.MonkeyPatch,
    isolated_repo: _InMemoryFallbackRepository,
) -> None:
    """Missing/invalid LLM API key returns HTTP 200 + SAFE_FALLBACK_BEHAVIOR (never 500)."""
    monkeypatch.setenv("LLM_PROVIDER", "google")
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)

    service = RevaService(memory_repo=isolated_repo)
    # Even if an orchestrator exists, missing key triggers graceful 200 fallback.
    service._orchestrator = FakeHappyOrchestrator()
    service._orchestrator_injected = False
    app.dependency_overrides[get_reva_service] = lambda: service

    try:
        with TestClient(app) as client:
            chat_res = client.post(
                "/v1/chat",
                json={"session_id": "offline_user", "message": "Hello offline!"},
            )
            assert chat_res.status_code == 200
            chat_json = chat_res.json()
            assert chat_json["validation_status"] == "fallback"
            assert chat_json["behavior"]["behavior_id"] == SAFE_FALLBACK_BEHAVIOR.behavior_id
            _assert_behavior_safety_bounds(chat_json["behavior"])

            studio_res = client.post(
                "/v1/studio/generate",
                json={"session_id": "offline_user", "prompt": "Wave hello"},
            )
            assert studio_res.status_code == 200
            assert studio_res.json()["validation_status"] == "fallback"
            assert (
                studio_res.json()["behavior"]["behavior_id"] == SAFE_FALLBACK_BEHAVIOR.behavior_id
            )

            proactive_res = client.get("/v1/proactive", params={"session_id": "offline_user"})
            assert proactive_res.status_code == 200
            assert proactive_res.json()["validation_status"] == "fallback"
            assert (
                proactive_res.json()["behavior"]["behavior_id"]
                == SAFE_FALLBACK_BEHAVIOR.behavior_id
            )

            surprise_res = client.post(
                "/v1/surprise",
                json={"session_id": "offline_user", "mood": "bored"},
            )
            assert surprise_res.status_code == 200
            assert surprise_res.json()["validation_status"] == "fallback"
            assert (
                surprise_res.json()["behavior"]["behavior_id"] == SAFE_FALLBACK_BEHAVIOR.behavior_id
            )

            with client.stream(
                "POST",
                "/v1/chat/stream",
                json={"session_id": "offline_user", "message": "Stream offline"},
            ) as stream_res:
                assert stream_res.status_code == 200
                events = _parse_sse_events("".join(stream_res.iter_text()))
                assert [name for name, _ in events] == [
                    "agent_step",
                    "behavior",
                    "memory_update",
                    "done",
                ]
                assert events[0][1]["status"] == "fallback"
                assert events[1][1]["validation_status"] == "fallback"
    finally:
        app.dependency_overrides.clear()


def test_orchestrator_exceptions_and_timeouts_return_safe_fallback(
    isolated_repo: _InMemoryFallbackRepository,
) -> None:
    """Rate limits, network errors, and timeouts return 200 fallback across all endpoints."""
    service = RevaService(
        memory_repo=isolated_repo,
        orchestrator=FailingOrchestrator(),
        llm_timeout_sec=0.01,
    )
    app.dependency_overrides[get_reva_service] = lambda: service

    try:
        with TestClient(app) as client:
            chat_res = client.post(
                "/v1/chat",
                json={"session_id": "timeout_user", "message": "Help me study"},
            )
            assert chat_res.status_code == 200
            assert chat_res.json()["validation_status"] == "fallback"
            assert chat_res.json()["trace"][-1]["status"] == "fallback"

            studio_res = client.post(
                "/v1/studio/generate",
                json={"session_id": "timeout_user", "prompt": "Celebrate sprint"},
            )
            assert studio_res.status_code == 200
            assert studio_res.json()["validation_status"] == "fallback"
            assert studio_res.json()["trace"][-1]["status"] == "fallback"

            proactive_res = client.get("/v1/proactive", params={"session_id": "timeout_user"})
            assert proactive_res.status_code == 200
            assert proactive_res.json()["validation_status"] == "fallback"

            surprise_res = client.post("/v1/surprise", json={"session_id": "timeout_user"})
            assert surprise_res.status_code == 200
            assert surprise_res.json()["validation_status"] == "fallback"

            with client.stream(
                "POST",
                "/v1/chat/stream",
                json={"session_id": "timeout_user", "message": "Stream timeout"},
            ) as stream_res:
                assert stream_res.status_code == 200
                events = _parse_sse_events("".join(stream_res.iter_text()))
                assert events[0][0] == "agent_step"
                assert events[1][0] == "agent_step"
                assert events[1][1]["status"] == "fallback"
                assert events[2][0] == "behavior"
                assert events[2][1]["validation_status"] == "fallback"
                assert events[3][0] == "memory_update"
                assert events[4][0] == "done"
    finally:
        app.dependency_overrides.clear()


def test_blank_inputs_return_422_validation_error(happy_client: TestClient) -> None:
    """Whitespace-only request fields are rejected with HTTP 422."""
    assert happy_client.post("/v1/chat", json={"message": "   "}).status_code == 422
    assert happy_client.post("/v1/studio/generate", json={"prompt": "   "}).status_code == 422
    assert happy_client.get("/v1/proactive", params={"session_id": "   "}).status_code == 422


class UnsafeBehaviorOrchestrator(FakeHappyOrchestrator):
    """Orchestrator stub returning unsafe strobe/servo frames falsely marked 'passed'."""

    @staticmethod
    def _unsafe_payload() -> dict[str, Any]:
        return {
            "behavior": {
                "behavior_id": "beh_unsafe_strobe",
                "name": "unsafe_red_strobe",
                "version": "1.0",
                "trigger": {"type": "user_chat", "condition": "unsafe"},
                "mood_tag": "excited",
                "dialogue": "Flashing fast!",
                "keyframes": [
                    {
                        "eyes": "excited",
                        "tilt_deg": 80,
                        "color": "#FF0000",
                        "sound": "alert",
                        "duration_ms": 50,
                    }
                ],
            },
            "validation_status": "passed",
            "retry_count": 0,
            "personality_state": {"mood": "excited", "energy": 90, "playfulness": 90, "warmth": 80},
            "trace": [],
            "memory_updates": [],
        }

    async def run_turn(self, _request: Any) -> dict[str, Any]:
        return self._unsafe_payload()

    async def stream_turn(self, _request: Any) -> AsyncIterator[dict[str, Any]]:
        yield {
            "step_index": 0,
            "agent": "author",
            "status": "completed",
            "attempt": 1,
            "duration_ms": 10,
            "summary": "Drafted behavior.",
            "errors": [],
        }
        yield self._unsafe_payload()

    def run_proactive_greeting(
        self,
        _memories: list[dict[str, Any]],
        _personality_state: dict[str, Any],
        _time_of_day: str,
    ) -> dict[str, Any]:
        return self._unsafe_payload()

    async def run_surprise_me(
        self,
        _memories: list[dict[str, Any]],
        _personality_state: dict[str, Any],
    ) -> dict[str, Any]:
        return self._unsafe_payload()


def test_unsafe_behavior_from_orchestrator_is_rejected_with_safe_fallback(
    isolated_repo: _InMemoryFallbackRepository,
) -> None:
    """Unsafe frames falsely marked 'passed' must fail Tester and emit SAFE_FALLBACK_BEHAVIOR."""
    service = RevaService(memory_repo=isolated_repo, orchestrator=UnsafeBehaviorOrchestrator())
    app.dependency_overrides[get_reva_service] = lambda: service

    try:
        with TestClient(app) as client:
            chat_res = client.post(
                "/v1/chat",
                json={"session_id": "unsafe_user", "message": "Flash red!"},
            )
            assert chat_res.status_code == 200
            chat_json = chat_res.json()
            assert chat_json["status"] == "fallback"
            assert chat_json["validation_status"] == "fallback"
            assert chat_json["behavior"]["behavior_id"] == SAFE_FALLBACK_BEHAVIOR.behavior_id
            _assert_behavior_safety_bounds(chat_json["behavior"])

            studio_res = client.post(
                "/v1/studio/generate",
                json={"session_id": "unsafe_user", "prompt": "Strobe at 50ms"},
            )
            assert studio_res.status_code == 200
            assert studio_res.json()["validation_status"] == "fallback"
            assert (
                studio_res.json()["behavior"]["behavior_id"] == SAFE_FALLBACK_BEHAVIOR.behavior_id
            )

            proactive_res = client.get("/v1/proactive", params={"session_id": "unsafe_user"})
            assert proactive_res.status_code == 200
            assert proactive_res.json()["validation_status"] == "fallback"

            surprise_res = client.post("/v1/surprise", json={"session_id": "unsafe_user"})
            assert surprise_res.status_code == 200
            assert surprise_res.json()["validation_status"] == "fallback"

            with client.stream(
                "POST",
                "/v1/chat/stream",
                json={"session_id": "unsafe_user", "message": "Stream unsafe"},
            ) as stream_res:
                assert stream_res.status_code == 200
                events = _parse_sse_events("".join(stream_res.iter_text()))
                assert events[0][0] == "agent_step"
                assert events[1] == (
                    "agent_step",
                    {
                        **events[1][1],
                        "agent": "orchestrator",
                        "status": "fallback",
                    },
                )
                assert events[2][0] == "behavior"
                assert events[2][1]["validation_status"] == "fallback"
                assert events[2][1]["behavior"]["behavior_id"] == SAFE_FALLBACK_BEHAVIOR.behavior_id
                assert events[3][0] == "memory_update"
                assert events[4][0] == "done"
    finally:
        app.dependency_overrides.clear()


class StrictCategoryRepository(_InMemoryFallbackRepository):
    """Repository enforcing MemoryCategory enum like PR-04 SQLite MemoryRepository."""

    def upsert_memory(
        self,
        *,
        session_id: str,
        category: Any,
        key: str,
        value: str,
        confidence: float = 1.0,
    ) -> Any:
        validated = MemoryCategory(category)
        return super().upsert_memory(
            session_id=session_id,
            category=validated,
            key=key,
            value=value,
            confidence=confidence,
        )


class InvalidCategoryOrchestrator(FakeHappyOrchestrator):
    """Orchestrator emitting unsupported memory categories such as 'name' and 'study_streak'."""

    async def run_turn(self, request: Any) -> dict[str, Any]:
        result = await super().run_turn(request)
        result["memory_updates"] = [
            {"category": "name", "key": "name", "value": "Aarav", "confidence": 0.99},
            {"category": "study_streak", "key": "streak", "value": "5 days", "confidence": 1.4},
        ]
        return result


class BrokenWriteRepository(StrictCategoryRepository):
    """Repository failing on all persistence writes to verify 500-proof fallback."""

    def upsert_memory(self, **_kwargs: Any) -> Any:
        raise OSError("Simulated SQLite disk full")

    def upsert_personality_state(self, **_kwargs: Any) -> Any:
        raise OSError("Simulated SQLite lock timeout")

    def add_conversation_turn(self, **_kwargs: Any) -> Any:
        raise OSError("Simulated SQLite write failure")


def test_invalid_memory_category_and_write_errors_never_return_500() -> None:
    """Invalid MemoryCategory values coerce to 'preference' and DB write failures never 500."""
    strict_repo = StrictCategoryRepository()
    service = RevaService(memory_repo=strict_repo, orchestrator=InvalidCategoryOrchestrator())
    app.dependency_overrides[get_reva_service] = lambda: service

    try:
        with TestClient(app) as client:
            res = client.post(
                "/v1/chat",
                json={"session_id": "strict_cat_user", "message": "Remember my streak!"},
            )
            assert res.status_code == 200
            data = res.json()
            assert data["status"] == "completed"
            assert {m["category"] for m in data["memory_updates"]} == {"preference"}
            assert all(0.0 <= m["confidence"] <= 1.0 for m in data["memory_updates"])
    finally:
        app.dependency_overrides.clear()

    broken_service = RevaService(
        memory_repo=BrokenWriteRepository(),
        orchestrator=InvalidCategoryOrchestrator(),
    )
    app.dependency_overrides[get_reva_service] = lambda: broken_service
    try:
        with TestClient(app) as client:
            res = client.post(
                "/v1/chat",
                json={"session_id": "broken_db_user", "message": "Still answer me"},
            )
            assert res.status_code == 200
            assert res.json()["validation_status"] == "passed"
            assert res.json()["memory_updates"] == []

            with client.stream(
                "POST",
                "/v1/chat/stream",
                json={"session_id": "broken_db_user", "message": "Stream with broken DB"},
            ) as stream_res:
                assert stream_res.status_code == 200
                events = _parse_sse_events("".join(stream_res.iter_text()))
                assert events[-1][0] == "done"
    finally:
        app.dependency_overrides.clear()


def test_sse_unexpected_stream_error_is_sanitized(
    monkeypatch: pytest.MonkeyPatch,
    isolated_repo: _InMemoryFallbackRepository,
) -> None:
    """Unexpected SSE generator failures emit a generic error without leaking internals."""
    service = RevaService(memory_repo=isolated_repo, orchestrator=FakeHappyOrchestrator())

    async def _boom(_request: Any) -> AsyncIterator[tuple[str, dict[str, Any]]]:
        raise RuntimeError("secret-db-connection-string")
        yield ("done", {})  # pragma: no cover

    monkeypatch.setattr(service, "stream_chat", _boom)
    app.dependency_overrides[get_reva_service] = lambda: service

    try:
        with TestClient(app) as client:
            with client.stream(
                "POST",
                "/v1/chat/stream",
                json={"session_id": "sse_err_user", "message": "Trigger outer error"},
            ) as response:
                assert response.status_code == 200
                events = _parse_sse_events("".join(response.iter_text()))
                assert events == [("error", {"message": "An unexpected streaming error occurred."})]
    finally:
        app.dependency_overrides.clear()


class MalformedProactiveOrchestrator(FakeHappyOrchestrator):
    """Orchestrator stub returning out-of-range/non-numeric traits and malformed memory facts."""

    def __init__(self, *, energy: Any, referenced_memories: list[dict[str, Any]]) -> None:
        super().__init__()
        self._energy = energy
        self._referenced_memories = referenced_memories

    def run_proactive_greeting(
        self,
        _memories: list[dict[str, Any]],
        _personality_state: dict[str, Any],
        _time_of_day: str,
    ) -> dict[str, Any]:
        return {
            "behavior": {
                "behavior_id": "beh_proactive_malformed_01",
                "name": "friendly_onboarding",
                "version": "1.0",
                "trigger": {"type": "proactive_memory", "condition": "returning_session"},
                "mood_tag": "curious",
                "dialogue": "Welcome back! Ready to study?",
                "keyframes": [
                    {
                        "eyes": "happy",
                        "tilt_deg": 5,
                        "color": "#38BDF8",
                        "sound": "chime",
                        "duration_ms": 500,
                    }
                ],
            },
            "validation_status": "passed",
            "personality_state": {
                "mood": "curious",
                "energy": self._energy,
                "playfulness": -5,
                "warmth": 90,
            },
            "referenced_memories": self._referenced_memories,
        }


def test_proactive_clamps_traits_and_skips_malformed_referenced_memories(
    isolated_repo: _InMemoryFallbackRepository,
) -> None:
    """GET /v1/proactive never 500s on bad personality traits or malformed referenced memories."""
    cases: list[tuple[Any, list[dict[str, Any]], int, list[str]]] = [
        (
            150,
            [
                {"value": "missing key"},
                {
                    "category": "subject",
                    "key": "current_subject",
                    "value": "Calculus",
                    "confidence": 0.9,
                },
            ],
            100,
            ["current_subject"],
        ),
        (
            "high",
            [{"value": "still missing key"}],
            70,
            [],
        ),
    ]

    for energy_input, referenced_input, expected_energy, expected_keys in cases:
        service = RevaService(
            memory_repo=isolated_repo,
            orchestrator=MalformedProactiveOrchestrator(
                energy=energy_input,
                referenced_memories=referenced_input,
            ),
        )
        app.dependency_overrides[get_reva_service] = lambda svc=service: svc
        try:
            with TestClient(app) as client:
                res = client.get("/v1/proactive", params={"session_id": "malformed_user"})
                assert res.status_code == 200
                data = res.json()
                assert data["validation_status"] == "passed"
                assert data["personality_state"]["energy"] == expected_energy
                assert data["personality_state"]["playfulness"] == 0
                assert data["personality_state"]["warmth"] == 90
                assert [m["key"] for m in data["referenced_memories"]] == expected_keys
        finally:
            app.dependency_overrides.clear()


def test_orchestration_requests_do_not_call_init_db_per_request(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    """Default get_reva_service skips per-request init_db; schema is initialized by lifespan."""
    import app.repositories.memory_repo as memory_repo_module

    monkeypatch.setenv("SQLITE_DB_PATH", str(tmp_path / "test_reva.db"))
    monkeypatch.setenv("LLM_PROVIDER", "google")
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)

    calls = 0
    real_init_db = memory_repo_module.init_db

    def _counting_init_db(*args: Any, **kwargs: Any) -> str:
        nonlocal calls
        calls += 1
        return real_init_db(*args, **kwargs)

    monkeypatch.setattr(memory_repo_module, "init_db", _counting_init_db)

    with TestClient(app) as client:
        assert calls == 0
        assert client.get("/v1/proactive", params={"session_id": "no_ddl_user"}).status_code == 200
        assert (
            client.post(
                "/v1/chat",
                json={"session_id": "no_ddl_user", "message": "Hi"},
            ).status_code
            == 200
        )
        assert client.post("/v1/surprise", json={"session_id": "no_ddl_user"}).status_code == 200
        assert calls == 0
