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

## Store Dress-Up & 60-Minute Streak Rewards

Students earn coins by finishing Focus sprints, keep a daily streak by studying 60 minutes a
day, and spend coins on items REBOT wears. The rules live in one place on the backend
(`backend/app/economy_config.py`); the frontend only displays what the API returns.

```text
Focus sprint ──POST /v1/focus/complete──▶ activities_repo ──▶ streaks_repo (minutes, streak, milestones)
                                               │                    │
                                               ▼                    ▼
                                       wallet coins (SQLite)   reward_summary ──▶ run_streak_reaction
Wardrobe page ──POST /v1/store/buy|equip──▶ store_repo ──▶ wallet + wardrobe ──▶ run_store_reaction
              └──POST /v1/store/unequip──▶ store_repo (wardrobe only)                    │
                                           Author ──▶ Tester (up to 3 retries, safe fallback) ◀┘
```

Endpoints: `GET /v1/store/catalog`, `GET /v1/store/state`, `POST /v1/store/{buy,equip,unequip,react}`,
`GET /v1/streaks`, `POST /v1/streaks/rest-day`, and the `reward_summary` field of
`POST /v1/focus/complete`. Request and response shapes: [API_CONTRACTS.md §7–§9](./API_CONTRACTS.md#7-rebot-store-wardrobe--coin-economy).

### Economy configuration

| Setting | Default | Override (`.env`) | Rule |
| :--- | :--- | :--- | :--- |
| Daily goal | 60 minutes | `REBOT_DAILY_GOAL_MINUTES` | Minutes from every completed sprint on the same local day add up. |
| Focus coins | +20 per 25 minutes | `REBOT_COINS_PER_25M` | Paid on whole credited minutes. Credited time is the real elapsed time, capped at the scheduled length (5-second grace). Cancelled sprints earn nothing. |
| Demo fast coins | off | `REBOT_ALLOW_DEMO_FAST_COINS=true` | Credits a finished sprint's scheduled length without waiting for it, so the demo seed script can log earlier study days through the API. Live demos only. |
| Local-date guard | ±2 days | `REBOT_MAX_LOCAL_DATE_SKEW_DAYS` (`off` disables) | Rejects a client `local_date` too far from the server's UTC date. |
| Comeback bonus | +15 coins | — | Once per broken streak, on the first goal day after the break. |
| Weekly rest day | 1 per 7 days | — | `POST /v1/streaks/rest-day`; a second claim within 7 days returns `409`. |
| Store catalog | 11 items, 40–600 coins | — | One item per slot is worn at a time; owned items stay owned. |

One-time streak milestones (stored in `claimed_milestones`, so breaking and re-reaching a
streak never pays twice):

| Day | 3 | 7 | 12 | 21 | 30 | 50 | 100 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Bonus coins | +50 | +120 and +1 Streak Freeze | +200 | +350 | +600 | +1000 | +2500 |

### Streak engine (`backend/app/repositories/streaks_repo.py`)

1. **Local midnight.** The browser sends `local_date` and `timezone_offset_min` with every
   Focus completion, streak read, and rest-day claim, so an 11:50 PM sprint counts for the
   student's own day, not the server's UTC day. A late sprint carrying an earlier date never
   rewinds today's minutes.
2. **One-hour threshold.** When today's minutes reach the daily goal, the day completes once.
   More sprints that day still earn coins but do not grow the streak again.
3. **Continuity.** A goal day right after the last goal day adds 1. For missed days in
   between, a weekly rest day covers one missed day and each Streak Freeze covers one more
   (freezes are used automatically). If any missed day stays uncovered, the streak restarts
   at Day 1 and pays the comeback bonus.
4. **Milestones** pay once each, the moment the streak reaches that day.
5. Every update runs in one SQLite transaction, so coins, minutes and the streak can't
   drift apart.

Each completion's `reward_summary` is turned into one REBOT reaction (`milestone_reached`,
`streak_comeback`, `goal_completed` or `daily_progress`) by `run_streak_reaction`; claiming
a rest day uses `rest_day`. The Focus tab shows the result as the
"X of 60 minutes today" bar, a coins line, and a confetti celebration for completed goals,
milestones and comebacks (left out when the OS asks for reduced motion).

