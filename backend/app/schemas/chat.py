"""Pydantic v2 schemas and safe fallback preset for REVA orchestration endpoints."""

from __future__ import annotations

from enum import StrEnum
from typing import Annotated, Any, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field


def _require_non_blank(value: str) -> str:
    stripped = value.strip()
    if not stripped:
        raise ValueError("Value must not be empty or whitespace-only.")
    return stripped


NonBlankStr = Annotated[str, Field(min_length=1), AfterValidator(_require_non_blank)]
AgentName = Literal["memory", "personality", "author", "tester", "orchestrator"]
TraceStatus = Literal["running", "passed", "failed", "fallback", "completed"]
ValidationStatus = Literal["passed", "fallback"]


class EyePreset(StrEnum):
    """Supported parametric SVG eye expressions for REVA."""

    NEUTRAL = "neutral"
    HAPPY = "happy"
    CURIOUS = "curious"
    FOCUSED = "focused"
    SLEEPY = "sleepy"
    EXCITED = "excited"
    SAD = "sad"
    WINK = "wink"
    THINKING = "thinking"
    DIZZY = "dizzy"


class SoundPreset(StrEnum):
    """Supported Web Audio API sound cues for REVA."""

    NONE = "none"
    CHIME = "chime"
    CHIRP = "chirp"
    BOOP = "boop"
    FANFARE = "fanfare"
    SIGH = "sigh"
    ALERT = "alert"


class TriggerType(StrEnum):
    """Events that can trigger a REVA behavior."""

    USER_CHAT = "user_chat"
    MOOD_CHANGE = "mood_change"
    TIME_OF_DAY = "time_of_day"
    FOCUS_TIMER = "focus_timer"
    PROACTIVE_MEMORY = "proactive_memory"
    SURPRISE_ME = "surprise_me"
    MANUAL_STUDIO = "manual_studio"


class MemoryCategory(StrEnum):
    """Allowed memory categories per docs/API_CONTRACTS.md."""

    PROFILE = "profile"
    SUBJECT = "subject"
    PREFERENCE = "preference"
    GAME_RESULT = "game_result"
    FOCUS_STAT = "focus_stat"
    GOAL = "goal"


class TriggerSpec(BaseModel):
    """Metadata describing why a behavior was triggered."""

    model_config = ConfigDict(extra="forbid")

    type: TriggerType
    condition: str = Field(..., min_length=1)


class Keyframe(BaseModel):
    """Single hardware-portable animation frame for REVA."""

    model_config = ConfigDict(extra="forbid")

    eyes: EyePreset
    tilt_deg: float
    color: str
    sound: SoundPreset = SoundPreset.NONE
    duration_ms: int


class BehaviorJSON(BaseModel):
    """Hardware-portable behavior script executed by REVA's simulator."""

    model_config = ConfigDict(extra="forbid")

    behavior_id: str = Field(..., min_length=1)
    name: str = Field(..., min_length=1)
    version: str = Field(default="1.0", min_length=1)
    trigger: TriggerSpec
    mood_tag: str = Field(default="neutral", min_length=1)
    dialogue: str = Field(default="")
    keyframes: list[Keyframe]


class MemoryFact(BaseModel):
    """Persisted user fact returned across orchestration endpoints."""

    id: str
    session_id: str
    category: MemoryCategory | str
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


class AgentTraceStep(BaseModel):
    """Single step recorded for the REVA Studio trace inspector."""

    step_index: int = Field(default=0, ge=0)
    agent: AgentName
    status: TraceStatus
    attempt: int = Field(default=1, ge=1)
    duration_ms: int = Field(default=0, ge=0)
    summary: str = ""
    errors: list[str] = Field(default_factory=list)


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


SAFE_FALLBACK_BEHAVIOR = BehaviorJSON(
    behavior_id="beh_safe_fallback_01",
    name="gentle_safe_nod",
    version="1.0",
    trigger=TriggerSpec(
        type=TriggerType.USER_CHAT,
        condition="safe_fallback",
    ),
    mood_tag="calm",
    dialogue="I'm right here with you—let's keep going!",
    keyframes=[
        Keyframe(
            eyes=EyePreset.HAPPY,
            tilt_deg=0,
            color="#60A5FA",
            sound=SoundPreset.NONE,
            duration_ms=450,
        ),
        Keyframe(
            eyes=EyePreset.NEUTRAL,
            tilt_deg=0,
            color="#60A5FA",
            sound=SoundPreset.NONE,
            duration_ms=450,
        ),
    ],
)
