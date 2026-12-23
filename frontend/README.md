# Frontend & UI Track (`frontend/`)

**Owner:** Track 3 (Frontend & UI)

Next.js (App Router) + TypeScript + Tailwind CSS app for REVA. The app's pages are Today, Study,
Focus, Games, Wardrobe and Memory (PRD FR-01).

## Setup

Requires **Node.js 20.19+** (CI uses Node 20).

```bash
cd frontend
npm ci
npm run dev        # http://localhost:3000
```

The app calls the backend at `NEXT_PUBLIC_API_BASE_URL` (default `http://localhost:8000`).
To point it elsewhere, create `frontend/.env.local` (git-ignored):

```bash
NEXT_PUBLIC_API_BASE_URL=http://localhost:8000
```

`NEXT_PUBLIC_*` values are inlined at build time, so restart `npm run dev` or rebuild after
changing it. The backend must allow the frontend origin in `CORS_ORIGINS`
(default `http://localhost:3000`).

## Scripts

| Command | What it does |
| :--- | :--- |
| `npm run dev` | Start the dev server |
| `npm run lint` | Run ESLint |
| `npm test` | Run the unit tests once (Vitest + happy-dom); `npm run test:watch` to watch |
| `npm run build` | Production build (also type-checks) |
| `npm run start` | Serve the production build |

CI (`.github/workflows/ci.yml`, job `frontend-check`) runs `npm ci`, `npm run lint`,
`npm test`, and `npm run build`.

## Structure

