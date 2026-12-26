import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SessionRebot } from "@/test/SessionRebot";
import { RebotSessionProvider } from "@/components/RebotSession";
import { dailyNudge, milestoneLabel, nextMilestoneLabel, StreakPill, StreakWidget } from "@/components/StreakWidget";
import * as api from "@/lib/api";
import { ApiError } from "@/lib/api";
import { STREAK_MILESTONES } from "@/lib/useStreaks";
import { render } from "@/test/render";
import { streakStatus } from "@/test/streaks";
import type { BehaviorJSON, ProactiveResponse, RestDayResponse, StreakStatusResponse } from "@/types/rebot";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    getProactiveGreeting: vi.fn(),
    getConversationTurns: vi.fn(() => Promise.resolve({ session_id: "student_default", turns: [] })),
    getStoreCatalog: vi.fn(() => Promise.resolve({ items: [], categories: [], slots: [] })),
    getStoreState: vi.fn(() =>
      Promise.resolve({ session_id: "student_default", coins: 140, owned_items: [], equipped_items: {} }),
    ),
    getStreakStatus: vi.fn(),
    activateRestDay: vi.fn(),
  };
});

afterEach(() => {
  vi.clearAllMocks();
});

const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const text = (id: string) => byTestId(id)?.textContent ?? null;
const click = (id: string) => act(async () => byTestId(id)!.click());
const robot = () => document.querySelector("[data-testid=rebot-robot]") as SVGSVGElement;

async function renderWidget(status: StreakStatusResponse | Error = streakStatus()) {
  vi.mocked(api.getProactiveGreeting).mockReturnValue(new Promise<ProactiveResponse>(() => {}));
  if (status instanceof Error) vi.mocked(api.getStreakStatus).mockRejectedValue(status);
  else vi.mocked(api.getStreakStatus).mockResolvedValue(status);
  render(
    <RebotSessionProvider>
      <SessionRebot />
      <StreakPill />
      <StreakWidget />
    </RebotSessionProvider>,
  );
  await act(async () => {});
}

const restBehavior: BehaviorJSON = {
  behavior_id: "beh_rest",
  name: "rest_day",
  version: "1.0",
  trigger: { type: "proactive_memory", condition: "rest_day" },
  mood_tag: "calm",
  dialogue: "Rest well!",
  keyframes: [{ eyes: "sleepy", tilt_deg: 0, color: "#A78BFA", sound: "none", duration_ms: 800 }],
};

