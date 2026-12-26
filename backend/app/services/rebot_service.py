"""Application service coordinating SQLite persistence, REBOT orchestrator, and fallbacks."""

from __future__ import annotations

import asyncio
import inspect
import logging
import os
import sys
import threading
import time
from collections import OrderedDict, deque
from collections.abc import AsyncIterator, Callable
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any, Literal, Protocol
from uuid import uuid4

from pydantic import BaseModel, Field

from app.economy_config import COMEBACK_BONUS_COINS, STORE_CATALOG, get_catalog_item
from app.schemas.activities import (
    MAX_HOST_LIST_SIZE,
    AwarenessAction,
    AwarenessSignal,
    FocusAwarenessCheckinResponse,
    QuickReplyOption,
    QuizDifficulty,
    QuizGenerateResponse,
    QuizQuestion,
)
from app.schemas.chat import (
    SAFE_FALLBACK_BEHAVIOR,
    AgentTraceStep,
    BehaviorJSON,
    ChatRequest,
    ChatResponse,
    MemoryCategory,
    MemoryFact,
    PersonalityState,
    ProactiveResponse,
    ReactionPayload,
    SurpriseRequest,
    SurpriseResponse,
    ValidationStatus,
)
from app.schemas.store import StoreReactionKind
from app.schemas.streaks import RewardSummary, StreakStatusResponse

StreakReactionKind = Literal[
    "daily_progress",
    "goal_completed",
    "milestone_reached",
    "streak_comeback",
    "rest_day",
]

logger = logging.getLogger(__name__)

_VALID_MEMORY_CATEGORIES = frozenset(category.value for category in MemoryCategory)
_SOCRATIC_STUDY_MODES = frozenset({"socratic", "study", "tutor", "true", "on"})
_PROACTIVE_MEMORY_LIMIT = 50
_MAX_SURPRISE_SESSIONS = 256
_MAX_RECENT_SURPRISES = 6

_surprise_lock = threading.Lock()
_surprise_state: OrderedDict[str, tuple[int, deque[str]]] = OrderedDict()

_PROVIDER_KEY_ENV: dict[str, str] = {
    "google": "GOOGLE_API_KEY",
    "openai": "OPENAI_API_KEY",
    "anthropic": "ANTHROPIC_API_KEY",
}


def _utc_now_iso() -> str:
    """Return an ISO-8601 UTC timestamp string with millisecond precision."""
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _new_run_id() -> str:
    """Generate a unique run identifier."""
    return f"run_{uuid4().hex[:12]}"


def _ensure_repo_root_on_path() -> None:
    """Ensure the repository root is importable when running from backend/."""
    repo_root = Path(__file__).resolve().parents[3]
    if (repo_root / "agents").is_dir():
        root_str = str(repo_root)
        if root_str not in sys.path:
            sys.path.insert(0, root_str)


def _load_default_orchestrator() -> Any | None:
    """Lazily import agents.src.orchestrator when available."""
    _ensure_repo_root_on_path()
    try:
        from agents.src import orchestrator  # type: ignore[import-not-found]
    except ImportError:
        return None
    return orchestrator


class MemoryRepositoryProtocol(Protocol):
    """Minimal repository contract required by RebotService (matches PR-04 MemoryRepository)."""

    def list_memories(self, session_id: str, limit: int | None = None) -> list[Any]: ...

    def get_top_memories(self, session_id: str, limit: int = 10) -> list[Any]: ...

    def upsert_memory(
        self,
        *,
        session_id: str,
        category: Any,
        key: str,
        value: str,
        confidence: float = 1.0,
    ) -> Any: ...

    def get_personality_state(self, session_id: str) -> Any: ...

    def upsert_personality_state(
        self,
        *,
        session_id: str,
        mood: str,
        energy: int,
        playfulness: int,
        warmth: int,
    ) -> Any: ...

    def add_conversation_turn(
        self,
        *,
        session_id: str,
        role: str,
        content: str,
        mood: str | None = None,
    ) -> Any: ...

    def get_recent_turns(self, session_id: str, limit: int = 20) -> list[Any]: ...


class StoreRepositoryProtocol(Protocol):
    """Minimal Store repository contract used by RebotService for economy context."""

    def get_state(self, session_id: str) -> Any: ...


class StreaksRepositoryProtocol(Protocol):
    """Minimal Streaks repository contract used by RebotService for streak context."""

    def get_status(
        self,
        *,
        session_id: str,
        local_date: str | None = None,
        timezone_offset_min: int | None = None,
    ) -> Any: ...


class ActivitiesRepositoryProtocol(Protocol):
    """Minimal Activities repository contract used by RebotService for Focus Awareness."""

    def get_awareness_settings(
        self,
        *,
        session_id: str,
        local_date: str | None = None,
        timezone_offset_min: int | None = None,
    ) -> Any: ...

    def log_awareness_checkin(
        self,
        *,
        session_id: str,
        increment_checkin: bool = True,
        tuning_hint: str | None = None,
        local_date: str | None = None,
        timezone_offset_min: int | None = None,
    ) -> Any: ...

    def update_awareness_settings(
        self,
        *,
        session_id: str,
        focus_cam_enabled: bool | None = None,
        screen_watch_enabled: bool | None = None,
        thresholds: Any | None = None,
        allowlist: list[str] | None = None,
        blocklist: list[str] | None = None,
        local_date: str | None = None,
        timezone_offset_min: int | None = None,
    ) -> Any: ...


class _InMemoryFallbackRepository:
    """Lightweight fallback store used only if PR-04 MemoryRepository is not yet present."""

    def __init__(self) -> None:
        self._memories: dict[str, dict[str, MemoryFact]] = {}
        self._personality: dict[str, PersonalityState] = {}
        self._turns: dict[str, list[dict[str, Any]]] = {}

    def list_memories(self, session_id: str, limit: int | None = None) -> list[MemoryFact]:
        items = list(self._memories.get(session_id, {}).values())
        items.sort(key=lambda item: item.updated_at, reverse=True)
        return items[:limit] if limit is not None else items

    def get_top_memories(self, session_id: str, limit: int = 10) -> list[MemoryFact]:
        items = list(self._memories.get(session_id, {}).values())
        items.sort(key=lambda item: (item.confidence, item.updated_at), reverse=True)
        return items[:limit]

    def upsert_memory(
        self,
        *,
        session_id: str,
        category: Any,
        key: str,
        value: str,
        confidence: float = 1.0,
    ) -> MemoryFact:
        session_bucket = self._memories.setdefault(session_id, {})
        existing = session_bucket.get(key)
        fact = MemoryFact(
            id=existing.id if existing else f"mem_{uuid4().hex[:12]}",
            session_id=session_id,
            category=str(getattr(category, "value", category)),
            key=key,
            value=value,
            confidence=confidence,
            updated_at=_utc_now_iso(),
        )
        session_bucket[key] = fact
        return fact

    def get_personality_state(self, session_id: str) -> PersonalityState:
        state = self._personality.get(session_id)
        if state is not None:
            return state
        return PersonalityState(session_id=session_id, updated_at=_utc_now_iso())

    def upsert_personality_state(
        self,
        *,
        session_id: str,
        mood: str,
        energy: int,
        playfulness: int,
        warmth: int,
    ) -> PersonalityState:
        state = PersonalityState(
            session_id=session_id,
            mood=mood,
            energy=energy,
            playfulness=playfulness,
            warmth=warmth,
            updated_at=_utc_now_iso(),
        )
        self._personality[session_id] = state
        return state

    def add_conversation_turn(
        self,
        *,
        session_id: str,
        role: str,
        content: str,
        mood: str | None = None,
    ) -> dict[str, Any]:
        turn = {
            "id": f"turn_{uuid4().hex[:12]}",
            "session_id": session_id,
            "role": role,
            "content": content,
            "mood": mood,
            "created_at": _utc_now_iso(),
        }
        self._turns.setdefault(session_id, []).append(turn)
        return turn

    def get_recent_turns(self, session_id: str, limit: int = 20) -> list[dict[str, Any]]:
        turns = self._turns.get(session_id, [])
        return turns[-limit:] if limit > 0 else []


_SHARED_FALLBACK_REPO = _InMemoryFallbackRepository()


def get_default_memory_repo() -> MemoryRepositoryProtocol:
    """Return Samiti's SQLite MemoryRepository if available, else an in-memory fallback."""
    try:
        from app.repositories.memory_repo import MemoryRepository  # type: ignore[import-not-found]
    except ImportError:
        return _SHARED_FALLBACK_REPO
    # Schema is created once by the app lifespan (init_db); skip per-request DDL.
    return MemoryRepository(initialize=False)


def get_default_store_repo(db_path: str | Path | None = None) -> StoreRepositoryProtocol | None:
    """Return SQLite StoreRepository bound to `db_path` (or configured default)."""
    try:
        from app.repositories.store_repo import StoreRepository  # type: ignore[import-not-found]
    except ImportError:
        return None
    return StoreRepository(db_path=db_path, initialize=False)


def get_default_streaks_repo(db_path: str | Path | None = None) -> StreaksRepositoryProtocol | None:
    """Return SQLite StreaksRepository bound to `db_path` (or configured default)."""
    try:
        from app.repositories.streaks_repo import (
            StreaksRepository,  # type: ignore[import-not-found]
        )
    except ImportError:
        return None
    return StreaksRepository(db_path=db_path, initialize=False)


def get_default_activities_repo(
    db_path: str | Path | None = None,
) -> ActivitiesRepositoryProtocol | None:
    """Return SQLite ActivitiesRepository bound to `db_path` (or configured default)."""
    try:
        from app.repositories.activities_repo import (
            ActivitiesRepository,  # type: ignore[import-not-found]
        )
    except ImportError:
        return None
    return ActivitiesRepository(db_path=db_path, initialize=False)


