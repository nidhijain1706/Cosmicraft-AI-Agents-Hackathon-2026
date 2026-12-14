# System Architecture

## High-Level Overview

```text
┌──────────────────────┐      HTTP / SSE       ┌──────────────────────┐
│   frontend/ (UI)     │ ────────────────────▶ │   backend/ (FastAPI) │
│  React / Next.js     │ ◀──────────────────── │  Auth, API, Streams  │
└──────────────────────┘                       └──────────┬───────────┘
                                                          │ invokes
                                                          ▼
                                               ┌──────────────────────┐
                                               │   agents/ (Python)   │
                                               │ Graphs, Tools, LLM   │
                                               └──────────┬───────────┘
                                                          │ measured by
                                                          ▼
                                               ┌──────────────────────┐
                                               │   evals/ (Benchmarks)│
                                               └──────────────────────┘
```

## Design Boundaries

1. **`agents/` does not know about HTTP or React.** Agents expose pure Python functions / async generators so they can be tested and evaluated independently from FastAPI.
2. **`backend/` owns validation, streaming, and persistence.** FastAPI translates HTTP requests into agent calls and streams events back to the client.
3. **`frontend/` talks only to `backend/` via `NEXT_PUBLIC_API_BASE_URL`.** Never call LLM provider APIs or store provider keys in browser code.
4. **`evals/` imports `agents/` directly** to score prompt/tool changes before merging risky agent edits.
