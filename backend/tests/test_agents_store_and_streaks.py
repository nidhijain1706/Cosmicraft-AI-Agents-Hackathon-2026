"""Tests for Issue #42 (PR-23): Store celebrations, coin nudges, and Streak companion reactions."""

from __future__ import annotations

import ast
import json
import sys
from pathlib import Path
from typing import Any

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from agents.src.llm_client import LLMClient, LLMConfig  # noqa: E402
from agents.src.orchestrator import (  # noqa: E402
    run_proactive_greeting,
    run_store_reaction,
    run_streak_reaction,
    run_turn,
    stream_turn,
)
from agents.src.schemas import (  # noqa: E402
    AgentTraceStep,
    MemoryFact,
    OrchestratorResponse,
    PersonalityState,
    TriggerType,
)
from agents.src.tester_agent import TesterAgent  # noqa: E402


def _mock_client(responder: Any | None = None) -> LLMClient:
    return LLMClient(
        config=LLMConfig(provider="mock", model="mock-rebot-v1", api_key="mock-key"),
        mock_responder=responder,
    )


def test_rewards_prompt_exists_and_injected_into_author_prompts(monkeypatch: Any) -> None:
    """Reward prompt appends automatically and live user_prompt receives store/streak events."""
    rewards_path = REPO_ROOT / "agents" / "prompts" / "rewards_companion.md"
    assert rewards_path.exists()
    assert rewards_path.read_text(encoding="utf-8").strip()

    captured: list[tuple[str, dict[str, Any]]] = []
    client = _mock_client()
    original_generate = client.generate_json

    def spy_generate_json(
        system_prompt: str,
        user_prompt: str,
        task: str = "author",
        context: dict[str, Any] | None = None,
        fallback_on_error: bool = True,
    ) -> dict[str, Any]:
        captured.append((system_prompt, json.loads(user_prompt)))
        return original_generate(
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            task=task,
            context=context,
            fallback_on_error=fallback_on_error,
        )

    monkeypatch.setattr(client, "generate_json", spy_generate_json)

    res = run_store_reaction(
        {
            "kind": "purchase",
            "item_name": "Star Helmet",
            "slot": "head",
            "price": 120,
            "coins": 20,
        },
        memories=[MemoryFact(category="profile", key="name", value="Aarav")],
        llm_client=client,
    )
    assert res.validation_status == "passed"
    assert len(captured) == 1
    sys_prompt, payload = captured[0]
    assert "REBOT Store & Streak Rewards Companion Rules" in sys_prompt
    assert payload["store_event"]["item_name"] == "Star Helmet"
    assert payload["store_event"]["coins_needed"] == 100


def test_run_store_reaction_all_kinds_and_tester_validation() -> None:
    """run_store_reaction handles purchase, too_expensive_nudge, and equip safely."""
    client = _mock_client()
    tester = TesterAgent()
    memories = [MemoryFact(category="profile", key="name", value="Aarav")]
    state = PersonalityState(session_id="s_store")

    buy_res = run_store_reaction(
        {"kind": "purchase", "item_name": "Star Helmet", "slot": "head", "price": 120, "coins": 40},
        memories=memories,
        personality_state=state,
        llm_client=client,
    )
    assert buy_res.validation_status == "passed"
    assert buy_res.memory_updates == []
    assert tester.validate(buy_res.behavior).passed is True
    assert "star helmet" in buy_res.behavior.dialogue.lower()
    assert "love" in buy_res.behavior.dialogue.lower()

    nudge_res = run_store_reaction(
        {"kind": "too_expensive_nudge", "item_name": "Star Visor", "price": 50, "coins": 30},
        memories=memories,
        personality_state=state,
        llm_client=client,
    )
    assert nudge_res.validation_status == "passed"
    assert tester.validate(nudge_res.behavior).passed is True
    assert "20" in nudge_res.behavior.dialogue
    assert "star visor" in nudge_res.behavior.dialogue.lower()

    equip_res = run_store_reaction(
        {"kind": "equip", "item_name": "Study Jetpack", "slot": "back"},
        memories=memories,
        personality_state=state,
        llm_client=client,
    )
    assert equip_res.validation_status == "passed"
    assert tester.validate(equip_res.behavior).passed is True
    assert "study jetpack" in equip_res.behavior.dialogue.lower()


