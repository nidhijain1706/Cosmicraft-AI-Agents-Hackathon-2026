"""The landing page's desk: what REBOT knows about the student, in one read (GET /v1/desk)."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field


class DeskResponse(BaseModel):
    """What the landing page's desk shows: the student's own facts instead of an example.

    Every remembered fact is `None` until REBOT learns it; the counts start at 0.
    """

    model_config = ConfigDict(extra="forbid")

    session_id: str
    name: str | None = None
    subject: str | None = None
    exam: str | None = None
    weak_topic: str | None = None
    likes: str | None = None
    simon_high_score: int = Field(default=0, ge=0)
    current_streak: int = Field(default=0, ge=0)
    today_minutes: int = Field(default=0, ge=0)
    daily_goal_minutes: int = Field(default=60, ge=1)
    coins: int = Field(default=0, ge=0)
