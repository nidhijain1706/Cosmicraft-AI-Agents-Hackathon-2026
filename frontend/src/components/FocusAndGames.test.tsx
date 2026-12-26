/**
 * Integration tests: the real session provider, robot pane, and the Focus and
 * Games pages side by side (the app keeps both mounted). Only the network layer (`@/lib/api`) is replaced; timers are fake.
 */

import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ActivityLockProvider } from "@/components/activityLock";
import { FocusPanel } from "@/components/FocusPanel";
import { GamesPanel } from "@/components/GamesPanel";
import { SessionRebot } from "@/test/SessionRebot";
import { RebotSessionProvider, useRebotSession, type RebotSessionValue } from "@/components/RebotSession";
import * as api from "@/lib/api";
import { ApiError } from "@/lib/api";
import { EXPRESSION_TOUR_BEHAVIOR } from "@/lib/sampleBehaviors";
import { SIMON_FLASH_MS, SIMON_GAP_MS, SIMON_LEAD_IN_MS, SIMON_WIN_ROUNDS } from "@/lib/simonSays";
import { soundSynth } from "@/lib/soundSynth";
import { restoreMicPermission, stubMicPermission } from "@/test/fakeSpeech";
import { render } from "@/test/render";
import { helpRequestFor } from "@/components/FocusTimer";
import type {
  ChatStreamEvent,
  FocusCheckinResponse,
  FocusCompleteResponse,
  FocusStartResponse,
  ProactiveResponse,
  SimonResultResponse,
} from "@/types/rebot";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    getFocusPresets: vi.fn(() => new Promise(() => {})),
    // The provider loads the Store wallet on mount.
    getStoreCatalog: vi.fn(() => Promise.resolve({ items: [], categories: [], slots: [] })),
    // The provider also loads the daily streak on mount.
    getStreakStatus: vi.fn(() => import("@/test/streaks").then(({ streakStatus }) => streakStatus())),
    getStoreState: vi.fn(() =>
      Promise.resolve({ session_id: "student_default", coins: 0, owned_items: [], equipped_items: {} }),
    ),
    getProactiveGreeting: vi.fn(),
    getConversationTurns: vi.fn(() => Promise.resolve({ session_id: "student_default", turns: [] })),
    startFocus: vi.fn(),
    completeFocus: vi.fn(),
    checkinFocus: vi.fn(),
    streamChat: vi.fn(),
    recordSimonResult: vi.fn(),
    // The Games page cards read best scores; nobody has played yet.
    getGameHighScores: vi.fn(() => Promise.resolve({ session_id: "student_default", scores: {} })),
  };
});

const getProactiveGreeting = vi.mocked(api.getProactiveGreeting);
const startFocus = vi.mocked(api.startFocus);
const completeFocus = vi.mocked(api.completeFocus);
const checkinFocus = vi.mocked(api.checkinFocus);
const streamChat = vi.mocked(api.streamChat);
const recordSimonResult = vi.mocked(api.recordSimonResult);

const byTestId = <T extends Element = HTMLElement>(id: string) =>
  document.querySelector<T>(`[data-testid="${id}"]`)!;
const expression = () => byTestId("rebot-robot").getAttribute("data-eyes");
const clock = () => byTestId("focus-clock").textContent;
const focusStatus = () => byTestId("focus-status").textContent;
const simonStatus = () => byTestId("simon-status").textContent;

const click = (id: string) => act(async () => byTestId<HTMLButtonElement>(id).click());
const advance = (ms: number) => act(async () => vi.advanceTimersByTime(ms));

function focusStarted(seconds: number, focusId = "foc_1"): FocusStartResponse {
  return {
    focus_id: focusId,
    session_id: "student_default",
    status: "in_progress",
    duration_sec: seconds,
    topic: null,
    started_at: "2026-12-20T10:00:00Z",
  };
}

function focusCompleted(total: number, status = "completed"): FocusCompleteResponse {
  return { focus_id: "foc_1", status, completed_sprints_total: total, memory_updates: [] };
}

function simonRecorded(highScore: number): SimonResultResponse {
  return { game_id: "gam_1", session_id: "student_default", recorded: true, high_score: highScore, memory_updates: [] };
}

const probe: { session?: RebotSessionValue } = {};
function SessionProbe() {
  const value = useRebotSession();
  useEffect(() => {
    probe.session = value;
  });
  return null;
}

/**
 * Render the robot and both panels, with Simon Says opened from its card on
 * the Games page. The greeting never arrives, so REBOT starts idle.
 */
async function renderPanel() {
  getProactiveGreeting.mockReturnValue(new Promise<ProactiveResponse>(() => {}));
  const view = render(
    <RebotSessionProvider>
      <SessionProbe />
      <SessionRebot />
      <ActivityLockProvider>
        <FocusPanel />
        <GamesPanel />
      </ActivityLockProvider>
    </RebotSessionProvider>,
  );
  await act(async () => {});
  await click("games-play-simon_says");
  return view;
}

function typeTopic(text: string) {
  const input = byTestId<HTMLInputElement>("focus-topic");
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setValue.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 20, 10, 0, 0));
  stubMicPermission("prompt");
});

