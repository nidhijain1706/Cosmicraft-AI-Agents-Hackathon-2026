/**
 * Typed client for the REBOT backend.
 *
 * Every endpoint and payload here mirrors `docs/API_CONTRACTS.md`. The base
 * URL comes from `NEXT_PUBLIC_API_BASE_URL` (inlined at build time) and
 * defaults to the local backend.
 */

import { parseSseStream } from "@/lib/sse";
import {
  DEFAULT_SESSION_ID,
  type AwarenessCheckinRequest,
  type AwarenessCheckinResponse,
  type AwarenessLogRequest,
  type AwarenessLogResponse,
  type AwarenessSettingsResponse,
  type AwarenessSettingsUpdateRequest,
  type BreakConfigResponse,
  type WelcomeResponse,
  type FocusPresetsResponse,
  type ChatRequest,
  type ChatStreamEvent,
  type ChatStreamEventName,
  type ChatTurnResponse,
  type FocusCheckinRequest,
  type FocusCheckinResponse,
  type FocusCompleteRequest,
  type FocusCompleteResponse,
  type FocusStartRequest,
  type FocusStartResponse,
  type HealthResponse,
  type MemoryDeleteResponse,
  type MemoryListResponse,
  type MemoryPatchRequest,
  type MemoryResetResponse,
  type MemoryResponse,
  type MemoryUpsertRequest,
  type ProactiveResponse,
  type RestDayRequest,
  type RestDayResponse,
  type SimonResultRequest,
  type SimonResultResponse,
  type GameHighScoresResponse,
  type GameResultRequest,
  type GameResultResponse,
  type QuizGenerateRequest,
  type QuizGenerateResponse,
  type StoreBuyResponse,
  type StoreCatalogResponse,
  type StoreEquipResponse,
  type StoreItemRequest,
  type StoreReactRequest,
  type StoreStateResponse,
  type StoreUnequipRequest,
  type StoreUnequipResponse,
  type StorePaintRequest,
  type StorePaintResponse,
  type StreakStatusResponse,
  type DeskResponse,
  type ReactionPayload,
  type SurpriseRequest,
  type SurpriseResponse,
  type TurnsListResponse,
} from "@/types/rebot";

export const DEFAULT_API_BASE_URL = "http://localhost:8000";

/** Trim whitespace and trailing slashes; fall back to the local backend. */
export function resolveApiBaseUrl(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim().replace(/\/+$/, "");
  return trimmed || DEFAULT_API_BASE_URL;
}

export const API_BASE_URL = resolveApiBaseUrl(process.env.NEXT_PUBLIC_API_BASE_URL);

/**
 * Error thrown for network failures (`status === 0`), non-2xx responses and
 * malformed payloads. `detail` carries FastAPI's `{"detail": ...}` when present.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly detail: unknown;

  constructor(message: string, status: number, detail?: unknown, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

type QueryValue = string | number | boolean | null | undefined;

export interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Serialized as JSON when present. */
  body?: unknown;
  /** `null` and `undefined` values are skipped. */
  query?: Record<string, QueryValue>;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

