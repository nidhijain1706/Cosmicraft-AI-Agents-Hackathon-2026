"""Break timer settings for the Study card (docs/API_CONTRACTS.md, Breaks)."""

from __future__ import annotations

import os
import re

from fastapi import APIRouter

from app.schemas.breaks import AUDIO_URL_PATTERN, BreakConfigResponse, BreakSong

router = APIRouter(prefix="/v1", tags=["breaks"])

BREAK_DURATIONS_MINUTES = [2, 5, 10, 15]
# The team's break tune, served by the frontend from frontend/public/audio/.
DEFAULT_BREAK_SONG = BreakSong(title="Break tune", artist="", audio_url="/audio/break-tune.m4a")
_AUDIO_URL = re.compile(AUDIO_URL_PATTERN)


def get_break_song() -> BreakSong:
    """The break-over tune; REBOT_BREAK_SONG_URL swaps the audio file for another one."""
    override = os.getenv("REBOT_BREAK_SONG_URL", "").strip()
    if override and _AUDIO_URL.match(override):
        return BreakSong(
            title=os.getenv("REBOT_BREAK_SONG_TITLE", "").strip() or "Break tune",
            artist=os.getenv("REBOT_BREAK_SONG_ARTIST", "").strip(),
            audio_url=override,
        )
    return DEFAULT_BREAK_SONG


@router.get("/breaks/config", response_model=BreakConfigResponse)
def get_break_config() -> BreakConfigResponse:
    """Break lengths for the Study card's Break window and the tune REBOT dances to after."""
    return BreakConfigResponse(
        durations_minutes=list(BREAK_DURATIONS_MINUTES), song=get_break_song()
    )
