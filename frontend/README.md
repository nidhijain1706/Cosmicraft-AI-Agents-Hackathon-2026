# Frontend & UI Track (`frontend/`)

**Owner:** Track 3 (Frontend & UI)

Next.js (App Router) + TypeScript + Tailwind CSS app for REVA: the simulated robot on the left,
and Chat, REVA Studio, Focus & Games, and Memory Dashboard tabs on the right (PRD FR-01).

## Setup

Requires **Node.js 20.19+** (CI uses Node 20).

```bash
cd frontend
npm ci
npm run dev        # http://localhost:3000
```

The app calls the backend at `NEXT_PUBLIC_API_BASE_URL` (default `http://localhost:8000`).
To point it elsewhere, create `frontend/.env.local` (git-ignored):

```bash
NEXT_PUBLIC_API_BASE_URL=http://localhost:8000
```

`NEXT_PUBLIC_*` values are inlined at build time, so restart `npm run dev` or rebuild after
changing it. The backend must allow the frontend origin in `CORS_ORIGINS`
(default `http://localhost:3000`).

## Scripts

| Command | What it does |
| :--- | :--- |
| `npm run dev` | Start the dev server |
| `npm run lint` | Run ESLint |
| `npm run build` | Production build (also type-checks) |
| `npm run start` | Serve the production build |

CI (`.github/workflows/ci.yml`, job `frontend-check`) runs `npm ci`, `npm run lint`, and
`npm run build`.

## Structure

| Path | Purpose |
| :--- | :--- |
| `src/app/page.tsx` | Split-pane shell |
| `src/components/layout/` | `RobotPane` (left) and `WorkspaceTabs` (right) |
| `src/types/reva.ts` | Shared types mirroring [`../docs/API_CONTRACTS.md`](../docs/API_CONTRACTS.md) |
| `src/lib/api.ts` | Typed fetch helpers for every documented endpoint, plus `streamChat()` for SSE |
| `src/lib/sse.ts` | SSE parser used by `streamChat()` |

### Calling the backend

```ts
import { ApiError, listMemories, streamChat } from "@/lib/api";

const { memories } = await listMemories("student_default");

// POST /v1/chat/stream: EventSource only supports GET, so this reads the fetch() body.
for await (const evt of streamChat({ session_id: "student_default", message: "Hi!" })) {
  if (evt.event === "behavior") console.log(evt.data.behavior.keyframes);
}
```

Failed requests throw `ApiError` with `status` (`0` = backend unreachable) and FastAPI's
`detail`.

## Guidelines

- Read `NEXT_PUBLIC_API_BASE_URL` from `.env` (never hardcode production URLs).
- Keep API types aligned with [`../docs/API_CONTRACTS.md`](../docs/API_CONTRACTS.md).
- Never embed LLM provider API keys in client-side code.
