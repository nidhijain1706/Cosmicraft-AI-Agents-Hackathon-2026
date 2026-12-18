"use client";

/**
 * Left pane of the split layout (PRD FR-01): the Simulated REVA robot and its
 * expression and audio bar.
 *
 * The pane owns its own behavior player for now. PR-10 (issue #11) lifts the
 * player up so chat, proactive and Surprise Me replies can drive it, and adds
 * the mood controls to this bar.
 */

import { MuteToggle } from "@/components/MuteToggle";
import { RevaRobot } from "@/components/RevaRobot";
import { useBehaviorPlayer } from "@/lib/keyframePlayer";
import { REMATCH_INVITE_BEHAVIOR } from "@/lib/sampleBehaviors";

export function RobotPane() {
  const { pose, speaking, play } = useBehaviorPlayer();

  return (
    <section
      aria-labelledby="robot-pane-title"
      className="flex flex-col gap-4 border-b border-slate-800 bg-slate-950 p-4 sm:p-6 lg:h-full lg:border-r lg:border-b-0"
    >
      <h2 id="robot-pane-title" className="sr-only">
        Simulated REVA robot
      </h2>

      <div
        data-testid="robot-stage"
        className="relative min-h-72 flex-1 overflow-hidden rounded-2xl border border-slate-800 bg-linear-to-b from-slate-900 to-slate-950 sm:min-h-96"
      >
        <RevaRobot
          eyes={pose.eyes}
          tiltDeg={pose.tiltDeg}
          color={pose.color}
          transitionMs={pose.transitionMs}
          speaking={speaking}
          className="absolute inset-x-0 bottom-0 mx-auto h-[calc(100%-1.5rem)] w-full"
        />
      </div>

      <div
        data-testid="mood-audio-bar"
        role="group"
        aria-label="Expression and audio controls"
        className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900 px-4 py-3"
      >
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-wide text-slate-400">Expression</p>
          <p className="text-sm capitalize text-slate-200" data-testid="expression-label">
            {pose.eyes}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => play(REMATCH_INVITE_BEHAVIOR)}
            data-testid="say-hi"
            className="rounded-lg border border-sky-400/50 bg-sky-400/10 px-3 py-1.5 text-sm font-medium text-sky-200 transition-colors hover:bg-sky-400/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            Say hi
          </button>
          <MuteToggle />
        </div>
      </div>
    </section>
  );
}