afterEach(() => {
  vi.clearAllMocks();
  restoreMicPermission();
});

// ---------------------------------------------------------------------------
// Focus Mode (FR-11, AC-4)
// ---------------------------------------------------------------------------

describe("Focus page: the Daily Streak anchor", () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  it("scrolls to the streak card when opened at #streak (the landing desk's calendar)", async () => {
    window.history.replaceState(null, "", "/app/focus#streak");
    const scrolled: Element[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      await renderPanel();
      await act(async () => {
        vi.advanceTimersByTime(100);
      });
      const card = document.getElementById("streak");
      expect(card).not.toBeNull();
      expect(card!.querySelector('[data-testid="streak-widget"]')).not.toBeNull();
      expect(scrolled).toContain(card);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("keeps the card in view while the page loads, until the student scrolls", async () => {
    window.history.replaceState(null, "", "/app/focus#streak");
    const resized: Array<() => void> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    let scrolls = 0;
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      if (this.id === "streak") scrolls += 1;
    };
    try {
      await renderPanel();
      await act(async () => {
        vi.advanceTimersByTime(100);
      });
      expect(scrolls).toBe(1);
      resized.forEach((callback) => callback()); // the streak card's data arrives: the page grows
      expect(scrolls).toBe(2);
      window.dispatchEvent(new Event("wheel")); // the student scrolls: leave the page alone
      resized.forEach((callback) => callback());
      expect(scrolls).toBe(2);
    } finally {
      Element.prototype.scrollIntoView = original;
      vi.unstubAllGlobals();
    }
  });

  it("doesn't scroll without the anchor", async () => {
    const scrolled: Element[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      await renderPanel();
      await act(async () => {
        vi.advanceTimersByTime(100);
      });
      expect(scrolled).not.toContain(document.getElementById("streak"));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});

describe("Focus Mode timer", () => {
  it("runs a sprint with focused eyes, then celebrates and logs it", async () => {
    startFocus.mockResolvedValueOnce(focusStarted(1500));
    completeFocus.mockResolvedValueOnce(focusCompleted(3));
    await renderPanel();

    await click("focus-preset-25-5");
    expect(clock()).toBe("25:00");
    typeTopic("  Linear Algebra  ");
    await click("focus-start");

    expect(startFocus).toHaveBeenCalledWith({ session_id: "student_default", duration_sec: 1500, topic: "Linear Algebra" });
    expect(expression()).toBe("focused");
    expect(focusStatus()).toContain("Focus sprint started: 25 minutes");
    expect(byTestId("focus-preset-90-15").getAttribute("aria-disabled")).toBe("true");

    await advance(5_000);
    expect(clock()).toBe("24:55");
    expect(completeFocus).not.toHaveBeenCalled();

    await advance(1_495_000);
    expect(clock()).toBe("00:00");
    expect(completeFocus).toHaveBeenCalledTimes(1);
    expect(completeFocus).toHaveBeenCalledWith({
      session_id: "student_default",
      focus_id: "foc_1",
      completed: true,
      local_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      timezone_offset_min: expect.any(Number),
    });
    // The celebration plays (its first keyframe is `excited`).
    expect(expression()).toBe("excited");
    expect(focusStatus()).toBe("Sprint complete! That's 3 focus sprints so far.");
    expect(byTestId("focus-start").textContent).toBe("Start another");

    // After the celebration REBOT goes back to its normal idle pose.
    await advance(3_000);
    expect(expression()).toBe("neutral");
  });

  it("keeps time from the deadline even if ticks are delayed (background tab)", async () => {
    startFocus.mockResolvedValueOnce(focusStarted(2700));
    await renderPanel();
    await click("focus-preset-45-5");
    await click("focus-start");

    // The browser throttles timers: the clock jumps 42 s at once.
    vi.setSystemTime(Date.now() + 42_000);
    await advance(250);
    expect(clock()).toBe("44:18");
  });

  it("pauses and resumes without losing time", async () => {
    startFocus.mockResolvedValueOnce(focusStarted(2700));
    await renderPanel();
    await click("focus-preset-45-5");
    await click("focus-start");
    await advance(20_000);

    await click("focus-pause");
    expect(clock()).toBe("44:40");
    expect(expression()).toBe("neutral");
    await advance(30_000);
    expect(clock()).toBe("44:40");

    await click("focus-resume");
    expect(expression()).toBe("focused");
    await advance(10_000);
    expect(clock()).toBe("44:30");
    expect(completeFocus).not.toHaveBeenCalled();
  });

  it("reset cancels the sprint on the server and restores REBOT", async () => {
    startFocus.mockResolvedValueOnce(focusStarted(3000));
    completeFocus.mockResolvedValueOnce(focusCompleted(0, "cancelled"));
    await renderPanel();
    await click("focus-preset-50-10");
    await click("focus-start");
    await advance(10_000);

    // It cancels (no coins, not saved), so it must not read like finishing.
    expect(byTestId("focus-reset").textContent).toBe("Cancel sprint");
    await click("focus-reset");
    expect(byTestId("focus-reset").textContent).toBe("Reset");
    expect(completeFocus).toHaveBeenCalledWith({ session_id: "student_default", focus_id: "foc_1", completed: false });
    expect(clock()).toBe("50:00");
    expect(expression()).toBe("neutral");
    expect(focusStatus()).toBe("Sprint cancelled.");

    // The old sprint can no longer finish.
    await advance(4_000_000);
    expect(completeFocus).toHaveBeenCalledTimes(1);
  });

  it("still runs offline, and says the sprint wasn't saved", async () => {
    startFocus.mockRejectedValueOnce(new ApiError("offline", 0));
    await renderPanel();
    await click("focus-preset-25-5");
    await click("focus-start");
    expect(focusStatus()).toContain("won't be saved");
    expect(expression()).toBe("focused");

    await advance(1_500_000);
    expect(completeFocus).not.toHaveBeenCalled();
    expect(focusStatus()).toContain("wasn't saved");
  });

  it("reports a failed save without hiding the celebration", async () => {
    startFocus.mockResolvedValueOnce(focusStarted(1500));
    completeFocus.mockRejectedValueOnce(new ApiError("boom", 500));
    await renderPanel();
    await click("focus-preset-25-5");
    await click("focus-start");
    await advance(1_500_000);
    expect(expression()).toBe("excited");
    expect(focusStatus()).toBe("Sprint complete! REBOT couldn't save it this time.");
  });

  it("completes a sprint whose start request was still pending when time ran out", async () => {
    let resolveStart!: (value: FocusStartResponse) => void;
    startFocus.mockReturnValueOnce(new Promise((resolve) => (resolveStart = resolve)));
    completeFocus.mockResolvedValueOnce(focusCompleted(1));
    await renderPanel();
    await click("focus-preset-25-5");
    await click("focus-start");
    await advance(1_500_000);
    expect(completeFocus).not.toHaveBeenCalled();

    await act(async () => resolveStart(focusStarted(1500, "foc_late")));
    expect(completeFocus).toHaveBeenCalledWith({
      session_id: "student_default",
      focus_id: "foc_late",
      completed: true,
      local_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      timezone_offset_min: expect.any(Number),
    });
    expect(focusStatus()).toBe("Sprint complete! That's 1 focus sprint so far.");
  });

  it("can't change the preset or start twice while running", async () => {
    startFocus.mockResolvedValue(focusStarted(1500));
    await renderPanel();
    await click("focus-preset-45-5");
    await click("focus-start");
    await click("focus-preset-25-5");
    expect(clock()).toBe("45:00");
    expect(byTestId("focus-preset-45-5").getAttribute("aria-pressed")).toBe("true");
    expect(byTestId("focus-topic").hasAttribute("readonly")).toBe(true);
    expect(startFocus).toHaveBeenCalledTimes(1);
  });

  it("gives the robot back and cancels the sprint if the panel unmounts mid-sprint", async () => {
    startFocus.mockResolvedValueOnce(focusStarted(2700));
    completeFocus.mockResolvedValueOnce(focusCompleted(0, "cancelled"));
    getProactiveGreeting.mockReturnValue(new Promise<ProactiveResponse>(() => {}));
    const view = render(
      <RebotSessionProvider>
        <SessionRebot />
        <ActivityLockProvider>
          <FocusPanel />
          <GamesPanel />
        </ActivityLockProvider>
      </RebotSessionProvider>,
    );
    await act(async () => {});
    await click("focus-preset-45-5");
    await click("focus-start");
    expect(expression()).toBe("focused");

    view.rerender(
      <RebotSessionProvider>
        <SessionRebot />
      </RebotSessionProvider>,
    );
    await act(async () => {});
    expect(expression()).toBe("neutral");
    expect(completeFocus).toHaveBeenCalledWith({ session_id: "student_default", focus_id: "foc_1", completed: false });
  });
});

// ---------------------------------------------------------------------------
// Simon Says (FR-12)
// ---------------------------------------------------------------------------

/** Time REBOT needs to show a sequence of `length` pads. */
const showTime = (length: number) => SIMON_LEAD_IN_MS + length * (SIMON_FLASH_MS + SIMON_GAP_MS) + 1;

describe("Simon Says", () => {
  it("shows the sequence on the robot and the pads, with tones", async () => {
    const tone = vi.spyOn(soundSynth, "playTone");
    vi.spyOn(Math, "random").mockReturnValue(0.6); // always "excited"
    await renderPanel();

    await click("simon-start");
    expect(simonStatus()).toBe(`Round 1 of ${SIMON_WIN_ROUNDS}: watch REBOT…`);
    await advance(SIMON_LEAD_IN_MS);
    expect(byTestId("simon-pad-excited").dataset.lit).toBe("true");
    expect(expression()).toBe("excited");
    // The pad's colour matches the name it is announced with.
    expect(byTestId("simon-pad-excited").className).toContain("bg-tb-sunflower ");
    expect(byTestId("simon-pad-wink").className).toContain("bg-[#fde4f0]");
    expect(tone).toHaveBeenCalledWith(493.88, SIMON_FLASH_MS - 50);

    await advance(SIMON_FLASH_MS);
    expect(byTestId("simon-pad-excited").dataset.lit).toBeUndefined();
    expect(expression()).toBe("neutral");

    await advance(SIMON_GAP_MS);
    expect(simonStatus()).toBe("Your turn: 0 of 1 repeated.");
    expect(expression()).toBe("thinking");
  });

  it("ignores pad presses while REBOT is still showing", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    await renderPanel();
    await click("simon-start");
    expect(byTestId("simon-pad-happy").getAttribute("aria-disabled")).toBe("true");
    await click("simon-pad-wink");
    expect(recordSimonResult).not.toHaveBeenCalled();
    expect(simonStatus()).toContain("watch REBOT");
  });

  it("loses on a wrong pad, logs the result and plays the consolation", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0); // always "happy"
    recordSimonResult.mockResolvedValueOnce(simonRecorded(4));
    await renderPanel();
    await click("simon-start");
    await advance(showTime(1));

    await click("simon-pad-wink");
    expect(recordSimonResult).toHaveBeenCalledWith({ session_id: "student_default", won: false, score: 0, rounds: 1 });
    expect(expression()).toBe("sad");
    expect(simonStatus()).toBe("Oops, that one was Happy. You reached round 1 with a score of 0. High score: 4.");
    expect(byTestId("simon-start").textContent).toBe("Play again");
  });

  it(`wins after ${SIMON_WIN_ROUNDS} rounds, played from the keyboard`, async () => {
    vi.spyOn(Math, "random").mockReturnValue(0); // always "happy" (key 1)
    recordSimonResult.mockResolvedValueOnce(simonRecorded(5));
    await renderPanel();
    await click("simon-start");
    const game = byTestId("simon-says");

    for (let round = 1; round <= SIMON_WIN_ROUNDS; round++) {
      await advance(showTime(round));
      expect(simonStatus()).toBe(`Your turn: 0 of ${round} repeated.`);
      for (let i = 0; i < round; i++) {
        await act(async () => {
          game.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
        });
      }
    }

    expect(recordSimonResult).toHaveBeenCalledTimes(1);
    expect(recordSimonResult).toHaveBeenCalledWith({
      session_id: "student_default",
      won: true,
      score: SIMON_WIN_ROUNDS,
      rounds: SIMON_WIN_ROUNDS,
    });
    expect(expression()).toBe("excited");
    expect(simonStatus()).toBe(`You won! All ${SIMON_WIN_ROUNDS} rounds. High score: 5.`);
  });

  it("other behaviors can't hide the sequence while a game runs", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    recordSimonResult.mockResolvedValueOnce(simonRecorded(1));
    await renderPanel();
    await click("simon-start");
    await advance(SIMON_LEAD_IN_MS);
    expect(expression()).toBe("happy");

    // e.g. a Surprise Me or chat reply arriving mid-game
    await act(async () => probe.session!.playBehavior(EXPRESSION_TOUR_BEHAVIOR));
    expect(expression()).toBe("happy");
    await advance(SIMON_FLASH_MS);
    expect(expression()).toBe("neutral");

    // Once the game ends, behaviors play again.
    await advance(SIMON_GAP_MS);
    await click("simon-pad-wink");
    await advance(5_000);
    await act(async () => probe.session!.playBehavior(EXPRESSION_TOUR_BEHAVIOR));
    expect(expression()).toBe(EXPRESSION_TOUR_BEHAVIOR.keyframes[0].eyes);
  });

  it("mashing pads never changes the robot faster than 250 ms", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0); // always "happy"
    await renderPanel();
    await click("simon-start");
    await advance(showTime(1) + 300);
    await click("simon-pad-happy"); // round 1 done; round 2 starts showing
    expect(expression()).toBe("happy");
    expect(byTestId("simon-pad-happy").dataset.lit).toBe("true");
    // The pressed pad finishes its flash before REBOT dims for the next round.
    await advance(250);
    expect(expression()).toBe("happy");
    await advance(100);
    expect(expression()).toBe("neutral");

    await advance(showTime(2) - 350); // 1 ms after REBOT switches to "your turn"
    // Pressing right then doesn't flicker the robot either.
    await click("simon-pad-happy");
    expect(expression()).toBe("thinking");
    await advance(400);
    await click("simon-pad-happy");
    expect(expression()).toBe("happy");
    await advance(100);
    await click("simon-pad-happy"); // 100 ms later: the pad lights, the robot doesn't change
    expect(byTestId("simon-pad-happy").dataset.lit).toBe("true");
    expect(expression()).toBe("happy");
  });

  it("ignores other keys and modified number keys", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    await renderPanel();
    await click("simon-start");
    await advance(showTime(1));
    const game = byTestId("simon-says");
    await act(async () => {
      for (const init of [{ key: "5" }, { key: "a" }, { key: "2", ctrlKey: true }]) {
        game.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }));
      }
    });
    expect(simonStatus()).toBe("Your turn: 0 of 1 repeated.");
  });

  it("stopping a game records nothing and frees the robot", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    await renderPanel();
    await click("simon-start");
    await advance(SIMON_LEAD_IN_MS);
    expect(expression()).toBe("happy");

    await click("simon-stop");
    expect(expression()).toBe("neutral");
    expect(simonStatus()).toBe("Game stopped. It wasn't recorded.");
    await advance(10_000);
    expect(expression()).toBe("neutral");
    expect(recordSimonResult).not.toHaveBeenCalled();
  });

  it("says so when the result can't be saved", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    recordSimonResult.mockRejectedValueOnce(new ApiError("offline", 0));
    await renderPanel();
    await click("simon-start");
    await advance(showTime(1));
    await click("simon-pad-curious");
    expect(simonStatus()).toContain("REBOT couldn't save this game.");
  });

  it("a slow save from an earlier game doesn't overwrite the latest result", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    let resolveFirst!: (value: SimonResultResponse) => void;
    recordSimonResult
      .mockReturnValueOnce(new Promise((resolve) => (resolveFirst = resolve)))
      .mockResolvedValueOnce(simonRecorded(2));
    await renderPanel();

    // Game 1: lose; its save hangs.
    await click("simon-start");
    await advance(showTime(1));
    await click("simon-pad-wink");
    // Game 2: lose too; its save lands first.
    await click("simon-start");
    await advance(showTime(1));
    await click("simon-pad-excited");
    expect(simonStatus()).toBe("Oops, that one was Happy. You reached round 1 with a score of 0. High score: 2.");

    await act(async () => resolveFirst(simonRecorded(9)));
    expect(simonStatus()).toBe("Oops, that one was Happy. You reached round 1 with a score of 0. High score: 2.");
  });
});

