"""Schemas for the Study card's Break timer (GET /v1/breaks/config)."""

from __future__ import annotations

from pydantic import BaseModel, Field

# A path on the frontend's own site (like /audio/break-tune.m4a) or an https:// address.
AUDIO_URL_PATTERN = r"^(/[A-Za-z0-9._~/-]+|https://[^\s\"'<>]+)$"


class BreakSong(BaseModel):
    """The tune REBOT dances to when a break is over, played from an audio file."""

    title: str = Field(description="Name of the tune, shown in the Break window.")
    artist: str = Field(default="", description="Performing artist, if any.")
    audio_url: str = Field(
        pattern=AUDIO_URL_PATTERN,
        description=(
            "The audio file to play: a path on the frontend's own site, or an https:// URL."
            " It loops until the student stops it or goes back to studying."
        ),
    )


class BreakConfigResponse(BaseModel):
    """What the Break window offers: break lengths and the break-over tune."""

    durations_minutes: list[int] = Field(description="Break lengths the student can pick.")
    song: BreakSong
