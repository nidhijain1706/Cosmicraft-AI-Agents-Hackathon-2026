/**
 * Shared REVA types for the frontend.
 *
 * Mirrors `docs/API_CONTRACTS.md` (the single source of truth across tracks).
 * When a contract changes, update that document first, then this file.
 */

// ---------------------------------------------------------------------------
// 1.1 Enums
// ---------------------------------------------------------------------------

/** Eye expression presets (10). */
export const EYE_PRESETS = [
  "neutral",
  "happy",
  "curious",
  "focused",
  "sleepy",
  "excited",
  "sad",
  "wink",
  "thinking",
  "dizzy",
] as const;
export type EyePreset = (typeof EYE_PRESETS)[number];

/** Sound presets (7). `"none"` means no sound for that keyframe. */
export const SOUND_PRESETS = ["none", "chime", "chirp", "boop", "fanfare", "sigh", "alert"] as const;
export type SoundPreset = (typeof SOUND_PRESETS)[number];

/** What caused a behavior to run (7). */
export const TRIGGER_TYPES = [
  "user_chat",
  "mood_change",
  "time_of_day",
  "focus_timer",
  "proactive_memory",
  "surprise_me",
  "manual_studio",
] as const;
export type TriggerType = (typeof TRIGGER_TYPES)[number];

/** `"fallback"` means the pre-validated SAFE_FALLBACK_BEHAVIOR was returned. */
export const VALIDATION_STATUSES = ["passed", "fallback"] as const;
export type ValidationStatus = (typeof VALIDATION_STATUSES)[number];

/** Memory fact categories (6). */
export const MEMORY_CATEGORIES = [
  "profile",
  "subject",
  "preference",
  "game_result",
  "focus_stat",
  "goal",
] as const;
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];

/** Agents that can appear in an execution trace. */
export const AGENT_NAMES = ["memory", "personality", "author", "tester", "orchestrator"] as const;
export type AgentName = (typeof AGENT_NAMES)[number];

/** Status of a single agent trace step. */
export const AGENT_STEP_STATUSES = ["running", "passed", "failed", "fallback", "completed"] as const;
export type AgentStepStatus = (typeof AGENT_STEP_STATUSES)[number];

// ---------------------------------------------------------------------------
// 1.2 Hardware-portable BehaviorJSON
// ---------------------------------------------------------------------------

/**
 * Tester Agent safety bounds (PRD FR-08). The backend enforces these; the
 * frontend uses them for display and client-side sanity checks only.
 */
export const BEHAVIOR_LIMITS = {
  minKeyframes: 1,
  maxKeyframes: 12,
  minKeyframeDurationMs: 250,
  maxKeyframeDurationMs: 5000,
  minTotalDurationMs: 400,
  maxTotalDurationMs: 15000,
  maxAbsTiltDeg: 25,
  maxTiltStepDeg: 30,
  maxSoundTriggers: 3,
} as const;

export interface Keyframe {
  eyes: EyePreset;
  /** Head/body tilt in degrees, within [-25, 25]. */
  tilt_deg: number;
  /** 6-digit hex color, e.g. `"#38BDF8"`. */
  color: string;
  sound: SoundPreset;
  /** Integer in [250, 5000]. */
  duration_ms: number;
}

export interface BehaviorTrigger {
  type: TriggerType;
  condition: string;
}

export interface BehaviorJSON {
  behavior_id: string;
  name: string;
  version: string;
  trigger: BehaviorTrigger;
  mood_tag: string;
  dialogue: string;
  /** 1 to 12 keyframes, played in order. */
  keyframes: Keyframe[];
}

// ---------------------------------------------------------------------------
// 1.3 Shared domain objects
// ---------------------------------------------------------------------------

export interface MemoryFact {
  id: string;
  session_id: string;
  category: MemoryCategory;
  key: string;
  value: string;
  /** Bounded in [0.0, 1.0]. */
  confidence: number;
  /** ISO-8601 timestamp. */
  updated_at: string;
}

/** REVA's mood and trait meters. Meters are integers in [0, 100]. */
export interface PersonalityState {
  session_id: string;
  mood: string;
  energy: number;
  playfulness: number;
  warmth: number;
  /** ISO-8601 timestamp. */
  updated_at: string;
}

export interface AgentTraceStep {
  step_index: number;
  agent: AgentName;
  status: AgentStepStatus;
  attempt: number;
  duration_ms: number;
  summary: string;
  errors: string[];
}

