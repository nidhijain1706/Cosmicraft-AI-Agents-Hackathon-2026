import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import * as api from "@/lib/api";
import { ApiError } from "@/lib/api";
import { localDay, useStreaks, type StreaksValue } from "@/lib/useStreaks";
import { render } from "@/test/render";
import { rewardSummary, streakStatus } from "@/test/streaks";
import type { RestDayResponse, StreakStatusResponse } from "@/types/rebot";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, getStreakStatus: vi.fn(), activateRestDay: vi.fn() };
});

// `render` never unmounts; unmount here so no earlier hook keeps a document listener.
const mounted: Array<() => void> = [];

afterEach(() => {
  mounted.splice(0).forEach((unmount) => unmount());
  vi.clearAllMocks();
  vi.useRealTimers();
});

async function renderStreaks(first: Promise<StreakStatusResponse> = Promise.resolve(streakStatus())) {
  vi.mocked(api.getStreakStatus).mockReturnValueOnce(first);
  const latest: { current: StreaksValue | null } = { current: null };
  function Probe() {
    latest.current = useStreaks("student_default");
    return null;
  }
  mounted.push(render(<Probe />).unmount);
  await act(async () => {});
  return () => latest.current!;
}

const restDay = (overrides: Partial<StreakStatusResponse> = {}): RestDayResponse => ({
  ...streakStatus({ rest_day_available_this_week: false, last_rest_date: "2026-12-20", ...overrides }),
  reaction: null,
});

describe("localDay", () => {
  it("uses the local calendar day, so 11:50 PM stays on that day", () => {
    expect(localDay(new Date(2026, 11, 20, 23, 50)).local_date).toBe("2026-12-20");
    expect(localDay(new Date(2026, 0, 5, 0, 5)).local_date).toBe("2026-01-05");
  });

  it("gives the offset in minutes east of UTC", () => {
    const now = new Date(2026, 11, 20, 12, 0);
    vi.spyOn(now, "getTimezoneOffset").mockReturnValue(-330); // IST
    expect(localDay(now).timezone_offset_min).toBe(330);
    vi.spyOn(now, "getTimezoneOffset").mockReturnValue(300); // US Eastern
    expect(localDay(now).timezone_offset_min).toBe(-300);
  });
});

