"""Tests for Issue #58 (PR-30): Focus Check-In behaviors and Quick Quiz Dash generator."""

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
    _normalize_focus_checkin_event,
    _sanitize_hostname,
    run_focus_checkin_reaction,
    run_quiz_questions_generate,
)
from agents.src.schemas import (  # noqa: E402
    MemoryFact,
    OrchestratorResponse,
    PersonalityState,
    SoundPreset,
    TriggerType,
)
from agents.src.tester_agent import TesterAgent  # noqa: E402

SHAMING_PHRASES = (
    "wasting time",
    "stop using",
    "you were sleeping",
    "lazy",
    "slacking",
    "get back to work right now",
)

ALL_SIGNALS = (
    "cam_enabled",
    "drowsy",
    "eyes_closed",
    "yawning",
    "phone",
    "away",
    "head_turned",
    "welcome_back",
    "site_check",
    "tab_left",
    "drift_escalate",
    "false_alarm",
    "distress_care",
)


def _mock_client(responder: Any | None = None) -> LLMClient:
    return LLMClient(
        config=LLMConfig(provider="mock", model="mock-rebot-v1", api_key="mock-key"),
        mock_responder=responder,
    )


def test_focus_checkin_prompt_exists_and_uses_current_page_names(monkeypatch: Any) -> None:
    """focus_checkin.md loads into Author prompts and never leaks raw URLs or images."""
    prompt_path = REPO_ROOT / "agents" / "prompts" / "focus_checkin.md"
    assert prompt_path.exists()
    text = prompt_path.read_text(encoding="utf-8")
    for page in ("Today", "Study", "Focus", "Games", "Wardrobe", "Memory"):
        assert page in text
    assert "Focus & Games" not in text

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

    res = run_focus_checkin_reaction(
        {
            "signal": "site_check",
            "duration_sec": 190,
            "host": "https://www.youtube.com/watch?v=private123",
            "url": "https://www.youtube.com/watch?v=private123",
            "image": "data:image/png;base64,AAAA",
            "page_title": "Private Video Title",
            "checkins_today": 1,
            "minutes_studied_today": 30,
        },
        memories=[MemoryFact(category="profile", key="name", value="Anukriti")],
        llm_client=client,
    )

    assert res.validation_status == "passed"
    assert len(captured) == 1
    sys_prompt, user_payload = captured[0]
    assert "Notice – Wait – Ask – Act" in sys_prompt
    checkin_event = user_payload["focus_checkin_event"]
    assert checkin_event["signal"] == "site_check"
    assert checkin_event["host"] == "www.youtube.com"
    assert "url" not in checkin_event
    assert "image" not in checkin_event
    assert "page_title" not in checkin_event
    assert "private123" not in json.dumps(user_payload)


@pytest.mark.parametrize("signal", ALL_SIGNALS)
def test_all_focus_checkin_signals_pass_tester_without_shaming(signal: str) -> None:
    """Every Flow (A-G) signal returns a valid, warm, non-shaming BehaviorJSON."""
    tester = TesterAgent()
    event: dict[str, Any] = {
        "signal": signal,
        "duration_sec": 120,
        "checkins_today": 0,
        "minutes_studied_today": 25,
    }
    if signal == "site_check":
        event["host"] = "youtube.com"
    if signal == "false_alarm":
        event["action"] = "false_alarm"
        event["tuning_hint"] = "often reads with head down"

    res = run_focus_checkin_reaction(
        event,
        memories=[MemoryFact(category="profile", key="name", value="Anukriti")],
        personality_state=PersonalityState(session_id="s_focus"),
        llm_client=_mock_client(),
    )
    assert isinstance(res, OrchestratorResponse)
    assert res.validation_status == "passed"
    assert tester.validate(res.behavior).passed is True
    assert res.behavior.trigger.type == TriggerType.FOCUS_TIMER
    assert res.behavior.dialogue.strip()
    assert all(kf.sound != SoundPreset.ALERT for kf in res.behavior.keyframes)

    lowered = res.behavior.dialogue.lower()
    for bad in SHAMING_PHRASES:
        assert bad not in lowered