// ---------------------------------------------------------------------------
// One activity at a time
// ---------------------------------------------------------------------------

describe("Focus and Simon Says share the robot", () => {
  it("blocks Simon Says while a sprint runs, and the reverse", async () => {
    startFocus.mockResolvedValueOnce(focusStarted(2700));
    completeFocus.mockResolvedValue(focusCompleted(0, "cancelled"));
    vi.spyOn(Math, "random").mockReturnValue(0);
    await renderPanel();

    await click("focus-preset-45-5");
    await click("focus-start");
    expect(byTestId("simon-start").getAttribute("aria-disabled")).toBe("true");
    expect(byTestId("simon-says").textContent).toContain("Finish or reset your focus sprint first.");
    await click("simon-start");
    expect(simonStatus()).not.toContain("watch REBOT");

    await click("focus-reset");
    await click("simon-start");
    expect(simonStatus()).toContain("watch REBOT");
    expect(byTestId("focus-start").getAttribute("aria-disabled")).toBe("true");
    await click("focus-start");
    expect(startFocus).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// REBOT on the Games page
// ---------------------------------------------------------------------------

describe("REBOT on the Games page", () => {
  const gamesRebot = () => byTestId("games-rebot");
  const bubble = () => byTestId("games-bubble").textContent;
  /** How many times REBOT has nodded, hopped and waved. */
  const moves = () => byTestId("games-companion").dataset.moves;

  it("shows the game's expressions and cheers you through a win", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0); // always "happy" (key 1)
    recordSimonResult.mockResolvedValueOnce(simonRecorded(5));
    await renderPanel();
    expect(bubble()).toBe("Ready when you are! Press Start game and watch my face.");

    await click("simon-start");
    expect(bubble()).toBe("Watch my face closely…");
    expect(moves()).toBe("1,0,0");
    await advance(SIMON_LEAD_IN_MS);
    // The Games REBOT is the session's robot: it flashes the pad's face too.
    expect(gamesRebot().dataset.eyes).toBe("happy");

    const game = byTestId("simon-says");
    const press = () =>
      act(async () => {
        game.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
      });
    for (let round = 1; round <= SIMON_WIN_ROUNDS; round++) {
      await advance(showTime(round));
      expect(gamesRebot().dataset.eyes).toBe("thinking");
      expect(bubble()).toBe("Your turn! Copy what I showed you.");
      for (let i = 0; i < round; i++) {
        await press();
        if (i < round - 1) expect(bubble()).toBe(`Nice, ${i + 1} of ${round}. Keep going!`);
      }
      if (round < SIMON_WIN_ROUNDS) expect(bubble()).toBe(`Round ${round + 1}! Watch closely…`);
    }

    expect(bubble()).toBe(`You beat all ${SIMON_WIN_ROUNDS} rounds! You've got a great memory.`);
    // One nod to start, a hop for each round cleared before the last, a wave for the win.
    expect(moves()).toBe(`1,${SIMON_WIN_ROUNDS - 1},1`);
    expect(gamesRebot().dataset.eyes).toBe("excited");
  });

  it("consoles you after a loss and offers a rematch", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0); // always "happy"
    recordSimonResult.mockResolvedValue(simonRecorded(4));
    await renderPanel();
    await click("simon-start");
    await advance(showTime(1));
    await click("simon-pad-wink");
    expect(bubble()).toBe("So close! Want to try again?");
    expect(gamesRebot().dataset.eyes).toBe("sad");

    await click("simon-start");
    await advance(showTime(1));
    await click("simon-pad-happy");
    await advance(showTime(2));
    await click("simon-pad-wink");
    expect(bubble()).toBe("You made it to round 2! Want a rematch?");
  });

  it("asks you to finish your sprint first", async () => {
    startFocus.mockResolvedValueOnce(focusStarted(2700));
    completeFocus.mockResolvedValue(focusCompleted(0, "cancelled"));
    await renderPanel();
    await click("focus-preset-45-5");
    await click("focus-start");
    expect(bubble()).toBe("Let's finish your focus sprint first, then we can play!");
    await click("focus-reset");
    expect(bubble()).toBe("Ready when you are! Press Start game and watch my face.");
  });
});

