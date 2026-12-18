"""Unit tests for PR-05: LLMClient, prompts, Memory, Personality, and Author agents."""

from __future__ import annotations

import json
import sys
import urllib.error
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.main import app

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from agents.src.author_agent import (  # noqa: E402
    AuthorAgent,
    AuthorDraftError,
    AuthorUnavailableError,
    draft_behavior,
)
from agents.src.llm_client import LLMClient, LLMConfig, extract_json_object  # noqa: E402
from agents.src.memory_agent import (  # noqa: E402
    MemoryAgent,
    extract_memories,
    select_relevant_memories,
)
from agents.src.personality_agent import PersonalityAgent, update_personality  # noqa: E402
from agents.src.schemas import (  # noqa: E402
    SAFE_FALLBACK_BEHAVIOR,
    MemoryFact,
    PersonalityState,
    TriggerType,
)
from agents.src.tester_agent import TesterAgent  # noqa: E402


def test_prompts_exist_and_are_non_empty() -> None:
    """All four required markdown prompt templates exist under agents/prompts/."""
    prompts_dir = REPO_ROOT / "agents" / "prompts"
    expected = [
        "personality_system.md",
        "author_system.md",
        "memory_extract.md",
        "surprise_me.md",
    ]
    for filename in expected:
        content = (prompts_dir / filename).read_text(encoding="utf-8").strip()
        assert len(content) > 50, f"Prompt {filename} should not be empty."


def test_llm_config_falls_back_to_mock_without_api_key(monkeypatch: pytest.MonkeyPatch) -> None:
    """Missing API key switches provider safely to mock mode for CI/offline tests."""
    monkeypatch.setenv("LLM_PROVIDER", "google")
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    config = LLMConfig.from_env()
    assert config.provider == "mock"
    client = LLMClient(config=config)
    assert client.is_mock is True


def test_extract_json_object_strips_markdown_fences() -> None:
    """extract_json_object parses JSON wrapped in ```json fences."""
    raw = '```json\n{"upserts": [{"category": "profile", "key": "name", "value": "Aarav"}]}\n```'
    parsed = extract_json_object(raw)
    assert parsed["upserts"][0]["value"] == "Aarav"


def test_llm_client_catches_network_timeout_cleanly(monkeypatch: pytest.MonkeyPatch) -> None:
    """LLMClient catches network/timeout errors without crashing and emits safe fallback."""
    config = LLMConfig(provider="openai", model="gpt-4o-mini", api_key="fake-key", timeout_sec=1.0)
    client = LLMClient(config=config)

    def _raise_timeout(*_args: Any, **_kwargs: Any) -> str:
        raise urllib.error.URLError("timed out")

    monkeypatch.setattr(client, "_call_provider", _raise_timeout)

    author_result = client.generate_json("sys", "usr", task="author")
    assert author_result["behavior_id"] == SAFE_FALLBACK_BEHAVIOR.behavior_id
    assert client.last_error is not None

    memory_result = client.generate_json("sys", "usr", task="memory_extract")
    assert memory_result == {"upserts": []}

    # Empty/blocked provider payload (e.g., Gemini empty candidates) also falls back safely.
    google_client = LLMClient(
        config=LLMConfig(provider="google", model="gemini-2.5-flash", api_key="fake-key")
    )
    monkeypatch.setattr(google_client, "_post_json", lambda *_a, **_kw: {"candidates": []})
    blocked_result = google_client.generate_json("sys", "usr", task="author")
    assert blocked_result["behavior_id"] == SAFE_FALLBACK_BEHAVIOR.behavior_id
    assert google_client.last_error is not None


def test_memory_agent_select_relevant_respects_limit_and_relevance() -> None:
    """select_relevant_memories ranks matching study/profile facts first and caps at limit."""
    memories = [
        MemoryFact(category="preference", key="music", value="lo-fi beats", confidence=0.8),
        MemoryFact(category="profile", key="name", value="Aarav", confidence=0.99),
        MemoryFact(
            category="subject",
            key="current_subject",
            value="Linear Algebra eigenvalues",
            confidence=0.95,
        ),
        MemoryFact(
            category="game_result",
            key="last_simon_says",
            value="Student won score 5",
            confidence=0.9,
        ),
        *[
            MemoryFact(category="preference", key=f"pref_{i}", value=f"item {i}", confidence=0.5)
            for i in range(8)
        ],
    ]

    selected = select_relevant_memories(
        query="Can you help me study Linear Algebra?",
        all_memories=memories,
        limit=8,
    )
    assert len(selected) == 8
    top_keys = {m.key for m in selected[:3]}
    assert "current_subject" in top_keys
    assert "name" in top_keys


