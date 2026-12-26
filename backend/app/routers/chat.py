"""REBOT orchestration endpoints for chat, SSE streaming, proactive, and surprise."""

from __future__ import annotations

import json
import logging
from collections.abc import AsyncIterator
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse

from app.schemas.chat import (
    ChatRequest,
    ChatResponse,
    NonBlankStr,
    ProactiveResponse,
    SurpriseRequest,
    SurpriseResponse,
)
from app.services.rebot_service import RebotService

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/v1", tags=["orchestration"])


def get_rebot_service() -> RebotService:
    """Provide a RebotService instance wired to default persistence and orchestrator."""
    return RebotService()


RebotServiceDep = Annotated[RebotService, Depends(get_rebot_service)]


def _format_sse_event(event: str, data: dict[str, Any]) -> str:
    """Format a single Server-Sent Event frame."""
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


@router.post("/chat", response_model=ChatResponse)
async def chat_turn(payload: ChatRequest, service: RebotServiceDep) -> ChatResponse:
    """Run the synchronous multi-agent chat turn and persist memories/state."""
    return await service.run_chat(payload)


@router.post("/chat/stream")
async def chat_stream(payload: ChatRequest, service: RebotServiceDep) -> StreamingResponse:
    """Stream ordered agent_step, behavior, memory_update, and done SSE events."""

    async def event_generator() -> AsyncIterator[str]:
        try:
            async for event_name, event_data in service.stream_chat(payload):
                yield _format_sse_event(event_name, event_data)
        except Exception as exc:
            logger.exception("Unexpected non-recoverable SSE stream error: %s", exc)
            yield _format_sse_event("error", {"message": "An unexpected streaming error occurred."})

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/proactive", response_model=ProactiveResponse)
async def proactive_greeting(
    service: RebotServiceDep,
    session_id: Annotated[NonBlankStr, Query()] = "student_default",
    time_of_day: Annotated[str | None, Query()] = None,
) -> ProactiveResponse:
    """Return a memory-grounded proactive greeting or first-time onboarding prompt."""
    return await service.get_proactive_greeting(
        session_id=session_id,
        time_of_day=time_of_day,
    )


@router.post("/surprise", response_model=SurpriseResponse)
async def surprise_me(payload: SurpriseRequest, service: RebotServiceDep) -> SurpriseResponse:
    """Invoke the 'Surprise Me' workflow grounded in stored user memories."""
    return await service.run_surprise(payload)
