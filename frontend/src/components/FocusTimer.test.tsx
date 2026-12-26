import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { celebrationHeadline, coinsLine, storeGoalNudge } from "@/components/FocusReward";
import { FocusTimer } from "@/components/FocusTimer";
import { SessionRebot } from "@/test/SessionRebot";
import { RebotSessionProvider } from "@/components/RebotSession";
import { StreakPill } from "@/components/StreakWidget";
import * as api from "@/lib/api";
import { ApiError } from "@/lib/api";
import { render } from "@/test/render";
import { CATALOG, storeState } from "@/test/store";
import { rewardSummary, streakStatus } from "@/test/streaks";
import type {
  BehaviorJSON,
  FocusCompleteResponse,
  FocusRewardSummary,
  ProactiveResponse,
  ReactionPayload,
} from "@/types/rebot";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    getFocusPresets: vi.fn(() => new Promise(() => {})),
    getProactiveGreeting: vi.fn(),
    getConversationTurns: vi.fn(() => Promise.resolve({ session_id: "student_default", turns: [] })),
    getStoreCatalog: vi.fn(),
    getStoreState: vi.fn(),
    getStreakStatus: vi.fn(),
    startFocus: vi.fn(),
    completeFocus: vi.fn(),
  };
});

const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const text = (id: string) => byTestId(id)?.textContent ?? null;
const click = (id: string) => act(async () => byTestId(id)!.click());
const advance = (ms: number) => act(async () => vi.advanceTimersByTime(ms));
const robot = () => document.querySelector("[data-testid=rebot-robot]") as SVGSVGElement;

function reaction(dialogue: string, eyes: "wink" | "happy" = "wink"): ReactionPayload {
  const behavior: BehaviorJSON = {
    behavior_id: "beh_streak",
    name: "streak_reaction",
    version: "1.0",
    trigger: { type: "proactive_memory", condition: "streak" },
    mood_tag: "excited",
    dialogue,
    keyframes: [{ eyes, tilt_deg: 0, color: "#FBBF24", sound: "none", duration_ms: 5_000 }],
  };
  return { dialogue, validation_status: "passed", behavior };
}

function completed(summary: FocusRewardSummary | null | undefined): FocusCompleteResponse {
  return {
    focus_id: "foc_1",
    status: "completed",
    completed_sprints_total: 4,
    memory_updates: [],
    ...(summary === undefined ? {} : { reward_summary: summary }),
  };
}

/** Run a 1-minute sprint to the end with `response` as the completion (an `Error` rejects). */
async function runSprint(response: FocusCompleteResponse | Promise<FocusCompleteResponse> | Error) {
  vi.mocked(api.startFocus).mockResolvedValueOnce({
    focus_id: "foc_1",
    session_id: "student_default",
    status: "in_progress",
    duration_sec: 60,
    topic: null,
    started_at: "2026-12-20T10:00:00Z",
  });
  if (response instanceof Error) vi.mocked(api.completeFocus).mockRejectedValueOnce(response);
  else vi.mocked(api.completeFocus).mockReturnValueOnce(Promise.resolve(response));
  await click("focus-preset-25-5");
  await click("focus-start");
  await advance(25 * 60_000);
}

async function renderTimer({ owned = ["face_focus_glasses"], coins = 0 } = {}) {
  vi.mocked(api.getProactiveGreeting).mockReturnValue(new Promise<ProactiveResponse>(() => {}));
  vi.mocked(api.getStoreCatalog).mockResolvedValue(CATALOG);
  vi.mocked(api.getStoreState).mockResolvedValue(storeState({ coins, owned }));
  vi.mocked(api.getStreakStatus).mockResolvedValue(streakStatus({ today_minutes: 0, coins }));
  render(
    <RebotSessionProvider>
      <SessionRebot />
      <StreakPill />
      <FocusTimer />
    </RebotSessionProvider>,
  );
  await act(async () => {});
}