// ---------------------------------------------------------------------------
// 3. Chat & Proactive endpoints
// ---------------------------------------------------------------------------

/** Request body for `POST /v1/chat` and `POST /v1/chat/stream`. */
export interface ChatRequest {
  session_id: string;
  message: string;
  /** Explicit mood pill/slider value, e.g. `"tired"`. */
  mood?: string | null;
  /** Extra client metadata, e.g. `{ time_of_day: "night", active_tab: "chat", study_mode: "socratic" }`. */
  context?: ChatContext;
}

/**
 * Tutoring style for a chat turn. `"socratic"` asks for bite-sized, level-aware
 * explanations ending in a check-in question; `"concise"` (or omitted) keeps
 * REVA's usual 1-3 sentence replies.
 */
export type StudyMode = "socratic" | "concise";

/** `ChatRequest.context`. Unknown keys are allowed and ignored by the server. */
export interface ChatContext {
  time_of_day?: string | null;
  active_tab?: string | null;
  study_mode?: StudyMode | null;
  [key: string]: unknown;
}

/** Response of `POST /v1/chat`. */
export interface ChatTurnResponse {
  run_id: string;
  session_id: string;
  status: string;
  dialogue: string;
  validation_status: ValidationStatus;
  retry_count: number;
  behavior: BehaviorJSON;
  trace: AgentTraceStep[];
  memory_updates: MemoryFact[];
  personality_state: PersonalityState;
}

/** Response of `GET /v1/proactive`. */
export interface ProactiveResponse {
  session_id: string;
  is_returning_user: boolean;
  dialogue: string;
  validation_status: ValidationStatus;
  behavior: BehaviorJSON;
  referenced_memories: MemoryFact[];
  personality_state: PersonalityState;
}

/** Request body for `POST /v1/surprise`. */
export interface SurpriseRequest {
  session_id: string;
  mood?: string | null;
}

/** Response of `POST /v1/surprise`. */
export interface SurpriseResponse {
  run_id: string;
  session_id: string;
  validation_status: ValidationStatus;
  retry_count: number;
  dialogue: string;
  behavior: BehaviorJSON;
  trace: AgentTraceStep[];
  personality_state: PersonalityState;
}

// ---------------------------------------------------------------------------
// 3. SSE events for `POST /v1/chat/stream`
// ---------------------------------------------------------------------------

/** `event: behavior`, sent once the Tester passes or the fallback triggers. */
export interface BehaviorEventData {
  run_id: string;
  validation_status: ValidationStatus;
  retry_count: number;
  dialogue: string;
  behavior: BehaviorJSON;
}

/** `event: memory_update`, sent after the Memory Agent persists facts. */
export interface MemoryUpdateEventData {
  memory_updates: MemoryFact[];
  personality_state: PersonalityState;
}

/** `event: done`, the terminal event of a successful stream. */
export interface DoneEventData {
  run_id: string;
  status: string;
}

/** `event: error`, sent only on unexpected non-recoverable stream errors. */
export interface ErrorEventData {
  message: string;
}

/** Discriminated union of every chat stream event. */
export type ChatStreamEvent =
  | { event: "agent_step"; data: AgentTraceStep }
  | { event: "behavior"; data: BehaviorEventData }
  | { event: "memory_update"; data: MemoryUpdateEventData }
  | { event: "done"; data: DoneEventData }
  | { event: "error"; data: ErrorEventData };

export type ChatStreamEventName = ChatStreamEvent["event"];

// ---------------------------------------------------------------------------
// 4. Memory Dashboard endpoints
// ---------------------------------------------------------------------------

/** Response of `GET /v1/memory`. */
export interface MemoryListResponse {
  session_id: string;
  memories: MemoryFact[];
  personality_state: PersonalityState;
}

/** Request body for `POST /v1/memory` (upsert by `session_id` + `key`). */
export interface MemoryUpsertRequest {
  session_id: string;
  category: MemoryCategory;
  key: string;
  value: string;
  /** Defaults to 1.0 on the server. */
  confidence?: number;
}

/** Request body for `PATCH /v1/memory/{memory_id}`. Send at least one field. */
export type MemoryPatchRequest =
  | { value: string; category?: MemoryCategory }
  | { value?: string; category: MemoryCategory };

/** Response of `POST /v1/memory` and `PATCH /v1/memory/{memory_id}`. */
export interface MemoryResponse {
  memory: MemoryFact;
}

/** Response of `DELETE /v1/memory/{memory_id}`. */
export interface MemoryDeleteResponse {
  deleted: boolean;
  id: string;
}