def test_memory_agent_extract_and_deduplicate(monkeypatch: pytest.MonkeyPatch) -> None:
    """extract_memories finds name, subject, and goal while skipping unchanged facts."""
    monkeypatch.setenv("LLM_PROVIDER", "mock")
    existing = [
        MemoryFact(category="profile", key="name", value="Aarav", confidence=0.99),
    ]
    msg = (
        "Hi, I'm Aarav. I'm studying Linear Algebra tonight, "
        "I like visual analogies, and my exam is tomorrow."
    )
    agent = MemoryAgent(llm_client=LLMClient(LLMConfig.from_env(provider="mock")))
    upserts = agent.extract(
        user_msg=msg,
        assistant_msg="Let's tackle eigenvalues together!",
        existing_memories=existing,
        session_id="student_default",
    )

    keys = {fact.key: fact for fact in upserts}
    assert "name" not in keys  # unchanged existing fact should not be re-emitted
    assert keys["current_subject"].category == "subject"
    assert "Linear Algebra" in keys["current_subject"].value
    assert keys["user_preference"].category == "preference"
    assert keys["exam_date"].category == "goal"
    assert all(fact.session_id == "student_default" for fact in upserts)


def test_personality_agent_updates_meters_and_directives() -> None:
    """update_personality keeps [0, 100] meters bounded and sets mood-appropriate directives."""
    base = PersonalityState(session_id="s1", mood="curious", energy=80, playfulness=70, warmth=85)

    tired_state = update_personality(
        current_state=base,
        user_mood="tired",
        user_msg="Feeling worn out",
        time_of_day="night",
    )
    assert tired_state.mood == "encouraging"
    assert 0 <= tired_state.energy <= 65
    assert tired_state.warmth >= 85
    assert any("gentle" in d.lower() for d in tired_state.tone_directives)

    bored_state = PersonalityAgent().update(
        current_state=base,
        user_mood=None,
        user_msg="I am so bored right now",
        time_of_day="afternoon",
    )
    assert bored_state.mood == "playful"
    assert bored_state.playfulness > base.playfulness
    assert 0 <= bored_state.energy <= 100


def test_author_agent_mock_outputs_pass_tester(monkeypatch: pytest.MonkeyPatch) -> None:
    """AuthorAgent produces Tester-valid BehaviorJSON for chat and surprise_me in mock mode."""
    monkeypatch.setenv("LLM_PROVIDER", "mock")
    client = LLMClient(LLMConfig.from_env(provider="mock"))
    tester = TesterAgent()
    personality = PersonalityState(mood="playful", energy=78, playfulness=82, warmth=88)
    memories = [
        MemoryFact(category="profile", key="name", value="Aarav"),
        MemoryFact(category="subject", key="current_subject", value="Linear Algebra"),
    ]

    chat_beh = draft_behavior(
        intent="Explain eigenvalues simply",
        personality=personality,
        memories=memories,
        trigger_type=TriggerType.USER_CHAT,
        llm_client=client,
    )
    assert "Aarav" in chat_beh.dialogue
    assert tester.validate(chat_beh).passed is True

    surprise_beh = AuthorAgent(llm_client=client).draft(
        intent="Surprise me with a study break!",
        personality=personality,
        memories=memories,
        trigger_type=TriggerType.SURPRISE_ME,
    )
    assert surprise_beh.trigger.type == TriggerType.SURPRISE_ME
    assert tester.validate(surprise_beh).passed is True


