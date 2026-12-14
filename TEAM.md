# Team Charter & Ownership (4 Contributors)

This repository is organized into **4 parallel tracks** so every teammate can move fast with minimal merge conflicts.

## Track Assignments

Update the GitHub handles below before your first sprint, and keep [`.github/CODEOWNERS`](./.github/CODEOWNERS) in sync.

| Track | Owner (GitHub Handle) | Owned Directories | Key Responsibilities |
| :--- | :--- | :--- | :--- |
| **Track 1: AI Agents** | `@nidhijain1706` *(update if needed)* | `agents/` | Agent workflows, tool calling, prompts, guardrails |
| **Track 2: Backend & API** | `@teammate-2` | `backend/` | FastAPI endpoints, SSE/WebSockets, DB/state, API tests |
| **Track 3: Frontend & UI** | `@teammate-3` | `frontend/` | React/Next.js interface, UX flows, API integration |
| **Track 4: Infra, Evals & Docs** | `@teammate-4` | `infra/`, `evals/`, `docs/`, `.github/` | Docker, CI, agent evaluation benchmarks, pitch/demo docs |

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
