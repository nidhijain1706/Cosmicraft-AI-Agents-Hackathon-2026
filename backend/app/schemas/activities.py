"""Pydantic v2 schemas for Focus Mode and Simon Says activity endpoints."""

from __future__ import annotations

from typing import Annotated, Any

from pydantic import AfterValidator, BaseModel, Field, model_serializer

from app.schemas.memory import MemoryFact, NonBlankStr
from app.schemas.streaks import OptionalLocalDateStr, RewardSummary, TimezoneOffsetMin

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
    local_date: OptionalLocalDateStr = None
    timezone_offset_min: TimezoneOffsetMin = None


class FocusCompleteResponse(BaseModel):
    """Response payload for POST /v1/focus/complete."""

    focus_id: str
    status: str
    completed_sprints_total: int
    memory_updates: list[MemoryFact] = Field(default_factory=list)
    reward_summary: RewardSummary | None = None

    @model_serializer(mode="wrap")
    def _serialize_backward_compatible(self, handler: Any) -> dict[str, Any]:
        """Omit reward_summary when None so cancelled/legacy callers see exact baseline JSON."""
        data: dict[str, Any] = handler(self)
        if self.reward_summary is None:
            data.pop("reward_summary", None)
        return data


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


class FocusPreset(BaseModel):
    """One Pomodoro option on the Focus page: a focus sprint, then a break."""

    id: str = Field(description="Stable id, e.g. '25-5'.")
    focus_minutes: int = Field(ge=1, le=MAX_FOCUS_DURATION_SEC // 60)
    break_minutes: int = Field(ge=1, le=60)
    label: str = Field(description="Short name shown next to the times, e.g. 'Pomodoro'.")


class FocusPresetsResponse(BaseModel):
    """Response payload for GET /v1/focus/presets."""

    presets: list[FocusPreset]
    default_id: str = Field(description="The option selected when the Focus page opens.")