// ---------------------------------------------------------------------------
// Sprint goal check-in, Focus -> Break -> Focus and ambient sound (issue #33)
// ---------------------------------------------------------------------------

const checkedIn = (achieved: boolean): FocusCheckinResponse => ({ focus_id: "foc_1", achieved, memory_updates: [] });

/** Run a 25-minute sprint (25/5, with `topic` if given) to the end. */
async function finishSprint(topic?: string) {
  startFocus.mockResolvedValueOnce(focusStarted(1500));
  completeFocus.mockResolvedValueOnce(focusCompleted(1));
  await click("focus-preset-25-5");
  if (topic !== undefined) typeTopic(topic);
  await click("focus-start");
  await advance(1_500_000);
}

describe("Sprint goal check-in", () => {
  it("asks about the sprint's topic and saves 'Yes, nailed it!' as achieved", async () => {
    checkinFocus.mockResolvedValueOnce(checkedIn(true));
    await renderPanel();
    await finishSprint("  Eigenvalues ");
    // Editing the box after the sprint doesn't change what is checked in.
    typeTopic("Something else");

    const checkin = byTestId("focus-checkin");
    expect(checkin.getAttribute("role")).toBe("group");
    expect(checkin.textContent).toContain("Did you finish Eigenvalues?");
    const before = probe.session!.memoryVersion;

    await click("focus-checkin-yes");
    expect(checkinFocus).toHaveBeenCalledWith({
      session_id: "student_default",
      focus_id: "foc_1",
      topic: "Eigenvalues",
      achieved: true,
    });
    expect(byTestId("focus-checkin-result").textContent).toBe("Nice work on Eigenvalues! REBOT will remember that.");
    expect(probe.session!.memoryVersion).toBeGreaterThan(before);
    expect(document.querySelector('[data-testid="focus-ask-help"]')).toBeNull();
  });

  it("'Still working on it' saves not-achieved and offers help from REBOT in Study Mode", async () => {
    checkinFocus.mockResolvedValueOnce(checkedIn(false));
    streamChat.mockImplementationOnce(async function* (): AsyncGenerator<ChatStreamEvent> {
      yield { event: "done", data: { run_id: "run_1", status: "completed" } };
    });
    await renderPanel();
    await finishSprint("Eigenvalues");

    await click("focus-checkin-no");
    expect(checkinFocus).toHaveBeenCalledWith(expect.objectContaining({ achieved: false, topic: "Eigenvalues" }));
    expect(byTestId("focus-checkin-result").textContent).toContain("help you review Eigenvalues");

    await click("focus-ask-help");
    expect(probe.session!.studyMode).toBe(true);
    expect(streamChat).toHaveBeenCalledTimes(1);
    const request = streamChat.mock.calls[0][0];
    expect(request.message).toBe(helpRequestFor("Eigenvalues"));
    expect(request.message).toBe("I'm stuck on Eigenvalues. Can you help me understand it step by step?");
    expect(request.context).toMatchObject({ study_mode: "socratic" });
  });

  it("'Ask REBOT for help' waits while REBOT is answering another message", async () => {
    checkinFocus.mockResolvedValueOnce(checkedIn(false));
    // A chat reply that never finishes keeps REBOT busy.
    streamChat.mockImplementationOnce(async function* (): AsyncGenerator<ChatStreamEvent> {
      await new Promise(() => {});
    });
    await renderPanel();
    await finishSprint("Eigenvalues");
    await click("focus-checkin-no");
    await act(async () => void probe.session!.sendMessage("hello"));
    expect(probe.session!.busy).toBe("chat");

    await click("focus-ask-help");
    expect(streamChat).toHaveBeenCalledTimes(1); // only "hello"
    expect(probe.session!.studyMode).toBe(false);
    expect(focusStatus()).toBe("REBOT is still answering in Chat. Try again in a moment.");
  });

  it("isn't shown for a sprint without a topic", async () => {
    await renderPanel();
    await finishSprint();
    expect(document.querySelector('[data-testid="focus-checkin"]')).toBeNull();
    expect(byTestId("focus-break")).not.toBeNull();
  });

  it("explains when an unsaved (offline) sprint can't be checked in", async () => {
    startFocus.mockRejectedValueOnce(new ApiError("offline", 0));
    await renderPanel();
    await click("focus-preset-25-5");
    typeTopic("Eigenvalues");
    await click("focus-start");
    await advance(1_500_000);

    await click("focus-checkin-yes");
    expect(checkinFocus).not.toHaveBeenCalled();
    expect(byTestId("focus-checkin-error").textContent).toContain("wasn't saved");
  });

  it("lets the student retry when saving the check-in fails", async () => {
    checkinFocus.mockRejectedValueOnce(new ApiError("boom", 500)).mockResolvedValueOnce(checkedIn(true));
    await renderPanel();
    await finishSprint("Eigenvalues");

    await click("focus-checkin-yes");
    expect(byTestId("focus-checkin-error").textContent).toBe("Couldn't save your check-in. Please try again.");
    expect(byTestId("focus-checkin-yes")).not.toBeNull();

    await click("focus-checkin-yes");
    expect(checkinFocus).toHaveBeenCalledTimes(2);
    expect(byTestId("focus-checkin-result")).not.toBeNull();
    expect(document.querySelector('[data-testid="focus-checkin-error"]')).toBeNull();
  });

  it("ignores a second answer while the first is saving", async () => {
    let resolveCheckin!: (value: FocusCheckinResponse) => void;
    checkinFocus.mockReturnValueOnce(new Promise((resolve) => (resolveCheckin = resolve)));
    await renderPanel();
    await finishSprint("Eigenvalues");

    await click("focus-checkin-yes");
    expect(byTestId("focus-checkin-no").getAttribute("aria-disabled")).toBe("true");
    await click("focus-checkin-no");
    expect(checkinFocus).toHaveBeenCalledTimes(1);
    await act(async () => resolveCheckin(checkedIn(true)));
    expect(byTestId("focus-checkin-result").textContent).toContain("Nice work");
  });

  it("drops a late check-in answer once a new sprint started", async () => {
    let resolveCheckin!: (value: FocusCheckinResponse) => void;
    checkinFocus.mockReturnValueOnce(new Promise((resolve) => (resolveCheckin = resolve)));
    await renderPanel();
    await finishSprint("Eigenvalues");
    await click("focus-checkin-no");

    startFocus.mockResolvedValueOnce(focusStarted(1500, "foc_2"));
    await click("focus-start");
    expect(document.querySelector('[data-testid="focus-checkin"]')).toBeNull();
    await act(async () => resolveCheckin(checkedIn(false)));
    expect(document.querySelector('[data-testid="focus-checkin"]')).toBeNull();
  });
});

