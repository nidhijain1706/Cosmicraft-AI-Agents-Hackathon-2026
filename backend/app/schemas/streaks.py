"""Pydantic v2 schemas for REBOT daily study goals, streaks, freezes, and rest days."""

from __future__ import annotations

from datetime import date
from typing import Annotated

from pydantic import AfterValidator, BaseModel, Field

from app.schemas.chat import ReactionPayload
from app.schemas.memory import NonBlankStr


def validate_iso_date(value: str | None) -> str | None:
    """Validate optional YYYY-MM-DD local calendar date strings."""
    if value is None:
        return None
    stripped = value.strip()
    if not stripped:
        return None
    if len(stripped) != 10:
        raise ValueError("local_date must be formatted as YYYY-MM-DD.")
    date.fromisoformat(stripped)
    return stripped


OptionalLocalDateStr = Annotated[str | None, AfterValidator(validate_iso_date)]
TimezoneOffsetMin = Annotated[int | None, Field(default=None, ge=-840, le=840)]


class NextMilestoneInfo(BaseModel):
    """Target metadata for the student's next unclaimed streak milestone."""

    days: int
    bonus_coins: int
    days_remaining: int


class RewardSummary(BaseModel):
    """Coins, daily minutes, and streak progression emitted on Focus completion."""

    coins_earned: int = 0
    total_coins: int = 0
    minutes_added: int = 0
    today_minutes: int = 0
    daily_goal_minutes: int = 60
    daily_goal_just_completed: bool = False
    streak: int = 0
    longest_streak: int = 0
    milestone_reached: int | None = None
    milestone_bonus_coins: int = 0
    freeze_earned: int = 0
    freezes_available: int = 0
    comeback_bonus: int = 0
    next_milestone: NextMilestoneInfo | None = None
    reaction: ReactionPayload | None = None


class StreakStatusResponse(BaseModel):
    """Response payload for GET /v1/streaks."""

    session_id: str
    coins: int
    current_streak: int
    longest_streak: int
    streak_broken: bool = False
    last_goal_date: str | None = None
    today_date: str
    today_minutes: int
    daily_goal_minutes: int
    coins_per_25_minutes: int = Field(
        default=20, description="Coins a completed 25-minute focus sprint earns."
    )
    freezes_available: int
    rest_day_available_this_week: bool
    last_rest_date: str | None = None
    claimed_milestones: list[int] = Field(default_factory=list)
    next_milestone: NextMilestoneInfo | None = None
    status_note: str


class RestDayRequest(BaseModel):
    """Request payload for POST /v1/streaks/rest-day."""

    session_id: NonBlankStr
    local_date: OptionalLocalDateStr = None
    timezone_offset_min: TimezoneOffsetMin = None


class RestDayResponse(StreakStatusResponse):
    """Response payload for POST /v1/streaks/rest-day."""

    reaction: ReactionPayload | None = None
