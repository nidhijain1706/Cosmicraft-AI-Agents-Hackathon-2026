"use client";

/**
 * Left pane of the split layout (PRD FR-01): the Simulated REVA robot and the
 * mood, Surprise Me and audio bar under it.
 *
 * The behavior player lives in `RevaSessionProvider`, so chat replies, the
 * proactive greeting and Surprise Me all drive this one robot. It also wears
 * what the student owns and wears in the Store, plus anything previewed.
 */

import { MoodAndTriggerBar } from "@/components/MoodAndTriggerBar";
import { RevaRobot } from "@/components/RevaRobot";
import { useRevaRobot, useRevaStore } from "@/components/RevaSession";

export function RobotPane() {
  const { pose, speaking } = useRevaRobot();
  const { displayedWearables, previewing } = useRevaStore();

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
          wearables={displayedWearables}
          className="absolute inset-x-0 bottom-0 mx-auto h-[calc(100%-1.5rem)] w-full"
        />
        {previewing && (
          <p
            data-testid="preview-pill"
            role="status"
            className="absolute top-3 left-1/2 -translate-x-1/2 rounded-full border border-amber-400/60 bg-amber-400/15 px-3 py-1 text-xs font-semibold whitespace-nowrap text-amber-200 shadow-sm"
          >
            Previewing, not bought yet
          </p>
        )}
      </div>

      <MoodAndTriggerBar />
    </section>
  );
}
