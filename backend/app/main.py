"""FastAPI entrypoint for the Cosmicraft AI Agents Hackathon 2026 backend."""

import os

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.routers.chat import router as chat_router

load_dotenv()

app = FastAPI(
    title="Cosmicraft AI Agents API",
    version="0.1.0",
    description="Backend API orchestrating Cosmicraft AI agent workflows.",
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

app.include_router(chat_router)


@app.get("/health", tags=["system"])
def health_check() -> dict[str, str]:
    """Return service health status for monitoring and CI smoke tests."""
    return {"status": "ok", "service": "cosmicraft-backend"}
