.PHONY: help setup-backend test lint format format-check evals check check-python check-frontend dev-backend dev-frontend

help:
	@echo "Cosmicraft AI Agents Hackathon 2026 - Common Commands"
	@echo "  make setup-backend   Install backend Python dependencies (editable + dev)"
	@echo "  make lint            Run Python linter (ruff)"
	@echo "  make format          Format Python code (ruff)"
	@echo "  make test            Run Python test suite (pytest)"
	@echo "  make format-check    Check Python formatting without changing files (ruff)"
	@echo "  make evals           Run the agent eval suite offline (mock LLM, no report files)"
	@echo "  make check           Run every check: Python (lint, format, tests, evals) + frontend"
	@echo "  make check-python    Run only the Python checks (agents/, backend/, evals/)"
	@echo "  make check-frontend  Run only the frontend checks (eslint, tsc, vitest; needs npm ci)"
	@echo "  make dev-backend     Start FastAPI dev server on :8000"
	@echo "  make dev-frontend    Start frontend dev server"

setup-backend:
	cd backend && pip install -e ".[dev]"

lint:
	cd backend && ruff check . ../agents ../evals

format:
	cd backend && ruff format . ../agents ../evals

format-check:
	cd backend && ruff format --check . ../agents ../evals

test:
	cd backend && pytest

evals:
	cd backend && python ../evals/run_evals.py --provider mock --no-write

check-python: lint format-check test evals

check-frontend:
	cd frontend && npm run lint && npx --no-install tsc --noEmit && npm test

check: check-python check-frontend

dev-backend:
	cd backend && uvicorn app.main:app --reload --port 8000

dev-frontend:
	cd frontend && npm run dev
