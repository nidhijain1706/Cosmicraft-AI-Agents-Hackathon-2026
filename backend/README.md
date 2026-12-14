# Backend & API Track (`backend/`)

**Owner:** Track 2 (Backend & API Orchestration)

## Structure

- `app/` — FastAPI application, routers, schemas, middleware, and config
- `tests/` — API and integration tests (`pytest`)
- `pyproject.toml` — Python dependencies, Ruff lint/format rules, and Pytest config

## Local Run

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"
uvicorn app.main:app --reload --port 8000
```
