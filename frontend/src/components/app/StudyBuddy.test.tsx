import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { RebotSessionProvider } from "@/components/RebotSession";
import { formatCountdown } from "@/components/app/BreakWindow";
import { HYPE_MESSAGE, StudyBuddy, quizMessage, type StudyBuddyActions } from "@/components/app/StudyBuddy";
import * as api from "@/lib/api";
import { soundSynth } from "@/lib/soundSynth";
import { render } from "@/test/render";
import { streakStatus } from "@/test/streaks";
import type { ChatStreamEvent, MemoryListResponse, ProactiveResponse } from "@/types/rebot";

/**
 * The Break window's <audio>: happy-dom doesn't play sound, so play() and pause()
 * are spies. `media.result` decides what the next play() does.
 */
const media = { result: "play" as "play" | "blocked" | "broken" };
// Set up before every test: the config's restoreMocks takes spies away after each one.
let play: MockInstance<HTMLMediaElement["play"]>;
let pause: MockInstance<HTMLMediaElement["pause"]>;
beforeEach(() => {
  play = vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
    if (media.result === "blocked") return Promise.reject(new DOMException("Click first", "NotAllowedError"));
    if (media.result === "broken") return Promise.reject(new DOMException("No source", "NotSupportedError"));
    this.dispatchEvent(new Event("playing"));
    return Promise.resolve();
  });
  pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: HTMLMediaElement) {
    this.dispatchEvent(new Event("pause"));
  });
});

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    getStoreCatalog: vi.fn(() => Promise.resolve({ items: [], categories: [], slots: [] })),
    getStreakStatus: vi.fn(() => import("@/test/streaks").then(({ streakStatus }) => streakStatus())),
    getStoreState: vi.fn(() =>
      Promise.resolve({ session_id: "student_default", coins: 0, owned_items: [], equipped_items: {} }),
    ),
    getProactiveGreeting: vi.fn(() => new Promise<ProactiveResponse>(() => {})),
    getConversationTurns: vi.fn(() => Promise.resolve({ session_id: "student_default", turns: [] })),
    listMemories: vi.fn(() => new Promise<MemoryListResponse>(() => {})),
    streamChat: vi.fn(),
    getBreakConfig: vi.fn(() =>
      Promise.resolve({
        durations_minutes: [2, 5, 10, 15],
        song: { title: "Break tune", artist: "", audio_url: "/audio/break-tune.m4a" },
      }),
    ),
  };
});

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  media.result = "play";
  if (soundSynth.getSnapshot().muted) soundSynth.setMuted(false);
  document.body.innerHTML = "";
});

const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const robot = () => byTestId("study-rebot")!;
const click = async (id: string) => {
  await act(async () => byTestId(id)!.click());
};

/** A chat stream that never answers, so a turn stays in flight. */
async function* pending(): AsyncGenerator<ChatStreamEvent, void, undefined> {
  await new Promise(() => {});
}

async function mount(topic: string | null = null) {
  const actions: StudyBuddyActions = { startSprint: vi.fn() };
  render(
    <RebotSessionProvider>
      <StudyBuddy actions={actions} topic={topic} />
    </RebotSessionProvider>,
  );
  await act(async () => {});
  return actions;
}

const sentMessages = () => vi.mocked(api.streamChat).mock.calls.map(([request]) => request);

