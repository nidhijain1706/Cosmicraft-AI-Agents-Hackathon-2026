"use client";

/**
 * Simon Says in the games registry: the existing `SimonSaysGame`, unchanged,
 * with REBOT's coaching bubble and moves (nod, hop, wave) on top, and its best
 * kept on this device too. Simon still reports to `POST /v1/games/simon/result`.
 *
 * Simon keeps running while the Games page is hidden (as before): its
 * sequence is shown on the shared robot, which it holds until the game ends.
 */

import { useEffect, useEffectEvent, useRef, useState } from "react";

import type { GameComponentProps } from "@/components/games/types";
import { SimonSaysGame, type SimonProgress } from "@/components/SimonSaysGame";
import { saveLocalBest } from "@/lib/gameResults";
import { SIMON_WIN_ROUNDS } from "@/lib/simonSays";

export const SIMON_GAME_TYPE = "simon_says";

const IDLE: SimonProgress = { phase: "idle", round: 0, repeated: 0 };

/** What REBOT says in its bubble at each point of the game. */
export function gameBubble(progress: SimonProgress, blocked: boolean): string {
  if (blocked && progress.phase !== "showing" && progress.phase !== "input") {
    return "Let's finish your focus sprint first, then we can play!";
  }
  switch (progress.phase) {
    case "showing":
      return progress.round === 1 ? "Watch my face closely…" : `Round ${progress.round}! Watch closely…`;
    case "input":
      return progress.repeated === 0
        ? "Your turn! Copy what I showed you."
        : `Nice, ${progress.repeated} of ${progress.round}. Keep going!`;
    case "won":
      return `You beat all ${SIMON_WIN_ROUNDS} rounds! You've got a great memory.`;
    case "lost":
      return progress.round > 1 ? `You made it to round ${progress.round}! Want a rematch?` : "So close! Want to try again?";
    default:
      return "Ready when you are! Press Start game and watch my face.";
  }
}

export function SimonSaysEntry({ blockedReason, onActiveChange, onBubble, onMove, storageKey, random }: GameComponentProps) {
  const last = useRef<SimonProgress>(IDLE);
  const [progress, setProgress] = useState<SimonProgress>(IDLE);
  const blocked = Boolean(blockedReason);

  // REBOT's bubble follows the game, and a focus sprint starting or ending.
  const say = useEffectEvent((text: string) => onBubble(text));
  useEffect(() => {
    say(gameBubble(progress, blocked));
  }, [progress, blocked]);

  function onProgress(next: SimonProgress) {
    const prev = last.current;
    last.current = next;
    setProgress(next);
    // A new game: a little nod. A round cleared: a hop. A win: a wave.
    if (next.phase === "showing" && next.round === 1 && prev.phase !== "showing") onMove("nod");
    else if (next.phase === "showing" && next.round > prev.round && prev.phase === "input") onMove("hop");
    else if (next.phase === "won" && prev.phase !== "won") onMove("wave");
    // The same score Simon reports to the backend (simonResult): rounds cleared.
    if ((next.phase === "won" || next.phase === "lost") && prev.phase !== next.phase) {
      const won = next.phase === "won";
      saveLocalBest(storageKey, {
        game_type: SIMON_GAME_TYPE,
        won,
        score: won ? next.round : next.round - 1,
        rounds: next.round,
      });
    }
  }

  return (
    <SimonSaysGame
      blockedReason={blockedReason}
      onActiveChange={onActiveChange}
      onProgress={onProgress}
      random={random}
    />
  );
}
