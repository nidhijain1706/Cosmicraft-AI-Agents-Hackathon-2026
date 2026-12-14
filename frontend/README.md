# Frontend & UI Track (`frontend/`)

**Owner:** Track 3 (Frontend & UI)

## Setup

Initialize your preferred React / Next.js app directly inside `frontend/`:

```bash
cd frontend
npx create-next-app@latest . --typescript --tailwind --eslint --app --src-dir
```

## Guidelines

- Read `NEXT_PUBLIC_API_BASE_URL` from `.env` (never hardcode production URLs).
- Keep API types aligned with [`../docs/API_CONTRACTS.md`](../docs/API_CONTRACTS.md).
- Never embed LLM provider API keys in client-side code.