def test_run_streak_reaction_all_kinds_and_retry_repair() -> None:
    """run_streak_reaction covers all 5 streak kinds and repairs unsafe drafts via Tester."""
    client = _mock_client()
    tester = TesterAgent()
    memories = [MemoryFact(category="profile", key="name", value="Aarav")]

    progress = run_streak_reaction(
        {
            "kind": "daily_progress",
            "current_streak": 4,
            "today_minutes": 42,
            "daily_goal_minutes": 60,
            "coins_earned": 20,
        },
        memories=memories,
        llm_client=client,
    )
    assert progress.validation_status == "passed"
    assert progress.behavior.trigger.type == TriggerType.FOCUS_TIMER
    assert tester.validate(progress.behavior).passed is True
    assert "42 of 60" in progress.behavior.dialogue
    assert "18" in progress.behavior.dialogue
    assert "+20 coins" in progress.behavior.dialogue

    goal_done = run_streak_reaction(
        {
            "kind": "goal_completed",
            "current_streak": 6,
            "today_minutes": 60,
            "daily_goal_minutes": 60,
            "coins_earned": 20,
            "next_milestone_days": 7,
        },
        memories=memories,
        llm_client=client,
    )
    assert goal_done.validation_status == "passed"
    assert tester.validate(goal_done.behavior).passed is True
    assert "one more day" in goal_done.behavior.dialogue.lower()

    milestone = run_streak_reaction(
        {
            "kind": "milestone_reached",
            "current_streak": 7,
            "milestone_days": 7,
            "milestone_bonus": 120,
            "freeze_earned": 1,
        },
        memories=memories,
        llm_client=client,
    )
    assert milestone.validation_status == "passed"
    assert tester.validate(milestone.behavior).passed is True
    assert "day 7" in milestone.behavior.dialogue.lower()
    assert "120" in milestone.behavior.dialogue
    assert "streak freeze" in milestone.behavior.dialogue.lower()

    comeback = run_streak_reaction(
        {"kind": "streak_comeback", "current_streak": 1, "comeback_bonus": 15},
        memories=memories,
        llm_client=client,
    )
    assert comeback.validation_status == "passed"
    assert comeback.behavior.trigger.type == TriggerType.PROACTIVE_MEMORY
    assert tester.validate(comeback.behavior).passed is True
    assert "no worries" in comeback.behavior.dialogue.lower()
    assert "15" in comeback.behavior.dialogue

    rest = run_streak_reaction(
        {"kind": "rest_day", "current_streak": 5},
        memories=memories,
        llm_client=client,
    )
    assert rest.validation_status == "passed"
    assert tester.validate(rest.behavior).passed is True
    assert "protected" in rest.behavior.dialogue.lower()

    # Verify Tester retry loop repairs an unsafe first draft for a reaction too.
    def bad_once_responder(
        _task: str,
        _sys: str,
        _usr: str,
        context: dict[str, Any],
    ) -> dict[str, Any]:
        if not context.get("tester_feedback"):
            return {
                "behavior_id": "beh_bad_streak",
                "name": "unsafe_flash",
                "version": "1.0",
                "trigger": {"type": "focus_timer", "condition": "bad"},
                "mood_tag": "excited",
                "dialogue": "Day 7!",
                "keyframes": [
                    {
                        "eyes": "excited",
                        "tilt_deg": 45,
                        "color": "#F59E0B",
                        "sound": "fanfare",
                        "duration_ms": 50,
                    }
                ],
            }
        return {
            "behavior_id": "beh_good_streak",
            "name": "safe_milestone",
            "version": "1.0",
            "trigger": {"type": "focus_timer", "condition": "fixed"},
            "mood_tag": "excited",
            "dialogue": "Day 7 milestone unlocked smoothly!",
            "keyframes": [
                {
                    "eyes": "excited",
                    "tilt_deg": -8,
                    "color": "#F59E0B",
                    "sound": "fanfare",
                    "duration_ms": 500,
                },
                {
                    "eyes": "happy",
                    "tilt_deg": 0,
                    "color": "#34D399",
                    "sound": "none",
                    "duration_ms": 500,
                },
            ],
        }

    repaired = run_streak_reaction(
        {"kind": "milestone_reached", "milestone_days": 7, "milestone_bonus": 120},
        llm_client=_mock_client(responder=bad_once_responder),
    )
    assert repaired.validation_status == "passed"
    assert repaired.retry_count == 1
    assert tester.validate(repaired.behavior).passed is True


