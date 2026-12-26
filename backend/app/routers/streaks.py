"""Daily streak progress, milestone, and Weekly Rest Day endpoints."""

from __future__ import annotations

import asyncio
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.repositories.streaks_repo import (
    LocalDateOutOfRangeError,
    RestDayAlreadyClaimedError,
    StreaksRepository,
)
from app.routers.chat import RebotServiceDep
from app.schemas.memory import NonBlankStr
from app.schemas.streaks import RestDayRequest, RestDayResponse, StreakStatusResponse

router = APIRouter(prefix="/v1/streaks", tags=["streaks"])


def get_streaks_repo() -> StreaksRepository:
    """Provide a StreaksRepository bound to the configured SQLite database."""
    return StreaksRepository(initialize=False)


StreaksRepoDep = Annotated[StreaksRepository, Depends(get_streaks_repo)]


def _validate_query_local_date(local_date: str | None) -> str | None:
    if local_date is None:
        return None
    stripped = local_date.strip()
    if not stripped:
        return None
    if len(stripped) != 10:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="local_date must be formatted as YYYY-MM-DD.",
        )
    try:
        date.fromisoformat(stripped)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="local_date must be a valid YYYY-MM-DD calendar date.",
        ) from exc
    return stripped


@router.get("", response_model=StreakStatusResponse)
def get_streak_status(
    repo: StreaksRepoDep,
    session_id: Annotated[NonBlankStr, Query()] = "student_default",
    local_date: Annotated[str | None, Query()] = None,
    timezone_offset_min: Annotated[int | None, Query(ge=-840, le=840)] = None,
) -> StreakStatusResponse:
    """Return daily study progress, streak counts, freezes, and next milestone."""
    validated_date = _validate_query_local_date(local_date)
    try:
        return repo.get_status(
            session_id=session_id,
            local_date=validated_date,
            timezone_offset_min=timezone_offset_min,
        )
    except LocalDateOutOfRangeError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc


@router.post("/rest-day", response_model=RestDayResponse)
async def claim_weekly_rest_day(
    payload: RestDayRequest,
    repo: StreaksRepoDep,
    service: RebotServiceDep,
) -> RestDayResponse:
    """Mark a day as a protected Weekly Rest Day (1 per 7 days)."""
    try:
        result = await asyncio.to_thread(
            repo.claim_rest_day,
            session_id=payload.session_id,
            local_date=payload.local_date,
            timezone_offset_min=payload.timezone_offset_min,
        )
    except LocalDateOutOfRangeError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except RestDayAlreadyClaimedError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    result.reaction = await service.generate_streak_reaction(
        session_id=payload.session_id,
        streak_status=result,
        kind="rest_day",
    )
    return result
