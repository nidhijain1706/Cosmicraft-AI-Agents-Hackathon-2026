.PHONY: help setup-backend test lint format check dev-backend dev-frontend

help:
	@echo "Cosmicraft AI Agents Hackathon 2026 - Common Commands"
	@echo "  make setup-backend   Install backend Python dependencies (editable + dev)"
	@echo "  make lint            Run Python linter (ruff)"
	@echo "  make format          Format Python code (ruff)"
	@echo "  make test            Run Python test suite (pytest)"
	@echo "  make check           Run lint + tests"
	@echo "  make dev-backend     Start FastAPI dev server on :8000"
	@echo "  make dev-frontend    Start frontend dev server"

setup-backend:
	cd backend && pip install -e ".[dev]"

lint:
	cd backend && ruff check . ../agents ../evals

format:
	cd backend && ruff format . ../agents ../evals

test:
	cd backend && pytest

check: lint test

dev-backend:
	cd backend && uvicorn app.main:app --reload --port 8000

dev-frontend:
	cd frontend && npm run dev