/** Response of `DELETE /v1/memory?session_id=...`. */
export interface MemoryResetResponse {
  session_id: string;
  deleted_count: number;
}

/** One persisted chat turn, as returned by `GET /v1/turns`. */
export interface ConversationTurn {
  id: string;
  session_id: string;
  /** `"user"` or `"assistant"`. */
  role: string;
  content: string;
  mood: string | null;
  /** ISO-8601 timestamp. */
  created_at: string;
}

/** Response of `GET /v1/turns`: the latest turns, oldest first. */
export interface TurnsListResponse {
  session_id: string;
  turns: ConversationTurn[];
}

// ---------------------------------------------------------------------------
// 5. Focus Mode & Simon Says endpoints
// ---------------------------------------------------------------------------

/** Request body for `POST /v1/focus/start`. */
export interface FocusStartRequest {
  session_id: string;
  /** Must be >= 1, e.g. 15 for quick demo, 1500 for a 25m Pomodoro. */
  duration_sec: number;
  topic?: string | null;
}

/** Response of `POST /v1/focus/start`. */
export interface FocusStartResponse {
  focus_id: string;
  session_id: string;
  status: string;
  duration_sec: number;
  topic: string | null;
  started_at: string;
}

/** Request body for `POST /v1/focus/complete`. */
export interface FocusCompleteRequest {
  session_id: string;
  focus_id: string;
  completed: boolean;
  /** Focus Cam was on during the sprint: may add a small bonus, never a penalty (§11). */
  focus_cam_active?: boolean;
  /** The student's local calendar day, `YYYY-MM-DD` (§8.2). */
  local_date?: string | null;
  /** Minutes east of UTC (e.g. 330 for IST); used only without `local_date`. */
  timezone_offset_min?: number | null;
}

/** Response of `POST /v1/focus/complete`. */
export interface FocusCompleteResponse {
  focus_id: string;
  status: string;
  completed_sprints_total: number;
  memory_updates: MemoryFact[];
  /** Coins and streak progress (§8.3). Absent for a cancelled sprint or an older backend. */
  reward_summary?: FocusRewardSummary | null;
}

/** Request body for `POST /v1/focus/checkin` (post-sprint goal check-in). */
export interface FocusCheckinRequest {
  session_id: string;
  focus_id: string;
  /** Max 120 chars; omitted or blank falls back to the sprint's stored topic. */
  topic?: string | null;
  achieved: boolean;
}

/**
 * Response of `POST /v1/focus/checkin`. `memory_updates` holds
 * `last_completed_goal` (achieved) or `weak_topic` (not achieved, with a topic).
 */
export interface FocusCheckinResponse {
  focus_id: string;
  achieved: boolean;
  memory_updates: MemoryFact[];
}

/** Request body for `POST /v1/games/simon/result`. */
export interface SimonResultRequest {
  session_id: string;
  won: boolean;
  /** Must be >= 0. */
  score: number;
  /** Must be >= 0. */
  rounds: number;
}

/** Response of `POST /v1/games/simon/result`. */
export interface SimonResultResponse {
  game_id: string;
  session_id: string;
  recorded: boolean;
  high_score: number;
  memory_updates: MemoryFact[];
}

/** A small flat metadata value for a game result (docs/API_CONTRACTS.md §10.2). */
export type GameMetadataValue = string | number | boolean | null;

/** Request of `POST /v1/games/result` (§10.2): any registered mini-game except Simon Says. */
export interface GameResultRequest {
  session_id: string;
  /** Lowercase slug, `^[a-z0-9_]{1,40}$` (e.g. `star_match`, `quiz_dash`). */
  game_type: string;
  won: boolean;
  /** Higher is better; the backend keeps the highest as the high score. */
  score: number;
  rounds: number;
  /** At most 8 keys, scalar values, strings up to 64 characters. */
  metadata?: Record<string, GameMetadataValue> | null;
  local_date?: string | null;
  timezone_offset_min?: number | null;
}

/** Response of `POST /v1/games/result` (`201`). `coins_earned` is 0 once the daily game cap is reached. */
export interface GameResultResponse {
  game_id: string;
  session_id: string;
  game_type: string;
  recorded: boolean;
  high_score: number;
  best_metric: Record<string, GameMetadataValue> | null;
  coins_earned: number;
  total_coins: number;
  memory_updates: MemoryFact[];
}