# Each button the student can press on a check-in, with words its reply must contain (#61).
CHECKIN_ACTION_REPLIES = {
    "studying": "quiet",
    "im_fine": "quiet",
    "just_a_break": "back",
    "short_rest": "back",
    "stretch": "stretch",
    "play_game": "games",
    "not_now": "space",
    "allowlist_no": "this session",
}


@pytest.mark.parametrize("action", sorted(CHECKIN_ACTION_REPLIES))
@pytest.mark.parametrize("signal", ["drowsy", "phone", "away"])
def test_focus_checkin_replies_to_the_button_instead_of_asking_again(
    signal: str, action: str
) -> None:
    """After a button, REBOT acknowledges it; she used to repeat the signal's question."""
    question = run_focus_checkin_reaction(
        {"signal": signal, "checkins_today": 1}, llm_client=_mock_client()
    ).behavior.dialogue
    res = run_focus_checkin_reaction(
        {"signal": signal, "action": action, "checkins_today": 1}, llm_client=_mock_client()
    )
    assert res.validation_status == "passed"
    assert TesterAgent().validate(res.behavior).passed is True
    reply = res.behavior.dialogue
    assert reply != question
    assert "?" not in reply
    assert CHECKIN_ACTION_REPLIES[action] in reply.lower()
    for bad in SHAMING_PHRASES:
        assert bad not in reply.lower()


def test_focus_checkin_tells_the_author_about_the_button_and_the_allowlist_offer() -> None:
    """A real LLM gets the student's answer as the intent, not the original signal's question."""
    _, intent, _ = _normalize_focus_checkin_event({"signal": "away", "action": "short_rest"})
    assert "short rest" in intent and "Do not ask another question" in intent
    _, signal_intent, _ = _normalize_focus_checkin_event({"signal": "away"})
    assert "Check in softly" in signal_intent

    normalized, offer_intent, _ = _normalize_focus_checkin_event(
        {
            "signal": "site_check",
            "action": "studying",
            "host": "youtube.com",
            "offer_allowlist": True,
        }
    )
    assert normalized["offer_allowlist"] is True
    assert "allowlist" in offer_intent
    offer = run_focus_checkin_reaction(
        {
            "signal": "site_check",
            "action": "studying",
            "host": "youtube.com",
            "offer_allowlist": True,
        },
        llm_client=_mock_client(),
    )
    assert "allowlist" in offer.behavior.dialogue and "YouTube" in offer.behavior.dialogue

    # Only a real `True` with a valid host counts.
    for event in (
        {"signal": "site_check", "offer_allowlist": "yes", "host": "youtube.com"},
        {"signal": "site_check", "offer_allowlist": True},
    ):
        assert "offer_allowlist" not in _normalize_focus_checkin_event(event)[0]


def test_focus_checkin_prompt_explains_replying_to_buttons() -> None:
    prompt = (REPO_ROOT / "agents" / "prompts" / "focus_checkin.md").read_text(encoding="utf-8")
    assert "never ask the check-in question again" in prompt
    for action in (
        "studying",
        "im_fine",
        "just_a_break",
        "short_rest",
        "stretch",
        "play_game",
        "not_now",
    ):
        assert f"`{action}`" in prompt


def test_focus_checkin_varies_phrasing_across_checkins_and_drift_steps() -> None:
    """Consecutive check-ins and drift escalations rotate phrasing naturally."""
    client = _mock_client()
    drowsy_lines = {
        run_focus_checkin_reaction(
            {"signal": "drowsy", "checkins_today": idx, "minutes_studied_today": 25},
            llm_client=client,
        ).behavior.dialogue
        for idx in (0, 1, 2)
    }
    assert len(drowsy_lines) == 3

    drift_lines = [
        run_focus_checkin_reaction(
            {"signal": "drift_escalate", "drift_count": idx, "minutes_studied_today": 35},
            llm_client=client,
        ).behavior.dialogue
        for idx in (1, 2, 3, 4)
    ]
    assert len(set(drift_lines[:3])) == 3
    # The first escalation encourages, the second offers Games, the third a lighter topic or rest.
    assert "already done a lot today" in drift_lines[0]
    assert "Games" in drift_lines[1]
    assert "lighter topic" in drift_lines[2]
    assert drift_lines[3] == drift_lines[0]


