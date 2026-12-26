/**
 * Integration tests: the real session provider, robot pane, mood bar and chat
 * panel together. Only the network layer (`@/lib/api`) is replaced.
 */

import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatPanel } from "@/components/ChatPanel";
import { SessionRebot } from "@/test/SessionRebot";
import { StudyBuddy } from "@/components/app/StudyBuddy";
import { QUICK_REPLIES, quickRepliesFor } from "@/components/ChatPanel";
import {
  MOODS,
  RebotSessionProvider,
  describeRequestError,
  greetingTopic,
  useRebotSession,
  useRebotStreaks,
  type ChatMessage,
  type RebotSessionValue,
} from "@/components/RebotSession";
import * as api from "@/lib/api";
import { ApiError } from "@/lib/api";
import { REMATCH_INVITE_BEHAVIOR, SAFE_FALLBACK_BEHAVIOR } from "@/lib/sampleBehaviors";
import { soundSynth } from "@/lib/soundSynth";
import { installFakeSpeech, restoreMicPermission, stubMicPermission } from "@/test/fakeSpeech";
import { installMemoryStorage } from "@/test/memoryStorage";
import { render } from "@/test/render";
import type {
  AgentName,
  BehaviorJSON,
  ChatRequest,
  ChatStreamEvent,
  ConversationTurn,
  MemoryFact,
  ProactiveResponse,
  SurpriseResponse,
  ValidationStatus,
} from "@/types/rebot";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    // The provider loads the Store wallet on mount.
    getStoreCatalog: vi.fn(() => Promise.resolve({ items: [], categories: [], slots: [] })),
    // The provider also loads the daily streak on mount.
    getStreakStatus: vi.fn(() => import("@/test/streaks").then(({ streakStatus }) => streakStatus())),
    getStoreState: vi.fn(() =>
      Promise.resolve({ session_id: "student_default", coins: 0, owned_items: [], equipped_items: {} }),
    ),
    getProactiveGreeting: vi.fn(),
    getConversationTurns: vi.fn(() => Promise.resolve({ session_id: "student_default", turns: [] })),
    streamChat: vi.fn(),
    triggerSurprise: vi.fn(),
  };
});

const getProactiveGreeting = vi.mocked(api.getProactiveGreeting);
const streamChat = vi.mocked(api.streamChat);
const triggerSurprise = vi.mocked(api.triggerSurprise);
const getConversationTurns = vi.mocked(api.getConversationTurns);

// ---------------------------------------------------------------------------
// Fixtures and helpers
// ---------------------------------------------------------------------------

const behavior = (eyes: BehaviorJSON["keyframes"][number]["eyes"], dialogue = "..."): BehaviorJSON => ({
  ...REMATCH_INVITE_BEHAVIOR,
  behavior_id: `beh_${eyes}`,
  dialogue,
  keyframes: [{ eyes, tilt_deg: 0, color: "#38BDF8", sound: "none", duration_ms: 600 }],
});

const personality = {
  session_id: "student_default",
  mood: "curious",
  energy: 60,
  playfulness: 60,
  warmth: 80,
  updated_at: "2026-12-19T10:00:00Z",
};

function proactive(dialogue: string, eyes: BehaviorJSON["keyframes"][number]["eyes"] = "excited"): ProactiveResponse {
  return {
    session_id: "student_default",
    is_returning_user: true,
    dialogue,
    validation_status: "passed",
    behavior: behavior(eyes, dialogue),
    referenced_memories: [],
    personality_state: personality,
  };
}

function surpriseResponse(dialogue: string): SurpriseResponse {
  return {
    run_id: "run_s",
    session_id: "student_default",
    validation_status: "passed",
    retry_count: 0,
    dialogue,
    behavior: behavior("wink", dialogue),
    trace: [],
    personality_state: personality,
  };
}

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * A chat stream the test drives one event at a time, like the real SSE
 * generator: it honours the abort signal and ends after `done`/`error`.
 */
function controllableStream() {
  const queue: Array<{ event?: ChatStreamEvent; error?: unknown; end?: boolean }> = [];
  let wake: (() => void) | null = null;
  let signal: AbortSignal | undefined;
  const push = (item: (typeof queue)[number]) => {
    queue.push(item);
    wake?.();
  };

  async function* generator(): AsyncGenerator<ChatStreamEvent, void, undefined> {
    while (true) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const item = queue.shift();
      if (!item) {
        await new Promise<void>((resolve) => {
          wake = resolve;
          signal?.addEventListener("abort", () => resolve(), { once: true });
        });
        wake = null;
        continue;
      }
      if (item.error) throw item.error;
      if (item.end) return;
      yield item.event!;
      if (item.event!.event === "done" || item.event!.event === "error") return;
    }
  }

  return {
    attach(nextSignal?: AbortSignal) {
      signal = nextSignal;
      return generator();
    },
    get signal() {
      return signal;
    },
    send: (event: ChatStreamEvent) => act(async () => push({ event })),
    fail: (error: unknown) => act(async () => push({ error })),
    end: () => act(async () => push({ end: true })),
  };
}

function useStream() {
  const stream = controllableStream();
  streamChat.mockImplementationOnce((_request, signal) => stream.attach(signal));
  return stream;
}