function stubReducedMotion(reduce: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: reduce && query.includes("reduce"),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 20, 23, 20, 0)); // a 25-minute sprint ends at 11:45 PM
  stubReducedMotion(false);
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Focus coin rewards", () => {
  it("sends the local day, shows the coins with a Store goal, and reloads wallet and streak", async () => {
    await renderTimer();
    const storeLoads = vi.mocked(api.getStoreState).mock.calls.length;
    const streakLoads = vi.mocked(api.getStreakStatus).mock.calls.length;
    vi.mocked(api.getStoreState).mockResolvedValue(storeState({ coins: 20, owned: ["face_focus_glasses"] }));
    vi.mocked(api.getStreakStatus).mockResolvedValue(streakStatus({ today_minutes: 25, coins: 20 }));

    await runSprint(completed(rewardSummary({ coins_earned: 20, total_coins: 20, minutes_added: 25, today_minutes: 25 })));

    // 11:45 PM local time still counts for that day.
    expect(api.completeFocus).toHaveBeenCalledWith({
      session_id: "student_default",
      focus_id: "foc_1",
      completed: true,
      local_date: "2026-12-20",
      timezone_offset_min: -new Date().getTimezoneOffset(),
    });
    expect(text("focus-reward-coins")).toBe("+20 coins! You're 30 coins away from the Star Visor.");
    expect(text("focus-reward-minutes")).toBe("+25 minutes · 25 of 60 minutes today");
    expect(text("focus-status")).toBe("Sprint complete! +20 coins. That's 4 focus sprints so far.");
    expect(vi.mocked(api.getStoreState).mock.calls.length).toBe(storeLoads + 1);
    expect(vi.mocked(api.getStreakStatus).mock.calls.length).toBe(streakLoads + 1);
    expect(text("streak-pill")).toContain("25/60 min today");
    expect(text("streak-pill")).toContain("20 coins");
    // An ordinary sprint: no celebration, no confetti.
    expect(byTestId("focus-reward-celebration")).toBeNull();
    expect(byTestId("confetti")).toBeNull();
  });

  it("celebrates a milestone with confetti and REBOT's own reaction", async () => {
    await renderTimer();
    await runSprint(
      completed(
        rewardSummary({
          today_minutes: 60,
          daily_goal_just_completed: true,
          streak: 7,
          milestone_reached: 7,
          milestone_bonus_coins: 120,
          freeze_earned: 1,
          freezes_available: 1,
          total_coins: 160,
          reaction: reaction("Day 7! Full week +120 coins & +1 Streak Freeze!"),
        }),
      ),
    );
    expect(text("focus-reward-celebration")).toBe("Day 7 milestone! +120 bonus coins + 1 Streak Freeze");
    // The card isn't a live region, so the status line announces the celebration.
    expect(text("focus-status")).toBe("Sprint complete! +20 coins. Day 7 milestone! +120 bonus coins + 1 Streak Freeze");
    expect(byTestId("focus-reward")!.dataset.celebrating).toBe("true");
    expect(byTestId("confetti")).not.toBeNull();
    expect(text("focus-reward-rebot")).toBe("REBOT: “Day 7! Full week +120 coins & +1 Streak Freeze!”");
    expect(robot().dataset.eyes).toBe("wink");
  });

  it("celebrates the daily goal on a day without a milestone", async () => {
    await renderTimer();
    await runSprint(
      completed(
        rewardSummary({
          today_minutes: 60,
          daily_goal_just_completed: true,
          streak: 6,
          reaction: reaction("Day 6! One more day and we hit a week!", "happy"),
        }),
      ),
    );
    expect(text("focus-reward-celebration")).toBe("Today's 60-minute goal complete! Day 6 of your streak.");
    expect(robot().dataset.eyes).toBe("happy");
  });

  it("shows a gentle comeback card after a broken streak", async () => {
    await renderTimer();
    await runSprint(
      completed(
        rewardSummary({
          today_minutes: 60,
          daily_goal_just_completed: true,
          streak: 1,
          comeback_bonus: 15,
          reaction: reaction("Welcome back!"),
        }),
      ),
    );
    expect(text("focus-reward-comeback")).toBe("No worries, let's start again together! +15 comeback coins.");
  });

  it("skips the confetti, but not the celebration, for reduced motion", async () => {
    stubReducedMotion(true);
    await renderTimer();
    await runSprint(completed(rewardSummary({ daily_goal_just_completed: true, today_minutes: 60, streak: 2 })));
    expect(text("focus-reward-celebration")).toContain("goal complete");
    expect(byTestId("confetti")).toBeNull();
  });

  it("doesn't replay a reaction for an ordinary sprint", async () => {
    await renderTimer();
    await runSprint(completed(rewardSummary({ reaction: reaction("Nice sprint!") })));
    // The sprint's own celebration (excited) is still playing; the reaction's wink is not.
    expect(robot().dataset.eyes).toBe("excited");
    expect(text("focus-reward-rebot")).toBe("REBOT: “Nice sprint!”");
  });

  it("explains a sprint too short to earn anything", async () => {
    await renderTimer();
    await runSprint(completed(rewardSummary({ coins_earned: 0, minutes_added: 0, today_minutes: 0, total_coins: 0 })));
    expect(text("focus-reward-coins")).toBe("Sprints shorter than a minute don't earn coins or minutes. Try a 25m sprint!");
    expect(byTestId("focus-reward-minutes")).toBeNull();
    expect(text("focus-status")).toBe("Sprint complete! That's 4 focus sprints so far.");
  });

  it("works with a backend that sends no reward summary", async () => {
    await renderTimer();
    const storeLoads = vi.mocked(api.getStoreState).mock.calls.length;
    await runSprint(completed(undefined));
    expect(byTestId("focus-reward")).toBeNull();
    expect(text("focus-status")).toBe("Sprint complete! That's 4 focus sprints so far.");
    expect(vi.mocked(api.getStoreState).mock.calls.length).toBe(storeLoads);
  });

  it("shows no reward when saving the sprint fails", async () => {
    await renderTimer();
    await runSprint(new ApiError("down", 0));
    expect(byTestId("focus-reward")).toBeNull();
    expect(text("focus-status")).toBe("Sprint complete! REBOT couldn't save it this time.");
  });

  it("shows nothing for a cancelled sprint, and Reset clears an earlier reward", async () => {
    await renderTimer();
    await runSprint(completed(rewardSummary()));
    expect(byTestId("focus-reward")).not.toBeNull();
    await click("focus-reset");
    expect(byTestId("focus-reward")).toBeNull();

    vi.mocked(api.startFocus).mockResolvedValueOnce({
      focus_id: "foc_2",
      session_id: "student_default",
      status: "in_progress",
      duration_sec: 60,
      topic: null,
      started_at: "2026-12-20T10:00:00Z",
    });
    vi.mocked(api.completeFocus).mockResolvedValueOnce({ ...completed(null), status: "cancelled" });
    await click("focus-start");
    await advance(10_000);
    await click("focus-reset");
    expect(api.completeFocus).toHaveBeenLastCalledWith({ session_id: "student_default", focus_id: "foc_2", completed: false });
    expect(byTestId("focus-reward")).toBeNull();
    expect(text("focus-status")).toBe("Sprint cancelled.");
  });

  it("still banks a late reward after the student moved on, without showing a stale card", async () => {
    await renderTimer();
    let finish!: (value: FocusCompleteResponse) => void;
    const storeLoads = vi.mocked(api.getStoreState).mock.calls.length;
    await runSprint(new Promise<FocusCompleteResponse>((resolve) => (finish = resolve)));
    // The student starts the next sprint before the server answers.
    vi.mocked(api.startFocus).mockReturnValueOnce(new Promise(() => {}));
    await click("focus-start");
    await act(async () => finish(completed(rewardSummary())));
    expect(byTestId("focus-reward")).toBeNull();
    expect(vi.mocked(api.getStoreState).mock.calls.length).toBe(storeLoads + 1);
  });
});

