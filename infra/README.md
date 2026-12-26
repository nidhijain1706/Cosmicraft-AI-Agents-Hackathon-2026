# Infrastructure Track (`infra/`)

**Owner:** Track 4 (Infra, Evals & Docs)

## Contents

| File | Purpose |
| :--- | :--- |
| `docker-compose.yml` | Runs REBOT: `frontend` (:3000), `backend` (:8000) and the `rebot_data` volume for SQLite |
| `backend.Dockerfile` | FastAPI backend + `agents/` on Python 3.11 (non-root user) |
| `frontend.Dockerfile` | Next.js production build on Node 20 (non-root user) |
| `*.Dockerfile.dockerignore` | Per-image build context filters (the context is the repo root) |

## Run REBOT with Docker

Needs Docker with Compose v2.24 or newer. Run from the repo root:

```bash
# Optional: cp .env.example .env and set LLM_PROVIDER (see "Configuration" below)
docker compose -f infra/docker-compose.yml up --build
```

Open http://localhost:3000. The API is at http://localhost:8000 (`/health`, `/docs`). Both
ports are bound to `127.0.0.1`, so only this machine can reach them: the API has no auth and can
spend your LLM credits.
Both services report `healthy` in `docker compose -f infra/docker-compose.yml ps`; the frontend
starts once the backend is healthy.

| Task | Command (add `-f infra/docker-compose.yml` after `docker compose`) |
| :--- | :--- |
| Start in the background | `docker compose up --build -d` |
| Follow logs | `docker compose logs -f backend` |
| Restart (memories are kept) | `docker compose restart` |
| Stop (memories are kept) | `docker compose down` |
| **Erase all memories** (fresh demo) | `docker compose down -v` |

## Persistence

SQLite lives at `/app/backend/data/rebot.db` on the named volume `rebot_data` (shown by
`docker volume ls` as `rebot_rebot_data`). It survives `restart`, `down`/`up` and rebuilds; only
`down -v` deletes it. The container's database is separate from a local
`backend/data/rebot.db`, so Docker runs never touch your local dev data.

## Configuration

The backend reads `../.env` if it exists (it's optional):

- **LLM:** without `.env`, or with `LLM_PROVIDER=mock`, REBOT runs the offline mock LLM: the full
  agent pipeline with deterministic replies and no API key. For real replies set
  `LLM_PROVIDER` to `google`, `openai` or `anthropic` and the matching `*_API_KEY`. A real
  provider with an empty key gets a canned fallback reply. Note that `.env.example` sets
  `LLM_PROVIDER=google`: after copying it, add `GOOGLE_API_KEY` or switch to `mock`.
- **Database:** `SQLITE_DB_PATH` is fixed to the volume by `docker-compose.yml`; `.env` can't
  move it.
- **CORS:** `CORS_ORIGINS` defaults to `http://localhost:3000`.

The frontend calls the backend from the browser at `NEXT_PUBLIC_API_BASE_URL`
(default `http://localhost:8000`). Next.js bakes it in at build time, so to change it, export
it in your shell and rebuild:

```bash
NEXT_PUBLIC_API_BASE_URL=http://my-host:8000 docker compose -f infra/docker-compose.yml up --build
```

If you change ports or hosts, also set `CORS_ORIGINS` in `.env` to the frontend's origin.

## Troubleshooting

- **`port is already allocated`:** something else uses 3000 or 8000 (for example
  `npm run dev` or `uvicorn`). Stop it, then run `up` again.
- **REBOT always answers "my cloud brain is taking a breather":** a real `LLM_PROVIDER` is set
  without its API key. Add the key or set `LLM_PROVIDER=mock`, then
  `docker compose -f infra/docker-compose.yml up -d` to apply `.env` changes.
- **The UI says it can't reach the backend:** check that `docker compose ps` shows the backend
  `healthy`. If you changed `NEXT_PUBLIC_API_BASE_URL`, rebuild (`up --build`); it's baked into
  the frontend image.