def test_author_agent_incorporates_tester_feedback_on_retry() -> None:
    """AuthorAgent sends tester_feedback to LLM and fixes violations on retry."""
    calls: list[dict[str, Any]] = []

    def _mock_responder(
        _task: str,
        _sys_prompt: str,
        user_prompt: str,
        context: dict[str, Any],
    ) -> dict[str, Any]:
        calls.append({"user_prompt": user_prompt, "context": context})
        if not context.get("tester_feedback"):
            return {
                "behavior_id": "beh_unsafe_01",
                "name": "unsafe_strobe",
                "version": "1.0",
                "trigger": {"type": "manual_studio", "condition": "test"},
                "mood_tag": "excited",
                "dialogue": "Let's party!",
                "keyframes": [
                    {
                        "eyes": "excited",
                        "tilt_deg": 45,
                        "color": "#FF0000",
                        "sound": "fanfare",
                        "duration_ms": 100,
                    },
                    {
                        "eyes": "dizzy",
                        "tilt_deg": -45,
                        "color": "#00FF00",
                        "sound": "chirp",
                        "duration_ms": 150,
                    },
                ],
            }
        return {
            "behavior_id": "beh_fixed_01",
            "name": "safe_party",
            "version": "1.0",
            "trigger": {"type": "manual_studio", "condition": "test"},
            "mood_tag": "excited",
            "dialogue": "Let's party safely!",
            "keyframes": [
                {
                    "eyes": "excited",
                    "tilt_deg": 15,
                    "color": "#38BDF8",
                    "sound": "fanfare",
                    "duration_ms": 450,
                },
                {
                    "eyes": "happy",
                    "tilt_deg": -10,
                    "color": "#34D399",
                    "sound": "chirp",
                    "duration_ms": 500,
                },
            ],
        }

    client = LLMClient(
        config=LLMConfig("mock", "mock-v1", "mock-key"),
        mock_responder=_mock_responder,
    )
    tester = TesterAgent()
    personality = PersonalityState(mood="excited")

    draft_1 = draft_behavior(
        intent="Throw a disco party",
        personality=personality,
        memories=[],
        llm_client=client,
    )
    res_1 = tester.validate(draft_1)
    assert res_1.passed is False

    draft_2 = draft_behavior(
        intent="Throw a disco party",
        personality=personality,
        memories=[],
        tester_feedback=res_1.errors,
        llm_client=client,
    )
    res_2 = tester.validate(draft_2)
    assert res_2.passed is True
    assert len(calls) == 2
    prompt_payload = json.loads(calls[1]["user_prompt"])
    assert prompt_payload["tester_feedback"] == res_1.errors
    assert extract_memories("hello", "hi", [], llm_client=client) == []


