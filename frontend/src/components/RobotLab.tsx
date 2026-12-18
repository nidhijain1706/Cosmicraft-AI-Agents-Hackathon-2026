"use client";

/**
 * Developer preview of the robot engine (route: /robot-lab).
 *
 * Shows all 10 eye presets side by side and plays sample behaviors so the
 * keyframe player, interruptions and the mute toggle can be checked by eye.
 */

import Link from "next/link";
import { useEffect, useRef } from "react";

import { MuteToggle } from "@/components/MuteToggle";
import { RevaRobot } from "@/components/RevaRobot";
import { useBehaviorPlayer } from "@/lib/keyframePlayer";
import {
  EXPRESSION_TOUR_BEHAVIOR,
  REMATCH_INVITE_BEHAVIOR,
  SAFE_FALLBACK_BEHAVIOR,
} from "@/lib/sampleBehaviors";
import { EYE_PRESETS, type BehaviorJSON, type EyePreset } from "@/types/reva";

const PRESET_NOTES: Record<EyePreset, string> = {
  neutral: "Normal resting",
  happy: "Smiling eyes",
  curious: "Interested, questioning",
  focused: "Concentrated",
  sleepy: "Drooping eyelids",
  excited: "Wide, energetic eyes",
  sad: "Downturned expression",
  wink: "One eye closed",
  thinking: "Contemplative",
  dizzy: "Spinning, spiralled eyes",
};

const SAMPLES: { label: string; behavior: BehaviorJSON }[] = [
  { label: "Rematch invite (PRD sample)", behavior: REMATCH_INVITE_BEHAVIOR },
  { label: "Expression tour", behavior: EXPRESSION_TOUR_BEHAVIOR },
  { label: "Safe fallback", behavior: SAFE_FALLBACK_BEHAVIOR },
];

const buttonClass =
  "rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm font-medium text-slate-200 transition-colors hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400";

export function RobotLab() {
  const player = useBehaviorPlayer();
  const rapidTimers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(
    () => () => {
      for (const timer of rapidTimers.current) clearTimeout(timer);
    },
    [],
  );

  // Simulates rapid consecutive chat replies: a new behavior every 200 ms.
  const playRapidFire = () => {
    for (const timer of rapidTimers.current) clearTimeout(timer);
    const sequence = [REMATCH_INVITE_BEHAVIOR, EXPRESSION_TOUR_BEHAVIOR, SAFE_FALLBACK_BEHAVIOR];
    rapidTimers.current = sequence.map((behavior, index) =>
      setTimeout(() => player.play(behavior), index * 200),
    );
  };

  const { pose } = player;

  return (
    <div className="min-h-dvh bg-slate-950 px-4 py-6 text-slate-100 sm:px-8">
      <header className="mb-6 flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-xl font-semibold tracking-tight">
          REVA robot lab <span className="font-normal text-slate-400">· expressions &amp; playback</span>
        </h1>
        <Link href="/" className="text-sm text-sky-300 underline-offset-4 hover:underline">
          Back to REVA
        </Link>
      </header>

      <section aria-labelledby="playback-title" className="mb-10 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="relative h-96 overflow-hidden rounded-2xl border border-slate-800 bg-linear-to-b from-slate-900 to-slate-950">
          <RevaRobot
            eyes={pose.eyes}
            tiltDeg={pose.tiltDeg}
            color={pose.color}
            transitionMs={pose.transitionMs}
            speaking={player.speaking}
            className="absolute inset-x-0 bottom-0 h-[calc(100%-1rem)] w-full"
          />
        </div>
        <div className="flex flex-col gap-4">
          <h2 id="playback-title" className="text-lg font-semibold">
            Keyframe playback
          </h2>
          <div className="flex flex-wrap gap-2">
            {SAMPLES.map(({ label, behavior }) => (
              <button
                key={behavior.behavior_id}
                type="button"
                className={buttonClass}
                data-testid={`play-${behavior.behavior_id}`}
                onClick={() => player.play(behavior)}
              >
                {label}
              </button>
            ))}
            <button type="button" className={buttonClass} data-testid="play-rapid" onClick={playRapidFire}>
              Rapid fire ×3
            </button>
            <button type="button" className={buttonClass} data-testid="stop" onClick={player.stop}>
              Stop
            </button>
          </div>
          <MuteToggle className="self-start" />
          <dl
            className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-xl border border-slate-800 bg-slate-900 p-4 text-sm"
            data-testid="playback-state"
          >
            <dt className="text-slate-400">Status</dt>
            <dd data-testid="state-status">{player.status}</dd>
            <dt className="text-slate-400">Behavior</dt>
            <dd data-testid="state-behavior">{player.behaviorId ?? "—"}</dd>
            <dt className="text-slate-400">Keyframe</dt>
            <dd data-testid="state-keyframe">{player.keyframeIndex}</dd>
            <dt className="text-slate-400">Eyes</dt>
            <dd>{pose.eyes}</dd>
            <dt className="text-slate-400">Tilt</dt>
            <dd>{pose.tiltDeg}°</dd>
            <dt className="text-slate-400">Color</dt>
            <dd className="flex items-center gap-2">
              <span aria-hidden="true" className="size-3 rounded-full" style={{ backgroundColor: pose.color }} />
              {pose.color}
            </dd>
          </dl>
        </div>
      </section>

      <section aria-labelledby="gallery-title">
        <h2 id="gallery-title" className="mb-4 text-lg font-semibold">
          Expressions &amp; emotions
        </h2>
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5" data-testid="preset-gallery">
          {EYE_PRESETS.map((preset) => (
            <li
              key={preset}
              className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900"
              data-testid={`preset-${preset}`}
            >
              <div className="relative aspect-square bg-linear-to-b from-slate-900 to-slate-950">
                <RevaRobot eyes={preset} className="absolute inset-0 h-full w-full" />
              </div>
              <div className="border-t border-slate-800 px-3 py-2 text-center">
                <p className="text-sm font-semibold uppercase tracking-wide">{preset}</p>
                <p className="text-xs text-slate-400">{PRESET_NOTES[preset]}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
