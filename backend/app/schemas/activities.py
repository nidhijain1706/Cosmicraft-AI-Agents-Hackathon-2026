"""Pydantic v2 schemas for Focus Mode, Mini-Games, and Focus Awareness endpoints."""

from __future__ import annotations

import math
import re
from typing import Annotated, Any, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_serializer, model_validator

from app.economy_config import (
    AWAY_THRESHOLD_SEC,
    DROWSY_THRESHOLD_SEC,
    HEAD_TURNED_THRESHOLD_SEC,
    PHONE_THRESHOLD_SEC,
    SIGNAL_COOLDOWN_SEC,
    SITE_THRESHOLD_SEC,
    STUDYING_SILENCE_SEC,
    WINDOW_PRESENCE_RATIO,
    YAWN_COUNT_THRESHOLD,
    YAWN_WINDOW_SEC,
)
from app.schemas.chat import BehaviorJSON, ValidationStatus
from app.schemas.memory import MemoryFact, NonBlankStr
from app.schemas.streaks import OptionalLocalDateStr, RewardSummary, TimezoneOffsetMin

MAX_FOCUS_DURATION_SEC = 4 * 3600
MAX_TOPIC_LENGTH = 120
MAX_QUIZ_TOPIC_LENGTH = 80
MAX_QUIZ_COUNT = 12
# Check-in counters only shape REBOT's wording; anything above these is not a real day.
MAX_CHECKIN_MINUTES_TODAY = 24 * 60
MAX_CHECKIN_COUNT = 1000
MAX_GAME_METADATA_KEYS = 8
MAX_GAME_METADATA_KEY_LEN = 40
MAX_GAME_METADATA_STR_LEN = 64
MAX_HOSTNAME_LENGTH = 253
MAX_HOST_LIST_SIZE = 100
MAX_TUNING_HINT_LENGTH = 120

_GAME_TYPE_RE = re.compile(r"^[a-z0-9_]{1,40}$")
_METADATA_KEY_RE = re.compile(r"^[a-zA-Z0-9_]{1,40}$")
_HOSTNAME_LABEL_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
_HOSTNAME_TLD_RE = re.compile(r"^[a-z]{2,63}$")
_URL_LIKE_RE = re.compile(
    r"(?:://|\bwww\.|\bdata:[a-z0-9.+-]+/|[a-z0-9-]+\.[a-z]{2,}/)",
    re.IGNORECASE,
)
_BASE64_BLOB_RE = re.compile(r"^[A-Za-z0-9+/=]{32,}$")


def _normalize_optional_topic(value: str | None) -> str | None:
    if value is None:
        return None
    stripped = value.strip()
    if not stripped:
        return None
    if len(stripped) > MAX_TOPIC_LENGTH:
        raise ValueError(f"Topic must be at most {MAX_TOPIC_LENGTH} characters.")
    return stripped


def _validate_game_type(value: str) -> str:
    stripped = value.strip()
    if not _GAME_TYPE_RE.fullmatch(stripped):
        raise ValueError("game_type must be a lowercase slug matching ^[a-z0-9_]{1,40}$.")
    return stripped


GameMetadataScalar = str | int | float | bool | None


def _validate_game_metadata(
    value: dict[str, GameMetadataScalar] | None,
) -> dict[str, GameMetadataScalar] | None:
    if value is None:
        return None
    if len(value) > MAX_GAME_METADATA_KEYS:
        raise ValueError(f"metadata may contain at most {MAX_GAME_METADATA_KEYS} keys.")

    cleaned: dict[str, GameMetadataScalar] = {}
    for raw_key, raw_val in value.items():
        key = raw_key.strip()
        if not _METADATA_KEY_RE.fullmatch(key):
            raise ValueError(
                f"metadata key '{raw_key}' must match "
                f"^[a-zA-Z0-9_]{{1,{MAX_GAME_METADATA_KEY_LEN}}}$."
            )
        if isinstance(raw_val, str):
            trimmed = raw_val.strip()
            if len(trimmed) > MAX_GAME_METADATA_STR_LEN:
                raise ValueError(
                    f"metadata value for '{key}' must be at most "
                    f"{MAX_GAME_METADATA_STR_LEN} characters."
                )
            if _URL_LIKE_RE.search(trimmed) or _BASE64_BLOB_RE.fullmatch(trimmed):
                raise ValueError(
                    f"metadata value for '{key}' must not contain URLs, data URIs, or blobs."
                )
            cleaned[key] = trimmed
        elif isinstance(raw_val, float) and not isinstance(raw_val, bool):
            if not math.isfinite(raw_val):
                raise ValueError(f"metadata value for '{key}' must be a finite number.")
            cleaned[key] = raw_val
        elif isinstance(raw_val, (bool, int)) or raw_val is None:
            cleaned[key] = raw_val
        else:
            raise ValueError(f"metadata value for '{key}' must be a scalar.")
    return cleaned