def test_e2e_pr5_full_agent_chain_with_retry_and_memory(monkeypatch: pytest.MonkeyPatch) -> None:
    """E2E test: /health -> Memory extract/select -> Personality -> Author/Tester -> Surprise Me."""
    monkeypatch.setenv("LLM_PROVIDER", "mock")
    health = TestClient(app).get("/health")
    assert health.status_code == 200
    assert health.json() == {"status": "ok", "service": "cosmicraft-backend"}

    mock_client = LLMClient(config=LLMConfig.from_env(provider="mock"))
    memory_agent = MemoryAgent(llm_client=mock_client)
    personality_agent = PersonalityAgent()
    tester = TesterAgent()

    # Turn 1: Extract memories from student message
    user_msg = "Hi, I'm Aarav. I'm studying Linear Algebra tonight and feeling tired."
    extracted = memory_agent.extract(
        user_msg=user_msg,
        assistant_msg="Let's take Linear Algebra step by step.",
        existing_memories=[],
        session_id="student_e2e",
    )
    assert any(m.key == "name" and m.value == "Aarav" for m in extracted)
    assert any(m.category == "subject" and "Linear Algebra" in m.value for m in extracted)

    # Turn 2: Retrieve relevant memories & update personality
    relevant = memory_agent.select_relevant("Help me with Linear Algebra", extracted, limit=8)
    personality = personality_agent.update(
        current_state=PersonalityState(session_id="student_e2e"),
        user_mood="tired",
        user_msg=user_msg,
        time_of_day="night",
    )
    assert personality.mood == "encouraging"
    assert 0 <= personality.energy <= 65

    # Turn 3: Author generates unsafe draft -> Tester rejects -> Author repairs -> Tester passes
    def _retry_mock(
        _task: str,
        _sys: str,
        _usr: str,
        context: dict[str, Any],
    ) -> dict[str, Any]:
        if not context.get("tester_feedback"):
            return {
                "behavior_id": "beh_e2e_bad",
                "name": "unsafe_strobe",
                "version": "1.0",
                "trigger": {"type": "user_chat", "condition": "e2e"},
                "mood_tag": "encouraging",
                "dialogue": "Hold on Aarav!",
                "keyframes": [
                    {
                        "eyes": "excited",
                        "tilt_deg": 40,
                        "color": "#FF0000",
                        "sound": "fanfare",
                        "duration_ms": 120,
                    },
                    {
                        "eyes": "happy",
                        "tilt_deg": -40,
                        "color": "#00FF00",
                        "sound": "chirp",
                        "duration_ms": 120,
                    },
                ],
            }
        return {
            "behavior_id": "beh_e2e_fixed",
            "name": "safe_encouragement",
            "version": "1.0",
            "trigger": {"type": "user_chat", "condition": "e2e_repaired"},
            "mood_tag": personality.mood,
            "dialogue": "Hey Aarav, let's do one small Linear Algebra problem together!",
            "keyframes": [
                {
                    "eyes": "curious",
                    "tilt_deg": -8,
                    "color": "#38BDF8",
                    "sound": "chime",
                    "duration_ms": 450,
                },
                {
                    "eyes": "happy",
                    "tilt_deg": 4,
                    "color": "#34D399",
                    "sound": "none",
                    "duration_ms": 550,
                },
            ],
        }

    retry_client = LLMClient(
        config=LLMConfig("mock", "mock-v1", "mock-key"),
        mock_responder=_retry_mock,
    )
    author_retry = AuthorAgent(llm_client=retry_client)
    bad_draft = author_retry.draft("Explain eigenvalues", personality, relevant)
    fail_res = tester.validate(bad_draft)
    assert fail_res.passed is False
    assert len(fail_res.errors) >= 3

    fixed_draft = author_retry.draft(
        "Explain eigenvalues",
        personality,
        relevant,
        tester_feedback=fail_res.errors,
    )
    pass_res = tester.validate(fixed_draft)
    assert pass_res.passed is True
    assert "Aarav" in fixed_draft.dialogue

    # Turn 4: Surprise Me grounded in memories passes Tester
    surprise = AuthorAgent(llm_client=mock_client).draft(
        intent="Give me a brain break",
        personality=personality,
        memories=relevant,
        trigger_type=TriggerType.SURPRISE_ME,
    )
    assert surprise.trigger.type == TriggerType.SURPRISE_ME
    assert "Aarav" in surprise.dialogue
    assert tester.validate(surprise).passed is True


def test_author_raises_draft_error_on_invalid_schema_and_retries() -> None:
    """Invalid enum/extra fields raise AuthorDraftError with feedback for retry."""

    def _bad_then_good_mock(
        _task: str,
        _sys: str,
        _usr: str,
        context: dict[str, Any],
    ) -> dict[str, Any]:
        if not context.get("tester_feedback"):
            return {
                "behavior_id": "beh_invalid_eyes",
                "name": "bad_schema",
                "version": "1.0",
                "trigger": {"type": "user_chat", "condition": "test"},
                "mood_tag": "curious",
                "dialogue": "Hmm",
                "keyframes": [
                    {
                        "eyes": "angry",
                        "tilt_deg": 0,
                        "color": "#38BDF8",
                        "sound": "none",
                        "duration_ms": 450,
                        "css": "animation: spin 0.01s infinite",
                    }
                ],
            }
        return {
            "behavior_id": "beh_fixed_schema",
            "name": "valid_schema",
            "version": "1.0",
            "trigger": {"type": "user_chat", "condition": "retry"},
            "mood_tag": "curious",
            "dialogue": "Fixed it!",
            "keyframes": [
                {
                    "eyes": "curious",
                    "tilt_deg": -5,
                    "color": "#38BDF8",
                    "sound": "chime",
                    "duration_ms": 500,
                }
            ],
        }

    client = LLMClient(
        config=LLMConfig("mock", "mock-v1", "mock-key"),
        mock_responder=_bad_then_good_mock,
    )
    personality = PersonalityState(mood="curious")

    with pytest.raises(AuthorDraftError) as exc_info:
        draft_behavior("React to question", personality, [], llm_client=client)

    assert len(exc_info.value.errors) >= 1
    assert any("keyframes.0" in err for err in exc_info.value.errors)

    repaired = draft_behavior(
        "React to question",
        personality,
        [],
        tester_feedback=exc_info.value.errors,
        llm_client=client,
    )
    assert repaired.behavior_id == "beh_fixed_schema"
    assert TesterAgent().validate(repaired).passed is True