/** One game's line in `GET /v1/games/high-scores` (§10.3). */
export interface GameHighScore {
  game_type: string;
  high_score: number;
  plays: number;
  wins: number;
  best_metric: Record<string, GameMetadataValue> | null;
  last_played_at: string;
}

/** Response of `GET /v1/games/high-scores`; `scores` is `{}` before any game. */
export interface GameHighScoresResponse {
  session_id: string;
  scores: Record<string, GameHighScore>;
}

/** One multiple-choice question for Quick Quiz Dash (§10.4). */
export interface QuizQuestion {
  id: string;
  prompt: string;
  /** 3 or 4 answers. */
  options: string[];
  correct_index: number;
  /** One friendly line, shown after a wrong answer. */
  explanation: string;
}

/** Request of `POST /v1/games/quiz/generate` (§10.4, optional; built in PR-32). */
export interface QuizGenerateRequest {
  session_id: string;
  topic: string;
  count?: number;
  difficulty?: "easy" | "medium" | "mixed";
}

export interface QuizGenerateResponse {
  topic: string;
  source: "llm" | "mock" | "fallback";
  questions: QuizQuestion[];
}

// ---------------------------------------------------------------------------
// 1.6b Focus Awareness: Focus Cam check-ins (docs/API_CONTRACTS.md §11)
// ---------------------------------------------------------------------------

/** What a check-in is about (§11.2). Text only: never images, URLs or titles. */
export type AwarenessSignal =
  | "drowsy"
  | "eyes_closed"
  | "yawning"
  | "phone"
  | "site_check"
  | "tab_left"
  | "head_turned"
  | "away"
  | "cam_enabled"
  | "welcome_back"
  | "drift_escalate"
  | "false_alarm"
  | "distress_care";

/** A check-in quick reply the student picked. */
export type AwarenessAction =
  | "stretch"
  | "play_game"
  | "short_rest"
  | "im_fine"
  | "studying"
  | "just_a_break"
  | "not_now"
  | "false_alarm"
  | "allowlist_yes"
  | "allowlist_no";

/** Check-in timing (§11.4). The backend validates each range. */
export interface AwarenessThresholds {
  drowsy_threshold_sec: number;
  phone_threshold_sec: number;
  head_turned_threshold_sec: number;
  away_threshold_sec: number;
  site_threshold_sec: number;
  yawn_count_threshold: number;
  yawn_window_sec: number;
  window_presence_ratio: number;
  signal_cooldown_sec: number;
  studying_silence_sec: number;
}

/** Response of `GET`/`PUT /v1/focus/awareness/settings` (§11.4). */
export interface AwarenessSettingsResponse {
  session_id: string;
  focus_cam_enabled: boolean;
  screen_watch_enabled: boolean;
  thresholds: AwarenessThresholds;
  allowlist: string[];
  blocklist: string[];
  checkins_today: number;
  checkins_date: string | null;
  updated_at: string;
}

/** Request of `PUT /v1/focus/awareness/settings` (§11.5): partial, unknown fields rejected. */
export interface AwarenessSettingsUpdateRequest {
  session_id: string;
  focus_cam_enabled?: boolean;
  screen_watch_enabled?: boolean;
  thresholds?: Partial<AwarenessThresholds>;
  allowlist?: string[];
  blocklist?: string[];
  local_date?: string | null;
  timezone_offset_min?: number | null;
}

/** Request of `POST /v1/focus/awareness/log` (§11.6): counts a local fallback check-in. */
export interface AwarenessLogRequest {
  session_id: string;
  increment_checkin?: boolean;
  tuning_hint?: string | null;
  local_date?: string | null;
  timezone_offset_min?: number | null;
}

export interface AwarenessLogResponse {
  session_id: string;
  checkins_today: number;
  checkins_date: string;
  tuning_hint_saved: boolean;
}

/** Request of `POST /v1/focus/awareness/checkin` (§11.7). */
export interface AwarenessCheckinRequest {
  session_id: string;
  signal: AwarenessSignal;
  duration_sec?: number;
  /** A bare hostname (e.g. `youtube.com`), never a URL. */
  host?: string | null;
  action?: AwarenessAction | null;
  checkins_today?: number;
  minutes_studied_today?: number;
  tuning_hint?: string | null;
  drift_count?: number;
  study_confirmations_for_host?: number;
  local_date?: string | null;
  timezone_offset_min?: number | null;
}

/** One check-in button, shown in the Study chat and beside REVA on Focus. */
export interface AwarenessQuickReply {
  id: string;
  label: string;
  action: AwarenessAction;
  /** Break length for `short_rest` / `just_a_break`. */
  duration_minutes?: number;
  host?: string;
}

