/**
 * Integration tests: the real session provider, robot pane and Focus & Games
 * panel. Only the network layer (`@/lib/api`) is replaced; timers are fake.
 */

import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FocusAndGamesPanel } from "@/components/FocusAndGamesPanel";
import { RobotPane } from "@/components/layout/RobotPane";
import { RevaSessionProvider, useRevaSession, type RevaSessionValue } from "@/components/RevaSession";
import * as api from "@/lib/api";
import { ApiError } from "@/lib/api";
import { EXPRESSION_TOUR_BEHAVIOR } from "@/lib/sampleBehaviors";
import { SIMON_FLASH_MS, SIMON_GAP_MS, SIMON_LEAD_IN_MS, SIMON_WIN_ROUNDS } from "@/lib/simonSays";
import { soundSynth } from "@/lib/soundSynth";
import { restoreMicPermission, stubMicPermission } from "@/test/fakeSpeech";
import { render } from "@/test/render";
import type { FocusCompleteResponse, FocusStartResponse, ProactiveResponse, SimonResultResponse } from "@/types/reva";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    getProactiveGreeting: vi.fn(),
    startFocus: vi.fn(),
    completeFocus: vi.fn(),
    recordSimonResult: vi.fn(),
  };
});

const getProactiveGreeting = vi.mocked(api.getProactiveGreeting);
const startFocus = vi.mocked(api.startFocus);
const completeFocus = vi.mocked(api.completeFocus);
const recordSimonResult = vi.mocked(api.recordSimonResult);

const byTestId = <T extends Element = HTMLElement>(id: string) =>
  document.querySelector<T>(`[data-testid="${id}"]`)!;
const expression = () => byTestId("expression-label").textContent;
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

const probe: { session?: RevaSessionValue } = {};
function SessionProbe() {
  const value = useRevaSession();
  useEffect(() => {
    probe.session = value;
  });
  return null;
}

