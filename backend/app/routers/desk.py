"""GET /v1/desk: the landing page's desk, filled in with the student's own facts."""

from __future__ import annotations

from collections.abc import Callable
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.repositories.activities_repo import ActivitiesRepository
from app.repositories.memory_repo import MemoryRepository
from app.repositories.streaks_repo import LocalDateOutOfRangeError
from app.routers.memory import MemoryRepoDep, remembered_name
from app.routers.streaks import StreaksRepoDep, _validate_query_local_date
from app.schemas.desk import DeskResponse
from app.schemas.memory import MemoryFact, NonBlankStr

router = APIRouter(prefix="/v1/desk", tags=["desk"])

#: Longest fact the desk prints; the notebook has room for a few words.
DESK_FACT_MAX_CHARS = 40
#: REBOT's own notes, never shown as something the student said.
PRIVATE_KEYS = frozenset({"focus_tuning_hint"})


def get_desk_activities_repo() -> ActivitiesRepository:
    """Provide an ActivitiesRepository bound to the configured SQLite database."""
    return ActivitiesRepository(initialize=False)


DeskActivitiesRepoDep = Annotated[ActivitiesRepository, Depends(get_desk_activities_repo)]


def _tidy(value: str | None) -> str | None:
    if value is None:
        return None
    text = " ".join(value.split())[:DESK_FACT_MAX_CHARS].strip()
    return text or None


def _category(fact: MemoryFact) -> str:
    return str(getattr(fact.category, "value", fact.category)).lower()


def _first(facts: list[MemoryFact], *tests: Callable[[MemoryFact], bool]) -> str | None:
    """The newest fact passing the first test that any fact passes (tests in priority order)."""
    for test in tests:
        for fact in facts:
            if test(fact):
                value = _tidy(fact.value)
                if value:
                    return value
    return None


def desk_facts(memory_repo: MemoryRepository, session_id: str) -> dict[str, str | None]:
    """Pick the notebook's facts from the session's memories (newest first)."""
    facts = [
        fact
        for fact in memory_repo.list_memories(session_id=session_id)
        if fact.key.strip().lower() not in PRIVATE_KEYS
    ]

    def key(fact: MemoryFact) -> str:
        return fact.key.strip().lower()

    return {
        "name": remembered_name(memory_repo, session_id),
        "subject": _first(
            facts,
            lambda f: key(f) == "current_subject",
            lambda f: _category(f) == "subject" and key(f) != "weak_topic",
        ),
        "exam": _first(
            facts,
            lambda f: key(f) == "exam_date",
            lambda f: _category(f) == "goal",
        ),
        "weak_topic": _first(facts, lambda f: key(f) == "weak_topic"),
        "likes": _first(
            facts,
            lambda f: key(f) == "user_preference",
            lambda f: _category(f) == "preference",
        ),
    }


@router.get("", response_model=DeskResponse)
def get_desk(
    memory_repo: MemoryRepoDep,
    streaks_repo: StreaksRepoDep,
    activities_repo: DeskActivitiesRepoDep,
    session_id: Annotated[NonBlankStr, Query()] = "student_default",
    local_date: Annotated[str | None, Query()] = None,
    timezone_offset_min: Annotated[int | None, Query(ge=-840, le=840)] = None,
) -> DeskResponse:
    """The student's name, subject, exam, weak spot, likes, Simon score, streak and coins."""
    validated_date = _validate_query_local_date(local_date)
    try:
        streak = streaks_repo.get_status(
            session_id=session_id,
            local_date=validated_date,
            timezone_offset_min=timezone_offset_min,
        )
    except LocalDateOutOfRangeError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    simon = activities_repo.get_game_high_scores(session_id).scores.get("simon_says")
    return DeskResponse(
        session_id=session_id,
        **desk_facts(memory_repo, session_id),
        simon_high_score=max(0, simon.high_score) if simon else 0,
        current_streak=max(0, streak.current_streak),
        today_minutes=max(0, streak.today_minutes),
        daily_goal_minutes=max(1, streak.daily_goal_minutes),
        coins=max(0, streak.coins),
    )
