"""Pure-Python multi-agent Orchestrator coordinating Memory, Personality, Author, and Tester."""

from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from collections.abc import AsyncIterator, Iterator
from typing import Any

from agents.src.author_agent import (
    AuthorDraftError,
    AuthorUnavailableError,
    draft_behavior,
)
from agents.src.llm_client import LLMClient
from agents.src.memory_agent import extract_memories, select_relevant_memories
from agents.src.personality_agent import update_personality
from agents.src.quiz_bank import (
    build_offline_quiz_questions,
    clamp_quiz_count,
    normalize_quiz_difficulty,
    normalize_quiz_topic,
    sanitize_quiz_payload,
)
from agents.src.schemas import (
    SAFE_FALLBACK_BEHAVIOR,
    AgentName,
    AgentTraceStep,
    BehaviorJSON,
    MemoryFact,
    OrchestratorResponse,
    PersonalityState,
    TriggerType,
)
from agents.src.tester_agent import validate_behavior
from pydantic import ValidationError

logger = logging.getLogger(__name__)

MAX_RETRIES = 3
PIPELINE_DEADLINE_SEC = 20.0
_STREAM_DONE = object()


def _elapsed_ms(start_sec: float) -> int:
    return max(0, int((time.perf_counter() - start_sec) * 1000))


def _coerce_memories(raw_memories: list[Any] | None) -> list[MemoryFact]:
    """Normalize MemoryFact instances or dicts into MemoryFact models."""
    if not raw_memories:
        return []
    parsed: list[MemoryFact] = []
    for item in raw_memories:
        if isinstance(item, MemoryFact):
            parsed.append(item)
            continue
        if isinstance(item, dict):
            try:
                parsed.append(MemoryFact.model_validate(item))
            except ValidationError:
                logger.warning("Skipping invalid memory fact: %r", item)
    return parsed


def _coerce_personality(
    raw_state: PersonalityState | dict[str, Any] | None,
    session_id: str | None = None,
) -> PersonalityState:
    """Normalize PersonalityState or dict into a PersonalityState model."""
    if isinstance(raw_state, PersonalityState):
        return raw_state
    if isinstance(raw_state, dict) and raw_state:
        try:
            return PersonalityState.model_validate(raw_state)
        except ValidationError:
            logger.warning("Invalid personality_state dict; using default.")
    return PersonalityState(session_id=session_id)


def _extract_request_fields(
    request: Any,
) -> tuple[
    str | None,
    str,
    str | None,
    str | None,
    str,
    list[MemoryFact],
    PersonalityState,
    list[Any],
]:
    """Extract normalized turn inputs from a dict or Pydantic request payload."""
    if isinstance(request, dict):
        getter = request.get
    else:

        def getter(key: str, default: Any = None) -> Any:
            return getattr(request, key, default)

    session_id = getter("session_id")
    message = str(getter("message") or getter("prompt") or getter("intent") or "").strip()
    mood = getter("mood")
    context = getter("context") or {}
    time_of_day = getter("time_of_day")
    if not time_of_day and isinstance(context, dict):
        time_of_day = context.get("time_of_day")

    trigger_type = str(getter("trigger_type") or TriggerType.USER_CHAT.value)
    memories = _coerce_memories(getter("memories"))
    personality = _coerce_personality(getter("personality_state"), session_id=session_id)
    recent_turns = getter("recent_turns") or []
    if not isinstance(recent_turns, list):
        recent_turns = []
    return (
        session_id,
        message,
        mood,
        time_of_day,
        trigger_type,
        memories,
        personality,
        recent_turns,
    )


def _extract_study_mode(request: Any) -> str | bool | None:
    """Read optional study_mode from request top-level or context dict."""
    if isinstance(request, dict):
        top_level = request.get("study_mode")
        context = request.get("context")
    else:
        top_level = getattr(request, "study_mode", None)
        context = getattr(request, "context", None)
    if top_level is not None:
        return top_level  # type: ignore[no-any-return]
    if isinstance(context, dict):
        return context.get("study_mode")  # type: ignore[no-any-return]
    return None


def _read_optional_dict(request: Any, key: str) -> dict[str, Any] | None:
    """Read a mapping from request top-level or nested `request.context`."""
    if request is None:
        return None
    if isinstance(request, dict):
        val = request.get(key)
        ctx = request.get("context")
    else:
        val = getattr(request, key, None)
        ctx = getattr(request, "context", None)
    if val is None and isinstance(ctx, dict):
        val = ctx.get(key)
    return dict(val) if isinstance(val, dict) and val else None