class OrchestratorTurnPayload(BaseModel):
    """Flexible request payload passed to orchestrator.run_turn / stream_turn."""

    session_id: str
    message: str
    mood: str | None = None
    study_mode: str | bool | None = None
    context: dict[str, Any] = Field(default_factory=dict)
    trigger_type: str = "user_chat"
    memories: list[dict[str, Any]] = Field(default_factory=list)
    personality_state: dict[str, Any] = Field(default_factory=dict)
    recent_turns: list[dict[str, Any]] = Field(default_factory=list)
    store_context: dict[str, Any] | None = None
    streak_context: dict[str, Any] | None = None

    def get(self, key: str, default: Any = None) -> Any:
        """Allow dict-like .get() access in orchestrator implementations."""
        return getattr(self, key, default)

    def __getitem__(self, key: str) -> Any:
        """Allow dict-like [] access in orchestrator implementations."""
        if hasattr(self, key):
            return getattr(self, key)
        raise KeyError(key)


class _NormalizedOrchestratorResult(BaseModel):
    """Normalized output extracted from arbitrary orchestrator return types."""

    dialogue: str
    behavior: BehaviorJSON
    validation_status: ValidationStatus
    retry_count: int = 0
    trace: list[AgentTraceStep] = Field(default_factory=list)
    memory_updates: list[dict[str, Any]] = Field(default_factory=list)
    personality_state: dict[str, Any] | None = None
    referenced_memories: list[dict[str, Any]] = Field(default_factory=list)


def _to_plain_dict(obj: Any) -> dict[str, Any]:
    """Convert a Pydantic model, object, or mapping into a plain dict."""
    if isinstance(obj, dict):
        return dict(obj)
    if hasattr(obj, "model_dump"):
        return obj.model_dump()
    if hasattr(obj, "__dict__"):
        return dict(obj.__dict__)
    raise TypeError(f"Unsupported object type for conversion: {type(obj)!r}")


def _normalize_memory_category(raw_category: Any) -> str:
    """Coerce an arbitrary category value into a valid MemoryCategory string."""
    raw_value = getattr(raw_category, "value", raw_category)
    candidate = str(raw_value or MemoryCategory.PREFERENCE.value).strip().lower()
    if candidate in _VALID_MEMORY_CATEGORIES:
        return candidate
    return MemoryCategory.PREFERENCE.value


def _clamp_int(value: Any, default: int, low: int = 0, high: int = 100) -> int:
    """Parse an integer trait value and clamp it within [low, high]."""
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return default
    return max(low, min(high, parsed))


def _clamp_confidence(value: Any, default: float = 1.0) -> float:
    """Parse a memory confidence score and clamp it within [0.0, 1.0]."""
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return default
    return max(0.0, min(1.0, parsed))


def _to_memory_fact(item: Any, fallback_session_id: str) -> MemoryFact:
    """Normalize a memory object or dict into backend MemoryFact."""
    data = _to_plain_dict(item)
    return MemoryFact(
        id=str(data.get("id") or f"mem_{uuid4().hex[:12]}"),
        session_id=str(data.get("session_id") or fallback_session_id),
        category=_normalize_memory_category(data.get("category")),
        key=str(data["key"]),
        value=str(data["value"]),
        confidence=_clamp_confidence(data.get("confidence", 1.0)),
        updated_at=str(data.get("updated_at") or _utc_now_iso()),
    )


def _to_personality_state(item: Any, fallback_session_id: str) -> PersonalityState:
    """Normalize a personality object or dict into backend PersonalityState."""
    data = _to_plain_dict(item)
    return PersonalityState(
        session_id=str(data.get("session_id") or fallback_session_id),
        mood=str(data.get("mood") or "curious"),
        energy=_clamp_int(data.get("energy"), 70),
        playfulness=_clamp_int(data.get("playfulness"), 70),
        warmth=_clamp_int(data.get("warmth"), 90),
        updated_at=str(data.get("updated_at") or _utc_now_iso()),
    )


def _to_trace_step(item: Any, default_index: int = 0) -> AgentTraceStep:
    """Normalize a trace step object or dict into AgentTraceStep."""
    data = _to_plain_dict(item)
    return AgentTraceStep(
        step_index=int(data.get("step_index", default_index)),
        agent=data.get("agent", "orchestrator"),
        status=data.get("status", "completed"),
        attempt=int(data.get("attempt", 1)),
        duration_ms=int(data.get("duration_ms", 0)),
        summary=str(data.get("summary", "")),
        errors=[str(err) for err in data.get("errors", [])],
    )


def _has_configured_llm_key() -> bool:
    """Return True when LLM_PROVIDER=mock or the selected provider key is non-empty."""
    provider = os.getenv("LLM_PROVIDER", "google").strip().lower()
    if provider == "mock":
        return True
    env_var = _PROVIDER_KEY_ENV.get(provider)
    if env_var is None:
        return bool(
            os.getenv("GOOGLE_API_KEY", "").strip()
            or os.getenv("OPENAI_API_KEY", "").strip()
            or os.getenv("ANTHROPIC_API_KEY", "").strip()
        )
    return bool(os.getenv(env_var, "").strip())


def _safe_fallback_behavior(dialogue: str) -> BehaviorJSON:
    """Clone SAFE_FALLBACK_BEHAVIOR with the provided companion dialogue."""
    return SAFE_FALLBACK_BEHAVIOR.model_copy(update={"dialogue": dialogue})


def _extract_study_mode(context: dict[str, Any] | None) -> str | bool | None:
    """Normalize optional context['study_mode'] without failing on unknown values."""
    if not isinstance(context, dict) or "study_mode" not in context:
        return None
    raw = context.get("study_mode")
    if raw is None:
        return None
    if isinstance(raw, bool):
        return raw
    if isinstance(raw, str):
        normalized = raw.strip().lower()
        if not normalized:
            return None
        if normalized in _SOCRATIC_STUDY_MODES:
            return "socratic"
        return "concise"
    # Unknown/non-string values safely fall back to concise mode per API_CONTRACTS.md.
    return "concise"


def _accepts_kwarg(fn: Callable[..., Any], name: str) -> bool:
    """Return True if callable accepts keyword argument `name` (explicitly or via **kwargs)."""
    try:
        sig = inspect.signature(fn)
    except (TypeError, ValueError):
        return False
    for param in sig.parameters.values():
        if param.kind == inspect.Parameter.VAR_KEYWORD:
            return True
        if param.name == name and param.kind in (
            inspect.Parameter.POSITIONAL_OR_KEYWORD,
            inspect.Parameter.KEYWORD_ONLY,
        ):
            return True
    return False


def _filter_supported_kwargs(
    fn: Callable[..., Any],
    kwargs: dict[str, Any] | None,
) -> dict[str, Any]:
    """Keep only keyword arguments accepted by `fn` for backward compatibility."""
    if not kwargs:
        return {}
    return {k: v for k, v in kwargs.items() if _accepts_kwarg(fn, k)}


def _reserve_surprise_slot(session_id: str) -> tuple[int, list[str]]:
    """Atomically reserve the next per-session Surprise rotation index and recent IDs."""
    with _surprise_lock:
        if session_id in _surprise_state:
            next_index, recent = _surprise_state[session_id]
            _surprise_state.move_to_end(session_id)
        else:
            if len(_surprise_state) >= _MAX_SURPRISE_SESSIONS:
                _surprise_state.popitem(last=False)
            next_index = 0
            recent = deque(maxlen=_MAX_RECENT_SURPRISES)
        recent_snapshot = list(recent)
        _surprise_state[session_id] = (next_index + 1, recent)
        return next_index, recent_snapshot


def _record_surprise_id(session_id: str, behavior_id: str) -> None:
    """Record a delivered Surprise behavior ID so consecutive calls rotate cleanly."""
    clean_id = behavior_id.strip()
    if not clean_id:
        return
    with _surprise_lock:
        entry = _surprise_state.get(session_id)
        if entry is None:
            return
        _next_index, recent = entry
        try:
            recent.remove(clean_id)
        except ValueError:
            pass
        recent.append(clean_id)
        _surprise_state.move_to_end(session_id)


def _memory_priority_rank(memory: MemoryFact) -> int:
    """Rank memories so weak_topic and goal lead proactive greetings and recall quizzes."""
    key = memory.key.lower()
    category = str(getattr(memory.category, "value", memory.category)).lower()
    if key == "weak_topic":
        return 0
    if category == MemoryCategory.GOAL.value or key in {"goal", "exam_date"}:
        return 1
    if key == "name":
        return 2
    if category == MemoryCategory.SUBJECT.value:
        return 3
    if category == MemoryCategory.GAME_RESULT.value:
        return 4
    return 5


def _prioritize_study_memories(memories: list[MemoryFact]) -> list[MemoryFact]:
    """Return a copy of memories stably ordered with study/recall targets first."""
    return sorted(memories, key=_memory_priority_rank)


def _extract_local_date_hints(context: dict[str, Any] | None) -> tuple[str | None, int | None]:
    """Safely read optional local_date and timezone_offset_min hints from chat context."""
    if not isinstance(context, dict):
        return (None, None)
    raw_date = context.get("local_date")
    local_date: str | None = None
    if isinstance(raw_date, str):
        candidate = raw_date.strip()
        if len(candidate) == 10:
            try:
                date.fromisoformat(candidate)
                local_date = candidate
            except ValueError:
                local_date = None

    raw_offset = context.get("timezone_offset_min")
    timezone_offset_min: int | None = None
    if isinstance(raw_offset, int) and not isinstance(raw_offset, bool):
        if -840 <= raw_offset <= 840:
            timezone_offset_min = raw_offset

    return (local_date, timezone_offset_min)