/** Build an absolute backend URL for `path` (which must start with `/`). */
export function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  const url = new URL(`${API_BASE_URL}${path}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }
  return url.toString();
}

async function send(path: string, options: RequestOptions, accept: string): Promise<Response> {
  const { method = "GET", body, query, signal, headers } = options;
  const init: RequestInit = {
    method,
    signal,
    headers: {
      Accept: accept,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  };

  let response: Response;
  try {
    response = await fetch(buildUrl(path, query), init);
  } catch (error) {
    // Let callers tell a deliberate cancel apart from a real failure.
    if (signal?.aborted) throw error;
    throw new ApiError(
      `Could not reach the REBOT backend at ${API_BASE_URL}. Is it running?`,
      0,
      undefined,
      { cause: error },
    );
  }

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    let detail: unknown = text || undefined;
    try {
      const parsed: unknown = JSON.parse(text);
      detail =
        parsed !== null && typeof parsed === "object" && "detail" in parsed
          ? (parsed as { detail: unknown }).detail
          : parsed;
    } catch {
      // Not JSON: keep the raw text.
    }
    const summary = typeof detail === "string" ? detail : response.statusText || "Request failed";
    throw new ApiError(`${method} ${path} failed (${response.status}): ${summary}`, response.status, detail);
  }

  return response;
}

/**
 * Send a JSON request and parse the JSON response as `T`.
 * Resolves to `undefined` when the response body is empty (e.g. `204`).
 */
export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await send(path, options, "application/json");
  const text = await response.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch (error) {
    throw new ApiError(`${path} returned invalid JSON.`, response.status, text, { cause: error });
  }
}

// ---------------------------------------------------------------------------
// Chat streaming (SSE over POST)
// ---------------------------------------------------------------------------

const CHAT_STREAM_EVENTS: ReadonlySet<string> = new Set<ChatStreamEventName>([
  "agent_step",
  "behavior",
  "memory_update",
  "done",
  "error",
]);

/**
 * Stream one chat turn from `POST /v1/chat/stream`.
 *
 * Yields typed events in arrival order and finishes after `done` or `error`.
 * Unknown event names are skipped. Throws `ApiError` if the request fails, an
 * event payload is not valid JSON, or the stream ends without `done`/`error`.
 * Stop early with `signal` or by breaking out of the `for await` loop; both
 * close the connection.
 *
 * @example
 * for await (const evt of streamChat({ session_id, message })) {
 *   if (evt.event === "behavior") play(evt.data.behavior);
 * }
 */
export async function* streamChat(
  request: ChatRequest,
  signal?: AbortSignal,
): AsyncGenerator<ChatStreamEvent, void, undefined> {
  const path = "/v1/chat/stream";
  const response = await send(path, { method: "POST", body: request, signal }, "text/event-stream");
  if (!response.body) {
    throw new ApiError(`${path} returned no response body.`, response.status);
  }

  for await (const raw of parseSseStream(response.body)) {
    if (!CHAT_STREAM_EVENTS.has(raw.event)) continue;

    let data: unknown;
    try {
      data = JSON.parse(raw.data);
    } catch (error) {
      throw new ApiError(`Invalid JSON in "${raw.event}" stream event.`, response.status, raw.data, {
        cause: error,
      });
    }

    yield { event: raw.event, data } as ChatStreamEvent;
    if (raw.event === "done" || raw.event === "error") return;
  }

  throw new ApiError(`${path} ended before a "done" event.`, response.status);
}

// ---------------------------------------------------------------------------
// Endpoint helpers
// ---------------------------------------------------------------------------

export const getHealth = (signal?: AbortSignal) => apiFetch<HealthResponse>("/health", { signal });

export const sendChat = (request: ChatRequest, signal?: AbortSignal) =>
  apiFetch<ChatTurnResponse>("/v1/chat", { method: "POST", body: request, signal });

/**
 * `timeOfDay` is the client's local hint (`"morning"`, `"afternoon"`,
 * `"evening"`, `"night"`). When omitted, the server infers it from its own clock.
 */
export const getProactiveGreeting = (
  sessionId = DEFAULT_SESSION_ID,
  signal?: AbortSignal,
  timeOfDay?: string | null,
) =>
  apiFetch<ProactiveResponse>("/v1/proactive", {
    query: { session_id: sessionId, time_of_day: timeOfDay },
    signal,
  });

export const triggerSurprise = (request: SurpriseRequest, signal?: AbortSignal) =>
  apiFetch<SurpriseResponse>("/v1/surprise", { method: "POST", body: request, signal });

export const listMemories = (sessionId = DEFAULT_SESSION_ID, signal?: AbortSignal) =>
  apiFetch<MemoryListResponse>("/v1/memory", { query: { session_id: sessionId }, signal });

export const upsertMemory = (request: MemoryUpsertRequest, signal?: AbortSignal) =>
  apiFetch<MemoryResponse>("/v1/memory", { method: "POST", body: request, signal });

export const updateMemory = (memoryId: string, patch: MemoryPatchRequest, signal?: AbortSignal) =>
  apiFetch<MemoryResponse>(`/v1/memory/${encodeURIComponent(memoryId)}`, {
    method: "PATCH",
    body: patch,
    signal,
  });

export const deleteMemory = (memoryId: string, signal?: AbortSignal) =>
  apiFetch<MemoryDeleteResponse>(`/v1/memory/${encodeURIComponent(memoryId)}`, {
    method: "DELETE",
    signal,
  });

/** Clears every memory for one session ("Reset All"). `sessionId` is required on purpose. */
export const resetMemories = (sessionId: string, signal?: AbortSignal) =>
  apiFetch<MemoryResetResponse>("/v1/memory", {
    method: "DELETE",
    query: { session_id: sessionId },
    signal,
  });

/** Default and maximum `limit` for `GET /v1/turns` (the server accepts 1-100). */
export const DEFAULT_TURNS_LIMIT = 30;
export const MAX_TURNS_LIMIT = 100;

/**
 * Persisted chat history for a session, oldest first, so the transcript
 * survives a page reload. `limit` is clamped to the server's [1, 100] range.
 */
export const getConversationTurns = (
  sessionId = DEFAULT_SESSION_ID,
  limit = DEFAULT_TURNS_LIMIT,
  signal?: AbortSignal,
) =>
  apiFetch<TurnsListResponse>("/v1/turns", {
    query: {
      session_id: sessionId,
      limit: Number.isFinite(limit) ? Math.min(MAX_TURNS_LIMIT, Math.max(1, Math.floor(limit))) : DEFAULT_TURNS_LIMIT,
    },
    signal,
  });

export const startFocus = (request: FocusStartRequest, signal?: AbortSignal) =>
  apiFetch<FocusStartResponse>("/v1/focus/start", { method: "POST", body: request, signal });

export const completeFocus = (request: FocusCompleteRequest, signal?: AbortSignal) =>
  apiFetch<FocusCompleteResponse>("/v1/focus/complete", { method: "POST", body: request, signal });

/** Post-sprint goal check-in. Rejects with `ApiError` 404 if the sprint isn't this session's. */
export const checkinFocus = (request: FocusCheckinRequest, signal?: AbortSignal) =>
  apiFetch<FocusCheckinResponse>("/v1/focus/checkin", { method: "POST", body: request, signal });

export const recordSimonResult = (request: SimonResultRequest, signal?: AbortSignal) =>
  apiFetch<SimonResultResponse>("/v1/games/simon/result", { method: "POST", body: request, signal });

/** Any other mini-game's result: saves it, updates high-score memories and credits capped game coins. */
export const recordGameResult = (request: GameResultRequest, signal?: AbortSignal) =>
  apiFetch<GameResultResponse>("/v1/games/result", { method: "POST", body: request, signal });

/** Best score, plays and wins per game (Simon Says included) for the Games page cards. */
export const getGameHighScores = (sessionId = DEFAULT_SESSION_ID, signal?: AbortSignal) =>
  apiFetch<GameHighScoresResponse>("/v1/games/high-scores", { query: { session_id: sessionId }, signal });

/** Fresh quiz questions on a topic. Optional: Quick Quiz Dash falls back to its own bank. */
export const generateQuizQuestions = (request: QuizGenerateRequest, signal?: AbortSignal) =>
  apiFetch<QuizGenerateResponse>("/v1/games/quiz/generate", { method: "POST", body: request, signal });

// ---------------------------------------------------------------------------
// Focus Awareness: Focus Cam check-ins (docs/API_CONTRACTS.md §11)
// Only text crosses these calls: signal names, seconds, hostnames. Never images.
// ---------------------------------------------------------------------------

/** Opt-in flags, check-in timing and today's check-in count. */
export const getAwarenessSettings = (sessionId = DEFAULT_SESSION_ID, day?: LocalDay, signal?: AbortSignal) =>
  apiFetch<AwarenessSettingsResponse>("/v1/focus/awareness/settings", {
    query: { session_id: sessionId, local_date: day?.local_date, timezone_offset_min: day?.timezone_offset_min },
    signal,
  });

/** Save the Focus Cam switch (or other settings); omitted fields keep their values. */
export const updateAwarenessSettings = (request: AwarenessSettingsUpdateRequest, signal?: AbortSignal) =>
  apiFetch<AwarenessSettingsResponse>("/v1/focus/awareness/settings", { method: "PUT", body: request, signal });

/** REBOT's check-in line, behavior and buttons for a signal, or her reply to a button. */
export const requestAwarenessCheckin = (request: AwarenessCheckinRequest, signal?: AbortSignal) =>
  apiFetch<AwarenessCheckinResponse>("/v1/focus/awareness/checkin", { method: "POST", body: request, signal });

/** Count a check-in REBOT showed from her offline lines, so today's total stays right. */
export const logAwarenessCheckin = (request: AwarenessLogRequest, signal?: AbortSignal) =>
  apiFetch<AwarenessLogResponse>("/v1/focus/awareness/log", { method: "POST", body: request, signal });

// ---------------------------------------------------------------------------
// Store and wardrobe (docs/API_CONTRACTS.md §7)
// ---------------------------------------------------------------------------

export const getStoreCatalog = (signal?: AbortSignal) =>
  apiFetch<StoreCatalogResponse>("/v1/store/catalog", { signal });

export const getStoreState = (sessionId = DEFAULT_SESSION_ID, signal?: AbortSignal) =>
  apiFetch<StoreStateResponse>("/v1/store/state", { query: { session_id: sessionId }, signal });

/**
 * Buy an item; it is also worn at once, replacing whatever was in its slot.
 * Rejects with `ApiError` 400 (too few coins; `detail` is the server's message
 * and the body also carries `coins_needed`), 404 (unknown item) or 409 (already owned).
 */
export const buyStoreItem = (request: StoreItemRequest, signal?: AbortSignal) =>
  apiFetch<StoreBuyResponse>("/v1/store/buy", { method: "POST", body: request, signal });

/** Wear an owned item for free. Rejects with `ApiError` 403 if it is not owned. */
export const equipStoreItem = (request: StoreItemRequest, signal?: AbortSignal) =>
  apiFetch<StoreEquipResponse>("/v1/store/equip", { method: "POST", body: request, signal });

/** Take off whatever is worn in `slot`. The item stays owned. */
export const unequipStoreSlot = (request: StoreUnequipRequest, signal?: AbortSignal) =>
  apiFetch<StoreUnequipResponse>("/v1/store/unequip", { method: "POST", body: request, signal });

/** Paint REBOT any colour with the owned Paint Studio, and wear it. 403 if not owned. */
export const paintRebot = (request: StorePaintRequest, signal?: AbortSignal) =>
  apiFetch<StorePaintResponse>("/v1/store/paint", { method: "POST", body: request, signal });

/** Ask REBOT for a reaction (e.g. a nudge for an item that costs too much). Changes nothing. */
export const reactToStoreItem = (request: StoreReactRequest, signal?: AbortSignal) =>
  apiFetch<ReactionPayload>("/v1/store/react", { method: "POST", body: request, signal });

// ---------------------------------------------------------------------------
// Daily 60m goal and streaks (docs/API_CONTRACTS.md §8)
// ---------------------------------------------------------------------------

/** The student's local day, sent so a late-night sprint counts for that day (§8.2). */
export interface LocalDay {
  local_date: string;
  timezone_offset_min: number;
}

/** The landing page's desk: name, subject, exam, weak spot, likes, Simon score, streak and coins. */
export const getDesk = (sessionId = DEFAULT_SESSION_ID, day?: LocalDay, signal?: AbortSignal) =>
  apiFetch<DeskResponse>("/v1/desk", {
    query: { session_id: sessionId, local_date: day?.local_date, timezone_offset_min: day?.timezone_offset_min },
    signal,
  });

export const getStreakStatus = (
  sessionId = DEFAULT_SESSION_ID,
  day?: LocalDay,
  signal?: AbortSignal,
) =>
  apiFetch<StreakStatusResponse>("/v1/streaks", {
    query: { session_id: sessionId, local_date: day?.local_date, timezone_offset_min: day?.timezone_offset_min },
    signal,
  });

/** The Focus page's Pomodoro options (focus + break minutes). */
export const getFocusPresets = (signal?: AbortSignal) =>
  apiFetch<FocusPresetsResponse>("/v1/focus/presets", { signal });

/** The Today page's welcome line, with the remembered name. */
export const getWelcome = (sessionId: string, signal?: AbortSignal) =>
  apiFetch<WelcomeResponse>("/v1/memory/welcome", { query: { session_id: sessionId }, signal });

/** The Study card's Break window: break lengths and the break-over song. */
export const getBreakConfig = (signal?: AbortSignal) =>
  apiFetch<BreakConfigResponse>("/v1/breaks/config", { signal });

/** Protect today as the Weekly Rest Day. Rejects with `ApiError` 409 if one was used in the last 7 days. */
export const activateRestDay = (request: RestDayRequest, signal?: AbortSignal) =>
  apiFetch<RestDayResponse>("/v1/streaks/rest-day", { method: "POST", body: request, signal });
