"""FastAPI entrypoint for the Cosmicraft AI Agents Hackathon 2026 backend."""

import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.db import init_db
from app.routers.activities import router as activities_router
from app.routers.breaks import router as breaks_router
from app.routers.chat import router as chat_router
from app.routers.desk import router as desk_router
from app.routers.memory import router as memory_router
from app.routers.store import router as store_router
from app.routers.streaks import router as streaks_router
from app.routers.turns import router as turns_router

load_dotenv()


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Initialize SQLite schema on application startup."""
    init_db()
    yield


app = FastAPI(
    title="Cosmicraft AI Agents API",
    version="0.1.0",
    description="Backend API orchestrating Cosmicraft AI agent workflows.",
    lifespan=lifespan,
)

raw_origins = os.getenv("CORS_ORIGINS", "http://localhost:3000")
allowed_origins = [origin.strip() for origin in raw_origins.split(",") if origin.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(activities_router)
app.include_router(breaks_router)
app.include_router(chat_router)
app.include_router(desk_router)
app.include_router(memory_router)
app.include_router(store_router)
app.include_router(streaks_router)
app.include_router(turns_router)


@app.get("/health", tags=["system"])
def health_check() -> dict[str, str]:
    """Return service health status for monitoring and CI smoke tests."""
    return {"status": "ok", "service": "cosmicraft-backend"}
