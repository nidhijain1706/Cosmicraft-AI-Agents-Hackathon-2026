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

## App Pages, Focus vs. Games Audit & Mini-Games

REVA's workspace uses dedicated routes under `/app` (plus the public `/` landing page and `/privacy`):

| Order | Page | URL | Main Features |
| :---: | :--- | :--- | :--- |
| 1 | **Today** | `/app` | Welcome-only REVA (`GET /v1/memory/welcome`), daily progress summary, `"Up next"`, quick link to **Study** or **Games** |
| 2 | **Study** | `/app/study` | Socratic chat (`ChatPanel`), `StudyBuddy` controls (Voice/Sound, Today's mission, Start focus, Hype me, Quiz me), and `BreakWindow` (dance break) |
| 3 | **Focus** | `/app/focus` | `FocusTimer` (25/5, 45/5, 50/10, 90/15 + brown noise), `FocusCompanion` + check-in card, `FocusCameraControl`, `ScreenWatchControl`, `StreakPill`, `StreakWidget` |
| 4 | **Games** | `/app/games` | `GamesPanel` card grid + active game beside coaching REVA (`Simon Says`, `Star Match`, `Quick Quiz Dash`) |
| 5 | **Wardrobe** | `/app/wardrobe` | `StorePanel` (themes, Paint Studio, free combo Preview, Buy/Wear/Remove) + `TurnableReva` |
| 6 | **Memory** | `/app/memory` | `MemoryDashboard` (live mood meters, grouped facts, inline edit, delete, Reset All) |

### Focus vs. Games Feature Audit

| Feature / Component | Page | Notes |
| :--- | :--- | :--- |
| `FocusTimer` (Pomodoro presets & brown noise) | **Focus** (`/app/focus`) | Holds REVA in `focused` eyes; logs sprints (`POST /v1/focus/complete`) |
| `FocusCompanion` + `FocusCheckInCard` | **Focus** (`/app/focus`) | Shows active Focus Awareness check-ins beside REVA |
| `FocusCameraControl` (opt-in MediaPipe cam) | **Focus** (`/app/focus`) | Off by default; `Camera on` pill; 1-click Pause / Turn off |
| `ScreenWatchControl` (opt-in MV3 / tab visibility) | **Focus** (`/app/focus`) | Off by default; `Screen watch on` pill; editable host allowlist/blocklist |
| `StreakPill` & `StreakWidget` | **Focus** (`/app/focus`) | Daily 60-minute bar, milestone ladder, Weekly Rest Day |
| `SimonSaysGame` (`simon_says`) | **Games** (`/app/games`) | **Existing game** driven on REVA's face/aura/tones (`POST /v1/games/simon/result`) |
| `StarMatchGame` (`star_match`) | **Games** (`/app/games`) | **Added (PR-31)**: `4x3` / `4x4` space memory match (`POST /v1/games/result`) |
| `QuizDashGame` (`quiz_dash`) | **Games** (`/app/games`) | **Added (PR-31/32)**: 8-question timed quiz (`POST /v1/games/quiz/generate` + 36-question offline bank) |

*Cross-page rule (`activityLock`):* a Focus sprint and a game cannot run at the same time; finishing any game awards +5 coins (25/day cap, never penalizes).

### Adding a New Game (`frontend/src/lib/gamesRegistry.ts`)

`Star Match` and `Quick Quiz Dash` were added alongside `Simon Says` under a shared registry assuming positive-only rewards, `localStorage` + `GET /v1/games/high-scores` best tracking, and an active-lock / `paused` contract when navigating away. To add another mini-game:
1. Create a React component in `frontend/src/components/games/` implementing `GameComponentProps` (`frontend/src/components/games/types.ts`) and calling `useGameResultSaver()` on completion.
2. Add a card icon in `frontend/src/components/games/GameIcons.tsx` and any `BehaviorJSON` reactions in `frontend/src/lib/sampleBehaviors.ts`.
3. Register a `GameDefinition` in `GAMES_REGISTRY` inside [`frontend/src/lib/gamesRegistry.ts`](./frontend/src/lib/gamesRegistry.ts) (`id` matching `^[a-z0-9_]{1,40}$`, `name`, `description`, `howToPlay`, `icon`, `tint`, `component`, `storageKey`, `formatBest`).
4. Add unit/component tests for the registry entry, `blockedReason`, `paused`, keyboard navigation, and `POST /v1/games/result` saving.

## Opt-In Focus Awareness & Privacy Summary

Focus Awareness is **off by default**, **zero-penalty** (never takes coins or breaks streaks), and **auto-pauses during breaks and games**:
- **Focus Cam (`FocusCameraControl`):** Runs `@mediapipe/tasks-vision` strictly in the browser on a detached `<video>` element—no canvas snapshots, recordings, or video frames ever leave the device. Only tiny text signals (`drowsy`, `phone`, `head_turned`, `away`) reach `POST /v1/focus/awareness/checkin`.
- **Screen Watch (`ScreenWatchControl`):** Works in two modes:
  - **Chrome MV3 extension** ([`extensions/reva-screen-watch/`](./extensions/reva-screen-watch/README.md)): `permissions: ["tabs"]` only (no `host_permissions`, content scripts, or storage); extracts and sends only the active tab's `hostname` (never paths, queries, titles, or screenshots) to `localhost:3000` / `127.0.0.1:3000`.
  - **Page Visibility fallback** (any browser, zero install): detects only whether REVA's tab is hidden (`tab_left`), with zero hostname data.
- **Guardian-awareness note:** Both consent dialogs and [`/privacy`](./frontend/src/app/privacy/page.tsx) remind students under 18 or on a school/family device to check with a parent, guardian, or teacher before enabling Focus Cam, Screen Watch, or the browser extension. Details: [docs/FOCUS_AWARENESS_PRIVACY.md](./docs/FOCUS_AWARENESS_PRIVACY.md).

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
| 0:45 | **2. Focus → Check-In → Break → Round 2** | **Focus** → enter topic (e.g., *Eigenvalues*) → pick a Pomodoro option (**25/5**, **45/5**, **50/10** or **90/15**) → toggle **Ambient sound** → **Start** (a full sprint takes its real length, so start one ahead of the demo). When it finishes, answer **"Did you finish [topic]?"** with *Yes, nailed it!* (*Still working on it* → **Ask REVA for help** jumps to **Study** in Study Mode; come back to **Focus** afterwards). Click **Take a 5m break with REVA** (the break follows the option: 10m after 50/10), click **Play Simon Says** (opens **Games**, where REVA coaches you beside the pads; or try **Star Match** / **Quick Quiz Dash**), then back on **Focus** click **Reset** to move on. | REVA holds `focused` eyes while brown-noise ambient focus sound plays cleanly (`Mute` stops it). Sprint Check-In persists milestones (`last_completed_goal`) or struggles (`weak_topic`). When the break ends, REVA asks *"Break's up — ready for round 2?"* and offers **Start next focus sprint**, so the break loop keeps students from doomscrolling. |
| 1:35 | **3. Dance Break & Safety Self-Correction** | On the **Study** card click **Break** → **2** min, then **End break now**. Then in the **Study** chat type *"do a disco strobe party: flash every 50ms!"* → **Send**. | When the break is over, *Gangnam Style* plays (YouTube's player, lengths and song from `GET /v1/breaks/config`) and REVA does the horse-riding hook step. In the reply's agent steps, the Tester flags the unsafe <250ms strobe draft as **failed** and the Author retries until it **passes**, then REVA plays the safe version. |
| 2:15 | **4. Reload Continuity & Proactive Quiz** | Reload the browser tab. | Previous turns hydrate automatically from `GET /v1/turns` above the **"Earlier conversation"** divider, while REVA greets Aarav proactively with a **60-second recall quiz** on `weak_topic` (`eigenvalues`) and a **Simon Says** rematch offer. |
| 2:40 | **5. Memory Page & Persistence** | Open the **Memory** page. Edit or delete one memory; optionally run `docker compose -f infra/docker-compose.yml restart` and refresh (or click **Reset All**). | Everything REVA learned (`profile`, `subject`/`weak_topic`, `goal`, `focus_stat`, `game_result`), live mood meters, and SQLite durability across container restarts. |

**If something goes wrong:** if the Tester passes the first draft, say *"every draft goes
through the Tester; this one was already safe"* and point at the PASS step. If the Tester never
approves, REVA plays a pre-validated safe fallback (badge **Safe fallback**). If the LLM is
unreachable, REVA answers with a canned line instead of failing.

## Hackathon Demo Script: Store Dress-Up & 60-Minute Streak (about 2 minutes)

**Before you go on stage**
- In `.env`, set `REVA_ALLOW_DEMO_FAST_COINS=true` so the 15-second demo sprint earns study
  minutes and coins. The mock LLM is fine for this demo.
- Start from a fresh database (`docker compose -f infra/docker-compose.yml down -v`, then
  `up --build -d`, or click **Reset All** on the **Memory** page), then seed two earlier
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
| 0:40 | **3. Try on a combo** | **Wardrobe** page → **Preview** on **Star Halo** and **Study Glasses**. | The Wardrobe's REVA wears both at once (the other REVAs keep wearing only what is bought), and the banner says **Previewing, not bought yet**. The banner totals the combo price. Nothing is spent. |
| 0:55 | **4. Preview reverts** | **Cancel preview**. Preview the combo again, open **Study**, then come back to **Wardrobe**. | Cancelling, or leaving **Wardrobe**, takes the preview off. Only purchases are saved. |
| 1:10 | **5. Buy with confirmation** | **Buy** on **Star Halo** → confirm **Buy Star Halo for 120 coins?** → **Buy**. | Coins drop by 120, REVA wears the halo and thanks the student with a celebration animation that passed the Tester. |
| 1:30 | **6. It's really saved** | Reload the browser tab. | The helmet, coins and streak come back from SQLite. |
| 1:40 | **7. Remove and free Wear** | **Remove** on the helmet, then **Wear**. | Owned items stay owned: putting the helmet back on costs nothing. Cards REVA can't afford yet say how many coins and study minutes are left. |

**If something goes wrong:** if the sprint earns 0 minutes, `REVA_ALLOW_DEMO_FAST_COINS` is
not on (restart the backend after changing `.env`). If the seed refuses, the session already
has progress: click **Reset All** on the **Memory** page first. If an agent is slow or down, REVA still answers with
a safe fallback line and the coins and streak are still saved.

## Hackathon Demo Script: Opt-In Focus Awareness & Games (about 2 minutes)

**Before you go on stage**
- Optional for extension mode: load `extensions/reva-screen-watch/` unpacked in Chrome (`chrome://extensions` → Developer mode → Load unpacked). Without it, Screen Watch runs in **Tab only** mode automatically.
- Lower `site_threshold_sec` (and/or `drowsy_threshold_sec`) to the 60-second API minimum so a check-in triggers live during the demo, and open `youtube.com` about a minute before step 2:
  ```bash
  curl -X PUT http://localhost:8000/v1/focus/awareness/settings \
    -H "Content-Type: application/json" \
    -d '{"session_id":"student_default","thresholds":{"site_threshold_sec":60,"drowsy_threshold_sec":60}}'
  ```
- Open http://localhost:3000/app/focus.

| Time | Step | Do | Say / point at |
| :--- | :--- | :--- | :--- |
| 0:00 | **1. Opt-in consent & zero-upload privacy** | Click **Turn on Focus Cam** (or **Turn on Screen Watch**). Read the consent modal and minor guardian note, then accept. | Both sensors are **off by default**, show a clear `Camera on` / `Screen watch on` indicator, and never upload video frames, full URLs, or page titles. |
| 0:30 | **2. Gentle check-in & allowlist** | Show a check-in card (e.g., `site_check` on `youtube.com` or `drowsy` from Focus Cam) and click **Studying** or **Just a break**. | Non-shaming *"Notice – Wait – Ask – Act"* phrasing, easy-out buttons, and **Edit site lists** (hostnames only; full URLs are rejected with a site-name suggestion). |
| 1:10 | **3. Quick Quiz Dash & Star Match** | Open **Games** → play **Quick Quiz Dash** (or **Star Match**), then return to **Focus**. | Games share `activityLock` with Focus sprints, auto-pause Focus Awareness while you play, and earn +5 positive-only coins (25/day cap). |

## Contributing

All work happens on feature branches (`<type>/<track>-<slug>`) and merges into `main` via Pull Request with **at least 1 peer review** and passing CI. Read [CONTRIBUTING.md](./CONTRIBUTING.md) and [docs/GIT_WORKFLOW.md](./docs/GIT_WORKFLOW.md) before your first commit.
