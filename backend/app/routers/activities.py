"""Focus Mode, Mini-Games, and Focus Awareness activity endpoints matching docs/API_CONTRACTS.md."""

from __future__ import annotations

import asyncio
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.repositories.activities_repo import ActivitiesRepository
from app.repositories.streaks_repo import LocalDateOutOfRangeError
from app.routers.chat import RebotServiceDep
from app.routers.streaks import _validate_query_local_date
from app.schemas.activities import (
    FocusAwarenessCheckinRequest,
    FocusAwarenessCheckinResponse,
    FocusAwarenessLogRequest,
    FocusAwarenessLogResponse,
    FocusAwarenessSettingsResponse,
    FocusAwarenessSettingsUpdateRequest,
    FocusCheckinRequest,
    FocusCheckinResponse,
    FocusCompleteRequest,
    FocusCompleteResponse,
    FocusPreset,
    FocusPresetsResponse,
    FocusStartRequest,
    FocusStartResponse,
    GameHighScoresResponse,
    GameResultRequest,
    GameResultResponse,
    QuizGenerateRequest,
    QuizGenerateResponse,
    SimonResultRequest,
    SimonResultResponse,
)
from app.schemas.memory import NonBlankStr

router = APIRouter(prefix="/v1", tags=["activities"])


def get_activities_repo() -> ActivitiesRepository:
    """Provide an ActivitiesRepository bound to the configured SQLite database."""
    return ActivitiesRepository(initialize=False)


ActivitiesRepoDep = Annotated[ActivitiesRepository, Depends(get_activities_repo)]

# Focus / break pairs offered on the Focus page, shortest first.
FOCUS_PRESETS = [
    FocusPreset(id="25-5", focus_minutes=25, break_minutes=5, label="Pomodoro"),
    FocusPreset(id="45-5", focus_minutes=45, break_minutes=5, label="Deep work"),
    FocusPreset(id="50-10", focus_minutes=50, break_minutes=10, label="Long"),
    FocusPreset(id="90-15", focus_minutes=90, break_minutes=15, label="Flow"),
]
DEFAULT_FOCUS_PRESET_ID = "25-5"


@router.get("/focus/presets", response_model=FocusPresetsResponse)
def get_focus_presets() -> FocusPresetsResponse:
    """The Pomodoro options (focus minutes + break minutes) for the Focus page."""
    return FocusPresetsResponse(
        presets=[preset.model_copy() for preset in FOCUS_PRESETS],
        default_id=DEFAULT_FOCUS_PRESET_ID,
    )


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
    service: RebotServiceDep,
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
            focus_cam_active=payload.focus_cam_active,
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


@router.post(
    "/games/result",
    response_model=GameResultResponse,
    status_code=status.HTTP_201_CREATED,
)
def record_game_result(
    payload: GameResultRequest,
    repo: ActivitiesRepoDep,
) -> GameResultResponse:
    """Record a generic mini-game result, update memories, and credit capped game coins."""
    try:
        return repo.record_game_result(
            session_id=payload.session_id,
            game_type=payload.game_type,
            won=payload.won,
            score=payload.score,
            rounds=payload.rounds,
            metadata=payload.metadata,
            local_date=payload.local_date,
            timezone_offset_min=payload.timezone_offset_min,
        )
    except LocalDateOutOfRangeError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc


@router.get("/games/high-scores", response_model=GameHighScoresResponse)
def get_game_high_scores(
    repo: ActivitiesRepoDep,
    session_id: Annotated[NonBlankStr, Query()] = "student_default",
) -> GameHighScoresResponse:
    """Return per-game high scores, play/win counts, and best metrics for a session."""
    return repo.get_game_high_scores(session_id=session_id)


@router.get(
    "/focus/awareness/settings",
    response_model=FocusAwarenessSettingsResponse,
)
def get_focus_awareness_settings(
    repo: ActivitiesRepoDep,
    session_id: Annotated[NonBlankStr, Query()] = "student_default",
    local_date: Annotated[str | None, Query()] = None,
    timezone_offset_min: Annotated[int | None, Query(ge=-840, le=840)] = None,
) -> FocusAwarenessSettingsResponse:
    """Return opt-in Focus Awareness settings (both off by default) and daily check-in count."""
    validated_date = _validate_query_local_date(local_date)
    try:
        return repo.get_awareness_settings(
            session_id=session_id,
            local_date=validated_date,
            timezone_offset_min=timezone_offset_min,
        )
    except LocalDateOutOfRangeError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc


@router.put(
    "/focus/awareness/settings",
    response_model=FocusAwarenessSettingsResponse,
)
def update_focus_awareness_settings(
    payload: FocusAwarenessSettingsUpdateRequest,
    repo: ActivitiesRepoDep,
) -> FocusAwarenessSettingsResponse:
    """Partially update opt-in Focus Awareness toggles, hostname lists, and thresholds."""
    try:
        return repo.update_awareness_settings(
            session_id=payload.session_id,
            focus_cam_enabled=payload.focus_cam_enabled,
            screen_watch_enabled=payload.screen_watch_enabled,
            thresholds=payload.thresholds,
            allowlist=payload.allowlist,
            blocklist=payload.blocklist,
            local_date=payload.local_date,
            timezone_offset_min=payload.timezone_offset_min,
        )
    except LocalDateOutOfRangeError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc


@router.post(
    "/focus/awareness/log",
    response_model=FocusAwarenessLogResponse,
)
def log_focus_awareness_checkin(
    payload: FocusAwarenessLogRequest,
    repo: ActivitiesRepoDep,
) -> FocusAwarenessLogResponse:
    """Increment date-scoped checkins_today and optionally store a benign tuning_hint."""
    try:
        return repo.log_awareness_checkin(
            session_id=payload.session_id,
            increment_checkin=payload.increment_checkin,
            tuning_hint=payload.tuning_hint,
            local_date=payload.local_date,
            timezone_offset_min=payload.timezone_offset_min,
        )
    except LocalDateOutOfRangeError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc


@router.post(
    "/focus/awareness/checkin",
    response_model=FocusAwarenessCheckinResponse,
)
async def focus_awareness_checkin(
    payload: FocusAwarenessCheckinRequest,
    service: RebotServiceDep,
) -> FocusAwarenessCheckinResponse:
    """Orchestrate a warm, non-judgmental Focus Awareness check-in with zero penalties."""
    try:
        return await service.generate_focus_checkin(
            session_id=payload.session_id,
            signal=payload.signal,
            duration_sec=payload.duration_sec,
            host=payload.host,
            action=payload.action,
            checkins_today=payload.checkins_today,
            minutes_studied_today=payload.minutes_studied_today,
            tuning_hint=payload.tuning_hint,
            drift_count=payload.drift_count,
            study_confirmations_for_host=payload.study_confirmations_for_host,
            local_date=payload.local_date,
            timezone_offset_min=payload.timezone_offset_min,
        )
    except LocalDateOutOfRangeError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc


@router.post(
    "/games/quiz/generate",
    response_model=QuizGenerateResponse,
)
async def generate_quiz_questions(
    payload: QuizGenerateRequest,
    service: RebotServiceDep,
) -> QuizGenerateResponse:
    """Generate Quick Quiz Dash trivia questions with deterministic offline fallback."""
    return await service.generate_quiz_questions(
        session_id=payload.session_id,
        topic=payload.topic,
        count=payload.count,
        difficulty=payload.difficulty,
    )