@pytest.mark.anyio
async def test_proactive_and_chat_turns_accept_optional_store_and_streak_context() -> None:
    """run_proactive_greeting, run_turn, and stream_turn leverage store/streak context cleanly."""
    client = _mock_client()
    tester = TesterAgent()
    memories = [
        MemoryFact(category="profile", key="name", value="Aarav"),
        MemoryFact(category="subject", key="current_subject", value="Linear Algebra"),
    ]
    store_ctx = {
        "coins": 90,
        "worn_items": [{"slot": "head", "item_id": "helm_star", "name": "Star Helmet"}],
        "nearest_item": {"id": "back_study_jetpack", "name": "Study Jetpack", "coins_needed": 110},
    }
    streak_ctx = {
        "current_streak": 6,
        "today_minutes": 42,
        "daily_goal_minutes": 60,
        "next_milestone": {"days": 7, "bonus_coins": 120, "days_remaining": 1},
    }

    greeting = run_proactive_greeting(
        memories=memories,
        personality_state=PersonalityState(session_id="s_ctx"),
        time_of_day="evening",
        llm_client=client,
        store_context=store_ctx,
        streak_context=streak_ctx,
    )
    assert greeting.validation_status == "passed"
    assert tester.validate(greeting.behavior).passed is True
    assert "day 6 streak" in greeting.behavior.dialogue.lower()
    assert "star helmet" in greeting.behavior.dialogue.lower()
    assert "study jetpack" in greeting.behavior.dialogue.lower()

    chat_res = run_turn(
        {
            "session_id": "s_ctx",
            "message": "Explain eigenvectors step by step!",
            "memories": memories,
            "context": {
                "study_mode": "socratic",
                "streak_context": streak_ctx,
                "store_context": store_ctx,
            },
        },
        llm_client=client,
    )
    assert chat_res.validation_status == "passed"
    assert tester.validate(chat_res.behavior).passed is True
    assert "day 6 streak" in chat_res.behavior.dialogue.lower()
    assert chat_res.behavior.dialogue.strip().endswith("?")

    events = [
        item
        async for item in stream_turn(
            {
                "session_id": "s_ctx_stream",
                "message": "Ready for my evening sprint!",
                "memories": memories,
            },
            llm_client=client,
            streak_context=streak_ctx,
            store_context=store_ctx,
        )
    ]
    assert any(isinstance(e, AgentTraceStep) for e in events)
    final = events[-1]
    assert isinstance(final, OrchestratorResponse)
    assert final.validation_status == "passed"
    assert tester.validate(final.behavior).passed is True
    assert "day 6 streak" in final.behavior.dialogue.lower()


def test_agents_src_has_zero_fastapi_http_or_sqlite_imports() -> None:
    """Confirm agents/src/ stays pure Python without web framework, httpx/requests, or sqlite3."""
    forbidden = {"fastapi", "starlette", "uvicorn", "httpx", "requests", "sqlite3", "app"}
    agents_src = REPO_ROOT / "agents" / "src"
    for py_file in agents_src.glob("*.py"):
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    assert alias.name.split(".")[0] not in forbidden, (
                        f"Forbidden import {alias.name} in {py_file.name}"
                    )
            elif isinstance(node, ast.ImportFrom) and node.module:
                assert node.module.split(".")[0] not in forbidden, (
                    f"Forbidden import {node.module} in {py_file.name}"
                )
