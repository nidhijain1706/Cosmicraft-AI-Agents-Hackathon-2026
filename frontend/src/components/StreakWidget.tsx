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

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";
const BUTTON =
  "rounded-full px-4 py-2 text-[15px] font-medium transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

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
      className={`inline-flex w-fit flex-wrap items-center gap-x-3 gap-y-1 rounded-full bg-tb-cloud px-4 py-1.5 text-[15px] text-tb-ink ${className}`}
    >
      <span>{streakLabel(streak)}</span>
      <span aria-hidden="true" className="text-tb-muted">
        ·
      </span>
      <span>
        {streak.today_minutes}/{streak.daily_goal_minutes} min today
      </span>
      {storeStatus === "ready" && (
        <>
          <span aria-hidden="true" className="text-tb-muted">
            ·
          </span>
          <span className="font-medium text-tb-ink">{plural(coins, "coin")}</span>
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
      className={`flex flex-col gap-4 ${className}`}
    >
      <h2 id={titleId} className="font-display text-[28px] leading-tight tracking-[-0.02em] text-tb-ink">
        Daily Streak
      </h2>

      {status === "loading" && (
        <p className="text-[15px] text-tb-muted" data-testid="streak-loading">
          Loading your streak…
        </p>
      )}

      {status === "offline" && (
        <div className="flex flex-col items-start gap-2" data-testid="streak-offline">
          <p className="text-[15px] text-tb-ink">
            REVA can&apos;t reach the backend, so your streak can&apos;t load right now.
          </p>
          <button
            type="button"
            onClick={() => void refreshStreaks()}
            data-testid="streak-retry"
            className={`${BUTTON} bg-white text-tb-ink shadow-[inset_0_0_0_2px_var(--tb-cloud-floor)] hover:bg-tb-cloud ${FOCUS_RING}`}
          >
            Try again
          </button>
        </div>
      )}

      {status === "ready" && streak && (
        <>
          <div className="flex flex-wrap items-center gap-3 text-[15px]">
            <span
              data-testid="streak-current"
              className="rounded-full bg-tb-sunflower px-3 py-1 font-medium text-tb-ink"
            >
              {streakLabel(streak)}
            </span>
            <span
              data-testid="streak-longest"
              className="rounded-full px-1 py-1 text-tb-muted"
            >
              Longest: {plural(streak.longest_streak, "day")}
            </span>
            <span
              data-testid="streak-freezes"
              title="A freeze covers a missed day automatically. You earn one at the 7-day milestone."
              className="rounded-full px-1 py-1 text-tb-muted"
            >
              {plural(streak.freezes_available, "freeze")} available
            </span>
          </div>

          <div className="flex flex-col gap-1.5">
            <p className="text-[15px] font-medium text-tb-ink" data-testid="streak-today">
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
              className="h-3 w-full overflow-hidden rounded-full bg-tb-cloud"
            >
              <div
                className="h-full rounded-full bg-tb-sunflower transition-[width] duration-500 motion-reduce:transition-none"
                style={{
                  width: `${Math.round(
                    Math.min(1, streak.today_minutes / (streak.daily_goal_minutes || DAILY_GOAL_MINUTES)) * 100,
                  )}%`,
                }}
              />
            </div>
            <p className="text-[15px] text-tb-muted" data-testid="streak-nudge">
              {dailyNudge(streak)}
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <p className="text-[15px] text-tb-ink" data-testid="streak-next">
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
                      "rounded-full px-2.5 py-1 text-[13px] tabular-nums",
                      state === "claimed"
                        ? "bg-tb-mint text-tb-ink"
                        : state === "next"
                          ? "bg-tb-cloud font-medium text-tb-ink"
                          : "text-tb-muted",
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
                onKeyDown={(event) => {
                  if (event.key === "Escape") closeConfirm();
                }}
                data-testid="streak-rest-confirm"
                className="flex flex-col gap-3 rounded-[18px] bg-tb-cloud p-4"
              >
                <p id={confirmId} className="text-[15px] text-tb-ink">
                  Rest today? Your streak stays safe, but you can&apos;t take another rest day for 7 days.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void confirmRestDay()}
                    data-testid="streak-rest-yes"
                    className={`${BUTTON} bg-tb-ink text-white hover:bg-tb-ink/90 ${FOCUS_RING}`}
                  >
                    Yes, rest today
                  </button>
                  <button
                    ref={cancelRef}
                    type="button"
                    onClick={closeConfirm}
                    data-testid="streak-rest-cancel"
                    className={`${BUTTON} bg-white text-tb-ink shadow-[inset_0_0_0_2px_var(--tb-cloud-floor)] hover:bg-tb-cloud ${FOCUS_RING}`}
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
                className={`${BUTTON} bg-white text-tb-ink shadow-[inset_0_0_0_2px_var(--tb-cloud-floor)] hover:bg-tb-cloud ${FOCUS_RING}`}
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
          className={`text-[15px] ${notice.tone === "error" ? "text-tb-ink" : "text-tb-ink"}`}
        >
          {notice.text}
        </p>
      )}
    </section>
  );
}
