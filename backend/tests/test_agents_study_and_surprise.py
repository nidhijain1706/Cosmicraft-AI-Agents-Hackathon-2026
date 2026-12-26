"""Tests for Issue #30 (PR-16): Socratic Study Mode, weak_topic recall, and Surprise Me pool."""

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

from agents.src.author_agent import AuthorAgent, draft_behavior  # noqa: E402
from agents.src.llm_client import LLMClient, LLMConfig  # noqa: E402
from agents.src.memory_agent import extract_memories, select_relevant_memories  # noqa: E402
from agents.src.orchestrator import (  # noqa: E402
    run_proactive_greeting,
    run_surprise_me,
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


def _mock_client() -> LLMClient:
    return LLMClient(config=LLMConfig(provider="mock", model="mock-rebot-v1", api_key="mock-key"))


def test_study_tutor_prompt_exists_and_author_injects_in_socratic_mode(
    monkeypatch: Any,
) -> None:
    """Socratic study_mode appends study_tutor.md and produces check-in prompt passing Tester."""
    tutor_path = REPO_ROOT / "agents" / "prompts" / "study_tutor.md"
    assert tutor_path.exists()
    assert tutor_path.read_text(encoding="utf-8").strip()

    captured_prompts: list[str] = []
    client = _mock_client()
    original_generate = client.generate_json

    def spy_generate_json(
        system_prompt: str,
        user_prompt: str,
        task: str = "author",
        context: dict[str, Any] | None = None,
        fallback_on_error: bool = True,
    ) -> dict[str, Any]:
        captured_prompts.append(system_prompt)
        return original_generate(
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            task=task,
            context=context,
            fallback_on_error=fallback_on_error,
        )

    monkeypatch.setattr(client, "generate_json", spy_generate_json)

    memories = [
        MemoryFact(category="profile", key="name", value="Aarav"),
        MemoryFact(category="profile", key="grade", value="college freshman"),
        MemoryFact(category="profile", key="explanation_style", value="visual analogies"),
        MemoryFact(category="subject", key="weak_topic", value="Eigenvalues"),
    ]
    res = run_turn(
        {
            "session_id": "s_study",
            "message": "I still don't get eigenvalues.",
            "mood": "curious",
            "memories": memories,
            "context": {"study_mode": "socratic"},
        },
        llm_client=client,
    )

    assert res.validation_status == "passed"
    assert TesterAgent().validate(res.behavior).passed is True
    assert any("REBOT Socratic Study Tutor Mode" in prompt for prompt in captured_prompts)
    assert "?" in res.behavior.dialogue
    assert "Eigenvalues" in res.behavior.dialogue
    assert "college freshman" in res.behavior.dialogue

    # Explicit concise mode omits study_tutor.md and keeps casual replies concise.
    captured_prompts.clear()
    casual = AuthorAgent(llm_client=client).draft(
        intent="Just checking in before class!",
        personality=PersonalityState(session_id="s_casual"),
        memories=[MemoryFact(category="profile", key="name", value="Aarav")],
        study_mode="concise",
    )
    assert TesterAgent().validate(casual).passed is True
    assert all("REBOT Socratic Study Tutor Mode" not in prompt for prompt in captured_prompts)
    assert len(casual.dialogue.splitlines()) <= 2

    # Direct draft_behavior helper accepts study_mode='socratic' cleanly too.
    direct = draft_behavior(
        intent="How does binary search work?",
        personality=PersonalityState(session_id="s_direct"),
        memories=memories,
        llm_client=client,
        study_mode="socratic",
    )
    assert TesterAgent().validate(direct).passed is True
    assert "?" in direct.dialogue


@pytest.mark.anyio
async def test_study_mode_edge_cases_and_stream_turn(monkeypatch: Any) -> None:
    """Verify unknown study_mode fallback, word-boundary intent, and async stream_turn."""
    captured_prompts: list[str] = []
    client = _mock_client()
    original_generate = client.generate_json

    def spy_generate_json(
        system_prompt: str,
        user_prompt: str,
        task: str = "author",
        context: dict[str, Any] | None = None,
        fallback_on_error: bool = True,
    ) -> dict[str, Any]:
        captured_prompts.append(system_prompt)
        return original_generate(
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            task=task,
            context=context,
            fallback_on_error=fallback_on_error,
        )

    monkeypatch.setattr(client, "generate_json", spy_generate_json)

    # Unknown non-empty study_mode safely falls back to concise even on study-like phrasing.
    unknown_res = run_turn(
        {
            "session_id": "s_unknown",
            "message": "Explain recursion please!",
            "context": {"study_mode": "unknown_mode"},
        },
        llm_client=client,
    )
    assert unknown_res.validation_status == "passed"
    assert unknown_res.behavior.behavior_id != "beh_mock_socratic_01"
    assert all("REBOT Socratic Study Tutor Mode" not in prompt for prompt in captured_prompts)

    # Substring 'solved' must not trigger Socratic mode when study_mode is omitted.
    captured_prompts.clear()
    solved_res = run_turn(
        {
            "session_id": "s_solved",
            "message": "Yay! I finally solved that recursion problem on my own!",
        },
        llm_client=client,
    )
    assert solved_res.validation_status == "passed"
    assert solved_res.behavior.behavior_id != "beh_mock_socratic_01"
    assert all("REBOT Socratic Study Tutor Mode" not in prompt for prompt in captured_prompts)

    # Async stream_turn honors study_mode='socratic'.
    captured_prompts.clear()
    events = [
        item
        async for item in stream_turn(
            {
                "session_id": "s_stream_study",
                "message": "Help me review derivatives",
                "context": {"study_mode": "socratic"},
            },
            llm_client=client,
        )
    ]
    assert any(isinstance(e, AgentTraceStep) for e in events)
    final = events[-1]
    assert isinstance(final, OrchestratorResponse)
    assert final.validation_status == "passed"
    assert final.behavior.behavior_id == "beh_mock_socratic_01"
    assert any("REBOT Socratic Study Tutor Mode" in prompt for prompt in captured_prompts)


def test_weak_topic_extraction_prioritization_and_proactive_quiz_offer() -> None:
    """Struggling turns extract weak_topic, selection boosts weak_topic/goal, greeting quizzes."""
    client = _mock_client()

    upserts_1 = extract_memories(
        user_msg="I'm stuck on integration by parts tonight.",
        assistant_msg="Let's break it into u and dv!",
        existing_memories=[],
        llm_client=client,
        session_id="s_weak",
    )
    assert any(
        m.category == "subject" and m.key == "weak_topic" and "integration by parts" in m.value
        for m in upserts_1
    )

    upserts_2 = extract_memories(
        user_msg="I still don't get eigenvalues!",
        assistant_msg="Let's visualize stretching vectors!",
        existing_memories=[],
        llm_client=client,
        session_id="s_weak",
    )
    assert any(
        m.category == "subject" and m.key == "weak_topic" and "eigenvalues" in m.value.lower()
        for m in upserts_2
    )

    # Generic pronouns ('it', 'this', 'that') are skipped instead of saved as weak_topic.
    generic_upserts = extract_memories(
        user_msg="I'm stuck on it and still don't get that.",
        assistant_msg="Tell me which topic you mean!",
        existing_memories=[],
        llm_client=client,
        session_id="s_weak",
    )
    assert not any(m.key == "weak_topic" for m in generic_upserts)

    # Distractor memories shouldn't push weak_topic or goal out when limit is tight.
    all_memories = [
        MemoryFact(category="preference", key="music", value="lo-fi beats", confidence=0.95),
        MemoryFact(category="preference", key="snack", value="green tea", confidence=0.95),
        MemoryFact(category="game_result", key="simon_high_score", value="7", confidence=0.95),
        MemoryFact(
            category="focus_stat", key="completed_focus_sprints", value="4", confidence=0.95
        ),
        MemoryFact(category="subject", key="weak_topic", value="Eigenvalues", confidence=0.9),
        MemoryFact(category="goal", key="exam_date", value="exam on Friday", confidence=0.85),
        MemoryFact(category="profile", key="name", value="Aarav", confidence=0.99),
    ]
    selected = select_relevant_memories(
        query="Ready for a study recall quiz?",
        all_memories=all_memories,
        limit=4,
    )
    selected_keys = {m.key for m in selected}
    assert "weak_topic" in selected_keys
    assert "exam_date" in selected_keys

    greeting = run_proactive_greeting(
        memories=all_memories,
        personality_state=PersonalityState(session_id="s_weak"),
        time_of_day="morning",
        llm_client=client,
    )
    assert greeting.validation_status == "passed"
    assert greeting.behavior.trigger.type == TriggerType.PROACTIVE_MEMORY
    assert TesterAgent().validate(greeting.behavior).passed is True
    lowered = greeting.behavior.dialogue.lower()
    assert "aarav" in lowered
    assert "eigenvalues" in lowered
    assert "60-second recall quiz" in lowered or "quiz" in lowered


def test_mock_surprise_me_rotates_across_varied_safe_behaviors() -> None:
    """Consecutive mock Surprise Me calls rotate across >= 6 distinct Tester-safe activities."""
    client = _mock_client()
    tester = TesterAgent()
    memories = [
        MemoryFact(category="profile", key="name", value="Aarav"),
        MemoryFact(category="subject", key="current_subject", value="Linear Algebra"),
    ]

    responses = [
        run_surprise_me(memories=memories, mood="bored", llm_client=client) for _ in range(8)
    ]

    ids = [r.behavior.behavior_id for r in responses]
    names = [r.behavior.name for r in responses]
    dialogues = [r.behavior.dialogue for r in responses]

    assert len(set(ids)) >= 6
    assert len(set(names)) >= 6
    assert len(set(dialogues)) >= 6
    # Consecutive clicks never repeat the exact same item back-to-back.
    for prev, curr in zip(ids, ids[1:], strict=False):
        assert prev != curr

    eye_sets = {kf.eyes for r in responses for kf in r.behavior.keyframes}
    assert len(eye_sets) >= 4
    for r in responses:
        assert r.validation_status == "passed"
        assert r.behavior.trigger.type == TriggerType.SURPRISE_ME
        assert tester.validate(r.behavior).passed is True

    # Explicit recent_surprises avoidance also skips repeated ids cleanly.
    skipped = run_surprise_me(
        memories=memories,
        llm_client=client,
        recent_surprises=["beh_mock_surprise_01"],
        rotation_index=0,
    )
    assert skipped.behavior.behavior_id != "beh_mock_surprise_01"
    assert tester.validate(skipped.behavior).passed is True

    # Boolean rotation_index falls back to counter rotation; recent_surprises reaches user_prompt.
    captured_user_prompts: list[str] = []
    original_generate = client.generate_json

    def spy_surprise_prompt(
        system_prompt: str,
        user_prompt: str,
        task: str = "author",
        context: dict[str, Any] | None = None,
        fallback_on_error: bool = True,
    ) -> dict[str, Any]:
        captured_user_prompts.append(user_prompt)
        return original_generate(
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            task=task,
            context=context,
            fallback_on_error=fallback_on_error,
        )

    client_spy = _mock_client()
    client_spy.generate_json = spy_surprise_prompt  # type: ignore[method-assign]
    bool_rot_1 = run_surprise_me(
        memories=memories,
        llm_client=client_spy,
        recent_surprises=["beh_mock_surprise_01"],
        rotation_index=True,  # type: ignore[arg-type]
    )
    bool_rot_2 = run_surprise_me(
        memories=memories,
        llm_client=client_spy,
        recent_surprises=["beh_mock_surprise_01"],
        rotation_index=True,  # type: ignore[arg-type]
    )
    assert bool_rot_1.behavior.behavior_id != bool_rot_2.behavior.behavior_id
    payload = json.loads(captured_user_prompts[0])
    assert payload["recent_surprises"] == ["beh_mock_surprise_01"]


def test_agents_package_remains_pure_python_without_http_imports() -> None:
    """Confirm agents/src/ keeps zero FastAPI/HTTP/frontend imports."""
    forbidden = {"fastapi", "starlette", "uvicorn", "httpx", "requests", "app"}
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


@pytest.mark.parametrize(
    ("message", "study_mode", "eyes", "needle"),
    [
        ("Hype me up! Give me a quick pep talk to keep studying.", None, "excited", "let's go"),
        (
            "Quiz me with a quick 60-second recall quiz on photosynthesis.",
            "socratic",
            "thinking",
            "Question 1",
        ),
    ],
)
def test_mock_replies_to_the_study_card_hype_and_quiz_buttons(
    message: str, study_mode: str | None, eyes: str, needle: str
) -> None:
    """Offline (mock) REBOT answers Hype me and Quiz me in kind, and the Tester passes it."""
    request: dict[str, Any] = {
        "session_id": "study_card_buttons",
        "message": message,
        "memories": [MemoryFact(category="subject", key="current_subject", value="Photosynthesis")],
    }
    if study_mode:
        request["context"] = {"study_mode": study_mode}
    res = run_turn(request, llm_client=_mock_client())
    assert res.validation_status == "passed"
    assert TesterAgent().validate(res.behavior).passed is True
    assert res.behavior.keyframes[0].eyes == eyes
    assert needle in res.behavior.dialogue
    assert "Photosynthesis" in res.behavior.dialogue
