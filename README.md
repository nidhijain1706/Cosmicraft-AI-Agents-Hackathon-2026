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
source backend/.venv/bin/activate   # make uses the active Python environment
(cd frontend && npm ci)             # once, for the frontend half
make check                          # ruff lint + format, pytest, evals, eslint, tsc, vitest
```
`make check-python` and `make check-frontend` run each half alone; `make evals` runs only the
agent eval suite (offline mock LLM, no report files written). CI also runs `npm run build`.

## Store & Streak Rewards

- **Focus coins:** each completed Focus sprint pays +20 coins per 25 minutes of real study.
- **60-minute daily streak:** minutes add up across the student's local day; reaching 60
  completes the day. One-time milestones at Day 3, 7, 12, 21, 30, 50 and 100 pay bonus coins
  (Day 7 also gives a Streak Freeze). A weekly rest day and freezes protect the streak; after
  a break, the first goal day pays a +15 comeback bonus.
- **Store dress-up:** spend coins on 11 items across six slots (head, face, back, body,
  color, world). Preview a combination for free before buying; bought items stay owned and
  can be removed and worn again at no cost.
- **REVA reacts** to purchases, milestones, progress and comebacks through the same
  Author → Tester pipeline as chat, so every reaction is schema-valid and eye-safe.

| Endpoint | Purpose |
| :--- | :--- |
| `POST /v1/focus/complete` | Finish a sprint; returns `reward_summary` (coins, today's minutes, streak, milestone, REVA reaction). |
| `GET /v1/streaks` | Coins, streak, today's minutes, freezes, rest-day availability and the next milestone. |
| `POST /v1/streaks/rest-day` | Claim the weekly rest day (`409` if one was used in the last 7 days). |
| `GET /v1/store/catalog`, `GET /v1/store/state` | Items and prices; the student's coins, owned and worn items. |
| `POST /v1/store/buy`, `/equip`, `/unequip` | Buy (and wear), wear an owned item, take an item off. |
| `POST /v1/store/react` | Ask REVA for a purchase, wear, or "not enough coins yet" reaction without changing anything. |

How it works: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md#store-dress-up--60-minute-streak-rewards).
Full request and response shapes: [docs/API_CONTRACTS.md §7–§9](./docs/API_CONTRACTS.md#7-reva-store-wardrobe--coin-economy).

## 3-Minute Hackathon Live Demo Script

**Before you go on stage**
- Start fresh: `docker compose -f infra/docker-compose.yml down -v`, then
  `docker compose -f infra/docker-compose.yml up --build -d`. Wait until `ps` shows both services `healthy`.
- For step 3's self-correction, use a real LLM: `LLM_PROVIDER` plus its API key in `.env`. The
  offline mock LLM runs every agent too, but its first draft always passes the Tester.
  Even a real LLM may write a safe first draft (the Author knows the rules), so rehearse step 3
  once and keep the backup line below ready.
- Open http://localhost:3000 with the sound on. Click once anywhere so the browser allows audio.

| Time | Step | Do | Say / point at |
| :--- | :--- | :--- | :--- |
| 0:00 | **1. Onboarding & Socratic Study Mode** | Chat: *"Hi, I'm Aarav and I'm studying Linear Algebra for Friday's exam"*. Toggle **Study Mode** on and ask: *"I'm stuck on eigenvalues. Explain step by step."* Click a quick-reply chip (**Try a practice problem** / **60s recall quiz** / **Explain simpler**). | First-visit greeting and live agent steps (`Memory → Personality → Author → Tester`); Study Mode shifts REVA into bite-sized tutoring ending with a check-in question, while extracting `weak_topic` (`eigenvalues`) cleanly to memory. |
| 0:45 | **2. Focus → Check-In → Break → Round 2** | **Focus** → enter topic (e.g., *Eigenvalues*) → pick a Pomodoro option (**25/5**, **45/5**, **50/10** or **90/15**) → toggle **Ambient sound** → **Start** (a full sprint takes its real length, so start one ahead of the demo). When it finishes, answer **"Did you finish [topic]?"** with *Yes, nailed it!* (*Still working on it* → **Ask REVA for help** jumps to Chat in Study Mode; come back to **Focus** afterwards). Click **Take a 5m break with REVA** (the break follows the option: 10m after 50/10), click **Play Simon Says** (it opens the **Games** page, where REVA coaches you beside the pads; keys `1`–`4`), then back on **Focus** click **Reset** to move on. | REVA holds `focused` eyes while brown-noise ambient focus sound plays cleanly (`Mute` stops it). Sprint Check-In persists milestones (`last_completed_goal`) or struggles (`weak_topic`). When the break ends, REVA asks *"Break's up — ready for round 2?"* and offers **Start next focus sprint**, so the break loop keeps students from doomscrolling. |
| 1:35 | **3. Dance Break & Safety Self-Correction** | On the **Study** card click **Break** → **2** min, then **End break now**. Then in the **Study** chat type *"do a disco strobe party: flash every 50ms!"* → **Send**. | When the break is over, *Gangnam Style* plays (YouTube's player, lengths and song from `GET /v1/breaks/config`) and REVA does the horse-riding hook step. In the reply's agent steps, the Tester flags the unsafe <250ms strobe draft as **failed** and the Author retries until it **passes**, then REVA plays the safe version. |
| 2:15 | **4. Reload Continuity & Proactive Quiz** | Reload the browser tab. | Previous turns hydrate automatically from `GET /v1/turns` above the **"Earlier conversation"** divider, while REVA greets Aarav proactively with a **60-second recall quiz** on `weak_topic` (`eigenvalues`) and a **Simon Says** rematch offer. |
| 2:40 | **5. Memory Dashboard & Persistence** | **Memory Dashboard** tab. Edit or delete one memory; optionally run `docker compose -f infra/docker-compose.yml restart` and refresh (or click **Reset All**). | Everything REVA learned (`profile`, `subject`/`weak_topic`, `goal`, `focus_stat`, `game_result`), live mood meters, and SQLite durability across container restarts. |

**If something goes wrong:** if the Tester passes the first draft, say *"every draft goes
through the Tester; this one was already safe"* and point at the PASS step. If the Tester never
approves, REVA plays a pre-validated safe fallback (badge **Safe fallback**). If the LLM is
unreachable, REVA answers with a canned line instead of failing.

## Hackathon Demo Script: Store Dress-Up & 60-Minute Streak (about 2 minutes)

**Before you go on stage**
- In `.env`, set `REVA_ALLOW_DEMO_FAST_COINS=true` so the 15-second demo sprint earns study
  minutes and coins. The mock LLM is fine for this demo.
- Start from a fresh database (`docker compose -f infra/docker-compose.yml down -v`, then
  `up --build -d`, or click **Reset All** in the Memory Dashboard), then seed two earlier
  study days and 59 minutes today:
  ```bash
  python3 backend/scripts/seed_demo_streak.py   # --api http://localhost:8000 by default
  ```
  It prints `Day 2 streak, 59 of 60 minutes today, 143 coins`. It refuses to run on a
  session that already has progress. If it says an earlier local date was rejected (this can
  happen in time zones far from UTC), set `REVA_MAX_LOCAL_DATE_SKEW_DAYS=off` for the
  rehearsal, restart the backend and run it again.
- Open http://localhost:3000 (reload if it was already open).

| Time | Step | Do | Say / point at |
| :--- | :--- | :--- | :--- |
| 0:00 | **1. Focus sprint → coins → daily bar** | **Focus** → point at the streak card (**2-day streak**, **59 of 60 minutes today**, **Next milestone: 3 days (1 to go)**). Pick **25/5** → **Start** (start it ahead of the demo: a sprint runs its full 25 minutes). | Every completed sprint pays coins and adds minutes to today's goal. Minutes add up across the student's local day, and only real study time counts. |
| 0:20 | **2. Goal → milestone celebration** | Wait for the sprint to finish. | The bar reaches **60 of 60 minutes today**, the streak becomes **Day 3**, and the one-time Day 3 milestone pays **+50 bonus coins** with confetti while REVA celebrates. Milestones never pay twice. |
| 0:40 | **3. Try on a combo** | **Store** tab → **Preview** on **Star Halo** and **Study Glasses**. | The Wardrobe's REVA wears both at once (the other REVAs keep wearing only what is bought), and the banner says **Previewing, not bought yet**. The banner totals the combo price. Nothing is spent. |
| 0:55 | **4. Preview reverts** | **Cancel preview**. Preview the combo again, open **Chat**, then come back to **Store**. | Cancelling, or leaving the Store, takes the preview off. Only purchases are saved. |
| 1:10 | **5. Buy with confirmation** | **Buy** on **Star Halo** → confirm **Buy Star Halo for 120 coins?** → **Buy**. | Coins drop by 120, REVA wears the halo and thanks the student with a celebration animation that passed the Tester. |
| 1:30 | **6. It's really saved** | Reload the browser tab. | The helmet, coins and streak come back from SQLite. |
| 1:40 | **7. Remove and free Wear** | **Remove** on the helmet, then **Wear**. | Owned items stay owned: putting the helmet back on costs nothing. Cards REVA can't afford yet say how many coins and study minutes are left. |

**If something goes wrong:** if the sprint earns 0 minutes, `REVA_ALLOW_DEMO_FAST_COINS` is
not on (restart the backend after changing `.env`). If the seed refuses, the session already
has progress: click **Reset All** first. If an agent is slow or down, REVA still answers with
a safe fallback line and the coins and streak are still saved.

## Contributing

All work happens on feature branches (`<type>/<track>-<slug>`) and merges into `main` via Pull Request with **at least 1 peer review** and passing CI. Read [CONTRIBUTING.md](./CONTRIBUTING.md) and [docs/GIT_WORKFLOW.md](./docs/GIT_WORKFLOW.md) before your first commit.
