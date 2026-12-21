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
    <div data-testid="focus-games-panel" className="grid gap-4 xl:grid-cols-2">
      <StreakPill className="xl:col-span-2" />
      <FocusTimer
        blockedReason={gameActive ? "Finish or stop the Simon Says game first." : null}
        onActiveChange={setFocusActive}
        onPlaySimon={goToSimon}
        initialTopic={initialTopic}
      />
      {/* Stretches the game to the row height, like the timer next to it. */}
      <div ref={simonRef} className="flex flex-col *:flex-1">
        <SimonSaysGame
          blockedReason={focusActive ? "Finish or reset your focus sprint first." : null}
          onActiveChange={setGameActive}
        />
      </div>
      <StreakWidget className="xl:col-span-2" />
    </div>
  );
}