describe("Sprint goal check-in after Reset", () => {
  it("a save still in flight can't bring the check-in back after Reset", async () => {
    let resolveCheckin!: (value: FocusCheckinResponse) => void;
    checkinFocus.mockReturnValueOnce(new Promise((resolve) => (resolveCheckin = resolve)));
    await renderPanel();
    await finishSprint("Linear Algebra");
    await click("focus-checkin-yes");
    await click("focus-reset");
    expect(document.querySelector('[data-testid="focus-checkin"]')).toBeNull();

    const before = probe.session!.memoryVersion;
    await act(async () => resolveCheckin(checkedIn(true)));
    expect(document.querySelector('[data-testid="focus-checkin"]')).toBeNull();
    // It was saved, so the Memory Dashboard still refreshes.
    expect(probe.session!.memoryVersion).toBeGreaterThan(before);
  });

  it("picking a new preset clears an unanswered check-in", async () => {
    await renderPanel();
    await finishSprint("Linear Algebra");
    expect(byTestId("focus-checkin")).not.toBeNull();
    await click("focus-preset-90-15");
    expect(document.querySelector('[data-testid="focus-checkin"]')).toBeNull();
  });
});

describe("Focus -> Break -> Focus", () => {
  it("a slow 'sprint saved' reply doesn't replace the break message", async () => {
    let resolveComplete!: (value: FocusCompleteResponse) => void;
    startFocus.mockResolvedValueOnce(focusStarted(1500));
    completeFocus.mockReturnValueOnce(new Promise((resolve) => (resolveComplete = resolve)));
    await renderPanel();
    await click("focus-preset-25-5");
    await click("focus-start");
    await advance(1_500_000);
    await click("focus-break");
    const before = probe.session!.memoryVersion;

    await act(async () => resolveComplete(focusCompleted(4)));
    expect(focusStatus()).toContain("Break time: 5 minutes");
    expect(probe.session!.memoryVersion).toBeGreaterThan(before);
  });

  it("offers a 5m break after a sprint, then round 2", async () => {
    await renderPanel();
    await finishSprint("Eigenvalues");
    expect(startFocus).toHaveBeenCalledTimes(1);

    await click("focus-break");
    expect(clock()).toBe("05:00");
    expect(byTestId("focus-mode-label").textContent).toBe("Break");
    expect(byTestId("focus-clock").getAttribute("aria-label")).toBe("Break time left");
    expect(focusStatus()).toContain("Break time: 5 minutes");
    // A break isn't a focus sprint: nothing is logged, REBOT isn't "focused",
    // presets are locked, and Simon Says stays playable.
    expect(startFocus).toHaveBeenCalledTimes(1);
    expect(expression()).not.toBe("focused");
    expect(byTestId("focus-preset-90-15").getAttribute("aria-disabled")).toBe("true");
    expect(byTestId("simon-start").getAttribute("aria-disabled")).toBeNull();

    await advance(5 * 60_000);
    expect(clock()).toBe("00:00");
    expect(focusStatus()).toBe("Break's up — ready for round 2?");
    expect(document.querySelector('[data-testid="focus-break"]')).toBeNull();

    startFocus.mockResolvedValueOnce(focusStarted(1500, "foc_2"));
    await click("focus-next-sprint");
    expect(startFocus).toHaveBeenLastCalledWith({ session_id: "student_default", duration_sec: 1500, topic: "Eigenvalues" });
    expect(clock()).toBe("25:00");
    expect(expression()).toBe("focused");
    expect(document.querySelector('[data-testid="focus-mode-label"]')).toBeNull();
  });

  it("the break's length follows the option: 50/10 offers a 10m break", async () => {
    startFocus.mockResolvedValueOnce(focusStarted(3000));
    completeFocus.mockResolvedValueOnce(focusCompleted(1));
    await renderPanel();
    await click("focus-preset-50-10");
    expect(clock()).toBe("50:00");
    await click("focus-start");
    expect(startFocus).toHaveBeenCalledWith({ session_id: "student_default", duration_sec: 3000, topic: null });
    await advance(3_000_000);
    expect(byTestId("focus-break").textContent).toBe("Take a 10m break with REBOT");
    await click("focus-break");
    expect(clock()).toBe("10:00");
    expect(focusStatus()).toContain("Break time: 10 minutes");
    await advance(10 * 60_000);
    expect(focusStatus()).toBe("Break's up — ready for round 2?");
  });

  it("the break pauses, resumes and resets without touching the server", async () => {
    await renderPanel();
    await finishSprint();
    await click("focus-break");
    await advance(60_000);

    await click("focus-pause");
    expect(clock()).toBe("04:00");
    await click("focus-resume");
    expect(focusStatus()).toBe("Back to your break.");
    expect(expression()).not.toBe("focused");

    await click("focus-reset");
    expect(focusStatus()).toBe("Break ended.");
    expect(clock()).toBe("25:00");
    expect(document.querySelector('[data-testid="focus-mode-label"]')).toBeNull();
    expect(completeFocus).toHaveBeenCalledTimes(1); // only the sprint's own completion
  });

  it("pausing or resuming a break doesn't touch a Simon Says flash on the robot", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.6); // always "excited"
    await renderPanel();
    await finishSprint();
    await click("focus-break");
    await click("simon-start");
    await advance(SIMON_LEAD_IN_MS);
    expect(expression()).toBe("excited");

    await click("focus-pause");
    expect(expression()).toBe("excited");
    await click("focus-resume");
    expect(expression()).toBe("excited");
  });

  it("'Play Simon Says' during a break focuses the game's Start button", async () => {
    await renderPanel();
    await finishSprint();
    expect(document.querySelector('[data-testid="focus-break-simon"]')).toBeNull();
    await click("focus-break");

    await click("focus-break-simon");
    expect(document.activeElement).toBe(byTestId("simon-start"));
  });

  it("round 2 waits while a Simon Says game is on", async () => {
    await renderPanel();
    await finishSprint();
    await click("focus-break");
    await advance(5 * 60_000);
    await click("simon-start");

    const next = byTestId("focus-next-sprint");
    expect(next.getAttribute("aria-disabled")).toBe("true");
    await click("focus-next-sprint");
    expect(startFocus).toHaveBeenCalledTimes(1);
  });
});

