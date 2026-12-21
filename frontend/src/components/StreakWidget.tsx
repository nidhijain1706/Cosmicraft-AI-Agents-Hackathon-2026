"use client";

/**
 * Daily 60-minute goal and streak widget (docs/API_CONTRACTS.md §8).
 *
 * - "42 of 60 minutes today" with a bar that fills across every sprint today,
 *   and a nudge with the exact minutes left.
 * - Current streak, longest streak, freezes, and the next milestone.
 * - The milestone ladder (3 to 100 days), each claimed at most once.
 * - The Weekly Rest Day: one per 7 days, asked for with a confirmation since
 *   it can't be undone.
 *
 * The numbers come from `useRevaStreaks()`. A compact `StreakPill` sums them up
 * at the top of the Focus & Games tab.
 */

import { useEffect, useId, useRef, useState } from "react";

import { useRevaSession, useRevaStore, useRevaStreaks } from "@/components/RevaSession";
import { ApiError } from "@/lib/api";
import { DAILY_GOAL_MINUTES, STREAK_MILESTONES } from "@/lib/useStreaks";
import type { StreakStatusResponse } from "@/types/reva";

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400";
const BUTTON =
  "rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "42 of 60 minutes today". */
export function progressLabel(minutes: number, goal: number): string {
  return `${minutes} of ${goal} minutes today`;
}

/** "7-day streak", or "Streak paused" while it is broken. */
export function streakLabel(streak: StreakStatusResponse): string {
  return streak.streak_broken ? "Streak paused" : `${streak.current_streak}-day streak`;
}

/** Whether today is the student's rest day. */
export function isRestDayToday(streak: StreakStatusResponse): boolean {
  return streak.last_rest_date !== null && streak.last_rest_date === streak.today_date;
}

/** REVA's nudge under the daily bar, with the exact minutes left. */
export function dailyNudge(streak: StreakStatusResponse): string {
  const goal = streak.daily_goal_minutes;
  const left = Math.max(0, goal - streak.today_minutes);
  if (left === 0) return `Today's ${goal}m goal complete!`;
  if (isRestDayToday(streak)) return "Rest day today. Your streak is safe, so relax!";
  if (streak.streak_broken) {
    return streak.today_minutes > 0
      ? `${plural(left, "minute")} more to start a new streak!`
      : `No worries! Study ${goal} minutes today to start a new streak.`;
  }
  if (streak.today_minutes > 0) return `${plural(left, "minute")} more and today counts!`;
  return streak.current_streak > 0
    ? `Study ${goal} minutes today to keep your streak going.`
    : `Study ${goal} minutes today to start your streak!`;
}

/** "Next milestone: 12 days (5 to go)". */
export function nextMilestoneLabel(streak: StreakStatusResponse): string {
  const next = streak.next_milestone;
  if (!next) return "Every milestone claimed. Legendary!";
  return `Next milestone: ${next.days} days (${next.days_remaining} to go)`;
}

/** "3d (+50)", "7d (+120 + Freeze)". */
export function milestoneLabel(rule: (typeof STREAK_MILESTONES)[number]): string {
  return `${rule.days}d (+${rule.bonusCoins}${rule.freezes > 0 ? " + Freeze" : ""})`;
}

function describeRestDayError(error: unknown): string {
  if (error instanceof ApiError && error.status === 409) return "You've already taken this week's rest day.";
  if (error instanceof ApiError && error.status !== 0) {
    return `Couldn't start the rest day (HTTP ${error.status}). Please try again.`;
  }
  return "REVA can't reach the backend right now. Try again in a moment.";
}

/** Streak, today's minutes and coins on one line, for the top of the Focus tab. */
export function StreakPill({ className = "" }: { className?: string }) {
  const { status, streak } = useRevaStreaks();
  const { coins, status: storeStatus } = useRevaStore();
  if (status !== "ready" || !streak) return null;
  return (
    <p
      data-testid="streak-pill"
      className={`inline-flex flex-wrap items-center gap-x-3 gap-y-1 justify-self-start rounded-full border border-slate-700 bg-slate-900/80 px-3 py-1 text-xs text-slate-200 ${className}`}
    >
      <span>{streakLabel(streak)}</span>
      <span aria-hidden="true" className="text-slate-600">
        ·
      </span>
      <span>
        {streak.today_minutes}/{streak.daily_goal_minutes} min today
      </span>
      {storeStatus === "ready" && (
        <>
          <span aria-hidden="true" className="text-slate-600">
            ·
          </span>
          <span className="font-semibold text-amber-200">{plural(coins, "coin")}</span>
        </>
      )}
    </p>
  );
}

