# Cosmicraft — AI Agents Hackathon 2026

> Monorepo for our 4-person team competing in the **Cosmicraft AI Agents Hackathon 2026**.

## Repository Structure

```text
Cosmicraft-AI-Agents-Hackathon-2026/
├── .github/          # CODEOWNERS, PR/issue templates, CI workflows
├── agents/           # AI agent graphs, tools, prompts, and memory modules (Python)
├── backend/          # FastAPI service, orchestration APIs, and unit tests (Python)
├── frontend/         # React / Next.js web UI
├── evals/            # Agent benchmarks, evaluation datasets, and scoring scripts
├── infra/            # Docker Compose and local environment infrastructure
├── docs/             # Architecture, API contracts, and team Git workflow
├── CONTRIBUTING.md   # Branching, commits, PR review, and collaboration rules
├── TEAM.md           # 4-person ownership matrix and hackathon operating cadence
└── SECURITY.md       # Secret hygiene and responsible disclosure guidelines
```

## Team Ownership (4 Tracks)

| Track | Primary Scope | Directory Ownership |
| :--- | :--- | :--- |
| **1. AI Agents** | Agent orchestration, prompts, tools, memory | `agents/` |
| **2. Backend & API** | FastAPI server, schemas, streaming, auth | `backend/` |
| **3. Frontend & UI** | Next.js / React app, state, streaming UI | `frontend/` |
| **4. Infra, Evals & Docs** | Docker, CI/CD, evals, API contracts, docs | `infra/`, `evals/`, `docs/`, `.github/` |

See [TEAM.md](./TEAM.md) for member assignments and sync cadence, and [CONTRIBUTING.md](./CONTRIBUTING.md) for branching and PR rules.

## Quick Start

### 1. Configure Environment
```bash
cp .env.example .env
# Fill in your LLM / API keys locally (never commit .env)
```

### 2. Backend & Agents (Python 3.11+)
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"
uvicorn app.main:app --reload --port 8000
```

### 3. Frontend (Node.js 20+)
```bash
cd frontend
npm install
npm run dev
```

### 4. Run Checks
```bash
make check
```

## Contributing

All work happens on feature branches (`<type>/<track>-<slug>`) and merges into `main` via Pull Request with **at least 1 peer review** and passing CI. Read [CONTRIBUTING.md](./CONTRIBUTING.md) and [docs/GIT_WORKFLOW.md](./docs/GIT_WORKFLOW.md) before your first commit.
