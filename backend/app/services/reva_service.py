"""Application service coordinating SQLite persistence, REVA orchestrator, and fallbacks."""

from __future__ import annotations

import asyncio
import inspect
import logging
import os
import sys
import time
from collections.abc import AsyncIterator, Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Protocol
from uuid import uuid4

from pydantic import BaseModel, Field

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
    StudioGenerateRequest,
    StudioGenerateResponse,
    SurpriseRequest,
    SurpriseResponse,
    ValidationStatus,
)

logger = logging.getLogger(__name__)

_VALID_MEMORY_CATEGORIES = frozenset(category.value for category in MemoryCategory)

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
    """Minimal repository contract required by RevaService (matches PR-04 MemoryRepository)."""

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


class OrchestratorTurnPayload(BaseModel):
    """Flexible request payload passed to orchestrator.run_turn / stream_turn."""

    session_id: str
    message: str
    mood: str | None = None
    context: dict[str, Any] = Field(default_factory=dict)
    trigger_type: str = "user_chat"
    memories: list[dict[str, Any]] = Field(default_factory=list)
    personality_state: dict[str, Any] = Field(default_factory=dict)
    recent_turns: list[dict[str, Any]] = Field(default_factory=list)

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


class RevaService:
    """Orchestration service connecting SQLite memory, agents, and fallback handling."""

    def __init__(
        self,
        *,
        memory_repo: MemoryRepositoryProtocol | None = None,
        orchestrator: Any | None = None,
        llm_timeout_sec: float = 30.0,
    ) -> None:
        self._repo = memory_repo or get_default_memory_repo()
        self._orchestrator_injected = orchestrator is not None
        self._orchestrator = (
            orchestrator if orchestrator is not None else _load_default_orchestrator()
        )
        self._llm_timeout_sec = llm_timeout_sec

    async def _invoke_callable(self, fn: Callable[..., Any], *args: Any, **kwargs: Any) -> Any:
        """Execute a sync or async orchestrator callable with timeout protection."""
        if inspect.iscoroutinefunction(fn):
            return await asyncio.wait_for(fn(*args, **kwargs), timeout=self._llm_timeout_sec)

        result = await asyncio.wait_for(
            asyncio.to_thread(fn, *args, **kwargs),
            timeout=self._llm_timeout_sec,
        )
        if inspect.isawaitable(result):
            return await asyncio.wait_for(result, timeout=self._llm_timeout_sec)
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

        started = time.perf_counter()
        try:
            raw_result = await self._invoke_callable(target_fn, *args)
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

    def _load_session_context(
        self,
        session_id: str,
    ) -> tuple[list[MemoryFact], PersonalityState, list[dict[str, Any]]]:
        """Load top memories, personality state, and recent turns for a session."""
        try:
            raw_memories = self._repo.get_top_memories(session_id=session_id, limit=10)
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

    async def run_chat(self, request: ChatRequest) -> ChatResponse:
        """Execute a synchronous chat turn with persistence and graceful fallback."""
        run_id = _new_run_id()
        memories, personality, turns = await asyncio.to_thread(
            self._load_session_context, request.session_id
        )
        fallback_dialogue = (
            "I'm right here with you! My cloud brain is taking a breather, "
            "so let's keep going together."
        )
        payload = OrchestratorTurnPayload(
            session_id=request.session_id,
            message=request.message,
            mood=request.mood,
            context=request.context,
            trigger_type="user_chat",
            memories=[m.model_dump() for m in memories],
            personality_state=personality.model_dump(),
            recent_turns=turns,
        )
        normalized = await self._run_with_fallback(
            fn_name="run_turn",
            args=(payload,),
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
            payload = OrchestratorTurnPayload(
                session_id=request.session_id,
                message=request.message,
                mood=request.mood,
                context=request.context,
                trigger_type="user_chat",
                memories=[m.model_dump() for m in memories],
                personality_state=personality.model_dump(),
                recent_turns=turns,
            )
            try:
                async with asyncio.timeout(self._llm_timeout_sec):
                    stream_fn = getattr(self._orchestrator, "stream_turn", None)
                    if stream_fn is not None:
                        stream_obj = stream_fn(payload)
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
                            raw_result = await self._invoke_callable(run_fn, payload)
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

    async def generate_studio_behavior(
        self,
        request: StudioGenerateRequest,
    ) -> StudioGenerateResponse:
        """Run a plain-English Studio prompt through the Author <-> Tester loop."""
        run_id = _new_run_id()
        memories, personality, _turns = await asyncio.to_thread(
            self._load_session_context, request.session_id
        )
        fallback_dialogue = (
            "Studio preview fell back to a safe idle nod while offline—try again with an API key!"
        )
        payload = OrchestratorTurnPayload(
            session_id=request.session_id,
            message=request.prompt,
            mood=request.mood,
            context={"mode": "studio"},
            trigger_type="manual_studio",
            memories=[m.model_dump() for m in memories],
            personality_state=personality.model_dump(),
            recent_turns=[],
        )
        normalized = await self._run_with_fallback(
            fn_name="run_studio_generate",
            fallback_fn_name="run_turn",
            args=(payload,),
            fallback_dialogue=fallback_dialogue,
            personality_state=personality,
        )

        return StudioGenerateResponse(
            run_id=run_id,
            session_id=request.session_id,
            prompt=request.prompt,
            validation_status=normalized.validation_status,
            retry_count=normalized.retry_count,
            behavior=normalized.behavior,
            trace=normalized.trace,
        )

    async def get_proactive_greeting(
        self,
        *,
        session_id: str,
        time_of_day: str | None = None,
    ) -> ProactiveResponse:
        """Generate a memory-driven proactive greeting or first-time onboarding prompt."""
        memories, personality, _turns = await asyncio.to_thread(
            self._load_session_context, session_id
        )
        is_returning = len(memories) > 0
        resolved_time = time_of_day or _infer_time_of_day()
        fallback_dialogue = _build_proactive_fallback_dialogue(memories, is_returning)

        normalized = await self._run_with_fallback(
            fn_name="run_proactive_greeting",
            args=(
                [m.model_dump() for m in memories],
                personality.model_dump(),
                resolved_time,
            ),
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
            referenced = memories[:5]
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
        fallback_dialogue = (
            "Quick brain-break riddle: What has keys but opens no locks? (A keyboard—or a piano!)"
        )
        normalized = await self._run_with_fallback(
            fn_name="run_surprise_me",
            args=(
                [m.model_dump() for m in memories],
                personality.model_dump(),
            ),
            fallback_dialogue=fallback_dialogue,
            personality_state=personality,
        )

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
) -> str:
    """Construct a friendly offline proactive greeting from stored memories."""
    if not is_returning:
        return "Hi! I'm REVA, your study buddy. What's your name and what are we tackling today?"

    name_fact = next((m.value for m in memories if m.key == "name"), None)
    subject_fact = next((m.value for m in memories if m.key == "current_subject"), None)
    greeting = f"Welcome back, {name_fact}!" if name_fact else "Welcome back!"
    if subject_fact:
        return f"{greeting} Ready to dive back into {subject_fact}?"
    return f"{greeting} Ready for a focused study sprint or a quick brain break?"
