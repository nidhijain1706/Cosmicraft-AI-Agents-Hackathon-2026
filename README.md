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
| 0:00 | **1. Onboarding & Socratic Study Mode** | Chat: *"Hi, I'm Aarav and I'm studying Linear Algebra for Friday's exam"*. Toggle **Study Mode** on and ask: *"I'm stuck on eigenvalues. Explain step by step."* Click a quick-reply chip (**Try a practice problem** / **60s recall quiz** / **Explain simpler**). | First-visit greeting and live agent steps (`Memory → Personality → Author → Tester`); Study Mode shifts REVA into bite-sized tutoring ending with a check-in question, while extracting `weak_topic` (`eigenvalues`) cleanly to memory. |
| 0:45 | **2. Focus → Check-In → Break → Round 2** | **Focus & Games** → enter topic (e.g., *Eigenvalues*) → select **15s Quick demo** → toggle **Ambient sound** → **Start**. When it finishes, answer **"Did you finish [topic]?"** with *Yes, nailed it!* (*Still working on it* → **Ask REVA for help** jumps to Chat in Study Mode; come back to **Focus & Games** afterwards). Click **Take a 5m break with REVA**, show **Play Simon Says** (keys `1`–`4`), then **Reset** to move on. | REVA holds `focused` eyes while brown-noise ambient focus sound plays cleanly (`Mute` stops it). Sprint Check-In persists milestones (`last_completed_goal`) or struggles (`weak_topic`). When a real 5-minute break ends, REVA asks *"Break's up — ready for round 2?"* and offers **Start next focus sprint**, so the break loop keeps students from doomscrolling. |
| 1:35 | **3. Surprise Rotation & Studio Self-Correction** | Click **Surprise Me** 2–3 times across brain breaks. Then open **REVA Studio** → type *"disco strobe party: flash every 50ms!"* → **Generate**. | **Surprise Me** rotates cleanly across riddles, fun facts, and micro-stretches without repeating back-to-back. In Studio, Tester flags unsafe <250ms strobe drafts as **FAIL** and the Author retries until **PASS** (`Download .json` exports valid `BehaviorJSON`). |
| 2:15 | **4. Reload Continuity & Proactive Quiz** | Reload the browser tab. | Previous turns hydrate automatically from `GET /v1/turns` above the **"Earlier conversation"** divider, while REVA greets Aarav proactively with a **60-second recall quiz** on `weak_topic` (`eigenvalues`) and a **Simon Says** rematch offer. |
| 2:40 | **5. Memory Dashboard & Persistence** | **Memory Dashboard** tab. Edit or delete one memory; optionally run `docker compose -f infra/docker-compose.yml restart` and refresh (or click **Reset All**). | Everything REVA learned (`profile`, `subject`/`weak_topic`, `goal`, `focus_stat`, `game_result`), live mood meters, and SQLite durability across container restarts. |

**If something goes wrong:** if the Tester passes the first Studio draft, say *"every draft goes
through the Tester; this one was already safe"* and point at the PASS step. If the Tester never
approves, REVA plays a pre-validated safe fallback (badge **Safe fallback**). If the LLM is
unreachable, REVA answers with a canned line instead of failing.

## Contributing

All work happens on feature branches (`<type>/<track>-<slug>`) and merges into `main` via Pull Request with **at least 1 peer review** and passing CI. Read [CONTRIBUTING.md](./CONTRIBUTING.md) and [docs/GIT_WORKFLOW.md](./docs/GIT_WORKFLOW.md) before your first commit.
