<div align="center">

# 🤖 REBOT: the study buddy that sits on your desk

**Remembers your exam. Sits with you for 60 minutes a day. Notices when you drift, and asks kindly.**

*Team Cosmicraft · AI Agents Hackathon 2026*

[![CI](https://github.com/nidhijain1706/Cosmicraft-AI-Agents-Hackathon-2026/actions/workflows/ci.yml/badge.svg)](https://github.com/nidhijain1706/Cosmicraft-AI-Agents-Hackathon-2026/actions/workflows/ci.yml) ![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs) ![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black) ![FastAPI](https://img.shields.io/badge/FastAPI-Python%203.11-009688?logo=fastapi&logoColor=white) ![Gemini](https://img.shields.io/badge/Gemini-2.5%20Flash-4285F4?logo=googlegemini&logoColor=white) ![MediaPipe](https://img.shields.io/badge/MediaPipe-on--device-0097A7?logo=google&logoColor=white) ![three.js](https://img.shields.io/badge/three.js-3D-000000?logo=threedotjs)

<img src="docs/media/landing-scroll.gif" alt="Scrolling through REBOT's landing page: a 3D isometric desk that changes scene as you scroll, from the hero desk to a notebook showing what REBOT remembers about the student, a focus timer and Simon Says pads, and REBOT trying on a beanie in the wardrobe" width="880">

<sub>The landing page: one 3D desk that changes scene as you scroll. Every object on it is a link, and the notebook shows the student's own facts from the backend.</sub>

</div>

---

## 📚 Contents

- [The problem](#-the-problem)
- [Our solution](#-our-solution)
- [Spotlight: Focus Mode, Focus Cam, Screen Watch and Streaks](#-spotlight-focus-mode-focus-cam-screen-watch-and-daily-streaks)
- [Everything else REBOT does](#-everything-else-rebot-does)
- [How it's built](#-how-its-built)
- [Built with AI: Google AI Pro (Antigravity) and Claude (Opus)](#-built-with-ai-google-ai-pro-antigravity-and-claude-opus)
- [Quick start](#-quick-start)
- [Repository layout and team](#-repository-layout-and-team)

---

## 😩 The problem

Studying alone is hard, and most study tools don't help with the hard part.

| What students struggle with | Why today's tools fall short |
| :--- | :--- |
| 📱 **Drifting off:** "one quick check" of the phone or another tab turns into 40 minutes | Blockers are all-or-nothing, and nobody notices *when* you drift |
| 😴 **Losing energy:** dozing at the desk, staring at a page without reading | A timer keeps counting whether you're there or not |
| 🧠 **Starting from zero every time:** re-explaining your subject, exam and weak spots | Chatbots forget you when the tab closes |
| 🔁 **No reason to come back tomorrow:** motivation fades after day 2 | Progress is invisible, so there's no habit to keep |
| 🙈 **Feeling watched or judged:** camera "proctoring" feels like surveillance | Monitoring tools upload video and punish students |

## 💡 Our solution

**REBOT** is an AI study companion with a face: a small robot who lives on your desk, remembers you, and studies *with* you.

| | Pillar | What it means for the student |
| :---: | :--- | :--- |
| ⏱️ | **Focus Mode** | Pomodoro sprints with REBOT beside you, holding focused eyes, and gentle check-ins when you need one |
| 📷 | **Focus Cam** *(opt-in)* | Notices when you're away, sleepy, turned away or on your phone, **entirely on your device** |
| 🖥️ | **Screen Watch** *(opt-in)* | Notices when a distracting site or another tab has held you too long, and only ever sees site names |
| 🔥 | **Daily Streaks** | 60 minutes a day keeps the streak. Milestones, freezes and a weekly rest day make it a habit, not a punishment |
| 🧠 | **Memory** | Your name, subject, exam date, weak topics and preferences carry across sessions, and you can see and edit all of it |
| 🎮 | **Breaks and rewards** | Simon Says, Star Match and Quick Quiz Dash on breaks; coins buy outfits for REBOT in the Wardrobe |

The rule behind every feature: **REBOT never punishes.** Nothing takes away coins, breaks a streak or shames you. Every check-in asks warmly and has an easy way out.

---

## ⭐ Spotlight: Focus Mode, Focus Cam, Screen Watch and Daily Streaks

<div align="center">
<img src="docs/media/focus-mode.gif" alt="The Focus page: the student starts a 25-minute sprint on Eigenvalues, turns on Focus Cam and reads its privacy consent, turns on Screen Watch, scrolls to the Daily Streak card showing a 2-day streak and 59 of 60 minutes today, and then REBOT checks in gently with I'm fine, Short rest, Not now and That's not right buttons" width="880">

<sub>A real run, with a test camera that shows no face. Focus Cam notices nobody is at the desk and REBOT checks in after a minute. The wait is sped up in the GIF.</sub>
</div>

### ⏱️ Focus Mode: a study partner, not just a timer
- **Pick a sprint:** 25/5 Pomodoro, 45/5 Deep work, 50/10 Long or 90/15 Flow, with an optional topic ("Eigenvalues") and brown-noise ambient sound.
- **REBOT focuses with you:** her eyes switch to *focused* while the timer runs, and she celebrates when you finish.
- **A check-in at the end:** "Did you finish Eigenvalues?" *Yes* is saved as progress; *Still working on it* saves it as a weak topic and offers **Ask REBOT for help**, which opens Study Mode.
- **Breaks that pull you back:** a break offers Simon Says. When it ends, REBOT asks *"ready for round 2?"* so a break doesn't turn into doomscrolling.
- **Every completed sprint pays +20 coins** per 25 minutes of real study.

### 📷 Focus Cam: notices, never records
Runs Google's **MediaPipe** (Face Landmarker and Object Detector) **inside the browser**, a few times a second. It looks for five things:

| Signal | How it's detected | REBOT checks in after |
| :--- | :--- | :---: |
| 🚶 Away from the desk | no face in view | 1 minute |
| 😴 Sleepy / eyes closed | eye aspect ratio and blink blendshapes, plus a drooping head | 1 minute |
| ↩️ Head turned away | nose position off the centre of the face | 1 minute |
| 📱 Phone in use | a "cell phone" detection **while** the head is down | 1 minute |
| 🥱 Yawning | jaw held wide open for over a second | 3 yawns in 10 minutes |

- **Fair and forgiving:**
  - a signal must hold for 80% of its window, so blinks and glare don't count;
  - looking down at paper is ignored for the first 2 minutes;
  - a dozing face the tracker briefly loses still counts as asleep, so naps are caught.
- **Spaced out:** at least **5 minutes between check-ins**. If you're still on your phone, REBOT asks again 5 minutes later, never sooner.
- **Easy outs:** **I'm fine**, **Short rest**, **Not now**, and **That's not right**, which apologises and saves a hint so REBOT learns (for example "often reads with head down").

> 🔒 **Your video never leaves your device.** No frames, snapshots or recordings are stored or uploaded; only a tiny text signal like `"drowsy"` is sent. It's **off by default**, needs a plain-language consent, shows a **"Camera on"** light, pauses itself during breaks and games, and turns off in one click. The models only download after you say yes.

### 🖥️ Screen Watch: knows site names, nothing more
Two ways to run it:
- **Tab only** (any browser, nothing to install): REBOT only knows when *her* tab is hidden. She checks in if you've been away from it for about 3 minutes.
- **Chrome extension** ([`extensions/rebot-screen-watch`](./extensions/rebot-screen-watch/README.md)): sends only the active tab's **site name** (like `youtube.com`), so REBOT can tell study sites from distractions. It never sends pages, titles, search queries or screenshots.
- **Your own site lists:** mark sites as study or distraction. Full URLs are rejected, with a suggestion to use just the site name.

### 🔥 Daily Streaks: a habit you want to keep
- **60 minutes a day** completes the day. Minutes add up across all your sprints in your own time zone.
- **Milestones** at Day 3, 7, 12, 21, 30, 50 and 100 pay **+50 to +2,500 bonus coins** with confetti. Day 7 also gives a **Streak Freeze**.
- **Built to forgive:** a **weekly rest day** and freezes protect your streak, and coming back after a break pays a **+15 comeback bonus**.
- **Always visible:** the streak, today's minutes and the next milestone show on Today, Focus, Study and the landing desk's calendar. Clicking that calendar on the landing page takes you straight to the Daily Streak card.

---

## 🧩 Everything else REBOT does

<table>
<tr>
<td width="50%"><img src="docs/media/today.png" alt="Today page: Linear Algebra, exam on Friday, 59 of 60 minutes, Start a 25-minute sprint, 2-day streak, and REBOT in a yellow outfit"></td>
<td width="50%"><img src="docs/media/study.png" alt="Study page: REBOT welcomes Maya back, mentions her Simon Says score, offers a 60-second recall quiz on Eigenvalues and notes the Friday exam and the streak"></td>
</tr>
<tr>
<td><b>Today:</b> your goal for the day, your subject and exam, and what's up next.</td>
<td><b>Study:</b> a tutor that remembers you. Study Mode explains step by step and ends with a check-in question. Voice in and out, "Quiz me", "Hype me" and dance breaks.</td>
</tr>
<tr>
<td><img src="docs/media/wardrobe.png" alt="Wardrobe page: a turnable 3D REBOT with the store of themes, headwear, outfits, accessories, body colors and world items"></td>
<td>
<b>Wardrobe:</b> 57 items in 7 slots (head, face, back, body, hand, colour, world), a Paint Studio, free previews of whole outfits before buying, and a 3D REBOT you can turn round.<br><br>
<b>Games:</b> Simon Says played on REBOT's own face, Star Match (memory) and Quick Quiz Dash. +5 coins each, up to 25 a day.<br><br>
<b>Memory:</b> every fact REBOT keeps about you, grouped and editable, with REBOT's live mood. Delete anything, or reset everything.
</td>
</tr>
</table>

---

## 🔧 How it's built

```mermaid
flowchart LR
  subgraph Browser["🖥️ Browser (Next.js 16 · React 19)"]
    UI["Pages: Today · Study · Focus · Games · Wardrobe · Memory<br/>3D landing desk (three.js + GSAP)"]
    CAM["Focus Cam<br/>MediaPipe, on-device"]
    ENG["Check-in engine<br/>windows · cooldowns · grace"]
    CAM -- "text signals only" --> ENG
    ENG --> UI
  end
  EXT["Chrome extension<br/>site names only"] -. hostname .-> ENG
  UI -- "REST + streaming" --> API
  subgraph Server["⚙️ Backend (FastAPI · Python 3.11)"]
    API["API routers<br/>chat · memory · focus · streaks · store · games · desk"]
    AG["Agent pipeline<br/>Memory → Personality → Author → Tester"]
    DB[("SQLite<br/>memories · sprints · streaks · coins · wardrobe")]
    API --> AG
    API --> DB
  end
  AG -- "prompts" --> LLM["LLM provider<br/>Gemini 2.5 Flash<br/>OpenAI · Anthropic · offline mock"]
```

### The agent pipeline
Every chat reply goes through four agents, and REBOT's reactions to sprints, check-ins, purchases and streak milestones go through the same Author → Tester check:
1. **Memory agent:** pulls out facts worth keeping (subject, exam date, weak topic, preferences) and saves them.
2. **Personality agent:** sets REBOT's mood and tone from what she knows and what just happened.
3. **Author agent:** writes the reply *and* REBOT's animation as structured `BehaviorJSON` (eyes, colours, moves, sounds).
4. **Tester agent:** checks the draft against a schema and **eye-safety rules**, for example no flashing faster than 250 ms. Unsafe drafts go back to the Author until they pass; if they never do, REBOT plays a pre-checked safe animation.

### Tech stack

| Layer | Technology |
| :--- | :--- |
| Frontend | Next.js 16, React 19 (React Compiler), Tailwind CSS 4, three.js with react-three-fiber, GSAP ScrollTrigger |
| On-device vision | `@mediapipe/tasks-vision`: Face Landmarker and EfficientDet-Lite0 Object Detector (WASM / WebGL) |
| Backend | FastAPI, Pydantic v2, SQLite |
| AI | Google **Gemini 2.5 Flash** (set in `.env.example`); OpenAI and Anthropic supported; an offline mock for keyless development and tests |
| Browser extension | Chrome Manifest V3, `tabs` permission only |
| Quality | pytest, Vitest with happy-dom, ruff, ESLint, TypeScript, agent eval suite, GitHub Actions CI |
| Deployment | Docker Compose (frontend and backend, with a persistent SQLite volume) |

### Privacy by design
- Camera frames are processed in browser memory and thrown away. Only text signals cross the network.
- Screen Watch sends site names, never full URLs, page titles or screenshots.
- Both features are off by default, need consent, always show an "on" light and turn off in one click.
- The consent dialogs and the [privacy page](./frontend/src/app/privacy/page.tsx) ask students under 18 to check with a parent, guardian or teacher first.
- Full details: [docs/FOCUS_AWARENESS_PRIVACY.md](./docs/FOCUS_AWARENESS_PRIVACY.md).

### Quality
- **About 1,050 automated tests:** 300 backend (pytest) and 748 frontend (Vitest).
- An **agent eval suite** with datasets for memory extraction, animation safety, reward reactions and focus check-ins.
- **CI runs on every pull request:** lint, format, types, tests, evals and a production build.
- Every change goes through a reviewed pull request; see [CONTRIBUTING.md](./CONTRIBUTING.md).

More detail: [Architecture](./docs/ARCHITECTURE.md) · [API contracts](./docs/API_CONTRACTS.md) · [Demo scripts](./docs/DEMO_SCRIPTS.md)

---

## 🤝 Built with AI: Google AI Pro (Antigravity) and Claude (Opus)

We built REBOT as a four-person team working alongside AI coding assistants:

- **Google AI Pro, with the Antigravity agentic IDE:** used for building features, prototyping UI and working across the codebase from the editor.
- **Claude (Opus), via Claude Code:** used for implementing and reviewing changes, finding bugs, writing tests, testing the app end to end in a real browser, and polishing documentation (including this README and its GIFs).

Every AI-assisted change went through the same process as ours: a pull request, the full test suite, CI and a human review before merging. Inside the app, REBOT's own replies come from **Google Gemini 2.5 Flash**, the provider set in `.env.example`.

---

## 🚀 Quick start

### Option A: Docker (one command)
```bash
# Optional: cp .env.example .env, then set LLM_PROVIDER and its API key (or LLM_PROVIDER=mock).
# With no .env, REBOT uses the offline mock LLM.
docker compose -f infra/docker-compose.yml up --build
```
Open http://localhost:3000 (the API is on http://localhost:8000). Memories are stored in SQLite on the
`rebot_data` volume and survive restarts; `docker compose -f infra/docker-compose.yml down -v`
erases them. Details: [infra/README.md](./infra/README.md).

### Option B: Local dev servers

**1. Configure the environment**
```bash
cp .env.example .env
# Fill in your LLM / API keys locally (never commit .env)
# For offline work without keys, set LLM_PROVIDER=mock
```

**2. Backend and agents (Python 3.11+)**
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"
uvicorn app.main:app --reload --port 8000
```

**3. Frontend (Node.js 20+)**
```bash
cd frontend
npm install
npm run dev
```

**4. Run the checks**
```bash
source backend/.venv/bin/activate   # make uses the active Python environment
(cd frontend && npm ci)             # once, for the frontend half
make check                          # ruff lint + format, pytest, evals, eslint, tsc, vitest
```
`make check-python` and `make check-frontend` run each half alone; `make evals` runs only the
agent eval suite (offline mock LLM, no report files written). CI also runs `npm run build`.

### Pages

| Page | URL | What's there |
| :--- | :--- | :--- |
| Landing | `/` | 3D scrolling desk with your own facts; every object opens its page |
| Today | `/app` | Daily goal, subject and exam, up next |
| Study | `/app/study` | Chat with memory, Study Mode, voice, quizzes, breaks |
| Focus | `/app/focus` | Sprint timer, Focus Cam, Screen Watch, Daily Streak |
| Games | `/app/games` | Simon Says, Star Match, Quick Quiz Dash |
| Wardrobe | `/app/wardrobe` | Store, Paint Studio, turnable 3D REBOT |
| Memory | `/app/memory` | Everything REBOT remembers, editable |
| Privacy | `/privacy` | What Focus Cam and Screen Watch can and can't see |

Want to show REBOT live? Step-by-step scripts are in [docs/DEMO_SCRIPTS.md](./docs/DEMO_SCRIPTS.md).

---

## 📁 Repository layout and team

```text
Cosmicraft-AI-Agents-Hackathon-2026/
├── agents/       # Agent pipeline (Memory, Personality, Author, Tester), prompts, LLM client
├── backend/      # FastAPI service, SQLite repositories, schemas and tests
├── frontend/     # Next.js app, 3D landing desk, Focus Cam, games, wardrobe
├── extensions/   # REBOT Screen Watch Chrome extension (MV3)
├── evals/        # Agent eval datasets and scoring
├── infra/        # Docker Compose
└── docs/         # Architecture, API contracts, privacy decisions, demo scripts, media
```

| Track | Scope | Directory |
| :--- | :--- | :--- |
| **1. AI Agents** | Agent orchestration, prompts, tools, memory | `agents/` |
| **2. Backend & API** | FastAPI server, schemas, streaming | `backend/` |
| **3. Frontend & UI** | Next.js app, state, 3D, streaming UI | `frontend/` |
| **4. Infra, Evals & Docs** | Docker, CI, evals, API contracts, docs | `infra/`, `evals/`, `docs/`, `.github/` |

Team members and cadence: [TEAM.md](./TEAM.md). All work happens on feature branches and merges into `main` through a pull request with at least one review and passing CI; read [CONTRIBUTING.md](./CONTRIBUTING.md) and [docs/GIT_WORKFLOW.md](./docs/GIT_WORKFLOW.md) before your first commit. Security: [SECURITY.md](./SECURITY.md).

<div align="center">

**Made with ☕ and a lot of 25-minute sprints by Team Cosmicraft**

</div>
