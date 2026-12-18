"""Memory Dashboard CRUD endpoints matching docs/API_CONTRACTS.md."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.repositories.memory_repo import MemoryRepository
from app.schemas.memory import (
    MemoryDeleteResponse,
    MemoryListResponse,
    MemoryPatchRequest,
    MemoryResetResponse,
    MemoryResponse,
    MemoryUpsertRequest,
    NonBlankStr,
)

router = APIRouter(prefix="/v1/memory", tags=["memory"])


def get_memory_repo() -> MemoryRepository:
    """Provide a MemoryRepository bound to the configured SQLite database."""
    return MemoryRepository(initialize=False)


MemoryRepoDep = Annotated[MemoryRepository, Depends(get_memory_repo)]


@router.get("", response_model=MemoryListResponse)
def get_memories(
    repo: MemoryRepoDep,
    session_id: Annotated[NonBlankStr, Query()] = "student_default",
) -> MemoryListResponse:
    """Return all stored memories and current personality_state for a session."""
    memories = repo.list_memories(session_id=session_id)
    personality_state = repo.get_personality_state(session_id=session_id)
    return MemoryListResponse(
        session_id=session_id,
        memories=memories,
        personality_state=personality_state,
    )


@router.post("", response_model=MemoryResponse, status_code=status.HTTP_201_CREATED)
def upsert_memory(payload: MemoryUpsertRequest, repo: MemoryRepoDep) -> MemoryResponse:
    """Create or upsert a memory fact keyed by (session_id, key)."""
    memory = repo.upsert_memory(
        session_id=payload.session_id,
        category=payload.category,
        key=payload.key,
        value=payload.value,
        confidence=payload.confidence,
    )
    return MemoryResponse(memory=memory)


@router.patch("/{memory_id}", response_model=MemoryResponse)
def patch_memory(
    memory_id: str,
    payload: MemoryPatchRequest,
    repo: MemoryRepoDep,
) -> MemoryResponse:
    """Update an existing memory's value and/or category."""
    updated = repo.update_memory(
        memory_id=memory_id,
        value=payload.value,
        category=payload.category,
    )
    if updated is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Memory record '{memory_id}' not found.",
        )
    return MemoryResponse(memory=updated)


@router.delete("/{memory_id}", response_model=MemoryDeleteResponse)
def delete_memory(memory_id: str, repo: MemoryRepoDep) -> MemoryDeleteResponse:
    """Delete a single memory record by ID."""
    deleted = repo.delete_memory(memory_id=memory_id)
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Memory record '{memory_id}' not found.",
        )
    return MemoryDeleteResponse(deleted=True, id=memory_id)


@router.delete("", response_model=MemoryResetResponse)
def reset_session_memories(
    repo: MemoryRepoDep,
    session_id: Annotated[NonBlankStr, Query(...)],
) -> MemoryResetResponse:
    """Clear all stored memories for a specific session."""
    deleted_count = repo.reset_memories(session_id=session_id)
    return MemoryResetResponse(session_id=session_id, deleted_count=deleted_count)