const step = (agent: AgentName, index: number, attempt = 1): ChatStreamEvent => ({
  event: "agent_step",
  data: {
    step_index: index,
    agent,
    status: agent === "tester" && attempt === 1 ? "failed" : "completed",
    attempt,
    duration_ms: 5,
    summary: `${agent} step`,
    errors: [],
  },
});

const behaviorEvent = (
  dialogue: string,
  beh: BehaviorJSON = behavior("happy", dialogue),
  validation: ValidationStatus = "passed",
): ChatStreamEvent => ({
  event: "behavior",
  data: { run_id: "run_1", validation_status: validation, retry_count: 0, dialogue, behavior: beh },
});

const DONE: ChatStreamEvent = { event: "done", data: { run_id: "run_1", status: "completed" } };

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const byTestId = <T extends Element = HTMLElement>(id: string) => $<T>(`[data-testid="${id}"]`);
const rebotMessages = () => [...document.querySelectorAll<HTMLElement>('[data-role="rebot"]')];
const userMessages = () => [...document.querySelectorAll<HTMLElement>('[data-role="user"]')];
const lastRebot = () => rebotMessages().at(-1)!;
const expression = () => byTestId("rebot-robot")!.getAttribute("data-eyes");
const input = () => byTestId<HTMLTextAreaElement>("chat-input")!;
const sendButton = () => byTestId<HTMLButtonElement>("chat-send")!;

function type(text: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setValue.call(input(), text);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function pressEnter(shiftKey = false) {
  act(() => {
    input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey, bubbles: true, cancelable: true }));
  });
}

async function send(text: string) {
  type(text);
  await act(async () => sendButton().click());
}

function lastChatRequest(): ChatRequest {
  return streamChat.mock.calls.at(-1)![0];
}

/** Render the app's session with a greeting that resolves (or fails) as given. */
async function renderApp(greeting: Promise<ProactiveResponse> = Promise.resolve(proactive("Welcome back, Aarav!"))) {
  getProactiveGreeting.mockReturnValueOnce(greeting);
  const view = render(
    <RebotSessionProvider>
      <SessionRebot />
      <SessionControls />
      <StudyBuddy actions={{ startSprint: () => {} }} />
      <ChatPanel />
    </RebotSessionProvider>,
  );
  await act(async () => {});
  return view;
}

beforeEach(() => {
  stubMicPermission("prompt");
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  restoreMicPermission();
  act(() => soundSynth.setMuted(false));
});

// ---------------------------------------------------------------------------
// Proactive greeting (FR-15)
// ---------------------------------------------------------------------------

describe("proactive greeting", () => {
  it("greets on load with the browser's time of day and animates REBOT", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 19, 21, 30));
    const pending = deferred<ProactiveResponse>();
    await renderApp(pending.promise);

    expect(getProactiveGreeting).toHaveBeenCalledTimes(1);
    const [sessionId, signal, timeOfDay] = getProactiveGreeting.mock.calls[0];
    expect(sessionId).toBe("student_default");
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(timeOfDay).toBe("night");
    expect(lastRebot().dataset.status).toBe("pending");
    expect(lastRebot().textContent).toContain("waking up");

    await act(async () => pending.resolve(proactive("Welcome back, Aarav! Rematch?", "excited")));
    expect(lastRebot().dataset.kind).toBe("greeting");
    expect(lastRebot().dataset.status).toBe("done");
    expect(lastRebot().textContent).toContain("Welcome back, Aarav! Rematch?");
    expect(expression()).toBe("excited");
  });

  it("shows a friendly offline greeting when the backend is down, and chat still works", async () => {
    await renderApp(Promise.reject(new ApiError("Could not reach", 0)));
    expect(lastRebot().dataset.status).toBe("error");
    expect(lastRebot().textContent).toMatch(/can't reach my brain/i);
    expect(expression()).toBe("neutral");

    const stream = useStream();
    await send("hello?");
    await stream.send(behaviorEvent("Hi there!"));
    await stream.send(DONE);
    expect(lastRebot().textContent).toContain("Hi there!");
  });

  it("drops a greeting that is still loading once the student sends a message", async () => {
    const pending = deferred<ProactiveResponse>();
    await renderApp(pending.promise);
    const greetingSignal = getProactiveGreeting.mock.calls[0][1]!;

    useStream();
    await send("quick question");
    expect(greetingSignal.aborted).toBe(true);
    expect(document.querySelector('[data-kind="greeting"]')).toBeNull();

    // A late answer must not appear or take over the robot.
    await act(async () => pending.resolve(proactive("Late hello", "sleepy")));
    expect(document.body.textContent).not.toContain("Late hello");
    expect(expression()).not.toBe("sleepy");
  });
});

// ---------------------------------------------------------------------------
// Streaming chat (FR-10)
// ---------------------------------------------------------------------------