def test_author_raises_unavailable_error_on_provider_failure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Provider timeout/rate-limit raises AuthorUnavailableError instead of silent fallback."""
    client = LLMClient(config=LLMConfig(provider="openai", model="gpt-4o-mini", api_key="fake-key"))

    def _raise_timeout(*_args: Any, **_kwargs: Any) -> str:
        raise TimeoutError("request timed out")

    monkeypatch.setattr(client, "_call_provider", _raise_timeout)

    with pytest.raises(AuthorUnavailableError):
        draft_behavior("Help me study", PersonalityState(), [], llm_client=client)


def test_llm_config_model_prefix_mismatch_and_google_header(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Mismatched LLM_MODEL falls back to provider default and Google key goes in header."""
    monkeypatch.setenv("LLM_PROVIDER", "anthropic")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test")
    monkeypatch.setenv("LLM_MODEL", "gemini-2.5-flash")
    ant_cfg = LLMConfig.from_env()
    assert ant_cfg.provider == "anthropic"
    assert ant_cfg.model == "claude-haiku-5-5"

    monkeypatch.setenv("LLM_MODEL", "claude-sonnet-4-5")
    ant_custom = LLMConfig.from_env()
    assert ant_custom.model == "claude-sonnet-4-5"

    monkeypatch.setenv("LLM_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", "sk-openai-test")
    monkeypatch.setenv("LLM_MODEL", "gemini-2.5-flash")
    oai_cfg = LLMConfig.from_env()
    assert oai_cfg.model == "gpt-4o-mini"

    captured: dict[str, Any] = {}
    google_client = LLMClient(
        config=LLMConfig(provider="google", model="gemini-2.5-flash", api_key="secret-g-key")
    )

    def _fake_post(url: str, payload: dict[str, Any], headers: dict[str, str]) -> dict[str, Any]:
        captured["url"] = url
        captured["headers"] = headers
        return {"candidates": [{"content": {"parts": [{"text": "{}"}]}}]}

    monkeypatch.setattr(google_client, "_post_json", _fake_post)
    google_client._call_google("sys", "usr")
    assert "key=" not in captured["url"]
    assert captured["headers"]["x-goog-api-key"] == "secret-g-key"


def test_memory_null_value_nan_confidence_and_exam_day_regex() -> None:
    """MemoryAgent skips null/non-scalar values, guards NaN confidence, and keeps exam day."""

    def _weird_memory_mock(*_args: Any, **_kwargs: Any) -> dict[str, Any]:
        return {
            "upserts": [
                {"category": "profile", "key": "empty_val", "value": None, "confidence": 0.9},
                {"category": "subject", "key": "math", "value": "Calculus", "confidence": "nan"},
            ]
        }

    weird_client = LLMClient(
        config=LLMConfig("mock", "mock-v1", "mock-key"),
        mock_responder=_weird_memory_mock,
    )
    facts = extract_memories("I study Calculus", "Nice!", [], llm_client=weird_client)
    assert len(facts) == 1
    assert facts[0].key == "math"
    assert facts[0].confidence == 0.9

    mock_client = LLMClient(config=LLMConfig("mock", "mock-v1", "mock-key"))
    exam_facts = extract_memories("My exam is on Friday.", "Got it!", [], llm_client=mock_client)
    assert any(f.key == "exam_date" and "Friday" in f.value for f in exam_facts)


def test_personality_morning_tired_skips_upbeat_directive() -> None:
    """Morning time_of_day should not inject upbeat directive when user is tired or stressed."""
    tired_morning = update_personality(
        current_state=PersonalityState(energy=70),
        user_mood="tired",
        user_msg="Barely slept",
        time_of_day="morning",
    )
    assert not any("upbeat" in d.lower() for d in tired_morning.tone_directives)
    assert tired_morning.energy < 70
