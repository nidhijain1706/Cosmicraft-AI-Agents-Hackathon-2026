"""Break timer settings for the Study card (docs/API_CONTRACTS.md, Breaks)."""

from __future__ import annotations

import os
import re

from fastapi import APIRouter

from app.schemas.breaks import BreakConfigResponse, BreakSong

router = APIRouter(prefix="/v1", tags=["breaks"])

BREAK_DURATIONS_MINUTES = [2, 5, 10, 15]
# PSY - GANGNAM STYLE, the official video on PSY's channel.
DEFAULT_BREAK_SONG = BreakSong(title="Gangnam Style", artist="PSY", youtube_id="9bZkp7q19f0")
_YOUTUBE_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")


def get_break_song() -> BreakSong:
    """The break-over song; REVA_BREAK_SONG_YOUTUBE_ID swaps the video (e.g. if it is blocked)."""
    override = os.getenv("REVA_BREAK_SONG_YOUTUBE_ID", "").strip()
    if override and _YOUTUBE_ID.match(override):
        return BreakSong(
            title=os.getenv("REVA_BREAK_SONG_TITLE", "").strip() or "Break's over!",
            artist=os.getenv("REVA_BREAK_SONG_ARTIST", "").strip() or "",
            youtube_id=override,
        )
    return DEFAULT_BREAK_SONG


@router.get("/breaks/config", response_model=BreakConfigResponse)
def get_break_config() -> BreakConfigResponse:
    """Break lengths for the Study card's Break window and the song REVA dances to after."""
    return BreakConfigResponse(
        durations_minutes=list(BREAK_DURATIONS_MINUTES), song=get_break_song()
    )
