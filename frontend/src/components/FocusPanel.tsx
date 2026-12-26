"use client";

/**
 * The Focus page: the Focus Mode timer (PRD FR-11) with REBOT beside it, then
 * the streak card (the daily 60-minute goal and the streak widget).
 *
 * Simon Says lives on the Games page. The two share the robot, so a sprint
 * and a game can't run at the same time (`activityLock`). The break's "Play
 * Simon Says" shortcut opens Games.
 *
 * Below the timer are the opt-in Focus Cam (#61) and Screen Watch (#62)
 * cards. When REBOT checks in, her question and its buttons show beside her
 * here (and in the Study chat).
 *
 * The streak card is `#streak`: the landing desk's calendar links to
 * `/app/focus#streak`, and the page scrolls to it once it's drawn.
 */

import { useEffect } from "react";

import { FocusCheckInCard } from "@/components/FocusAwareness";
import { FocusCameraControl } from "@/components/FocusCameraControl";
import { FocusTimer } from "@/components/FocusTimer";
import { ScreenWatchControl } from "@/components/ScreenWatchControl";
import { FOCUS_BLOCKED_BY_GAME, useActivityLock } from "@/components/activityLock";
import { RebotAvatar } from "@/components/rebot3d/RebotAvatar";
import { useRebotRobot, useRebotStore } from "@/components/RebotSession";
import { StreakPill, StreakWidget } from "@/components/StreakWidget";
import { useFocusAwareness } from "@/lib/useFocusAwareness";

export interface FocusPanelProps {
  /** Prefill the sprint topic (see `FocusTimer`). */
  initialTopic?: { text: string; nonce: number; start?: boolean } | null;
  /** The break's "Play Simon Says" shortcut (in the app it opens the Games page). */
  onPlaySimon?: () => void;
}

/** Without the app shell (tests): focus Simon's Start button if it's on the page. */
function focusSimonStart() {
  const start = document.querySelector<HTMLButtonElement>('[data-testid="simon-start"]');
  start?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  start?.focus();
}

export const STREAK_ANCHOR = "streak";

export function FocusPanel({ initialTopic = null, onPlaySimon = focusSimonStart }: FocusPanelProps = {}) {
  const { focusActive, gameActive, setFocusActive, setFocusBreakActive } = useActivityLock();
  const camOn = useFocusAwareness()?.camState === "on";

  // Arriving at /app/focus#streak: the card renders after the browser looked for it, so scroll
  // there now, and keep it in view while the page above and the card itself finish loading
  // (for a few seconds, and only until the student scrolls or types).
  useEffect(() => {
    if (window.location.hash !== `#${STREAK_ANCHOR}`) return;
    const card = document.getElementById(STREAK_ANCHOR);
    const panel = card?.closest<HTMLElement>('[data-testid="focus-panel"]');
    if (!card) return;
    let settled = false;
    const scroll = (behavior: ScrollBehavior) => {
      if (!settled) card.scrollIntoView?.({ behavior, block: "start" });
    };
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const frame = requestAnimationFrame(() => scroll(reduce ? "auto" : "smooth"));
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => scroll("auto"));
    if (panel) observer?.observe(panel);
    observer?.observe(card);
    const settle = () => {
      settled = true;
      observer?.disconnect();
    };
    const timer = window.setTimeout(settle, 3000);
    const events = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
    for (const name of events) window.addEventListener(name, settle, { passive: true, once: true });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      settle();
      for (const name of events) window.removeEventListener(name, settle);
    };
  }, []);

  return (
    <div data-testid="focus-panel" className="flex flex-col gap-12">
      {/* The clock's column stops at the clock's own width, so REBOT sits beside it, not across the page. */}
      <div className="grid items-start gap-10 xl:grid-cols-[minmax(0,40rem)_minmax(300px,420px)] xl:gap-16">
        <FocusTimer
          blockedReason={gameActive ? FOCUS_BLOCKED_BY_GAME : null}
          onActiveChange={setFocusActive}
          onBreakChange={setFocusBreakActive}
          focusCamOn={camOn}
          onPlaySimon={onPlaySimon}
          initialTopic={initialTopic}
        />
        <FocusCompanion active={focusActive} />
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <FocusCameraControl />
        <ScreenWatchControl />
      </div>

      <div id={STREAK_ANCHOR} className="flex scroll-mt-24 flex-col gap-4 border-t border-tb-cloud-floor pt-10">
        <StreakPill />
        <StreakWidget />
      </div>
    </div>
  );
}

/** REBOT on a Sunflower disc beside the clock, wearing what she owns. */
function FocusCompanion({ active }: { active: boolean }) {
  const { pose, speaking } = useRebotRobot();
  const { wornWearables } = useRebotStore();
  // On narrow screens only the check-in shows here (REBOT's picture needs the room).
  const asking = useFocusAwareness()?.checkIn != null;
  return (
    <aside
      aria-label="REBOT during your sprint"
      className={`flex flex-col items-center gap-6 ${asking ? "" : "max-xl:hidden"}`}
    >
      <FocusCheckInCard />
      <div className="relative aspect-square w-full max-xl:hidden">
        <div aria-hidden="true" className="absolute inset-[6%] rounded-full bg-tb-sunflower" />
        <RebotAvatar
          eyes={pose.eyes}
          tiltDeg={pose.tiltDeg}
          color={pose.color}
          transitionMs={pose.transitionMs}
          speaking={speaking}
          wearables={wornWearables}
          framing="full"
          shadow={false}
          label="REBOT keeps you company"
          testId="focus-rebot"
          className="absolute inset-0"
        />
      </div>
      <p className="max-w-[340px] text-center text-[16.5px] leading-relaxed text-tb-muted max-xl:hidden">
        {active
          ? "REBOT keeps focused eyes while the timer runs and celebrates when you finish."
          : "Pick a length, name what you're working on, and press Start."}
      </p>
    </aside>
  );
}