def validate_hostname(value: str) -> str:
    """Validate and normalize a bare hostname (rejecting schemes, paths, queries, and ports)."""
    host = value.strip().lower()
    if not host or len(host) > MAX_HOSTNAME_LENGTH:
        raise ValueError(f"Hostname must be between 1 and {MAX_HOSTNAME_LENGTH} characters.")
    if any(ch not in "abcdefghijklmnopqrstuvwxyz0123456789.-" for ch in host):
        raise ValueError(
            "Entries must be hostnames only (no schemes, paths, queries, ports, or wildcards)."
        )
    if host == "localhost":
        return host
    labels = host.split(".")
    if (
        len(labels) < 2
        or not all(_HOSTNAME_LABEL_RE.fullmatch(label) for label in labels)
        or not _HOSTNAME_TLD_RE.fullmatch(labels[-1])
    ):
        raise ValueError(f"'{value}' is not a valid hostname.")
    return host


def _validate_hostname_list(values: list[str]) -> list[str]:
    if len(values) > MAX_HOST_LIST_SIZE:
        raise ValueError(f"Host list may contain at most {MAX_HOST_LIST_SIZE} entries.")
    deduped: list[str] = []
    seen: set[str] = set()
    for raw in values:
        normalized = validate_hostname(raw)
        if normalized not in seen:
            seen.add(normalized)
            deduped.append(normalized)
    return deduped


def _validate_optional_tuning_hint(value: str | None) -> str | None:
    if value is None:
        return None
    stripped = value.strip()
    if not stripped:
        return None
    if len(stripped) > MAX_TUNING_HINT_LENGTH:
        raise ValueError(f"tuning_hint must be at most {MAX_TUNING_HINT_LENGTH} characters.")
    lowered = stripped.lower()
    if (
        _URL_LIKE_RE.search(stripped)
        or "://" in lowered
        or "data:" in lowered
        or "base64" in lowered
        or _BASE64_BLOB_RE.fullmatch(stripped)
    ):
        raise ValueError(
            "tuning_hint must not contain URLs, URI schemes, data URIs, or base64 blobs."
        )
    return stripped


def _validate_optional_hostname(value: str | None) -> str | None:
    if value is None:
        return None
    return validate_hostname(value)


def _validate_quiz_topic(value: str) -> str:
    stripped = value.strip()
    if not stripped:
        raise ValueError("topic must not be empty or whitespace-only.")
    if len(stripped) > MAX_QUIZ_TOPIC_LENGTH:
        raise ValueError(f"topic must be at most {MAX_QUIZ_TOPIC_LENGTH} characters.")
    return stripped


OptionalTopic = Annotated[str | None, AfterValidator(_normalize_optional_topic)]
GameTypeSlug = Annotated[str, AfterValidator(_validate_game_type)]
GameMetadata = Annotated[
    dict[str, GameMetadataScalar] | None,
    AfterValidator(_validate_game_metadata),
]
HostnameList = Annotated[list[str], AfterValidator(_validate_hostname_list)]
OptionalHostname = Annotated[str | None, AfterValidator(_validate_optional_hostname)]
OptionalTuningHint = Annotated[str | None, AfterValidator(_validate_optional_tuning_hint)]
QuizTopicStr = Annotated[str, AfterValidator(_validate_quiz_topic)]

AwarenessSignal = Literal[
    "drowsy",
    "eyes_closed",
    "yawning",
    "phone",
    "site_check",
    "tab_left",
    "head_turned",
    "away",
    "cam_enabled",
    "welcome_back",
    "drift_escalate",
    "false_alarm",
    "distress_care",
]
AwarenessAction = Literal[
    "stretch",
    "play_game",
    "short_rest",
    "im_fine",
    "studying",
    "just_a_break",
    "not_now",
    "false_alarm",
    "allowlist_yes",
    "allowlist_no",
]
QuizDifficulty = Literal["easy", "medium", "mixed"]
QuizSource = Literal["llm", "mock", "fallback"]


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
    focus_cam_active: bool = False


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


