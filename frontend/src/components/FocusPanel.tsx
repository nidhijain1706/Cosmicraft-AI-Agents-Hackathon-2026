"use client";

/**
 * The Focus page: the Focus Mode timer (PRD FR-11) with REVA beside it, then
 * the streak card (the daily 60-minute goal and the streak widget).
 *
 * Simon Says lives on the Games page. The two share the robot, so a sprint
 * and a game can't run at the same time (`activityLock`). The break's "Play
 * Simon Says" shortcut opens Games.
 */

import { FocusTimer } from "@/components/FocusTimer";
import { FOCUS_BLOCKED_BY_GAME, useActivityLock } from "@/components/activityLock";
import { RevaAvatar } from "@/components/reva3d/RevaAvatar";
import { useRevaRobot, useRevaStore } from "@/components/RevaSession";
import { StreakPill, StreakWidget } from "@/components/StreakWidget";

export interface FocusPanelProps {
  /** Prefill the sprint topic (see `FocusTimer`). */
  initialTopic?: { text: string; nonce: number } | null;
  /** The break's "Play Simon Says" shortcut (in the app it opens the Games page). */
  onPlaySimon?: () => void;
}

/** Without the app shell (tests): focus Simon's Start button if it's on the page. */
function focusSimonStart() {
  const start = document.querySelector<HTMLButtonElement>('[data-testid="simon-start"]');
  start?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  start?.focus();
}

export function FocusPanel({ initialTopic = null, onPlaySimon = focusSimonStart }: FocusPanelProps = {}) {
  const { focusActive, gameActive, setFocusActive } = useActivityLock();

  return (
    <div data-testid="focus-panel" className="flex flex-col gap-12">
      <div className="grid items-start gap-10 xl:grid-cols-[minmax(0,1fr)_minmax(300px,420px)]">
        <FocusTimer
          blockedReason={gameActive ? FOCUS_BLOCKED_BY_GAME : null}
          onActiveChange={setFocusActive}
          onPlaySimon={onPlaySimon}
          initialTopic={initialTopic}
        />
        <FocusCompanion active={focusActive} />
      </div>

      <div className="flex flex-col gap-4 border-t border-tb-cloud-floor pt-10">
        <StreakPill />
        <StreakWidget />
      </div>
    </div>
  );
}

/** REVA on a Sunflower disc beside the clock, wearing what she owns. */
function FocusCompanion({ active }: { active: boolean }) {
  const { pose, speaking } = useRevaRobot();
  const { displayedWearables } = useRevaStore();
  return (
    <aside aria-label="REVA during your sprint" className="flex flex-col items-center gap-6 max-xl:hidden">
      <div className="relative aspect-square w-full">
        <div aria-hidden="true" className="absolute inset-[6%] rounded-full bg-tb-sunflower" />
        <RevaAvatar
          eyes={pose.eyes}
          tiltDeg={pose.tiltDeg}
          color={pose.color}
          transitionMs={pose.transitionMs}
          speaking={speaking}
          wearables={displayedWearables}
          framing="full"
          shadow={false}
          label="REVA keeps you company"
          testId="focus-reva"
          className="absolute inset-0"
        />
      </div>
      <p className="max-w-[340px] text-center text-[16.5px] leading-relaxed text-tb-muted">
        {active
          ? "REVA keeps focused eyes while the timer runs and celebrates when you finish."
          : "Pick a length, name what you're working on, and press Start."}
      </p>
    </aside>
  );
}