describe("streaming chat", () => {
  it("streams agent progress, renders the reply and plays the behavior", async () => {
    await renderApp();
    const stream = useStream();
    await send("I'm studying Linear Algebra tonight");

    expect(userMessages().at(-1)!.textContent).toContain("I'm studying Linear Algebra tonight");
    expect(input().value).toBe("");
    expect(lastRebot().dataset.status).toBe("pending");
    expect(lastRebot().textContent).toContain("thinking");

    await stream.send(step("memory", 0));
    await stream.send(step("author", 1));
    await stream.send(step("tester", 2));
    await stream.send(step("author", 3, 2));
    const chips = [...byTestId("agent-steps")!.querySelectorAll("li")].map((li) => li.textContent);
    expect(chips).toEqual(["memory ✓", "author ✓", "tester ✗", "author #2 ✓"]);

    await stream.send(behaviorEvent("Let's break eigenvalues into a 10-minute sprint!", behavior("curious")));
    expect(lastRebot().textContent).toContain("Let's break eigenvalues");
    expect(expression()).toBe("curious");

    await stream.send(DONE);
    expect(lastRebot().dataset.status).toBe("done");
    // Afterwards the steps fold into a closed "How REBOT answered" row under the reply.
    const details = lastRebot().querySelector<HTMLDetailsElement>('[data-testid="agent-steps-details"]')!;
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")!.textContent).toBe("How REBOT answered");
    const list = details.querySelector('[data-testid="agent-steps"]')!;
    expect(list.getAttribute("aria-hidden")).toBeNull();
    expect([...list.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "memory ✓: done",
      "author ✓: done",
      "tester ✗: failed",
      "author #2 ✓: done",
    ]);
    expect(document.querySelectorAll('[data-testid="agent-steps"]')).toHaveLength(1);
    expect(sendButton().textContent).toBe("Send");
  });

  it("sends the chat contract: session, message, mood and local time of day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 19, 9, 0));
    await renderApp();
    useStream();
    await send("  hi REBOT  ");
    expect(lastChatRequest()).toEqual({
      session_id: "student_default",
      message: "hi REBOT",
      mood: null,
      context: { time_of_day: "morning", active_tab: "chat" },
    });
    expect(streamChat.mock.calls.at(-1)![1]).toBeInstanceOf(AbortSignal);
  });

  it("flags the safe fallback behavior and still plays it", async () => {
    await renderApp();
    const stream = useStream();
    await send("hi");
    await stream.send(behaviorEvent("I'm a bit offline, but here!", SAFE_FALLBACK_BEHAVIOR, "fallback"));
    await stream.send(DONE);
    expect(lastRebot().querySelector('[data-testid="fallback-badge"]')).not.toBeNull();
    expect(expression()).toBe("happy");
  });

  it("Enter sends; Shift+Enter does not; blank messages never send", async () => {
    await renderApp();
    type("   ");
    expect(sendButton().disabled).toBe(true);
    pressEnter();
    expect(streamChat).not.toHaveBeenCalled();

    type("line one");
    pressEnter(true);
    expect(streamChat).not.toHaveBeenCalled();

    useStream();
    await act(async () => pressEnter());
    expect(streamChat).toHaveBeenCalledTimes(1);
  });

  it("allows one turn at a time, but typing the next message stays possible", async () => {
    await renderApp();
    const stream = useStream();
    await send("first");
    type("second");
    expect(input().value).toBe("second");
    expect(sendButton().disabled).toBe(true);
    expect(byTestId("surprise-button")!.getAttribute("aria-disabled")).toBe("true");
    await act(async () => byTestId<HTMLButtonElement>("surprise-button")!.click());
    expect(triggerSurprise).not.toHaveBeenCalled();
    await act(async () => pressEnter());
    expect(streamChat).toHaveBeenCalledTimes(1);

    await stream.send(behaviorEvent("one"));
    await stream.send(DONE);
    expect(sendButton().disabled).toBe(false);
    expect(byTestId("surprise-button")!.hasAttribute("aria-disabled")).toBe(false);
  });

  it("ignores a second turn started in the same tick (double Enter, Send + Surprise)", async () => {
    let session!: RebotSessionValue;
    const capture = (value: RebotSessionValue) => {
      session = value;
    };
    function Grab() {
      const value = useRebotSession();
      useEffect(() => capture(value));
      return null;
    }
    getProactiveGreeting.mockReturnValueOnce(Promise.resolve(proactive("hi")));
    render(
      <RebotSessionProvider>
        <Grab />
      </RebotSessionProvider>,
    );
    await act(async () => {});

    useStream();
    await act(async () => {
      const { sendMessage, surprise } = session; // same render: buttons not yet disabled
      void sendMessage("one");
      void sendMessage("two");
      void surprise();
    });
    expect(streamChat).toHaveBeenCalledTimes(1);
    expect(triggerSurprise).not.toHaveBeenCalled();
    expect(session.busy).toBe("chat");
  });

  it("a newer reply replaces the robot's current animation", async () => {
    await renderApp();
    const first = useStream();
    await send("one");
    await first.send(behaviorEvent("one", behavior("sad")));
    await first.send(DONE);
    expect(expression()).toBe("sad");

    const second = useStream();
    await send("two");
    await second.send(behaviorEvent("two", behavior("excited")));
    expect(expression()).toBe("excited");
  });

  describe("failures never crash the UI", () => {
    it("backend unreachable", async () => {
      await renderApp();
      const stream = useStream();
      await send("hi");
      await stream.fail(new ApiError("Could not reach the REBOT backend", 0));
      expect(lastRebot().dataset.status).toBe("error");
      expect(lastRebot().textContent).toMatch(/can't reach my brain/i);
      expect(sendButton().textContent).toBe("Send");
    });

    it("HTTP error", async () => {
      await renderApp();
      const stream = useStream();
      await send("hi");
      await stream.fail(new ApiError("failed", 500, "boom"));
      expect(lastRebot().textContent).toContain("HTTP 500");
    });

    it("stream error event before a reply", async () => {
      await renderApp();
      const stream = useStream();
      await send("hi");
      await stream.send({ event: "error", data: { message: "orchestrator crashed" } });
      expect(lastRebot().dataset.status).toBe("error");
      // The server is reachable (it sent the event): don't blame the connection.
      expect(lastRebot().textContent).toMatch(/went wrong on my side/i);
      expect(lastRebot().textContent).not.toMatch(/can't reach/i);
      // Internal error details are not shown to the student.
      expect(lastRebot().textContent).not.toContain("orchestrator crashed");
    });

    it("stream cut off after the reply keeps the reply", async () => {
      await renderApp();
      const stream = useStream();
      await send("hi");
      await stream.send(behaviorEvent("Here's your answer"));
      await stream.fail(new ApiError('/v1/chat/stream ended before a "done" event.', 200));
      expect(lastRebot().dataset.status).toBe("error");
      expect(lastRebot().textContent).toContain("Here's your answer");
    });

    it("describeRequestError covers every case", () => {
      expect(describeRequestError(new ApiError("x", 0))).toMatch(/can't reach/);
      expect(describeRequestError(new ApiError("x", 422))).toContain("HTTP 422");
      expect(describeRequestError(new ApiError('ended before a "done" event', 200))).toMatch(/cut off/);
      expect(describeRequestError(new TypeError("network error"))).toMatch(/can't reach/);
    });
  });

  it("follows new messages at the bottom, but not while the student reads older ones", async () => {
    await renderApp();
    const log = byTestId("chat-log")!;
    // happy-dom has no layout: give the log fixed scroll metrics.
    let top = 0;
    Object.defineProperty(log, "scrollHeight", { configurable: true, get: () => 1000 });
    Object.defineProperty(log, "clientHeight", { configurable: true, get: () => 200 });
    Object.defineProperty(log, "scrollTop", { configurable: true, get: () => top, set: (v: number) => (top = v) });

    const stream = useStream();
    await send("first");
    expect(top).toBe(1000); // sending always jumps to the newest message

    // The student scrolls up to reread something.
    top = 100;
    act(() => log.dispatchEvent(new Event("scroll")));
    await stream.send(step("memory", 0));
    await stream.send(behaviorEvent("a long answer"));
    expect(top).toBe(100);

    // Back at the bottom: follow again.
    top = 800;
    act(() => log.dispatchEvent(new Event("scroll")));
    await stream.send(DONE);
    expect(top).toBe(1000);
  });

  it("keeps keyboard focus: Send returns it to the input, Surprise me keeps it", async () => {
    await renderApp();
    useStream();
    type("hi");
    sendButton().focus();
    await act(async () => sendButton().click());
    expect(document.activeElement).toBe(input());

    await act(async () => {}); // turn still in flight
    const surprise = byTestId<HTMLButtonElement>("surprise-button")!;
    surprise.focus();
    expect(surprise.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(surprise); // focusable even while unavailable
  });

  it("catches up on replies that arrived while the Chat tab was hidden", async () => {
    let onResize: (() => void) | null = null;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          onResize = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    await renderApp();
    const log = byTestId("chat-log")!;
    let top = 0;
    let height = 0; // hidden tab: no layout
    Object.defineProperty(log, "scrollHeight", { configurable: true, get: () => height });
    Object.defineProperty(log, "scrollTop", { configurable: true, get: () => top, set: (v: number) => (top = v) });

    triggerSurprise.mockResolvedValueOnce(surpriseResponse("A riddle while you were away"));
    await act(async () => byTestId<HTMLButtonElement>("surprise-button")!.click());
    expect(top).toBe(0);

    height = 900; // the tab is shown again
    act(() => onResize!());
    expect(top).toBe(900);
  });

  it("aborts the turn in flight on unmount", async () => {
    const view = await renderApp();
    const stream = useStream();
    await send("hi");
    expect(stream.signal!.aborted).toBe(false);
    view.unmount();
    expect(stream.signal!.aborted).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Mood pills (FR-13) and Surprise Me (FR-14)
// ---------------------------------------------------------------------------

/**
 * The app no longer shows Mood or Surprise me buttons, but the session still
 * carries the mood with every request and can run Surprise Me (the backend's
 * FR-13 and FR-14). These test-only controls drive them.
 */
function SessionControls() {
  const { busy, mood, setMood, surprise } = useRebotSession();
  return (
    <div>
      {MOODS.map(({ value, label }) => (
        <button
          key={value}
          type="button"
          aria-pressed={mood === value}
          data-testid={`mood-${value}`}
          onClick={() => setMood(mood === value ? null : value)}
        >
          {label}
        </button>
      ))}
      <button
        type="button"
        aria-disabled={busy !== null || undefined}
        data-testid="surprise-button"
        onClick={() => {
          if (busy === null) void surprise();
        }}
      >
        {busy === "surprise" ? "Thinking…" : "Surprise me"}
      </button>
    </div>
  );
}

describe("mood and Surprise Me", () => {
  it("the chosen mood goes with chat, and choosing it again clears it", async () => {
    await renderApp();
    act(() => byTestId<HTMLButtonElement>("mood-happy")!.click());
    useStream();
    await send("hi");
    expect(lastChatRequest().mood).toBe("happy");

    act(() => byTestId<HTMLButtonElement>("mood-happy")!.click());
    expect(byTestId("mood-happy")!.getAttribute("aria-pressed")).toBe("false");
  });

  it("knows exactly the five PRD moods", () => {
    expect(MOODS.map((m) => m.label)).toEqual(["Focused", "Bored", "Tired", "Happy", "Stressed"]);
  });

  it("Surprise Me sends the mood, shows the reply in chat and animates REBOT", async () => {
    await renderApp();
    act(() => byTestId<HTMLButtonElement>("mood-bored")!.click());
    const pending = deferred<SurpriseResponse>();
    triggerSurprise.mockReturnValueOnce(pending.promise);

    await act(async () => byTestId<HTMLButtonElement>("surprise-button")!.click());
    expect(triggerSurprise).toHaveBeenCalledWith(
      { session_id: "student_default", mood: "bored" },
      expect.any(AbortSignal),
    );
    expect(byTestId("surprise-button")!.textContent).toBe("Thinking…");
    expect(sendButton().disabled).toBe(true);
    expect(userMessages().at(-1)!.textContent).toContain("Surprise me!");

    await act(async () => pending.resolve(surpriseResponse("Riddle time! What has keys but no locks?")));
    expect(lastRebot().dataset.kind).toBe("surprise");
    expect(lastRebot().textContent).toContain("Riddle time!");
    expect(expression()).toBe("wink");
    expect(byTestId("surprise-button")!.textContent).toBe("Surprise me");
  });

  it("Surprise Me failure is shown in chat, not thrown", async () => {
    await renderApp();
    triggerSurprise.mockRejectedValueOnce(new ApiError("down", 0));
    await act(async () => byTestId<HTMLButtonElement>("surprise-button")!.click());
    expect(lastRebot().dataset.status).toBe("error");
    expect(byTestId("surprise-button")!.hasAttribute("aria-disabled")).toBe(false);
  });

  it("the Study page shows no Mood or Surprise me buttons", async () => {
    await renderApp();
    for (const part of [byTestId("chat-panel")!, byTestId("study-buddy")!]) {
      const labels = [...part.querySelectorAll("button")].map((b) => b.textContent ?? "");
      expect(labels.some((label) => /mood|surprise/i.test(label))).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// Voice I/O (FR-16)
// ---------------------------------------------------------------------------

describe("voice", () => {
  it("without Web Speech, the mic explains itself and typed chat still works", async () => {
    await renderApp();
    const mic = byTestId<HTMLButtonElement>("mic-button")!;
    expect(mic.dataset.micStatus).toBe("unsupported");
    expect(mic.getAttribute("aria-disabled")).toBe("true");
    expect(mic.disabled).toBe(false); // still focusable, so the hint can be read
    const hintId = mic.getAttribute("aria-describedby")!;
    expect(document.getElementById(hintId)!.textContent).toMatch(/isn't supported.*still type/i);
    expect(byTestId("buddy-voice")!.getAttribute("aria-disabled")).toBe("true");

    act(() => mic.click()); // no-op, no throw

    const stream = useStream();
    await send("typed works");
    await stream.send(behaviorEvent("yes it does"));
    expect(lastRebot().textContent).toContain("yes it does");
  });

  it("with the mic denied, the button is blocked with a hint and chat is unaffected", async () => {
    installFakeSpeech();
    stubMicPermission("denied");
    await renderApp();
    const mic = byTestId<HTMLButtonElement>("mic-button")!;
    expect(mic.dataset.micStatus).toBe("denied");
    expect(mic.getAttribute("aria-disabled")).toBe("true");
    expect(byTestId("mic-hint")!.textContent).toMatch(/blocked/i);

    useStream();
    await send("still typing");
    expect(lastChatRequest().message).toBe("still typing");
  });

  it("dictation fills the input without sending", async () => {
    installFakeSpeech();
    await renderApp();
    const { FakeRecognition } = await import("@/test/fakeSpeech");
    type("Explain");
    act(() => byTestId<HTMLButtonElement>("mic-button")!.click());
    expect(byTestId("mic-button")!.getAttribute("aria-pressed")).toBe("true");
    // A toggle keeps one accessible name; only its pressed state changes.
    expect(byTestId("mic-button")!.getAttribute("aria-label")).toBe("Dictate a message");

    act(() => {
      FakeRecognition.latest().hear("eigenvalues please");
      FakeRecognition.latest().end();
    });
    expect(input().value).toBe("Explain eigenvalues please");
    expect(streamChat).not.toHaveBeenCalled();
  });

  it("voice replies read REBOT aloud, the robot talks while the voice plays, and mute silences it", async () => {
    const synth = installFakeSpeech();
    await renderApp();
    // Off by default: nothing was spoken for the greeting.
    expect(synth.speak).not.toHaveBeenCalled();

    const voice = byTestId<HTMLButtonElement>("buddy-voice")!;
    act(() => voice.click());
    expect(voice.getAttribute("aria-pressed")).toBe("true");

    const stream = useStream();
    await send("hi");
    // A behavior without its own dialogue, so only the voice makes REBOT talk.
    await stream.send(behaviorEvent("Hello out loud!", behavior("happy", "")));
    expect(synth.spoken.at(-1)!.text).toBe("Hello out loud!");

    const robot = () => byTestId("robot-stage")!.querySelector("[data-speaking]")!;
    expect(robot().getAttribute("data-speaking")).toBe("false");
    act(() => synth.spoken.at(-1)!.onstart?.());
    expect(robot().getAttribute("data-speaking")).toBe("true");

    synth.cancel.mockClear();
    act(() => soundSynth.setMuted(true));
    expect(synth.cancel).toHaveBeenCalled();

    // While muted, new replies are not spoken.
    await stream.send(DONE);
    const before = synth.speak.mock.calls.length;
    const next = useStream();
    await send("again");
    await next.send(behaviorEvent("Quiet please"));
    expect(synth.speak.mock.calls.length).toBe(before);
  });

  it("turning voice on while a reply is streaming speaks that reply", async () => {
    const synth = installFakeSpeech();
    await renderApp();
    const stream = useStream();
    await send("hi");
    act(() => byTestId<HTMLButtonElement>("buddy-voice")!.click());
    await stream.send(behaviorEvent("Just in time"));
    expect(synth.spoken.at(-1)?.text).toBe("Just in time");
  });

  it("remembers Voice across visits, and a muted REBOT says why she's quiet", async () => {
    const storage = installMemoryStorage();
    try {
      installFakeSpeech();
      const first = await renderApp();
      act(() => byTestId<HTMLButtonElement>("buddy-voice")!.click());
      expect(storage.store.get("rebot:voice-replies")).toBe("1");
      expect(byTestId("buddy-voice-muted")).toBeNull();
      first.unmount();

      // The next visit starts with Voice on.
      const second = await renderApp();
      expect(byTestId("buddy-voice")!.getAttribute("aria-pressed")).toBe("true");

      // Muted (Mute is remembered too): the card says why REBOT is silent.
      act(() => soundSynth.setMuted(true));
      expect(byTestId("buddy-voice-muted")!.textContent).toContain("REBOT is muted");
      act(() => soundSynth.setMuted(false));
      expect(byTestId("buddy-voice-muted")).toBeNull();

      act(() => byTestId<HTMLButtonElement>("buddy-voice")!.click());
      expect(storage.store.get("rebot:voice-replies")).toBe("0");
      second.unmount();
      await renderApp();
      expect(byTestId("buddy-voice")!.getAttribute("aria-pressed")).toBe("false");
    } finally {
      storage.uninstall();
    }
  });

  it("shows why REBOT's voice couldn't play", async () => {
    const synth = installFakeSpeech();
    await renderApp();
    act(() => byTestId<HTMLButtonElement>("buddy-voice")!.click());
    const stream = useStream();
    await send("hi");
    await stream.send(behaviorEvent("Can you hear me?"));
    act(() => synth.spoken.at(-1)!.onerror?.({ error: "synthesis-failed" }));
    expect(byTestId("buddy-voice-error")!.textContent).toContain("speech voice installed");
  });

  it("turning voice replies off stops the current line", async () => {
    const synth = installFakeSpeech();
    await renderApp();
    const voice = byTestId<HTMLButtonElement>("buddy-voice")!;
    act(() => voice.click());
    const stream = useStream();
    await send("hi");
    await stream.send(behaviorEvent("Talking"));
    act(() => synth.spoken.at(-1)!.onstart?.());
    synth.cancel.mockClear();
    act(() => voice.click());
    expect(voice.getAttribute("aria-pressed")).toBe("false");
    expect(synth.cancel).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Chat history on reload, Study Mode and quick-reply chips (issue #33)
// ---------------------------------------------------------------------------

const turn = (id: string, role: string, content: string): ConversationTurn => ({
  id,
  session_id: "student_default",
  role,
  content,
  mood: null,
  created_at: "2026-12-20T10:00:00Z",
});

const memory = (key: string, value: string): MemoryFact => ({
  id: `mem_${key}`,
  session_id: "student_default",
  category: key === "name" ? "profile" : "subject",
  key,
  value,
  confidence: 0.9,
  updated_at: "2026-12-20T10:00:00Z",
});

const sessionProbe: { session?: RebotSessionValue } = {};
function SessionProbe() {
  const value = useRebotSession();
  useEffect(() => {
    sessionProbe.session = value;
  });
  return null;
}

async function renderWithHistory(
  turns: Promise<ConversationTurn[]> | ConversationTurn[],
  greeting: Promise<ProactiveResponse> = Promise.resolve(proactive("Welcome back, Aarav!")),
) {
  getConversationTurns.mockImplementationOnce(async () => ({ session_id: "student_default", turns: await turns }));
  getProactiveGreeting.mockReturnValueOnce(greeting);
  const view = render(
    <RebotSessionProvider>
      <SessionProbe />
      <SessionRebot />
      <SessionControls />
      <StudyBuddy actions={{ startSprint: () => {} }} />
      <ChatPanel />
    </RebotSessionProvider>,
  );
  await act(async () => {});
  return view;
}

const transcript = () =>
  [...document.querySelectorAll<HTMLElement>('[data-testid="chat-message"]')].map(
    (el) => `${el.dataset.role}:${el.textContent!.replace(/^(You|REBOT): /, "")}`,
  );
const chip = (id: string) => byTestId<HTMLButtonElement>(`quick-reply-${id}`);

describe("chat history on reload", () => {
  it("loads stored turns above the fresh greeting, oldest first", async () => {
    await renderWithHistory([
      turn("t1", "user", "What are eigenvalues?"),
      turn("t2", "assistant", "Directions a matrix only stretches."),
    ]);

    expect(getConversationTurns).toHaveBeenCalledWith("student_default", 30, expect.any(AbortSignal));
    expect(transcript()).toEqual([
      "user:What are eigenvalues?",
      "rebot:Directions a matrix only stretches.",
      "rebot:Welcome back, Aarav!",
    ]);
    // A divider separates the earlier conversation from this visit.
    const divider = byTestId("history-divider")!;
    expect(divider.getAttribute("role")).toBe("separator");
    expect(divider.previousElementSibling?.textContent).toContain("Directions a matrix only stretches.");
  });

  it("shows no divider and nothing extra for a new session", async () => {
    await renderWithHistory([]);
    expect(transcript()).toEqual(["rebot:Welcome back, Aarav!"]);
    expect(byTestId("history-divider")).toBeNull();
  });

  it("skips blank turns and treats any non-user role as REBOT", async () => {
    await renderWithHistory([turn("t1", "user", "  "), turn("t2", "rebot", "Hi again!")]);
    expect(transcript()).toEqual(["rebot:Hi again!", "rebot:Welcome back, Aarav!"]);
  });

  it("ignores a failed history load: the greeting and chat still work", async () => {
    await renderWithHistory(Promise.reject(new ApiError("offline", 0)));
    expect(transcript()).toEqual(["rebot:Welcome back, Aarav!"]);
    const stream = useStream();
    await send("hello");
    await stream.send(behaviorEvent("Hi!"));
    await stream.send(DONE);
    expect(transcript()).toEqual(["rebot:Welcome back, Aarav!", "user:hello", "rebot:Hi!"]);
  });

  it("history that arrives after the student typed still goes on top", async () => {
    let resolveTurns!: (turns: ConversationTurn[]) => void;
    await renderWithHistory(new Promise((resolve) => (resolveTurns = resolve)));
    const stream = useStream();
    await send("quick question");
    await stream.send(behaviorEvent("Sure!"));
    await stream.send(DONE);

    await act(async () => resolveTurns([turn("t1", "user", "Earlier message")]));
    expect(transcript()).toEqual([
      "user:Earlier message",
      "rebot:Welcome back, Aarav!",
      "user:quick question",
      "rebot:Sure!",
    ]);
  });

  it("clearTranscript empties the chat and drops history still loading", async () => {
    let resolveTurns!: (turns: ConversationTurn[]) => void;
    await renderWithHistory(new Promise((resolve) => (resolveTurns = resolve)));
    expect(transcript()).toHaveLength(1);

    act(() => sessionProbe.session!.clearTranscript());
    expect(transcript()).toEqual([]);
    expect(document.body.textContent).toContain("Say hi to REBOT to get started.");

    await act(async () => resolveTurns([turn("t1", "user", "Old message")]));
    expect(transcript()).toEqual([]);
  });

  it("clearTranscript cancels the turn in flight and frees the chat", async () => {
    await renderWithHistory([]);
    const stream = useStream();
    await send("hello");
    expect(sessionProbe.session!.busy).toBe("chat");

    await act(async () => sessionProbe.session!.clearTranscript());
    expect(stream.signal?.aborted).toBe(true);
    expect(sessionProbe.session!.busy).toBeNull();
    expect(transcript()).toEqual([]);
  });
});

describe("Study Mode", () => {
  it("is off by default and sends no study_mode (backward compatible)", async () => {
    await renderWithHistory([]);
    const toggle = byTestId<HTMLButtonElement>("study-mode-toggle")!;
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    useStream();
    await send("hi");
    expect(lastChatRequest().context).toEqual({ time_of_day: expect.any(String), active_tab: "chat" });
  });

  it("the toggle sends context.study_mode: \"socratic\" until turned off", async () => {
    await renderWithHistory([]);
    const toggle = byTestId<HTMLButtonElement>("study-mode-toggle")!;
    expect(toggle.tagName).toBe("BUTTON"); // native button: keyboard accessible
    await act(async () => toggle.click());
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(toggle.textContent).toBe("Study mode");

    const first = useStream();
    await send("Explain eigenvalues");
    expect(lastChatRequest().context).toMatchObject({ active_tab: "chat", study_mode: "socratic" });
    await first.send(behaviorEvent("Let's build it up step by step."));
    await first.send(DONE);

    await act(async () => toggle.click());
    useStream();
    await send("thanks");
    expect(lastChatRequest().context).not.toHaveProperty("study_mode");
  });
});

describe("quick-reply chips", () => {
  it("offers a recall quiz and practice problem on the greeting, naming the weak topic", async () => {
    const greeting = proactive("Welcome back! Want a quick 60-second recall quiz on Eigenvalues?");
    greeting.referenced_memories = [memory("name", "Aarav"), memory("weak_topic", "Eigenvalues")];
    await renderWithHistory([], Promise.resolve(greeting));

    expect(byTestId("quick-replies")!.getAttribute("aria-label")).toBe("Quick replies");
    expect(chip("quiz")!.textContent).toBe("60s recall quiz");
    expect(chip("practice")).not.toBeNull();
    expect(chip("simpler")).toBeNull();

    const stream = useStream();
    await act(async () => chip("quiz")!.click());
    expect(lastChatRequest().message).toBe("Quiz me with a quick 60-second recall quiz on Eigenvalues.");
    // A chip asks for Socratic tutoring even with Study Mode off.
    expect(lastChatRequest().context).toMatchObject({ study_mode: "socratic" });
    expect(sessionProbe.session!.studyMode).toBe(false);

    // The chips move to the newest REBOT message; a Socratic reply gets all three.
    expect(byTestId("quick-replies")).toBeNull();
    await stream.send(behaviorEvent("Q1: what does an eigenvector keep?"));
    await stream.send(DONE);
    expect(chip("simpler")).not.toBeNull();
    expect(document.querySelectorAll('[data-testid="quick-replies"]')).toHaveLength(1);
  });

  it("send one turn and disappear until REBOT's reply is done", async () => {
    await renderWithHistory([]);
    const stream = useStream();
    const practice = chip("practice")!;
    await act(async () => practice.click());
    await act(async () => practice.click()); // a second click on the detached chip does nothing
    expect(lastChatRequest().message).toBe("Give me one practice problem to solve, then check my answer.");
    expect(streamChat).toHaveBeenCalledTimes(1);
    expect(byTestId("quick-replies")).toBeNull();

    await stream.send(behaviorEvent("Try this: find the eigenvalues of [[2,0],[0,3]]."));
    await stream.send(DONE);
    expect(byTestId("quick-replies")).not.toBeNull();
  });

  it("aren't offered on a concise reply, an error or the offline greeting", async () => {
    await renderWithHistory([], Promise.reject(new ApiError("offline", 0)));
    expect(byTestId("quick-replies")).toBeNull();
    const stream = useStream();
    await send("hi");
    await stream.send(behaviorEvent("Hello!"));
    await stream.send(DONE);
    expect(byTestId("quick-replies")).toBeNull();
  });

  it("quickRepliesFor picks chips by message kind and state", () => {
    const base: ChatMessage = { id: "m", role: "rebot", kind: "chat", text: "hi", status: "done" };
    expect(quickRepliesFor(undefined)).toEqual([]);
    expect(quickRepliesFor({ ...base, socratic: true })).toBe(QUICK_REPLIES);
    expect(quickRepliesFor(base)).toEqual([]);
    expect(quickRepliesFor({ ...base, kind: "greeting" }).map((r) => r.id)).toEqual(["quiz", "practice"]);
    expect(quickRepliesFor({ ...base, kind: "greeting", status: "error" })).toEqual([]);
    expect(quickRepliesFor({ ...base, kind: "history", socratic: true })).toEqual([]);
    expect(quickRepliesFor({ ...base, role: "user", socratic: true })).toEqual([]);
    expect(quickRepliesFor({ ...base, socratic: true, status: "pending" })).toEqual([]);
  });

  it("greetingTopic prefers weak_topic, then current_subject", () => {
    expect(greetingTopic(undefined)).toBeUndefined();
    expect(greetingTopic([memory("name", "Aarav")])).toBeUndefined();
    expect(greetingTopic([memory("current_subject", "Linear Algebra")])).toBe("Linear Algebra");
    expect(
      greetingTopic([memory("current_subject", "Linear Algebra"), memory("weak_topic", " Eigenvalues ")]),
    ).toBe("Eigenvalues");
  });
});

describe("daily streak", () => {
  it("loads the streak once and shares it with every reader", async () => {
    vi.mocked(api.getProactiveGreeting).mockReturnValue(new Promise<never>(() => {}));
    const seen: Array<number | undefined> = [];
    function Reader() {
      seen.push(useRebotStreaks().streak?.today_minutes);
      return null;
    }
    render(
      <RebotSessionProvider>
        <Reader />
        <Reader />
      </RebotSessionProvider>,
    );
    await act(async () => {});
    expect(api.getStreakStatus).toHaveBeenCalledTimes(1);
    expect(seen.slice(-2)).toEqual([42, 42]);
  });

  it("refuses to be read outside the provider", () => {
    function Reader() {
      useRebotStreaks();
      return null;
    }
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Reader />)).toThrow("useRebotStreaks must be used inside <RebotSessionProvider>.");
  });
});