/** Render the robot and the panel. The greeting never arrives, so REVA starts idle. */
async function renderPanel() {
  getProactiveGreeting.mockReturnValue(new Promise<ProactiveResponse>(() => {}));
  const view = render(
    <RevaSessionProvider>
      <SessionProbe />
      <RobotPane />
      <FocusAndGamesPanel />
    </RevaSessionProvider>,
  );
  await act(async () => {});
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

describe("Focus Mode timer", () => {
  it("runs a sprint with focused eyes, then celebrates and logs it", async () => {
    startFocus.mockResolvedValueOnce(focusStarted(15));
    completeFocus.mockResolvedValueOnce(focusCompleted(3));
    await renderPanel();

    await click("focus-preset-15s");
    expect(clock()).toBe("00:15");
    typeTopic("  Linear Algebra  ");
    await click("focus-start");

    expect(startFocus).toHaveBeenCalledWith({ session_id: "student_default", duration_sec: 15, topic: "Linear Algebra" });
    expect(expression()).toBe("focused");
    expect(focusStatus()).toContain("Focus sprint started: 15 seconds");
    expect(byTestId("focus-preset-25m").getAttribute("aria-disabled")).toBe("true");

    await advance(5_000);
    expect(clock()).toBe("00:10");
    expect(completeFocus).not.toHaveBeenCalled();

    await advance(10_000);
    expect(clock()).toBe("00:00");
    expect(completeFocus).toHaveBeenCalledTimes(1);
    expect(completeFocus).toHaveBeenCalledWith({ session_id: "student_default", focus_id: "foc_1", completed: true });
    // The celebration plays (its first keyframe is `excited`).
    expect(expression()).toBe("excited");
    expect(focusStatus()).toBe("Sprint complete! That's 3 focus sprints so far.");
    expect(byTestId("focus-start").textContent).toBe("Start another");

    // After the celebration REVA goes back to its normal idle pose.
    await advance(3_000);
    expect(expression()).toBe("neutral");
  });

  it("keeps time from the deadline even if ticks are delayed (background tab)", async () => {
    startFocus.mockResolvedValueOnce(focusStarted(60));
    await renderPanel();
    await click("focus-preset-1m");
    await click("focus-start");

    // The browser throttles timers: the clock jumps 42 s at once.
    vi.setSystemTime(Date.now() + 42_000);
    await advance(250);
    expect(clock()).toBe("00:18");
  });

  it("pauses and resumes without losing time", async () => {
    startFocus.mockResolvedValueOnce(focusStarted(60));
    await renderPanel();
    await click("focus-preset-1m");
    await click("focus-start");
    await advance(20_000);

    await click("focus-pause");
    expect(clock()).toBe("00:40");
    expect(expression()).toBe("neutral");
    await advance(30_000);
    expect(clock()).toBe("00:40");

    await click("focus-resume");
    expect(expression()).toBe("focused");
    await advance(10_000);
    expect(clock()).toBe("00:30");
    expect(completeFocus).not.toHaveBeenCalled();
  });

  it("reset cancels the sprint on the server and restores REVA", async () => {
    startFocus.mockResolvedValueOnce(focusStarted(300));
    completeFocus.mockResolvedValueOnce(focusCompleted(0, "cancelled"));
    await renderPanel();
    await click("focus-preset-5m");
    await click("focus-start");
    await advance(10_000);

    await click("focus-reset");
    expect(completeFocus).toHaveBeenCalledWith({ session_id: "student_default", focus_id: "foc_1", completed: false });
    expect(clock()).toBe("05:00");
    expect(expression()).toBe("neutral");
    expect(focusStatus()).toBe("Sprint cancelled.");

    // The old sprint can no longer finish.
    await advance(400_000);
    expect(completeFocus).toHaveBeenCalledTimes(1);
  });

  it("still runs offline, and says the sprint wasn't saved", async () => {
    startFocus.mockRejectedValueOnce(new ApiError("offline", 0));
    await renderPanel();
    await click("focus-preset-15s");
    await click("focus-start");
    expect(focusStatus()).toContain("won't be saved");
    expect(expression()).toBe("focused");

    await advance(15_000);
    expect(completeFocus).not.toHaveBeenCalled();
    expect(focusStatus()).toContain("wasn't saved");
  });

  it("reports a failed save without hiding the celebration", async () => {
    startFocus.mockResolvedValueOnce(focusStarted(15));
    completeFocus.mockRejectedValueOnce(new ApiError("boom", 500));
    await renderPanel();
    await click("focus-preset-15s");
    await click("focus-start");
    await advance(15_000);
    expect(expression()).toBe("excited");
    expect(focusStatus()).toBe("Sprint complete! REVA couldn't save it this time.");
  });

  it("completes a sprint whose start request was still pending when time ran out", async () => {
    let resolveStart!: (value: FocusStartResponse) => void;
    startFocus.mockReturnValueOnce(new Promise((resolve) => (resolveStart = resolve)));
    completeFocus.mockResolvedValueOnce(focusCompleted(1));
    await renderPanel();
    await click("focus-preset-15s");
    await click("focus-start");
    await advance(15_000);
    expect(completeFocus).not.toHaveBeenCalled();

    await act(async () => resolveStart(focusStarted(15, "foc_late")));
    expect(completeFocus).toHaveBeenCalledWith({ session_id: "student_default", focus_id: "foc_late", completed: true });
    expect(focusStatus()).toBe("Sprint complete! That's 1 focus sprint so far.");
  });

  it("can't change the preset or start twice while running", async () => {
    startFocus.mockResolvedValue(focusStarted(15));
    await renderPanel();
    await click("focus-preset-15s");
    await click("focus-start");
    await click("focus-preset-25m");
    expect(clock()).toBe("00:15");
    expect(byTestId("focus-preset-15s").getAttribute("aria-pressed")).toBe("true");
    expect(byTestId("focus-topic").hasAttribute("readonly")).toBe(true);
    expect(startFocus).toHaveBeenCalledTimes(1);
  });

  it("gives the robot back and cancels the sprint if the panel unmounts mid-sprint", async () => {
    startFocus.mockResolvedValueOnce(focusStarted(60));
    completeFocus.mockResolvedValueOnce(focusCompleted(0, "cancelled"));
    getProactiveGreeting.mockReturnValue(new Promise<ProactiveResponse>(() => {}));
    const view = render(
      <RevaSessionProvider>
        <RobotPane />
        <FocusAndGamesPanel />
      </RevaSessionProvider>,
    );
    await act(async () => {});
    await click("focus-preset-1m");
    await click("focus-start");
    expect(expression()).toBe("focused");

    view.rerender(
      <RevaSessionProvider>
        <RobotPane />
      </RevaSessionProvider>,
    );
    await act(async () => {});
    expect(expression()).toBe("neutral");
    expect(completeFocus).toHaveBeenCalledWith({ session_id: "student_default", focus_id: "foc_1", completed: false });
  });
});

// ---------------------------------------------------------------------------
// Simon Says (FR-12)
// ---------------------------------------------------------------------------

/** Time REVA needs to show a sequence of `length` pads. */
const showTime = (length: number) => SIMON_LEAD_IN_MS + length * (SIMON_FLASH_MS + SIMON_GAP_MS) + 1;

describe("Simon Says", () => {
  it("shows the sequence on the robot and the pads, with tones", async () => {
    const tone = vi.spyOn(soundSynth, "playTone");
    vi.spyOn(Math, "random").mockReturnValue(0.6); // always "excited"
    await renderPanel();

    await click("simon-start");
    expect(simonStatus()).toBe(`Round 1 of ${SIMON_WIN_ROUNDS}: watch REVA…`);
    await advance(SIMON_LEAD_IN_MS);
    expect(byTestId("simon-pad-excited").dataset.lit).toBe("true");
    expect(expression()).toBe("excited");
    expect(tone).toHaveBeenCalledWith(493.88, SIMON_FLASH_MS - 50);

    await advance(SIMON_FLASH_MS);
    expect(byTestId("simon-pad-excited").dataset.lit).toBeUndefined();
    expect(expression()).toBe("neutral");

    await advance(SIMON_GAP_MS);
    expect(simonStatus()).toBe("Your turn: 0 of 1 repeated.");
    expect(expression()).toBe("thinking");
  });

  it("ignores pad presses while REVA is still showing", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    await renderPanel();
    await click("simon-start");
    expect(byTestId("simon-pad-happy").getAttribute("aria-disabled")).toBe("true");
    await click("simon-pad-wink");
    expect(recordSimonResult).not.toHaveBeenCalled();
    expect(simonStatus()).toContain("watch REVA");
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

    // e.g. a Studio result or chat reply arriving mid-game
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
    // The pressed pad finishes its flash before REVA dims for the next round.
    await advance(250);
    expect(expression()).toBe("happy");
    await advance(100);
    expect(expression()).toBe("neutral");

    await advance(showTime(2) - 350); // 1 ms after REVA switches to "your turn"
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
    expect(simonStatus()).toContain("REVA couldn't save this game.");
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
    startFocus.mockResolvedValueOnce(focusStarted(60));
    completeFocus.mockResolvedValue(focusCompleted(0, "cancelled"));
    vi.spyOn(Math, "random").mockReturnValue(0);
    await renderPanel();

    await click("focus-preset-1m");
    await click("focus-start");
    expect(byTestId("simon-start").getAttribute("aria-disabled")).toBe("true");
    expect(byTestId("simon-says").textContent).toContain("Finish or reset your focus sprint first.");
    await click("simon-start");
    expect(simonStatus()).not.toContain("watch REVA");

    await click("focus-reset");
    await click("simon-start");
    expect(simonStatus()).toContain("watch REVA");
    expect(byTestId("focus-start").getAttribute("aria-disabled")).toBe("true");
    await click("focus-start");
    expect(startFocus).toHaveBeenCalledTimes(1);
  });
});
