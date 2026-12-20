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

### Option A: Docker (one command)
```bash
# Optional: cp .env.example .env, then set LLM_PROVIDER and its API key (or LLM_PROVIDER=mock).
# With no .env, REVA uses the offline mock LLM.
docker compose -f infra/docker-compose.yml up --build
```
Open http://localhost:3000 (API on http://localhost:8000). Memories are stored in SQLite on the
`reva_data` volume and survive restarts; `docker compose -f infra/docker-compose.yml down -v`
erases them. Details: [infra/README.md](./infra/README.md).

### Option B: Local dev servers

#### 1. Configure Environment
```bash
cp .env.example .env
# Fill in your LLM / API keys locally (never commit .env)
# For offline work without keys, set LLM_PROVIDER=mock
```

#### 2. Backend & Agents (Python 3.11+)
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"
uvicorn app.main:app --reload --port 8000
```

#### 3. Frontend (Node.js 20+)
```bash
cd frontend
npm install
npm run dev
```

#### 4. Run Checks
```bash
make check
```

## 3-Minute Hackathon Live Demo Script

**Before you go on stage**
- Start fresh: `docker compose -f infra/docker-compose.yml down -v`, then
  `docker compose -f infra/docker-compose.yml up --build -d`. Wait until `ps` shows both services `healthy`.
- For step 3's self-correction, use a real LLM: `LLM_PROVIDER` plus its API key in `.env`. The
  offline mock LLM runs every agent too, but its first Studio draft always passes the Tester.
  Even a real LLM may write a safe first draft (the Author knows the rules), so rehearse step 3
  once and keep the backup line below ready.
- Open http://localhost:3000 with the sound on. Click once anywhere so the browser allows audio.

| Time | Step | Do | Say / point at |
| :--- | :--- | :--- | :--- |
| 0:00 | **1. Onboarding** | Chat: *"Hi, I'm Aarav and I'm studying Linear Algebra for Friday's exam"* | REVA's first-visit greeting; the live agent steps (Memory → Personality → Author → Tester) under the reply; REVA's eyes, aura and tilt reacting. |
| 0:35 | **2. Study / Focus** | **Focus & Games** → **15s Quick demo** → **Start**. When it ends, play one round of **Simon Says** (keys 1-4 work) | REVA holds `focused` eyes during the sprint, then celebrates. Simon flashes REVA's own expressions, colors and tones. Both are saved to memory. |
| 1:15 | **3. Studio self-correction** | **REVA Studio** → type *"disco strobe party: flash every 50ms!"* → **Generate** | The trace: when the Author's draft is unsafe, the Tester marks it **FAIL** and lists the retry reason (e.g. anti-flicker: changes under 250 ms); the Author retries until **PASS**. REVA plays the safe version. **Download .json** exports valid BehaviorJSON. |
| 2:10 | **4. Proactive rematch** | Reload the page | Without being asked, REVA greets Aarav by name, recalls the Simon Says result and offers a **rematch**, and asks about Linear Algebra. |
| 2:35 | **5. Memory Dashboard** | **Memory Dashboard** tab. Edit one memory; optionally run `docker compose -f infra/docker-compose.yml restart` and refresh | Everything REVA learned, grouped by category, plus its mood meters. The student can edit, delete or reset it. Memories survive a container restart. |

**If something goes wrong:** if the Tester passes the first Studio draft, say *"every draft goes
through the Tester; this one was already safe"* and point at the PASS step. If the Tester never
approves, REVA plays a pre-validated safe fallback (badge **Safe fallback**). If the LLM is
unreachable, REVA answers with a canned line instead of failing.

## Contributing

All work happens on feature branches (`<type>/<track>-<slug>`) and merges into `main` via Pull Request with **at least 1 peer review** and passing CI. Read [CONTRIBUTING.md](./CONTRIBUTING.md) and [docs/GIT_WORKFLOW.md](./docs/GIT_WORKFLOW.md) before your first commit.
