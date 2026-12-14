# AI Agents Track (`agents/`)

**Owner:** Track 1 (AI Agents & Prompt Engineering)

## Structure

- `src/` — Agent graphs, state machines, orchestrators, and memory logic
- `tools/` — External tool wrappers (search, web automation, DB lookup, etc.)
- `prompts/` — Versioned system/task prompt templates

## Guidelines

- Keep agent logic decoupled from FastAPI HTTP objects (`Request`/`Response`).
- Return typed Pydantic models or structured dicts so `backend/` and `evals/` can consume them cleanly.
- Never hardcode API keys; read configuration via environment variables.