describe("StudyBuddy", () => {
  it("shows a live REBOT with no ring around it, with its name and status", async () => {
    await mount();
    expect(robot().getAttribute("role")).toBe("img");
    expect(robot().getAttribute("data-eyes")).toBe("neutral");
    const stage = byTestId("buddy-stage")!;
    expect(stage.className).not.toMatch(/border|rounded-full|bg-tb-sunflower/);
    expect(byTestId("buddy-status")!.textContent).toContain("REBOT");
    expect(byTestId("buddy-status")!.textContent).toContain("Looks neutral");
    // The old controls are gone.
    for (const id of ["buddy-tab-faces", "buddy-surprise", "buddy-stop", "buddy-controls-toggle"]) {
      expect(byTestId(id)).toBeNull();
    }
  });

  it("shows today's mission and the sprint reward from the server", async () => {
    vi.mocked(api.getStreakStatus).mockResolvedValueOnce(
      streakStatus({ today_minutes: 48, daily_goal_minutes: 60, coins_per_25_minutes: 30 }),
    );
    await mount();
    expect(byTestId("buddy-mission-minutes")!.textContent).toBe("48 of 60 min");
    expect(byTestId("buddy-mission-bar")!.style.width).toBe("80%");
    const bar = byTestId("buddy-mission")!.querySelector('[role="progressbar"]')!;
    expect(bar.getAttribute("aria-valuenow")).toBe("48");
    expect(bar.getAttribute("aria-valuemax")).toBe("60");
    expect(byTestId("buddy-sprint-coins")!.textContent).toBe("+30 coins");
  });

  it("a finished mission fills the bar without overflowing it", async () => {
    vi.mocked(api.getStreakStatus).mockResolvedValueOnce(streakStatus({ today_minutes: 75, daily_goal_minutes: 60 }));
    await mount();
    expect(byTestId("buddy-mission-minutes")!.textContent).toBe("75 of 60 min");
    expect(byTestId("buddy-mission-bar")!.style.width).toBe("100%");
  });

  it("Start focus opens Focus on the current subject", async () => {
    const actions = await mount("Photosynthesis");
    await click("buddy-start-focus");
    expect(actions.startSprint).toHaveBeenCalledWith("Photosynthesis");
  });

  it("Hype me and Quiz me ask REBOT in the chat, one turn at a time", async () => {
    vi.mocked(api.streamChat).mockImplementation(() => pending());
    await mount("Photosynthesis");
    await click("buddy-hype");
    expect(sentMessages()).toHaveLength(1);
    expect(sentMessages()[0].message).toBe(HYPE_MESSAGE);
    // A pep talk is not a Socratic study turn.
    expect(sentMessages()[0].context?.study_mode).toBeUndefined();

    // While REBOT answers, the other chips wait.
    expect(byTestId("buddy-quiz")!.getAttribute("aria-disabled")).toBe("true");
    await click("buddy-quiz");
    expect(sentMessages()).toHaveLength(1);
  });

  it("Quiz me sends the recall quiz on the current subject, in Study Mode", async () => {
    vi.mocked(api.streamChat).mockImplementation(() => pending());
    await mount("Photosynthesis");
    await click("buddy-quiz");
    expect(sentMessages()[0].message).toBe(quizMessage("Photosynthesis"));
    expect(sentMessages()[0].message).toContain("Photosynthesis");
    expect(sentMessages()[0].context?.study_mode).toBe("socratic");
  });

  it("keeps the Voice and Sound buttons clickable on short windows", async () => {
    // On a short window (a laptop at 125-150% display scaling) the strip
    // reaches up into the bottom of REBOT's see-through stage. It must sit above
    // the stage, or the stage takes the buttons' clicks.
    await mount();
    const controls = byTestId("buddy-controls")!;
    expect(controls.contains(byTestId("buddy-voice"))).toBe(true);
    expect(controls.contains(byTestId("buddy-mute"))).toBe(true);
    const classes = controls.className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(["relative", "z-10"]));
  });

  it("mutes and unmutes REBOT's sounds", async () => {
    await mount();
    expect(byTestId("buddy-mute")!.getAttribute("aria-pressed")).toBe("false");
    await click("buddy-mute");
    expect(soundSynth.getSnapshot().muted).toBe(true);
    expect(byTestId("buddy-mute")!.getAttribute("aria-pressed")).toBe("true");
    await click("buddy-mute");
    expect(soundSynth.getSnapshot().muted).toBe(false);
  });
});

describe("quizMessage", () => {
  it("names the topic when there is one", () => {
    expect(quizMessage("Algebra")).toContain("Algebra");
    expect(quizMessage(null)).toContain("what I'm studying");
  });
});

