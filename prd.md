# Product Requirements Document (PRD): REBOT

| Field | Details |
| :--- | :--- |
| **Product Name** | **REBOT** — AI Desk Buddy, **REBOT Studio**, & **REBOT Brain** |
| **Document Status** | Draft (Pending Team Review & Approval) |
| **Version** | `v1.0` |
| **Last Updated** | 2026-12-16 |
| **Repository** | `Cosmicraft-AI-Agents-Hackathon-2026` |
| **Track Owners** | Track 1 (`agents/`), Track 2 (`backend/`), Track 3 (`frontend/`), Track 4 (`infra/`, `evals/`, `docs/`) |
| **Target Release** | Cosmicraft AI Agents Hackathon 2026 MVP |

---

## Table of Contents
1. [Executive Summary](#1-executive-summary)
2. [Problem Statement & Opportunity](#2-problem-statement--opportunity)
3. [Goals & Success Metrics](#3-goals--success-metrics)
4. [Target Users & Personas](#4-target-users--personas)
5. [Scope (In-Scope vs. Out-of-Scope)](#5-scope-in-scope-vs-out-of-scope)
6. [User Stories & Core Journeys](#6-user-stories--core-journeys)
7. [System Architecture & Data Contracts](#7-system-architecture--data-contracts)
8. [Functional Requirements](#8-functional-requirements)
9. [Non-Functional Requirements](#9-non-functional-requirements)
10. [Tech Stack & Repository Mapping](#10-tech-stack--repository-mapping)
11. [Acceptance Criteria & Edge Cases](#11-acceptance-criteria--edge-cases)
12. [Prioritization (MoSCoW & P0–P2)](#12-prioritization-moscow--p0p2)
13. [Risks, Assumptions & Open Questions](#13-risks-assumptions--open-questions)

---

## 1. Executive Summary

**REBOT** is an expressive AI desk-buddy web application built to help students **study effectively**, **stay focused**, and **enjoy energizing breaks** alongside a simulated SVG robot companion. Unlike stateless chatbots, REBOT combines two core systems:

- **REBOT Brain:** A persistent memory, evolving personality/mood, and proactive engagement layer that remembers a student's name, subjects, favorites, and past games across sessions (e.g., *"You beat me at Simon Says yesterday—want a rematch?"*).
- **REBOT Studio:** A multi-agent behavior generation and verification workspace where **Author**, **Tester**, **Memory**, **Personality**, and **Orchestrator** agents collaborate to turn plain-English prompts, mood inputs, or *"Surprise Me"* triggers into validated, hardware-portable **Behavior JSON** scripts executed in real time by an expressive SVG robot simulator.

---

## 2. Problem Statement & Opportunity

### 2.1 User Pain Points
1. **Solo Study Fatigue & Focus Drift:** Students studying alone struggle to maintain structured focus blocks and often fall into passive, unrefreshing distractions (doomscrolling) during breaks.
2. **Stateless, Lifeless AI Tools:** Standard text chatbots offer zero physical/emotional presence at the desk. Meanwhile, existing consumer companion bots rely on rigid scripts and forget users between sessions—breaking immersion and causing users (especially students and kids) to abandon them within a week.
3. **Hardware Prototyping Barrier:** Designing and safely testing expressive companion robot behaviors usually requires physical hardware, slowing iteration and risking unsafe/jarring motions or strobe-like LEDs.

### 2.2 Product Opportunity
By pairing an expressive browser-based **SVG Robot Simulator** with a **persistent memory + personality brain** and an **automated Author ↔ Tester agent loop**, REBOT delivers an engaging student companion immediately on the web while producing clean, declarative **Behavior JSON** that can later run directly on physical desk-robot hardware.

---

## 3. Goals & Success Metrics

### 3.1 Product Goals
- **G1 — Expressive Emotional Presence:** Synchronize every conversational turn, focus state, and mini-game with smooth, human-like SVG facial reactions, tilts, colors, and subtle Web Audio sounds.
- **G2 — Persistent Long-Term Bonding:** Retain user facts, preferences, study context, and game history across sessions and use them proactively.
- **G3 — Safe Autonomous Behavior Generation:** Ensure 100% of behaviors rendered on REBOT pass deterministic safety, schema, motion, and anti-flicker validation via the Tester Agent.
- **G4 — Student Utility + Delight:** Provide tangible study help, a distraction-free Focus Mode, and built-in boredom-relief mini-games.

### 3.2 Success Metrics (Hackathon & MVP Targets)
| Metric | Target | Measurement Method |
| :--- | :--- | :--- |
| **Behavior Schema Compliance** | `100%` of rendered behaviors valid | Headless `Tester Agent` pass/fallback rate |
| **Author ↔ Tester Self-Correction** | `>= 90%` recovery within `<= 3` retries | Eval suite in `evals/datasets/` |
| **End-to-End Turn Latency** | `< 4.0s` (chat text + Behavior JSON) | Backend API timing logs |
| **Memory Recall Accuracy** | `>= 95%` on key user facts (name, subject, game score) | Multi-turn & cross-reload eval tests |
| **Safety Rule Enforcement** | `0` rapid-flicker (`<250ms`) or out-of-bounds tilt (`>25°`) executions | Deterministic validator assertions |
| **Store & Streak Reaction Quality** | `100%` of purchase, coin-nudge, milestone, progress, comeback and rest-day scenarios pass (approved draft, correct facts, encouraging tone) | `store_reaction` / `streak_reaction` in `python evals/run_evals.py` |

---

## 4. Target Users & Personas

| Persona | Profile | Jobs-to-be-Done |
| :--- | :--- | :--- |
| **Student (Primary User)** | High school / college student studying at a desk | Get concise homework help, stay locked into focus sprints, and play quick, playful breaks with a buddy that remembers them. |
| **Behavior Creator (Studio User)** | Tinkerer, educator, or developer using REBOT Studio | Describe behaviors in plain English, watch agents author and test them safely, and export hardware-portable Behavior JSON. |
| **Hackathon Evaluator / Judge** | Technical judge reviewing architecture & live demo | Verify multi-agent orchestration (Author ↔ Tester feedback loop), persistent memory dashboard, and expressive simulator UX. |

---

## 5. Scope (In-Scope vs. Out-of-Scope)

### 5.1 In Scope (MVP)
- Split-screen web UI with **Simulated SVG Robot** (left) and **Chat / Studio / Memory views** (right).
- Expressive SVG robot renderer supporting eye expressions, blinking, pupil gaze, body/head tilt (`tilt_deg`), dynamic aura/accent color, idle breathing, and Web Audio API sound effects (with Mute toggle).
- Hardware-portable **Behavior JSON** specification (`trigger`, `mood_tag`, `dialogue`, `keyframes[]`).
- 5-component multi-agent backend: **Memory**, **Personality**, **Author**, **Tester**, and **Orchestrator** (bounded retry loop, `MAX_RETRIES = 3`).
- Student Desk-Buddy workflows: **Study Helper**, **Focus Mode** (Pomodoro/custom sprint timer), and **Entertainment** (*Simon Says* mini-game + *"Surprise Me"* button).
- Input & trigger modalities: **Typed Chat** (P0), **Mood Slider / Sentiment** (P1), **Proactive Memory Greeting** (P1), **Web Speech API Voice I/O** (P2).
- **Memory Dashboard** (inspect, edit, delete, reset stored memories + view REBOT mood/personality state) and **REBOT Studio Trace Panel** (live Author ↔ Tester audit log).

### 5.2 Out of Scope (Explicit Non-Goals for MVP)
- Physical microcontroller firmware deployment, USB/BLE serial streaming, or hardware assembly.
- Full cloud authentication / OAuth / multi-tenant accounts (use lightweight local `session_id` / `user_id`).
- 3D WebGL/Three.js character rendering (2D SVG provides higher charm, determinism, and speed).
- Server-side Whisper STT or paid neural voice cloning (browser Web Speech API only).
- Third-party LMS integrations (Canvas, Notion, Google Classroom).
- Arbitrary code generation/execution by agents (agents output declarative Behavior JSON only).

---

## 6. User Stories & Core Journeys

### 6.1 User Stories
| ID | Role | User Story | Priority |
| :--- | :--- | :--- | :--- |
| **US-01** | Student | As a student, I want REBOT to remember my name, study subjects, and past game scores across sessions so it feels like a genuine companion. | **P0** |
| **US-02** | Student | As a student, I want an expressive SVG robot next to chat that blinks, tilts, changes colors, and chimes in sync with replies so studying feels engaging. | **P0** |
| **US-03** | Student | As a student, I want to start a focus sprint where REBOT adopts a calm focused posture and celebrates when I finish. | **P1** |
| **US-04** | Student | As a bored student, I want REBOT to proactively invite me to a game rematch or run a *"Surprise Me"* behavior when I need a break. | **P1** |
| **US-05** | Studio User | As a Studio user, I want to request a behavior in plain English and watch the Tester Agent catch and fix unsafe animations automatically. | **P0** |
| **US-06** | Student | As a user, I want a Memory Dashboard to inspect, edit, or delete what REBOT remembers about me. | **P0** |
| **US-07** | Student | As a student, I want optional voice input/output via browser speech so I can talk to REBOT hands-free at my desk. | **P2** |

### 6.2 Key User Journeys

#### Journey 1: First Session Onboarding & Memory Capture
1. Student opens REBOT (`Memory Dashboard` is initially empty; SVG REBOT plays a gentle `curious` idle loop).
2. REBOT greets the user and asks their name and current study goal.
3. Student types: *"Hi, I'm Aarav. I'm studying Linear Algebra tonight and feeling a bit tired."*
4. **Memory Agent** extracts and persists `{ name: "Aarav", subject: "Linear Algebra" }`.
5. **Personality Agent** detects `tired` mood and selects an encouraging, gentle tone.
6. **Author Agent** outputs a supportive reply + warm encouraging `BehaviorJSON`; **Tester Agent** validates and passes it.
7. SVG REBOT tilts kindly with `happy` eyes and soft teal glow while the Memory Dashboard updates live.

#### Journey 2: Returning Session & Proactive Brain
1. Aarav returns the next day. Backend loads persisted memories (`name: "Aarav"`, `last_game: "Simon Says — Aarav won 3-2"`).
2. **Proactive Trigger** runs on session initialization: REBOT animates (`excited` eyes, upward tilt, playful `chirp`) and opens with: *"Welcome back, Aarav! You beat me at Simon Says yesterday—want a rematch before we tackle Linear Algebra?"*

#### Journey 3: Author ↔ Tester Self-Correction in REBOT Studio
1. User enters Studio prompt: *"Make REBOT throw an intense flashing disco strobe!"*
2. **Author Agent** drafts keyframes with `duration_ms: 80` and rapid high-contrast color flips.
3. **Tester Agent** runs deterministic headless checks and returns `FAIL`:
   - `RuleViolation(ANTI_FLICKER): Keyframe duration 80ms is below safe minimum 250ms.`
4. **Orchestrator** sends the exact violation back to **Author Agent** (Retry `1/3`).
5. **Author Agent** revises keyframes to `400ms–600ms` smooth transitions with safe tilts (`±18°`).
6. **Tester Agent** returns `PASS`; SVG REBOT plays the safe party animation while the **Studio Trace Panel** displays the full retry sequence.

---

## 7. System Architecture & Data Contracts

### 7.1 Multi-Agent Orchestration Flow
```text
User Input / Trigger (Chat | Mood | Surprise Me | Focus Timer | Proactive Start)
        │
        ▼
┌───────────────────┐
│   Orchestrator    │
└─────────┬─────────┘
          │ 1. Read user context
          ▼
┌───────────────────┐     2. Compute tone/mood     ┌───────────────────┐
│   Memory Agent    │ ───────────────────────────▶ │ Personality Agent │
└───────────────────┘                              └─────────┬─────────┘
          ▲                                                  │ 3. Directives + Context
          │ 6. Persist new facts                             ▼
          │                                        ┌───────────────────┐
          │                                        │   Author Agent    │ ◀──┐
          │                                        └─────────┬─────────┘    │
          │                                                  │ 4. Draft     │ Retry (max 3)
          │                                                  ▼              │ w/ specific errors
          │                                        ┌───────────────────┐    │
          │                                        │   Tester Agent    │ ───┘ (FAIL)
          │                                        └─────────┬─────────┘
          │                                                  │ 5. PASS (or Safe Fallback)
          └──────────────────────────────────────────────────┴──▶ Stream to Frontend SVG Simulator
```

### 7.2 Hardware-Portable Behavior JSON Contract
```json
{
  "behavior_id": "beh_rematch_01",
  "name": "playful_rematch_invite",
  "version": "1.0",
  "trigger": {
    "type": "proactive_memory",
    "condition": "returning_session"
  },
  "mood_tag": "excited",
  "dialogue": "You beat me at Simon Says yesterday, Aarav—ready for a rematch?",
  "keyframes": [
    {
      "eyes": "curious",
      "tilt_deg": -10,
      "color": "#38BDF8",
      "sound": "chirp",
      "duration_ms": 450
    },
    {
      "eyes": "excited",
      "tilt_deg": 12,
      "color": "#F59E0B",
      "sound": "fanfare",
      "duration_ms": 750
    },
    {
      "eyes": "happy",
      "tilt_deg": 0,
      "color": "#34D399",
      "sound": "none",
      "duration_ms": 500
    }
  ]
}
```

- **Eye Presets:** `neutral`, `happy`, `curious`, `focused`, `sleepy`, `excited`, `sad`, `wink`, `thinking`, `dizzy`
- **Sound Presets:** `none`, `chime`, `chirp`, `boop`, `fanfare`, `sigh`, `alert`
- **Trigger Types:** `user_chat`, `mood_change`, `time_of_day`, `focus_timer`, `proactive_memory`, `surprise_me`, `manual_studio`

---

## 8. Functional Requirements

### 8.1 Simulated SVG Robot & Client Playback
| ID | Requirement | Specification |
| :--- | :--- | :--- |
| **FR-01** | **Split-Pane Layout** | Render Simulated REBOT on the left pane and Chat / Studio / Memory tabs on the right pane on desktop; stack vertically on mobile/narrow screens. |
| **FR-02** | **Expressive SVG Robot** | Render vector face/head/body with articulated eyes (10 presets), automatic natural blinking, subtle pupil tracking, smooth rotation (`tilt_deg`), dynamic glow/accent color, and idle breathing. |
| **FR-03** | **Deterministic Keyframe Engine** | Execute `keyframes[]` sequentially according to `duration_ms` with smooth CSS/SVG interpolation and return cleanly to idle posture when complete. |
| **FR-04** | **Web Audio Sound Synth** | Synthesize non-intrusive preset tones (`chime`, `chirp`, `boop`, `fanfare`, `sigh`, `alert`) via browser Web Audio API with an always-accessible Mute/Unmute toggle. |

### 8.2 Multi-Agent Pipeline & Validation
| ID | Requirement | Specification |
| :--- | :--- | :--- |
| **FR-05** | **Memory Agent** | Retrieve top relevant memories before generation; extract and upsert structured facts (`name`, `subject`, `preference`, `game_result`, `study_streak`) after each interaction. |
| **FR-06** | **Personality Agent** | Maintain REBOT's consistent character traits (warm, curious, encouraging study buddy) and evolve REBOT's internal mood/energy state based on user mood and time of day. |
| **FR-07** | **Author Agent** | Generate conversational `dialogue` and a conforming `BehaviorJSON` from user chat, study queries, Studio prompts, or *"Surprise Me"* requests. |
| **FR-08** | **Tester Agent (Headless Validator)** | Run deterministic checks on every draft `BehaviorJSON`: **(a)** valid Pydantic schema/enums, **(b)** keyframe duration `250ms–5000ms` & total `400ms–15000ms` (`1–12` keyframes), **(c)** anti-flicker (`>=250ms` between color/eye changes), **(d)** tilt bounds `[-25°, +25°]` & step delta `<=30°`, **(e)** max `3` sound triggers per behavior. |
| **FR-09** | **Orchestrator Retry Loop** | Route `Tester` failure reasons back to `Author` up to `MAX_RETRIES = 3`; emit a pre-validated safe fallback behavior if all retries fail. |

### 8.3 Student Desk-Buddy & Input Modalities
| ID | Requirement | Specification |
| :--- | :--- | :--- |
| **FR-10** | **Typed Chat & Study Helper** | Support multi-turn chat for concept explanations, quick quiz check-ins, and study encouragement with synchronized SVG reactions. |
| **FR-11** | **Focus Mode Timer** | Provide start/pause/reset focus timer (presets: 25m Pomodoro, 5m break, plus 15s/1m quick-demo mode). REBOT holds `focused` eyes during work blocks and triggers a celebration behavior on completion. |
| **FR-12** | **Entertainment & Simon Says** | Provide an interactive *Simon Says* mini-game driven by REBOT's SVG eyes, colors, and sounds; record win/loss outcomes to Memory. |
| **FR-13** | **Mood Input & Sentiment** | Allow explicit mood selection (slider or mood pills: *Focused*, *Bored*, *Tired*, *Happy*, *Stressed*) plus automatic sentiment tagging from chat text. |
| **FR-14** | **"Surprise Me" Trigger** | Single-click action prompting the agent team to invent a creative micro-activity, fun fact, riddle, or playful animation tailored to user memory. |
| **FR-15** | **Proactive Session Greeting** | On app load for returning users, query Memory Agent to generate a personalized proactive opener referencing past games or study goals. |
| **FR-16** | **Voice I/O (Web Speech API)** | Optional mic button (`SpeechRecognition`) to dictate messages and optional TTS toggle (`SpeechSynthesis`) synchronized with REBOT speaking state. |

### 8.4 Dashboards & Studio Observability
| ID | Requirement | Specification |
| :--- | :--- | :--- |
| **FR-17** | **Memory Dashboard** | Display stored facts, preferences, study topics, game history, and REBOT's current personality/mood meters; support deleting, editing, or clearing memories. |
| **FR-18** | **REBOT Studio Trace & JSON Inspector** | Display per-turn agent execution trace (Memory Read → Personality → Author Draft → Tester Pass/Fail + Retry feedback) and allow viewing/copying raw `BehaviorJSON`. |

---

## 9. Non-Functional Requirements

| Category | Requirement |
| :--- | :--- |
| **Performance & Latency** | Chat + validated Behavior JSON response should complete within `< 4s` (target `< 2.5s` with streaming status updates via SSE); SVG animations must render smoothly at `60fps`. |
| **Safety & Accessibility** | Strict anti-flicker guard (`>= 250ms` per keyframe) to protect photosensitive users; full keyboard navigation for chat, mood pills, and Simon Says controls; high-contrast readable UI. |
| **Privacy & Transparency** | All user memories are stored locally in the app database (no third-party analytics); users can inspect, edit, and wipe all stored memories in one click from the Memory Dashboard. |
| **Modularity & Decoupling** | `agents/` must remain pure Python with zero FastAPI/React dependencies so `evals/` can benchmark agents headlessly. |
| **Hardware Portability** | Behavior JSON must contain zero browser-specific CSS/DOM instructions—only abstract hardware-mappable primitives (`eyes`, `tilt_deg`, `color`, `sound`, `duration_ms`). |

---

## 10. Tech Stack & Repository Mapping

Aligned with the existing structure in `Cosmicraft-AI-Agents-Hackathon-2026`:

| Layer | Repo Path | Technology Choices | Notes |
| :--- | :--- | :--- | :--- |
| **Frontend & Simulator** | `frontend/` | **Next.js (App Router), React, TypeScript, Tailwind CSS**, Custom **SVG Renderer + Keyframe Player**, **Web Audio API**, **Web Speech API**, **SSE (`EventSource`)** | Zero external game/3D engine overhead; works across modern desktop/mobile browsers. |
| **Backend & Persistence** | `backend/` | **Python 3.11+, FastAPI, Uvicorn, Pydantic v2**, **SQLite** (`sqlite3` / `aiosqlite`), **SSE Streaming** | Zero-setup persistent storage across restarts; easy upgrade path to PostgreSQL. |
| **AI Agents & Validator** | `agents/` | **Python 3.11+, Pydantic v2**, Configurable LLM SDK (**Google Gemini / OpenAI / Anthropic** via `.env`), **Pure-Python Orchestrator**, **Headless Behavior Validator** | Decoupled from HTTP; deterministic Tester rules prevent LLM validation drift. |
| **Evals & Testing** | `evals/`, `backend/tests/` | **Pytest, httpx, Ruff**, JSONL evaluation datasets (`evals/datasets/`) | Verifies schema compliance, retry recovery, and memory recall on every PR. |
| **Infrastructure** | `infra/`, `.github/` | **Docker, Docker Compose, GitHub Actions CI, Makefile, pre-commit** | Reproducible local spin-up and automated lint/test checks. |

---

## 11. Acceptance Criteria & Edge Cases

### 11.1 Acceptance Criteria (Definition of Done)
- [ ] **AC-1:** Sending any chat message produces a contextual reply and animates SVG REBOT with a `Tester`-approved `BehaviorJSON`.
- [ ] **AC-2:** Submitting a prompt designed to violate safety rules (e.g., rapid strobe / extreme tilt) triggers a visible `Tester` failure, at least one `Author` retry in the Studio Trace Panel, and a compliant final animation.
- [ ] **AC-3:** User name, study subject, and *Simon Says* score persist in SQLite across browser refresh and server restart, appear in the Memory Dashboard, and drive a proactive greeting on next visit.
- [ ] **AC-4:** Focus Mode transitions REBOT into `focused` state and triggers a completion reaction when the timer ends.
- [ ] **AC-5:** Users can delete individual memories or reset all memories and immediately verify empty-state behavior.

### 11.2 Edge Cases & Fallback Matrix
| Edge Case / Failure Mode | Required Fallback Behavior |
| :--- | :--- |
| **Tester rejects all 3 Author retries** | Stop retrying; emit a pre-validated **Safe Fallback Behavior** (`happy`/`neutral`, `0°` tilt, `#60A5FA`, `none` sound) alongside the text reply and flag `validation_status: "fallback"` in trace. |
| **Web Speech API unsupported or mic denied** | Disable/hide mic button gracefully with an informative tooltip; never block typed chat or core flows. |
| **Web Audio API blocked by browser autoplay policy** | Unlock `AudioContext` on first user interaction; if blocked or muted, run visual SVG keyframes silently with zero uncaught errors. |
| **LLM timeout, rate limit, or missing API key** | Return HTTP 200 graceful fallback payload with a friendly offline message + safe idle `BehaviorJSON` (no raw 500 crash in UI). |
| **Empty memory state (new user / reset)** | Memory Dashboard shows helpful empty-state prompt; REBOT runs first-time onboarding greeting. |
| **Rapid consecutive user messages** | Interrupt or cleanly transition active SVG playback to the newest validated behavior without overlapping audio artifacts. |

---

## 12. Prioritization (MoSCoW & P0–P2)

| Priority | MoSCoW | Capability | Justification |
| :--- | :--- | :--- | :--- |
| **P0** | **Must Have** | Expressive SVG REBOT renderer + deterministic Keyframe Player | Core visual differentiator over plain text chatbots. |
| **P0** | **Must Have** | Hardware-portable `BehaviorJSON` schema + deterministic Tester Agent | Core architectural pillar and safety guarantee. |
| **P0** | **Must Have** | Multi-Agent Orchestrator (`Memory` + `Personality` + `Author` ↔ `Tester`) | Core AI agent engineering deliverable. |
| **P0** | **Must Have** | Split-pane Typed Chat + SQLite Memory + Memory Dashboard | Delivers persistent "REBOT Brain" end-to-end. |
| **P1** | **Should Have** | Proactive Session Greeting & *"Surprise Me"* button | High-impact live demo moments showing memory + creativity. |
| **P1** | **Should Have** | Web Audio API sound effects (with Mute) + Mood Selector / Sentiment | Elevates companion warmth and multi-modal expressiveness. |
| **P1** | **Should Have** | Focus Timer Mode + *Simon Says* mini-game | Proves student productivity + boredom-relief value. |
| **P1** | **Should Have** | Live REBOT Studio Agent Trace Panel + JSON Inspector | Makes multi-agent retries and verification visible to judges. |
| **P2** | **Could Have** | Browser Web Speech API (Voice STT input & TTS output) | Nice hands-free polish; safe to defer if browser support varies. |
| **P2** | **Could Have** | Saved Custom Behavior Library / JSON Export file download | Helpful creator workflow enhancement if ahead of schedule. |
| **Out** | **Won't Have** | Physical robot hardware flashing, OAuth, 3D WebGL, server-side STT | Deferred post-hackathon to protect MVP reliability. |

---

## 13. Risks, Assumptions & Open Questions

### 13.1 Risks & Mitigations
| Risk | Impact | Mitigation |
| :--- | :--- | :--- |
| **LLM latency slows multi-agent retries** | High (sluggish UX) | Keep `Tester` 100% deterministic (zero LLM call); use fast structured-output models for `Author` and stream agent progress via SSE. |
| **Inconsistent JSON from LLM `Author`** | Medium | Enforce Pydantic/JSON-schema structured outputs and validate strictly in `Tester` with clear correction prompts. |
| **Merge conflicts across 4 hackathon tracks** | Medium | Lock `BehaviorJSON` and API payloads early in `docs/API_CONTRACTS.md`; enforce small PRs per `TEAM.md`. |

### 13.2 Assumptions
- Users run the web app in a modern Chromium/Firefox/Safari browser with SVG and Web Audio support.
- At least one LLM provider key (`GOOGLE_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY`) is configured in `.env` during live usage/demos.

### 13.3 Open Questions for Team Sign-Off
1. Which primary LLM provider/model from `.env.example` should be the default for `Author` vs. `Memory` extraction?
2. Should *REBOT Studio* (prompt + trace inspector) live as a toggleable mode/tab inside the main split UI or as a dedicated `/studio` route?
3. What short demo durations should Focus Mode include alongside `25m` (e.g., `15s` / `1m` for live hackathon pitching)?
