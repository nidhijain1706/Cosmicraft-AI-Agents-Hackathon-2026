# Focus Awareness Privacy, Technical Spike & Architecture Decision Record

- **Status:** Accepted (Wave 0 contract — Issue #56 / PR-28)
- **Date:** 2026-12-22
- **Applies To:** `agents/`, `backend/`, `frontend/`, `extensions/rebot-screen-watch/`, `evals/`
- **Companion Contract:** [`docs/API_CONTRACTS.md` §10–§11](./API_CONTRACTS.md#10-generic-games-high-scores-quiz-generation--coin-hook)

This document records the technical spike decisions, privacy guarantees, and current Focus vs. Games page audit required to build **Focus Camera**, **Screen Awareness (hostname-only)**, the **Shared "Notice – Wait – Ask – Act" Check-In Engine**, and the **Games Registry + two new mini-games** in parallel across PR-29 through PR-34 without integration drift.

---

## 1. Non-Negotiable Privacy & Safety Invariants

1. **Off by default, explicit opt-in:** Both Focus Camera (`focus_cam_enabled`) and Screen Awareness (`screen_watch_enabled`) default to `false`. Neither can start before the student accepts a plain-language consent modal.
2. **Zero raw media or browsing history leaves the device:**
   - Camera video frames are processed strictly in browser memory and discarded immediately after each inference tick. No frames, snapshots, crops, thumbnails, or landmark arrays are written to `localStorage`, IndexedDB, cookies, logs, or sent to any backend or LLM provider.
   - Screen Awareness emits **hostnames only** (e.g., `youtube.com`). Full URLs, paths, query strings, fragments, page titles, DOM content, form inputs, and screenshots are never read, stored, or transmitted.
3. **Always visible, always reversible:** When active, the UI shows a persistent indicator (`Camera on` / `Screen watch on`) with a one-click **Pause / Off** control. Turning Focus Cam off stops all `MediaStream` tracks immediately. Both features auto-pause during breaks and active games.
4. **Zero penalties (strict positive-only invariant):** Focus Camera and Screen Awareness **never** deduct coins, revoke owned items, break streaks, or record disciplinary logs. Optional bonuses (such as completing a sprint with Focus Cam enabled) are strictly additive.
5. **Non-judgmental, ask-first tone:** Check-ins never accuse, lecture, or shame (never *"you're wasting time"*, *"stop using your phone"*, *"you were sleeping"*). Every prompt asks warmly with an easy out (`"I'm fine"`, `"Studying"`, `"Not now"`, `"That's not right"`).
6. **Complete session wipe:** `DELETE /v1/memory?session_id=...` clears `focus_awareness_settings` atomically alongside all other session tables (`MemoryRepository._SESSION_TABLES`).
7. **Guardian awareness for minors:** Because REBOT is designed for students (including minors), both consent modals and `/privacy` must include a short plain-language guardian-awareness notice encouraging students under 18 (or using a school/family device) to check in with a parent, guardian, or teacher before enabling camera or screen awareness.
8. **Shared-deployment notice:** On public/hackathon deployments without user accounts, `docs/API_CONTRACTS.md` and `/privacy` already warn that everyone shares one backend session. Opt-in toggles, host allowlist/blocklist, and aggregate `checkins_today` are therefore kept minimal and free of personally identifying browsing or visual data.

---

## 2. ADR-1: Focus Camera Library Decision (`@mediapipe/tasks-vision`)

### Decision
Use **`@mediapipe/tasks-vision`** running entirely in the browser (WebAssembly + WebGL GPU delegate with automatic CPU fallback) for on-device Focus Camera signal detection:
- **Face Landmarker** (`FaceLandmarker`):
  - **Drowsiness / eyes closed:** Eye Aspect Ratio (EAR) derived from eye landmarks, combined with downward head pitch.
  - **Head pose (away / head turned / head down):** Yaw and pitch angles from facial transformation matrix / nose-ear-chin geometry.
  - **Yawning pattern:** Mouth-open aspect ratio / jaw-open blendshape counted within a sliding window (`3` yawns in `600s`).
  - **Absence:** Zero detected faces across consecutive frames.
- **Object Detector** (`ObjectDetector`, lightweight EfficientDet-Lite0 with `categoryAllowlist: ["cell phone"]`):
  - **Phone in use:** Phone detected in frame (combined with head-down/sustained duration so a phone simply resting on the desk beside a laptop does not trigger nagging).

### Alternatives Considered

| Option | Browser Execution | Bundle & Model Weight | Pose + Phone Support | Maintenance & Fit | Decision |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`@mediapipe/tasks-vision`** | On-device WASM/WebGL | Small JS wrapper; models fetched lazily **only after opt-in** | Unified API for Face Landmarker (478 landmarks + blendshapes) **and** Object Detector (`cell phone`) | Actively maintained by Google; predictable latency at 2–3 FPS | **Chosen** |
| **Custom TensorFlow.js pipeline** (`@tensorflow/tfjs` + `face-landmarks-detection` + `coco-ssd`) | On-device WebGL/WASM | Larger combined runtime + two separate model ecosystems & post-processing glue | Requires manual EAR/yaw/pitch + separate COCO-SSD orchestration and shader tuning | Higher complexity, more memory pressure on student laptops | Rejected |
| **Server-side / Cloud Vision API** | Remote upload | Minimal client JS | High accuracy | **Violates privacy** (requires uploading video frames), adds latency & API cost | Rejected |

### Runtime & Performance Guardrails
- **Lazy loading:** `@mediapipe/tasks-vision` WASM and model binaries are loaded **only after** the student grants consent and turns Focus Cam on. Zero bytes are downloaded for users who keep it off.
- **Asset & CSP note:** Model/WASM assets may be loaded from CDN or self-hosted under `frontend/public/` if offline demos or strict Content Security Policy (CSP) headers are required. If model loading fails (offline, WebGL unavailable, blocked CDN), Focus Cam degrades gracefully with a clear notice and leaves Screen Watch / Focus Timer working.
- **Throttling:** Inference runs at **2–3 FPS** (`333–500ms` between ticks), never at 30/60 FPS, keeping CPU, battery, and fan noise low on student laptops.
- **Signal-only boundary:** `focusCamDetector.ts` emits only small structured text signals (`{ source: "camera", signal, active, timestamp }`) to `checkInEngine.ts`. Frames never cross the detector module boundary.
- **Track cleanup:** Disabling Focus Cam, navigating to an unmounted state, or closing the tab immediately stops every `MediaStreamTrack` (`track.stop()`).
- **Combined paper-study suppression:** When `head_down` is active **while** the screen is still **and** no `phone` is detected, the student is likely reading or writing on paper — the check-in engine **suppresses** the drowsy nudge for the first `2` minutes of an unbroken stretch. Head down with eyes closed for longer than that is more likely dozing off over the desk, so it then counts (a slumped nap is asked about after about `3` minutes).

### Fairness, Accessibility & Conservatism Guidelines
Computer-vision detectors are systematically less reliable under real-world student conditions. Thresholds must remain **conservative** (prefer false negatives over false accusations):
- **Low lighting / backlighting:** Drop frame confidence gracefully instead of classifying shadows as closed eyes or absence.
- **Eyeglasses / glare / thick frames:** Reflections can distort EAR; require sustained multi-frame closure (`>= 80%` of the sliding window) rather than brief blinks or glare drops.
- **Head coverings / hairstyles / facial hair:** Do not penalize partial landmark occlusion; degrade uncertain yaw/pitch frames to "unknown" rather than "head turned".
- **Skin-tone equity & diverse appearances:** Never calibrate confidence around skin-color heuristics; treat low-confidence detections conservatively and rely on easy false-alarm correction (`"That's not right"`).
- **False-alarm learning:** Clicking `"That's not right"` apologizes warmly, extends cooldown, and optionally saves a non-sensitive preference memory (`category: "preference"`, `key: "focus_tuning_hint"`, e.g. `"often reads with head down"`).
- **Self-presentation note:** Focus Cam runs without showing a mandatory mirror feed or storing screenshots; any optional alignment preview stays strictly ephemeral in a local `<video>` element and is cleared on Off.

### Implementation Notes (PR-33, built)
- **Where:** `frontend/src/lib/focusCamDetector.ts` (camera + models), `checkInEngine.ts` (the pure engine), `awarenessConfig.ts` (every threshold), `useFocusAwareness.ts` (wiring), `components/FocusCameraControl.tsx` (card + consent dialog).
- **Assets:** the WASM runtime loads from jsDelivr pinned to the installed `@mediapipe/tasks-vision` version (a test keeps them equal); the Face Landmarker (`float16`) and EfficientDet-Lite0 (`int8`, `categoryAllowlist: ["cell phone"]`) models load from Google's `storage.googleapis.com/mediapipe-models`. GPU delegate first, CPU fallback. Nothing downloads before consent.
- **Signals:** eyes closed = mean EAR `< 0.18` **and** (when present) the `eyeBlink*` blendshapes `>= 0.5`; yawn = `jawOpen >= 0.6` held `>= 1.2 s`; head turned = nose `> 25%` of face width off centre; head down = nose `> 68%` of the eye-to-chin distance; phone = a `cell phone` detection **with** head down; away = no face. Frames with incomplete landmarks are skipped, not counted. These are first-pass values from geometry and need tuning with real students and webcams.
- **Window rule:** a check-in needs the signal on now, a run lasting the full window, and `>= 80%` "on" inside it; a gap longer than the other 20% of the window restarts the run. Windows: `1` minute for drowsy / eyes closed, phone, head turned and away; about `3` minutes for a site or REBOT's tab.
- **Cooldown:** at least `5` minutes from one check-in to the next, counted from when REBOT asked. An unanswered check-in closes after `5` minutes, so a student still on the phone is asked again every `5` minutes. "Studying" / "I'm fine" quiet that kind for `25` minutes, "That's not right" for `10`, and "Not now" asks once more after `5`.
- **A dozing face the tracker loses:** a sleeping face (tilted, nodding) is often lost for a few seconds at a time. For `10 s` after a face is lost with its eyes closed, it still counts as eyes-closed, so a nap isn't split between the drowsy and away timers (neither of which would then reach `80%`). Lost for longer, it counts as away.
- **Still screen** (paper-study suppression) means no active Screen Awareness signal: no counted `site` (a study site, or a site the student just said they study on, doesn't count) and REBOT's tab not hidden (`tab_left`). With Screen Watch off, the screen counts as still.
- **Camera during pauses:** breaks, games and Pause stop the `MediaStream` tracks (the camera light goes off), and the camera reopens afterwards only if Focus Cam is still switched on.

---

## 3. ADR-2: Screen Awareness Spike & Tradeoffs (Chrome MV3 vs. Page Visibility Fallback)

### Why Normal Web Pages Cannot Read Cross-Tab URLs
Modern browsers strictly enforce the **Same-Origin Policy** and tab process isolation. A regular web application (like REBOT at `localhost:3000` or a deployed HTTPS origin) **cannot** inspect the URL, hostname, or title of other browser tabs or windows. This is an intentional browser security boundary and cannot (and should not) be bypassed from page JavaScript.

### Chosen Dual-Mode Architecture
REBOT supports two opt-in modes behind one `screenWatcher.ts` interface:

1. **Mode A — Minimal Chrome Manifest V3 Extension (`extensions/rebot-screen-watch/`)** *(hostname-only, optional)*
2. **Mode B — Page Visibility API Fallback** *(built-in, zero install, works in all browsers)*

### Minimal Chrome Manifest V3 Specification (Built in PR-34)

```json
{
  "manifest_version": 3,
  "name": "REBOT Screen Watch (Hostname Only)",
  "version": "1.0.0",
  "description": "Optional, opt-in study tab awareness. Sends only the active tab's hostname to REBOT — never URLs, paths, titles, or screenshots.",
  "permissions": ["tabs"],
  "background": {
    "service_worker": "background.js"
  },
  "externally_connectable": {
    "matches": ["http://localhost:3000/*", "http://127.0.0.1:3000/*"]
  }
}
```

*(As built in PR-34 the manifest also carries a `key` (a public key that fixes the extension's ID for every unpacked copy), `minimum_chrome_version: "116"` and an `action` (toolbar button, no permission). The matches name REBOT's port 3000 on purpose: a pattern without a port would let any other local app or dev server connect and hear the student's hostnames. The worker checks the same origin again. For another port or a deployed HTTPS origin, put that exact origin in both places; never use `<all_urls>`.)*

#### Strict MV3 Permission Boundaries
- **Allowed:** `permissions: ["tabs"]` + scoped `externally_connectable.matches`.
- **Forbidden (verified by automated manifest audit test in PR-34):**
  - No `host_permissions` (zero `<all_urls>`, zero `*://*/*`).
  - No `scripting` or content scripts (zero DOM access).
  - No `history`, `bookmarks`, `cookies`, `webRequest`, `declarativeNetRequest`, or `storage` history logging.
  - No `tabCapture`, `desktopCapture`, or screenshot APIs (`captureVisibleTab`).

#### Hostname Extraction & Message Transport
- `background.js` listens to `chrome.tabs.onActivated`, `chrome.tabs.onUpdated`, and `chrome.windows.onFocusChanged`.
- For non-web / internal browser schemes (`chrome://`, `chrome-extension://`, `edge://`, `about:`, `file://`, empty URL), it emits nothing (or `null` / paused state).
- For `http:` / `https:` URLs, it immediately strips everything except `new URL(tab.url).hostname.toLowerCase()` — discarding scheme, path, query string, fragment, port, credentials, and `tab.title` inside the service worker before forwarding.
- **MV3 transport detail:** Because an MV3 service worker cannot call `window.postMessage` on a web page without a content script, the REBOT web app connects to the extension via `externally_connectable` using `chrome.runtime.connect(extensionId)` (configured via `NEXT_PUBLIC_REBOT_EXTENSION_ID`). The service worker replies over that long-lived port (`port.postMessage(...)`) with the minimal envelope:

```json
{
  "type": "REBOT_ACTIVE_HOST",
  "hostname": "youtube.com",
  "timestamp": 1766400000000
}
```

- When forwarding to `POST /v1/focus/awareness/checkin`, the frontend maps `hostname` -> `host` (or omits it in fallback mode).

### Implementation Notes (PR-34, built)
- **Where:** `extensions/rebot-screen-watch/` (manifest, ~100-line `background.js`, install + privacy-check README), `frontend/src/lib/screenWatcher.ts` (both modes), `siteLists.ts` (defaults, hostname-only checks, sorting), `useFocusAwareness.ts` (wiring), `components/ScreenWatchControl.tsx` (card, consent, lists editor).
- **Connection:** the page calls `chrome.runtime.connect(<extension ID>)` only while Screen Watch is on, starts in the Page Visibility fallback, and switches to extension mode on the extension's first message. It pings every 20 s (keeps the MV3 worker awake), falls back if the port closes, and retries every 30 s. The once-a-second check and the pings run on a timer inside a small dedicated worker (an in-memory `blob:` script from REBOT's own origin; it only posts an empty "tick"), because Chrome slows a hidden page's own timers to once a minute, and Screen Watch matters exactly while REBOT's tab is hidden. Pause, Turn off, breaks, games and leaving the app disconnect.
- **Page -> extension:** only `{ type: "REBOT_PING" }` and `{ type: "REBOT_CHECKIN", open }` (a "!" badge while REBOT asks; the toolbar button brings REBOT's tab to the front).
- **Sorting:** a hostname matches a list entry or any subdomain of it (`www.reddit.com` -> `reddit.com`); the more specific entry wins, and a tie counts as study. REBOT's own host is always study. `null` (not a website, no window in front) counts as nothing.
- **Answers:** "Studying" / "I'm fine" quiet **that host** for `studying_silence_sec`, "That's not right" for twice the cooldown (other sites still follow the 5-minute cooldown). "Studying" answers are counted per host **in memory for the current visit only** (`study_confirmations_for_host`, including the current answer), so the allowlist offer comes with the second one. "Yes, allowlist it" also updates the local lists at once.
- **Drift:** a site check-in within 20 minutes of a break ending is a drift. The first is asked as a normal `site_check`; from the second on, REBOT sends `drift_escalate` with `drift_count` 1, 2, 3... (encouragement -> a game -> a lighter topic or real rest, cycling).
- **`tab_left`** waits for the tab to be visible for 5 s and then welcomes the student back (like `away`).
- **Not detectable:** which app is in front outside the browser, and anything in a browser without the extension beyond "REBOT's tab is hidden".
- If `window.focus` / active tab stays on the same study app or an allowlisted host, the watcher marks the screen as **"still / study"** so Focus Cam can apply paper-study suppression.

#### Host Classification Rules
- **Allowlist (study sites — suppress / reset timer):** defaults include `docs.google.com`, `en.wikipedia.org`, `khanacademy.org`, `scholar.google.com`, `localhost`.
- **Blocklist (known distractions — count toward ~3m threshold):** defaults include `instagram.com`, `tiktok.com`, `twitch.tv`, `reddit.com`, `netflix.com`.
- **Ambiguous / dual-use (e.g., `youtube.com` or unknown host):** counts toward ~3m threshold, **never assumes distraction**, and asks gently (*"I see you're on YouTube. Is this for studying, or a little break?"*). Repeated `"Studying"` confirmations (`>= 2–3`) prompt REBOT to offer adding the hostname to the allowlist.
- Student-editable in the UI and synced via `GET`/`PUT /v1/focus/awareness/settings` (hostname-only validation; full URLs rejected with `422`).

### Page Visibility API Fallback (Zero Extension Required)
When the extension is not installed, disabled, or unsupported (e.g., Firefox, Safari, mobile browsers):
- Uses standard `document.visibilitychange` (`document.hidden`).
- Measures away-from-tab duration only — **zero information** about which site or app the student opened.
- After the configured threshold (`180s`, `>= 80%` window), emits `signal: "tab_left"` (with no `host`), prompting REBOT gently: *"Looks like you stepped away from this tab, all good?"*
- Returning (the tab visible for 5 s) fires `welcome_back` without judgment and closes the unanswered check-in.

### Tradeoffs Comparison

| Dimension | Chrome MV3 Extension (`tabs` + `externally_connectable`) | Page Visibility API Fallback |
| :--- | :--- | :--- |
| **Setup friction** | Requires loading/installing a Chrome/Chromium extension | Zero install; works out of the box |
| **Browser support** | Chrome / Edge / Brave / Arc (Chromium MV3) | All modern browsers (Chrome, Firefox, Safari, mobile) |
| **Data exposed to REBOT** | Active tab `hostname` only (e.g., `youtube.com`) | Boolean `hidden` / away duration only (no hostname) |
| **Can distinguish study vs. distraction tabs?** | Yes (via editable allowlist/blocklist + ambiguous ask) | No (only knows the student left the REBOT tab) |
| **Can detect `title`/path/DOM?** | Technically `tabs` gives `tab.url`/`tab.title` to `background.js`, so **trust relies on the auditable 1-file worker discarding them immediately** | Impossible (browser API exposes none) |
| **False-positive risk** | Low for allowlisted sites; dual-use sites handled by asking | Higher if student reads a PDF or textbook in another tab/window |
| **Privacy footprint** | Minimal (auditable source, zero `host_permissions`, zero history) | Ultra-minimal (no external hostnames at all) |

> **Honest Privacy Note on `"tabs"` Permission:** Chrome's `"tabs"` permission technically grants the extension's background service worker read access to `tab.url` and `tab.title` (and exposes no page DOM). Students and guardians should be told plainly that REBOT's extension is **open-source, single-purpose, immediately extracts `hostname` only, and discards paths, queries, and titles before transmitting anything**. Anyone uncomfortable installing an extension can use the **Page Visibility fallback** or keep Screen Watch **off**.

---

## 4. Current Repo Audit: Focus vs. Games Page Split & Break Flows

The frontend is already page-based on `origin/main` (Toy Box redesign, PRs #64–#76, #80–#85). The old Studio page and sidebar REBOT dock were removed (#73, #76, #78), and **Focus and Games are already separate pages (#74)**. All pages remain mounted inside `AppWorkspace.tsx` (`hidden` when inactive) so timers, audio, and the check-in engine survive navigation.

### Page Order & Navigation Map (`frontend/src/components/app/appViews.ts`)

| Order | Visible Label | URL | Internal `AppViewId` | Primary Component(s) |
| :---: | :--- | :--- | :--- | :--- |
| 1 | **Today** | `/app` | `"today"` | `TodayPage` (welcome-only REBOT via `GET /v1/memory/welcome`, opens Study on click; `"Simon Says break"` shortcut opens Games) |
| 2 | **Study** | `/app/study` | `"chat"` | `ChatPanel` + `StudyBuddy` (Voice/Sound, Today's mission, Start focus, Hype me, Quiz me, **Break** window) |
| 3 | **Focus** | `/app/focus` | `"focus"` | `FocusPanel` (`FocusTimer`, REBOT companion, `StreakPill`, `StreakWidget`) |
| 4 | **Games** | `/app/games` | `"games"` | `GamesPanel` (`SimonSaysGame` beside a big REBOT + speech bubble) |
| 5 | **Wardrobe** | `/app/wardrobe` | `"store"` | `StorePanel` (REBOT dress-up, custom Paint Studio, try-on preview) |
| 6 | **Memory** | `/app/memory` | `"memory"` | `MemoryDashboard` (view/edit/delete facts, `"Forget everything"`) |

*Public routes outside `/app`: `/` (landing page) and `/privacy` (`frontend/src/app/privacy/page.tsx`).*

### Focus vs. Games Feature Audit Table

| Feature / Component | Current Location (`origin/main`) | Target Location (After PR-31..PR-34) | Status |
| :--- | :--- | :--- | :--- |
| `FocusTimer` (Pomodoro 25/5, 45/5, 50/10, 90/15 via `GET /v1/focus/presets`, brown noise) | **Focus** (`FocusPanel.tsx`) | **Focus** (`FocusPanel.tsx`) | Done (#74, #80, #82) |
| `FocusCompanion` (live REBOT avatar beside clock) | **Focus** (`FocusPanel.tsx`) | **Focus** (`FocusPanel.tsx`, shows active check-in beside REBOT) | Done (#74); extended in PR-33 |
| `StreakPill` & `StreakWidget` | **Focus** (`FocusPanel.tsx`) + top-bar streak popover (`AppWorkspace.tsx`) | Unchanged | Done (#74) |
| `FocusCameraControl` (opt-in MediaPipe cam + consent modal + `Camera on` pill) | **Focus** (`FocusPanel.tsx`) | **Focus** (`FocusPanel.tsx`) | Done (PR-33) |
| `ScreenWatchControl` (opt-in MV3/visibility + allowlist/blocklist + `Screen watch on` pill) | **Focus** (`FocusPanel.tsx`, beside Focus Cam) | **Focus** (`FocusPanel.tsx`) | Done (PR-34) |
| `SimonSaysGame` + REBOT bubble (`gameBubble()`) | **Games** (`/app/games`, `GamesPanel.tsx`) | **Games** (1st entry in `gamesRegistry.ts`) | Done (#74); registered (PR-31) |
| **Star Match** (`4x3` / `4x4` memory match) | *Not yet built* | **Games** (`frontend/src/components/games/StarMatchGame.tsx`) | Done (PR-31) |
| **REBOT's Quick Quiz Dash** (offline bank + optional `POST /v1/games/quiz/generate`) | *Not yet built* | **Games** (`frontend/src/components/games/QuizDashGame.tsx`) | Done (PR-31; offline bank, generate endpoint optional until PR-32) |
| `activityLock` (shared cross-page exclusion) | `frontend/src/components/activityLock.tsx` (currently Simon-specific copy) | Generalized to block **any** active game during a running sprint & vice versa | Done (#74); generalized (PR-31) |
| `Today` game shortcut | `TodayPage.tsx` (`today-next-simon` -> `actions.playSimon`) | Preserved (plus `"Back to studying"` when opened from a suggestion) | Done (#74); extended (PR-31) |
| `games_repo` / `student_wallet` / `game_scores` | `backend/app/repositories/store_repo.py` (`credit_coins_on_conn`), `activities_repo.py` (`record_simon_result`) | Extended with generic `POST /v1/games/result` + `GET /v1/games/high-scores` | Planned (PR-29) |

### Break Flows the Shared Check-In Engine Must Respect
The Check-In Engine (`frontend/src/lib/checkInEngine.ts`, PR-33) and both awareness sources (`FocusCameraControl`, `ScreenWatchControl`) **must auto-pause** during **both** break flows and during any active game:

1. **Focus Timer Break (`frontend/src/components/FocusTimer.tsx`):**
   - Triggered after a completed focus sprint (`mode === "break"`).
   - Uses the selected Pomodoro preset's `break_minutes` from `GET /v1/focus/presets` (`5`, `5`, `10`, or `15` min).
   - Not logged as a focus sprint on the backend; `activityLock.focusActive` is `false` so games remain playable during the break.
2. **Study Card Break Window (`frontend/src/components/app/BreakWindow.tsx`):**
   - Opened from the **Break** button inside `StudyBuddy.tsx` on the **Study** page.
   - Offers `2`, `5`, `10`, or `15` minute countdowns from `GET /v1/breaks/config`, followed by a dance break playing the configured YouTube song while REBOT dances.
   - Must expose break-active state to the Check-In Engine so REBOT never nags the student about looking away, yawning, or opening YouTube during a dance break!

*(Note: When the student clicks `"Short rest"` in a drowsy check-in, offer 10–15m break; `"Just a break"` on a phone/site check-in starts a 5m break.)*

---

## 5. Planned `/privacy` Page Updates (PR-33 & PR-34)

Do **not** modify `frontend/src/app/privacy/page.tsx` in PR-28 (docs-only wave). PR-33 and PR-34 should add two concise, plain-language sections derived directly from this ADR:

1. **Focus Camera (optional, off by default)** *(PR-33)*:
   - Explains what it notices (away, drowsy eyes/head droop, yawning pattern, head turned, phone use).
   - Guarantees all video analysis runs **in your browser** (`@mediapipe/tasks-vision`) — zero video frames or images are recorded, saved, or uploaded.
   - Notes the `Camera on` indicator, one-click Pause/Off, auto-pause during breaks/games, and **zero penalties**.
   - Includes the short **guardian-awareness note** for minors.
2. **Screen Awareness (optional, off by default)** *(PR-34)*:
   - Explains the two modes: **Chrome MV3 extension** (sends hostname only, e.g., `youtube.com` — never paths, queries, titles, or screenshots; zero `host_permissions` or DOM access) and **Page Visibility fallback** (knows only when you leave the REBOT tab).
   - Notes the student-editable allowlist/blocklist, `Screen watch on` indicator, one-click Pause/Off, auto-pause during breaks/games, and **zero penalties**.
   - Notes what aggregate data is stored (`focus_awareness_settings`: toggles, site lists, daily check-in count, optional benign `focus_tuning_hint`) and that **Forget everything** on the Memory page clears it.
   - Repeats the short **guardian-awareness note** for minors.

---

## 6. Wave Execution & Parallel Handoff Map (PR-29 through PR-35)

| PR | Issue | Track / Owner | Branch | Depends On | Key Deliverable |
| :---: | :---: | :--- | :--- | :--- | :--- |
| **PR-28** | #56 | Docs / Nidhi (`@nidhijain1706`) | `docs/focus-awareness-and-games-contracts` | `origin/main` | This ADR + `docs/API_CONTRACTS.md` §10–§11 |
| **PR-29** | #57 | Backend Persistence / Samiti (`@SamitiBohra`) | `feat/backend-games-and-awareness-persistence` | PR-28 | `economy_config.py` defaults, `focus_awareness_settings` table + `_SESSION_TABLES`, `/v1/games/result`, `/v1/games/high-scores`, `GET/PUT /v1/focus/awareness/settings`, `POST /v1/focus/awareness/log`, optional `focus_cam_active` bonus |
| **PR-30** | #58 | AI Agents / Anukriti (`@anukriti24-code`) | `feat/agents-focus-checkin-and-quiz` | PR-28 | `focus_checkin.md`, `run_focus_checkin_reaction()`, `run_quiz_questions_generate()`, offline mock coverage |
| **PR-31** | #59 | Frontend Games / Nidhi (`@nidhijain1706`) | `feat/frontend-games-registry-and-new-games` | PR-28 | `gamesRegistry.ts`, Toy Box Games card grid, `Star Match`, `REBOT's Quick Quiz Dash`, `"Back to studying"`, `activityLock` generalization |
| **PR-32** | #60 | Backend Orchestration & Infra / Pavni (`@jainpavni`) | `feat/backend-awareness-and-quiz-service` | PR-28, PR-29, PR-30 | `RebotService` wiring, `POST /v1/focus/awareness/checkin`, `POST /v1/games/quiz/generate`, `.env.example` / Compose sync, E2E tests |
| **PR-33** | #61 | Frontend Check-In & Cam / Nidhi (`@nidhijain1706`) | `feat/frontend-checkin-engine-and-focus-cam` | PR-28, PR-29, PR-31, PR-32 | `awarenessConfig.ts`, `checkInEngine.ts`, `@mediapipe/tasks-vision` `focusCamDetector.ts`, `FocusCameraControl`, `/privacy` Focus Cam section |
| **PR-34** | #62 | Frontend Screen Watch & MV3 / Nidhi (`@nidhijain1706`) | `feat/frontend-screen-awareness-and-extension` | PR-28, PR-29, PR-32, PR-33 | `extensions/rebot-screen-watch/`, `screenWatcher.ts`, Page Visibility fallback, `ScreenWatchControl` + allowlist/blocklist, `/privacy` Screen Awareness section |
| **PR-35** | #63 | Evals & Final Docs / Nidhi (`@nidhijain1706`) | `feat/evals-and-docs-awareness-and-games` | PR-30..PR-34 | Focus/Quiz eval datasets, shaming check, README/ARCHITECTURE sync, zero legacy-ref audit |
