# REBOT backend (FastAPI + agents). Build from the repo root:
#   docker build -f infra/backend.Dockerfile .
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_ROOT_USER_ACTION=ignore \
    # Works offline with no API key. A value in .env (env_file) overrides it.
    LLM_PROVIDER=mock \
    SQLITE_DB_PATH=/app/backend/data/rebot.db

WORKDIR /app/backend

# Install dependencies first so code changes don't reinstall them. The
# package is installed in editable mode: the backend finds `agents/` as a
# sibling folder (/app/agents), so it must run from source.
COPY backend/pyproject.toml ./
RUN mkdir app && touch app/__init__.py && pip install -e . && rm -rf app

COPY agents /app/agents
COPY backend/app ./app

# Run as a non-root user. The data folder is created here so a new named
# volume mounted on it starts with the right owner.
RUN useradd --create-home --uid 10001 rebot \
    && mkdir -p /app/backend/data \
    && chown rebot:rebot /app/backend/data
USER rebot

EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