| Path | Purpose |
| :--- | :--- |
| `src/app/page.tsx` | Split-pane shell |
| `src/components/layout/` | `workspaceNav.ts`: lets a page open another page |
| `src/components/RevaSession.tsx` | `RevaSessionProvider`: one robot player, the chat transcript, mood, proactive greeting, Surprise Me and voice, shared by both panes. The app shows no Mood or Surprise Me buttons now; the session still sends `mood` (null) and can call `POST /v1/surprise` |
| `src/components/ChatPanel.tsx` | Study page: streamed replies with live agent progress, composer, optional dictation |
| `src/components/FocusPanel.tsx` | Focus page: `FocusTimer` with REVA beside it, then the streak pill and `StreakWidget` |
| `src/components/GamesPanel.tsx` | Games page: a card per game in the registry (best score, Play), and the open game beside a big live REVA that coaches you in a bubble and nods, hops and waves |
| `src/lib/gamesRegistry.ts` | The games registry: id (backend `game_type`), name, description, how to play, icon, component and best-score storage key for every game |
| `src/components/games/` | Star Match (`StarMatchGame.tsx`, rules in `src/lib/starMatch.ts`), Quick Quiz Dash (`QuizDashGame.tsx`, offline bank in `src/lib/quizBank.ts`), the Simon Says entry and the card art |
| `src/lib/gameResults.ts` | Saves a finished game: best on this device, then `POST /v1/games/result` (coins, memories), then the wallet refreshes |
| `src/components/activityLock.tsx` | Lets only one of a focus sprint and a game run at a time (they share the robot); also shares break state and asks the Study card for a break |
| `src/components/FocusCameraControl.tsx` | Focus Cam card on Focus: off by default, consent dialog (with a guardian note), `Camera on` light, Pause / Turn off |
| `src/components/ScreenWatchControl.tsx` | Screen Watch card on Focus (#62): off by default, consent dialog, `Screen watch on` light with its mode, Pause / Turn off, the allowlist / blocklist editor |
| `src/components/AwarenessConsentDialog.tsx` | The consent dialog both cards share (focus kept inside, Escape is "Not now") |
| `src/components/FocusAwareness.tsx` | `FocusAwarenessProvider` (runs check-ins on every page) and REVA's check-in card (beside her on Focus, in a corner elsewhere) |
| `src/lib/useFocusAwareness.ts` | Focus Cam and Screen Watch -> engine -> REVA: asks via `POST /v1/focus/awareness/checkin` (offline lines as fallback) and acts on the buttons; the allowlist offer and drift escalation |
| `src/lib/screenWatcher.ts` | Screen Watch's two modes: the REVA Screen Watch extension (active tab's hostname) or the Page Visibility fallback (`tab_left`) |
| `src/lib/backgroundInterval.ts` | A repeating timer that runs in a small worker, so Focus Awareness keeps time while REVA's tab is hidden (Chrome slows a hidden page's own timers to once a minute) |
| `src/lib/siteLists.ts` | Default allowlist / blocklist, hostname-only checks (mirroring the backend), study / distraction / ambiguous sorting |
| `src/lib/checkInEngine.ts` | The pure check-in engine: 80% sliding windows, priority, one at a time, cooldowns, paper-study suppression, pause |
| `src/lib/focusCamDetector.ts` | On-device MediaPipe face + phone detection at 2.5 frames a second; emits text signals only |
| `src/lib/awarenessConfig.ts` | Every check-in threshold, cooldown and priority in one place (overridden by `GET /v1/focus/awareness/settings`) |
| `src/components/FocusTimer.tsx` | Focus sprint countdown with Pomodoro options (25/5, 45/5, 50/10, 90/15 minutes of focus/break, from `GET /v1/focus/presets`) that holds REVA in focused eyes and shows what each sprint earned |
| `src/components/FocusReward.tsx` | A completed sprint's coins, Store goal, minutes, and milestone or comeback celebration (confetti skipped for reduced motion) |
| `src/components/StreakWidget.tsx` | Daily 60-minute bar, streak/longest/freezes, next milestone, the 3 to 100 day ladder, and the Weekly Rest Day |
| `src/lib/useStreaks.ts` | Streak state used by `RevaSessionProvider`, always for the student's local day (`localDay()`) |
| `src/components/SimonSaysGame.tsx` | Simon Says on REVA's eyes, aura and tones; game rules in `src/lib/simonSays.ts` |
| `src/components/MemoryDashboard.tsx` | Memory page: mood meters, grouped memories, inline edit, delete, Reset All |
| `src/components/StorePanel.tsx` | Wardrobe page: coin balance, category filters, item cards, free combo Preview, Buy (with confirmation), Wear, Remove |
| `src/components/reva3d/TurnableReva.tsx` | The Wardrobe REVA you can turn round (drag, the turn buttons, or arrow keys; Home faces it front) to see a look from every side. View only: nothing is saved |
| `src/lib/useStore.ts` | Store state used by `RevaSessionProvider`: wallet, wardrobe, preview and the wearables REVA shows |
| `src/components/wearables/` | SVG drawings of every Store item, layered on `RevaRobot` slot by slot |
| `src/components/app/TodayPage.tsx` | Today: the Cobalt block with today's minutes, next sprint and streak; a big REVA whose bubble says only "Hello <name>, Welcome back!" (GET /v1/memory/welcome) and which opens Study when clicked; and "Up next" |
| `src/components/app/StudyBuddy.tsx` | The Study card beside the chat (38/62 split): REVA (no ring), voice replies and Sound, Today's mission (GET /v1/streaks), Start focus (+coins), and Hype me / Quiz me (POST /v1/chat) / Break, which opens the Break window. REVA dances while the break-over song plays |
| `src/components/app/BreakWindow.tsx` | The Break window: pick 2, 5, 10 or 15 minutes (`GET /v1/breaks/config`), a countdown, then Gangnam Style in YouTube's player while REVA does the horse-riding dance (`src/three/reva.ts` `dance`) |
| `src/lib/youtube.ts` | Loads YouTube's IFrame Player API once, for the Break window's song |
| `src/lib/useWebSpeech.ts` | Optional Web Speech dictation and read-aloud; degrades gracefully when unsupported or denied |
| `src/lib/timeOfDay.ts` | Browser-local time of day sent with greetings and chat |
| `src/components/RevaRobot.tsx` | Expressive SVG REVA: 10 eye presets, blinking, gaze, tilt, accent aura, breathing, speaking pulse, Store wearables |
| `src/components/MuteToggle.tsx` | Accessible Mute/Unmute button for REVA's sounds |
| `src/lib/keyframePlayer.ts` | `useBehaviorPlayer`: plays `BehaviorJSON` keyframes in order and returns to idle |
| `src/lib/soundSynth.ts` | Zero-dependency Web Audio synth for the 6 sound presets |
| `src/lib/sampleBehaviors.ts` | Tester-valid sample behaviors (PRD sample, safe fallback, expression tour, focus and Simon reactions) |
| `src/app/robot-lab/` | Developer preview at `/robot-lab`: all 10 expressions and playback controls |
| `src/types/reva.ts` | Shared types mirroring [`../docs/API_CONTRACTS.md`](../docs/API_CONTRACTS.md) |
| `src/lib/api.ts` | Typed fetch helpers for every documented endpoint, plus `streamChat()` for SSE |
| `src/lib/sse.ts` | SSE parser used by `streamChat()` |