class GameResultRequest(BaseModel):
    """Request payload for POST /v1/games/result."""

    session_id: NonBlankStr
    game_type: GameTypeSlug
    won: bool
    score: int = Field(..., ge=0)
    rounds: int = Field(..., ge=0)
    metadata: GameMetadata = None
    local_date: OptionalLocalDateStr = None
    timezone_offset_min: TimezoneOffsetMin = None


class GameResultResponse(BaseModel):
    """Response payload for POST /v1/games/result."""

    game_id: str
    session_id: str
    game_type: str
    recorded: bool = True
    high_score: int
    best_metric: dict[str, GameMetadataScalar] | None = None
    coins_earned: int = 0
    total_coins: int = 0
    memory_updates: list[MemoryFact] = Field(default_factory=list)


class GameHighScoreEntry(BaseModel):
    """Per-game summary returned by GET /v1/games/high-scores."""

    game_type: str
    high_score: int
    plays: int
    wins: int
    best_metric: dict[str, GameMetadataScalar] | None = None
    last_played_at: str


class GameHighScoresResponse(BaseModel):
    """Response payload for GET /v1/games/high-scores."""

    session_id: str
    scores: dict[str, GameHighScoreEntry] = Field(default_factory=dict)


class AwarenessThresholds(BaseModel):
    """Validated Focus Awareness timing thresholds (single-source defaults)."""

    model_config = ConfigDict(extra="forbid")

    drowsy_threshold_sec: int = Field(default=DROWSY_THRESHOLD_SEC, ge=60, le=120)
    phone_threshold_sec: int = Field(default=PHONE_THRESHOLD_SEC, ge=60, le=180)
    head_turned_threshold_sec: int = Field(default=HEAD_TURNED_THRESHOLD_SEC, ge=60, le=180)
    away_threshold_sec: int = Field(default=AWAY_THRESHOLD_SEC, ge=60, le=180)
    site_threshold_sec: int = Field(default=SITE_THRESHOLD_SEC, ge=60, le=180)
    yawn_count_threshold: int = Field(default=YAWN_COUNT_THRESHOLD, ge=2, le=6)
    yawn_window_sec: int = Field(default=YAWN_WINDOW_SEC, ge=300, le=900)
    window_presence_ratio: float = Field(default=WINDOW_PRESENCE_RATIO, ge=0.6, le=1.0)
    signal_cooldown_sec: int = Field(default=SIGNAL_COOLDOWN_SEC, ge=300, le=900)
    studying_silence_sec: int = Field(default=STUDYING_SILENCE_SEC, ge=1200, le=1800)


class AwarenessThresholdsPatch(BaseModel):
    """Partial update payload for Focus Awareness thresholds."""

    model_config = ConfigDict(extra="forbid")

    drowsy_threshold_sec: int | None = Field(default=None, ge=60, le=120)
    phone_threshold_sec: int | None = Field(default=None, ge=60, le=180)
    head_turned_threshold_sec: int | None = Field(default=None, ge=60, le=180)
    away_threshold_sec: int | None = Field(default=None, ge=60, le=180)
    site_threshold_sec: int | None = Field(default=None, ge=60, le=180)
    yawn_count_threshold: int | None = Field(default=None, ge=2, le=6)
    yawn_window_sec: int | None = Field(default=None, ge=300, le=900)
    window_presence_ratio: float | None = Field(default=None, ge=0.6, le=1.0)
    signal_cooldown_sec: int | None = Field(default=None, ge=300, le=900)
    studying_silence_sec: int | None = Field(default=None, ge=1200, le=1800)


class FocusAwarenessSettingsResponse(BaseModel):
    """Response payload for GET and PUT /v1/focus/awareness/settings."""

    session_id: str
    focus_cam_enabled: bool = False
    screen_watch_enabled: bool = False
    thresholds: AwarenessThresholds = Field(default_factory=AwarenessThresholds)
    allowlist: list[str]
    blocklist: list[str]
    checkins_today: int = 0
    checkins_date: str | None = None
    updated_at: str


