"""Focus Mode and Simon Says activity endpoints matching docs/API_CONTRACTS.md."""

from __future__ import annotations

import asyncio
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status

from app.repositories.activities_repo import ActivitiesRepository
from app.repositories.streaks_repo import LocalDateOutOfRangeError
from app.routers.chat import RevaServiceDep
from app.schemas.activities import (
    FocusCheckinRequest,
    FocusCheckinResponse,
    FocusCompleteRequest,
    FocusCompleteResponse,
    FocusStartRequest,
    FocusStartResponse,
    SimonResultRequest,
    SimonResultResponse,
)

router = APIRouter(prefix="/v1", tags=["activities"])


def get_activities_repo() -> ActivitiesRepository:
    """Provide an ActivitiesRepository bound to the configured SQLite database."""
    return ActivitiesRepository(initialize=False)


ActivitiesRepoDep = Annotated[ActivitiesRepository, Depends(get_activities_repo)]


@router.post(
    "/focus/start",
    response_model=FocusStartResponse,
    status_code=status.HTTP_201_CREATED,
)
def start_focus(
    payload: FocusStartRequest,
    repo: ActivitiesRepoDep,
) -> FocusStartResponse:
    """Start and persist a new focus sprint record."""
    return repo.start_focus(
        session_id=payload.session_id,
        duration_sec=payload.duration_sec,
        topic=payload.topic,
    )


@router.post("/focus/complete", response_model=FocusCompleteResponse)
async def complete_focus(
    payload: FocusCompleteRequest,
    repo: ActivitiesRepoDep,
    service: RevaServiceDep,
) -> FocusCompleteResponse:
    """Mark a focus sprint completed or cancelled and update focus_stat memories."""
    try:
        result = await asyncio.to_thread(
            repo.complete_focus,
            session_id=payload.session_id,
            focus_id=payload.focus_id,
            completed=payload.completed,
            local_date=payload.local_date,
            timezone_offset_min=payload.timezone_offset_min,
        )
    except LocalDateOutOfRangeError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Focus session '{payload.focus_id}' not found.",
        )
    if result.reward_summary is not None:
        result.reward_summary.reaction = await service.generate_streak_reaction(
            session_id=payload.session_id,
            reward_summary=result.reward_summary,
        )
    return result


@router.post("/focus/checkin", response_model=FocusCheckinResponse)
def checkin_focus(
    payload: FocusCheckinRequest,
    repo: ActivitiesRepoDep,
) -> FocusCheckinResponse:
    """Record a post-sprint goal check-in and update milestone or weak_topic memory."""
    result = repo.record_focus_checkin(
        session_id=payload.session_id,
        focus_id=payload.focus_id,
        topic=payload.topic,
        achieved=payload.achieved,
    )
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=(
                f"Focus session '{payload.focus_id}' not found for session '{payload.session_id}'."
            ),
        )
    return result


@router.post(
    "/games/simon/result",
    response_model=SimonResultResponse,
    status_code=status.HTTP_201_CREATED,
)
def record_simon_result(
    payload: SimonResultRequest,
    repo: ActivitiesRepoDep,
) -> SimonResultResponse:
    """Record a Simon Says outcome and upsert high score / last game memories."""
    return repo.record_simon_result(
        session_id=payload.session_id,
        won=payload.won,
        score=payload.score,
        rounds=payload.rounds,
    )
