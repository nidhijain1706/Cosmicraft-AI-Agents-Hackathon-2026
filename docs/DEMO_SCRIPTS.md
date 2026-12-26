# REBOT Demo Scripts

Step-by-step scripts for showing REBOT live. Back to the [README](../README.md).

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
| 0:00 | **1. Onboarding & Socratic Study Mode** | Chat: *"Hi, I'm Aarav and I'm studying Linear Algebra for Friday's exam"*. Toggle **Study Mode** on and ask: *"I'm stuck on eigenvalues. Explain step by step."* Click a quick-reply chip (**Try a practice problem** / **60s recall quiz** / **Explain simpler**). | First-visit greeting and live agent steps (`Memory → Personality → Author → Tester`); Study Mode shifts REBOT into bite-sized tutoring ending with a check-in question, while extracting `weak_topic` (`eigenvalues`) cleanly to memory. |
| 0:45 | **2. Focus → Check-In → Break → Round 2** | **Focus** → enter topic (e.g., *Eigenvalues*) → pick a Pomodoro option (**25/5**, **45/5**, **50/10** or **90/15**) → toggle **Ambient sound** → **Start** (a full sprint takes its real length, so start one ahead of the demo). When it finishes, answer **"Did you finish [topic]?"** with *Yes, nailed it!* (*Still working on it* → **Ask REBOT for help** jumps to **Study** in Study Mode; come back to **Focus** afterwards). Click **Take a 5m break with REBOT** (the break follows the option: 10m after 50/10), click **Play Simon Says** (opens **Games**, where REBOT coaches you beside the pads; or try **Star Match** / **Quick Quiz Dash**), then back on **Focus** click **Reset** to move on. | REBOT holds `focused` eyes while brown-noise ambient focus sound plays cleanly (`Mute` stops it). Sprint Check-In persists milestones (`last_completed_goal`) or struggles (`weak_topic`). When the break ends, REBOT asks *"Break's up — ready for round 2?"* and offers **Start next focus sprint**, so the break loop keeps students from doomscrolling. |
| 1:35 | **3. Dance Break & Safety Self-Correction** | On the **Study** card click **Break** → **2** min, then **End break now**. Then in the **Study** chat type *"do a disco strobe party: flash every 50ms!"* → **Send**. | When the break is over, the break tune plays on a loop (lengths and tune from `GET /v1/breaks/config`) and REBOT does the horse-riding hook step. In the reply's agent steps, the Tester flags the unsafe <250ms strobe draft as **failed** and the Author retries until it **passes**, then REBOT plays the safe version. |
| 2:15 | **4. Reload Continuity & Proactive Quiz** | Reload the browser tab. | Previous turns hydrate automatically from `GET /v1/turns` above the **"Earlier conversation"** divider, while REBOT greets Aarav proactively with a **60-second recall quiz** on `weak_topic` (`eigenvalues`) and a **Simon Says** rematch offer. |
| 2:40 | **5. Memory Page & Persistence** | Open the **Memory** page. Edit or delete one memory; optionally run `docker compose -f infra/docker-compose.yml restart` and refresh (or click **Reset All**). | Everything REBOT learned (`profile`, `subject`/`weak_topic`, `goal`, `focus_stat`, `game_result`), live mood meters, and SQLite durability across container restarts. |

**If something goes wrong:** if the Tester passes the first draft, say *"every draft goes
through the Tester; this one was already safe"* and point at the PASS step. If the Tester never
approves, REBOT plays a pre-validated safe fallback (badge **Safe fallback**). If the LLM is
unreachable, REBOT answers with a canned line instead of failing.

## Hackathon Demo Script: Store Dress-Up & 60-Minute Streak (about 2 minutes)

**Before you go on stage**
- In `.env`, set `REBOT_ALLOW_DEMO_FAST_COINS=true` so the seed script below can log its
  earlier study days through the API. The mock LLM is fine for this demo.
- Start from a fresh database (`docker compose -f infra/docker-compose.yml down -v`, then
  `up --build -d`, or click **Reset All** on the **Memory** page), then seed two earlier
  study days and 59 minutes today:
  ```bash
  python3 backend/scripts/seed_demo_streak.py   # --api http://localhost:8000 by default
  ```
  It prints `Day 2 streak, 59 of 60 minutes today, 143 coins`. It refuses to run on a
  session that already has progress. If it says an earlier local date was rejected (this can
  happen in time zones far from UTC), set `REBOT_MAX_LOCAL_DATE_SKEW_DAYS=off` for the
  rehearsal, restart the backend and run it again.
- Open http://localhost:3000 (reload if it was already open).

| Time | Step | Do | Say / point at |
| :--- | :--- | :--- | :--- |
| 0:00 | **1. Focus sprint → coins → daily bar** | **Focus** → point at the streak card (**2-day streak**, **59 of 60 minutes today**, **Next milestone: 3 days (1 to go)**). Pick **25/5** → **Start** (start it ahead of the demo: a sprint runs its full 25 minutes). | Every completed sprint pays coins and adds minutes to today's goal. Minutes add up across the student's local day, and only real study time counts. |
| 0:20 | **2. Goal → milestone celebration** | Wait for the sprint to finish. | The bar reaches **60 of 60 minutes today**, the streak becomes **Day 3**, and the one-time Day 3 milestone pays **+50 bonus coins** with confetti while REBOT celebrates. Milestones never pay twice. |
| 0:40 | **3. Try on a combo** | **Wardrobe** page → **Preview** on **Star Halo** and **Study Glasses**. | The Wardrobe's REBOT wears both at once (the other REBOTs keep wearing only what is bought), and the banner says **Previewing, not bought yet**. The banner totals the combo price. Nothing is spent. |
| 0:55 | **4. Preview reverts** | **Cancel preview**. Preview the combo again, open **Study**, then come back to **Wardrobe**. | Cancelling, or leaving **Wardrobe**, takes the preview off. Only purchases are saved. |
| 1:10 | **5. Buy with confirmation** | **Buy** on **Star Halo** → confirm **Buy Star Halo for 120 coins?** → **Buy**. | Coins drop by 120, REBOT wears the halo and thanks the student with a celebration animation that passed the Tester. |
| 1:30 | **6. It's really saved** | Reload the browser tab. | The helmet, coins and streak come back from SQLite. |
| 1:40 | **7. Remove and free Wear** | **Remove** on the helmet, then **Wear**. | Owned items stay owned: putting the helmet back on costs nothing. Cards REBOT can't afford yet say how many coins and study minutes are left. |

**If something goes wrong:** if the sprint earns 0 minutes, `REBOT_ALLOW_DEMO_FAST_COINS` is
not on (restart the backend after changing `.env`). If the seed refuses, the session already
has progress: click **Reset All** on the **Memory** page first. If an agent is slow or down, REBOT still answers with
a safe fallback line and the coins and streak are still saved.

## Hackathon Demo Script: Opt-In Focus Awareness & Games (about 2 minutes)

**Before you go on stage**
- Optional for extension mode: load `extensions/rebot-screen-watch/` unpacked in Chrome (`chrome://extensions` → Developer mode → Load unpacked). Without it, Screen Watch runs in **Tab only** mode automatically.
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