describe("the Break window", () => {
  const dancing = () => byTestId("buddy-stage")!.dataset.dancing;
  const player = () => byTestId("break-player") as HTMLAudioElement | null;
  const advance = async (ms: number) => {
    await act(async () => {
      vi.advanceTimersByTime(ms);
    });
  };

  /** Open Break, pick `minutes` and let the timer run out. */
  async function finishBreak(minutes = 2) {
    await click("buddy-break");
    await click(`break-${minutes}`);
    await advance(minutes * 60_000 + 300);
    await act(async () => {}); // play() settles
  }

  it("offers 2, 5, 10 and 15 minutes, from the server", async () => {
    await mount();
    expect(byTestId("break-window")).toBeNull();
    await click("buddy-break");
    expect(byTestId("buddy-break")!.getAttribute("aria-expanded")).toBe("true");
    const window = byTestId("break-window")!;
    expect(window.getAttribute("role")).toBe("dialog");
    expect(api.getBreakConfig).toHaveBeenCalledTimes(1);
    const lengths = [...window.querySelectorAll('[data-testid^="break-"] .text-xl')].map((el) => el.textContent);
    expect(lengths).toEqual(["2", "5", "10", "15"]);
    expect(document.activeElement).toBe(byTestId("break-2"));
  });

  it("uses whatever lengths the server sends", async () => {
    vi.mocked(api.getBreakConfig).mockResolvedValueOnce({
      durations_minutes: [1, 3],
      song: { title: "Dance break", artist: "", audio_url: "/audio/break-tune.m4a" },
    });
    await mount();
    await click("buddy-break");
    expect(byTestId("break-1")).not.toBeNull();
    expect(byTestId("break-3")).not.toBeNull();
    expect(byTestId("break-2")).toBeNull();
  });

  it("counts down the chosen minutes, then loops the break tune while REBOT dances", async () => {
    vi.useFakeTimers();
    await mount();
    await click("buddy-break");
    await click("break-2");
    expect(byTestId("break-countdown")!.textContent).toBe("2:00");
    expect(dancing()).toBe("false");

    await advance(61_000);
    expect(byTestId("break-countdown")!.textContent).toBe("0:59");
    expect(player()).toBeNull(); // no music yet
    expect(play).not.toHaveBeenCalled();

    await advance(60_000);
    await act(async () => {});
    expect(byTestId("break-window")!.textContent).toContain("Break's over!");
    expect(player()!.getAttribute("src")).toBe("/audio/break-tune.m4a");
    expect(player()!.loop).toBe(true); // the 14-second tune repeats
    expect(play).toHaveBeenCalledTimes(1);
    expect(byTestId("break-song-title")!.textContent).toBe("Break tune");
    expect(byTestId("break-window")!.textContent).toContain("Playing on repeat");
    expect(dancing()).toBe("true");
    expect(robot().getAttribute("data-eyes")).toBe("excited");
    expect(byTestId("buddy-status")!.textContent).toContain("Doing the hook step");
  });

  it("Stop the music stops REBOT too; a pause from elsewhere offers Play again", async () => {
    vi.useFakeTimers();
    await mount();
    await finishBreak();
    await click("break-stop");
    expect(pause).toHaveBeenCalled();
    expect(player()!.currentTime).toBe(0);
    expect(dancing()).toBe("false");
    expect(byTestId("break-stop")!.hasAttribute("disabled")).toBe(true);
    expect(byTestId("break-window")!.textContent).toContain("Head back whenever you're ready");
    expect(byTestId("break-window")!.textContent).not.toContain("music is on");

    await click("break-back");
    await finishBreak(5);
    // Paused by the keyboard's media keys, say: REBOT stops and Play brings it back.
    act(() => player()!.dispatchEvent(new Event("pause")));
    expect(dancing()).toBe("false");
    await click("break-play");
    expect(dancing()).toBe("true");
  });

  it("offers a Play button when the browser blocks the music from starting by itself", async () => {
    media.result = "blocked";
    vi.useFakeTimers();
    await mount();
    await finishBreak();
    const button = byTestId("break-play")!;
    expect(button.textContent).toBe("Play the music");
    expect(dancing()).toBe("true");
    media.result = "play";
    await click("break-play");
    expect(play).toHaveBeenCalledTimes(2);
    expect(byTestId("break-play")).toBeNull();
    expect(byTestId("break-stop")).not.toBeNull();
  });

  it("if the music can't play, says so, and REBOT still does the hook step", async () => {
    media.result = "broken";
    vi.useFakeTimers();
    await mount();
    await finishBreak();
    expect(byTestId("break-song-error")!.textContent).toContain("Couldn't play the music");
    expect(dancing()).toBe("true");
  });

  it("End break now skips the wait; Back to studying closes it and REBOT stops", async () => {
    vi.useFakeTimers();
    await mount();
    await click("buddy-break");
    await click("break-10");
    await click("break-finish");
    await act(async () => {});
    expect(dancing()).toBe("true");
    pause.mockClear();
    await click("break-back");
    expect(byTestId("break-window")).toBeNull();
    expect(pause).toHaveBeenCalled(); // the music stops with the window
    expect(dancing()).toBe("false");
    expect(document.activeElement).toBe(byTestId("buddy-break"));
  });

  it("Escape or the close button ends the break", async () => {
    vi.useFakeTimers();
    await mount();
    await click("buddy-break");
    await click("break-2");
    act(() => {
      byTestId("break-finish")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(byTestId("break-window")).toBeNull();
    await click("buddy-break");
    await click("break-close");
    expect(byTestId("break-window")).toBeNull();
  });

  it("formats the countdown as m:ss", () => {
    expect(formatCountdown(120_000)).toBe("2:00");
    expect(formatCountdown(59_001)).toBe("1:00");
    expect(formatCountdown(9_000)).toBe("0:09");
    expect(formatCountdown(-5)).toBe("0:00");
  });
});