### Calling the backend

```ts
import { ApiError, listMemories, streamChat } from "@/lib/api";

const { memories } = await listMemories("student_default");

// POST /v1/chat/stream: EventSource only supports GET, so this reads the fetch() body.
for await (const evt of streamChat({ session_id: "student_default", message: "Hi!" })) {
  if (evt.event === "behavior") console.log(evt.data.behavior.keyframes);
}
```

Failed requests throw `ApiError` with `status` (`0` = backend unreachable) and FastAPI's
`detail`.

### Playing a behavior on the robot

```tsx
import { RevaRobot } from "@/components/RevaRobot";
import { useBehaviorPlayer } from "@/lib/keyframePlayer";
import type { BehaviorJSON } from "@/types/reva";

function Reva({ behavior }: { behavior: BehaviorJSON | null }) {
  // Plays each new behavior object; a newer one interrupts the current one.
  const { pose, speaking } = useBehaviorPlayer(behavior);
  return <RevaRobot {...pose} speaking={speaking} />;
}
```

In the app, don't create another player: components inside `RevaSessionProvider` (see
`src/app/page.tsx`) share one robot and conversation.

```tsx
import { useRevaRobot, useRevaSession } from "@/components/RevaSession";

const { messages, busy, mood, setMood, sendMessage, surprise } = useRevaSession();
const { playBehavior, setRestingPose, memoryVersion, notifyMemoryChanged } = useRevaSession();
const { pose, speaking } = useRevaRobot(); // what the robot is showing right now
```

- Keyframes play in order for their `duration_ms`, then REVA eases back to idle (neutral, 0°, `#38BDF8`).
- The player clamps input to the Tester limits in `BEHAVIOR_LIMITS` as a safety net.
- Sound starts only after the first click or key press (browser autoplay rules). If audio is
  muted, blocked or unsupported, the animation still plays, silently.

### Chat, mood and voice

- The proactive greeting runs once on load, with the browser's `time_of_day` (the server's
  clock may be UTC). Sending a message before it arrives cancels it.
- One turn (chat or Surprise Me) runs at a time; the input stays editable meanwhile.
- `validation_status: "fallback"` replies are labeled "Safe fallback animation". If the backend
  is unreachable, REVA says so in the chat instead of failing.
- Voice is optional (PRD FR-16): the mic needs Chrome, Edge or Safari, and the button explains
  itself when unsupported or blocked. Voice replies are off by default, and Mute silences them.

### Focus, Games, Memory, Store

- **Focus Mode** counts down from a deadline, so it stays accurate in a background tab. While it
  runs, `setRestingPose` holds REVA in focused eyes; at zero REVA celebrates and the sprint is
  logged. Reset cancels it on the server. Offline, the timer still works but isn't saved.