def test_drift_escalation_intent_follows_the_steps() -> None:
    """A real LLM is told which escalation step this is (#62)."""
    intents = [
        _normalize_focus_checkin_event({"signal": "drift_escalate", "drift_count": n})[1]
        for n in (1, 2, 3, 4, 0)
    ]
    assert "Affirm the effort" in intents[0]
    assert "Games" in intents[1] and "lighter" not in intents[1]
    assert "lighter topic" in intents[2]
    assert intents[3] == intents[0]
    assert "Never scold" in intents[4]


def test_focus_checkin_tester_retry_repairs_unsafe_draft() -> None:
    """TesterAgent catches an unsafe check-in draft and repairs it on retry."""
    tester = TesterAgent()
    attempts = {"count": 0}

    def bad_once_responder(
        _task: str, _sys: str, _user: str, _ctx: dict[str, Any]
    ) -> dict[str, Any]:
        attempts["count"] += 1
        if attempts["count"] == 1:
            return {
                "behavior_id": "beh_bad_checkin",
                "name": "bad_flicker",
                "version": "1.0",
                "trigger": {"type": "focus_timer", "condition": "awareness_drowsy"},
                "mood_tag": "calm",
                "dialogue": "Want a short rest?",
                "keyframes": [
                    {
                        "eyes": "sleepy",
                        "tilt_deg": 40,
                        "color": "#60A5FA",
                        "sound": "none",
                        "duration_ms": 100,
                    }
                ],
            }
        return {
            "behavior_id": "beh_good_checkin",
            "name": "gentle_rest",
            "version": "1.0",
            "trigger": {"type": "focus_timer", "condition": "awareness_drowsy"},
            "mood_tag": "calm",
            "dialogue": "You look sleepy. Want a quick stretch or short rest?",
            "keyframes": [
                {
                    "eyes": "sleepy",
                    "tilt_deg": -6,
                    "color": "#60A5FA",
                    "sound": "chime",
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

    res = run_focus_checkin_reaction(
        {"signal": "drowsy"},
        llm_client=_mock_client(responder=bad_once_responder),
    )
    assert res.validation_status == "passed"
    assert res.retry_count == 1
    assert tester.validate(res.behavior).passed is True


@pytest.mark.parametrize(
    "topic",
    [
        "Space & Planets",
        "Linear Algebra & Eigenvalues",
        "World History",
        "Python & Data Structures",
        "Study Habits & Trivia",
    ],
)
def test_quiz_generate_mock_mode_across_domains(topic: str) -> None:
    """Offline mock generator returns schema-valid questions across all domains."""
    res = run_quiz_questions_generate(
        topic=topic,
        count=8,
        difficulty="mixed",
        llm_client=_mock_client(),
    )
    assert res["topic"] == topic
    assert res["source"] == "mock"
    questions = res["questions"]
    assert len(questions) == 8
    for q in questions:
        assert isinstance(q["id"], str) and q["id"]
        assert isinstance(q["prompt"], str) and q["prompt"].strip()
        assert 3 <= len(q["options"]) <= 4
        assert all(isinstance(opt, str) and opt.strip() for opt in q["options"])
        assert 0 <= q["correct_index"] < len(q["options"])
        assert isinstance(q["explanation"], str) and q["explanation"].strip()


def test_quiz_generate_bounds_and_resilience() -> None:
    """run_quiz_questions_generate clamps counts, drops invalid items, and handles crashes."""
    clamped_low = run_quiz_questions_generate("Math", count=-5, llm_client=_mock_client())
    assert len(clamped_low["questions"]) == 1

    clamped_high = run_quiz_questions_generate("Science", count=99, llm_client=_mock_client())
    assert len(clamped_high["questions"]) == 12
    assert {q["correct_index"] for q in clamped_high["questions"]} == {0, 1, 2, 3}

    def partial_bad_responder(
        _task: str, _sys: str, _user: str, _ctx: dict[str, Any]
    ) -> dict[str, Any]:
        return {
            "topic": "Custom Physics",
            "questions": [
                {
                    "id": "q_02",
                    "prompt": "What unit measures electrical resistance?",
                    "options": ["Volt", "Ampere", "Ohm", "Watt"],
                    "correct_index": 2,
                    "explanation": "",
                },
                {
                    "id": "q_02",
                    "prompt": "Duplicate id stays unique after repair",
                    "options": ["Joule", "Newton", "Pascal", "Watt"],
                    "correct_index": 1,
                    "explanation": "Force is measured in newtons.",
                },
                {
                    "prompt": "Broken blank option shifts index",
                    "options": ["", "Venus", "Mars", "Jupiter"],
                    "correct_index": 2,
                },
                {
                    "prompt": "Broken duplicate options",
                    "options": ["Mars", "mars", "Venus", "Jupiter"],
                    "correct_index": 0,
                },
                {
                    "prompt": "Broken too few options",
                    "options": ["Only one"],
                    "correct_index": 0,
                },
                {
                    "prompt": "Broken out of bounds index",
                    "options": ["A", "B", "C"],
                    "correct_index": 5,
                },
            ],
        }

    live_style_client = LLMClient(
        config=LLMConfig(provider="mock", model="mock-rebot-v1", api_key="mock-key"),
        mock_responder=partial_bad_responder,
    )
    repaired = run_quiz_questions_generate("Custom Physics", count=4, llm_client=live_style_client)
    assert len(repaired["questions"]) == 4
    prompts = [q["prompt"] for q in repaired["questions"]]
    assert "Broken blank option shifts index" not in prompts
    assert "Broken duplicate options" not in prompts
    ids = [q["id"] for q in repaired["questions"]]
    assert len(ids) == len(set(ids))
    assert repaired["questions"][0]["id"] == "q_02"
    assert repaired["questions"][0]["explanation"]  # Missing explanation repaired cleanly.
    for q in repaired["questions"]:
        assert 3 <= len(q["options"]) <= 4
        assert 0 <= q["correct_index"] < len(q["options"])

    def exploding_responder(
        _task: str, _sys: str, _user: str, _ctx: dict[str, Any]
    ) -> dict[str, Any]:
        raise ValueError("Invalid JSON from provider")

    live_config = LLMConfig(provider="google", model="gemini-2.5-flash", api_key="fake-key")
    failing_client = LLMClient(config=live_config, mock_responder=None)
    # Simulate provider outage/invalid JSON directly via generate_json raising ValueError.
    failing_client.generate_json = exploding_responder  # type: ignore[method-assign]
    fallback = run_quiz_questions_generate("Computer Science", count=4, llm_client=failing_client)
    assert fallback["source"] == "fallback"
    assert len(fallback["questions"]) == 4


def test_focus_checkin_sanitizes_credentials_schemes_and_honors_event_mood() -> None:
    """Reject credential leaks/non-HTTP schemes, case-insensitive blobs, and honor tired mood."""
    assert _sanitize_hostname("https://secret_user:secret_pass@youtube.com/watch?v=123") == (
        "youtube.com"
    )
    assert _sanitize_hostname("mailto:alice@example.com") is None
    assert _sanitize_hostname("javascript:alert(1)") is None
    assert _sanitize_hostname("*.youtube.com") is None
    assert _sanitize_hostname("localhost:3000") == "localhost"

    res_tired = run_focus_checkin_reaction(
        {
            "signal": "drowsy",
            "mood": "tired",
            "tuning_hint": "DATA:text/plain;BASE64,AAAA",
            "checkins_today": 0,
        },
        llm_client=_mock_client(),
    )
    assert "take it super gently" in res_tired.behavior.dialogue.lower()

    cam_res = run_focus_checkin_reaction({"signal": "cam_enabled"}, llm_client=_mock_client())
    assert cam_res.personality_state.mood != "excited"
    false_alarm_res = run_focus_checkin_reaction(
        {"signal": "false_alarm", "action": "false_alarm", "tuning_hint": "has BASE64 token"},
        llm_client=_mock_client(),
    )
    assert false_alarm_res.personality_state.mood != "excited"
    assert "tune my check-ins" not in false_alarm_res.behavior.dialogue.lower()


def test_agents_src_remains_pure_python() -> None:
    """Confirm all agents/src/*.py modules have zero FastAPI, HTTP client, or sqlite3 imports."""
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