describe("useStreaks", () => {
  it("loads the streak for the student's local day on mount", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 20, 23, 50));
    const streaks = await renderStreaks();
    expect(streaks().status).toBe("ready");
    expect(streaks().streak?.today_minutes).toBe(42);
    expect(api.getStreakStatus).toHaveBeenCalledWith(
      "student_default",
      { local_date: "2026-12-20", timezone_offset_min: -new Date().getTimezoneOffset() },
      expect.any(AbortSignal),
    );
  });

  it("goes offline when the backend is down, keeps the last good numbers on a failed reload", async () => {
    const streaks = await renderStreaks(Promise.reject(new ApiError("down", 0)));
    expect(streaks().status).toBe("offline");
    expect(streaks().streak).toBeNull();

    vi.mocked(api.getStreakStatus).mockResolvedValueOnce(streakStatus({ today_minutes: 10 }));
    await act(() => streaks().refreshStreaks());
    expect(streaks().status).toBe("ready");
    expect(streaks().streak?.today_minutes).toBe(10);

    vi.mocked(api.getStreakStatus).mockRejectedValueOnce(new ApiError("down", 0));
    await act(() => streaks().refreshStreaks());
    expect(streaks().status).toBe("ready");
    expect(streaks().streak?.today_minutes).toBe(10);
  });

  it("shows a sprint's minutes and coins at once, then reloads the rest", async () => {
    const streaks = await renderStreaks(Promise.resolve(streakStatus({ today_minutes: 17, coins: 100 })));
    let finishReload!: (value: StreakStatusResponse) => void;
    vi.mocked(api.getStreakStatus).mockReturnValueOnce(new Promise((resolve) => (finishReload = resolve)));

    act(() => streaks().applyReward(rewardSummary({ today_minutes: 42, total_coins: 120 })));
    expect(streaks().streak?.today_minutes).toBe(42);
    expect(streaks().streak?.coins).toBe(120);
    // Streak counts wait for the server.
    expect(streaks().streak?.current_streak).toBe(6);
    expect(api.getStreakStatus).toHaveBeenCalledTimes(2);

    await act(async () => finishReload(streakStatus({ today_minutes: 42, coins: 120, current_streak: 7 })));
    expect(streaks().streak?.current_streak).toBe(7);
  });

  it("ignores a slow reload that started before a sprint's reward", async () => {
    const streaks = await renderStreaks(Promise.resolve(streakStatus({ today_minutes: 17 })));
    let finishOld!: (value: StreakStatusResponse) => void;
    vi.mocked(api.getStreakStatus)
      .mockReturnValueOnce(new Promise((resolve) => (finishOld = resolve)))
      .mockReturnValueOnce(new Promise(() => {}));
    let oldReload!: Promise<void>;
    act(() => {
      oldReload = streaks().refreshStreaks();
    });
    act(() => streaks().applyReward(rewardSummary({ today_minutes: 42 })));
    await act(async () => {
      finishOld(streakStatus({ today_minutes: 17 }));
      await oldReload;
    });
    expect(streaks().streak?.today_minutes).toBe(42);
  });

  it("reloads when the page is shown again on a new local day, not on the same day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 20, 22, 0));
    const streaks = await renderStreaks(Promise.resolve(streakStatus({ today_date: "2026-12-20" })));
    const show = () =>
      act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
    vi.mocked(api.getStreakStatus).mockResolvedValue(streakStatus({ today_date: "2026-12-21", today_minutes: 0 }));

    await show();
    expect(api.getStreakStatus).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date(2026, 11, 21, 7, 30));
    await show();
    expect(api.getStreakStatus).toHaveBeenCalledTimes(2);
    expect(streaks().streak?.today_minutes).toBe(0);
  });

  it("takes a rest day for the local day and applies the new status", async () => {
    const streaks = await renderStreaks();
    vi.mocked(api.activateRestDay).mockResolvedValueOnce(restDay());
    let response: RestDayResponse | null = null;
    await act(async () => {
      response = await streaks().takeRestDay();
    });
    expect(response).not.toBeNull();
    expect(api.activateRestDay).toHaveBeenCalledWith({
      session_id: "student_default",
      local_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      timezone_offset_min: expect.any(Number),
    });
    expect(streaks().streak?.rest_day_available_this_week).toBe(false);
    expect(streaks().restDayPending).toBe(false);
  });

  it("keeps the rest day when a reload that read the old state returns first", async () => {
    const streaks = await renderStreaks();
    let finishRest!: (value: RestDayResponse) => void;
    vi.mocked(api.activateRestDay).mockReturnValueOnce(new Promise((resolve) => (finishRest = resolve)));
    let resting!: Promise<unknown>;
    act(() => {
      resting = streaks().takeRestDay();
    });
    // A reload (e.g. a tab switch) starts during the request and sees no rest day yet.
    vi.mocked(api.getStreakStatus).mockResolvedValueOnce(streakStatus({ rest_day_available_this_week: true }));
    await act(() => streaks().refreshStreaks());
    await act(async () => {
      finishRest(restDay());
      await resting;
    });
    expect(streaks().streak?.rest_day_available_this_week).toBe(false);
    expect(streaks().streak?.last_rest_date).toBe("2026-12-20");
  });

  it("sends one rest-day request for a double click", async () => {
    const streaks = await renderStreaks();
    let finish!: (value: RestDayResponse) => void;
    vi.mocked(api.activateRestDay).mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    let first!: Promise<unknown>;
    let second!: Promise<unknown>;
    act(() => {
      first = streaks().takeRestDay();
      second = streaks().takeRestDay();
    });
    expect(streaks().restDayPending).toBe(true);
    await act(async () => {
      finish(restDay());
      await first;
    });
    expect(await second).toBeNull();
    expect(api.activateRestDay).toHaveBeenCalledTimes(1);
  });

  it("reloads and rethrows when this week's rest day is already used", async () => {
    const streaks = await renderStreaks();
    vi.mocked(api.activateRestDay).mockRejectedValueOnce(new ApiError("used", 409));
    vi.mocked(api.getStreakStatus).mockResolvedValueOnce(streakStatus({ rest_day_available_this_week: false }));
    await act(async () => {
      await expect(streaks().takeRestDay()).rejects.toMatchObject({ status: 409 });
    });
    expect(streaks().streak?.rest_day_available_this_week).toBe(false);
    expect(streaks().restDayPending).toBe(false);
  });
});
