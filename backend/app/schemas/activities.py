"""Pydantic v2 schemas for Focus Mode and Simon Says activity endpoints."""

from __future__ import annotations

from typing import Annotated

from pydantic import AfterValidator, BaseModel, Field

from app.schemas.memory import MemoryFact, NonBlankStr

MAX_FOCUS_DURATION_SEC = 4 * 3600
MAX_TOPIC_LENGTH = 120


def _normalize_optional_topic(value: str | None) -> str | None:
    if value is None:
        return None
    stripped = value.strip()
    if not stripped:
        return None
    if len(stripped) > MAX_TOPIC_LENGTH:
        raise ValueError(f"Topic must be at most {MAX_TOPIC_LENGTH} characters.")
    return stripped


OptionalTopic = Annotated[str | None, AfterValidator(_normalize_optional_topic)]


class FocusStartRequest(BaseModel):
    """Request payload for POST /v1/focus/start."""

    session_id: NonBlankStr
    duration_sec: int = Field(..., ge=1, le=MAX_FOCUS_DURATION_SEC)
    topic: OptionalTopic = None


class FocusStartResponse(BaseModel):
    """Response payload for POST /v1/focus/start."""

    focus_id: str
    session_id: str
    status: str
    duration_sec: int
    topic: str | None = None
    started_at: str


class FocusCompleteRequest(BaseModel):
    """Request payload for POST /v1/focus/complete."""

    session_id: NonBlankStr
    focus_id: NonBlankStr
    completed: bool


class FocusCompleteResponse(BaseModel):
    """Response payload for POST /v1/focus/complete."""

    focus_id: str
    status: str
    completed_sprints_total: int
    memory_updates: list[MemoryFact] = Field(default_factory=list)


class FocusCheckinRequest(BaseModel):
    """Request payload for POST /v1/focus/checkin."""

    session_id: NonBlankStr
    focus_id: NonBlankStr
    topic: OptionalTopic = None
    achieved: bool


class FocusCheckinResponse(BaseModel):
    """Response payload for POST /v1/focus/checkin."""

    focus_id: str
    achieved: bool
    memory_updates: list[MemoryFact] = Field(default_factory=list)


class SimonResultRequest(BaseModel):
    """Request payload for POST /v1/games/simon/result."""

    session_id: NonBlankStr
    won: bool
    score: int = Field(..., ge=0)
    rounds: int = Field(..., ge=0)


class SimonResultResponse(BaseModel):
    """Response payload for POST /v1/games/simon/result."""

    game_id: str
    session_id: str
    recorded: bool = True
    high_score: int
    memory_updates: list[MemoryFact] = Field(default_factory=list)
