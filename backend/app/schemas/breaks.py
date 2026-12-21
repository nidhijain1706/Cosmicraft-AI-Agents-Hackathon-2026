"""Schemas for the Study card's Break timer (GET /v1/breaks/config)."""

from __future__ import annotations

from pydantic import BaseModel, Field


class BreakSong(BaseModel):
    """The song REVA dances to when a break is over, played from YouTube's embed."""

    title: str = Field(description="Song title shown in the Break window.")
    artist: str = Field(description="Performing artist.")
    youtube_id: str = Field(
        pattern=r"^[A-Za-z0-9_-]{11}$",
        description="YouTube video id of the official video, for the embedded player.",
    )
    start_seconds: int = Field(
        default=0, ge=0, description="Where in the video the song starts playing, in seconds."
    )


class BreakConfigResponse(BaseModel):
    """What the Break window offers: break lengths and the break-over song."""

    durations_minutes: list[int] = Field(description="Break lengths the student can pick.")
    song: BreakSong