def _build_store_context_snapshot(state: Any) -> dict[str, Any] | None:
    """Build lightweight store_context snapshot matching docs/API_CONTRACTS.md Section 9.2."""
    coins = int(getattr(state, "coins", 0) or 0)
    owned_items = list(getattr(state, "owned_items", None) or [])
    equipped_items = getattr(state, "equipped_items", None) or {}

    worn_items: list[dict[str, str]] = []
    for raw_slot, raw_item_id in equipped_items.items():
        if not raw_item_id:
            continue
        item_def = get_catalog_item(str(raw_item_id))
        if item_def is None:
            continue
        slot_val = str(getattr(raw_slot, "value", raw_slot))
        worn_items.append({"slot": slot_val, "item_id": item_def.id, "name": item_def.name})

    # Keep brand-new 0-coin / empty-wardrobe sessions clean for first-time onboarding.
    if coins <= 0 and not owned_items and not worn_items:
        return None

    owned_set = {str(item_id) for item_id in owned_items}
    unowned = [item for item in STORE_CATALOG if item.id not in owned_set]
    unaffordable = [item for item in unowned if item.price > coins]
    if unaffordable:
        nearest = min(unaffordable, key=lambda item: (item.price - coins, item.price, item.id))
    elif unowned:
        nearest = min(unowned, key=lambda item: (item.price, item.id))
    else:
        nearest = None

    snapshot: dict[str, Any] = {
        "coins": coins,
        "worn_items": worn_items,
    }
    if nearest is not None:
        snapshot["nearest_item"] = {
            "id": nearest.id,
            "name": nearest.name,
            "price": nearest.price,
            "coins_needed": max(0, nearest.price - coins),
        }
    return snapshot


def _build_streak_context_snapshot(status: Any) -> dict[str, Any] | None:
    """Build lightweight streak_context snapshot matching docs/API_CONTRACTS.md Section 9.2."""
    current_streak = int(getattr(status, "current_streak", 0) or 0)
    longest_streak = int(getattr(status, "longest_streak", 0) or 0)
    today_minutes = int(getattr(status, "today_minutes", 0) or 0)
    daily_goal_minutes = int(getattr(status, "daily_goal_minutes", 60) or 60)
    freezes_available = int(getattr(status, "freezes_available", 0) or 0)
    streak_broken = bool(getattr(status, "streak_broken", False))

    if (
        current_streak <= 0
        and longest_streak <= 0
        and today_minutes <= 0
        and freezes_available <= 0
        and not streak_broken
    ):
        return None

    next_ms = getattr(status, "next_milestone", None)
    next_milestone_dict = _to_plain_dict(next_ms) if next_ms is not None else None

    return {
        "current_streak": current_streak,
        "longest_streak": longest_streak,
        "today_minutes": today_minutes,
        "daily_goal_minutes": daily_goal_minutes,
        "freezes_available": freezes_available,
        "streak_broken": streak_broken,
        # Lets agents word the comeback offer from config instead of a hard-coded number.
        "comeback_bonus": COMEBACK_BONUS_COINS,
        "next_milestone": next_milestone_dict,
    }


def _build_store_fallback_dialogue(
    *,
    kind: StoreReactionKind,
    item_name: str | None,
    coins_needed: int | None,
) -> str:
    """Construct a friendly offline fallback reaction for Store interactions."""
    label = item_name or "new item"
    if kind == "equip":
        return f"Looking cozy in my {label}! Ready for our next sprint?"
    if kind == "too_expensive_nudge":
        if coins_needed is not None and coins_needed > 0:
            return (
                f"You're just {coins_needed} coins away from {label}—"
                "one quick focus sprint gets you closer!"
            )
        if coins_needed == 0:
            return f"You have enough coins for {label}—ready to unlock it?"
        return f"You're getting closer to {label}—keep stacking study coins!"
    return (
        f"Ooh, I love the {label}! Thank you so much!"
        if item_name
        else "Ooh, I love it! Thank you!"
    )


def _build_streak_reaction_event(
    *,
    reward_summary: RewardSummary | dict[str, Any] | None = None,
    streak_status: StreakStatusResponse | dict[str, Any] | None = None,
    kind: StreakReactionKind | None = None,
) -> tuple[dict[str, Any], str]:
    """Build orchestrator event dict and offline fallback dialogue for streak events."""
    if reward_summary is not None:
        rs = _to_plain_dict(reward_summary)
        milestone_days = rs.get("milestone_reached")
        milestone_bonus = int(rs.get("milestone_bonus_coins") or 0)
        freeze_earned = int(rs.get("freeze_earned") or 0)
        comeback_bonus = int(rs.get("comeback_bonus") or 0)
        daily_goal_just_completed = bool(rs.get("daily_goal_just_completed"))
        current_streak = int(rs.get("streak") or 0)
        today_minutes = int(rs.get("today_minutes") or 0)
        daily_goal_minutes = int(rs.get("daily_goal_minutes") or 60)
        coins_earned = int(rs.get("coins_earned") or 0)
        next_ms = rs.get("next_milestone")
        next_milestone_days = (
            int(_to_plain_dict(next_ms)["days"])
            if next_ms is not None and "days" in _to_plain_dict(next_ms)
            else None
        )

        if kind is not None:
            resolved_kind = kind
        elif milestone_days:
            resolved_kind = "milestone_reached"
        elif comeback_bonus > 0:
            resolved_kind = "streak_comeback"
        elif daily_goal_just_completed:
            resolved_kind = "goal_completed"
        else:
            resolved_kind = "daily_progress"

        event: dict[str, Any] = {
            "kind": resolved_kind,
            "current_streak": current_streak,
            "today_minutes": today_minutes,
            "daily_goal_minutes": daily_goal_minutes,
            "coins_earned": coins_earned,
        }
        if milestone_days is not None:
            event["milestone_days"] = int(milestone_days)
        if milestone_bonus > 0:
            event["milestone_bonus"] = milestone_bonus
        if freeze_earned > 0:
            event["freeze_earned"] = freeze_earned
        if comeback_bonus > 0:
            event["comeback_bonus"] = comeback_bonus
        if next_milestone_days is not None:
            event["next_milestone_days"] = next_milestone_days
    elif streak_status is not None:
        st = _to_plain_dict(streak_status)
        resolved_kind = kind or "rest_day"
        current_streak = int(st.get("current_streak") or 0)
        today_minutes = int(st.get("today_minutes") or 0)
        daily_goal_minutes = int(st.get("daily_goal_minutes") or 60)
        coins_earned = 0
        milestone_days = None
        milestone_bonus = 0
        freeze_earned = 0
        comeback_bonus = 0
        event = {
            "kind": resolved_kind,
            "current_streak": current_streak,
            "today_minutes": today_minutes,
            "daily_goal_minutes": daily_goal_minutes,
        }
    else:
        resolved_kind = kind or "daily_progress"
        current_streak = 0
        today_minutes = 0
        daily_goal_minutes = 60
        coins_earned = 0
        milestone_days = None
        milestone_bonus = 0
        freeze_earned = 0
        comeback_bonus = 0
        event = {"kind": resolved_kind, "daily_goal_minutes": daily_goal_minutes}

    if resolved_kind == "milestone_reached":
        m_days = int(milestone_days or current_streak)
        freeze_part = f" and +{freeze_earned} Streak Freeze" if freeze_earned > 0 else ""
        bonus_part = (
            f" (+{milestone_bonus} bonus coins{freeze_part}!)" if milestone_bonus > 0 else ""
        )
        fallback = f"Day {m_days}! What a milestone{bonus_part} I'm so proud of you!"
    elif resolved_kind == "streak_comeback":
        bonus_val = comeback_bonus or COMEBACK_BONUS_COINS
        fallback = (
            "No worries—everyone misses a day sometimes! "
            f"Let's start again together with a +{bonus_val} coin comeback bonus."
        )
    elif resolved_kind == "goal_completed":
        coin_note = f"+{coins_earned} coins! " if coins_earned > 0 else ""
        day_label = f"Day {current_streak}" if current_streak > 0 else "Today's goal"
        fallback = f"{coin_note}{day_label} complete—all {daily_goal_minutes} minutes locked in!"
    elif resolved_kind == "rest_day":
        streak_note = f"Day {current_streak} streak is" if current_streak > 0 else "streak is"
        fallback = (
            f"Resting helps learning stick! Your {streak_note} safely protected today—"
            "take a real breather."
        )
    else:
        remaining = max(0, daily_goal_minutes - today_minutes)
        coin_note = f"+{coins_earned} coins! " if coins_earned > 0 else ""
        if remaining > 0:
            fallback = (
                f"{coin_note}You're at {today_minutes} of {daily_goal_minutes} minutes today—"
                f"just {remaining} minutes more and today counts!"
            )
        else:
            fallback = f"{coin_note}You hit all {daily_goal_minutes} minutes today—awesome focus!"

    return (event, fallback)


_NON_INCREMENT_CHECKIN_SIGNALS = frozenset({"cam_enabled", "welcome_back", "false_alarm"})
_DROWSY_CHECKIN_SIGNALS = frozenset({"drowsy", "eyes_closed", "yawning"})
_HOST_DISPLAY_LABELS: dict[str, str] = {
    "youtube.com": "YouTube",
    "instagram.com": "Instagram",
    "tiktok.com": "TikTok",
    "twitch.tv": "Twitch",
    "reddit.com": "Reddit",
    "netflix.com": "Netflix",
}


def _pretty_host_label(host: str | None) -> str:
    raw = (host or "").strip().lower()
    if raw.startswith("www."):
        raw = raw[4:]
    if not raw:
        return "another site"
    return _HOST_DISPLAY_LABELS.get(raw, raw)


def _should_offer_allowlist(
    *,
    signal: AwarenessSignal,
    action: AwarenessAction | None,
    host: str | None,
    study_confirmations_for_host: int,
    allowlist: list[str],
) -> bool:
    if signal != "site_check" or action != "studying" or not host:
        return False
    if study_confirmations_for_host < 2:
        return False
    normalized_host = host.strip().lower()
    return normalized_host not in {item.strip().lower() for item in allowlist}


