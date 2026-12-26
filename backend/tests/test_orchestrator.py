"""Unit and E2E tests for PR-06: multi-agent Orchestrator and Backend integration."""

from __future__ import annotations

import asyncio
import json
import sys
import time
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from agents.src.llm_client import LLMClient, LLMConfig  # noqa: E402
from agents.src.orchestrator import (  # noqa: E402
    MAX_RETRIES,
    run_proactive_greeting,
    run_surprise_me,
    run_turn,
    stream_turn,
)
from agents.src.schemas import (  # noqa: E402
    SAFE_FALLBACK_BEHAVIOR,
    AgentTraceStep,
    MemoryFact,
    OrchestratorResponse,
    PersonalityState,
    TriggerType,
)
from agents.src.tester_agent import TesterAgent  # noqa: E402

from app.main import app  # noqa: E402
from app.routers.chat import get_rebot_service  # noqa: E402
from app.services.rebot_service import RebotService, _InMemoryFallbackRepository  # noqa: E402


def _mock_client(responder: Any | None = None) -> LLMClient:
    return LLMClient(
        config=LLMConfig(provider="mock", model="mock-v1", api_key="mock-key"),
        mock_responder=responder,
    )


def test_orchestrator_happy_path_zero_retries() -> None:
    """Happy path succeeds on first attempt with 0 retries and complete trace."""
    client = _mock_client()
    response = run_turn(
        {
            "session_id": "s_happy",
            "message": "Hi, I'm Aarav. I'm studying Linear Algebra tonight!",
            "mood": "curious",
            "context": {"time_of_day": "evening"},
            "memories": [],
            "personality_state": {"session_id": "s_happy", "mood": "curious"},
        },
        llm_client=client,
    )

    assert response.validation_status == "passed"
    assert response.retry_count == 0
    assert TesterAgent().validate(response.behavior).passed is True
    assert [step.agent for step in response.trace] == [
        "memory",
        "personality",
        "author",
        "tester",
        "memory",
    ]
    assert [step.step_index for step in response.trace] == [0, 1, 2, 3, 4]
    assert response.trace[3].status == "passed"
    assert any(m.key == "name" and m.value == "Aarav" for m in response.memory_updates)


def test_orchestrator_author_fails_once_then_fixes_on_retry_1() -> None:
    """Author fails Tester once, receives feedback, and repairs on retry 1."""
    calls: list[dict[str, Any]] = []

    def _fail_once(
        task: str,
        _sys: str,
        _usr: str,
        context: dict[str, Any],
    ) -> dict[str, Any]:
        if task == "memory_extract":
            return {"upserts": []}
        calls.append(context)
        if not context.get("tester_feedback"):
            return {
                "behavior_id": "beh_bad_1",
                "name": "unsafe_strobe",
                "version": "1.0",
                "trigger": {"type": "user_chat", "condition": "test"},
                "mood_tag": "excited",
                "dialogue": "Hold on!",
                "keyframes": [
                    {
                        "eyes": "excited",
                        "tilt_deg": 40,
                        "color": "#FF0000",
                        "sound": "fanfare",
                        "duration_ms": 100,
                    }
                ],
            }
        return {
            "behavior_id": "beh_fixed_1",
            "name": "safe_smile",
            "version": "1.0",
            "trigger": {"type": "user_chat", "condition": "retry_1"},
            "mood_tag": "curious",
            "dialogue": "All fixed and smooth!",
            "keyframes": [
                {
                    "eyes": "happy",
                    "tilt_deg": 10,
                    "color": "#38BDF8",
                    "sound": "chime",
                    "duration_ms": 500,
                }
            ],
        }

    response = run_turn(
        {"session_id": "s_retry", "message": "Celebrate!", "mood": "excited"},
        llm_client=_mock_client(_fail_once),
    )

    assert len(calls) == 2
    assert calls[1]["tester_feedback"]
    assert response.validation_status == "passed"
    assert response.retry_count == 1
    assert response.behavior.behavior_id == "beh_fixed_1"
    tester_steps = [s for s in response.trace if s.agent == "tester"]
    assert [s.status for s in tester_steps] == ["failed", "passed"]
    assert len(tester_steps[0].errors) >= 2


def test_orchestrator_consecutive_failures_emit_safe_fallback() -> None:
    """After MAX_RETRIES failures, loop stops and emits SAFE_FALLBACK_BEHAVIOR."""
    author_calls = 0

    def _always_bad(
        task: str,
        _sys: str,
        _usr: str,
        _context: dict[str, Any],
    ) -> dict[str, Any]:
        nonlocal author_calls
        if task == "memory_extract":
            return {"upserts": []}
        author_calls += 1
        return {
            "behavior_id": "beh_always_bad",
            "name": "broken",
            "version": "1.0",
            "trigger": {"type": "user_chat", "condition": "test"},
            "mood_tag": "excited",
            "dialogue": "Broken!",
            "keyframes": [
                {
                    "eyes": "dizzy",
                    "tilt_deg": 60,
                    "color": "not_hex",
                    "sound": "alert",
                    "duration_ms": 80,
                }
            ],
        }

    response = run_turn(
        {"session_id": "s_fail", "message": "Do a crazy spin"},
        llm_client=_mock_client(_always_bad),
    )

    assert MAX_RETRIES == 3
    assert author_calls == MAX_RETRIES + 1
    assert response.validation_status == "fallback"
    assert response.retry_count == MAX_RETRIES
    assert response.behavior.behavior_id == SAFE_FALLBACK_BEHAVIOR.behavior_id
    assert any(step.status == "fallback" for step in response.trace)