interface Notice {
  tone: "info" | "error";
  text: string;
}

export function StreakWidget({ className = "" }: { className?: string }) {
  const titleId = useId();
  const confirmId = useId();
  const { playBehavior } = useRevaSession();
  const { status, streak, restDayPending, refreshStreaks, takeRestDay } = useRevaStreaks();
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const restButtonRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  /** Where focus goes once the confirmation closes. */
  const refocusRestRef = useRef(false);

  // The confirmation replaces the button: focus its safe choice ("Not now"),
  // and give focus back to the button when it closes.
  useEffect(() => {
    if (confirming) {
      cancelRef.current?.focus();
    } else if (refocusRestRef.current) {
      refocusRestRef.current = false;
      restButtonRef.current?.focus();
    }
  }, [confirming]);

  function closeConfirm() {
    refocusRestRef.current = true;
    setConfirming(false);
  }

  async function confirmRestDay() {
    closeConfirm();
    setNotice(null);
    try {
      const response = await takeRestDay();
      if (!response) return;
      if (response.reaction) playBehavior(response.reaction.behavior);
      setNotice({
        tone: "info",
        text: response.reaction?.dialogue || "Rest day on. Your streak is safe today, so take it easy!",
      });
    } catch (error) {
      setNotice({ tone: "error", text: describeRestDayError(error) });
    }
  }

  return (
    <section
      aria-labelledby={titleId}
      data-testid="streak-widget"
      className={`flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 ${className}`}
    >
      <h2 id={titleId} className="text-base font-semibold text-slate-100">
        Daily Streak
      </h2>

      {status === "loading" && (
        <p className="text-sm text-slate-400" data-testid="streak-loading">
          Loading your streak…
        </p>
      )}

      {status === "offline" && (
        <div className="flex flex-col items-start gap-2" data-testid="streak-offline">
          <p className="text-sm text-amber-200">
            REVA can&apos;t reach the backend, so your streak can&apos;t load right now.
          </p>
          <button
            type="button"
            onClick={() => void refreshStreaks()}
            data-testid="streak-retry"
            className={`${BUTTON} border-slate-600 bg-slate-800 text-slate-100 hover:bg-slate-700 ${FOCUS_RING}`}
          >
            Try again
          </button>
        </div>
      )}

      {status === "ready" && streak && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              data-testid="streak-current"
              className="rounded-full border border-orange-400/50 bg-orange-400/10 px-2.5 py-1 font-semibold text-orange-100"
            >
              {streakLabel(streak)}
            </span>
            <span
              data-testid="streak-longest"
              className="rounded-full border border-slate-600 px-2.5 py-1 text-slate-300"
            >
              Longest: {plural(streak.longest_streak, "day")}
            </span>
            <span
              data-testid="streak-freezes"
              title="A freeze covers a missed day automatically. You earn one at the 7-day milestone."
              className="rounded-full border border-sky-400/50 px-2.5 py-1 text-sky-100"
            >
              {plural(streak.freezes_available, "freeze")} available
            </span>
          </div>

          <div className="flex flex-col gap-1.5">
            <p className="text-sm font-medium text-slate-100" data-testid="streak-today">
              {progressLabel(streak.today_minutes, streak.daily_goal_minutes)}
            </p>
            <div
              role="progressbar"
              aria-label="Minutes studied today"
              aria-valuemin={0}
              aria-valuemax={streak.daily_goal_minutes}
              aria-valuenow={Math.min(streak.today_minutes, streak.daily_goal_minutes)}
              aria-valuetext={progressLabel(streak.today_minutes, streak.daily_goal_minutes)}
              data-testid="streak-progress"
              className="h-2 w-full overflow-hidden rounded-full bg-slate-800"
            >
              <div
                className="h-full rounded-full bg-linear-to-r from-amber-400 to-orange-400 transition-[width] duration-500 motion-reduce:transition-none"
                style={{
                  width: `${Math.round(
                    Math.min(1, streak.today_minutes / (streak.daily_goal_minutes || DAILY_GOAL_MINUTES)) * 100,
                  )}%`,
                }}
              />
            </div>
            <p className="text-sm text-slate-300" data-testid="streak-nudge">
              {dailyNudge(streak)}
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <p className="text-sm text-slate-200" data-testid="streak-next">
              {nextMilestoneLabel(streak)}
            </p>
            <ol aria-label="Streak milestones" className="flex flex-wrap gap-1.5" data-testid="streak-roadmap">
              {STREAK_MILESTONES.map((rule) => {
                const claimed = streak.claimed_milestones.includes(rule.days);
                const state = claimed ? "claimed" : streak.next_milestone?.days === rule.days ? "next" : "upcoming";
                return (
                  <li
                    key={rule.days}
                    data-testid={`streak-milestone-${rule.days}`}
                    data-state={state}
                    className={[
                      "rounded-md border px-2 py-0.5 text-xs tabular-nums",
                      state === "claimed"
                        ? "border-emerald-400/60 bg-emerald-400/15 text-emerald-100"
                        : state === "next"
                          ? "border-amber-400/70 text-amber-100"
                          : "border-slate-700 text-slate-400",
                    ].join(" ")}
                  >
                    {claimed && <span aria-hidden="true">✓ </span>}
                    {milestoneLabel(rule)}
                    <span className="sr-only">{claimed ? ", claimed" : state === "next" ? ", next" : ""}</span>
                  </li>
                );
              })}
            </ol>
          </div>

          <div className="flex flex-col items-start gap-2">
            {confirming ? (
              <div
                role="group"
                aria-labelledby={confirmId}
                data-testid="streak-rest-confirm"
                className="flex flex-col gap-2 rounded-xl border border-slate-700 bg-slate-950/60 p-3"
              >
                <p id={confirmId} className="text-sm text-slate-100">
                  Rest today? Your streak stays safe, but you can&apos;t take another rest day for 7 days.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void confirmRestDay()}
                    data-testid="streak-rest-yes"
                    className={`${BUTTON} border-emerald-400/50 bg-emerald-400/10 text-emerald-100 hover:bg-emerald-400/20 ${FOCUS_RING}`}
                  >
                    Yes, rest today
                  </button>
                  <button
                    ref={cancelRef}
                    type="button"
                    onClick={closeConfirm}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") closeConfirm();
                    }}
                    data-testid="streak-rest-cancel"
                    className={`${BUTTON} border-slate-600 bg-slate-800 text-slate-200 hover:bg-slate-700 ${FOCUS_RING}`}
                  >
                    Not now
                  </button>
                </div>
              </div>
            ) : (
              <button
                ref={restButtonRef}
                type="button"
                onClick={() => {
                  if (!streak.rest_day_available_this_week || restDayPending) return;
                  setNotice(null);
                  setConfirming(true);
                }}
                // aria-disabled, not disabled: the button keeps keyboard focus
                // after the rest day starts, as the timer's buttons do.
                aria-disabled={!streak.rest_day_available_this_week || restDayPending || undefined}
                data-testid="streak-rest-day"
                className={`${BUTTON} border-violet-400/50 bg-violet-400/10 text-violet-100 hover:bg-violet-400/20 ${FOCUS_RING}`}
              >
                {restDayPending
                  ? "Starting rest day…"
                  : isRestDayToday(streak)
                    ? "Resting today"
                    : streak.rest_day_available_this_week
                      ? "Take Weekly Rest Day"
                      : "Rest day used this week"}
              </button>
            )}
          </div>
        </>
      )}

      {notice && (
        <p
          role={notice.tone === "error" ? "alert" : "status"}
          data-testid="streak-notice"
          className={`text-sm ${notice.tone === "error" ? "text-amber-200" : "text-emerald-200"}`}
        >
          {notice.text}
        </p>
      )}
    </section>
  );
}