describe("StreakWidget", () => {
  it("shows today's minutes, the exact nudge, stats and the next milestone", async () => {
    await renderWidget(
      streakStatus({
        current_streak: 7,
        longest_streak: 9,
        freezes_available: 1,
        claimed_milestones: [3, 7],
        next_milestone: { days: 12, bonus_coins: 200, days_remaining: 5 },
      }),
    );
    expect(text("streak-today")).toBe("42 of 60 minutes today");
    expect(text("streak-nudge")).toBe("18 minutes more and today counts!");
    const bar = byTestId("streak-progress")!;
    expect(bar.getAttribute("aria-valuenow")).toBe("42");
    expect(bar.getAttribute("aria-valuemax")).toBe("60");
    expect((bar.firstElementChild as HTMLElement).style.width).toBe("70%");
    expect(text("streak-current")).toBe("7-day streak");
    expect(text("streak-longest")).toBe("Longest: 9 days");
    expect(text("streak-freezes")).toBe("1 freeze available");
    expect(text("streak-next")).toBe("Next milestone: 12 days (5 to go)");
  });

  it("marks claimed, next and upcoming milestones on the ladder", async () => {
    await renderWidget(
      streakStatus({ claimed_milestones: [3, 7], next_milestone: { days: 12, bonus_coins: 200, days_remaining: 5 } }),
    );
    const states = STREAK_MILESTONES.map((rule) => byTestId(`streak-milestone-${rule.days}`)!.dataset.state);
    expect(states).toEqual(["claimed", "claimed", "next", "upcoming", "upcoming", "upcoming", "upcoming"]);
    expect(text("streak-milestone-7")).toContain("7d (+120 + Freeze)");
    expect(text("streak-milestone-7")).toContain("claimed");
    expect(text("streak-milestone-100")).toContain("100d (+2500)");
  });

  it("caps the bar at a full goal and celebrates it", async () => {
    await renderWidget(streakStatus({ today_minutes: 75 }));
    expect(text("streak-today")).toBe("75 of 60 minutes today");
    expect((byTestId("streak-progress")!.firstElementChild as HTMLElement).style.width).toBe("100%");
    expect(byTestId("streak-progress")!.getAttribute("aria-valuenow")).toBe("60");
    expect(text("streak-nudge")).toBe("Today's 60m goal complete!");
  });

  it("is gentle about a broken streak", async () => {
    await renderWidget(streakStatus({ current_streak: 0, streak_broken: true, today_minutes: 0 }));
    expect(text("streak-current")).toBe("Streak paused");
    expect(text("streak-nudge")).toBe("No worries! Study 60 minutes today to start a new streak.");
  });

  it("asks before taking the weekly rest day, then plays REBOT's reaction", async () => {
    await renderWidget();
    expect(text("streak-rest-day")).toBe("Take Weekly Rest Day");
    await click("streak-rest-day");
    expect(text("streak-rest-confirm")).toContain("can't take another rest day for 7 days");
    await click("streak-rest-cancel");
    expect(api.activateRestDay).not.toHaveBeenCalled();

    const response: RestDayResponse = {
      ...streakStatus({ rest_day_available_this_week: false, last_rest_date: "2026-12-20" }),
      reaction: { dialogue: "Rest well, see you tomorrow!", validation_status: "passed", behavior: restBehavior },
    };
    vi.mocked(api.activateRestDay).mockResolvedValueOnce(response);
    await click("streak-rest-day");
    await click("streak-rest-yes");

    expect(api.activateRestDay).toHaveBeenCalledTimes(1);
    expect(text("streak-notice")).toBe("Rest well, see you tomorrow!");
    expect(byTestId("streak-notice")!.getAttribute("role")).toBe("status");
    expect(robot().dataset.eyes).toBe("sleepy");
    const button = byTestId("streak-rest-day")!;
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.textContent).toBe("Resting today");
    expect(text("streak-nudge")).toBe("Rest day today. Your streak is safe, so relax!");
    // Keyboard focus stays on the button instead of falling to the page.
    expect(document.activeElement).toBe(button);
    await click("streak-rest-day");
    expect(byTestId("streak-rest-confirm")).toBeNull();
  });

  it("moves focus to the safe choice, and back to the button on Not now or Escape", async () => {
    await renderWidget();
    await click("streak-rest-day");
    expect(document.activeElement).toBe(byTestId("streak-rest-cancel"));
    await click("streak-rest-cancel");
    expect(byTestId("streak-rest-confirm")).toBeNull();
    expect(document.activeElement).toBe(byTestId("streak-rest-day"));

    await click("streak-rest-day");
    await act(async () => {
      byTestId("streak-rest-cancel")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(byTestId("streak-rest-confirm")).toBeNull();
    expect(document.activeElement).toBe(byTestId("streak-rest-day"));

    await click("streak-rest-day");
    await act(async () => {
      byTestId("streak-rest-yes")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(byTestId("streak-rest-confirm")).toBeNull();
    expect(document.activeElement).toBe(byTestId("streak-rest-day"));
    expect(api.activateRestDay).not.toHaveBeenCalled();
  });

  it("disables the rest day once this week's is used", async () => {
    await renderWidget(streakStatus({ rest_day_available_this_week: false, last_rest_date: "2026-12-17" }));
    const button = byTestId("streak-rest-day")!;
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.textContent).toBe("Rest day used this week");
  });

  it("explains a rest day the server refused (409) and updates the button", async () => {
    await renderWidget();
    vi.mocked(api.activateRestDay).mockRejectedValueOnce(new ApiError("used", 409));
    vi.mocked(api.getStreakStatus).mockResolvedValue(streakStatus({ rest_day_available_this_week: false }));
    await click("streak-rest-day");
    await click("streak-rest-yes");
    expect(text("streak-notice")).toBe("You've already taken this week's rest day.");
    expect(byTestId("streak-notice")!.getAttribute("role")).toBe("alert");
    expect(byTestId("streak-rest-day")!.getAttribute("aria-disabled")).toBe("true");
  });

  it("shows an offline message with a working retry", async () => {
    await renderWidget(new ApiError("down", 0));
    expect(byTestId("streak-offline")).not.toBeNull();
    expect(byTestId("streak-pill")).toBeNull();
    vi.mocked(api.getStreakStatus).mockResolvedValue(streakStatus());
    await click("streak-retry");
    expect(text("streak-today")).toBe("42 of 60 minutes today");
  });

  it("sums up streak, minutes and coins in the pill", async () => {
    await renderWidget();
    expect(text("streak-pill")).toBe("6-day streak·42/60 min today·140 coins");
  });
});

describe("StreakWidget helpers", () => {
  it("words the daily nudge for each case", () => {
    expect(dailyNudge(streakStatus({ today_minutes: 59 }))).toBe("1 minute more and today counts!");
    expect(dailyNudge(streakStatus({ today_minutes: 0 }))).toBe("Study 60 minutes today to keep your streak going.");
    expect(dailyNudge(streakStatus({ today_minutes: 0, current_streak: 0 }))).toBe(
      "Study 60 minutes today to start your streak!",
    );
    expect(dailyNudge(streakStatus({ streak_broken: true, current_streak: 0, today_minutes: 20 }))).toBe(
      "40 minutes more to start a new streak!",
    );
    // A finished goal wins over a rest day.
    expect(dailyNudge(streakStatus({ today_minutes: 60, last_rest_date: "2026-12-20" }))).toBe(
      "Today's 60m goal complete!",
    );
  });

  it("labels milestones and the end of the ladder", () => {
    expect(STREAK_MILESTONES.map(milestoneLabel)).toEqual([
      "3d (+50)",
      "7d (+120 + Freeze)",
      "12d (+200)",
      "21d (+350)",
      "30d (+600)",
      "50d (+1000)",
      "100d (+2500)",
    ]);
    expect(nextMilestoneLabel(streakStatus({ next_milestone: null }))).toBe("Every milestone claimed. Legendary!");
  });
});