def _build_focus_quick_replies(
    *,
    signal: AwarenessSignal,
    action: AwarenessAction | None,
    host: str | None,
    offer_allowlist: bool,
) -> list[QuickReplyOption]:
    if offer_allowlist and host:
        return [
            QuickReplyOption(
                id="allowlist_yes",
                label="Yes, allowlist it",
                action="allowlist_yes",
                host=host,
            ),
            QuickReplyOption(
                id="allowlist_no",
                label="Just this once",
                action="allowlist_no",
                host=host,
            ),
        ]
    if action is not None or signal in _NON_INCREMENT_CHECKIN_SIGNALS:
        return []
    if signal in _DROWSY_CHECKIN_SIGNALS:
        return [
            QuickReplyOption(id="stretch", label="Stretch break", action="stretch"),
            QuickReplyOption(id="play_game", label="Play a game", action="play_game"),
            QuickReplyOption(
                id="short_rest",
                label="Short rest",
                action="short_rest",
                duration_minutes=10,
            ),
            QuickReplyOption(id="im_fine", label="I'm fine", action="im_fine"),
            QuickReplyOption(id="false_alarm", label="That's not right", action="false_alarm"),
        ]
    if signal in {"phone", "site_check", "tab_left"}:
        study_host = host if signal == "site_check" else None
        return [
            QuickReplyOption(
                id="studying",
                label="Studying",
                action="studying",
                host=study_host,
            ),
            QuickReplyOption(
                id="just_a_break",
                label="Just a break",
                action="just_a_break",
                duration_minutes=5,
            ),
            QuickReplyOption(id="not_now", label="Not now", action="not_now"),
            QuickReplyOption(id="false_alarm", label="That's not right", action="false_alarm"),
        ]
    if signal in {"away", "head_turned"}:
        return [
            QuickReplyOption(id="im_fine", label="I'm fine", action="im_fine"),
            QuickReplyOption(
                id="short_rest",
                label="Short rest",
                action="short_rest",
                duration_minutes=5,
            ),
            QuickReplyOption(id="not_now", label="Not now", action="not_now"),
            QuickReplyOption(id="false_alarm", label="That's not right", action="false_alarm"),
        ]
    if signal == "drift_escalate":
        return [
            QuickReplyOption(id="play_game", label="Play a game", action="play_game"),
            QuickReplyOption(
                id="short_rest",
                label="Short rest",
                action="short_rest",
                duration_minutes=10,
            ),
            QuickReplyOption(id="im_fine", label="I'm fine", action="im_fine"),
        ]
    if signal == "distress_care":
        return [
            QuickReplyOption(
                id="short_rest",
                label="Short rest",
                action="short_rest",
                duration_minutes=10,
            ),
            QuickReplyOption(id="im_fine", label="I'm okay", action="im_fine"),
            QuickReplyOption(id="not_now", label="Not now", action="not_now"),
        ]
    return []


def _build_focus_checkin_fallback_dialogue(
    *,
    signal: AwarenessSignal,
    host: str | None,
    action: AwarenessAction | None,
    minutes_studied_today: int,
    checkins_today: int,
    drift_count: int,
    tuning_hint: str | None,
    offer_allowlist: bool,
) -> str:
    """Build a warm, varied, non-judgmental offline fallback for Focus Awareness check-ins."""
    variant = checkins_today % 3
    study_note = (
        f" (you've already done {minutes_studied_today}m today)"
        if minutes_studied_today >= 10
        else ""
    )
    host_label = _pretty_host_label(host)

    if action == "false_alarm" or signal == "false_alarm":
        ack = " Got it, I'll tune my check-ins around that!" if tuning_hint else ""
        return (
            f"Oops, my bad! Thanks for letting me know—carrying on!{ack}",
            f"Aha, totally my mistake! Appreciate the heads-up—keep right on going.{ack}",
            f"Got it, false alarm on my end! Back to quiet mode in Focus.{ack}",
        )[variant]

    if offer_allowlist and host:
        return (
            f"You've used {host_label} for studying a few times now—want me to add it "
            "to your allowlist so I don't interrupt you there?"
        )

    if action == "allowlist_yes":
        if host:
            return f"Got it! I'll treat {host_label} as a study site for you."
        return "Got it! Just let me know which site you'd like me to treat as a study site."
    if action == "allowlist_no":
        return "No problem—just for this session, carry on!"
    if action in {"studying", "im_fine"}:
        return "Awesome, thanks for letting me know! I'll keep things quiet for a while."
    if action in {"just_a_break", "short_rest", "stretch"}:
        return "Sounds good—enjoy your breather, and I'll be right here in Focus when you're back."
    if action == "play_game":
        return "Have fun resetting in Games! I'll pause check-ins while you play."
    if action == "not_now":
        return "No worries at all—I'll give you space. Carry on whenever you're ready."

    if signal == "cam_enabled":
        return "I'm here with you. I'll only nudge you if you look like you need it."
    if signal in _DROWSY_CHECKIN_SIGNALS:
        return (
            f"You look sleepy{study_note}. Want a quick stretch, a 2-minute round in Games, "
            "or a short rest?",
            f"Energy dipping a bit{study_note}? Want a stretch, a quick break in Games, "
            "or a few minutes to rest your eyes?",
            f"Low-energy moment{study_note}? Happy to pause while you grab water or rest.",
        )[variant]
    if signal == "phone":
        return (
            "Looks like you're on your phone for a bit. Studying, or a little break?",
            f"Checking notes on your phone, or taking a breather{study_note}? No rush either way!",
            "Quick check-in—using your phone for Study, or taking a short pause?",
        )[variant]
    if signal == "site_check":
        return (
            f"I see you're on {host_label}. Is this for studying, or a little break?",
            f"Spending a bit on {host_label}{study_note}—is this for studying, or break time?",
            f"Quick friendly check from Focus: still studying on {host_label}, or taking a rest?",
        )[variant]
    if signal == "tab_left":
        return (
            "Looks like you stepped away from this tab, all good?",
            f"Checking in quietly{study_note}—studying in another tab, or taking a mini break?",
            "Just waving from Focus—are we looking something up or resting for a moment?",
        )[variant]
    if signal == "welcome_back":
        return (
            "Welcome back! Ready to jump in?",
            f"Good to see you back{study_note}! Want to pick up in Focus or chat in Study?",
            "Welcome back to your desk—ready when you are, no pressure!",
        )[variant]
    if signal == "drift_escalate":
        # drift_count 1 is the first escalation: encouragement, then a game,
        # then a lighter topic or rest.
        step = (drift_count - 1) % 3 if drift_count > 0 else variant
        if step == 0:
            return (
                f"You've already done a lot today{study_note}! "
                "Want to ease back in together, or take a short breather?"
            )
        if step == 1:
            return "Feeling a bit scattered? A quick 2-minute round in Games might help reset!"
        return (
            "Totally okay to switch gears—want a lighter topic in Study, "
            "or should we take a real rest for now?"
        )
    if signal == "distress_care":
        return (
            "I'm really sorry things feel heavy right now. Please take real care—"
            "talking with a trusted adult or friend can help.",
            "Your wellbeing matters more than any study timer. Pause, breathe, "
            "and consider reaching out to someone you trust.",
            "I'm right here with you, and it's completely okay to pause everything "
            "and talk with a trusted adult or counselor.",
        )[variant]
    return (
        "Everything okay? Take your time, I'll be here.",
        f"Checking in gently{study_note}—still working nearby, or stepping away for a bit?",
        "No hurry at all—whenever you're ready, we can pick right back up in Study or Focus.",
    )[variant]


def _build_offline_quiz_fallback(
    *,
    topic: str,
    count: int,
    difficulty: QuizDifficulty,
) -> QuizGenerateResponse:
    """Build deterministic schema-valid offline quiz questions when LLM is unavailable."""
    clean_topic = topic.strip() or "General Knowledge"
    _ensure_repo_root_on_path()
    try:
        from agents.src.quiz_bank import (  # type: ignore[import-not-found]
            build_offline_quiz_questions,
        )

        raw_questions = build_offline_quiz_questions(clean_topic, count, difficulty)
        questions = [QuizQuestion.model_validate(item) for item in raw_questions]
        return QuizGenerateResponse(
            topic=clean_topic,
            source="fallback",
            questions=questions,
        )
    except Exception:
        logger.warning("Bundled agents quiz_bank unavailable; using minimal emergency fallback.")
        emergency = [
            QuizQuestion(
                id="q_01",
                prompt="Which planet is known as the Red Planet?",
                options=["Venus", "Mars", "Jupiter", "Mercury"],
                correct_index=1,
                explanation="Iron oxide on Mars gives it its reddish color.",
            ),
            QuizQuestion(
                id="q_02",
                prompt="What gas do plants primarily absorb during photosynthesis?",
                options=["Oxygen", "Nitrogen", "Carbon dioxide", "Hydrogen"],
                correct_index=2,
                explanation="Plants use carbon dioxide, water, and sunlight to make glucose.",
            ),
        ]
        return QuizGenerateResponse(
            topic=clean_topic,
            source="fallback",
            questions=emergency[: max(1, min(count, len(emergency)))],
        )