export interface AwarenessCheckinResponse {
  dialogue: string;
  validation_status: ValidationStatus;
  behavior: BehaviorJSON;
  quick_replies: AwarenessQuickReply[];
  checkins_today: number;
  tuning_hint_saved: boolean;
  offer_allowlist: boolean;
}

// ---------------------------------------------------------------------------
// 1.7 Store, wardrobe and dress-up (docs/API_CONTRACTS.md §7, §9)
// ---------------------------------------------------------------------------

/** Dress-up slots, bottom layer first in the robot drawing. One item per slot. */
export const WEARABLE_SLOTS = ["world", "back", "body", "hand", "color", "face", "head"] as const;
export type WearableSlot = (typeof WEARABLE_SLOTS)[number];

/** Store filter categories. `accessories` covers the `face`, `back` and `hand` slots. */
export const STORE_CATEGORIES = ["helmets", "outfits", "accessories", "colors", "world"] as const;
export type StoreCategory = (typeof STORE_CATEGORIES)[number];

export type StoreBadge = "starter" | "rare" | "legendary";

export interface StoreItem {
  id: string;
  name: string;
  description: string;
  category: StoreCategory;
  slot: WearableSlot;
  /** Coins, >= 0. */
  price: number;
  /** Which drawing to use; unknown keys draw nothing. */
  asset_key: string;
  /** `#RRGGBB` for `color` slot themes, otherwise `null`. */
  color_hex: string | null;
  badge: StoreBadge;
  /** The theme it belongs to (a `StoreTheme` id), if any. Older servers omit it. */
  theme?: string | null;
  /** The Paint Studio: once owned, REVA can be painted any colour (`POST /v1/store/paint`). */
  customizable?: boolean;
}

/** A themed set of items, e.g. Cricket. */
export interface StoreTheme {
  id: string;
  name: string;
  description: string;
  /** `#RRGGBB`. */
  accent_hex: string;
}

/** Item ID worn in each slot, or `null`. */
export type EquippedItems = Record<WearableSlot, string | null>;

/** Response of `GET /v1/store/catalog`. */
export interface StoreCatalogResponse {
  items: StoreItem[];
  categories: StoreCategory[];
  slots: WearableSlot[];
  /** Older servers omit it. */
  themes?: StoreTheme[];
}

/** Response of `GET /v1/store/state`; also the base of the buy/equip/unequip responses. */
export interface StoreStateResponse {
  session_id: string;
  coins: number;
  owned_items: string[];
  /** The server may omit empty slots. */
  equipped_items: Partial<EquippedItems>;
  /** The Paint Studio colour, worn while `color_custom` is equipped. */
  custom_color_hex?: string | null;
}

/** Request body for `POST /v1/store/paint`. */
export interface StorePaintRequest {
  session_id: string;
  /** `#RRGGBB`. */
  color_hex: string;
}

/** Response of `POST /v1/store/paint`. Errors: 403 Paint Studio not owned, 422 bad colour. */
export interface StorePaintResponse extends StoreStateResponse {
  replaced_item_id: string | null;
}

/** Tester-validated REVA reaction attached to Store and Streak responses. */
export interface ReactionPayload {
  dialogue: string;
  validation_status: ValidationStatus;
  behavior: BehaviorJSON;
}

/** Request body for `POST /v1/store/buy` and `POST /v1/store/equip`. */
export interface StoreItemRequest {
  session_id: string;
  item_id: string;
}

/** Response of `POST /v1/store/buy`. Errors: 404 unknown item, 409 already owned, 400 too few coins. */
export interface StoreBuyResponse extends StoreStateResponse {
  purchased_item: StoreItem;
  replaced_item_id: string | null;
  reaction: ReactionPayload | null;
}

/** Response of `POST /v1/store/equip`. Errors: 404 unknown item, 403 not owned. */
export interface StoreEquipResponse extends StoreStateResponse {
  equipped_item_id: string;
  replaced_item_id: string | null;
  reaction: ReactionPayload | null;
}

/** Request body for `POST /v1/store/unequip`. */
export interface StoreUnequipRequest {
  session_id: string;
  slot: WearableSlot;
}

/** Response of `POST /v1/store/unequip`. The item stays owned. */
export interface StoreUnequipResponse extends StoreStateResponse {
  slot: WearableSlot;
  unequipped_item_id: string | null;
}

