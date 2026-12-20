"use client";

/**
 * "Focus & Games" tab: the Focus Mode timer (PRD FR-11) and Simon Says (FR-12).
 *
 * Both drive the same robot, so only one can run at a time: while a sprint is
 * running or paused, Simon Says can't start, and the other way around.
 */

import { useState } from "react";

import { FocusTimer } from "@/components/FocusTimer";
import { SimonSaysGame } from "@/components/SimonSaysGame";

export function FocusAndGamesPanel() {
  const [focusActive, setFocusActive] = useState(false);
  const [gameActive, setGameActive] = useState(false);

  return (
    <div data-testid="focus-games-panel" className="grid gap-4 xl:grid-cols-2">
      <FocusTimer
        blockedReason={gameActive ? "Finish or stop the Simon Says game first." : null}
        onActiveChange={setFocusActive}
      />
      <SimonSaysGame
        blockedReason={focusActive ? "Finish or reset your focus sprint first." : null}
        onActiveChange={setGameActive}
      />
    </div>
  );
}
