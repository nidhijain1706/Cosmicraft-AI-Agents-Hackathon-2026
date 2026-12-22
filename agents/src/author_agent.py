"""Author Agent converting intent, personality, and memories into BehaviorJSON."""

from __future__ import annotations

import json
import logging
import re
from pathlib import Path
from typing import Any

from agents.src.llm_client import LLMClient
from agents.src.schemas import (
    BehaviorJSON,
    MemoryFact,
    PersonalityState,
    TriggerType,
)
from agents.src.tester_agent import validate_behavior
from pydantic import ValidationError

logger = logging.getLogger(__name__)
PROMPTS_DIR = Path(__file__).resolve().parents[1] / "prompts"


class AuthorDraftError(ValueError):
    """The LLM draft is not a valid BehaviorJSON; `errors` are Tester-style retry feedback."""

    def __init__(self, errors: list[str], raw: Any) -> None:
        super().__init__("; ".join(errors) or "Author draft is not a valid BehaviorJSON.")
        self.errors = errors
        self.raw = raw


class AuthorUnavailableError(RuntimeError):
    """The LLM provider failed (timeout, rate limit, bad response); caller should fall back."""


def _load_prompt(filename: str) -> str:
    return (PROMPTS_DIR / filename).read_text(encoding="utf-8")


def _normalize_feedback(tester_feedback: list[str] | str | None) -> list[str]:
    if tester_feedback is None:
        return []
    if isinstance(tester_feedback, str):
        stripped = tester_feedback.strip()
        return [stripped] if stripped else []
    return [item.strip() for item in tester_feedback if item and item.strip()]


MAX_HISTORY_TURNS = 6
MAX_HISTORY_CHARS = 500


def _normalize_history(recent_turns: list[Any] | None) -> list[dict[str, str]]:
    """Keep the last few valid user/assistant turns, trimmed, as plain role/content dicts."""
    history: list[dict[str, str]] = []
    for turn in recent_turns or []:
        if isinstance(turn, dict):
            role = turn.get("role")
            content = turn.get("content")
        else:
            role = getattr(turn, "role", None)
            content = getattr(turn, "content", None)
        if role in {"user", "assistant"} and isinstance(content, str) and content.strip():
            history.append({"role": role, "content": content.strip()[:MAX_HISTORY_CHARS]})
    return history[-MAX_HISTORY_TURNS:]


def _normalize_trigger_type(trigger_type: TriggerType | str) -> TriggerType:
    if isinstance(trigger_type, TriggerType):
        return trigger_type
    try:
        return TriggerType(str(trigger_type).strip().lower())
    except ValueError:
        return TriggerType.USER_CHAT


_STUDY_INTENT_PATTERN = re.compile(
    r"\b(?:"
    r"explain|what\s+is|what\s+are|how\s+does|how\s+do|why\s+does|why\s+is|"
    r"teach\s+me|help\s+me\s+understand|stuck\s+on|don't\s+get|do\s+not\s+get|"
    r"derive|solve|example\s+of|quiz\s+me"
    r")\b",
    re.IGNORECASE,
)


def _is_socratic_study_mode(study_mode: str | bool | None, intent: str) -> bool:
    """Resolve whether Socratic study tutoring should be enabled for this turn."""
    if isinstance(study_mode, bool):
        return study_mode
    if isinstance(study_mode, str):
        normalized = study_mode.strip().lower()
        if normalized:
            return normalized in {"socratic", "study", "tutor", "true", "on"}
    return bool(_STUDY_INTENT_PATTERN.search(intent))


_REWARD_CONTEXT_KEYS = ("store_context", "streak_context", "store_event", "streak_event")
_FOCUS_CHECKIN_CONTEXT_KEY = "focus_checkin_event"
_EXTRA_USER_PAYLOAD_KEYS = ("recent_surprises", *_REWARD_CONTEXT_KEYS, _FOCUS_CHECKIN_CONTEXT_KEY)


def _build_system_prompt(
    trigger: TriggerType,
    *,
    socratic: bool = False,
    include_rewards: bool = False,
    include_focus_checkin: bool = False,
) -> str:
    parts = [
        _load_prompt("personality_system.md"),
        _load_prompt("author_system.md"),
    ]
    if socratic and trigger == TriggerType.USER_CHAT:
        parts.append(_load_prompt("study_tutor.md"))
    if trigger == TriggerType.SURPRISE_ME:
        parts.append(_load_prompt("surprise_me.md"))
    if include_rewards:
        parts.append(_load_prompt("rewards_companion.md"))
    if include_focus_checkin:
        parts.append(_load_prompt("focus_checkin.md"))
    return "\n\n---\n\n".join(parts)


