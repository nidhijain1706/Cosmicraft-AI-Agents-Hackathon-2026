"""Pydantic v2 schemas for REBOT Memory Dashboard and persistence APIs."""

from __future__ import annotations

from enum import StrEnum
from typing import Annotated

from pydantic import AfterValidator, BaseModel, Field, model_validator


def _require_non_blank(value: str) -> str:
    stripped = value.strip()
    if not stripped:
        raise ValueError("Value must not be empty or whitespace-only.")
    return stripped


NonBlankStr = Annotated[str, Field(min_length=1), AfterValidator(_require_non_blank)]


class MemoryCategory(StrEnum):
    """Allowed memory categories per docs/API_CONTRACTS.md."""

    PROFILE = "profile"
    SUBJECT = "subject"
    PREFERENCE = "preference"
    GAME_RESULT = "game_result"
    FOCUS_STAT = "focus_stat"
    GOAL = "goal"


class MemoryFact(BaseModel):
    """Persisted user memory fact returned by Memory APIs."""

    id: str
    session_id: str
    category: MemoryCategory
    key: str
    value: str
    confidence: float = Field(default=1.0, ge=0.0, le=1.0)
    updated_at: str


class PersonalityState(BaseModel):
    """REBOT's persisted mood and trait meters (0-100) per session."""

    session_id: str
    mood: str = Field(default="curious", min_length=1)
    energy: int = Field(default=70, ge=0, le=100)
    playfulness: int = Field(default=70, ge=0, le=100)
    warmth: int = Field(default=90, ge=0, le=100)
    updated_at: str


class ConversationTurn(BaseModel):
    """Persisted chat turn stored for cross-turn and cross-session context."""

    id: str
    session_id: str
    role: str
    content: str
    mood: str | None = None
    created_at: str


class MemoryUpsertRequest(BaseModel):
    """Request payload for POST /v1/memory."""

    session_id: NonBlankStr
    category: MemoryCategory
    key: NonBlankStr
    value: NonBlankStr
    confidence: float = Field(default=1.0, ge=0.0, le=1.0)


class MemoryPatchRequest(BaseModel):
    """Request payload for PATCH /v1/memory/{memory_id}."""

    value: NonBlankStr | None = None
    category: MemoryCategory | None = None

    @model_validator(mode="after")
    def validate_at_least_one_field(self) -> MemoryPatchRequest:
        """Ensure at least one updatable field is supplied."""
        if self.value is None and self.category is None:
            raise ValueError("At least one of 'value' or 'category' must be provided.")
        return self


class MemoryListResponse(BaseModel):
    """Response payload for GET /v1/memory."""

    session_id: str
    memories: list[MemoryFact]
    personality_state: PersonalityState


class MemoryResponse(BaseModel):
    """Response payload for POST /v1/memory and PATCH /v1/memory/{memory_id}."""

    memory: MemoryFact


class MemoryDeleteResponse(BaseModel):
    """Response payload for DELETE /v1/memory/{memory_id}."""

    deleted: bool = True
    id: str


class MemoryResetResponse(BaseModel):
    """Response payload for DELETE /v1/memory?session_id=..."""

    session_id: str
    deleted_count: int


class TurnsListResponse(BaseModel):
    """Response payload for GET /v1/turns."""

    session_id: str
    turns: list[ConversationTurn] = Field(default_factory=list)


class WelcomeResponse(BaseModel):
    """The Today page's one-line welcome.

    "Hello <name>, Welcome back!", or "Hi there! I'm REBOT." on a first visit (no name yet).
    """

    session_id: str
    name: str | None = None
    text: str