export type StoreReactionKind = "purchase" | "too_expensive_nudge" | "equip";

/** Request body for `POST /v1/store/react` (no wallet or wardrobe change). */
export interface StoreReactRequest {
  session_id: string;
  kind: StoreReactionKind;
  item_id: string;
}

// ---------------------------------------------------------------------------
// 1.8 Daily 60m goal, streaks and Focus coins (docs/API_CONTRACTS.md §8)
// ---------------------------------------------------------------------------

/** The next streak milestone not yet claimed. */
export interface StreakMilestoneInfo {
  days: number;
  bonus_coins: number;
  days_remaining: number;
}

/** What a completed Focus sprint earned, in `POST /v1/focus/complete`. */
export interface FocusRewardSummary {
  coins_earned: number;
  /** Wallet balance after this sprint. */
  total_coins: number;
  minutes_added: number;
  today_minutes: number;
  daily_goal_minutes: number;
  /** This sprint took today to the daily goal (once per day). */
  daily_goal_just_completed: boolean;
  streak: number;
  longest_streak: number;
  /** Days of the milestone claimed by this sprint, if any. */
  milestone_reached: number | null;
  milestone_bonus_coins: number;
  freeze_earned: number;
  freezes_available: number;
  /** Coins for restarting after a broken streak; 0 otherwise. */
  comeback_bonus: number;
  /** `null` once every milestone is claimed. */
  next_milestone: StreakMilestoneInfo | null;
  reaction: ReactionPayload | null;
}

/** Response of `GET /v1/streaks`. */
/** One Pomodoro option on the Focus page (GET /v1/focus/presets). */
export interface FocusPreset {
  id: string;
  focus_minutes: number;
  break_minutes: number;
  label: string;
}

export interface FocusPresetsResponse {
  presets: FocusPreset[];
  default_id: string;
}

/** GET /v1/memory/welcome: the Today page's one-line welcome. */
export interface WelcomeResponse {
  session_id: string;
  /** The remembered name, or null if REVA doesn't know it yet. */
  name: string | null;
  /** "Hello <name>, Welcome back!" ("Hello there, ..." without a name). */
  text: string;
}

/** GET /v1/breaks/config: what the Study card's Break window offers. */
export interface BreakConfigResponse {
  durations_minutes: number[];
  /** Played (with REVA dancing) when the break is over, via YouTube's embedded player. */
  song: {
    title: string;
    artist: string;
    youtube_id: string;
    /** Where the song starts in the video, in seconds (Gangnam Style: 69, i.e. 1:09). */
    start_seconds: number;
  };
}

/**
 * GET /v1/desk: the landing page's desk, with the student's own facts. A fact is null until
 * REVA learns it; the counts start at 0.
 */
export interface DeskResponse {
  session_id: string;
  name: string | null;
  subject: string | null;
  exam: string | null;
  weak_topic: string | null;
  likes: string | null;
  simon_high_score: number;
  current_streak: number;
  today_minutes: number;
  daily_goal_minutes: number;
  coins: number;
}

export interface StreakStatusResponse {
  session_id: string;
  coins: number;
  /** 0 while the streak is broken (see `streak_broken`). */
  current_streak: number;
  longest_streak: number;
  /** Missed day(s) not covered by a rest day or a freeze. */
  streak_broken?: boolean;
  last_goal_date: string | null;
  today_date: string;
  today_minutes: number;
  daily_goal_minutes: number;
  /** Coins a completed 25-minute focus sprint earns (server setting, default 20). */
  coins_per_25_minutes: number;
  freezes_available: number;
  rest_day_available_this_week: boolean;
  last_rest_date: string | null;
  claimed_milestones: number[];
  /** `null` once every milestone is claimed. */
  next_milestone: StreakMilestoneInfo | null;
  status_note: string;
}

/** Request body for `POST /v1/streaks/rest-day`. */
export interface RestDayRequest {
  session_id: string;
  local_date?: string | null;
  timezone_offset_min?: number | null;
}

/** Response of `POST /v1/streaks/rest-day`. Error: 409 if one was used in the last 7 days. */
export interface RestDayResponse extends StreakStatusResponse {
  reaction: ReactionPayload | null;
}

// ---------------------------------------------------------------------------
// 2. System
// ---------------------------------------------------------------------------

/** Response of `GET /health`. */
export interface HealthResponse {
  status: string;
  service: string;
}

/** Default session used across the single-user demo. */
export const DEFAULT_SESSION_ID = "student_default";
