"use client";

/**
 * Always-available Mute/Unmute toggle for REBOT's sounds (PRD FR-04).
 *
 * A native button with `aria-pressed`: pressed means muted. The preference is
 * remembered between visits. Mounting it also arms the "first user gesture"
 * listener that unlocks Web Audio.
 */

import { useEffect, useId, useSyncExternalStore } from "react";

import { soundSynth, type SoundSynthSnapshot } from "@/lib/soundSynth";

const SERVER_SNAPSHOT: SoundSynthSnapshot = { muted: false, status: "locked" };

/** Current mute and audio state of the shared synth, plus setters. */
export function useSoundSettings() {
  const snapshot = useSyncExternalStore(
    soundSynth.subscribe,
    soundSynth.getSnapshot,
    () => SERVER_SNAPSHOT,
  );
  useEffect(() => soundSynth.attach(), []);
  return { ...snapshot, setMuted: soundSynth.setMuted, toggleMuted: soundSynth.toggleMuted };
}

const STATUS_HINTS: Partial<Record<SoundSynthSnapshot["status"], string>> = {
  blocked: "Sound is blocked by the browser. Click anywhere to try again.",
  unavailable: "Sound isn't supported in this browser.",
};

export function MuteToggle({ className }: { className?: string }) {
  const { muted, status, toggleMuted } = useSoundSettings();
  const hint = STATUS_HINTS[status];
  const hintId = useId();

  // The button never changes size: the first click can change the audio
  // status, and a layout shift then would move the buttons next to it from under the pointer.
  return (
    <div className={["relative flex items-center", className].filter(Boolean).join(" ")}>
      <button
        type="button"
        aria-pressed={muted}
        aria-describedby={hint ? hintId : undefined}
        title={hint}
        onClick={toggleMuted}
        data-testid="mute-toggle"
        data-audio-status={status}
        className={[
          "relative inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt",
          muted
            ? "border-transparent bg-tb-sunflower-tint text-tb-ink hover:brightness-95"
            : "border-transparent bg-tb-cloud text-tb-ink hover:bg-tb-cloud-floor",
        ].join(" ")}
      >
        <svg aria-hidden="true" viewBox="0 0 20 20" className="size-4" fill="none">
          <path d="M3 8v4h3l4 3.5v-11L6 8H3Z" fill="currentColor" />
          {muted ? (
            <path d="m13 7.5 5 5m0-5-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          ) : (
            <path
              d="M13.2 7.2a4 4 0 0 1 0 5.6M15.4 5a7 7 0 0 1 0 10"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          )}
        </svg>
        Mute
        {hint ? (
          <span
            aria-hidden="true"
            className="absolute -top-1 -right-1 size-2.5 rounded-full bg-tb-sunflower ring-2 ring-white"
            data-testid="sound-warning"
          />
        ) : null}
      </button>
      {hint ? (
        <span id={hintId} className="sr-only" data-testid="sound-hint">
          {hint}
        </span>
      ) : null}
    </div>
  );
}