- **Coins and the daily streak**: a completed sprint sends the student's local date
  (`local_date`, `timezone_offset_min`), so an 11:50 PM sprint counts for that day. Its
  `reward_summary` shows as "+20 coins! You're 30 coins away from the Star Visor.", and the wallet
  and streak reload at once. Reaching the 60-minute goal, a milestone (3, 7, 12, 21, 30, 50, 100
  days) or a comeback after a broken streak gets REVA's own reaction and a celebration card. The
  streak widget shows "42 of 60 minutes today" with the minutes left; the Weekly Rest Day asks
  first, since it can be taken once per 7 days. The streak reloads when the Focus page
  opens, after Reset All, and when the page is shown again on a new day. Streak counts always
  come from the server (`GET /v1/streaks`); the milestone ladder copies the backend's table,
  as no endpoint serves it.
- **Games** page: one card per game in `gamesRegistry.ts` (icon, name, one line, best score,
  Play). Bests come from `GET /v1/games/high-scores`, merged with the best kept in localStorage,
  so they show offline too. A game opens beside the big REVA (the same robot) with "Back to
  games"; opened from a focus break or Today's card it also has "Back to studying". Every
  finished game is saved to `POST /v1/games/result` (5 coins a game, at most 25 a day), then
  the wallet and memories refresh. While the page is hidden, timers pause. A game and a focus
  sprint can't run at the same time, even on different pages, because both drive the robot.
  - **Simon Says**: REVA shows a growing sequence (eyes, aura, tone); repeat it with the pads or
    keys 1 to 4. Reach round 5 to win. Results go to `/v1/games/simon/result`; Stop records
    nothing. REVA flashes each pad's face, coaches you, nods at the start, hops after each round
    and waves when you win. Simon keeps running on another page (it holds the robot).
  - **Star Match**: 4×3 or 4×4 face-down space cards; flip two at a time, pairs stay open.
    Moves and time count; fewer moves score higher. Mouse, touch, Tab or arrow keys.
  - **Quick Quiz Dash**: 8 questions, 10 seconds each, keys 1 to 4. Starts on the topic of the
    remembered subject. Uses `POST /v1/games/quiz/generate` when the backend has it, otherwise
    the 36-question offline bank (Science, Maths, General Knowledge). 3 right in a row doubles
    the points, 6 triples them; a wrong answer shows a one-line explanation.