describe("Ambient focus sound", () => {
  it("plays as soon as it is turned on and keeps playing until it is turned off", async () => {
    const start = vi.spyOn(soundSynth, "startAmbient");
    const stop = vi.spyOn(soundSynth, "stopAmbient");
    await renderPanel();
    const toggle = byTestId("focus-ambient");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");

    // No sprint needed: on means it plays.
    await click("focus-ambient");
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenLastCalledWith("brown_noise");
    await advance(60_000);
    expect(stop).not.toHaveBeenCalled();

    // A sprint, a pause, finishing and a break don't interrupt it.
    startFocus.mockResolvedValueOnce(focusStarted(2700));
    completeFocus.mockResolvedValueOnce(focusCompleted(1));
    await click("focus-preset-45-5");
    await click("focus-start");
    await click("focus-pause");
    await click("focus-resume");
    await advance(45 * 60_000);
    await click("focus-break");
    await advance(5 * 60_000); // 45/5: a 5-minute break
    expect(start).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();

    // Turning it off stops it.
    await click("focus-ambient");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("stops when the panel goes away", async () => {
    const stop = vi.spyOn(soundSynth, "stopAmbient");
    const view = await renderPanel();
    await click("focus-ambient");
    view.unmount();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("says so when sound is muted", async () => {
    await renderPanel();
    act(() => soundSynth.setMuted(true));
    expect(document.querySelector('[data-testid="focus-ambient-muted"]')).toBeNull();
    await click("focus-ambient");
    const hint = byTestId("focus-ambient-muted");
    expect(hint.textContent).toContain("Unmute");
    expect(byTestId("focus-ambient").getAttribute("aria-describedby")).toBe(hint.id);
    act(() => soundSynth.setMuted(false));
    expect(document.querySelector('[data-testid="focus-ambient-muted"]')).toBeNull();
  });
});
