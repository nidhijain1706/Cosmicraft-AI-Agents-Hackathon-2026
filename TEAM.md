# Team Charter & Ownership (4 Contributors)

This repository is organized into **4 parallel tracks** so every teammate can move fast with minimal merge conflicts.

## Track Assignments

All pull requests automatically request review from the corresponding owners in [`.github/CODEOWNERS`](./.github/CODEOWNERS).

| Track | Owner (GitHub Handle) | Owned Directories | Key Responsibilities |
| :--- | :--- | :--- | :--- |
| **Track 1: AI Agents** | Anukriti (`@anukriti24-code`) | `agents/` | `BehaviorJSON` schemas, Tester validator, Memory/Personality/Author agents, Orchestrator loop |
| **Track 2: Backend & API (Persistence & Activities)** | Samiti (`@SamitiBohra`) | `backend/app/db.py`, `backend/app/repositories/`, `backend/app/routers/memory.py`, `backend/app/routers/activities.py` | SQLite schema & persistence, Memory CRUD APIs, Focus & Simon Says endpoints |
| **Track 2: Backend & API (Orchestration & E2E)** | Pavni (`@jainpavni`) | `backend/app/services/`, `backend/app/routers/chat.py`, `backend/tests/` | Chat, SSE streaming, Studio, Proactive & Surprise endpoints, LLM fallback handling, E2E tests |
| **Track 3: Frontend & UI** | Nidhi (`@nidhijain1706`) | `frontend/` | Next.js/React split UI, SVG REVA robot & keyframe player, Web Audio/Speech, Focus/Games, Memory & Studio UI |
| **Track 4: Infra, Evals & Docs** | Nidhi (`@nidhijain1706`) | `infra/`, `evals/`, `docs/`, `.github/` | Docker Compose, CI, agent eval benchmarks, API contracts, demo runbook |

## Operating Rules for a 4-Person Team

1. **Stay in your lane by default; coordinate across boundaries.**
   If your task requires editing another track's directory, ping that track owner first or split it into a coordinated PR.
2. **Contract-first integration.**
   Before building connected features, agree on request/response payloads in [`docs/API_CONTRACTS.md`](./docs/API_CONTRACTS.md).
3. **One task = one small PR.**
   Keep PRs under ~400 changed lines whenever possible so teammates can review in under 5 minutes.
4. **Cross-track reviews.**
   Every PR requires **1 approval** from another teammate (ideally the downstream consumer or `CODEOWNERS` reviewer).
5. **No broken `main`.**
   `main` must always build and run for live demos. Never push directly to `main`.

## Hackathon Sync Cadence

- **Check-ins (every 4–6 hours, 10 mins):** Share what merged, what PR is waiting for review, and any API/env changes.
- **Demo Freeze (T-2 hours before submission):** Only `fix/` and `docs/` PRs allowed into `main`. Tag a stable release before final polish.
