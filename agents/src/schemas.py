"""Pydantic v2 schemas and safe fallback preset for REBOT behavior generation."""

from __future__ import annotations

from enum import StrEnum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

# Shared with docs/API_CONTRACTS.md (PR-01): keep names, types, and value ranges in sync.
AgentName = Literal["memory", "personality", "author", "tester", "orchestrator"]


class EyePreset(StrEnum):
    """Supported parametric SVG eye expressions for REBOT."""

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
    """Supported Web Audio API sound cues for REBOT."""

    NONE = "none"
    CHIME = "chime"
    CHIRP = "chirp"
    BOOP = "boop"
    FANFARE = "fanfare"
    SIGH = "sigh"
    ALERT = "alert"


class TriggerType(StrEnum):
    """Events that can trigger a REBOT behavior."""

    USER_CHAT = "user_chat"
    MOOD_CHANGE = "mood_change"
    TIME_OF_DAY = "time_of_day"
    FOCUS_TIMER = "focus_timer"
    PROACTIVE_MEMORY = "proactive_memory"
    SURPRISE_ME = "surprise_me"
    MANUAL_STUDIO = "manual_studio"


class TriggerSpec(BaseModel):
    """Metadata describing why a behavior was triggered."""

    model_config = ConfigDict(extra="forbid")

    type: TriggerType
    condition: str = Field(..., min_length=1)


class Keyframe(BaseModel):
    """Single hardware-portable animation frame for REBOT.

    Unknown fields are rejected so drafts cannot smuggle browser-specific
    (CSS/DOM) instructions past the Tester (PRD Section 9, Hardware Portability).
    """

    model_config = ConfigDict(extra="forbid")

    eyes: EyePreset
    tilt_deg: float
    color: str
    sound: SoundPreset = SoundPreset.NONE
    duration_ms: int


class BehaviorJSON(BaseModel):
    """Hardware-portable behavior script executed by REBOT's simulator."""

    model_config = ConfigDict(extra="forbid")

    behavior_id: str = Field(..., min_length=1)
    name: str = Field(..., min_length=1)
    version: str = Field(default="1.0", min_length=1)
    trigger: TriggerSpec
    mood_tag: str = Field(default="neutral", min_length=1)
    dialogue: str = Field(default="")
    keyframes: list[Keyframe]


class MemoryFact(BaseModel):
    """Structured user fact persisted across sessions by the Memory Agent."""

    id: str | None = None
    session_id: str | None = None
    category: str = Field(..., min_length=1)
    key: str = Field(..., min_length=1)
    value: str = Field(..., min_length=1)
    confidence: float = Field(default=1.0, ge=0.0, le=1.0)
    created_at: str | None = None
    updated_at: str | None = None


class PersonalityState(BaseModel):
    """REBOT's current mood, energy, and persona directives.

    Trait meters are integers in [0, 100] per docs/API_CONTRACTS.md.
    """

    session_id: str | None = None
    mood: str = Field(default="curious", min_length=1)
    energy: int = Field(default=70, ge=0, le=100)
    playfulness: int = Field(default=70, ge=0, le=100)
    warmth: int = Field(default=90, ge=0, le=100)
    tone_directives: list[str] = Field(default_factory=list)
    updated_at: str | None = None


class AgentTraceStep(BaseModel):
    """Single agent step, shown with each chat reply as its live agent trace."""

    step_index: int = Field(default=0, ge=0)
    agent: AgentName
    status: Literal["running", "passed", "failed", "completed", "fallback"]
    attempt: int = Field(default=1, ge=1)
    duration_ms: int = Field(default=0, ge=0)
    summary: str = ""
    errors: list[str] = Field(default_factory=list)


class ValidationResult(BaseModel):
    """Outcome returned by the deterministic Tester Agent."""

    passed: bool
    errors: list[str] = Field(default_factory=list)


class OrchestratorResponse(BaseModel):
    """Final response returned by the multi-agent Orchestrator."""

    behavior: BehaviorJSON
    validation_status: Literal["passed", "fallback"]
    retry_count: int = Field(default=0, ge=0)
    personality_state: PersonalityState
    trace: list[AgentTraceStep] = Field(default_factory=list)
    memory_updates: list[MemoryFact] = Field(default_factory=list)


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
