"""Conversation turn history endpoint matching docs/API_CONTRACTS.md."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query

from app.routers.memory import MemoryRepoDep
from app.schemas.memory import NonBlankStr, TurnsListResponse

router = APIRouter(prefix="/v1/turns", tags=["memory"])


@router.get("", response_model=TurnsListResponse)
def get_turns(
    repo: MemoryRepoDep,
    session_id: Annotated[NonBlankStr, Query()] = "student_default",
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
) -> TurnsListResponse:
    """Return persisted conversation turns for a session in chronological order."""
    turns = repo.get_recent_turns(session_id=session_id, limit=limit)
    return TurnsListResponse(session_id=session_id, turns=turns)
