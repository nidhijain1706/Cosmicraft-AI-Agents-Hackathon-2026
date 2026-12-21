"""Break timer settings for the Study card (docs/API_CONTRACTS.md, Breaks)."""

from __future__ import annotations

import os
import re

from fastapi import APIRouter

from app.schemas.breaks import BreakConfigResponse, BreakSong

router = APIRouter(prefix="/v1", tags=["breaks"])

BREAK_DURATIONS_MINUTES = [2, 5, 10, 15]
# PSY - GANGNAM STYLE, the official video on PSY's channel, from 1:09 (the chorus).
DEFAULT_BREAK_SONG = BreakSong(
    title="Gangnam Style", artist="PSY", youtube_id="9bZkp7q19f0", start_seconds=69
)
_YOUTUBE_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")


def get_break_song() -> BreakSong:
    """The break-over song; REVA_BREAK_SONG_YOUTUBE_ID swaps the video (e.g. if it is blocked)."""
    start = _start_seconds(os.getenv("REVA_BREAK_SONG_START_SECONDS", ""))
    override = os.getenv("REVA_BREAK_SONG_YOUTUBE_ID", "").strip()
    if override and _YOUTUBE_ID.match(override):
        return BreakSong(
            title=os.getenv("REVA_BREAK_SONG_TITLE", "").strip() or "Break's over!",
            artist=os.getenv("REVA_BREAK_SONG_ARTIST", "").strip() or "",
            youtube_id=override,
            start_seconds=start if start is not None else 0,
        )
    if start is not None:
        return DEFAULT_BREAK_SONG.model_copy(update={"start_seconds": start})
    return DEFAULT_BREAK_SONG


def _start_seconds(raw: str) -> int | None:
    """REVA_BREAK_SONG_START_SECONDS as a whole number of seconds, or None if unset or invalid."""
    raw = raw.strip()
    return int(raw) if raw.isdigit() else None


@router.get("/breaks/config", response_model=BreakConfigResponse)
def get_break_config() -> BreakConfigResponse:
    """Break lengths for the Study card's Break window and the song REVA dances to after."""
    return BreakConfigResponse(
        durations_minutes=list(BREAK_DURATIONS_MINUTES), song=get_break_song()
    )