class FocusAwarenessSettingsUpdateRequest(BaseModel):
    """Request payload for PUT /v1/focus/awareness/settings (rejects unexpected fields)."""

    model_config = ConfigDict(extra="forbid")

    session_id: NonBlankStr
    focus_cam_enabled: bool | None = None
    screen_watch_enabled: bool | None = None
    thresholds: AwarenessThresholdsPatch | None = None
    allowlist: HostnameList | None = None
    blocklist: HostnameList | None = None
    local_date: OptionalLocalDateStr = None
    timezone_offset_min: TimezoneOffsetMin = None


class FocusAwarenessLogRequest(BaseModel):
    """Request payload for POST /v1/focus/awareness/log (rejects unexpected fields)."""

    model_config = ConfigDict(extra="forbid")

    session_id: NonBlankStr
    increment_checkin: bool = True
    tuning_hint: OptionalTuningHint = None
    local_date: OptionalLocalDateStr = None
    timezone_offset_min: TimezoneOffsetMin = None


class FocusAwarenessLogResponse(BaseModel):
    """Response payload for POST /v1/focus/awareness/log."""

    session_id: str
    checkins_today: int
    checkins_date: str
    tuning_hint_saved: bool


class FocusAwarenessCheckinRequest(BaseModel):
    """Request payload for POST /v1/focus/awareness/checkin (rejects media/URL fields)."""

    model_config = ConfigDict(extra="forbid")

    session_id: NonBlankStr
    signal: AwarenessSignal
    duration_sec: int = Field(default=0, ge=0, le=MAX_FOCUS_DURATION_SEC)
    host: OptionalHostname = None
    action: AwarenessAction | None = None
    checkins_today: int = Field(default=0, ge=0, le=MAX_CHECKIN_COUNT)
    minutes_studied_today: int = Field(default=0, ge=0, le=MAX_CHECKIN_MINUTES_TODAY)
    tuning_hint: OptionalTuningHint = None
    drift_count: int = Field(default=0, ge=0, le=MAX_CHECKIN_COUNT)
    study_confirmations_for_host: int = Field(default=0, ge=0, le=MAX_CHECKIN_COUNT)
    local_date: OptionalLocalDateStr = None
    timezone_offset_min: TimezoneOffsetMin = None


class QuickReplyOption(BaseModel):
    """Quick-reply button rendered beside REBOT on Focus and Study chat."""

    id: str
    label: str
    action: AwarenessAction
    duration_minutes: int | None = None
    host: str | None = None

    @model_serializer(mode="wrap")
    def _omit_none_optionals(self, handler: Any) -> dict[str, Any]:
        data: dict[str, Any] = handler(self)
        if self.duration_minutes is None:
            data.pop("duration_minutes", None)
        if self.host is None:
            data.pop("host", None)
        return data


class FocusAwarenessCheckinResponse(BaseModel):
    """Response payload for POST /v1/focus/awareness/checkin."""

    dialogue: str
    validation_status: ValidationStatus
    behavior: BehaviorJSON
    quick_replies: list[QuickReplyOption] = Field(default_factory=list)
    checkins_today: int = Field(ge=0)
    tuning_hint_saved: bool = False
    offer_allowlist: bool = False


class QuizQuestion(BaseModel):
    """One validated multiple-choice question for Quick Quiz Dash."""

    id: NonBlankStr
    prompt: NonBlankStr
    options: list[NonBlankStr] = Field(min_length=3, max_length=4)
    correct_index: int = Field(ge=0, le=3)
    explanation: NonBlankStr

    @model_validator(mode="after")
    def _validate_correct_index_and_options(self) -> QuizQuestion:
        if not (0 <= self.correct_index < len(self.options)):
            raise ValueError("correct_index must be within [0, len(options) - 1].")
        if len({opt.casefold() for opt in self.options}) != len(self.options):
            raise ValueError("options must be distinct.")
        return self


class QuizGenerateRequest(BaseModel):
    """Request payload for POST /v1/games/quiz/generate."""

    model_config = ConfigDict(extra="forbid")

    session_id: NonBlankStr = "student_default"
    topic: QuizTopicStr
    count: int = Field(default=8, ge=1, le=MAX_QUIZ_COUNT)
    difficulty: QuizDifficulty = "mixed"


class QuizGenerateResponse(BaseModel):
    """Response payload for POST /v1/games/quiz/generate."""

    topic: str
    source: QuizSource
    questions: list[QuizQuestion] = Field(min_length=1)