class RebotService:
    """Orchestration service connecting SQLite memory, agents, and fallback handling."""

    def __init__(
        self,
        *,
        memory_repo: MemoryRepositoryProtocol | None = None,
        store_repo: StoreRepositoryProtocol | None = None,
        streaks_repo: StreaksRepositoryProtocol | None = None,
        activities_repo: ActivitiesRepositoryProtocol | None = None,
        orchestrator: Any | None = None,
        llm_timeout_sec: float = 30.0,
        reaction_timeout_sec: float = 6.0,
    ) -> None:
        self._repo = memory_repo or get_default_memory_repo()
        repo_db_path = getattr(self._repo, "db_path", None)
        if store_repo is not None:
            self._store_repo: StoreRepositoryProtocol | None = store_repo
        elif memory_repo is None or repo_db_path is not None:
            self._store_repo = get_default_store_repo(repo_db_path)
        else:
            self._store_repo = None
        if streaks_repo is not None:
            self._streaks_repo: StreaksRepositoryProtocol | None = streaks_repo
        elif memory_repo is None or repo_db_path is not None:
            self._streaks_repo = get_default_streaks_repo(repo_db_path)
        else:
            self._streaks_repo = None
        if activities_repo is not None:
            self._activities_repo: ActivitiesRepositoryProtocol | None = activities_repo
        elif memory_repo is None or repo_db_path is not None:
            self._activities_repo = get_default_activities_repo(repo_db_path)
        else:
            self._activities_repo = None
        self._orchestrator_injected = orchestrator is not None
        self._orchestrator = (
            orchestrator if orchestrator is not None else _load_default_orchestrator()
        )
        self._llm_timeout_sec = llm_timeout_sec
        self._reaction_timeout_sec = reaction_timeout_sec

    def _reaction_budget_sec(self) -> float:
        """Time budget for Store/Streak reactions: the HTTP wait and the agent pipeline deadline.

        Passing it as the pipeline's deadline_sec stops Author/Tester retries once it is used
        up, so a timed-out reaction does not keep spending LLM calls in the background. A
        single in-flight LLM request still finishes (bounded by LLM_TIMEOUT_SEC).
        """
        return min(self._reaction_timeout_sec, self._llm_timeout_sec)

    async def _invoke_callable(
        self,
        fn: Callable[..., Any],
        *args: Any,
        timeout_sec: float | None = None,
        **kwargs: Any,
    ) -> Any:
        """Execute a sync or async orchestrator callable with timeout protection."""
        effective_timeout = self._llm_timeout_sec if timeout_sec is None else timeout_sec
        if inspect.iscoroutinefunction(fn):
            return await asyncio.wait_for(fn(*args, **kwargs), timeout=effective_timeout)

        result = await asyncio.wait_for(
            asyncio.to_thread(fn, *args, **kwargs),
            timeout=effective_timeout,
        )
        if inspect.isawaitable(result):
            return await asyncio.wait_for(result, timeout=effective_timeout)
        return result

    def _should_short_circuit_fallback(self) -> str | None:
        """Return a reason string if no orchestrator or LLM credentials are available."""
        if self._orchestrator is None:
            return "Agent orchestrator module is unavailable; returning safe fallback."
        if not self._orchestrator_injected and not _has_configured_llm_key():
            return "LLM API key is missing or unconfigured; returning safe fallback."
        return None

    async def _run_with_fallback(
        self,
        *,
        fn_name: str,
        args: tuple[Any, ...],
        fallback_dialogue: str,
        personality_state: PersonalityState,
        fallback_fn_name: str | None = None,
        kwargs: dict[str, Any] | None = None,
        timeout_sec: float | None = None,
    ) -> _NormalizedOrchestratorResult:
        """Invoke an orchestrator entrypoint or return SAFE_FALLBACK_BEHAVIOR on failure."""
        short_circuit_reason = self._should_short_circuit_fallback()
        if short_circuit_reason is not None:
            return self._build_fallback_result(
                dialogue=fallback_dialogue,
                reason=short_circuit_reason,
                personality_state=personality_state,
            )

        target_fn = getattr(self._orchestrator, fn_name, None)
        if target_fn is None and fallback_fn_name is not None:
            target_fn = getattr(self._orchestrator, fallback_fn_name, None)
        if target_fn is None:
            return self._build_fallback_result(
                dialogue=fallback_dialogue,
                reason=f"{fn_name} is unavailable; returning safe fallback.",
                personality_state=personality_state,
            )

        supported_kwargs = _filter_supported_kwargs(target_fn, kwargs)
        started = time.perf_counter()
        try:
            raw_result = await self._invoke_callable(
                target_fn, *args, timeout_sec=timeout_sec, **supported_kwargs
            )
            return self._normalize_result(raw_result, fallback_dialogue=fallback_dialogue)
        except Exception as exc:
            elapsed_ms = int((time.perf_counter() - started) * 1000)
            logger.warning("%s failed cleanly with fallback: %s", fn_name, exc)
            return self._build_fallback_result(
                dialogue=fallback_dialogue,
                reason=f"LLM/orchestrator error ({type(exc).__name__}); emitted safe fallback.",
                personality_state=personality_state,
                duration_ms=elapsed_ms,
            )

    def _normalize_result(
        self,
        raw: Any,
        *,
        fallback_dialogue: str,
    ) -> _NormalizedOrchestratorResult:
        """Convert an OrchestratorResponse or dict into a normalized result."""
        _ensure_repo_root_on_path()
        from agents.src.tester_agent import validate_behavior  # type: ignore[import-not-found]

        data = _to_plain_dict(raw)
        behavior = BehaviorJSON.model_validate(_to_plain_dict(data["behavior"]))
        dialogue = str(data.get("dialogue") or behavior.dialogue or fallback_dialogue)
        if behavior.dialogue != dialogue:
            behavior = behavior.model_copy(update={"dialogue": dialogue})

        check = validate_behavior(behavior)
        if not check.passed:
            raise ValueError(f"Behavior failed Tester: {check.errors}")

        raw_trace = data.get("trace") or []
        trace = [_to_trace_step(step, idx) for idx, step in enumerate(raw_trace)]

        raw_updates = data.get("memory_updates") or []
        memory_updates = [_to_plain_dict(item) for item in raw_updates]

        raw_referenced = data.get("referenced_memories") or []
        referenced_memories = [_to_plain_dict(item) for item in raw_referenced]

        raw_personality = data.get("personality_state")
        personality_dict = _to_plain_dict(raw_personality) if raw_personality is not None else None

        validation_status: ValidationStatus = (
            "fallback" if data.get("validation_status") == "fallback" else "passed"
        )
        return _NormalizedOrchestratorResult(
            dialogue=dialogue,
            behavior=behavior,
            validation_status=validation_status,
            retry_count=max(0, int(data.get("retry_count", 0))),
            trace=trace,
            memory_updates=memory_updates,
            personality_state=personality_dict,
            referenced_memories=referenced_memories,
        )

    def _build_fallback_result(
        self,
        *,
        dialogue: str,
        reason: str,
        personality_state: PersonalityState,
        trace: list[AgentTraceStep] | None = None,
        duration_ms: int = 0,
    ) -> _NormalizedOrchestratorResult:
        """Create a contract-compliant safe fallback result."""
        existing_trace = list(trace or [])
        existing_trace.append(
            AgentTraceStep(
                step_index=len(existing_trace),
                agent="orchestrator",
                status="fallback",
                attempt=1,
                duration_ms=max(0, duration_ms),
                summary=reason,
                errors=[],
            )
        )
        return _NormalizedOrchestratorResult(
            dialogue=dialogue,
            behavior=_safe_fallback_behavior(dialogue),
            validation_status="fallback",
            retry_count=0,
            trace=existing_trace,
            memory_updates=[],
            personality_state=personality_state.model_dump(),
            referenced_memories=[],
        )

    def _persist_turn_outcomes(
        self,
        *,
        session_id: str,
        user_message: str | None,
        user_mood: str | None,
        result: _NormalizedOrchestratorResult,
        current_personality: PersonalityState,
    ) -> tuple[list[MemoryFact], PersonalityState]:
        """Persist extracted memories, updated personality state, and conversation turns."""
        persisted_memories: list[MemoryFact] = []
        for item in result.memory_updates:
            key = str(item.get("key", "")).strip()
            value = str(item.get("value", "")).strip()
            if not key or not value:
                continue
            category = _normalize_memory_category(item.get("category"))
            confidence = _clamp_confidence(item.get("confidence", 1.0))
            try:
                persisted = self._repo.upsert_memory(
                    session_id=session_id,
                    category=category,
                    key=key,
                    value=value,
                    confidence=confidence,
                )
                persisted_memories.append(_to_memory_fact(persisted, session_id))
            except Exception:
                logger.warning("Skipping failed memory update %r", item, exc_info=True)
                continue

        if result.personality_state is not None:
            p_data = result.personality_state
            try:
                persisted_state = self._repo.upsert_personality_state(
                    session_id=session_id,
                    mood=str(p_data.get("mood") or current_personality.mood),
                    energy=_clamp_int(p_data.get("energy"), current_personality.energy),
                    playfulness=_clamp_int(
                        p_data.get("playfulness"), current_personality.playfulness
                    ),
                    warmth=_clamp_int(p_data.get("warmth"), current_personality.warmth),
                )
                final_personality = _to_personality_state(persisted_state, session_id)
            except Exception:
                logger.warning(
                    "Failed to persist personality state; keeping current state.",
                    exc_info=True,
                )
                final_personality = current_personality
        else:
            final_personality = current_personality

        if user_message is not None:
            try:
                self._repo.add_conversation_turn(
                    session_id=session_id,
                    role="user",
                    content=user_message,
                    mood=user_mood,
                )
                self._repo.add_conversation_turn(
                    session_id=session_id,
                    role="assistant",
                    content=result.dialogue,
                    mood=final_personality.mood,
                )
            except Exception:
                logger.warning("Failed to persist conversation turns.", exc_info=True)

        return persisted_memories, final_personality

    def _load_economy_context(
        self,
        session_id: str,
        *,
        local_date: str | None = None,
        timezone_offset_min: int | None = None,
    ) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
        """Load optional lightweight Store and Streak snapshots without failing turns."""
        store_context: dict[str, Any] | None = None
        if self._store_repo is not None:
            try:
                state = self._store_repo.get_state(session_id=session_id)
                store_context = _build_store_context_snapshot(state)
            except Exception:
                logger.warning(
                    "Failed to load store context for session %s.", session_id, exc_info=True
                )

        streak_context: dict[str, Any] | None = None
        if self._streaks_repo is not None:
            try:
                status_obj = self._streaks_repo.get_status(
                    session_id=session_id,
                    local_date=local_date,
                    timezone_offset_min=timezone_offset_min,
                )
                streak_context = _build_streak_context_snapshot(status_obj)
            except Exception:
                logger.warning(
                    "Failed to load streak context for session %s.", session_id, exc_info=True
                )

        return store_context, streak_context

    def _load_session_context(
        self,
        session_id: str,
        *,
        memory_limit: int = 10,
    ) -> tuple[list[MemoryFact], PersonalityState, list[dict[str, Any]]]:
        """Load top memories, personality state, and recent turns for a session."""
        try:
            raw_memories = self._repo.get_top_memories(session_id=session_id, limit=memory_limit)
            memories = [_to_memory_fact(m, session_id) for m in raw_memories]
        except Exception:
            logger.warning("Failed to load memories for session %s.", session_id, exc_info=True)
            memories = []

        try:
            raw_personality = self._repo.get_personality_state(session_id=session_id)
            personality = _to_personality_state(raw_personality, session_id)
        except Exception:
            logger.warning(
                "Failed to load personality state for session %s.", session_id, exc_info=True
            )
            personality = PersonalityState(session_id=session_id, updated_at=_utc_now_iso())

        try:
            raw_turns = self._repo.get_recent_turns(session_id=session_id, limit=10)
            turns = [_to_plain_dict(turn) for turn in raw_turns]
        except Exception:
            logger.warning("Failed to load recent turns for session %s.", session_id, exc_info=True)
            turns = []

        return memories, personality, turns

    @staticmethod
    def _build_chat_turn_payload(
        request: ChatRequest,
        memories: list[MemoryFact],
        personality: PersonalityState,
        turns: list[dict[str, Any]],
        *,
        store_context: dict[str, Any] | None = None,
        streak_context: dict[str, Any] | None = None,
    ) -> tuple[OrchestratorTurnPayload, dict[str, Any] | None]:
        """Build an OrchestratorTurnPayload and optional kwargs for chat turns."""
        study_mode = _extract_study_mode(request.context)
        payload_context = dict(request.context or {})
        if study_mode is not None:
            payload_context["study_mode"] = study_mode
        payload = OrchestratorTurnPayload(
            session_id=request.session_id,
            message=request.message,
            mood=request.mood,
            study_mode=study_mode,
            context=payload_context,
            trigger_type="user_chat",
            memories=[m.model_dump() for m in memories],
            personality_state=personality.model_dump(),
            recent_turns=turns,
            store_context=store_context,
            streak_context=streak_context,
        )
        turn_kwargs: dict[str, Any] = {}
        if study_mode is not None:
            turn_kwargs["study_mode"] = study_mode
        if store_context is not None:
            turn_kwargs["store_context"] = store_context
        if streak_context is not None:
            turn_kwargs["streak_context"] = streak_context
        return payload, turn_kwargs or None

    async def run_chat(self, request: ChatRequest) -> ChatResponse:
        """Execute a synchronous chat turn with persistence and graceful fallback."""
        run_id = _new_run_id()
        memories, personality, turns = await asyncio.to_thread(
            self._load_session_context, request.session_id
        )
        local_date, timezone_offset_min = _extract_local_date_hints(request.context)
        store_context, streak_context = await asyncio.to_thread(
            self._load_economy_context,
            request.session_id,
            local_date=local_date,
            timezone_offset_min=timezone_offset_min,
        )
        fallback_dialogue = (
            "I'm right here with you! My cloud brain is taking a breather, "
            "so let's keep going together."
        )
        payload, turn_kwargs = self._build_chat_turn_payload(
            request,
            memories,
            personality,
            turns,
            store_context=store_context,
            streak_context=streak_context,
        )
        normalized = await self._run_with_fallback(
            fn_name="run_turn",
            args=(payload,),
            kwargs=turn_kwargs,
            fallback_dialogue=fallback_dialogue,
            personality_state=personality,
        )

        persisted_memories, final_personality = await asyncio.to_thread(
            self._persist_turn_outcomes,
            session_id=request.session_id,
            user_message=request.message,
            user_mood=request.mood,
            result=normalized,
            current_personality=personality,
        )

        return ChatResponse(
            run_id=run_id,
            session_id=request.session_id,
            status="fallback" if normalized.validation_status == "fallback" else "completed",
            dialogue=normalized.dialogue,
            validation_status=normalized.validation_status,
            retry_count=normalized.retry_count,
            behavior=normalized.behavior,
            trace=normalized.trace,
            memory_updates=persisted_memories,
            personality_state=final_personality,
        )

    async def stream_chat(self, request: ChatRequest) -> AsyncIterator[tuple[str, dict[str, Any]]]:
        """Yield SSE (event_name, payload) tuples for POST /v1/chat/stream."""
        run_id = _new_run_id()
        memories, personality, turns = await asyncio.to_thread(
            self._load_session_context, request.session_id
        )
        fallback_dialogue = (
            "I'm right here with you! My cloud brain is taking a breather, "
            "so let's keep going together."
        )

        emitted_trace: list[AgentTraceStep] = []
        normalized: _NormalizedOrchestratorResult | None = None
        started = time.perf_counter()

        short_circuit_reason = self._should_short_circuit_fallback()
        if short_circuit_reason is not None:
            normalized = self._build_fallback_result(
                dialogue=fallback_dialogue,
                reason=short_circuit_reason,
                personality_state=personality,
            )
            for step in normalized.trace:
                yield ("agent_step", step.model_dump())
        else:
            local_date, timezone_offset_min = _extract_local_date_hints(request.context)
            store_context, streak_context = await asyncio.to_thread(
                self._load_economy_context,
                request.session_id,
                local_date=local_date,
                timezone_offset_min=timezone_offset_min,
            )
            payload, turn_kwargs = self._build_chat_turn_payload(
                request,
                memories,
                personality,
                turns,
                store_context=store_context,
                streak_context=streak_context,
            )
            try:
                async with asyncio.timeout(self._llm_timeout_sec):
                    stream_fn = getattr(self._orchestrator, "stream_turn", None)
                    if stream_fn is not None:
                        stream_kwargs = _filter_supported_kwargs(stream_fn, turn_kwargs)
                        stream_obj = stream_fn(payload, **stream_kwargs)
                        if inspect.isawaitable(stream_obj):
                            stream_obj = await stream_obj

                        if inspect.isasyncgen(stream_obj) or hasattr(stream_obj, "__aiter__"):
                            async for item in stream_obj:
                                item_dict = _to_plain_dict(item)
                                if "behavior" in item_dict:
                                    normalized = self._normalize_result(
                                        item_dict, fallback_dialogue=fallback_dialogue
                                    )
                                else:
                                    step = _to_trace_step(item_dict, len(emitted_trace))
                                    emitted_trace.append(step)
                                    yield ("agent_step", step.model_dump())
                        else:
                            for item in stream_obj:
                                item_dict = _to_plain_dict(item)
                                if "behavior" in item_dict:
                                    normalized = self._normalize_result(
                                        item_dict, fallback_dialogue=fallback_dialogue
                                    )
                                else:
                                    step = _to_trace_step(item_dict, len(emitted_trace))
                                    emitted_trace.append(step)
                                    yield ("agent_step", step.model_dump())

                    if normalized is None:
                        run_fn = getattr(self._orchestrator, "run_turn", None)
                        if run_fn is not None:
                            run_kwargs = _filter_supported_kwargs(run_fn, turn_kwargs)
                            raw_result = await self._invoke_callable(run_fn, payload, **run_kwargs)
                            normalized = self._normalize_result(
                                raw_result, fallback_dialogue=fallback_dialogue
                            )
                            if not emitted_trace:
                                for step in normalized.trace:
                                    emitted_trace.append(step)
                                    yield ("agent_step", step.model_dump())
                        else:
                            normalized = self._build_fallback_result(
                                dialogue=fallback_dialogue,
                                reason="Orchestrator stream ended without behavior payload.",
                                personality_state=personality,
                                trace=emitted_trace,
                            )
            except Exception as exc:
                elapsed_ms = int((time.perf_counter() - started) * 1000)
                logger.warning("Streaming orchestration failed cleanly with fallback: %s", exc)
                normalized = self._build_fallback_result(
                    dialogue=fallback_dialogue,
                    reason=(
                        f"LLM/orchestrator error ({type(exc).__name__}); emitted safe fallback."
                    ),
                    personality_state=personality,
                    trace=emitted_trace,
                    duration_ms=elapsed_ms,
                )
                yield ("agent_step", normalized.trace[-1].model_dump())

        persisted_memories, final_personality = await asyncio.to_thread(
            self._persist_turn_outcomes,
            session_id=request.session_id,
            user_message=request.message,
            user_mood=request.mood,
            result=normalized,
            current_personality=personality,
        )

        yield (
            "behavior",
            {
                "run_id": run_id,
                "validation_status": normalized.validation_status,
                "retry_count": normalized.retry_count,
                "dialogue": normalized.dialogue,
                "behavior": normalized.behavior.model_dump(),
            },
        )
        yield (
            "memory_update",
            {
                "memory_updates": [m.model_dump() for m in persisted_memories],
                "personality_state": final_personality.model_dump(),
            },
        )
        yield ("done", {"run_id": run_id, "status": "completed"})

    async def get_proactive_greeting(
        self,
        *,
        session_id: str,
        time_of_day: str | None = None,
        local_date: str | None = None,
        timezone_offset_min: int | None = None,
    ) -> ProactiveResponse:
        """Generate a memory-driven proactive greeting or first-time onboarding prompt."""
        memories, personality, _turns = await asyncio.to_thread(
            self._load_session_context,
            session_id,
            memory_limit=_PROACTIVE_MEMORY_LIMIT,
        )
        store_context, streak_context = await asyncio.to_thread(
            self._load_economy_context,
            session_id,
            local_date=local_date,
            timezone_offset_min=timezone_offset_min,
        )
        prioritized_memories = _prioritize_study_memories(memories)
        is_returning = bool(prioritized_memories or store_context or streak_context)
        resolved_time = time_of_day or _infer_time_of_day()
        fallback_dialogue = _build_proactive_fallback_dialogue(
            prioritized_memories,
            is_returning,
            store_context=store_context,
            streak_context=streak_context,
        )
        proactive_kwargs: dict[str, Any] = {}
        if store_context is not None:
            proactive_kwargs["store_context"] = store_context
        if streak_context is not None:
            proactive_kwargs["streak_context"] = streak_context

        normalized = await self._run_with_fallback(
            fn_name="run_proactive_greeting",
            args=(
                [m.model_dump() for m in prioritized_memories],
                personality.model_dump(),
                resolved_time,
            ),
            kwargs=proactive_kwargs or None,
            fallback_dialogue=fallback_dialogue,
            personality_state=personality,
        )

        referenced: list[MemoryFact] = []
        for item in normalized.referenced_memories:
            try:
                referenced.append(_to_memory_fact(item, session_id))
            except Exception:
                logger.warning("Skipping malformed referenced memory %r", item)
        if not normalized.referenced_memories:
            referenced = prioritized_memories[:5]
        final_personality = (
            _to_personality_state(normalized.personality_state, session_id)
            if normalized.personality_state is not None
            else personality
        )

        return ProactiveResponse(
            session_id=session_id,
            is_returning_user=is_returning,
            dialogue=normalized.dialogue,
            validation_status=normalized.validation_status,
            behavior=normalized.behavior,
            referenced_memories=referenced,
            personality_state=final_personality,
        )

    async def run_surprise(self, request: SurpriseRequest) -> SurpriseResponse:
        """Run the 'Surprise Me' workflow grounded in user memories."""
        run_id = _new_run_id()
        memories, personality, _turns = await asyncio.to_thread(
            self._load_session_context, request.session_id
        )
        rotation_index, recent_surprises = _reserve_surprise_slot(request.session_id)
        fallback_dialogue = (
            "Quick brain-break riddle: What has keys but opens no locks? (A keyboard—or a piano!)"
        )
        surprise_kwargs: dict[str, Any] = {
            "recent_surprises": recent_surprises,
            "rotation_index": rotation_index,
        }
        if request.mood is not None:
            surprise_kwargs["mood"] = request.mood
        normalized = await self._run_with_fallback(
            fn_name="run_surprise_me",
            args=(
                [m.model_dump() for m in memories],
                personality.model_dump(),
            ),
            kwargs=surprise_kwargs,
            fallback_dialogue=fallback_dialogue,
            personality_state=personality,
        )
        if normalized.validation_status != "fallback":
            _record_surprise_id(request.session_id, normalized.behavior.behavior_id)

        _, final_personality = await asyncio.to_thread(
            self._persist_turn_outcomes,
            session_id=request.session_id,
            user_message=None,
            user_mood=request.mood,
            result=normalized,
            current_personality=personality,
        )

        return SurpriseResponse(
            run_id=run_id,
            session_id=request.session_id,
            validation_status=normalized.validation_status,
            retry_count=normalized.retry_count,
            dialogue=normalized.dialogue,
            behavior=normalized.behavior,
            trace=normalized.trace,
            personality_state=final_personality,
        )

    async def generate_store_reaction(
        self,
        *,
        session_id: str,
        kind: StoreReactionKind,
        item_id: str,
        coins: int | None = None,
        coins_needed: int | None = None,
        item_name: str | None = None,
        slot: str | None = None,
        price: int | None = None,
    ) -> ReactionPayload:
        """Generate a Tester-validated celebration or coin nudge for Store interactions."""
        item_def = get_catalog_item(item_id)
        resolved_name = item_name or (item_def.name if item_def is not None else None)
        resolved_slot = slot or (item_def.slot.value if item_def is not None else None)
        resolved_price = price if price is not None else (item_def.price if item_def else None)

        resolved_coins = coins
        if resolved_coins is None and self._store_repo is not None:
            try:
                state = await asyncio.to_thread(self._store_repo.get_state, session_id)
                resolved_coins = int(getattr(state, "coins", 0) or 0)
            except Exception:
                logger.warning(
                    "Failed to load store state for reaction on session %s.",
                    session_id,
                    exc_info=True,
                )

        resolved_needed = coins_needed
        if resolved_needed is None and resolved_price is not None and resolved_coins is not None:
            resolved_needed = max(0, resolved_price - resolved_coins)

        memories, personality, _turns = await asyncio.to_thread(
            self._load_session_context, session_id
        )
        event: dict[str, Any] = {"kind": kind, "item_id": item_id}
        if resolved_name is not None:
            event["item_name"] = resolved_name
        if resolved_slot is not None:
            event["slot"] = resolved_slot
        if resolved_price is not None:
            event["price"] = resolved_price
        if resolved_coins is not None:
            event["coins"] = resolved_coins
        if resolved_needed is not None:
            event["coins_needed"] = resolved_needed

        fallback_dialogue = _build_store_fallback_dialogue(
            kind=kind,
            item_name=resolved_name,
            coins_needed=resolved_needed,
        )
        normalized = await self._run_with_fallback(
            fn_name="run_store_reaction",
            args=(event, [m.model_dump() for m in memories], personality.model_dump()),
            fallback_dialogue=fallback_dialogue,
            personality_state=personality,
            kwargs={"deadline_sec": self._reaction_budget_sec()},
            timeout_sec=self._reaction_budget_sec(),
        )
        return ReactionPayload(
            dialogue=normalized.dialogue,
            validation_status=normalized.validation_status,
            behavior=normalized.behavior,
        )

    async def generate_streak_reaction(
        self,
        *,
        session_id: str,
        reward_summary: RewardSummary | dict[str, Any] | None = None,
        streak_status: StreakStatusResponse | dict[str, Any] | None = None,
        kind: StreakReactionKind | None = None,
    ) -> ReactionPayload:
        """Generate a Tester-validated celebration or nudge for Streak/Focus events."""
        memories, personality, _turns = await asyncio.to_thread(
            self._load_session_context, session_id
        )
        event, fallback_dialogue = _build_streak_reaction_event(
            reward_summary=reward_summary,
            streak_status=streak_status,
            kind=kind,
        )
        normalized = await self._run_with_fallback(
            fn_name="run_streak_reaction",
            args=(event, [m.model_dump() for m in memories], personality.model_dump()),
            fallback_dialogue=fallback_dialogue,
            personality_state=personality,
            kwargs={"deadline_sec": self._reaction_budget_sec()},
            timeout_sec=self._reaction_budget_sec(),
        )
        return ReactionPayload(
            dialogue=normalized.dialogue,
            validation_status=normalized.validation_status,
            behavior=normalized.behavior,
        )

    def _load_focus_checkin_state(
        self,
        *,
        session_id: str,
        fallback_minutes: int,
        fallback_checkins: int,
        should_increment: bool,
        tuning_hint_to_save: str | None,
        allowlist_host_to_add: str | None,
        local_date: str | None,
        timezone_offset_min: int | None,
    ) -> tuple[int, int, list[str], bool]:
        """Read authoritative today_minutes/allowlist and update checkins_today/tuning_hint."""
        from app.repositories.streaks_repo import LocalDateOutOfRangeError

        today_minutes = fallback_minutes
        if self._streaks_repo is not None:
            try:
                status_obj = self._streaks_repo.get_status(
                    session_id=session_id,
                    local_date=local_date,
                    timezone_offset_min=timezone_offset_min,
                )
                today_minutes = max(0, int(getattr(status_obj, "today_minutes", 0) or 0))
            except LocalDateOutOfRangeError:
                raise
            except Exception:
                logger.warning(
                    "Failed to load today_minutes for focus check-in on session %s.",
                    session_id,
                    exc_info=True,
                )

        allowlist: list[str] = []
        persisted_checkins = max(0, fallback_checkins)
        tuning_hint_saved = False
        if self._activities_repo is not None:
            try:
                settings = self._activities_repo.get_awareness_settings(
                    session_id=session_id,
                    local_date=local_date,
                    timezone_offset_min=timezone_offset_min,
                )
                raw_allowlist = getattr(settings, "allowlist", None)
                if isinstance(raw_allowlist, list):
                    allowlist = [str(item) for item in raw_allowlist]
                persisted_checkins = max(0, int(getattr(settings, "checkins_today", 0) or 0))

                if allowlist_host_to_add:
                    existing_lower = {item.strip().lower() for item in allowlist}
                    raw_blocklist = getattr(settings, "blocklist", None)
                    blocklist = (
                        [str(item) for item in raw_blocklist]
                        if isinstance(raw_blocklist, list)
                        else []
                    )
                    # A study site can't stay blocked too, or REBOT keeps checking in on it.
                    updated_blocklist = [
                        item for item in blocklist if item.strip().lower() != allowlist_host_to_add
                    ]
                    blocklist_changed = len(updated_blocklist) != len(blocklist)
                    if allowlist_host_to_add not in existing_lower or blocklist_changed:
                        updated_allowlist = (
                            allowlist
                            if allowlist_host_to_add in existing_lower
                            else [*allowlist, allowlist_host_to_add]
                        )
                        update_fn = getattr(
                            self._activities_repo, "update_awareness_settings", None
                        )
                        if callable(update_fn):
                            if len(updated_allowlist) <= MAX_HOST_LIST_SIZE:
                                update_fn(
                                    session_id=session_id,
                                    allowlist=updated_allowlist,
                                    blocklist=updated_blocklist if blocklist_changed else None,
                                    local_date=local_date,
                                    timezone_offset_min=timezone_offset_min,
                                )
                                allowlist = updated_allowlist
                            else:
                                logger.warning(
                                    "Cannot add %r to allowlist for session %s: "
                                    "max size %d reached.",
                                    allowlist_host_to_add,
                                    session_id,
                                    MAX_HOST_LIST_SIZE,
                                )

                if should_increment or tuning_hint_to_save is not None:
                    log_result = self._activities_repo.log_awareness_checkin(
                        session_id=session_id,
                        increment_checkin=should_increment,
                        tuning_hint=tuning_hint_to_save,
                        local_date=local_date,
                        timezone_offset_min=timezone_offset_min,
                    )
                    persisted_checkins = max(0, int(getattr(log_result, "checkins_today", 0) or 0))
                    tuning_hint_saved = bool(getattr(log_result, "tuning_hint_saved", False))
            except LocalDateOutOfRangeError:
                raise
            except Exception:
                logger.warning(
                    "Failed to update focus awareness state for session %s.",
                    session_id,
                    exc_info=True,
                )
                persisted_checkins = max(0, fallback_checkins + (1 if should_increment else 0))
        elif should_increment:
            persisted_checkins = max(0, fallback_checkins + 1)

        return today_minutes, persisted_checkins, allowlist, tuning_hint_saved

    async def generate_focus_checkin(
        self,
        *,
        session_id: str,
        signal: AwarenessSignal,
        duration_sec: int = 0,
        host: str | None = None,
        action: AwarenessAction | None = None,
        checkins_today: int = 0,
        minutes_studied_today: int = 0,
        tuning_hint: str | None = None,
        drift_count: int = 0,
        study_confirmations_for_host: int = 0,
        local_date: str | None = None,
        timezone_offset_min: int | None = None,
    ) -> FocusAwarenessCheckinResponse:
        """Generate a non-judgmental Focus Awareness check-in with strict privacy & zero penalty."""
        memories, personality, _turns = await asyncio.to_thread(
            self._load_session_context, session_id
        )
        is_false_alarm = action == "false_alarm" or signal == "false_alarm"
        should_increment = action is None and signal not in _NON_INCREMENT_CHECKIN_SIGNALS
        tuning_hint_to_save = tuning_hint if (is_false_alarm and tuning_hint) else None
        allowlist_host_to_add = (
            host.strip().lower() if (action == "allowlist_yes" and host) else None
        )

        today_minutes, persisted_checkins, allowlist, tuning_hint_saved = await asyncio.to_thread(
            self._load_focus_checkin_state,
            session_id=session_id,
            fallback_minutes=minutes_studied_today,
            fallback_checkins=checkins_today,
            should_increment=should_increment,
            tuning_hint_to_save=tuning_hint_to_save,
            allowlist_host_to_add=allowlist_host_to_add,
            local_date=local_date,
            timezone_offset_min=timezone_offset_min,
        )

        variety_checkins = max(checkins_today, persisted_checkins)
        offer_allowlist = _should_offer_allowlist(
            signal=signal,
            action=action,
            host=host,
            study_confirmations_for_host=study_confirmations_for_host,
            allowlist=allowlist,
        )
        quick_replies = _build_focus_quick_replies(
            signal=signal,
            action=action,
            host=host,
            offer_allowlist=offer_allowlist,
        )

        # Pass only sanitized text metadata (never frames, URLs, paths, titles, or history).
        event: dict[str, Any] = {
            "signal": signal,
            "duration_sec": max(0, duration_sec),
            "minutes_studied_today": today_minutes,
            "checkins_today": variety_checkins,
            "drift_count": max(0, drift_count),
            "study_confirmations_for_host": max(0, study_confirmations_for_host),
            "mood": personality.mood,
        }
        if host is not None:
            event["host"] = host
        if action is not None:
            event["action"] = action
        if offer_allowlist:
            # The buttons ask about the allowlist, so REBOT's line must too.
            event["offer_allowlist"] = True
        if tuning_hint_to_save is not None:
            event["tuning_hint"] = tuning_hint_to_save

        fallback_dialogue = _build_focus_checkin_fallback_dialogue(
            signal=signal,
            host=host,
            action=action,
            minutes_studied_today=today_minutes,
            checkins_today=variety_checkins,
            drift_count=drift_count,
            tuning_hint=tuning_hint_to_save,
            offer_allowlist=offer_allowlist,
        )

        normalized = await self._run_with_fallback(
            fn_name="run_focus_checkin_reaction",
            args=(event, [m.model_dump() for m in memories], personality.model_dump()),
            fallback_dialogue=fallback_dialogue,
            personality_state=personality,
            kwargs={"deadline_sec": self._reaction_budget_sec()},
            timeout_sec=self._reaction_budget_sec(),
        )
        return FocusAwarenessCheckinResponse(
            dialogue=normalized.dialogue,
            validation_status=normalized.validation_status,
            behavior=normalized.behavior,
            quick_replies=quick_replies,
            checkins_today=persisted_checkins,
            tuning_hint_saved=tuning_hint_saved,
            offer_allowlist=offer_allowlist,
        )

    async def generate_quiz_questions(
        self,
        *,
        session_id: str,
        topic: str,
        count: int = 8,
        difficulty: QuizDifficulty = "mixed",
    ) -> QuizGenerateResponse:
        """Generate trivia questions via orchestrator with deterministic offline fallback."""
        memories, _personality, _turns = await asyncio.to_thread(
            self._load_session_context,
            session_id,
            memory_limit=4,
        )
        short_circuit_reason = self._should_short_circuit_fallback()
        if short_circuit_reason is not None:
            logger.info("Quiz generation using offline fallback: %s", short_circuit_reason)
            return _build_offline_quiz_fallback(
                topic=topic,
                count=count,
                difficulty=difficulty,
            )

        target_fn = getattr(self._orchestrator, "run_quiz_questions_generate", None)
        if target_fn is None:
            logger.warning("run_quiz_questions_generate unavailable; using offline fallback.")
            return _build_offline_quiz_fallback(
                topic=topic,
                count=count,
                difficulty=difficulty,
            )

        quiz_kwargs = _filter_supported_kwargs(
            target_fn,
            {"memories": [m.model_dump() for m in memories]},
        )
        try:
            raw_result = await self._invoke_callable(
                target_fn,
                topic,
                count,
                difficulty,
                timeout_sec=self._llm_timeout_sec,
                **quiz_kwargs,
            )
            payload = _to_plain_dict(raw_result)
            if not str(payload.get("topic") or "").strip():
                payload["topic"] = topic
            validated = QuizGenerateResponse.model_validate(payload)
            if len(validated.questions) > count:
                validated = validated.model_copy(update={"questions": validated.questions[:count]})
            return validated
        except Exception as exc:
            logger.warning("run_quiz_questions_generate failed cleanly with fallback: %s", exc)
            return _build_offline_quiz_fallback(
                topic=topic,
                count=count,
                difficulty=difficulty,
            )


