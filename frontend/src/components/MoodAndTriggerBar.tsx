"use client";

/**
 * Bar under the robot: mood pills (PRD FR-13), Surprise Me (FR-14), voice
 * replies (FR-16) and the always-available Mute toggle (FR-04).
 *
 * Every control is a native button, so it works from the keyboard. Mood pills
 * are toggle buttons: pressing the selected one again clears the mood.
 */

import { useId } from "react";

import { MuteToggle } from "@/components/MuteToggle";
import { MOODS, useRevaRobot, useRevaSession } from "@/components/RevaSession";

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";

export function MoodAndTriggerBar() {
  const { mood, setMood, busy, surprise, speech, voiceReplies, setVoiceReplies } = useRevaSession();
  const { pose } = useRevaRobot();
  const moodLabelId = useId();
  const voiceHintId = useId();

  const voiceUnsupported = !speech.synthesisSupported;
  const voiceHint = voiceUnsupported ? "Voice replies aren't supported in this browser." : undefined;

  return (
    <div
      data-testid="mood-audio-bar"
      role="group"
      aria-label="Mood, surprise and audio controls"
      className="flex flex-col gap-3 rounded-xl border border-transparent bg-tb-cloud px-4 py-3"
    >
      <div className="flex flex-wrap items-center gap-2" role="group" aria-labelledby={moodLabelId}>
        <span id={moodLabelId} className="mr-1 text-xs uppercase tracking-wide text-tb-muted">
          Your mood
        </span>
        {MOODS.map(({ value, label }) => {
          const selected = mood === value;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={selected}
              onClick={() => setMood(selected ? null : value)}
              data-testid={`mood-${value}`}
              className={[
                "rounded-full border px-3 py-1 text-sm transition-colors",
                FOCUS_RING,
                selected
                  ? "border-transparent bg-tb-cobalt-tint text-tb-ink"
                  : "border-transparent bg-tb-cloud text-tb-muted hover:border-transparent hover:text-tb-ink",
              ].join(" ")}
            >
              {label}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-wide text-tb-muted">Expression</p>
          <p className="text-sm capitalize text-tb-ink" data-testid="expression-label">
            {pose.eyes}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* aria-disabled, not disabled: disabling the focused button would drop focus to <body>. */}
          <button
            type="button"
            onClick={() => {
              if (busy === null) void surprise();
            }}
            aria-disabled={busy !== null || undefined}
            aria-busy={busy === "surprise"}
            data-testid="surprise-me"
            className={[
              "rounded-lg border border-transparent bg-tb-tomato-tint px-3 py-1.5 text-sm font-medium text-tb-ink transition-colors",
              "hover:brightness-95 aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
              FOCUS_RING,
            ].join(" ")}
          >
            {busy === "surprise" ? "Surprising…" : "Surprise me"}
          </button>

          {/* aria-disabled (not disabled) keeps the button focusable so its hint can be read. */}
          <button
            type="button"
            aria-pressed={voiceReplies && !voiceUnsupported}
            aria-disabled={voiceUnsupported || undefined}
            aria-describedby={voiceHint ? voiceHintId : undefined}
            title={voiceHint ?? "Read REVA's replies aloud"}
            onClick={() => {
              if (!voiceUnsupported) setVoiceReplies(!voiceReplies);
            }}
            data-testid="voice-replies"
            className={[
              "rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors",
              FOCUS_RING,
              voiceUnsupported
                ? "cursor-not-allowed border-transparent bg-tb-cloud text-tb-muted"
                : voiceReplies
                  ? "border-transparent bg-tb-mint-tint text-tb-ink hover:brightness-95"
                  : "border-transparent bg-tb-cloud text-tb-ink hover:bg-tb-cloud-floor",
            ].join(" ")}
          >
            Voice
          </button>
          {voiceHint && (
            <span id={voiceHintId} className="sr-only">
              {voiceHint}
            </span>
          )}

          <MuteToggle />
        </div>
      </div>
    </div>
  );
}