describe("FocusTimer and Focus Cam", () => {
  async function renderWith(props: { focusCamOn?: boolean; onBreakChange?: (onBreak: boolean) => void }) {
    vi.mocked(api.getProactiveGreeting).mockReturnValue(new Promise<ProactiveResponse>(() => {}));
    vi.mocked(api.getStoreCatalog).mockResolvedValue(CATALOG);
    vi.mocked(api.getStoreState).mockResolvedValue(storeState({ coins: 0, owned: [] }));
    vi.mocked(api.getStreakStatus).mockResolvedValue(streakStatus({ today_minutes: 0, coins: 0 }));
    const ui = (next: typeof props) => (
      <RebotSessionProvider>
        <FocusTimer {...next} />
      </RebotSessionProvider>
    );
    const view = render(ui(props));
    await act(async () => {});
    return { rerender: (next: typeof props) => view.rerender(ui(next)) };
  }

  it("tells the backend Focus Cam was on during the sprint (a possible bonus, never a penalty)", async () => {
    await renderWith({ focusCamOn: true });
    await runSprint(completed(rewardSummary({ coins_earned: 20 })));
    expect(api.completeFocus).toHaveBeenCalledWith(expect.objectContaining({ completed: true, focus_cam_active: true }));
  });

  it("counts Focus Cam turned on partway through the sprint, and says nothing about it otherwise", async () => {
    const { rerender } = await renderWith({ focusCamOn: false });
    await runSprint(completed(rewardSummary({ coins_earned: 20 })));
    expect(vi.mocked(api.completeFocus).mock.calls[0][0]).not.toHaveProperty("focus_cam_active");

    vi.mocked(api.startFocus).mockResolvedValueOnce({
      focus_id: "foc_2",
      session_id: "student_default",
      status: "in_progress",
      duration_sec: 1500,
      topic: null,
      started_at: "2026-12-20T10:00:00Z",
    });
    vi.mocked(api.completeFocus).mockResolvedValueOnce(completed(rewardSummary({ coins_earned: 20 })));
    await click("focus-reset");
    await click("focus-start");
    await advance(10 * 60_000);
    await act(async () => rerender({ focusCamOn: true }));
    await act(async () => rerender({ focusCamOn: false })); // turned off again before the end
    await advance(15 * 60_000);
    expect(vi.mocked(api.completeFocus).mock.calls[1][0]).toMatchObject({ focus_id: "foc_2", focus_cam_active: true });
  });

  it("reports its break so Focus Cam can pause", async () => {
    const onBreakChange = vi.fn();
    await renderWith({ onBreakChange });
    await runSprint(completed(rewardSummary({ coins_earned: 20 })));
    expect(onBreakChange).toHaveBeenLastCalledWith(false); // a sprint is not a break
    await click("focus-break");
    expect(onBreakChange).toHaveBeenLastCalledWith(true);
    await click("focus-reset");
    expect(onBreakChange).toHaveBeenLastCalledWith(false);
  });
});

