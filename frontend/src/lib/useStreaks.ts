"use client";

/**
 * Daily 60-minute goal and streak state for one session (docs/API_CONTRACTS.md §8).
 *
 * `RebotSessionProvider` runs this hook and shares it through its own context,
 * like the Store, so the Focus tab and the streak widget read the same numbers.
 *
 * - Loads `GET /v1/streaks` on mount. Offline, `status` is `"offline"` and the
 *   widget says so; a failed reload keeps the last good numbers on screen.
 * - Every request sends the student's local day (`localDay()`), so a sprint at
 *   11:50 PM counts for that day, not for the server's UTC day.
 * - A completed sprint's `reward_summary` updates today's minutes and coins at
 *   once (`applyReward`); a reload then fills in everything else. The server
 *   is the only judge of streaks: a broken streak is reported by
 *   `GET /v1/streaks`, never guessed here.
 * - Every response takes a number, and an older one never replaces a newer one.
 * - When the page becomes visible again on a new local day (a laptop opened
 *   the next morning), it reloads, so "today" is never yesterday's numbers.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { activateRestDay, ApiError, getStreakStatus, type LocalDay } from "@/lib/api";
import type { FocusRewardSummary, RestDayResponse, StreakStatusResponse } from "@/types/rebot";

/** One-time streak milestones (§8.1 `STREAK_MILESTONES`). No endpoint serves these. */
export const STREAK_MILESTONES = [
  { days: 3, bonusCoins: 50, freezes: 0 },
  { days: 7, bonusCoins: 120, freezes: 1 },
  { days: 12, bonusCoins: 200, freezes: 0 },
  { days: 21, bonusCoins: 350, freezes: 0 },
  { days: 30, bonusCoins: 600, freezes: 0 },
  { days: 50, bonusCoins: 1000, freezes: 0 },
  { days: 100, bonusCoins: 2500, freezes: 0 },
] as const;

/** The default daily goal, used until the server says otherwise. */
export const DAILY_GOAL_MINUTES = 60;

/**
 * The student's local calendar day as `YYYY-MM-DD`, plus their UTC offset in
 * minutes east of UTC (IST is `330`). Built from local `Date` parts, which,
 * unlike a locale's date format, is always in this order.
 */
export function localDay(now: Date = new Date()): LocalDay {
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    local_date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    // getTimezoneOffset() is UTC minus local time, so IST gives -330.
    timezone_offset_min: -now.getTimezoneOffset(),
  };
}

export type StreakLoadStatus = "loading" | "ready" | "offline";

export interface StreaksValue {
  status: StreakLoadStatus;
  /** The last status the server sent, or `null` before the first load. */
  streak: StreakStatusResponse | null;
  /** A Weekly Rest Day request is in flight. */
  restDayPending: boolean;
  /** Reload from the server. Never rejects. */
  refreshStreaks: () => Promise<void>;
  /** Show a completed sprint's minutes and coins at once, then reload the rest. */
  applyReward: (reward: FocusRewardSummary) => void;
  /**
   * Protect today as the Weekly Rest Day. Rejects with the `ApiError` (409 if
   * one was already used this week, after reloading so the button updates).
   * Resolves to `null` if a request is already in flight.
   */
  takeRestDay: () => Promise<RestDayResponse | null>;
}

export function useStreaks(sessionId: string): StreaksValue {
  const [status, setStatus] = useState<StreakLoadStatus>("loading");
  const [streak, setStreak] = useState<StreakStatusResponse | null>(null);
  const [restDayPending, setRestDayPending] = useState(false);

  const seqRef = useRef(0);
  const appliedSeqRef = useRef(0);
  const loadedRef = useRef(false);
  const restDayRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /** Apply `update` only if nothing newer has been applied already. */
  const applyIfNewest = useCallback(
    (seq: number, update: (current: StreakStatusResponse | null) => StreakStatusResponse | null) => {
      if (!mountedRef.current || seq < appliedSeqRef.current) return;
      appliedSeqRef.current = seq;
      loadedRef.current = true;
      setStreak((current) => update(current));
      setStatus("ready");
    },
    [],
  );

  const markLoadFailed = useCallback(() => {
    if (!mountedRef.current) return;
    // Keep the last good numbers; only a widget that never loaded goes offline.
    if (!loadedRef.current) setStatus("offline");
  }, []);

  const fetchStatus = useCallback(
    async (signal?: AbortSignal) => {
      const seq = ++seqRef.current;
      const response = await getStreakStatus(sessionId, localDay(), signal);
      return { seq, response };
    },
    [sessionId],
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchStatus(controller.signal)
      .then(({ seq, response }) => {
        if (!controller.signal.aborted) applyIfNewest(seq, () => response);
      })
      .catch(() => {
        if (!controller.signal.aborted) markLoadFailed();
      });
    return () => controller.abort();
  }, [applyIfNewest, fetchStatus, markLoadFailed]);

  const refreshStreaks = useCallback(async () => {
    try {
      const { seq, response } = await fetchStatus();
      applyIfNewest(seq, () => response);
    } catch {
      markLoadFailed();
    }
  }, [applyIfNewest, fetchStatus, markLoadFailed]);

  // The day the numbers on screen are for, read by the visibility listener.
  const todayRef = useRef<string | null>(null);
  useEffect(() => {
    todayRef.current = streak?.today_date ?? null;
  }, [streak]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      const shown = todayRef.current;
      if (shown !== null && shown !== localDay().local_date) void refreshStreaks();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refreshStreaks]);

  const applyReward = useCallback(
    (reward: FocusRewardSummary) => {
      const seq = ++seqRef.current;
      // Only the fields this sprint changed for certain. Streak counts wait for
      // the reload: a broken streak only shows up in `GET /v1/streaks`.
      if (loadedRef.current) {
        applyIfNewest(seq, (current) =>
          current && {
            ...current,
            coins: reward.total_coins,
            today_minutes: reward.today_minutes,
            daily_goal_minutes: reward.daily_goal_minutes,
          },
        );
      }
      void refreshStreaks();
    },
    [applyIfNewest, refreshStreaks],
  );

  const takeRestDay = useCallback(async () => {
    if (restDayRef.current) return null;
    restDayRef.current = true;
    setRestDayPending(true);
    try {
      const response = await activateRestDay({ session_id: sessionId, ...localDay() });
      // Numbered on arrival: a reload started while this was in flight may have
      // read the state from before it, so it must count as older.
      applyIfNewest(++seqRef.current, () => response);
      return response;
    } catch (error) {
      // Already used this week: our copy was stale, so the button should update.
      if (error instanceof ApiError && error.status === 409) await refreshStreaks();
      throw error;
    } finally {
      restDayRef.current = false;
      if (mountedRef.current) setRestDayPending(false);
    }
  }, [applyIfNewest, refreshStreaks, sessionId]);

  return useMemo(
    () => ({ status, streak, restDayPending, refreshStreaks, applyReward, takeRestDay }),
    [status, streak, restDayPending, refreshStreaks, applyReward, takeRestDay],
  );
}