def draft_behavior(
    intent: str,
    personality: PersonalityState,
    memories: list[MemoryFact],
    tester_feedback: list[str] | str | None = None,
    trigger_type: TriggerType | str = TriggerType.USER_CHAT,
    llm_client: LLMClient | None = None,
    recent_turns: list[Any] | None = None,
    study_mode: str | bool | None = None,
    extra_context: dict[str, Any] | None = None,
) -> BehaviorJSON:
    """Generate a candidate BehaviorJSON from intent, personality, memories, and feedback."""
    client = llm_client or LLMClient()
    resolved_trigger = _normalize_trigger_type(trigger_type)
    feedback_list = _normalize_feedback(tester_feedback)
    socratic = resolved_trigger == TriggerType.USER_CHAT and _is_socratic_study_mode(
        study_mode, intent
    )
    include_rewards = bool(
        extra_context and any(extra_context.get(key) for key in _REWARD_CONTEXT_KEYS)
    )
    include_focus_checkin = bool(extra_context and extra_context.get(_FOCUS_CHECKIN_CONTEXT_KEY))

    memory_dicts = [{"category": m.category, "key": m.key, "value": m.value} for m in memories]
    personality_dict = personality.model_dump(mode="json")

    system_prompt = _build_system_prompt(
        resolved_trigger,
        socratic=socratic,
        include_rewards=include_rewards,
        include_focus_checkin=include_focus_checkin,
    )
    user_payload: dict[str, Any] = {
        "intent": intent,
        "trigger_type": resolved_trigger.value,
        "personality": personality_dict,
        "memories": memory_dicts,
    }
    if resolved_trigger == TriggerType.USER_CHAT:
        user_payload["study_mode"] = "socratic" if socratic else "concise"
    history = _normalize_history(recent_turns)
    if history:
        user_payload["recent_turns"] = history
    if feedback_list:
        user_payload["tester_feedback"] = feedback_list
        user_payload["instruction"] = (
            "Your previous draft failed Tester validation. Fix every listed violation "
            "while preserving the student-friendly dialogue and intent."
        )

    call_context: dict[str, Any] = {
        "intent": intent,
        "trigger_type": resolved_trigger.value,
        "personality": personality_dict,
        "memories": memory_dicts,
        "tester_feedback": feedback_list or None,
        "recent_turns": history or None,
    }
    if resolved_trigger == TriggerType.USER_CHAT:
        call_context["study_mode"] = "socratic" if socratic else "concise"
    if extra_context:
        call_context.update(extra_context)
        for key in _EXTRA_USER_PAYLOAD_KEYS:
            if extra_context.get(key):
                user_payload[key] = extra_context[key]

    try:
        raw = client.generate_json(
            system_prompt=system_prompt,
            user_prompt=json.dumps(user_payload, ensure_ascii=False),
            task="author",
            context=call_context,
            fallback_on_error=False,
        )
    except Exception as exc:
        raise AuthorUnavailableError(client.last_error or repr(exc)) from exc

    if isinstance(raw, dict):
        raw.setdefault("version", "1.0")
        raw.setdefault(
            "trigger",
            {"type": resolved_trigger.value, "condition": "author_generated"},
        )
        if isinstance(raw.get("trigger"), dict):
            raw["trigger"].setdefault("type", resolved_trigger.value)
            raw["trigger"].setdefault("condition", "author_generated")
        raw.setdefault("mood_tag", personality.mood)

    try:
        return BehaviorJSON.model_validate(raw)
    except ValidationError:
        errors = validate_behavior(raw).errors
        logger.warning("Author draft failed schema validation: %s", errors)
        raise AuthorDraftError(errors, raw) from None


class AuthorAgent:
    """Stateless Author Agent wrapper for drafting and repairing BehaviorJSON."""

    def __init__(self, llm_client: LLMClient | None = None) -> None:
        self.llm_client = llm_client or LLMClient()

    def draft(
        self,
        intent: str,
        personality: PersonalityState,
        memories: list[MemoryFact],
        tester_feedback: list[str] | str | None = None,
        trigger_type: TriggerType | str = TriggerType.USER_CHAT,
        recent_turns: list[Any] | None = None,
        study_mode: str | bool | None = None,
        extra_context: dict[str, Any] | None = None,
    ) -> BehaviorJSON:
        """Draft a BehaviorJSON payload for the given turn."""
        return draft_behavior(
            intent=intent,
            personality=personality,
            memories=memories,
            tester_feedback=tester_feedback,
            trigger_type=trigger_type,
            llm_client=self.llm_client,
            recent_turns=recent_turns,
            study_mode=study_mode,
            extra_context=extra_context,
        )
