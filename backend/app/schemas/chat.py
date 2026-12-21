"""Pydantic v2 schemas for REVA orchestration endpoints.

Shared behavior contracts are imported from ``agents.src.schemas`` and memory/personality
models are reused from ``app.schemas.memory`` when available to prevent schema drift.
"""

from __future__ import annotations

import sys
from enum import StrEnum
from pathlib import Path
from typing import Annotated, Any, Literal

from pydantic import AfterValidator, BaseModel, Field

_REPO_ROOT = Path(__file__).resolve().parents[3]
if (_REPO_ROOT / "agents").is_dir() and str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from agents.src.schemas import (  # noqa: E402
    SAFE_FALLBACK_BEHAVIOR,
    AgentName,
    AgentTraceStep,
    BehaviorJSON,
    EyePreset,
    Keyframe,
    SoundPreset,
    TriggerSpec,
    TriggerType,
)


def _require_non_blank(value: str) -> str:
    stripped = value.strip()
    if not stripped:
        raise ValueError("Value must not be empty or whitespace-only.")
    return stripped


NonBlankStr = Annotated[str, Field(min_length=1), AfterValidator(_require_non_blank)]
TraceStatus = Literal["running", "passed", "failed", "fallback", "completed"]
ValidationStatus = Literal["passed", "fallback"]

try:
    from app.schemas.memory import (  # type: ignore[import-not-found]
        MemoryCategory,
        MemoryFact,
        PersonalityState,
    )
except ImportError:

    class MemoryCategory(StrEnum):
        """Allowed memory categories per docs/API_CONTRACTS.md."""

        PROFILE = "profile"
        SUBJECT = "subject"
        PREFERENCE = "preference"
        GAME_RESULT = "game_result"
        FOCUS_STAT = "focus_stat"
        GOAL = "goal"

    class MemoryFact(BaseModel):
        """Persisted user fact returned across orchestration endpoints."""

        id: str
        session_id: str
        category: MemoryCategory
        key: str
        value: str
        confidence: float = Field(default=1.0, ge=0.0, le=1.0)
        updated_at: str

    class PersonalityState(BaseModel):
        """REVA's current mood and trait meters (0-100) per session."""

        session_id: str
        mood: str = Field(default="curious", min_length=1)
        energy: int = Field(default=70, ge=0, le=100)
        playfulness: int = Field(default=70, ge=0, le=100)
        warmth: int = Field(default=90, ge=0, le=100)
        updated_at: str


class ChatRequest(BaseModel):
    """Request payload for POST /v1/chat and POST /v1/chat/stream."""

    session_id: NonBlankStr = "student_default"
    message: NonBlankStr
    mood: str | None = None
    context: dict[str, Any] = Field(default_factory=dict)


class ChatResponse(BaseModel):
    """Response payload for POST /v1/chat."""

    run_id: str
    session_id: str
    status: Literal["completed", "fallback"] = "completed"
    dialogue: str
    validation_status: ValidationStatus
    retry_count: int = Field(default=0, ge=0)
    behavior: BehaviorJSON
    trace: list[AgentTraceStep] = Field(default_factory=list)
    memory_updates: list[MemoryFact] = Field(default_factory=list)
    personality_state: PersonalityState


class StudioGenerateRequest(BaseModel):
    """Request payload for POST /v1/studio/generate."""

    session_id: NonBlankStr = "student_default"
    prompt: NonBlankStr
    mood: str | None = None


class StudioGenerateResponse(BaseModel):
    """Response payload for POST /v1/studio/generate."""

    run_id: str
    session_id: str
    prompt: str
    validation_status: ValidationStatus
    retry_count: int = Field(default=0, ge=0)
    behavior: BehaviorJSON
    trace: list[AgentTraceStep] = Field(default_factory=list)


class ProactiveResponse(BaseModel):
    """Response payload for GET /v1/proactive."""

    session_id: str
    is_returning_user: bool
    dialogue: str
    validation_status: ValidationStatus
    behavior: BehaviorJSON
    referenced_memories: list[MemoryFact] = Field(default_factory=list)
    personality_state: PersonalityState


class SurpriseRequest(BaseModel):
    """Request payload for POST /v1/surprise."""

    session_id: NonBlankStr = "student_default"
    mood: str | None = None


class SurpriseResponse(BaseModel):
    """Response payload for POST /v1/surprise."""

    run_id: str
    session_id: str
    validation_status: ValidationStatus
    retry_count: int = Field(default=0, ge=0)
    dialogue: str
    behavior: BehaviorJSON
    trace: list[AgentTraceStep] = Field(default_factory=list)
    personality_state: PersonalityState


class ReactionPayload(BaseModel):
    """Tester-validated reaction payload attached to Store/Focus/Streak responses."""

    dialogue: str
    validation_status: ValidationStatus
    behavior: BehaviorJSON


__all__ = [
    "SAFE_FALLBACK_BEHAVIOR",
    "AgentName",
    "AgentTraceStep",
    "BehaviorJSON",
    "ChatRequest",
    "ChatResponse",
    "EyePreset",
    "Keyframe",
    "MemoryCategory",
    "MemoryFact",
    "NonBlankStr",
    "PersonalityState",
    "ProactiveResponse",
    "ReactionPayload",
    "SoundPreset",
    "StudioGenerateRequest",
    "StudioGenerateResponse",
    "SurpriseRequest",
    "SurpriseResponse",
    "TraceStatus",
    "TriggerSpec",
    "TriggerType",
    "ValidationStatus",
]