describe("Focus reward helpers", () => {
  it("picks the next Store goal", () => {
    expect(storeGoalNudge(CATALOG.items, [], 20)).toBe("You're 20 coins away from the Cyber Focus Glasses.");
    expect(storeGoalNudge(CATALOG.items, [], 599)).toBe("You're 1 coin away from the Galaxy Suit.");
    expect(storeGoalNudge(CATALOG.items, [], 5000)).toBe("You can afford the Aura Observatory in the Store!");
    expect(storeGoalNudge(CATALOG.items, CATALOG.items.map((item) => item.id), 5000)).toBeNull();
    expect(storeGoalNudge([], [], 10)).toBeNull();
  });

  it("words the headline and the coins line", () => {
    expect(celebrationHeadline(rewardSummary())).toBeNull();
    expect(celebrationHeadline(rewardSummary({ milestone_reached: 3, milestone_bonus_coins: 50 }))).toBe(
      "Day 3 milestone! +50 bonus coins",
    );
    expect(coinsLine(rewardSummary({ coins_earned: 1 }), null)).toBe("+1 coin!");
  });
});

describe("FocusTimer prefill from Today", () => {
  it("drops a prefill that arrives mid-sprint instead of applying it after", async () => {
    vi.mocked(api.getProactiveGreeting).mockReturnValue(new Promise<ProactiveResponse>(() => {}));
    vi.mocked(api.getStoreCatalog).mockResolvedValue(CATALOG);
    vi.mocked(api.getStoreState).mockResolvedValue(storeState({ coins: 0, owned: [] }));
    vi.mocked(api.getStreakStatus).mockResolvedValue(streakStatus({ today_minutes: 0, coins: 0 }));
    vi.mocked(api.startFocus).mockResolvedValueOnce({
      focus_id: "foc_1",
      session_id: "student_default",
      status: "in_progress",
      duration_sec: 60,
      topic: null,
      started_at: "2026-12-20T10:00:00Z",
    });
    vi.mocked(api.completeFocus).mockResolvedValue(completed(null));
    const ui = (prefill: { text: string; nonce: number } | null) => (
      <RebotSessionProvider>
        <FocusTimer initialTopic={prefill} />
      </RebotSessionProvider>
    );
    const view = render(ui(null));
    await act(async () => {});
    const topic = byTestId("focus-topic") as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(topic, "Matrices");
      topic.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("focus-preset-45-5");
    await click("focus-start");
    await act(async () => view.rerender(ui({ text: "Eigenvalues", nonce: 1 })));
    await click("focus-reset");
    expect((byTestId("focus-topic") as HTMLInputElement).value).toBe("Matrices");
    expect(byTestId("focus-preset-45-5")!.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("FocusTimer options", () => {
  it("shows the Pomodoro pairs, 25/5 first, and no demo lengths", async () => {
    await renderTimer();
    const options = [...document.querySelectorAll('[data-testid^="focus-preset-"]')];
    expect(options.map((o) => o.textContent)).toEqual(["25/5 Pomodoro", "45/5 Deep work", "50/10 Long", "90/15 Flow"]);
    expect(options[0].getAttribute("aria-pressed")).toBe("true");
    expect(options[0].getAttribute("aria-label")).toBe("25 minutes focus, 5 minutes break (Pomodoro)");
    expect(byTestId("focus-clock")!.textContent).toBe("25:00");
  });

  it("uses the options the server sends (GET /v1/focus/presets)", async () => {
    vi.mocked(api.getFocusPresets).mockResolvedValueOnce({
      presets: [
        { id: "25-5", focus_minutes: 25, break_minutes: 5, label: "Pomodoro" },
        { id: "30-10", focus_minutes: 30, break_minutes: 10, label: "Custom" },
      ],
      default_id: "25-5",
    });
    await renderTimer();
    expect(api.getFocusPresets).toHaveBeenCalledTimes(1);
    await click("focus-preset-30-10");
    expect(byTestId("focus-clock")!.textContent).toBe("30:00");
    expect(document.querySelector('[data-testid="focus-preset-90-15"]')).toBeNull();
  });
});
