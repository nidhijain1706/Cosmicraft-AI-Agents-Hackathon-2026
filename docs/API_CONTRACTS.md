# API Contracts (Shared Across Tracks)

This document is the **single source of truth** across `agents/`, `backend/`, `frontend/`, and `evals/` for REBOT's `BehaviorJSON` format, shared domain models, REST endpoints, and Server-Sent Events (SSE) payloads.

Update this file **whenever** an endpoint, request body, response payload, or SSE event format changes.

## Base URL

- Local Backend: `http://localhost:8000`
- Frontend API Env Var: `NEXT_PUBLIC_API_BASE_URL=http://localhost:8000`
- Health Check: `GET /health`

---

## 1. Shared Enums & Hardware-Portable `BehaviorJSON` Contract

### 1.1 Enums

| Enum | Allowed Values |
| :--- | :--- |
| **`EyePreset`** (10) | `"neutral"`, `"happy"`, `"curious"`, `"focused"`, `"sleepy"`, `"excited"`, `"sad"`, `"wink"`, `"thinking"`, `"dizzy"` |
| **`SoundPreset`** (7) | `"none"`, `"chime"`, `"chirp"`, `"boop"`, `"fanfare"`, `"sigh"`, `"alert"` |
| **`TriggerType`** (7) | `"user_chat"`, `"mood_change"`, `"time_of_day"`, `"focus_timer"`, `"proactive_memory"`, `"surprise_me"`, `"manual_studio"` (behaviors the app plays itself, e.g. the Study buddy's faces and moves; the old Studio page and `POST /v1/studio/generate` were removed) |
| **`ValidationStatus`** (2) | `"passed"`, `"fallback"` |
| **`MemoryCategory`** (6) | `"profile"`, `"subject"`, `"preference"`, `"game_result"`, `"focus_stat"`, `"goal"` |

### 1.2 `BehaviorJSON` Schema & Tester Safety Bounds

All behaviors produced by the `Author Agent` and consumed by the Frontend SVG simulator must satisfy these deterministic `Tester Agent` rules (from `prd.md` Section 8.2):

- `keyframes`: `1` to `12` items.
- `keyframes[i].eyes`: valid `EyePreset`.
- `keyframes[i].tilt_deg`: integer or float in `[-25, 25]`; consecutive step delta `abs(tilt_deg[i] - tilt_deg[i-1]) <= 30`.
- `keyframes[i].color`: 6-digit hex string matching `^#[0-9A-Fa-f]{6}$`.
- `keyframes[i].sound`: valid `SoundPreset`; at most `3` non-`"none"` sound triggers per behavior.
- `keyframes[i].duration_ms`: integer in `[250, 5000]` (anti-flicker safety minimum `250ms`).
- Total behavior duration (`sum(duration_ms)`): `[400, 15000]` ms.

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

### 1.3 Shared Domain Objects

#### `MemoryFact`
```json
{
  "id": "mem_01JABC",
  "session_id": "student_default",
  "category": "subject",
  "key": "current_subject",
  "value": "Linear Algebra",
  "confidence": 0.95,
  "updated_at": "2026-12-17T11:30:00Z"
}
```

#### `PersonalityState`
All trait meters are integers in `[0, 100]`.
```json
{
  "session_id": "student_default",
  "mood": "encouraging",
  "energy": 72,
  "playfulness": 68,
  "warmth": 85,
  "updated_at": "2026-12-17T11:30:00Z"
}
```

#### `AgentTraceStep`
```json
{
  "step_index": 3,
  "agent": "tester",
  "status": "failed",
  "attempt": 1,
  "duration_ms": 4,
  "summary": "Rejected draft behavior due to anti-flicker safety violation.",
  "errors": [
    "RuleViolation(ANTI_FLICKER): Keyframe 0 duration_ms 80 is below minimum 250ms."
  ]
}
```
- `agent`: `"memory"` | `"personality"` | `"author"` | `"tester"` | `"orchestrator"`
- `status`: `"running"` | `"passed"` | `"failed"` | `"fallback"` | `"completed"`

### 1.4 Canonical `MemoryFact` Keys & Spaced-Repetition Conventions

To keep `agents/`, `backend/`, and `frontend/` aligned without extra schema migrations, all tracks share these canonical `(category, key)` conventions:

| `category` | `key` | Written By | Purpose / Used By |
| :--- | :--- | :--- | :--- |
| `"profile"` | `"name"` | `MemoryAgent` / Memory UI | Student display name for personalized replies and proactive greetings. |
| `"subject"` | `"current_subject"` | `MemoryAgent` / Memory UI | Current topic the student is studying. |
| `"subject"` | `"weak_topic"` | `MemoryAgent` / `POST /v1/focus/checkin` | Topic the student struggled with (confused turn or `achieved: false`); prioritized for 60-second spaced-repetition quizzes. |
| `"preference"` | `"user_preference"` | `MemoryAgent` | Study style or format preference (e.g., `"flashcards"`). |
| `"goal"` | `"exam_date"` | `MemoryAgent` | Upcoming exam or target milestone date. |
| `"focus_stat"` | `"completed_focus_sprints"` | `POST /v1/focus/complete` | Total completed focus sprints (`string` integer). |
| `"focus_stat"` | `"last_completed_goal"` | `POST /v1/focus/checkin` | Latest achieved sprint goal (`achieved: true`) for encouraging follow-ups. |
| `"game_result"` | `"last_simon_says"` | `POST /v1/games/simon/result` | Latest *Simon Says* outcome summary. |
| `"game_result"` | `"simon_high_score"` | `POST /v1/games/simon/result` | Highest *Simon Says* score (`string` integer). |
| `"game_result"` | `"last_<game_type>"` / `"<game_type>_high_score"` | `POST /v1/games/result` | Latest outcome summary and best score (`string` integer) for generic mini-games (e.g., `star_match`, `quiz_dash`; `simon_says` preserves the legacy keys above). |
| `"preference"` | `"focus_tuning_hint"` | `POST /v1/focus/awareness/checkin` / `/log` | Optional non-sensitive false-alarm hint (e.g., `"often reads with head down"`). Never stores media, URLs, or history. |

---

## 2. System Endpoint

### `GET /health`
Verifies the backend service is running.

**Response (`200 OK`):**
```json
{
  "status": "ok",
  "service": "cosmicraft-backend"
}
```

---

## 3. Chat & Proactive Agent Endpoints

*(Supersedes the initial planned `/v1/agents/run` stub with REBOT's domain endpoints.)*

> **Graceful LLM Fallback Rule:** If an LLM provider times out, hits rate limits, or lacks an API key, `POST /v1/chat`, `GET /v1/proactive`, and `POST /v1/surprise` **must still return `200 OK`** with a friendly fallback `dialogue`, a pre-validated `SAFE_FALLBACK_BEHAVIOR`, and `validation_status: "fallback"` (never an unhandled `500` crash).

### `POST /v1/chat`
Runs the synchronous multi-agent loop (`Memory read -> Personality -> Author <-> Tester (max 3 retries) -> Memory write`).

**Request:**
```json
{
  "session_id": "student_default",
  "message": "Hi, I'm Aarav. I'm studying Linear Algebra tonight and feeling tired.",
  "mood": "tired",
  "context": {
    "time_of_day": "night",
    "study_mode": "socratic"
  }
}
```
- `mood` (`string | null`, optional): Explicit user mood pill/slider value (e.g., `"focused"`, `"bored"`, `"tired"`, `"happy"`, `"stressed"`).
- `context` (`object`, optional): Additional client metadata:
  - `time_of_day` (`string | null`, optional): `"morning"` | `"afternoon"` | `"evening"` | `"night"`.
  - `active_tab` (`string | null`, optional): Active workspace tab (e.g., `"chat"`).
  - `study_mode` (`"socratic" | "concise" | null`, optional): Controls REBOT's tutoring style. `"socratic"` requests bite-sized, level-aware explanations (~5–6 short lines) ending with a friendly check-in question; `"concise"`, `null`, or omitted preserves existing 1–3 sentence companion replies (100% backward-compatible with PR #16–#28 clients). Unknown values safely fall back to concise mode.

**Response (`200 OK`):**
```json
{
  "run_id": "run_01JChat",
  "session_id": "student_default",
  "status": "completed",
  "dialogue": "Hey Aarav! Linear Algebra can be heavy late at night—want to break eigenvalues into a quick 10-minute sprint?",
  "validation_status": "passed",
  "retry_count": 0,
  "behavior": {
    "behavior_id": "beh_study_support_01",
    "name": "gentle_encouragement",
    "version": "1.0",
    "trigger": {
      "type": "user_chat",
      "condition": "mood:tired"
    },
    "mood_tag": "encouraging",
    "dialogue": "Hey Aarav! Linear Algebra can be heavy late at night—want to break eigenvalues into a quick 10-minute sprint?",
    "keyframes": [
      {
        "eyes": "curious",
        "tilt_deg": -6,
        "color": "#38BDF8",
        "sound": "chime",
        "duration_ms": 500
      },
      {
        "eyes": "happy",
        "tilt_deg": 4,
        "color": "#34D399",
        "sound": "none",
        "duration_ms": 650
      }
    ]
  },
  "trace": [
    {
      "step_index": 0,
      "agent": "memory",
      "status": "completed",
      "attempt": 1,
      "duration_ms": 12,
      "summary": "Loaded 0 prior memories for session student_default.",
      "errors": []
    }
  ],
  "memory_updates": [
    {
      "id": "mem_01JName",
      "session_id": "student_default",
      "category": "profile",
      "key": "name",
      "value": "Aarav",
      "confidence": 0.99,
      "updated_at": "2026-12-17T11:30:00Z"
    }
  ],
  "personality_state": {
    "session_id": "student_default",
    "mood": "encouraging",
    "energy": 65,
    "playfulness": 60,
    "warmth": 90,
    "updated_at": "2026-12-17T11:30:00Z"
  }
}
```

### `POST /v1/chat/stream`
Streaming equivalent of `POST /v1/chat` using Server-Sent Events (`Content-Type: text/event-stream`).

> **Frontend Note:** Because browser `EventSource` only supports `GET`, the frontend should consume `POST /v1/chat/stream` using `fetch()` and parse `event:` / `data:` chunks from `response.body`.

**Request:** Identical to `POST /v1/chat`.

**SSE Event Stream (`200 OK`, `text/event-stream`):**
1. **`agent_step`** (emitted as each agent completes or retries):
   ```text
   event: agent_step
   data: {"step_index": 1, "agent": "personality", "status": "completed", "attempt": 1, "duration_ms": 8, "summary": "Selected encouraging tone for tired mood.", "errors": []}
   ```
2. **`behavior`** (emitted once `Tester` passes or fallback triggers):
   ```text
   event: behavior
   data: {"run_id": "run_01JChat", "validation_status": "passed", "retry_count": 0, "dialogue": "...", "behavior": {...}}
   ```
3. **`memory_update`** (emitted after `Memory Agent` persists extracted facts):
   ```text
   event: memory_update
   data: {"memory_updates": [...], "personality_state": {...}}
   ```
4. **`done`** (terminal event):
   ```text
   event: done
   data: {"run_id": "run_01JChat", "status": "completed"}
   ```
5. **`error`** (emitted only on unexpected non-recoverable stream errors):
   ```text
   event: error
   data: {"message": "Descriptive error summary"}
   ```

### `GET /v1/proactive`
Generates a session-start greeting grounded in stored memories (or a first-time onboarding prompt when memory is empty).

- **Spaced-Repetition Quiz Convention:** When the session has `weak_topic` (`category: "subject"`), `current_subject`, or `goal` memories (alongside `name` and `last_simon_says`), `GET /v1/proactive` prioritizes `weak_topic` / `goal` and may proactively offer a quick 60-second recall quiz or study refresher while keeping the response schema unchanged.

**Query Parameters:**
- `session_id` (`string`, default `"student_default"`)
- `time_of_day` (`string | null`, optional): Client local time-of-day hint (`"morning"`, `"afternoon"`, `"evening"`, `"night"`). Defaults to server-inferred time of day when omitted.

**Response (`200 OK`):**
```json
{
  "session_id": "student_default",
  "is_returning_user": true,
  "dialogue": "Welcome back, Aarav! You beat me at Simon Says yesterday—want a rematch before diving into Linear Algebra?",
  "validation_status": "passed",
  "behavior": {
    "behavior_id": "beh_rematch_01",
    "name": "playful_rematch_invite",
    "version": "1.0",
    "trigger": {
      "type": "proactive_memory",
      "condition": "returning_session"
    },
    "mood_tag": "excited",
    "dialogue": "Welcome back, Aarav! You beat me at Simon Says yesterday—want a rematch before diving into Linear Algebra?",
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
        "tilt_deg": 10,
        "color": "#F59E0B",
        "sound": "fanfare",
        "duration_ms": 700
      }
    ]
  },
  "referenced_memories": [
    {
      "id": "mem_01JName",
      "session_id": "student_default",
      "category": "profile",
      "key": "name",
      "value": "Aarav",
      "confidence": 0.99,
      "updated_at": "2026-12-16T18:00:00Z"
    }
  ],
  "personality_state": {
    "session_id": "student_default",
    "mood": "playful",
    "energy": 78,
    "playfulness": 80,
    "warmth": 86,
    "updated_at": "2026-12-17T11:30:00Z"
  }
}
```

### `POST /v1/surprise`
Invokes the agent pipeline with `trigger_type: "surprise_me"` to invent an unexpected mini-activity, riddle, or playful reaction grounded in memory.

**Request:**
```json
{
  "session_id": "student_default",
  "mood": "bored"
}
```

**Response (`200 OK`):**
```json
{
  "run_id": "run_01JSurprise",
  "session_id": "student_default",
  "validation_status": "passed",
  "retry_count": 0,
  "dialogue": "Brain-break challenge! Quick riddle: What has keys but opens no locks? (Hint: not Linear Algebra matrices!)",
  "behavior": {
    "behavior_id": "beh_surprise_01",
    "name": "playful_riddle_wink",
    "version": "1.0",
    "trigger": {
      "type": "surprise_me",
      "condition": "button_click"
    },
    "mood_tag": "playful",
    "dialogue": "Brain-break challenge! Quick riddle: What has keys but opens no locks? (Hint: not Linear Algebra matrices!)",
    "keyframes": [
      {
        "eyes": "thinking",
        "tilt_deg": -8,
        "color": "#A78BFA",
        "sound": "boop",
        "duration_ms": 500
      },
      {
        "eyes": "wink",
        "tilt_deg": 8,
        "color": "#34D399",
        "sound": "chirp",
        "duration_ms": 600
      }
    ]
  },
  "trace": [],
  "personality_state": {
    "session_id": "student_default",
    "mood": "playful",
    "energy": 80,
    "playfulness": 85,
    "warmth": 85,
    "updated_at": "2026-12-17T11:32:00Z"
  }
}
```

### `GET /v1/turns`
Returns persisted chat history (`conversation_turns`) for a session in **chronological order (oldest-first)** so the frontend can hydrate transcripts across page reloads.

**Query Parameters:**
- `session_id` (`string`, optional, default `"student_default"`): Non-blank session identifier.
- `limit` (`int`, optional, default `30`): Maximum number of recent turns to return, bounded in `[1, 100]`.

**Response (`200 OK`):**
```json
{
  "session_id": "student_default",
  "turns": [
    {
      "id": "turn_01JUser1",
      "session_id": "student_default",
      "role": "user",
      "content": "Can you explain eigenvalues simply?",
      "mood": "curious",
      "created_at": "2026-12-20T10:15:00Z"
    },
    {
      "id": "turn_01JRebot1",
      "session_id": "student_default",
      "role": "assistant",
      "content": "Think of an eigenvector as a direction that only stretches, never rotates, when a matrix acts on it. Want to try a 1-line check-in?",
      "mood": "curious",
      "created_at": "2026-12-20T10:15:03Z"
    }
  ]
}
```
- Empty or unknown sessions return `200 OK` with `"turns": []`.
- Returns `422 Unprocessable Entity` if `session_id` is blank or `limit` is outside `[1, 100]`.

---

## 4. Memory Dashboard Endpoints

### `GET /v1/memory`
Returns all persisted memories and current `PersonalityState` for a session.

**Query Parameters:**
- `session_id` (`string`, default `"student_default"`)

**Response (`200 OK`):**
```json
{
  "session_id": "student_default",
  "memories": [
    {
      "id": "mem_01JName",
      "session_id": "student_default",
      "category": "profile",
      "key": "name",
      "value": "Aarav",
      "confidence": 0.99,
      "updated_at": "2026-12-17T11:30:00Z"
    }
  ],
  "personality_state": {
    "session_id": "student_default",
    "mood": "encouraging",
    "energy": 72,
    "playfulness": 68,
    "warmth": 85,
    "updated_at": "2026-12-17T11:30:00Z"
  }
}
```

### `GET /v1/memory/welcome`
The Today page's one-line welcome under REBOT. Uses the newest memory whose key is `name` (any category), tidied to at most 40 characters.

**Query params:** `session_id` (default `student_default`; blank is `422`).

**Response:**
```json
{
  "session_id": "student_default",
  "name": "Nidhi",
  "text": "Hello Nidhi, Welcome back!"
}
```
With no remembered name, `name` is `null` and `text` is `"Hi there! I'm REBOT."` (a first visit: nobody to welcome back yet). The memory-grounded greeting (`GET /v1/proactive`) is unchanged and still opens the Study chat.


### `POST /v1/memory`
Creates or upserts a memory fact by `(session_id, key)`.

**Request:**
```json
{
  "session_id": "student_default",
  "category": "preference",
  "key": "favorite_music",
  "value": "lo-fi beats",
  "confidence": 1.0
}
```
- `confidence` (`float`, optional, default `1.0`): Bounded in `[0.0, 1.0]`.

**Response (`201 Created`):**
```json
{
  "memory": {
    "id": "mem_01JMusic",
    "session_id": "student_default",
    "category": "preference",
    "key": "favorite_music",
    "value": "lo-fi beats",
    "confidence": 1.0,
    "updated_at": "2026-12-17T11:35:00Z"
  }
}
```

### `PATCH /v1/memory/{memory_id}`
Updates an existing memory's `value` (and optionally `category`). Returns `404 Not Found` if `memory_id` does not exist.

**Request:**
```json
{
  "value": "Differential Equations",
  "category": "subject"
}
```

**Response (`200 OK`):**
```json
{
  "memory": {
    "id": "mem_01JSubj",
    "session_id": "student_default",
    "category": "subject",
    "key": "current_subject",
    "value": "Differential Equations",
    "confidence": 1.0,
    "updated_at": "2026-12-17T11:36:00Z"
  }
}
```

### `DELETE /v1/memory/{memory_id}`
Deletes a single memory record. Returns `404 Not Found` if `memory_id` does not exist.

**Response (`200 OK`):**
```json
{
  "deleted": true,
  "id": "mem_01JSubj"
}
```

### `DELETE /v1/memory`
Clears all stored memories for a specific session (used by the Memory Dashboard "Reset All" action). Requires `session_id` query parameter to prevent accidental cross-session wipes.

**Query Parameters:**
- `session_id` (`string`, required)

**Response (`200 OK`):**
```json
{
  "session_id": "student_default",
  "deleted_count": 4
}
```

---

## 5. Student Activities: Focus Mode & Simon Says Endpoints

### `GET /v1/focus/presets`
The Pomodoro options on the Focus page: each is a focus sprint and the break offered after it. The frontend has the same options built in, so the page still works if this call fails.

**Response `200 OK`:**
```json
{
  "presets": [
    { "id": "25-5", "focus_minutes": 25, "break_minutes": 5, "label": "Pomodoro" },
    { "id": "45-5", "focus_minutes": 45, "break_minutes": 5, "label": "Deep work" },
    { "id": "50-10", "focus_minutes": 50, "break_minutes": 10, "label": "Long" },
    { "id": "90-15", "focus_minutes": 90, "break_minutes": 15, "label": "Flow" }
  ],
  "default_id": "25-5"
}
```
- Starting a sprint sends `focus_minutes * 60` as `duration_sec` to `POST /v1/focus/start`; the break is not logged on the server.

### `POST /v1/focus/start`
Starts and persists a new focus sprint record.

**Request:**
```json
{
  "session_id": "student_default",
  "duration_sec": 1500,
  "topic": "Linear Algebra"
}
```
- `duration_sec` (`int`, required): Must be `>= 1` (e.g., `1500` for the 25/5 Pomodoro, `2700` for 45/5).
- `topic` (`string | null`, optional): Study subject for the sprint.

**Response (`201 Created`):**
```json
{
  "focus_id": "foc_01JSprint",
  "session_id": "student_default",
  "status": "in_progress",
  "duration_sec": 1500,
  "topic": "Linear Algebra",
  "started_at": "2026-12-17T11:40:00Z"
}
```

### `POST /v1/focus/complete`
Marks a focus sprint as completed or cancelled and updates persistent study streak memories when `completed: true`. Returns `404 Not Found` if `focus_id` does not exist.

**Request:**
```json
{
  "session_id": "student_default",
  "focus_id": "foc_01JSprint",
  "completed": true
}
```

**Response (`200 OK`):**
```json
{
  "focus_id": "foc_01JSprint",
  "status": "completed",
  "completed_sprints_total": 3,
  "memory_updates": [
    {
      "id": "mem_01JFoc",
      "session_id": "student_default",
      "category": "focus_stat",
      "key": "completed_focus_sprints",
      "value": "3",
      "confidence": 1.0,
      "updated_at": "2026-12-17T12:05:00Z"
    }
  ]
}
```

### `POST /v1/focus/checkin`
Records the student's post-sprint goal check-in on a focus session in `focus_sessions` and updates persistent study memories:
- When `achieved: true`: upserts a milestone memory (`category: "focus_stat"`, `key: "last_completed_goal"`, `value: topic` or `"Completed focus sprint"`).
- When `achieved: false` and `topic` is non-empty: upserts `weak_topic` (`category: "subject"`, `key: "weak_topic"`, `value: topic`) so REBOT proactively offers spaced-repetition help in chat and session greetings.

Returns `404 Not Found` if `focus_id` does not exist for `session_id`.

**Request:**
```json
{
  "session_id": "student_default",
  "focus_id": "foc_01JSprint",
  "topic": "Linear Algebra",
  "achieved": false
}
```
- `session_id` (`string`, required): Non-blank session identifier.
- `focus_id` (`string`, required): Non-blank focus sprint identifier returned by `POST /v1/focus/start`.
- `topic` (`string | null`, optional): Study topic for the check-in (`max_length: 120`, blank treated as `null`).
- `achieved` (`bool`, required): Whether the student completed their goal for the sprint.

**Response (`200 OK`):**
```json
{
  "focus_id": "foc_01JSprint",
  "achieved": false,
  "memory_updates": [
    {
      "id": "mem_01JWeak",
      "session_id": "student_default",
      "category": "subject",
      "key": "weak_topic",
      "value": "Linear Algebra",
      "confidence": 0.9,
      "updated_at": "2026-12-20T12:06:00Z"
    }
  ]
}
```

### `POST /v1/games/simon/result`
Records a *Simon Says* game outcome and upserts high score / last game memory facts so `GET /v1/proactive` can reference them in future sessions.

**Request:**
```json
{
  "session_id": "student_default",
  "won": true,
  "score": 5,
  "rounds": 5
}
```
- `score` (`int`, required): Must be `>= 0`.
- `rounds` (`int`, required): Must be `>= 0`.

**Response (`201 Created`):**
```json
{
  "game_id": "gam_01JSimon",
  "session_id": "student_default",
  "recorded": true,
  "high_score": 5,
  "memory_updates": [
    {
      "id": "mem_01JGame",
      "session_id": "student_default",
      "category": "game_result",
      "key": "last_simon_says",
      "value": "Student won (score 5, 5 rounds)",
      "confidence": 1.0,
      "updated_at": "2026-12-17T12:10:00Z"
    }
  ]
}
```

---

## 6. Standard Error Responses

- **`400 Bad Request`:** Returned when a valid request cannot be completed due to business rules (e.g., `POST /v1/store/buy` when wallet coins are insufficient):
  ```json
  {
    "detail": "Need 40 more coins to unlock Star Halo.",
    "coins_needed": 40,
    "coins": 80,
    "price": 120
  }
  ```
- **`403 Forbidden`:** Returned when attempting to equip an item the session does not own (`POST /v1/store/equip`):
  ```json
  {
    "detail": "Item 'helm_star' is not owned by session 'student_default'."
  }
  ```
- **`404 Not Found`:** Returned when a referenced resource (`memory_id`, `focus_id`, `item_id`) does not exist (including `POST /v1/focus/complete` and `POST /v1/focus/checkin` when `focus_id` is missing for `session_id`):
  ```json
  {
    "detail": "Focus session 'foc_missing' not found for session 'student_default'."
  }
  ```
- **`409 Conflict`:** Returned on duplicate purchase attempts (`POST /v1/store/buy` for an already owned item — students are never charged twice) or when a Weekly Rest Day has already been claimed within the 7-day window (`POST /v1/streaks/rest-day`):
  ```json
  {
    "detail": "Item 'helm_star' is already owned by session 'student_default'."
  }
  ```
- **`422 Unprocessable Entity`:** FastAPI/Pydantic automatic validation error when required fields are missing or out of bounds (e.g., `score < 0`, missing `session_id` on `DELETE /v1/memory`, `GET /v1/turns` with `limit < 1` or `limit > 100`, `POST /v1/focus/checkin` with missing `achieved` or `topic > 120` chars, or an invalid `WearableSlot` on `POST /v1/store/unequip`).

### `GET /v1/breaks/config`
Settings for the Study card's **Break** window: the break lengths the student can pick and the tune that plays on a loop (while REBOT does the horse-riding dance) when the break is over. The frontend has the same defaults built in, so a break still works if this call fails.

**Response `200 OK`:**
```json
{
  "durations_minutes": [2, 5, 10, 15],
  "song": { "title": "Break tune", "artist": "", "audio_url": "/audio/break-tune.m4a" }
}
```
- The default tune is a file that ships with the frontend, so it plays offline too. If it can't play, the window says so and REBOT still dances.
- `audio_url` is the file to play: a path on the frontend's own site (the default, `/audio/break-tune.m4a`, lives in `frontend/public/audio/`) or an `https://` URL. It loops until the student presses **Stop the music** or **Back to studying**.
- `REBOT_BREAK_SONG_URL` (with optional `REBOT_BREAK_SONG_TITLE` and `REBOT_BREAK_SONG_ARTIST`) swaps the tune. Anything that isn't a site path or an `https://` URL is ignored.

---

## 7. REBOT Store, Wardrobe & Coin Economy

All store state is scoped by `session_id` (`student_default` by default) and persisted in SQLite (`student_wallet`, `owned_items`, `equipped_items`, `custom_paint`, `coin_transactions`). Calling `DELETE /v1/memory?session_id=...` clears the session's wallet, owned/equipped items, coin ledger, and streak state atomically alongside memories and turns (while still returning `"deleted_count"` for memories).

### 7.1 Shared Store Enums & Schemas

#### `WearableSlot` & `StoreCategory`

| Type | Allowed Values | Rules |
| :--- | :--- | :--- |
| **`WearableSlot`** (7) | `"head"`, `"face"`, `"back"`, `"body"`, `"hand"`, `"color"`, `"world"` | Strictly **1 active item per slot**. Equipping (or buying) a new item in a slot automatically replaces any previously equipped item in that slot. `"hand"` is something REBOT holds (a bat, a wand, a mug). |
| **`StoreCategory`** (5) | `"helmets"`, `"outfits"`, `"accessories"`, `"colors"`, `"world"` | UI filter categories (the Wardrobe labels `"helmets"` as "Headwear"). `"accessories"` covers the `"face"`, `"back"` and `"hand"` slots. |
| **`StoreBadge`** (3) | `"starter"`, `"rare"`, `"legendary"` | Rarity/progression badge shown on Store cards. |

#### `StoreItem`
```json
{
  "id": "helm_star",
  "name": "Star Halo",
  "description": "A golden ring with a spinning star above REBOT's head.",
  "category": "helmets",
  "slot": "head",
  "price": 120,
  "asset_key": "star_helmet",
  "color_hex": null,
  "badge": "rare",
  "theme": "space",
  "customizable": false
}
```
- `color_hex` (`string | null`): 6-digit hex color (e.g., `"#A78BFA"`) for `"color"` slot theme overrides; `null` for non-color items and for the Paint Studio (its colour is the student's, see `custom_color_hex`).
- `theme` (`string | null`): the id of the `StoreTheme` this item belongs to, or `null`.
- `customizable` (`boolean`, default `false`): `true` only for the Paint Studio (`color_custom`), whose colour the student picks with `POST /v1/store/paint`.

#### `StoreTheme`
A themed set the Wardrobe can try on in one go. Its pieces are the items whose `theme` is its `id`.
```json
{
  "id": "cricket",
  "name": "Cricket",
  "description": "Padded up and ready to bat.",
  "accent_hex": "#1E3A8A"
}
```

#### Catalog, Themes & Pricing Alignment
Prices are tuned to the 60-minute daily streak milestones: starter items unlock within a few days (3-day milestone, `50` bonus), rare items around the 7- and 12-day milestones (`120` / `200`), and legendary items reward a 30-day streak (`600`). The original 11 items keep their ids, prices and `asset_key`s (so wardrobes already bought still load), with refreshed names.

| Theme | Name | Description | Accent |
| :--- | :--- | :--- | :--- |
| `cricket` | Cricket | Padded up and ready to bat. | `#1E3A8A` |
| `football` | Football | Boots laced, kit on, goal in sight. | `#16A34A` |
| `basketball` | Basketball | Courtside cool with a jump shot. | `#EA580C` |
| `space` | Space | Mission control, REBOT is go for launch. | `#4338CA` |
| `scholar` | Scholar | Top of the class, from glasses to gown. | `#B45309` |
| `superhero` | Superhero | Saving the day, one problem at a time. | `#DC2626` |
| `rockstar` | Rock Star | Shades on, mic up, encore please. | `#7C3AED` |
| `chef` | Chef | Cooking up good grades. | `#F97316` |
| `wizard` | Wizard | Study spells and a little magic. | `#6D28D9` |
| `royal` | Royal | Crowned for an unbroken streak. | `#CA8A04` |

| Item ID | Name | Category | Slot | Price | Theme | Badge |
| :--- | :--- | :--- | :--- | ---: | :--- | :--- |
| `face_focus_glasses` | Study Glasses | `"accessories"` | `"face"` | `40` | `scholar` | `"starter"` |
| `face_star_visor` | Star Visor | `"accessories"` | `"face"` | `50` | `space` | `"starter"` |
| `color_nebula_violet` | Nebula Violet | `"colors"` | `"color"` | `60` | — | `"starter"` |
| `color_emerald_glow` | Emerald Glow | `"colors"` | `"color"` | `80` | — | `"starter"` |
| `helm_scholar_beanie` | Cozy Beanie | `"helmets"` | `"head"` | `90` | — | `"starter"` |
| `helm_star` | Star Halo | `"helmets"` | `"head"` | `120` | `space` | `"rare"` |
| `world_desk_plant` | Cozy Desk Plant | `"world"` | `"world"` | `150` | — | `"starter"` |
| `back_study_jetpack` | Rocket Jetpack | `"accessories"` | `"back"` | `200` | `space` | `"rare"` |
| `body_scholar_jacket` | Varsity Jacket | `"outfits"` | `"body"` | `240` | `scholar` | `"rare"` |
| `body_galaxy_suit` | Galaxy Suit | `"outfits"` | `"body"` | `600` | `space` | `"legendary"` |
| `world_aura_observatory` | Star Orbit | `"world"` | `"world"` | `600` | `space` | `"legendary"` |
| `color_custom` | Paint Studio (customizable) | `"colors"` | `"color"` | `120` | — | `"rare"` |
| `color_coral` | Coral | `"colors"` | `"color"` | `50` | — | `"starter"` |
| `color_sky` | Sky Blue | `"colors"` | `"color"` | `50` | — | `"starter"` |
| `color_sunshine` | Sunshine | `"colors"` | `"color"` | `50` | — | `"starter"` |
| `color_bubblegum` | Bubblegum | `"colors"` | `"color"` | `60` | — | `"starter"` |
| `color_midnight` | Midnight | `"colors"` | `"color"` | `70` | — | `"starter"` |
| `color_gold` | Gold | `"colors"` | `"color"` | `140` | — | `"rare"` |
| `helm_cricket` | Cricket Helmet | `"helmets"` | `"head"` | `110` | `cricket` | `"starter"` |
| `body_cricket_whites` | Cricket Whites | `"outfits"` | `"body"` | `150` | `cricket` | `"starter"` |
| `hand_cricket_bat` | Cricket Bat | `"accessories"` | `"hand"` | `80` | `cricket` | `"starter"` |
| `world_cricket_stumps` | Stumps & Bails | `"world"` | `"world"` | `100` | `cricket` | `"starter"` |
| `helm_sweatband` | Sports Headband | `"helmets"` | `"head"` | `50` | `football` | `"starter"` |
| `body_football_kit` | Football Kit | `"outfits"` | `"body"` | `140` | `football` | `"starter"` |
| `hand_football` | Football | `"accessories"` | `"hand"` | `60` | `football` | `"starter"` |
| `world_football_goal` | Mini Goal | `"world"` | `"world"` | `130` | `football` | `"starter"` |
| `helm_courtside_cap` | Courtside Cap | `"helmets"` | `"head"` | `70` | `basketball` | `"starter"` |
| `body_basketball_jersey` | Hoops Jersey | `"outfits"` | `"body"` | `140` | `basketball` | `"starter"` |
| `hand_basketball` | Basketball | `"accessories"` | `"hand"` | `60` | `basketball` | `"starter"` |
| `world_basketball_hoop` | Hoop | `"world"` | `"world"` | `130` | `basketball` | `"starter"` |
| `helm_grad_cap` | Graduation Cap | `"helmets"` | `"head"` | `110` | `scholar` | `"starter"` |
| `back_backpack` | School Backpack | `"accessories"` | `"back"` | `90` | `scholar` | `"starter"` |
| `hand_book` | Favourite Book | `"accessories"` | `"hand"` | `50` | `scholar` | `"starter"` |
| `world_book_tower` | Book Tower | `"world"` | `"world"` | `80` | `scholar` | `"starter"` |
| `face_hero_mask` | Hero Mask | `"accessories"` | `"face"` | `60` | `superhero` | `"starter"` |
| `back_hero_cape` | Hero Cape | `"accessories"` | `"back"` | `160` | `superhero` | `"rare"` |
| `body_hero_suit` | Hero Suit | `"outfits"` | `"body"` | `220` | `superhero` | `"rare"` |
| `face_cool_shades` | Cool Shades | `"accessories"` | `"face"` | `60` | `rockstar` | `"starter"` |
| `back_guitar` | Electric Guitar | `"accessories"` | `"back"` | `180` | `rockstar` | `"rare"` |
| `hand_microphone` | Microphone | `"accessories"` | `"hand"` | `70` | `rockstar` | `"starter"` |
| `world_speaker` | Stage Speaker | `"world"` | `"world"` | `110` | `rockstar` | `"starter"` |
| `helm_chef_hat` | Chef's Hat | `"helmets"` | `"head"` | `80` | `chef` | `"starter"` |
| `body_chef_apron` | Chef's Apron | `"outfits"` | `"body"` | `100` | `chef` | `"starter"` |
| `hand_whisk` | Whisk | `"accessories"` | `"hand"` | `40` | `chef` | `"starter"` |
| `helm_wizard_hat` | Wizard Hat | `"helmets"` | `"head"` | `120` | `wizard` | `"rare"` |
| `body_wizard_robe` | Wizard Robe | `"outfits"` | `"body"` | `200` | `wizard` | `"rare"` |
| `hand_magic_wand` | Magic Wand | `"accessories"` | `"hand"` | `90` | `wizard` | `"starter"` |
| `helm_crown` | Royal Crown | `"helmets"` | `"head"` | `300` | `royal` | `"legendary"` |
| `back_royal_cape` | Royal Cape | `"accessories"` | `"back"` | `250` | `royal` | `"legendary"` |
| `hand_scepter` | Scepter | `"accessories"` | `"hand"` | `150` | `royal` | `"rare"` |
| `helm_party_hat` | Party Hat | `"helmets"` | `"head"` | `50` | — | `"starter"` |
| `helm_flower_crown` | Flower Crown | `"helmets"` | `"head"` | `90` | — | `"starter"` |
| `face_heart_glasses` | Heart Glasses | `"accessories"` | `"face"` | `60` | — | `"starter"` |
| `back_angel_wings` | Angel Wings | `"accessories"` | `"back"` | `260` | — | `"legendary"` |
| `body_cozy_hoodie` | Cozy Hoodie | `"outfits"` | `"body"` | `120` | — | `"starter"` |
| `hand_cocoa_mug` | Cocoa Mug | `"accessories"` | `"hand"` | `40` | — | `"starter"` |
| `world_desk_lamp` | Desk Lamp | `"world"` | `"world"` | `90` | — | `"starter"` |

*(Exact catalog items live in the backend central economy config; every item must supply all `StoreItem` fields and valid `slot` / `category` / `badge` values.)*

#### Optional Inline `ReactionPayload`
Store and Focus/Streak endpoints may include an optional `reaction` object generated by `RebotService` + `agents/` (falling back safely to `SAFE_FALLBACK_BEHAVIOR` or `null` when offline):
```json
{
  "dialogue": "Ooh, the Star Halo! I love it—thank you!",
  "validation_status": "passed",
  "behavior": {
    "behavior_id": "beh_store_buy_01",
    "name": "store_purchase_celebration",
    "version": "1.0",
    "trigger": {
      "type": "proactive_memory",
      "condition": "store_purchase"
    },
    "mood_tag": "excited",
    "dialogue": "Ooh, the Star Halo! I love it—thank you!",
    "keyframes": [
      {
        "eyes": "excited",
        "tilt_deg": -8,
        "color": "#F59E0B",
        "sound": "fanfare",
        "duration_ms": 600
      }
    ]
  }
}
```

### 7.2 Store Endpoints

### `GET /v1/store/catalog`
Returns the full Store catalog alongside category and slot metadata.

**Response (`200 OK`):**
```json
{
  "items": [
    {
      "id": "helm_star",
      "name": "Star Halo",
      "description": "A golden ring with a spinning star above REBOT's head.",
      "category": "helmets",
      "slot": "head",
      "price": 120,
      "asset_key": "star_helmet",
      "color_hex": null,
      "badge": "rare",
      "theme": "space",
      "customizable": false
    }
  ],
  "categories": ["helmets", "outfits", "accessories", "colors", "world"],
  "slots": ["head", "face", "back", "body", "hand", "color", "world"],
  "themes": [
    { "id": "cricket", "name": "Cricket", "description": "Padded up and ready to bat.", "accent_hex": "#1E3A8A" }
  ]
}
```

### `GET /v1/store/state`
Returns the student's current coin balance, unlocked wardrobe (`owned_items`), currently equipped item ID per slot, and `custom_color_hex`: the colour picked in the Paint Studio (`"#RRGGBB"`), or `null` if none yet. Every store response that carries wallet state carries this field.

**Query Parameters:**
- `session_id` (`string`, optional, default `"student_default"`)

**Response (`200 OK`):**
```json
{
  "session_id": "student_default",
  "coins": 140,
  "owned_items": ["face_star_visor", "helm_star"],
  "equipped_items": {
    "head": "helm_star",
    "face": "face_star_visor",
    "back": null,
    "body": null,
    "hand": null,
    "color": null,
    "world": null
  },
  "custom_color_hex": null
}
```

### `POST /v1/store/buy`
Atomically purchases an item: verifies existence (`404`), ensures not already owned (`409` — never pay twice), verifies `coins >= item.price` (`400` with `coins_needed`), deducts coins, records ownership + transaction ledger, equips into `item.slot` (replacing any prior item in that slot), and returns updated state plus optional celebration `reaction`.

**Request:**
```json
{
  "session_id": "student_default",
  "item_id": "helm_star"
}
```

**Response (`200 OK`):**
```json
{
  "session_id": "student_default",
  "coins": 20,
  "owned_items": ["face_star_visor", "helm_star"],
  "equipped_items": {
    "head": "helm_star",
    "face": "face_star_visor",
    "back": null,
    "body": null,
    "hand": null,
    "color": null,
    "world": null
  },
  "custom_color_hex": null,
  "purchased_item": {
    "id": "helm_star",
    "name": "Star Halo",
    "description": "A golden ring with a spinning star above REBOT's head.",
    "category": "helmets",
    "slot": "head",
    "price": 120,
    "asset_key": "star_helmet",
    "color_hex": null,
    "badge": "rare",
    "theme": "space",
    "customizable": false
  },
  "replaced_item_id": null,
  "reaction": null
}
```
- **Errors:**
  - `404 Not Found`: unknown `item_id`.
  - `409 Conflict`: item is already in `owned_items` (prevents double-charging).
  - `400 Bad Request`: insufficient coins (`{ "detail": "...", "coins_needed": int, "coins": int, "price": int }`).

### `POST /v1/store/equip`
Equips an **already owned** item at **0 coin cost** (`equipped_items[item.slot] = item_id`), replacing any previous item in that slot.

**Request:**
```json
{
  "session_id": "student_default",
  "item_id": "helm_star"
}
```

**Response (`200 OK`):**
```json
{
  "session_id": "student_default",
  "coins": 20,
  "owned_items": ["face_star_visor", "helm_star"],
  "equipped_items": {
    "head": "helm_star",
    "face": "face_star_visor",
    "back": null,
    "body": null,
    "hand": null,
    "color": null,
    "world": null
  },
  "custom_color_hex": null,
  "equipped_item_id": "helm_star",
  "replaced_item_id": null,
  "reaction": null
}
```
- **Errors:**
  - `404 Not Found`: unknown `item_id`.
  - `403 Forbidden`: student does not own `item_id`.

### `POST /v1/store/unequip`
Clears an active slot (`equipped_items[slot] = null`). The item remains in `owned_items` so the student can re-wear it anytime for free.

**Request:**
```json
{
  "session_id": "student_default",
  "slot": "head"
}
```

**Response (`200 OK`):**
```json
{
  "session_id": "student_default",
  "coins": 20,
  "owned_items": ["face_star_visor", "helm_star"],
  "equipped_items": {
    "head": null,
    "face": "face_star_visor",
    "back": null,
    "body": null,
    "hand": null,
    "color": null,
    "world": null
  },
  "custom_color_hex": null,
  "slot": "head",
  "unequipped_item_id": "helm_star"
}
```

### `POST /v1/store/paint`
Sets REBOT's colour in the Paint Studio and wears it, at **0 coin cost**. The Paint Studio (`color_custom`) must be owned first (bought once with `POST /v1/store/buy`); after that, any colour can be painted any number of times. The colour is stored upper-case and the studio is equipped into the `"color"` slot, replacing any other colour.

**Request:**
```json
{
  "session_id": "student_default",
  "color_hex": "#14b8a6"
}
```
- `color_hex`: exactly `#` plus 6 hex digits (`^#[0-9A-Fa-f]{6}$`).

**Response (`200 OK`):** the wallet state plus `replaced_item_id` (the colour item it replaced, or `null`).
```json
{
  "session_id": "student_default",
  "coins": 540,
  "owned_items": ["color_custom"],
  "equipped_items": {
    "head": null,
    "face": null,
    "back": null,
    "body": null,
    "hand": null,
    "color": "color_custom",
    "world": null
  },
  "custom_color_hex": "#14B8A6",
  "replaced_item_id": null
}
```
- **Errors:**
  - `403 Forbidden`: the Paint Studio isn't owned yet.
  - `422 Unprocessable Entity`: `color_hex` isn't a 6-digit hex colour.

### `POST /v1/store/react` *(Optional Agent Nudge/Reaction Endpoint)*
Generates an on-demand REBOT `ReactionPayload` for Store events such as clicking or previewing a locked item (`"too_expensive_nudge"`) without mutating wallet or wardrobe state.

**Request:**
```json
{
  "session_id": "student_default",
  "kind": "too_expensive_nudge",
  "item_id": "helm_star"
}
```
- `kind` (`"purchase" | "too_expensive_nudge" | "equip"`): Reaction event type.

**Response (`200 OK`):** Returns a `ReactionPayload` (`{ dialogue, validation_status, behavior }`).

---

## 8. Focus Coins, Daily 60m Goal & Streak Milestones

### 8.1 Economy & Milestone Configuration Table

| Setting | Default Value | Rule / Purpose |
| :--- | :--- | :--- |
| **`DAILY_GOAL_MINUTES`** | `60` | Daily focused study target; accumulates across multiple completed sessions in the same local calendar day (`today_date`). |
| **`COINS_PER_25M`** | `20` | Standard Pomodoro reward (`25` min -> `+20` coins). Scaled proportionally for other valid completed durations (`REBOT_ALLOW_DEMO_FAST_COINS=true` allows short live-demo presets to earn demo coins cleanly). |
| **Anti-Cheat Active Study Guard** | Enabled by default | Only valid `in_progress -> completed` focus sprints earn minutes and coins. Credited seconds use real elapsed duration `min(duration_sec, now - started_at)` (unless `REBOT_ALLOW_DEMO_FAST_COINS=true`). Cancelled, missing, or already-completed sessions earn `0`. |
| **`COMEBACK_BONUS_COINS`** | `15` | Encouraging one-time bonus awarded once when a student restarts after an uncovered streak break. |
| **`REST_DAY_WINDOW_DAYS`** | `7` | Students may activate 1 protected **Weekly Rest Day** per 7-day window without breaking their streak. |

#### One-Time Streak Milestones (`STREAK_MILESTONES`)
Claimed milestones are stored in `claimed_milestones` (`int[]`) per session so bonus coins and freezes are **strictly one-time** (never farmable by breaking and re-reaching a milestone).

| Streak Days | Bonus Coins | Extra Unlock |
| :--- | :--- | :--- |
| `3` | `+50` | — |
| `7` | `+120` | `+1` Streak Freeze (`freezes_available`) |
| `12` | `+200` | — |
| `21` | `+350` | — |
| `30` | `+600` | — |
| `50` | `+1000` | — |
| `100` | `+2500` | — |

#### Missing-a-Day Policy
- Reaching `today_minutes >= DAILY_GOAL_MINUTES` (`60`) on a local calendar day marks that day complete (**at most once per calendar date**).
- Continuity from `last_goal_date` to `today_date`:
  1. Same date (`last_goal_date == today_date`): streak already counted today (`current_streak` unchanged; extra minutes/coins still accrue).
  2. Consecutive day (`today_date - last_goal_date == 1 day`): increments `current_streak` by `1`.
  3. Missed day(s): covered if a Weekly Rest Day (`last_rest_date`) bridges the gap or by automatically consuming `freezes_available` (1 freeze per uncovered missed day). If uncovered, `current_streak` resets to `1` and awards `COMEBACK_BONUS_COINS` (`+15`) once for that break (`comeback_bonus: 15`).

### 8.2 Local Timezone Midnight Rules
- Clients should send `local_date` (`YYYY-MM-DD` in the student's browser local timezone, e.g., `Intl.DateTimeFormat("en-CA").format(new Date())`) and optionally `timezone_offset_min` (`int`, offset from UTC in minutes) on `POST /v1/focus/complete`, `GET /v1/streaks`, and `POST /v1/streaks/rest-day`.
- If `local_date` is provided, the backend uses it as the authoritative calendar date (so an 11:50 PM sprint stays on the student's local day instead of shifting at UTC midnight). If `local_date` is omitted and `timezone_offset_min` is provided, the backend derives `local_date`; if both are omitted, it defaults to server UTC `YYYY-MM-DD` for full backward compatibility.

### 8.3 Focus Completion Extension & Streak Endpoints

### `POST /v1/focus/complete` *(Extended for Coins & Streaks)*
Preserves all existing fields in Section 5 (`focus_id`, `status`, `completed_sprints_total`, `memory_updates`) and adds optional local-timezone inputs and `reward_summary`.

**Extended Request:**
```json
{
  "session_id": "student_default",
  "focus_id": "foc_01JSprint",
  "completed": true,
  "local_date": "2026-12-20",
  "timezone_offset_min": 330
}
```
- `local_date` (`string | null`, optional): `YYYY-MM-DD` in the student's local timezone.
- `timezone_offset_min` (`int | null`, optional): Minutes offset from UTC (used only if `local_date` is omitted).

**Extended Response (`200 OK`):**
```json
{
  "focus_id": "foc_01JSprint",
  "status": "completed",
  "completed_sprints_total": 3,
  "memory_updates": [
    {
      "id": "mem_01JFoc",
      "session_id": "student_default",
      "category": "focus_stat",
      "key": "completed_focus_sprints",
      "value": "3",
      "confidence": 1.0,
      "updated_at": "2026-12-20T12:05:00Z"
    }
  ],
  "reward_summary": {
    "coins_earned": 20,
    "total_coins": 140,
    "minutes_added": 25,
    "today_minutes": 60,
    "daily_goal_minutes": 60,
    "daily_goal_just_completed": true,
    "streak": 7,
    "longest_streak": 7,
    "milestone_reached": 7,
    "milestone_bonus_coins": 120,
    "freeze_earned": 1,
    "freezes_available": 1,
    "comeback_bonus": 0,
    "next_milestone": {
      "days": 12,
      "bonus_coins": 200,
      "days_remaining": 5
    },
    "reaction": null
  }
}
```
- When `completed: false` (sprint cancelled), `reward_summary` either is `null` or reports `coins_earned: 0`, `minutes_added: 0`, and unchanged streak state.

### `GET /v1/streaks`
Returns the student's coin wallet summary, daily 60-minute progress, freeze & rest-day availability, claimed milestones, and next milestone target.

**Query Parameters:**
- `session_id` (`string`, optional, default `"student_default"`)
- `local_date` (`string | null`, optional, `YYYY-MM-DD`)
- `timezone_offset_min` (`int | null`, optional)

**Response (`200 OK`):**
```json
{
  "session_id": "student_default",
  "coins": 140,
  "current_streak": 7,
  "longest_streak": 7,
  "last_goal_date": "2026-12-20",
  "today_date": "2026-12-20",
  "today_minutes": 42,
  "daily_goal_minutes": 60,
  "coins_per_25_minutes": 20,
  "freezes_available": 1,
  "rest_day_available_this_week": true,
  "last_rest_date": null,
  "claimed_milestones": [3, 7],
  "next_milestone": {
    "days": 12,
    "bonus_coins": 200,
    "days_remaining": 5
  },
  "status_note": "18 minutes more and today counts!"
}
```
- `next_milestone` is `null` once all milestones (`100` days) have been claimed.
- `coins_per_25_minutes` is what a completed 25-minute focus sprint earns (`REBOT_COINS_PER_25M`, default `20`). The Study card shows it on **Start focus** ("+20 coins") and shows `today_minutes` of `daily_goal_minutes` as **Today's mission**.

### `POST /v1/streaks/rest-day`
Marks `local_date` (today) as the student's protected **Weekly Rest Day** so missing today's 60-minute goal does not break `current_streak`. Allowed once per `REST_DAY_WINDOW_DAYS` (`7` days).

**Request:**
```json
{
  "session_id": "student_default",
  "local_date": "2026-12-20",
  "timezone_offset_min": 330
}
```

**Response (`200 OK`):**
Returns the updated `GET /v1/streaks` payload shape (`rest_day_available_this_week: false`, `last_rest_date: "2026-12-20"`, informative `status_note`) plus optional `reaction` (`ReactionPayload | null`).
- **Errors:** `409 Conflict` if a Weekly Rest Day was already used within the last 7 days.

---

## 9. Layered SVG Dress-Up Coordinates & Agent Reaction Context

### 9.1 Shared SVG Coordinate Space & Z-Order Layering

`frontend/src/components/RebotRobot.tsx` renders REBOT inside a fixed coordinate box so every wearable overlay aligns across breakpoints and naturally inherits CSS head-tilt and breathing animations:

- **`VIEW_BOX`:** `"-28 0 456 460"` (`preserveAspectRatio="xMidYMax meet"`). Base character geometry spans `x = 0..400`, `y = 0..460`; `±28` horizontal padding keeps cat ears, headphones, and helmets inside view at full `±25°` tilt.
- **Anchor Landmarks (`RebotRobot.tsx`):**
  - Horizontal center: `x = 200`
  - Aura center: `(200, 205)`
  - Eye centers: left `(155, 208)`, right `(245, 208)`
  - Brows baseline: `y = 170`
  - Mouth center: `translate(200, 258)`
  - Torso / shoulder region: `y = 330..460`

#### Required Layer Render Order (Bottom to Top)

1. **`world` slot** — Stage backdrop elements behind REBOT (e.g., Cozy Desk Plant, Starry Window, Star Orbit) inside the stage / `<svg>` backdrop.
2. **REBOT Aura & Speaking Pulse** — Radial glow and `data-part="aura-pulse"`.
3. **`back` slot** — Wings, cape, or study jetpack rendered inside `.body` (`data-part="body"`) **behind** `<Body />`.
4. **REBOT Body Shell** — `<Body />` torso, shoulder pads, and heart-R chest plate (tinted by **`color` slot** theme override when equipped).
5. **`body` slot** — Jackets, outfits, or Galaxy Suit rendered inside `.body` **over** `<Body />`.
6. **REBOT Head & Hair Base** — Inside `.head` (`data-part="head"`): `<HairBack />`, `<Headband />`, skin oval, face details, `blush`, `Eye`s, brows, `mouth`, `<HairFront />`, `<Headphones />`.
7. **`face` slot** — Glasses or holographic visor rendered inside `.head` **over** eyes/hair-front so it tilts with REBOT's head.
8. **`head` slot** — Helmets, beanies, or Space Helmet rendered **topmost** inside `.head` **over** `<Headband />` / hair.

#### Temporary Preview vs. Permanent Wardrobe
- **Preview (`previewItems`, plus a Paint Studio colour):** Frontend-only ephemeral overlay rendered on top of `equippedItems`, **only on the Wardrobe's own REBOT**, with a `"Previewing, not bought yet"` banner. A whole theme can be tried on at once. Clicking **Cancel preview** or leaving the Wardrobe immediately clears the preview with zero backend mutations.
- **Permanent Wardrobe (`owned_items` / `equipped_items` / `custom_color_hex`):** Persisted in backend SQLite via `/v1/store/*` and restored across page reloads. Every REBOT on the site (Today, Study, Focus, the sidebar and the Wardrobe) wears exactly this, so a purchase or a new paint colour shows everywhere at once.
- **`hand` slot:** held items hang from REBOT's right hand in the 3D rig. The SVG fallback (used only without WebGL) draws no `hand` items and no Paint Studio colour beyond the tint.

### 9.2 Optional Agent Context & Reaction Entrypoints (`agents/` + `RebotService`)

**Strict `BehaviorJSON` Compatibility:** `BehaviorJSON` (`agents/src/schemas.py`) keeps `extra="forbid"`, the 10 `EyePreset` values, the 7 `SoundPreset` values, and the 7 `TriggerType` values completely unchanged.

#### Optional `extra_context` for `run_turn`, `stream_turn`, and `run_proactive_greeting`
`RebotService` may pass lightweight read-only snapshots alongside memories so REBOT naturally references coins, worn outfits, and streak progress without modifying `ChatRequest` schemas:
- **`store_context`**:
  ```json
  {
    "coins": 90,
    "worn_items": [
      { "slot": "head", "item_id": "helm_star", "name": "Star Halo" }
    ],
    "nearest_item": {
      "id": "back_study_jetpack",
      "name": "Rocket Jetpack",
      "price": 200,
      "coins_needed": 110
    }
  }
  ```
- **`streak_context`**:
  ```json
  {
    "current_streak": 6,
    "longest_streak": 6,
    "today_minutes": 42,
    "daily_goal_minutes": 60,
    "freezes_available": 0,
    "next_milestone": {
      "days": 7,
      "bonus_coins": 120,
      "days_remaining": 1
    }
  }
  ```

#### Dedicated Orchestrator Reaction Functions (`agents/src/orchestrator.py`)
Both entrypoints remain pure Python (zero FastAPI/HTTP/SQLite imports in `agents/src/`), run `AuthorAgent -> TesterAgent` (up to 3 retries + `SAFE_FALLBACK_BEHAVIOR`), and return `{ run_id, dialogue, validation_status, retry_count, behavior, trace }`:

1. **`run_store_reaction(event, memories, personality_state)`**
   - `event.kind`: `"purchase" | "too_expensive_nudge" | "equip"`
   - Optional `event` fields: `item_name`, `slot`, `price`, `coins`, `coins_needed`
2. **`run_streak_reaction(event, memories, personality_state)`**
   - `event.kind`: `"daily_progress" | "goal_completed" | "milestone_reached" | "streak_comeback" | "rest_day"`
   - Optional `event` fields: `current_streak`, `today_minutes`, `daily_goal_minutes`, `coins_earned`, `milestone_days`, `milestone_bonus`, `freeze_earned`, `comeback_bonus`, `next_milestone_days`

---

## 10. Generic Games, High Scores, Quiz Generation & Coin Hook

This section extends Section 5 to support a modular games registry (`simon_says`, `star_match`, `quiz_dash`, and future games) while keeping `POST /v1/games/simon/result` **100% backward-compatible**.

### 10.1 Games Economy & Config Defaults (`backend/app/economy_config.py`)

| Setting | Default | Rule / Guarantee |
| :--- | :--- | :--- |
| **`GAME_COMPLETION_COINS`** | `5` | Small positive-only reward for completing a mini-game, credited via `credit_coins_on_conn()` into `student_wallet` (same currency system as Focus/Wardrobe; **no parallel currency**). Subject to a non-farmable daily cap/rate guard defined in `economy_config.py` (e.g., capped daily game awards per session/local day) so games cannot be spammed to farm Wardrobe items. |
| **`FOCUS_CAM_BONUS_COINS`** | `5` | Optional positive-only bonus for a completed Focus sprint when the student opted into Focus Camera (`focus_cam_active: true`). **Zero-penalty rule:** disabling Focus Cam or triggering check-ins never deducts coins or breaks streaks. |

#### Optional Backward-Compatible Extension on `POST /v1/focus/complete`
- Request may include optional `"focus_cam_active": false` (`bool`, default `false`).
- When `completed: true` and `focus_cam_active: true`, the backend may add `FOCUS_CAM_BONUS_COINS` via `credit_coins_on_conn()` (included in `reward_summary.coins_earned` / `total_coins`). Cancelled sprints still earn `0`.

### 10.2 `POST /v1/games/result`
Records the result of any registered mini-game in `game_scores`, computes `high_score` and `best_metric`, optionally credits `GAME_COMPLETION_COINS` (respecting the non-farmable cap), and upserts `game_result` memories (`last_simon_says` / `simon_high_score` for `simon_says`, or `last_<game_type>` / `<game_type>_high_score` for other games).

- **`POST /v1/games/simon/result` remains unchanged** and continues returning its exact Section 5 response for all existing callers and tests.
- `game_type` validation: lowercase slug matching `^[a-z0-9_]{1,40}$` (e.g., `"simon_says"`, `"star_match"`, `"quiz_dash"`).
- `metadata` validation: optional small flat JSON object (`max 8 keys`, scalar values only: `str <= 64`, `int`, `float`, `bool`, `null`). Reject URLs, base64 strings, blobs, or oversized payloads with `422`.
- **SQLite migration note (PR-29):** `game_scores` currently has `(id, session_id, game_type, won, score, rounds, played_at)`. Add an idempotent `metadata_json TEXT` column migration in `init_db()` (matching the existing `_FOCUS_SESSION_MIGRATIONS` pattern in `backend/app/db.py`) to persist `metadata` / compute `best_metric`.

**Request:**
```json
{
  "session_id": "student_default",
  "game_type": "star_match",
  "won": true,
  "score": 120,
  "rounds": 14,
  "metadata": {
    "grid": "4x3",
    "moves": 14,
    "elapsed_sec": 38
  },
  "local_date": "2026-12-22",
  "timezone_offset_min": 330
}
```
- `session_id` (`string`, required): Non-blank session identifier.
- `game_type` (`string`, required): Slug matching `^[a-z0-9_]{1,40}$`.
- `won` (`bool`, required): Whether the student finished/won the game.
- `score` (`int`, required): Must be `>= 0`.
- `rounds` (`int`, required): Must be `>= 0` (moves/rounds/questions answered).
- `metadata` (`object | null`, optional): Small flat game-specific metrics (e.g., `grid`, `moves`, `elapsed_sec`, `best_streak`, `topic`).
- `local_date` (`string | null`, optional): `YYYY-MM-DD` for daily coin cap scoping (same rules as Section 8.2).
- `timezone_offset_min` (`int | null`, optional): UTC offset in minutes when `local_date` is omitted.

**Response (`201 Created`):**
```json
{
  "game_id": "gam_01JStar",
  "session_id": "student_default",
  "game_type": "star_match",
  "recorded": true,
  "high_score": 120,
  "best_metric": {
    "moves": 14,
    "elapsed_sec": 38
  },
  "coins_earned": 5,
  "total_coins": 145,
  "memory_updates": [
    {
      "id": "mem_01JStarLast",
      "session_id": "student_default",
      "category": "game_result",
      "key": "last_star_match",
      "value": "Student won (score 120, 14 rounds)",
      "confidence": 1.0,
      "updated_at": "2026-12-22T12:10:00Z"
    }
  ]
}
```
- `coins_earned` is `0` if the daily game-coin cap has been reached (never negative).
- `best_metric` is an optional summary object (`null` if no extra metrics are recorded).

### 10.3 `GET /v1/games/high-scores`
Returns per-game best scores and play counts for the Games page card grid.

**Query Parameters:**
- `session_id` (`string`, optional, default `"student_default"`).

**Response (`200 OK`):**
```json
{
  "session_id": "student_default",
  "scores": {
    "simon_says": {
      "game_type": "simon_says",
      "high_score": 6,
      "plays": 4,
      "wins": 2,
      "best_metric": { "rounds": 6 },
      "last_played_at": "2026-12-22T11:40:00Z"
    },
    "star_match": {
      "game_type": "star_match",
      "high_score": 120,
      "plays": 2,
      "wins": 2,
      "best_metric": { "moves": 14, "elapsed_sec": 38 },
      "last_played_at": "2026-12-22T12:10:00Z"
    }
  }
}
```
- Returns `"scores": {}` when no games have been played yet.

### 10.4 `POST /v1/games/quiz/generate` *(Optional Dynamic Quiz Bank with Offline Fallback)*
Generates trivia questions for *REBOT's Quick Quiz Dash* via `orchestrator.run_quiz_questions_generate()`. Always returns `200 OK` with schema-valid questions — if no LLM key is configured, the provider times out, or invalid JSON is returned, the backend falls back deterministically to the built-in offline bank.

**Request:**
```json
{
  "session_id": "student_default",
  "topic": "Space & Planets",
  "count": 8,
  "difficulty": "mixed"
}
```
- `session_id` (`string`, optional, default `"student_default"`).
- `topic` (`string`, required): Non-blank topic, max `80` chars.
- `count` (`int`, optional, default `8`): Clamped/validated in `[1, 12]`.
- `difficulty` (`string`, optional, default `"mixed"`): One of `"easy"`, `"medium"`, `"mixed"`.

**Response (`200 OK`):**
```json
{
  "topic": "Space & Planets",
  "source": "mock",
  "questions": [
    {
      "id": "q_01",
      "prompt": "Which planet is known as the Red Planet?",
      "options": ["Venus", "Mars", "Jupiter", "Mercury"],
      "correct_index": 1,
      "explanation": "Iron oxide (rust) on Mars's surface gives it its reddish color."
    }
  ]
}
```
- `source`: `"llm"` | `"mock"` | `"fallback"` (informational; frontend treats all identically).
- `questions[i].options`: `3` to `4` non-blank strings.
- `questions[i].correct_index`: integer in `[0, len(options) - 1]`.
- `questions[i].explanation`: concise 1-line friendly explanation.

#### Pure-Python Agent Contract (`agents/src/orchestrator.py` — PR-30)
- `run_quiz_questions_generate(topic, count=8, difficulty="mixed", memories=None, *, llm_client=None)`
- Must stay pure Python (zero FastAPI/HTTP/SQLite imports), validate all bounds (`count` 1–12, 3–4 options, valid `correct_index`), and fall back deterministically across Science, Math, History, CS, and General Knowledge when in `mock` mode or when LLM JSON fails validation.

---

## 11. Opt-In Focus Awareness Settings, Check-In Reaction & Privacy Guarantees

Full privacy architecture, MediaPipe spike, Chrome MV3 vs. Page Visibility tradeoffs, and break-flow rules live in [`docs/FOCUS_AWARENESS_PRIVACY.md`](./FOCUS_AWARENESS_PRIVACY.md).

### 11.1 Strict Privacy & Payload Rules (`extra="forbid"`)
All `/v1/focus/awareness/*` request schemas **must** use `model_config = ConfigDict(extra="forbid")` so any unexpected field — including `image`, `frame`, `screenshot`, `blob`, `url`, `full_url`, `path`, `title`, `page_title`, or `history` — is immediately rejected with **`422 Unprocessable Entity`** without persisting anything.

#### Hostname-Only Validation Rule
Every entry in `allowlist`, `blocklist`, and `host` must pass strict hostname validation:
- Lowercased, trimmed, non-empty, length `1..253`.
- Matches a valid hostname (e.g., `youtube.com`, `docs.google.com`, `en.wikipedia.org`, `localhost`).
- **Rejected with `422`:** schemes (`http://`, `https://`, `chrome://`), paths (`/`), queries (`?`), fragments (`#`), credentials (`@`), ports (`:`), whitespace, or wildcards (`*`).

### 11.2 Check-In Signal Enum, Priority Order & Timing Bounds

#### Canonical `AwarenessSignal` Values
| Signal | Source / Category | Priority Group | Meaning / Flow |
| :--- | :--- | :---: | :--- |
| `"drowsy"` | `camera` | **1 (highest)** | Sustained sleepy eyes / head droop (`60s` default, configurable `60–120s`) |
| `"eyes_closed"` | `camera` | **1 (`drowsy`)** | Sustained eye closure (EAR threshold); shares `drowsy` priority |
| `"yawning"` | `camera` | **1 (`drowsy`)** | Repeated yawning (`3` yawns in `600s` default) |
| `"phone"` | `camera` | **2** | Cell phone detected in sustained use (`60s` default) |
| `"site_check"` | `screen` (MV3) | **3 (`site`)** | Blocklisted or ambiguous hostname (e.g., `youtube.com`) past `180s` default |
| `"tab_left"` | `screen` (visibility) | **3 (`site`)** | Page Visibility fallback — student left REBOT tab past `180s` default (no `host`) |
| `"head_turned"` | `camera` | **4** | Head turned away from screen (`60s` default) |
| `"away"` | `camera` | **5** | Student absent from frame (`60s` default) |
| `"cam_enabled"` | lifecycle | — | First confirmation after Focus Cam consent (`"I'm here with you..."`) |
| `"welcome_back"` | lifecycle | — | Student returned after `away`, `head_turned`, or `tab_left` |
| `"drift_escalate"` | engine | — | Gentle post-break drift escalation (encouragement → game → lighter topic/rest) |
| `"false_alarm"` | action | — | Student tapped `"That's not right"` (light apology + optional `tuning_hint`) |
| `"distress_care"` | care | — | Empathetic support + gentle trusted-adult / real-care suggestion |

**Priority invariant:** When multiple active signals cross threshold simultaneously, the shared check-in engine selects **only 1 check-in** following:

```text
drowsy (drowsy | eyes_closed | yawning)  >  phone  >  site (site_check | tab_left)  >  head_turned  >  away
```

#### Tunable Timing & Window Defaults (`economy_config.py` / `awarenessConfig.ts`)

| Constant | Default | Allowed Bounds | Rule |
| :--- | :---: | :---: | :--- |
| `DROWSY_THRESHOLD_SEC` | `60` | `60–120` s | Sustained drowsy / eyes-closed trigger window (`1` min) |
| `PHONE_THRESHOLD_SEC` | `60` | `60–180` s | Sustained phone-use trigger (`1` min; max `3` min) |
| `HEAD_TURNED_THRESHOLD_SEC` | `60` | `60–180` s | Sustained head-turned trigger (`1` min; max `3` min) |
| `AWAY_THRESHOLD_SEC` | `60` | `60–180` s | Sustained away-from-desk trigger (`1` min; max `3` min) |
| `SITE_THRESHOLD_SEC` | `180` | `60–180` s | Sustained blocklisted/ambiguous site or tab-left trigger (max `3` min) |
| `YAWN_COUNT_THRESHOLD` | `3` | `2–6` | Number of yawns inside `YAWN_WINDOW_SEC` |
| `YAWN_WINDOW_SEC` | `600` | `300–900` s | Sliding window for yawn counting (`10` min default) |
| `WINDOW_PRESENCE_RATIO` | `0.8` | `0.6–1.0` | Signal must be active for `>= 80%` of the sliding window; resets cleanly if signal clearly stops |
| `SIGNAL_COOLDOWN_SEC` | `300` | `300–900` s | Minimum time from one check-in to the next, counted from when REBOT asked (`5–15` min; default `5` min). An unanswered check-in expires after `5` min, so a signal that keeps going is asked about again every `5` min |
| `STUDYING_SILENCE_SEC` | `1500` | `1200–1800` s | Silence duration after `"Studying"` or `"I'm fine"` (`20–30` min; default `25` min) |

- **Default `allowlist`:** `["docs.google.com", "en.wikipedia.org", "khanacademy.org", "scholar.google.com", "localhost"]`
- **Default `blocklist`:** `["instagram.com", "tiktok.com", "twitch.tv", "reddit.com", "netflix.com"]`
- **Ambiguous / dual-use hosts (e.g., `youtube.com`):** Intentionally left in **neither** default list so REBOT asks kindly instead of assuming.
- **Paper-study suppression:** `head_down` + still screen + no `phone` detected suppresses the drowsy count for the first `2` min of an unbroken stretch (reading on paper); kept up longer it counts as dozing off over the desk (`head_down` is an internal detector posture cue used only for suppression and drowsiness fusion, never sent as a standalone check-in signal).
- **Break & game auto-pause:** Check-in engine pauses during **Focus Timer breaks**, the **Study card's Break window**, and **any active game**.

### 11.3 `focus_awareness_settings` SQLite Persistence (`backend/app/db.py` — PR-29)
Stores **only** per-session opt-in flags, JSON thresholds, JSON hostname lists, and aggregate daily counts:
- `session_id` (`TEXT PRIMARY KEY`)
- `focus_cam_enabled` (`INTEGER NOT NULL DEFAULT 0`)
- `screen_watch_enabled` (`INTEGER NOT NULL DEFAULT 0`)
- `thresholds_json` (`TEXT NOT NULL`): the merged thresholds plus `"_version": 2`. A row saved without `_version` (before the Focus Cam timings became `1` min and the cooldown `5` min) stored every threshold, chosen or not, so on read a value there equal to its old default (`drowsy 90`, `phone 180`, `head_turned 180`, `away 180`, `cooldown 720`) is taken as today's default; other values are kept. The next save writes `_version`, after which every stored value is kept as is.
- `allowlist_json` (`TEXT NOT NULL`)
- `blocklist_json` (`TEXT NOT NULL`)
- `checkins_today` (`INTEGER NOT NULL DEFAULT 0`)
- `checkins_date` (`TEXT`)
- `updated_at` (`TEXT NOT NULL`)

Zero video, image, URL, title, or browsing-history columns exist. `focus_awareness_settings` **must** be added to `MemoryRepository._SESSION_TABLES` so `DELETE /v1/memory?session_id=...` wipes it atomically.

### 11.4 `GET /v1/focus/awareness/settings`
Returns the session's opt-in toggles (both `false` by default), editable site lists, timing thresholds, and date-scoped `checkins_today`.

**Query Parameters:**
- `session_id` (`string`, optional, default `"student_default"`)
- `local_date` (`string | null`, optional, `YYYY-MM-DD`; resets returned `checkins_today` to `0` when stored `checkins_date` differs)
- `timezone_offset_min` (`int | null`, optional)

**Response (`200 OK`):**
```json
{
  "session_id": "student_default",
  "focus_cam_enabled": false,
  "screen_watch_enabled": false,
  "thresholds": {
    "drowsy_threshold_sec": 60,
    "phone_threshold_sec": 60,
    "head_turned_threshold_sec": 60,
    "away_threshold_sec": 60,
    "site_threshold_sec": 180,
    "yawn_count_threshold": 3,
    "yawn_window_sec": 600,
    "window_presence_ratio": 0.8,
    "signal_cooldown_sec": 300,
    "studying_silence_sec": 1500
  },
  "allowlist": [
    "docs.google.com",
    "en.wikipedia.org",
    "khanacademy.org",
    "scholar.google.com",
    "localhost"
  ],
  "blocklist": [
    "instagram.com",
    "tiktok.com",
    "twitch.tv",
    "reddit.com",
    "netflix.com"
  ],
  "checkins_today": 0,
  "checkins_date": "2026-12-22",
  "updated_at": "2026-12-22T12:00:00Z"
}
```

### 11.5 `PUT /v1/focus/awareness/settings`
Updates opt-in toggles, student-edited hostname lists, and/or thresholds (partial updates allowed; omitted fields keep their persisted/default values). Uses `extra="forbid"`.

**Request:**
```json
{
  "session_id": "student_default",
  "focus_cam_enabled": true,
  "screen_watch_enabled": false,
  "allowlist": ["docs.google.com", "khanacademy.org", "youtube.com"],
  "blocklist": ["instagram.com", "tiktok.com"],
  "thresholds": {
    "drowsy_threshold_sec": 90,
    "signal_cooldown_sec": 600
  }
}
```
- Returns `200 OK` with the full updated `GET /v1/focus/awareness/settings` payload.
- Returns `422 Unprocessable Entity` for invalid hostnames (URLs, paths, queries, empty strings), out-of-range thresholds, or unexpected fields (e.g., images, URLs, titles).

### 11.6 `POST /v1/focus/awareness/log` *(Persistence-Only Helper — PR-29)*
Lightweight persistence endpoint used by Wave 1 (and as an offline fallback logger when a client displays a local fallback check-in). Increments `checkins_today` scoped to `local_date` and optionally stores a benign `focus_tuning_hint` `MemoryFact`. Uses `extra="forbid"`.

**Request:**
```json
{
  "session_id": "student_default",
  "increment_checkin": true,
  "tuning_hint": "often reads with head down",
  "local_date": "2026-12-22",
  "timezone_offset_min": 330
}
```
- `increment_checkin` (`bool`, optional, default `true`).
- `tuning_hint` (`string | null`, optional, max `120` chars): short non-sensitive preference note stored under `(category="preference", key="focus_tuning_hint")`. Reject unexpected URL/media keys via `extra="forbid"` and reject URL-like strings inside `tuning_hint` with `422`.

**Response (`200 OK`):**
```json
{
  "session_id": "student_default",
  "checkins_today": 2,
  "checkins_date": "2026-12-22",
  "tuning_hint_saved": true
}
```

### 11.7 `POST /v1/focus/awareness/checkin` *(Canonical Check-In Orchestration — PR-32)*
Receives tiny text/event context, invokes `RebotService.generate_focus_checkin()` -> `orchestrator.run_focus_checkin_reaction()` (with `TesterAgent` safety validation and non-judgmental offline fallback), optionally increments date-scoped `checkins_today`, and optionally persists a benign `focus_tuning_hint` when `action` is `"false_alarm"`. Uses `extra="forbid"`.

- **Extension-to-API mapping:** The Chrome MV3 extension emits `{ type: "REBOT_ACTIVE_HOST", hostname, timestamp }`. The frontend maps `hostname` -> `host` when calling this endpoint (and omits `host` in Page Visibility fallback mode).

**Request:**
```json
{
  "session_id": "student_default",
  "signal": "site_check",
  "duration_sec": 185,
  "host": "youtube.com",
  "action": null,
  "checkins_today": 1,
  "minutes_studied_today": 35,
  "tuning_hint": null,
  "drift_count": 0,
  "study_confirmations_for_host": 0,
  "local_date": "2026-12-22",
  "timezone_offset_min": 330
}
```
- `session_id` (`string`, required): Non-blank session identifier.
- `signal` (`AwarenessSignal`, required): One of the values in §11.2.
- `duration_sec` (`int`, optional, default `0`): Non-negative seconds (`>= 0`, `<= 14400`).
- `host` (`string | null`, optional): Validated hostname only (see §11.1); rejected with `422` if a URL/path/query/title is passed.
- `action` (`string | null`, optional): Student quick-reply trigger (`"stretch"`, `"play_game"`, `"short_rest"`, `"im_fine"`, `"studying"`, `"just_a_break"`, `"not_now"`, `"false_alarm"`, `"allowlist_yes"`, `"allowlist_no"`, or `null`).
- `checkins_today` (`int`, optional, default `0`): Non-negative count (`<= 1000`) for phrasing variety (server uses `max(payload, stored)` when incrementing).
- `minutes_studied_today` (`int`, optional, default `0`): Non-negative minutes, `<= 1440` (`RebotService` reads authoritative `today_minutes` from `StreaksRepository` when available).
- `tuning_hint` (`string | null`, optional, max `120` chars): Optional benign preference hint persisted only when the student confirms `"false_alarm"`.
- `drift_count` (`int`, optional, default `0`): Non-negative count (`<= 1000`) used to pace gentle `drift_escalate` suggestions: `1` is the first escalation (encouragement), `2` offers a game, `3` a lighter topic or real rest, then it cycles. `0` lets REBOT pick. The frontend sends `drift_escalate` only from the second site check-in that comes within 20 minutes of a break ending (the first is asked like any site check-in).
- `study_confirmations_for_host` (`int`, optional, default `0`): Non-negative count (`<= 1000`) used to offer allowlisting a dual-use site (e.g., `youtube.com`) after repeated `"Studying"` replies. Sent with `action: "studying"` and counts that answer too, so the offer comes with the second `"Studying"` for the same host (`>= 2`). The frontend counts per host in memory for the current visit only (never stored).
- `local_date` / `timezone_offset_min` (optional): Same rules as Section 8.2.

**Response (`200 OK`):**
```json
{
  "dialogue": "I see you're on YouTube. Is this for studying, or a little break?",
  "validation_status": "passed",
  "behavior": {
    "behavior_id": "beh_checkin_site_01",
    "name": "gentle_site_check",
    "version": "1.0",
    "trigger": {
      "type": "focus_timer",
      "condition": "awareness_site_check"
    },
    "mood_tag": "curious",
    "dialogue": "I see you're on YouTube. Is this for studying, or a little break?",
    "keyframes": [
      {
        "eyes": "curious",
        "tilt_deg": -8,
        "color": "#38BDF8",
        "sound": "chirp",
        "duration_ms": 500
      },
      {
        "eyes": "happy",
        "tilt_deg": 0,
        "color": "#60A5FA",
        "sound": "none",
        "duration_ms": 500
      }
    ]
  },
  "quick_replies": [
    { "id": "studying", "label": "Studying", "action": "studying" },
    { "id": "just_a_break", "label": "Just a break", "action": "just_a_break", "duration_minutes": 5 },
    { "id": "not_now", "label": "Not now", "action": "not_now" }
  ],
  "checkins_today": 2,
  "tuning_hint_saved": false,
  "offer_allowlist": false
}
```
- `quick_replies`: list of `{ id, label, action, duration_minutes?, host? }` buttons rendered both in the Study chat (`ChatPanel`) and beside REBOT on the Focus page.
  - Drowsy / eyes closed / yawning: `[Stretch break] [Play a game] [Short rest] [I'm fine]` (`short_rest` carries `duration_minutes: 10`).
  - Phone / `site_check`: `[Studying] [Just a break] [Not now]` (`just_a_break` carries `duration_minutes: 5`).
  - Allowlist promotion (when `offer_allowlist: true`): `[Yes, allowlist it] [Just this once]`.
  - Sending `action: "allowlist_yes"` with `host` adds that host to the session's `allowlist` (idempotent, at most `100` hosts) and removes it from the `blocklist`, so a site the student confirmed as study is never both. `"allowlist_no"` changes nothing.
  - Any guess check-in may also include `[That's not right]` (`action: "false_alarm"`).
- `dialogue` when `action` is set: REBOT replies to the student's answer (e.g. `short_rest` -> "I'll be right here when you're back.") and never repeats the check-in question; when `offer_allowlist` is `true` it asks about the allowlist, matching the buttons.
- `validation_status`: `"passed"` | `"fallback"` (never returns a shaming or `TesterAgent`-unsafe behavior).
- **Zero-penalty guarantee:** Calling this endpoint never alters `student_wallet` coins or `streak_state`.

#### Pure-Python Agent Contract (`agents/src/orchestrator.py` — PR-30)
- `run_focus_checkin_reaction(event, memories=None, personality_state=None, *, llm_client=None, deadline_sec=PIPELINE_DEADLINE_SEC)`
- `event` contains only sanitized text metadata (`signal`, `duration_sec`, `host`, `action`, `checkins_today`, `minutes_studied_today`, `drift_count`, `study_confirmations_for_host`, and `offer_allowlist: true` when the service is offering the allowlist).
- A known `action` sets the Author's intent to answering that button (thank / wish a good break / give space) instead of the signal's question.
- Runs `AuthorAgent` (injecting `agents/prompts/focus_checkin.md`) -> `TesterAgent` (max 3 retries + `SAFE_FALLBACK_BEHAVIOR`).
- Uses current page names only (`"Today"`, `"Study"`, `"Focus"`, `"Games"`, `"Wardrobe"`, `"Memory"` — never `"Studio"` or `"Focus & Games"`).
- Never produces shaming/accusatory phrases (`"wasting time"`, `"stop using"`, `"you were sleeping"`, `"lazy"`).
- Returns standard `OrchestratorResponse` (`BehaviorJSON`, `validation_status`, `retry_count`, `personality_state`, `trace`, `memory_updates`).

---

## 12. Landing Page Desk

### 12.1 `GET /v1/desk`
What the landing page's desk prints: the student's own facts in one read, so the notebook, streak calendar, wardrobe chest and check-in note show the real student instead of an example. Read-only.

**Query Parameters:**
- `session_id` (`string`, optional, default `"student_default"`)
- `local_date` (`string | null`, optional, `YYYY-MM-DD`; same rules as `GET /v1/streaks`, `422` when malformed or out of range)
- `timezone_offset_min` (`int | null`, optional, `-840..840`)

**Response (`200 OK`):**
```json
{
  "session_id": "student_default",
  "name": "Nidhi",
  "subject": "Organic Chemistry",
  "exam": "Monday",
  "weak_topic": "SN2 reactions",
  "likes": "worked examples",
  "simon_high_score": 7,
  "current_streak": 4,
  "today_minutes": 25,
  "daily_goal_minutes": 60,
  "coins": 120
}
```
- Facts are `null` until REBOT learns them (a new student gets every fact `null` and every count `0`, `daily_goal_minutes` `60`). Facts are trimmed, whitespace collapsed, at most `40` characters.
- Picked from memories, newest first: `name` = the `name` memory (as `GET /v1/memory/welcome`); `subject` = `current_subject`, else any other `subject` memory except `weak_topic`; `exam` = `exam_date`, else any `goal` memory; `weak_topic` = `weak_topic`; `likes` = `user_preference`, else any other `preference` memory. REBOT's private `focus_tuning_hint` is never shown.
- `simon_high_score` from `GET /v1/games/high-scores` (`simon_says`); `current_streak`, `today_minutes`, `daily_goal_minutes` and `coins` as `GET /v1/streaks` returns them for the same day.
- The frontend (`components/landing/DeskData.tsx`) shows neutral placeholders ("Tell REBOT", "Not set yet", `0`) until this answers, or when it can't be reached; never an example student.

### 12.2 Desk objects as links
On the landing page each desk object opens its part of the app (`DESK_LINKS` in `components/landing/world.ts`): REBOT → Today (`/app`), the notebook, pencil and monitor → Study (`/app/study`), the tomato timer and check-in note → Focus (`/app/focus`), the streak calendar → the Daily Streak card (`/app/focus#streak`, which scrolls into view), the Simon Says pads → Games (`/app/games`), the drawer chest and coins → Wardrobe (`/app/wardrobe`). The SVG stills use real links (one tab stop per destination); the 3D desk casts a ray from the pointer (hover shows a pointer cursor and the object's name, nothing moves; Cmd/Ctrl-click opens a new tab).