def _infer_time_of_day() -> str:
    """Return a coarse time-of-day label based on local server hour."""
    hour = datetime.now().astimezone().hour
    if 5 <= hour < 12:
        return "morning"
    if 12 <= hour < 17:
        return "afternoon"
    if 17 <= hour < 21:
        return "evening"
    return "night"


def _build_proactive_fallback_dialogue(
    memories: list[MemoryFact],
    is_returning: bool,
    *,
    store_context: dict[str, Any] | None = None,
    streak_context: dict[str, Any] | None = None,
) -> str:
    """Construct a friendly offline proactive greeting prioritizing weak_topic and goal."""
    if not is_returning:
        return "Hi! I'm REBOT, your study buddy. What's your name and what are we tackling today?"

    name_fact = next((m.value for m in memories if m.key.lower() == "name"), None)
    weak_topic = next((m.value for m in memories if m.key.lower() == "weak_topic"), None)
    subject_fact = next(
        (
            m.value
            for m in memories
            if m.key.lower() == "current_subject"
            or (
                str(getattr(m.category, "value", m.category)).lower()
                == MemoryCategory.SUBJECT.value
                and m.key.lower() != "weak_topic"
            )
        ),
        None,
    )
    goal_fact = next(
        (
            m.value
            for m in memories
            if str(getattr(m.category, "value", m.category)).lower() == MemoryCategory.GOAL.value
            or m.key.lower() in {"goal", "exam_date"}
        ),
        None,
    )

    greeting = f"Welcome back, {name_fact}!" if name_fact else "Welcome back!"
    parts: list[str] = [greeting]
    if weak_topic:
        parts.append(f"Want a quick 60-second recall quiz on {weak_topic} to lock it in?")
    if subject_fact and (not weak_topic or subject_fact.lower() != weak_topic.lower()):
        if weak_topic:
            parts.append(f"We can also pick up {subject_fact} right after.")
        else:
            parts.append(
                f"Ready to dive back into {subject_fact}? Want a quick 60-second recall quiz?"
            )
    if goal_fact:
        if weak_topic or subject_fact:
            parts.append(f"(Keeping your {goal_fact} in mind!)")
        else:
            parts.append(f"Your {goal_fact} is coming up—want a quick 60-second recall quiz?")

    ambient_hints: list[str] = []
    if streak_context:
        days = int(streak_context.get("current_streak") or 0)
        today_m = int(streak_context.get("today_minutes") or 0)
        goal_m = int(streak_context.get("daily_goal_minutes") or 60)
        streak_broken = bool(streak_context.get("streak_broken"))
        if days > 0:
            ambient_hints.append(f"Day {days} streak ({today_m} of {goal_m}m today)")
        elif streak_broken and today_m < goal_m:
            ambient_hints.append(
                f"streak paused — finish {goal_m - today_m}m today to restart with a "
                f"+{int(streak_context.get('comeback_bonus') or COMEBACK_BONUS_COINS)} "
                "comeback bonus"
            )
        elif today_m > 0:
            ambient_hints.append(f"{today_m} of {goal_m} minutes today")
    if store_context:
        worn = store_context.get("worn_items") or []
        if worn and isinstance(worn[0], dict) and worn[0].get("name"):
            ambient_hints.append(f"loving the {worn[0]['name']}")
        nearest = store_context.get("nearest_item")
        if isinstance(nearest, dict) and int(nearest.get("coins_needed") or 0) > 0:
            ambient_hints.append(
                f"{int(nearest['coins_needed'])} coins away from {nearest.get('name')}"
            )
    if ambient_hints:
        parts.append(f"Plus: {'; '.join(ambient_hints)}!")

    if len(parts) == 1:
        parts.append("Ready for a focused study sprint or a quick brain break?")
    return " ".join(parts)