- **Focus Cam** (opt-in, #61) on the Focus page. Off by default; the first time, a dialog explains
  what it notices, that video never leaves the device, and asks minors to check with a parent,
  guardian or teacher. `@mediapipe/tasks-vision` loads only after that (the WASM from jsDelivr,
  the models from Google) and reads 2.5 frames a second from a detached `<video>`: no canvas,
  no snapshot, no upload. Only text signals reach the check-in engine (`away`, `eyes_closed`,
  `yawn`, `head_turned`, `head_down`, `phone`). Pause and Turn off stop every camera track.
  - **Check-ins**: when a signal holds for its window (1 minute for drowsy, phone, head turned and
    away; 3 minutes for a site or REVA's tab; 3 yawns in 10 minutes) at 80% or more, REVA asks
    once: the line comes from
    `POST /v1/focus/awareness/checkin` (offline lines after 8 s). It goes into the Study chat
    with its buttons, beside REVA on Focus, and as a small card on other pages, and is read aloud
    if Voice is on. Drowsy > phone > site > head turned > away; one at a time; at least 5
    minutes from one check-in to the next (counted from when REVA asked, so a student still on
    the phone after an unanswered one is asked again 5 minutes later), 25 for that kind after
    "Studying" / "I'm fine", 10 after "That's not right" (which also saves a tuning hint), and
    "Not now" asks once more 5 minutes later. Head down with a still screen and no phone
    (reading on paper) doesn't count as drowsy for its first 2 minutes; kept up longer, it is
    asked about as a nap. A face lost for a few seconds while its eyes were closed still counts
    as eyes-closed, so a dozing student isn't missed when the camera keeps losing their face.
  - **Buttons**: "Play a game" opens Games and REVA says "Fresh brain! Ready to continue?" when
    the game ends; "Short rest" (10 minutes), "Just a break" (5) and "Stretch break" (2) open
    the Study card's Break window already counting down, and REVA welcomes the student back
    afterwards. An away check-in closes with "Welcome back!" once they return.
  - Breaks (the Focus timer's and the Study card's) and games pause check-ins and turn the camera
    off until they end. A sprint finished with Focus Cam on sends `focus_cam_active` (a small
    bonus, never a penalty). Thresholds come from `GET /v1/focus/awareness/settings`, cached in
    localStorage for offline visits; the switch is saved with `PUT`.
- **Screen Watch** (opt-in, #62) on the Focus page, beside Focus Cam. Off by default, with its own
  consent dialog. It feeds the same check-in engine in one of two modes, shown on the
  `Screen watch on` light:
  - **Extension connected**: the optional [REVA Screen Watch](../extensions/reva-screen-watch/README.md)
    Chrome extension tells the page the active tab's hostname (nothing else). Study sites (the
    allowlist, and REVA itself) never count; a blocklisted site or one on neither list (like
    youtube.com) does, and after 3 minutes there (80% window) REVA asks "I see you're on
    YouTube. Is this for studying, or a little break?" `[Studying] [Just a break] [Not now]`.
    While she asks, the extension's toolbar button shows "!" and brings REVA's tab to the front.
  - **Tab only** (no extension, any browser): the Page Visibility API says only whether REVA's
    tab is hidden; 3 minutes away gives "Looks like you stepped away from this tab, all good?",
    and coming back gives "Welcome back!".
  - "Studying" quiets that site for 25 minutes; the second "Studying" for a site in one visit
    brings "Should I treat this as a study site?" `[Yes, allowlist it] [Just this once]` (the
    count is kept in memory only). "Just a break" opens a 5-minute Break window and welcomes
    the student back. A site check-in within 20 minutes of a break ending is drifting: the
    first is asked as usual, then REVA escalates gently (`drift_escalate`: encouragement, a game
    in Games, a lighter topic or real rest).
  - "Edit site lists" adds and removes hostnames (a pasted link is refused, with its site name
    offered), or resets to the defaults; saved with `PUT /v1/focus/awareness/settings` and cached
    for offline visits. Pause and Turn off disconnect at once, and breaks and games pause it.
- **Memory** page (`/app/memory`) reloads whenever a chat turn, sprint or game reports new memories
  (`memoryVersion`). Edits can't be blank; Reset All asks for confirmation first.
- **Wardrobe** (`/app/wardrobe`): every REVA on the site (Today, Study, Focus, the sidebar, the Wardrobe) wears
  what the student bought and put on (saved on the server, so it survives reloads).
  **Preview** is free and local, and only the Wardrobe's REVA wears it: several slots can be
  tried on at once, a "Previewing, not bought yet" banner shows, and Cancel preview or leaving
  the Wardrobe takes it all off. Buying asks "Buy <name> for <price> coins?" first, then REVA
  celebrates. **Themes** (Cricket, Football, Space, Wizard and more) group items across slots
  and can be tried on as a whole set. **Body colors** opens with the Paint Studio: 16 swatches
  plus a picker for any colour; trying colours is free, painting needs the studio (bought
  once), then any colour is free via `POST /v1/store/paint`. Held items use the `hand` slot.
  Items are layered in the order of [`API_CONTRACTS.md` §9.1](../docs/API_CONTRACTS.md).
  Opening the Wardrobe reloads the coin balance (coins come from Focus sprints); Reset All on the
  Memory page also empties the wallet and wardrobe. For quick demo coins, see
  `REVA_ALLOW_DEMO_FAST_COINS` in the root `.env.example`.
- The mock LLM (`LLM_PROVIDER=mock`) always passes the Tester on the first try, so a chat reply
  shows a retry only with a real LLM that drafts something unsafe (for example "disco strobe party").

## Pages & Adding a New Game

| Order | Page | URL | Main Components |
| :---: | :--- | :--- | :--- |
| 1 | **Today** | `/app` | `TodayPage` (welcome-only REVA, "Up next", quick game link) |
| 2 | **Study** | `/app/study` | `ChatPanel` + `StudyBuddy` + `BreakWindow` |
| 3 | **Focus** | `/app/focus` | `FocusPanel` (`FocusTimer`, `FocusCompanion`, `FocusCameraControl`, `ScreenWatchControl`, `StreakPill`, `StreakWidget`) |
| 4 | **Games** | `/app/games` | `GamesPanel` + `gamesRegistry.ts` (`SimonSaysEntry`, `StarMatchGame`, `QuizDashGame`) |
| 5 | **Wardrobe** | `/app/wardrobe` | `StorePanel` + `TurnableReva` |
| 6 | **Memory** | `/app/memory` | `MemoryDashboard` |

*(Public routes outside `/app`: `/` landing page and `/privacy`. The landing page's desk prints the student's own facts from `GET /v1/desk` (name, subject, exam, weak spot, likes, Simon high score, streak, coins; neutral placeholders until they load, never an example student), and its objects open their pages: REVA → Today, notebook / monitor → Study, tomato timer → Focus, streak calendar → the Daily Streak card (`/app/focus#streak`), Simon pads → Games, drawer chest → Wardrobe.)*

### Games History, Assumptions & Extension Guide

- **Existed before:** `Simon Says` (`simon_says`), played on REVA's face/aura/tones and reporting to `POST /v1/games/simon/result`.
- **Added (PR-31 & PR-32):** `Star Match` (`star_match` — 4×3 / 4×4 memory match) and `Quick Quiz Dash` (`quiz_dash` — 8-question timed quiz backed by `POST /v1/games/quiz/generate` with an automatic 36-question offline bank fallback).
- **Assumptions:** A focus sprint and a game cannot run simultaneously (`activityLock`); game rewards are strictly positive-only (+5 coins per finished game, capped at 25/day) and merged with `localStorage` device bests (`reva:game-best:<id>`); `Quick Quiz Dash` never blocks on LLM availability (4 s timeout fallback); `id` must match the backend `game_type` pattern `^[a-z0-9_]{1,40}$`.
- **Adding a new game (`src/lib/gamesRegistry.ts`):**
  1. Create a game component under `src/components/games/` implementing `GameComponentProps` (`src/components/games/types.ts`: `blockedReason`, `paused`, `onActiveChange`, `onBack`, `onBubble`, `onMove`, `subject`, `storageKey`) and calling `useGameResultSaver()` on completion.
  2. Add a card icon component in `src/components/games/GameIcons.tsx` and any `BehaviorJSON` reactions in `src/lib/sampleBehaviors.ts`.
  3. Add a `GameDefinition` entry to `GAMES_REGISTRY` in `src/lib/gamesRegistry.ts` (`id`, `name`, `description`, `howToPlay`, `icon`, `tint`, `component`, `storageKey`, `formatBest`).
  4. Add unit/component tests covering the registry entry, `blockedReason`, `paused`, keyboard accessibility, and `POST /v1/games/result` saving.

## Guidelines

- Read `NEXT_PUBLIC_API_BASE_URL` from `.env` (never hardcode production URLs).
- Keep API types aligned with [`../docs/API_CONTRACTS.md`](../docs/API_CONTRACTS.md).
- Never embed LLM provider API keys in client-side code.