def test_orchestrator_schema_draft_error_and_provider_unavailable(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Invalid enum schema triggers AuthorDraftError retry; timeout falls back at once."""

    def _bad_enum_then_good(
        task: str,
        _sys: str,
        _usr: str,
        context: dict[str, Any],
    ) -> dict[str, Any]:
        if task == "memory_extract":
            return {"upserts": []}
        if not context.get("tester_feedback"):
            return {
                "behavior_id": "beh_bad_enum",
                "name": "bad_enum",
                "version": "1.0",
                "trigger": {"type": "user_chat", "condition": "test"},
                "mood_tag": "curious",
                "dialogue": "Oops",
                "keyframes": [
                    {
                        "eyes": "angry",
                        "tilt_deg": 0,
                        "color": "#38BDF8",
                        "sound": "none",
                        "duration_ms": 450,
                    }
                ],
            }
        return SAFE_FALLBACK_BEHAVIOR.model_dump(mode="json")

    schema_res = run_turn(
        {"session_id": "s_schema", "message": "Hi"},
        llm_client=_mock_client(_bad_enum_then_good),
    )
    assert schema_res.validation_status == "passed"
    assert schema_res.retry_count == 1

    timeout_client = LLMClient(
        config=LLMConfig(provider="openai", model="gpt-4o-mini", api_key="fake-key")
    )

    def _raise_timeout(*_args: Any, **_kwargs: Any) -> str:
        raise TimeoutError("timed out")

    monkeypatch.setattr(timeout_client, "_call_provider", _raise_timeout)
    fb_res = run_turn(
        {"session_id": "s_timeout", "message": "Help me"},
        llm_client=timeout_client,
    )
    assert fb_res.validation_status == "fallback"
    assert fb_res.retry_count == 0
    assert fb_res.behavior.behavior_id == SAFE_FALLBACK_BEHAVIOR.behavior_id


def test_orchestrator_stream_turn_emits_trace_then_response() -> None:
    """stream_turn yields AgentTraceStep items in real time and ends with OrchestratorResponse."""

    async def _collect() -> list[AgentTraceStep | OrchestratorResponse]:
        items: list[AgentTraceStep | OrchestratorResponse] = []
        async for item in stream_turn(
            {"session_id": "s_stream", "message": "I'm bored!", "mood": "bored"},
            llm_client=_mock_client(),
        ):
            items.append(item)
        return items

    streamed = asyncio.run(_collect())
    assert len(streamed) >= 5
    steps = streamed[:-1]
    final = streamed[-1]
    assert all(isinstance(s, AgentTraceStep) for s in steps)
    assert isinstance(final, OrchestratorResponse)
    assert final.validation_status == "passed"
    assert final.trace == steps


def test_orchestrator_proactive_greeting_empty_vs_returning() -> None:
    """Proactive greeting adapts between brand-new onboarding and returning memory recall."""
    client = _mock_client()

    empty_res = run_proactive_greeting(
        memories=[],
        personality_state=PersonalityState(session_id="new_user"),
        time_of_day="morning",
        llm_client=client,
    )
    assert empty_res.validation_status == "passed"
    assert empty_res.behavior.trigger.type == TriggerType.PROACTIVE_MEMORY
    assert "REBOT" in empty_res.behavior.dialogue

    returning_memories = [
        MemoryFact(session_id="ret_user", category="profile", key="name", value="Aarav"),
        MemoryFact(
            session_id="ret_user",
            category="game_result",
            key="last_simon_says",
            value="Student won (score 5)",
        ),
        MemoryFact(
            session_id="ret_user",
            category="subject",
            key="current_subject",
            value="Linear Algebra",
        ),
    ]
    returning_res = run_proactive_greeting(
        memories=returning_memories,
        personality_state={"session_id": "ret_user", "mood": "curious"},
        time_of_day="evening",
        llm_client=client,
    )
    assert returning_res.validation_status == "passed"
    assert "Aarav" in returning_res.behavior.dialogue
    assert "Simon Says" in returning_res.behavior.dialogue
    assert TesterAgent().validate(returning_res.behavior).passed is True


def test_orchestrator_surprise_me_pipeline() -> None:
    """run_surprise_me invokes the validated pipeline with trigger_type='surprise_me'."""
    res = run_surprise_me(
        memories=[MemoryFact(category="profile", key="name", value="Aarav")],
        personality_state=PersonalityState(session_id="s_surp"),
        llm_client=_mock_client(),
    )
    assert res.validation_status == "passed"
    assert res.behavior.trigger.type == TriggerType.SURPRISE_ME
    assert res.personality_state.mood == "playful"
    assert TesterAgent().validate(res.behavior).passed is True


def test_e2e_backend_fastapi_uses_real_orchestrator(monkeypatch: pytest.MonkeyPatch) -> None:
    """E2E check: RebotService loads real agents.src.orchestrator across REST & SSE routes."""
    monkeypatch.setenv("LLM_PROVIDER", "mock")
    repo = _InMemoryFallbackRepository()
    service = RebotService(memory_repo=repo)
    app.dependency_overrides[get_rebot_service] = lambda: service

    try:
        with TestClient(app) as client:
            chat = client.post(
                "/v1/chat",
                json={
                    "session_id": "e2e_real",
                    "message": "Hi, I'm Aarav. I'm studying Linear Algebra tonight!",
                    "mood": "tired",
                },
            )
            assert chat.status_code == 200
            c_json = chat.json()
            assert c_json["validation_status"] == "passed"
            assert any(
                m["key"] == "name" and m["value"] == "Aarav" for m in c_json["memory_updates"]
            )

            with client.stream(
                "POST",
                "/v1/chat/stream",
                json={"session_id": "e2e_real", "message": "Give me a tip"},
            ) as sse:
                assert sse.status_code == 200
                text = "".join(sse.iter_text())
                assert "event: agent_step" in text
                assert "event: behavior" in text
                assert "event: done" in text

            proactive = client.get("/v1/proactive", params={"session_id": "e2e_real"})
            assert proactive.status_code == 200
            assert proactive.json()["is_returning_user"] is True
            assert proactive.json()["validation_status"] == "passed"
            assert "Aarav" in proactive.json()["dialogue"]

            surprise = client.post("/v1/surprise", json={"session_id": "e2e_real"})
            assert surprise.status_code == 200
            assert surprise.json()["validation_status"] == "passed"
            assert surprise.json()["behavior"]["trigger"]["type"] == "surprise_me"
    finally:
        app.dependency_overrides.clear()


def test_orchestrator_forwards_trimmed_recent_turns_to_author() -> None:
    """Only the last 6 valid user/assistant turns (trimmed to 500 chars) reach Author."""
    captured_prompts: list[dict[str, Any]] = []

    def _capture_author(
        task: str,
        _sys: str,
        user_prompt: str,
        _context: dict[str, Any],
    ) -> dict[str, Any]:
        if task == "memory_extract":
            return {"upserts": []}
        captured_prompts.append(json.loads(user_prompt))
        return SAFE_FALLBACK_BEHAVIOR.model_dump(mode="json")

    history = [
        {"role": "system", "content": "ignore system entry"},
        {"role": "user", "content": "   "},
        *[
            {"role": "user" if i % 2 == 0 else "assistant", "content": f"turn-{i}"}
            for i in range(10)
        ],
        {"role": "user", "content": "x" * 700},
    ]

    res_with_history = run_turn(
        {
            "session_id": "s_hist",
            "message": "Explain that again more simply",
            "recent_turns": history,
        },
        llm_client=_mock_client(_capture_author),
    )
    assert res_with_history.validation_status == "passed"
    sent_turns = captured_prompts[0]["recent_turns"]
    assert len(sent_turns) == 6
    assert [t["content"] for t in sent_turns[:-1]] == [f"turn-{i}" for i in range(5, 10)]
    assert len(sent_turns[-1]["content"]) == 500

    res_no_history = run_turn(
        {"session_id": "s_no_hist", "message": "Hello"},
        llm_client=_mock_client(_capture_author),
    )
    assert res_no_history.validation_status == "passed"
    assert "recent_turns" not in captured_prompts[1]


def test_orchestrator_deadline_budget_and_timeout_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """Pipeline stops retrying once deadline_sec elapses and LLM_TIMEOUT_SEC configures timeout."""
    monkeypatch.setenv("LLM_PROVIDER", "mock")
    assert LLMConfig.from_env().timeout_sec == 8.0
    monkeypatch.setenv("LLM_TIMEOUT_SEC", "5.5")
    assert LLMConfig.from_env().timeout_sec == 5.5

    author_calls = 0

    def _slow_bad_draft(
        task: str,
        _sys: str,
        _usr: str,
        _ctx: dict[str, Any],
    ) -> dict[str, Any]:
        nonlocal author_calls
        if task == "memory_extract":
            return {"upserts": []}
        author_calls += 1
        time.sleep(0.02)
        return {
            "behavior_id": "beh_slow_bad",
            "name": "slow_bad",
            "version": "1.0",
            "trigger": {"type": "user_chat", "condition": "test"},
            "mood_tag": "excited",
            "dialogue": "Too slow!",
            "keyframes": [
                {
                    "eyes": "dizzy",
                    "tilt_deg": 50,
                    "color": "#FF0000",
                    "sound": "alert",
                    "duration_ms": 100,
                }
            ],
        }

    res = run_turn(
        {"session_id": "s_deadline", "message": "Explain recursion"},
        llm_client=_mock_client(_slow_bad_draft),
        deadline_sec=0.01,
    )
    assert author_calls == 1
    assert res.validation_status == "fallback"
    assert res.behavior.behavior_id == SAFE_FALLBACK_BEHAVIOR.behavior_id
