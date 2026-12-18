# API Contracts (Shared Across Tracks)

This document is the **single source of truth** across `agents/`, `backend/`, `frontend/`, and `evals/` for REVA's `BehaviorJSON` format, shared domain models, REST endpoints, and Server-Sent Events (SSE) payloads.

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
| **`TriggerType`** (7) | `"user_chat"`, `"mood_change"`, `"time_of_day"`, `"focus_timer"`, `"proactive_memory"`, `"surprise_me"`, `"manual_studio"` |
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

## 3. Chat, Studio & Proactive Agent Endpoints

*(Supersedes the initial planned `/v1/agents/run` stub with REVA's domain endpoints.)*

> **Graceful LLM Fallback Rule:** If an LLM provider times out, hits rate limits, or lacks an API key, `POST /v1/chat`, `POST /v1/studio/generate`, `GET /v1/proactive`, and `POST /v1/surprise` **must still return `200 OK`** with a friendly fallback `dialogue`, a pre-validated `SAFE_FALLBACK_BEHAVIOR`, and `validation_status: "fallback"` (never an unhandled `500` crash).

### `POST /v1/chat`
Runs the synchronous multi-agent loop (`Memory read -> Personality -> Author <-> Tester (max 3 retries) -> Memory write`).

**Request:**
```json
{
  "session_id": "student_default",
  "message": "Hi, I'm Aarav. I'm studying Linear Algebra tonight and feeling tired.",
  "mood": "tired",
  "context": {
    "time_of_day": "night"
  }
}
```
- `mood` (`string | null`, optional): Explicit user mood pill/slider value (e.g., `"focused"`, `"bored"`, `"tired"`, `"happy"`, `"stressed"`).
- `context` (`object`, optional): Additional client metadata (e.g., `time_of_day`, `active_tab`).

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

### `POST /v1/studio/generate`
Runs a plain-English behavior prompt from REVA Studio through the `Author <-> Tester` self-correction loop and returns the full retry trace and hardware-portable `BehaviorJSON`.

**Request:**
```json
{
  "session_id": "student_default",
  "prompt": "Make REVA throw an intense flashing disco strobe!",
  "mood": "excited"
}
```

**Response (`200 OK`):**
```json
{
  "run_id": "run_01JStudio",
  "session_id": "student_default",
  "prompt": "Make REVA throw an intense flashing disco strobe!",
  "validation_status": "passed",
  "retry_count": 1,
  "behavior": {
    "behavior_id": "beh_studio_disco_01",
    "name": "safe_disco_celebration",
    "version": "1.0",
    "trigger": {
      "type": "manual_studio",
      "condition": "studio_prompt"
    },
    "mood_tag": "excited",
    "dialogue": "Disco mode activated—smooth and eye-safe!",
    "keyframes": [
      {
        "eyes": "excited",
        "tilt_deg": -15,
        "color": "#EC4899",
        "sound": "fanfare",
        "duration_ms": 450
      },
      {
        "eyes": "happy",
        "tilt_deg": 15,
        "color": "#8B5CF6",
        "sound": "chirp",
        "duration_ms": 450
      },
      {
        "eyes": "wink",
        "tilt_deg": 0,
        "color": "#38BDF8",
        "sound": "none",
        "duration_ms": 500
      }
    ]
  },
  "trace": [
    {
      "step_index": 0,
      "agent": "author",
      "status": "completed",
      "attempt": 1,
      "duration_ms": 420,
      "summary": "Generated initial draft behavior.",
      "errors": []
    },
    {
      "step_index": 1,
      "agent": "tester",
      "status": "failed",
      "attempt": 1,
      "duration_ms": 2,
      "summary": "Rejected draft behavior.",
      "errors": [
        "RuleViolation(ANTI_FLICKER): Keyframe 0 duration_ms 80 is below minimum 250ms."
      ]
    },
    {
      "step_index": 2,
      "agent": "author",
      "status": "completed",
      "attempt": 2,
      "duration_ms": 390,
      "summary": "Revised keyframe durations to >= 450ms.",
      "errors": []
    },
    {
      "step_index": 3,
      "agent": "tester",
      "status": "passed",
      "attempt": 2,
      "duration_ms": 2,
      "summary": "All safety and schema checks passed.",
      "errors": []
    }
  ]
}
```

### `GET /v1/proactive`
Generates a session-start greeting grounded in stored memories (or a first-time onboarding prompt when memory is empty).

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
- `duration_sec` (`int`, required): Must be `>= 1` (e.g., `15` for quick demo, `1500` for 25m Pomodoro).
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

- **`404 Not Found`:** Returned when a referenced resource (`memory_id`, `focus_id`) does not exist:
  ```json
  {
    "detail": "Memory record 'mem_missing' not found."
  }
  ```
- **`422 Unprocessable Entity`:** FastAPI/Pydantic automatic validation error when required fields are missing or out of bounds (e.g., `score < 0`, missing `session_id` on `DELETE /v1/memory`).