def _extract_extra_context(
    request: Any = None,
    *,
    store_context: dict[str, Any] | None = None,
    streak_context: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    """Build optional `extra_context` for turns and proactive greetings."""
    extra: dict[str, Any] = {}
    resolved_store = (
        dict(store_context)
        if isinstance(store_context, dict) and store_context
        else _read_optional_dict(request, "store_context")
    )
    resolved_streak = (
        dict(streak_context)
        if isinstance(streak_context, dict) and streak_context
        else _read_optional_dict(request, "streak_context")
    )
    if resolved_store:
        extra["store_context"] = resolved_store
    if resolved_streak:
        extra["streak_context"] = resolved_streak
    return extra or None


def _prepare_reaction_inputs(
    memories: list[Any] | None,
    personality_state: PersonalityState | dict[str, Any] | None,
) -> tuple[list[MemoryFact], PersonalityState]:
    """Coerce memories and personality state consistently across non-chat triggers."""
    parsed_memories = _coerce_memories(memories)
    session_id = next((m.session_id for m in parsed_memories if m.session_id), None)
    parsed_personality = _coerce_personality(personality_state, session_id=session_id)
    return parsed_memories, parsed_personality


_STORE_REACTION_KINDS = {"purchase", "too_expensive_nudge", "equip"}
_STREAK_REACTION_KINDS = {
    "daily_progress",
    "goal_completed",
    "milestone_reached",
    "streak_comeback",
    "rest_day",
}
_STREAK_PROACTIVE_KINDS = {"streak_comeback", "rest_day"}
_FOCUS_CHECKIN_SIGNALS = {
    "cam_enabled",
    "drowsy",
    "eyes_closed",
    "yawning",
    "phone",
    "site_check",
    "tab_left",
    "head_turned",
    "away",
    "welcome_back",
    "drift_escalate",
    "false_alarm",
    "distress_care",
}
# What REBOT should do when the student answered a check-in with a button (#61).
# Without this the Author was only told about the signal and asked the same question again.
_FOCUS_CHECKIN_ACTION_INTENTS: dict[str, tuple[str, str]] = {
    "studying": (
        "Student confirmed they are studying. Thank them warmly and promise to stay quiet for a "
        "while. Do not ask another question.",
        "encouraging",
    ),
    "im_fine": (
        "Student said they are fine. Thank them warmly and promise to stay quiet for a while. "
        "Do not ask another question.",
        "encouraging",
    ),
    "just_a_break": (
        "Student chose to take a short break. Wish them a good break and say REBOT will be here "
        "when they are back. Do not ask another question.",
        "calm",
    ),
    "short_rest": (
        "Student chose a short rest. Wish them a restful break and say REBOT will be here when "
        "they are back. Do not ask another question.",
        "calm",
    ),
    "stretch": (
        "Student chose a stretch break. Cheer them on for a quick stretch and say REBOT will be "
        "here when they are back. Do not ask another question.",
        "calm",
    ),
    "play_game": (
        "Student chose a quick game in Games. Wish them fun and say check-ins pause while they "
        "play. Do not ask another question.",
        "excited",
    ),
    "not_now": (
        "Student said not now. Accept it kindly and give them space without asking again.",
        "calm",
    ),
    "allowlist_yes": (
        "Student asked REBOT to treat this site as a study site. Confirm warmly in one sentence.",
        "neutral",
    ),
    "allowlist_no": (
        "Student wants to allow this site just this once. Accept it kindly in one sentence.",
        "neutral",
    ),
}

_SAFE_CHECKIN_INT_KEYS = (
    "duration_sec",
    "checkins_today",
    "minutes_studied_today",
    "drift_count",
    "study_confirmations_for_host",
)


_HOSTNAME_RE = re.compile(
    r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$"
)


def _sanitize_hostname(raw_host: Any) -> str | None:
    """Extract a strict §11.1 hostname token only; never leak credentials, URLs, or schemes."""
    if not isinstance(raw_host, str):
        return None
    text = raw_host.strip().lower()
    if not text or any(ch.isspace() for ch in text) or text.startswith("data:") or "base64" in text:
        return None
    if "://" in text:
        scheme, rest = text.split("://", 1)
        if scheme not in {"http", "https"}:
            return None
        text = rest.split("/", 1)[0].split("?", 1)[0].split("#", 1)[0]
        if "@" in text:
            text = text.rsplit("@", 1)[-1]
    elif "@" in text or "/" in text or "?" in text or "#" in text:
        return None
    if ":" in text:
        host_part, port = text.split(":", 1)
        if not port.isdigit():
            return None
        text = host_part
    text = text.strip()
    if not text or len(text) > 100 or not _HOSTNAME_RE.match(text):
        return None
    return text


def _drift_escalation_intent(drift_count: Any) -> str:
    """The step of the gentle post-break drift escalation (#62): drift_count 1, 2, 3, again."""
    lead = "Student drifted to another site again soon after a break. Never scold. "
    count = drift_count if _is_plain_int(drift_count) and drift_count > 0 else 0
    if count == 0:
        return lead + (
            "Gently affirm today's effort, or offer Games, a lighter Study topic, or real rest."
        )
    step = (count - 1) % 3
    if step == 0:
        return lead + "Affirm the effort they've made today and invite them to ease back in."
    if step == 1:
        return lead + "Suggest a quick 2-minute round in Games to reset."
    return lead + "Offer switching to a lighter topic in Study, or taking a real rest for now."


def _normalize_focus_checkin_event(
    event: dict[str, Any],
) -> tuple[dict[str, Any], str, str]:
    """Whitelist sanitized text metadata for Focus Check-In orchestration (never images/URLs)."""
    raw_signal = str(event.get("signal") or event.get("kind") or "away").strip().lower()
    signal = raw_signal if raw_signal in _FOCUS_CHECKIN_SIGNALS else "away"
    normalized: dict[str, Any] = {"signal": signal}

    for key in _SAFE_CHECKIN_INT_KEYS:
        val = event.get(key)
        if _is_plain_int(val) and val >= 0:
            normalized[key] = val

    host = _sanitize_hostname(event.get("host"))
    if host:
        normalized["host"] = host

    action = str(event.get("action") or "").strip().lower()
    if action:
        normalized["action"] = action[:40]

    tuning_hint = str(event.get("tuning_hint") or "").strip()
    lowered_hint = tuning_hint.lower()
    if (
        tuning_hint
        and "://" not in lowered_hint
        and not lowered_hint.startswith("data:")
        and "base64" not in lowered_hint
    ):
        normalized["tuning_hint"] = tuning_hint[:120]

    mood = str(event.get("mood") or "").strip().lower()
    if mood:
        normalized["mood"] = mood[:32]

    offer_allowlist = event.get("offer_allowlist") is True and bool(host)
    if offer_allowlist:
        normalized["offer_allowlist"] = True

    if action == "false_alarm" or signal == "false_alarm":
        intent = (
            "Student marked the focus check-in as a false alarm. Give a light, warm apology "
            "without blaming them and acknowledge any tuning preference."
        )
        mood_hint = "neutral"
    elif offer_allowlist:
        intent = (
            f"Student has said '{host}' is for studying several times. Kindly ask whether REBOT "
            "should add it to their allowlist so she won't check in there."
        )
        mood_hint = "curious"
    elif action in _FOCUS_CHECKIN_ACTION_INTENTS:
        intent, mood_hint = _FOCUS_CHECKIN_ACTION_INTENTS[action]
    elif signal == "cam_enabled":
        intent = "Focus camera just turned on cleanly. Reassure the student warmly."
        mood_hint = "neutral"
    elif signal in {"drowsy", "eyes_closed", "yawning"}:
        intent = (
            "Student looks drowsy or sleepy. Gently offer a stretch, a 2-minute break in Games, "
            "or a short rest without scolding."
        )
        mood_hint = "tired"
    elif signal == "phone":
        intent = (
            "Student may be looking at their phone. Kindly ask if they are studying or "
            "taking a little break."
        )
        mood_hint = "curious"
    elif signal == "site_check":
        intent = (
            f"Student is on hostname '{host or 'another site'}'. Kindly ask without judgment "
            "if this is for studying or a little break."
        )
        mood_hint = "curious"
    elif signal == "tab_left":
        intent = "Student stepped away from the Focus tab. Check in warmly without lecturing."
        mood_hint = "curious"
    elif signal == "welcome_back":
        intent = "Student just returned to their desk. Welcome them back warmly."
        mood_hint = "neutral"
    elif signal == "drift_escalate":
        intent = _drift_escalation_intent(normalized.get("drift_count"))
        mood_hint = "encouraging"
    elif signal == "distress_care":
        intent = (
            "Student may be genuinely distressed. Respond with calm empathy and gently suggest "
            "taking real care or talking with a trusted adult."
        )
        mood_hint = "stressed"
    else:
        intent = "Student has been away or turned away. Check in softly and give them space."
        mood_hint = "calm"

    return normalized, intent, mood_hint


def _is_plain_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _normalize_store_event(event: dict[str, Any]) -> tuple[dict[str, Any], str]:
    raw_kind = str(event.get("kind") or "purchase").strip().lower()
    kind = raw_kind if raw_kind in _STORE_REACTION_KINDS else "purchase"
    normalized = {k: v for k, v in event.items() if v is not None}
    normalized["kind"] = kind

    if (
        "coins_needed" not in normalized
        and _is_plain_int(normalized.get("price"))
        and _is_plain_int(normalized.get("coins"))
    ):
        normalized["coins_needed"] = max(0, int(normalized["price"]) - int(normalized["coins"]))

    item_name = str(normalized.get("item_name") or "new item").strip()
    if kind == "purchase":
        intent = f"Student just bought '{item_name}' for REBOT! Celebrate warmly and thank them."
    elif kind == "equip":
        intent = f"Student equipped '{item_name}' on REBOT. React playfully to wearing it."
    else:
        needed = normalized.get("coins_needed")
        needed_note = f" ({needed} coins needed)" if _is_plain_int(needed) else ""
        intent = (
            f"Student wants '{item_name}'{needed_note} but needs more study coins. "
            "Encourage them warmly with how close they are."
        )
    return normalized, intent


def _normalize_streak_event(event: dict[str, Any]) -> tuple[dict[str, Any], str, TriggerType]:
    raw_kind = str(event.get("kind") or "daily_progress").strip().lower()
    kind = raw_kind if raw_kind in _STREAK_REACTION_KINDS else "daily_progress"
    normalized = {k: v for k, v in event.items() if v is not None}
    normalized["kind"] = kind

    trigger = (
        TriggerType.PROACTIVE_MEMORY if kind in _STREAK_PROACTIVE_KINDS else TriggerType.FOCUS_TIMER
    )
    streak_days = normalized.get("current_streak")
    today_min = normalized.get("today_minutes")
    goal_min = normalized.get("daily_goal_minutes") or 60
    milestone_days = normalized.get("milestone_days")

    if kind == "goal_completed":
        intent = f"Student completed today's {goal_min}-minute study goal (Day {streak_days})."
    elif kind == "milestone_reached":
        intent = (
            f"Student reached a {milestone_days or streak_days}-day study streak milestone! "
            "Celebrate bonus coins and rewards."
        )
    elif kind == "streak_comeback":
        intent = (
            "Student returned after missing a study day and earned a comeback bonus. "
            "Encourage gently without shaming."
        )
    elif kind == "rest_day":
        intent = (
            f"Student activated their weekly protected rest day (Day {streak_days}). "
            "Support healthy balance."
        )
    else:
        intent = (
            f"Student made focus study progress ({today_min} of {goal_min} minutes today). "
            "Encourage finishing today's goal."
        )
    return normalized, intent, trigger


def _make_step(
    *,
    step_index: int,
    agent: AgentName,
    status: str,
    attempt: int,
    duration_ms: int,
    summary: str,
    errors: list[str] | None = None,
) -> AgentTraceStep:
    return AgentTraceStep(
        step_index=step_index,
        agent=agent,
        status=status,  # type: ignore[arg-type]
        attempt=attempt,
        duration_ms=duration_ms,
        summary=summary,
        errors=errors or [],
    )


def _iter_pipeline_events(
    *,
    session_id: str | None,
    intent: str,
    user_msg: str,
    user_mood: str | None,
    time_of_day: str | None,
    trigger_type: TriggerType | str,
    memories: list[MemoryFact],
    personality_state: PersonalityState,
    extract_new_memories: bool,
    llm_client: LLMClient | None = None,
    memory_limit: int = 8,
    recent_turns: list[Any] | None = None,
    deadline_sec: float = PIPELINE_DEADLINE_SEC,
    study_mode: str | bool | None = None,
    extra_context: dict[str, Any] | None = None,
) -> Iterator[AgentTraceStep | OrchestratorResponse]:
    """Run Memory -> Personality -> Author<->Tester -> Memory and yield trace steps + result."""
    client = llm_client or LLMClient()
    pipeline_started = time.perf_counter()
    trace: list[AgentTraceStep] = []

    def emit(
        agent: AgentName,
        status: str,
        attempt: int,
        started: float,
        summary: str,
        errors: list[str] | None = None,
    ) -> AgentTraceStep:
        step = _make_step(
            step_index=len(trace),
            agent=agent,
            status=status,
            attempt=attempt,
            duration_ms=_elapsed_ms(started),
            summary=summary,
            errors=errors,
        )
        trace.append(step)
        return step

    # 1. Memory (read)
    t_mem = time.perf_counter()
    relevant_memories = select_relevant_memories(
        query=intent or user_msg,
        all_memories=memories,
        limit=memory_limit,
    )
    yield emit(
        "memory",
        "completed",
        1,
        t_mem,
        f"Selected {len(relevant_memories)} relevant memory fact(s) from {len(memories)}.",
    )

    # 2. Personality
    t_pers = time.perf_counter()
    updated_personality = update_personality(
        current_state=personality_state,
        user_mood=user_mood,
        user_msg=user_msg,
        time_of_day=time_of_day,
    )
    yield emit(
        "personality",
        "completed",
        1,
        t_pers,
        f"Updated REBOT mood to '{updated_personality.mood}' "
        f"(energy={updated_personality.energy}).",
    )

    # 3. Author <-> Tester bounded retry loop (up to MAX_RETRIES = 3)
    feedback: list[str] | None = None
    final_behavior: BehaviorJSON | None = None
    validation_status = "fallback"
    retry_count = 0

    for retry_idx in range(MAX_RETRIES + 1):
        if retry_idx > 0 and (time.perf_counter() - pipeline_started) >= deadline_sec:
            break
        attempt = retry_idx + 1
        t_auth = time.perf_counter()
        try:
            draft = draft_behavior(
                intent=intent,
                personality=updated_personality,
                memories=relevant_memories,
                tester_feedback=feedback,
                trigger_type=trigger_type,
                llm_client=client,
                recent_turns=recent_turns,
                study_mode=study_mode,
                extra_context=extra_context,
            )
        except AuthorUnavailableError as exc:
            yield emit(
                "author",
                "fallback",
                attempt,
                t_auth,
                "LLM provider unavailable; switching to safe fallback behavior.",
                errors=[str(exc)],
            )
            retry_count = retry_idx
            break
        except AuthorDraftError as exc:
            yield emit(
                "author",
                "completed",
                attempt,
                t_auth,
                "Drafted candidate behavior with schema errors.",
            )
            t_test = time.perf_counter()
            yield emit(
                "tester",
                "failed",
                attempt,
                t_test,
                f"Rejected draft due to {len(exc.errors)} schema error(s).",
                errors=exc.errors,
            )
            feedback = exc.errors
            retry_count = retry_idx
            continue

        yield emit(
            "author",
            "completed",
            attempt,
            t_auth,
            f"Drafted behavior '{draft.name}'.",
        )

        t_test = time.perf_counter()
        validation = validate_behavior(draft)
        if validation.passed:
            yield emit(
                "tester",
                "passed",
                attempt,
                t_test,
                "All safety and schema checks passed.",
            )
            final_behavior = draft
            validation_status = "passed"
            retry_count = retry_idx
            break

        yield emit(
            "tester",
            "failed",
            attempt,
            t_test,
            f"Rejected draft with {len(validation.errors)} safety violation(s).",
            errors=validation.errors,
        )
        feedback = validation.errors
        retry_count = retry_idx

    if final_behavior is None:
        t_fb = time.perf_counter()
        final_behavior = SAFE_FALLBACK_BEHAVIOR.model_copy(deep=True)
        validation_status = "fallback"
        yield emit(
            "orchestrator",
            "fallback",
            retry_count + 1,
            t_fb,
            f"Emitted SAFE_FALLBACK_BEHAVIOR after {retry_count} retry attempt(s).",
        )

    # 4. Memory (write)
    memory_updates: list[MemoryFact] = []
    within_budget = (time.perf_counter() - pipeline_started) < deadline_sec
    if extract_new_memories and user_msg.strip() and within_budget:
        t_write = time.perf_counter()
        try:
            memory_updates = extract_memories(
                user_msg=user_msg,
                assistant_msg=final_behavior.dialogue,
                existing_memories=memories,
                llm_client=client,
                session_id=session_id,
            )
        except Exception as exc:
            logger.warning("Memory extraction failed safely: %s", exc)
            memory_updates = []
        yield emit(
            "memory",
            "completed",
            1,
            t_write,
            f"Extracted {len(memory_updates)} memory update(s).",
        )

    yield OrchestratorResponse(
        behavior=final_behavior,
        validation_status=validation_status,  # type: ignore[arg-type]
        retry_count=retry_count,
        personality_state=updated_personality,
        trace=trace,
        memory_updates=memory_updates,
    )


def _consume_pipeline(
    generator: Iterator[AgentTraceStep | OrchestratorResponse],
) -> OrchestratorResponse:
    last_item: AgentTraceStep | OrchestratorResponse | None = None
    for item in generator:
        last_item = item
    if not isinstance(last_item, OrchestratorResponse):
        raise RuntimeError("Orchestrator pipeline ended without an OrchestratorResponse.")
    return last_item


def _next_or_done(
    generator: Iterator[AgentTraceStep | OrchestratorResponse],
) -> AgentTraceStep | OrchestratorResponse | object:
    return next(generator, _STREAM_DONE)


def run_turn(
    request: Any,
    *,
    llm_client: LLMClient | None = None,
    deadline_sec: float = PIPELINE_DEADLINE_SEC,
    study_mode: str | bool | None = None,
    store_context: dict[str, Any] | None = None,
    streak_context: dict[str, Any] | None = None,
) -> OrchestratorResponse:
    """Execute one full multi-agent turn synchronously and return OrchestratorResponse."""
    (
        session_id,
        message,
        mood,
        time_of_day,
        trigger_type,
        memories,
        personality,
        recent_turns,
    ) = _extract_request_fields(request)
    resolved_study_mode = study_mode if study_mode is not None else _extract_study_mode(request)
    extra_context = _extract_extra_context(
        request, store_context=store_context, streak_context=streak_context
    )

    return _consume_pipeline(
        _iter_pipeline_events(
            session_id=session_id,
            intent=message,
            user_msg=message,
            user_mood=mood,
            time_of_day=time_of_day,
            trigger_type=trigger_type,
            memories=memories,
            personality_state=personality,
            extract_new_memories=True,
            llm_client=llm_client,
            recent_turns=recent_turns,
            deadline_sec=deadline_sec,
            study_mode=resolved_study_mode,
            extra_context=extra_context,
        )
    )


async def stream_turn(
    request: Any,
    *,
    llm_client: LLMClient | None = None,
    deadline_sec: float = PIPELINE_DEADLINE_SEC,
    study_mode: str | bool | None = None,
    store_context: dict[str, Any] | None = None,
    streak_context: dict[str, Any] | None = None,
) -> AsyncIterator[AgentTraceStep | OrchestratorResponse]:
    """Stream AgentTraceStep events in real time, ending with the full OrchestratorResponse."""
    (
        session_id,
        message,
        mood,
        time_of_day,
        trigger_type,
        memories,
        personality,
        recent_turns,
    ) = _extract_request_fields(request)
    resolved_study_mode = study_mode if study_mode is not None else _extract_study_mode(request)
    extra_context = _extract_extra_context(
        request, store_context=store_context, streak_context=streak_context
    )

    gen = _iter_pipeline_events(
        session_id=session_id,
        intent=message,
        user_msg=message,
        user_mood=mood,
        time_of_day=time_of_day,
        trigger_type=trigger_type,
        memories=memories,
        personality_state=personality,
        extract_new_memories=True,
        llm_client=llm_client,
        recent_turns=recent_turns,
        deadline_sec=deadline_sec,
        study_mode=resolved_study_mode,
        extra_context=extra_context,
    )

    while True:
        item = await asyncio.to_thread(_next_or_done, gen)
        if item is _STREAM_DONE:
            break
        yield item  # type: ignore[misc]


def run_proactive_greeting(
    memories: list[Any],
    personality_state: PersonalityState | dict[str, Any] | None = None,
    time_of_day: str | None = None,
    *,
    llm_client: LLMClient | None = None,
    store_context: dict[str, Any] | None = None,
    streak_context: dict[str, Any] | None = None,
) -> OrchestratorResponse:
    """Generate a personalized returning-user greeting or first-visit onboarding opener."""
    parsed_memories, parsed_personality = _prepare_reaction_inputs(memories, personality_state)

    has_quiz_memory = any(
        m.key.lower() == "weak_topic" or m.category in {"subject", "goal"} for m in parsed_memories
    )
    if parsed_memories and has_quiz_memory:
        intent = (
            "Returning student just opened REBOT. Greet them warmly, reference stored memories "
            "(name, weak_topic, subject, exam goal, Simon Says), and offer a 60-second recall quiz."
        )
    elif parsed_memories:
        intent = (
            "Returning student just opened REBOT. Greet them warmly and reference their stored "
            "memories such as past Simon Says games or study subjects."
        )
    else:
        intent = (
            "First-time student opened REBOT with empty memory. Give a warm onboarding greeting "
            "asking their name and what they want to study."
        )

    return _consume_pipeline(
        _iter_pipeline_events(
            session_id=parsed_personality.session_id,
            intent=intent,
            user_msg="",
            user_mood=None,
            time_of_day=time_of_day,
            trigger_type=TriggerType.PROACTIVE_MEMORY,
            memories=parsed_memories,
            personality_state=parsed_personality,
            extract_new_memories=False,
            llm_client=llm_client,
            memory_limit=5,
            extra_context=_extract_extra_context(
                None, store_context=store_context, streak_context=streak_context
            ),
        )
    )


def run_surprise_me(
    memories: list[Any],
    personality_state: PersonalityState | dict[str, Any] | None = None,
    *,
    mood: str | None = None,
    llm_client: LLMClient | None = None,
    recent_surprises: list[str] | None = None,
    rotation_index: int | None = None,
) -> OrchestratorResponse:
    """Run the validated multi-agent pipeline with trigger_type='surprise_me'."""
    parsed_memories, parsed_personality = _prepare_reaction_inputs(memories, personality_state)

    extra_context: dict[str, Any] = {}
    if recent_surprises is not None:
        extra_context["recent_surprises"] = list(recent_surprises)
    if rotation_index is not None:
        extra_context["rotation_index"] = rotation_index

    return _consume_pipeline(
        _iter_pipeline_events(
            session_id=parsed_personality.session_id,
            intent=(
                "Surprise the student with an unexpected brain-break riddle or playful activity."
            ),
            user_msg="",
            user_mood=mood or "bored",
            time_of_day=None,
            trigger_type=TriggerType.SURPRISE_ME,
            memories=parsed_memories,
            personality_state=parsed_personality,
            extract_new_memories=False,
            llm_client=llm_client,
            memory_limit=6,
            extra_context=extra_context or None,
        )
    )


def run_store_reaction(
    event: dict[str, Any],
    memories: list[Any] | None = None,
    personality_state: PersonalityState | dict[str, Any] | None = None,
    *,
    llm_client: LLMClient | None = None,
    deadline_sec: float = PIPELINE_DEADLINE_SEC,
) -> OrchestratorResponse:
    """Generate a Tester-validated celebration or coin nudge for a Store interaction."""
    parsed_memories, parsed_personality = _prepare_reaction_inputs(memories, personality_state)
    normalized_event, intent = _normalize_store_event(event)
    mood_hint = "excited" if normalized_event["kind"] == "purchase" else "encouraging"

    return _consume_pipeline(
        _iter_pipeline_events(
            session_id=parsed_personality.session_id,
            intent=intent,
            user_msg="",
            user_mood=mood_hint,
            time_of_day=None,
            trigger_type=TriggerType.PROACTIVE_MEMORY,
            memories=parsed_memories,
            personality_state=parsed_personality,
            extract_new_memories=False,
            llm_client=llm_client,
            memory_limit=4,
            deadline_sec=deadline_sec,
            extra_context={"store_event": normalized_event},
        )
    )


def run_streak_reaction(
    event: dict[str, Any],
    memories: list[Any] | None = None,
    personality_state: PersonalityState | dict[str, Any] | None = None,
    *,
    llm_client: LLMClient | None = None,
    deadline_sec: float = PIPELINE_DEADLINE_SEC,
) -> OrchestratorResponse:
    """Generate a Tester-validated celebration or supportive nudge for a Streak event."""
    parsed_memories, parsed_personality = _prepare_reaction_inputs(memories, personality_state)
    normalized_event, intent, trigger = _normalize_streak_event(event)
    kind = normalized_event["kind"]
    mood_hint = (
        "excited"
        if kind in {"goal_completed", "milestone_reached"}
        else ("calm" if kind == "rest_day" else "encouraging")
    )

    return _consume_pipeline(
        _iter_pipeline_events(
            session_id=parsed_personality.session_id,
            intent=intent,
            user_msg="",
            user_mood=mood_hint,
            time_of_day=None,
            trigger_type=trigger,
            memories=parsed_memories,
            personality_state=parsed_personality,
            extract_new_memories=False,
            llm_client=llm_client,
            memory_limit=4,
            deadline_sec=deadline_sec,
            extra_context={"streak_event": normalized_event},
        )
    )


def run_focus_checkin_reaction(
    event: dict[str, Any],
    memories: list[Any] | None = None,
    personality_state: PersonalityState | dict[str, Any] | None = None,
    *,
    llm_client: LLMClient | None = None,
    deadline_sec: float = PIPELINE_DEADLINE_SEC,
) -> OrchestratorResponse:
    """Generate a warm, non-judgmental BehaviorJSON check-in for Focus Awareness events."""
    parsed_memories, parsed_personality = _prepare_reaction_inputs(memories, personality_state)
    normalized_event, intent, mood_hint = _normalize_focus_checkin_event(event)

    return _consume_pipeline(
        _iter_pipeline_events(
            session_id=parsed_personality.session_id,
            intent=intent,
            user_msg="",
            user_mood=mood_hint,
            time_of_day=None,
            trigger_type=TriggerType.FOCUS_TIMER,
            memories=parsed_memories,
            personality_state=parsed_personality,
            extract_new_memories=False,
            llm_client=llm_client,
            memory_limit=4,
            deadline_sec=deadline_sec,
            extra_context={"focus_checkin_event": normalized_event},
        )
    )


_QUIZ_SYSTEM_PROMPT = (
    "You are REBOT's Quiz Generator. Return ONLY a JSON object with keys "
    "'topic' (string) and 'questions' (list). Each question must have exact keys: "
    "'id' (string), 'prompt' (concise question), 'options' (3 to 4 distinct non-empty strings), "
    "'correct_index' (integer 0..len(options)-1), and 'explanation' (1 short friendly sentence)."
)


def run_quiz_questions_generate(
    topic: str,
    count: int = 8,
    difficulty: str = "mixed",
    memories: list[Any] | None = None,
    *,
    llm_client: LLMClient | None = None,
) -> dict[str, Any]:
    """Generate schema-valid trivia questions for Quick Quiz Dash with offline fallback."""
    client = llm_client or LLMClient()
    clean_topic = normalize_quiz_topic(topic)
    clamped_count = clamp_quiz_count(count)
    clean_difficulty = normalize_quiz_difficulty(difficulty)
    parsed_memories = _coerce_memories(memories)

    user_payload = {
        "topic": clean_topic,
        "count": clamped_count,
        "difficulty": clean_difficulty,
        "memories": [
            {"category": m.category, "key": m.key, "value": m.value} for m in parsed_memories[:4]
        ],
    }
    call_context = {
        "topic": clean_topic,
        "count": clamped_count,
        "difficulty": clean_difficulty,
    }

    try:
        raw = client.generate_json(
            system_prompt=_QUIZ_SYSTEM_PROMPT,
            user_prompt=json.dumps(user_payload, ensure_ascii=False),
            task="quiz_generate",
            context=call_context,
            fallback_on_error=False,
        )
    except Exception as exc:
        logger.warning("Quiz generation failed; using deterministic offline bank (%s).", exc)
        return {
            "topic": clean_topic,
            "source": "mock" if client.is_mock else "fallback",
            "questions": build_offline_quiz_questions(clean_topic, clamped_count, clean_difficulty),
        }

    return sanitize_quiz_payload(
        raw,
        topic=clean_topic,
        count=clamped_count,
        difficulty=clean_difficulty,
        is_mock=client.is_mock,
    )
