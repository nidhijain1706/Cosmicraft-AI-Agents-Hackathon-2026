"use client";

/**
 * The Study card's Break window: pick 2, 5, 10 or 15 minutes, watch the
 * countdown, and when time is up the break tune plays on a loop while REBOT
 * does the horse-riding dance.
 *
 * The lengths and the tune come from GET /v1/breaks/config, with the same
 * defaults built in so a break still works when the server is away. The tune
 * itself is a file on this site (public/audio/break-tune.m4a).
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";

import { getBreakConfig } from "@/lib/api";
import type { BreakConfigResponse } from "@/types/rebot";

export const DEFAULT_BREAK_CONFIG: BreakConfigResponse = {
  durations_minutes: [2, 5, 10, 15],
  song: { title: "Break tune", artist: "", audio_url: "/audio/break-tune.m4a" },
};

type Phase = { kind: "pick" } | { kind: "running"; endsAt: number; minutes: number } | { kind: "done" };
/** The tune, once time is up. It loops, so REBOT dances unless it is paused or stopped. */
type Music = "loading" | "playing" | "blocked" | "paused" | "stopped" | "failed";

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export function BreakWindow({
  onClose,
  onDancingChange,
  startMinutes,
}: {
  /** Ends the break (stops the timer and the music) and closes the window. */
  onClose: () => void;
  /** REBOT should dance while this is true. */
  onDancingChange: (dancing: boolean) => void;
  /**
   * Start this many minutes at once instead of asking (a Focus Cam check-in's
   * "Short rest" or "Just a break"). Read once, when the window opens.
   */
  startMinutes?: number;
}) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const [config, setConfig] = useState<BreakConfigResponse>(DEFAULT_BREAK_CONFIG);
  const [now, setNow] = useState(() => Date.now());
  const [phase, setPhase] = useState<Phase>(() =>
    startMinutes && startMinutes > 0
      ? { kind: "running", endsAt: Date.now() + startMinutes * 60_000, minutes: startMinutes }
      : { kind: "pick" },
  );
  const [music, setMusic] = useState<Music>("loading");

  // Lengths and song from the server; the built-in defaults stand in until then.
  useEffect(() => {
    const controller = new AbortController();
    getBreakConfig(controller.signal)
      .then((next) => {
        if (next.durations_minutes.length) setConfig(next);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  // Focus the window when it opens, so the keyboard lands on the choices.
  useEffect(() => {
    box.current?.querySelector<HTMLElement>("button[data-autofocus]")?.focus();
  }, [phase.kind]);

  // The countdown. Date-based, so a throttled background tab stays right.
  useEffect(() => {
    if (phase.kind !== "running") return;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      if (t >= phase.endsAt) {
        setMusic("loading");
        setPhase({ kind: "done" });
      }
    };
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [phase]);

  const dancing = phase.kind === "done" && music !== "paused" && music !== "stopped";
  useEffect(() => {
    onDancingChange(dancing);
  }, [dancing, onDancingChange]);
  useEffect(() => () => onDancingChange(false), [onDancingChange]);

  // A click handler: picking a length starts the clock.
  const start = useCallback((minutes: number) => {
    const t = Date.now();
    setNow(t);
    setPhase({ kind: "running", endsAt: t + minutes * 60_000, minutes });
  }, []);

  return (
    <div
      ref={box}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      data-testid="break-window"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
      className="fixed right-6 bottom-6 z-40 w-[360px] max-w-[calc(100vw-2rem)] rounded-[24px] bg-white p-5 shadow-[0_18px_48px_rgba(18,26,51,0.22)]"
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 id={titleId} className="text-lg font-semibold text-tb-ink">
          {phase.kind === "done" ? "Break's over!" : "Take a break"}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={phase.kind === "pick" ? "Close" : "End break"}
          data-testid="break-close"
          className={`grid size-8 place-items-center rounded-full text-tb-muted hover:bg-tb-cloud ${FOCUS_RING}`}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      {phase.kind === "pick" && (
        <>
          <p className="mb-3 text-[15px] text-tb-muted">How long? REBOT has a dance ready for when it&apos;s over.</p>
          <div className="grid grid-cols-4 gap-2" role="group" aria-label="Break length">
            {config.durations_minutes.map((minutes, index) => (
              <button
                key={minutes}
                type="button"
                onClick={() => start(minutes)}
                data-autofocus={index === 0 ? "" : undefined}
                data-testid={`break-${minutes}`}
                className={`rounded-2xl bg-tb-mint-tint py-3 text-tb-ink hover:bg-tb-mint/40 ${FOCUS_RING}`}
              >
                <span className="block text-xl font-semibold">{minutes}</span>
                <span className="block text-xs text-tb-muted">min</span>
              </button>
            ))}
          </div>
        </>
      )}

      {phase.kind === "running" && (
        <>
          <p
            role="timer"
            aria-label={`${formatCountdown(phase.endsAt - now)} left of your ${phase.minutes}-minute break`}
            data-testid="break-countdown"
            className="py-2 text-center text-5xl font-semibold tabular-nums text-tb-ink"
          >
            {formatCountdown(phase.endsAt - now)}
          </p>
          <div className="mb-4 h-2 overflow-hidden rounded-full bg-tb-cloud" aria-hidden="true">
            <div
              className="h-full rounded-full bg-tb-mint transition-[width] duration-300"
              style={{ width: `${Math.min(100, ((phase.endsAt - now) / (phase.minutes * 60_000)) * 100)}%` }}
            />
          </div>
          <button
            type="button"
            data-autofocus=""
            onClick={() => {
              setMusic("loading");
              setPhase({ kind: "done" });
            }}
            data-testid="break-finish"
            className={`w-full rounded-full bg-tb-cloud py-2.5 text-[15px] font-medium text-tb-ink hover:bg-tb-cloud-floor ${FOCUS_RING}`}
          >
            End break now
          </button>
        </>
      )}

      {phase.kind === "done" && (
        <BreakSong
          song={config.song}
          music={music}
          onMusic={setMusic}
          onBackToStudy={onClose}
        />
      )}
      <p role="status" className="sr-only">
        {phase.kind !== "done" ? "" : dancing ? "Break's over! The music is on and REBOT is dancing." : "Break's over!"}
      </p>
    </div>
  );
}

function BreakSong({
  song,
  music,
  onMusic,
  onBackToStudy,
}: {
  song: BreakConfigResponse["song"];
  music: Music;
  onMusic: (music: Music) => void;
  onBackToStudy: () => void;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  /** True once Stop is pressed, so the pause that follows isn't taken for a plain pause. */
  const stopping = useRef(false);

  const play = useCallback(() => {
    const el = audio.current;
    if (!el) return;
    stopping.current = false;
    el.play().then(
      () => onMusic("playing"),
      // Browsers may refuse to start sound without a click: offer one.
      (error: unknown) => onMusic(error instanceof DOMException && error.name === "NotAllowedError" ? "blocked" : "failed"),
    );
  }, [onMusic]);

  // Start the tune as soon as the window says time's up; stop it when the window goes.
  useEffect(() => {
    const el = audio.current;
    play();
    return () => el?.pause();
  }, [song.audio_url, play]);

  const stopped = music === "stopped";
  return (
    <div>
      <p className="mb-3 text-[15px] text-tb-muted">
        {music === "stopped" || music === "paused"
          ? "Time's up! Head back whenever you're ready."
          : "Time's up! The music's on and REBOT's doing the hook step."}
      </p>
      <div className="mb-3 flex items-center gap-3 rounded-2xl bg-tb-cloud px-4 py-3">
        <span
          aria-hidden="true"
          className={`grid size-9 shrink-0 place-items-center rounded-full bg-tb-cobalt text-white ${music === "playing" ? "motion-safe:animate-pulse" : ""}`}
        >
          <svg viewBox="0 0 24 24" className="size-4" fill="currentColor">
            <path d="M9 18.5a2.5 2.5 0 1 1-1.5-2.3V5.6l11-2.1v12.9a2.5 2.5 0 1 1-1.5-2.3V7.4l-8 1.5z" />
          </svg>
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-medium text-tb-ink" data-testid="break-song-title">
            {song.title}
          </span>
          <span className="block text-[13px] text-tb-muted">
            {song.artist ? `${song.artist} · ` : ""}
            {music === "playing" ? "Playing on repeat" : stopped ? "Stopped" : music === "paused" ? "Paused" : "\u00a0"}
          </span>
        </span>
        <audio
          ref={audio}
          src={song.audio_url}
          loop
          preload="auto"
          data-testid="break-player"
          onPlaying={() => onMusic("playing")}
          onPause={() => {
            if (!stopping.current) onMusic("paused");
          }}
          onError={() => onMusic("failed")}
        />
      </div>
      {music === "failed" && (
        <p className="mb-3 text-[13px] font-medium text-tb-ink" data-testid="break-song-error">
          Couldn&apos;t play the music, but REBOT&apos;s dancing anyway.
        </p>
      )}
      <div className="flex gap-2">
        {music === "blocked" || music === "paused" ? (
          <button
            type="button"
            data-autofocus=""
            onClick={play}
            data-testid="break-play"
            className={`flex-1 rounded-full bg-tb-cobalt py-2.5 text-[15px] font-medium text-white ${FOCUS_RING}`}
          >
            Play the music
          </button>
        ) : (
          <button
            type="button"
            data-autofocus=""
            disabled={stopped || music === "failed"}
            onClick={() => {
              stopping.current = true;
              onMusic("stopped");
              const el = audio.current;
              if (el) {
                el.pause();
                el.currentTime = 0;
              }
            }}
            data-testid="break-stop"
            className={`flex-1 rounded-full bg-tb-cloud py-2.5 text-[15px] font-medium text-tb-ink hover:bg-tb-cloud-floor disabled:opacity-50 ${FOCUS_RING}`}
          >
            Stop the music
          </button>
        )}
        <button
          type="button"
          onClick={onBackToStudy}
          data-testid="break-back"
          className={`flex-1 rounded-full bg-tb-cobalt py-2.5 text-[15px] font-medium text-white ${FOCUS_RING}`}
        >
          Back to studying
        </button>
      </div>
    </div>
  );
}
