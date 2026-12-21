"use client";

/**
 * The Games page: Simon Says (PRD FR-12) with a big live REVA beside it.
 *
 * The game drives the session's robot (each pad flashes its expression, REVA
 * listens on your turn, cheers or consoles at the end), and this REVA shows
 * that robot. On top of that it coaches you in a speech bubble, nods when a
 * game starts, hops when you clear a round, and waves when you win.
 *
 * A focus sprint and a game can't run at the same time (`activityLock`).
 */

import { useRef, useState } from "react";

import { GAME_BLOCKED_BY_FOCUS, useActivityLock } from "@/components/activityLock";
import { RevaAvatar } from "@/components/reva3d/RevaAvatar";
import { useRevaRobot, useRevaStore } from "@/components/RevaSession";
import { SimonSaysGame, type SimonProgress } from "@/components/SimonSaysGame";
import { SIMON_WIN_ROUNDS } from "@/lib/simonSays";

const IDLE: SimonProgress = { phase: "idle", round: 0, repeated: 0 };

/** What REVA says in its bubble at each point of the game. */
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

export function GamesPanel() {
  const { focusActive, setGameActive } = useActivityLock();
  const { pose, speaking } = useRevaRobot();
  const { displayedWearables } = useRevaStore();
  const [progress, setProgress] = useState<SimonProgress>(IDLE);
  const [moves, setMoves] = useState({ hop: 0, wave: 0, nod: 0 });
  const last = useRef<SimonProgress>(IDLE);

  function onProgress(next: SimonProgress) {
    const prev = last.current;
    last.current = next;
    setProgress(next);
    // A new game: a little nod. A round cleared: a hop. A win: a wave.
    if (next.phase === "showing" && next.round === 1 && prev.phase !== "showing") {
      setMoves((m) => ({ ...m, nod: m.nod + 1 }));
    } else if (next.phase === "showing" && next.round > prev.round && prev.phase === "input") {
      setMoves((m) => ({ ...m, hop: m.hop + 1 }));
    } else if (next.phase === "won" && prev.phase !== "won") {
      setMoves((m) => ({ ...m, wave: m.wave + 1 }));
    }
  }

  const bubble = gameBubble(progress, focusActive);

  return (
    <div
      data-testid="games-panel"
      className="grid items-start gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(300px,420px)] xl:gap-10"
    >
      {/* On phones REVA comes first, so it's on screen while you play. */}
      <div className="flex flex-col *:flex-1 max-xl:order-2">
        <SimonSaysGame
          blockedReason={focusActive ? GAME_BLOCKED_BY_FOCUS : null}
          onActiveChange={setGameActive}
          onProgress={onProgress}
        />
      </div>

      <aside
        aria-label="REVA plays with you"
        data-testid="games-companion"
        data-phase={progress.phase}
        data-moves={`${moves.nod},${moves.hop},${moves.wave}`}
        className="flex flex-col items-center gap-4 max-xl:order-1"
      >
        <div className="relative aspect-square w-full max-w-[240px] xl:max-w-none">
          <div aria-hidden="true" className="absolute inset-[6%] rounded-full bg-tb-tomato" />
          <RevaAvatar
            eyes={pose.eyes}
            tiltDeg={pose.tiltDeg}
            color={pose.color}
            transitionMs={pose.transitionMs}
            speaking={speaking}
            wearables={displayedWearables}
            hop={moves.hop}
            wave={moves.wave}
            nod={moves.nod}
            framing="full"
            shadow={false}
            label="REVA plays Simon Says with you"
            testId="games-reva"
            className="absolute inset-0"
          />
        </div>
        {/* The game's own status line is the live region; this bubble is REVA's voice, so it isn't announced twice. */}
        <p
          key={bubble}
          data-testid="games-bubble"
          className="max-w-[340px] rounded-[24px] bg-tb-cloud px-5 py-3 text-center text-[16.5px] leading-snug text-tb-ink motion-safe:animate-[today-pop_260ms_cubic-bezier(.34,1.56,.64,1)_both]"
        >
          {bubble}
        </p>
      </aside>
    </div>
  );
}
