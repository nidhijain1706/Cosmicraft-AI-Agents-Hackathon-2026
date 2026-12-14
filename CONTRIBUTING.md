# Contributing Guidelines

Welcome! These rules keep all 4 contributors shipping quickly without breaking `main` or overwriting each other's work.

## 1. Branching Strategy (GitHub Flow)

- **`main` is protected and always demo-ready.** Never commit or push directly to `main`.
- Always branch off an up-to-date `main`:
  ```bash
  git checkout main && git pull origin main
  git checkout -b <type>/<track>-<short-slug>
  ```
- **Branch naming format:** `<type>/<track>-<short-slug>`
  - `<type>`: `feat`, `fix`, `refactor`, `docs`, `test`, `chore`
  - `<track>`: `agents`, `backend`, `frontend`, `infra`, `evals`, `docs`
  - Examples:
    - `feat/agents-research-tool`
    - `fix/backend-streaming-timeout`
    - `feat/frontend-chat-panel`
    - `chore/infra-docker-compose`

## 2. Commit Message Convention

We follow **[Conventional Commits](https://www.conventionalcommits.org/)**:

```text
<type>(<scope>): <imperative summary>
```

- **Types:** `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `ci`
- **Scopes:** `agents`, `backend`, `frontend`, `evals`, `infra`, `docs`, `repo`
- **Examples:**
  - `feat(agents): add planner and critic loop`
  - `fix(backend): handle empty prompt payload with 422`
  - `docs(repo): update API contracts for /v1/runs`

## 3. Pull Request (PR) Rules

1. **Sync before opening a PR:** Rebase or merge `origin/main` into your branch and resolve conflicts locally.
2. **Fill out the PR template:** Include summary, track, linked issue, and how you tested it.
3. **CI must pass:** All automated checks in `.github/workflows/ci.yml` must be green.
4. **At least 1 peer approval:** Tag the relevant track owner (auto-assigned via `CODEOWNERS`).
5. **Squash and merge:** Use **Squash and merge** on GitHub to keep `main` history clean, then delete the merged branch.
6. **Do not self-merge** except in a pre-agreed emergency during the final hackathon hour, and announce it in team chat immediately.

## 4. Environment Variables & Shared Contracts

- **Never commit `.env` files, API keys, tokens, or local credentials.**
- When adding a new environment variable, add a placeholder entry to `.env.example` and mention it in your PR description.
- When changing backend routes or payloads, update [`docs/API_CONTRACTS.md`](./docs/API_CONTRACTS.md) in the same PR.

## 5. Code Quality Standards

- **Python (`agents/`, `backend/`, `evals/`):** Follow `ruff` formatting/linting and type hints (`pyproject.toml`). Add `pytest` tests for new business logic.
- **Frontend (`frontend/`):** Keep components modular, typed (TypeScript), and linted (`eslint` / `prettier`).
- **Pre-commit:** Install hooks once per clone:
  ```bash
  pip install pre-commit
  pre-commit install
  ```

For step-by-step Git commands, see [`docs/GIT_WORKFLOW.md`](./docs/GIT_WORKFLOW.md).