### Store dress-up (`frontend/src/components/RebotRobot.tsx`)

- **Shared coordinate box.** REBOT and every wearable draw inside
  `VIEW_BOX = "-28 0 456 460"`. The character spans x 0–400; the 28-unit side padding keeps
  helmets and ears in view at full ±25° head tilt. Overlays sit inside the same `.head` or
  `.body` group as REBOT, so they tilt and breathe with REBOT.
- **Slot layering, bottom to top:** `world` backdrop → aura → `back` (behind the body) →
  body shell, tinted by `color` → `body` outfit → head and hair → `face` (glasses, visors) →
  `head` (helmets, on top).
- **Preview vs wardrobe.** *Preview* is frontend-only state: try on several items in
  different slots at once and REBOT's stage shows a "Previewing, not bought yet" badge.
  **Cancel preview**, or leaving the Wardrobe page, drops it with no API call. The *wardrobe*
  (`owned_items`, `equipped_items`) is stored in SQLite and comes back on reload. Buying
  wears the item; **Remove** takes it off; **Wear** puts an owned item back on for free.
- **Reactions.** Buy and Wear return a Tester-validated REBOT reaction
  (`run_store_reaction`: `purchase` or `equip`) that REBOT plays and says. A card the
  student can't afford shows "Need N more coins" and how many study minutes that is,
  computed in the browser. `POST /v1/store/react` with `too_expensive_nudge` asks the agents
  for the same encouragement as a REBOT reaction; it changes no coins or items, and the web
  app does not call it yet.

### How these are evaluated

`python evals/run_evals.py` scores `run_store_reaction` and `run_streak_reaction` from
`evals/datasets/reward_reactions.jsonl`, plus Focus Awareness check-ins (`run_focus_checkin_reaction`)
and Quick Quiz Dash generation (`run_quiz_questions_generate`) from `evals/datasets/focus_awareness.jsonl`.
It covers the purchase thank-you, affordability nudges, Day 7 and Day 30 milestones, the 42-of-60
progress nudge, goal completion, the comeback, the rest day, every Focus Camera / Screen Awareness
signal (with zero shaming violations and phrasing variety), Quiz Dash generation, and unsafe first
drafts that the Tester must reject and the retry must fix. See [evals/README.md](../evals/README.md).

## Focus vs. Games, Opt-In Awareness & Mini-Games

- **Separated pages:** Focus (`/app/focus`) owns `FocusTimer`, `FocusCompanion`, `FocusCameraControl`,
  `ScreenWatchControl`, `StreakPill`, and `StreakWidget`; Games (`/app/games`) owns `GamesPanel`
  and the extensible `GAMES_REGISTRY` (`SimonSaysEntry`, `StarMatchGame`, `QuizDashGame`). A
  shared `activityLock` ensures a sprint and a game cannot run simultaneously across pages.
- **Opt-in Focus Awareness (zero penalties):** Both **Focus Cam** (on-device `@mediapipe/tasks-vision`,
  zero video/frames uploaded) and **Screen Watch** (optional MV3 extension `extensions/rebot-screen-watch/`
  sending hostnames only, plus a zero-install Page Visibility fallback) are off by default behind
  a plain-language consent dialog with a guardian-awareness note for minors, show an active
  indicator with one-click Pause/Off, and auto-pause during breaks and games. Full architecture
  and privacy guarantees: [FOCUS_AWARENESS_PRIVACY.md](./FOCUS_AWARENESS_PRIVACY.md).
- **Mini-games (`frontend/src/lib/gamesRegistry.ts`):** `Simon Says` (existing, `/v1/games/simon/result`)
  plus `Star Match` and `Quick Quiz Dash` (`/v1/games/result`, +5 coins/game up to 25/day; Quiz Dash
  calls `POST /v1/games/quiz/generate` with a 36-question offline bank fallback).
