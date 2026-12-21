"use client";

/**
 * "Focus & Games" tab: the Focus Mode timer (PRD FR-11) and Simon Says (FR-12).
 *
 * Both drive the same robot, so only one can run at a time: while a sprint is
 * running or paused, Simon Says can't start, and the other way around. A break
 * between sprints doesn't block Simon Says: it's a good way to spend one.
 *
 * Above them, a one-line streak, minutes and coins summary; below, the daily
 * 60-minute goal and streak widget.
 */

import { useRef, useState } from "react";

import { FocusTimer } from "@/components/FocusTimer";
import { RevaAvatar } from "@/components/reva3d/RevaAvatar";
import { useRevaRobot, useRevaStore } from "@/components/RevaSession";
import { SimonSaysGame } from "@/components/SimonSaysGame";
import { StreakPill, StreakWidget } from "@/components/StreakWidget";

export interface FocusAndGamesPanelProps {
  /** Prefill the sprint topic (see `FocusTimer`). */
  initialTopic?: { text: string; nonce: number } | null;
}

export function FocusAndGamesPanel({ initialTopic = null }: FocusAndGamesPanelProps = {}) {
  const [focusActive, setFocusActive] = useState(false);
  const [gameActive, setGameActive] = useState(false);
  const simonRef = useRef<HTMLDivElement>(null);

  /** The break's "Play Simon Says" shortcut: bring the game into view and focus its Start button. */
  function goToSimon() {
    const container = simonRef.current;
    container?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
    container?.querySelector<HTMLButtonElement>('[data-testid="simon-start"]')?.focus();
  }

  return (
    <div data-testid="focus-games-panel" className="flex flex-col gap-12">
      <div className="grid items-start gap-10 xl:grid-cols-[minmax(0,1fr)_minmax(300px,420px)]">
        <FocusTimer
          blockedReason={gameActive ? "Finish or stop the Simon Says game first." : null}
          onActiveChange={setFocusActive}
          onPlaySimon={goToSimon}
          initialTopic={initialTopic}
        />
        <FocusCompanion active={focusActive} />
      </div>

      <div className="grid gap-6 border-t border-tb-cloud-floor pt-10 xl:grid-cols-2">
        {/* Stretches the game to the row height, like the streak card next to it. */}
        <div ref={simonRef} className="flex flex-col *:flex-1">
          <SimonSaysGame
            blockedReason={focusActive ? "Finish or reset your focus sprint first." : null}
            onActiveChange={setGameActive}
          />
        </div>
        <div className="flex flex-col gap-4">
          <StreakPill />
          <StreakWidget />
        </div>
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
