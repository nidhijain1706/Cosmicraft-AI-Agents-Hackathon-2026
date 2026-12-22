"use client";

/**
 * The Study card's Break window: pick 2, 5, 10 or 15 minutes, watch the
 * countdown, and when time is up the break-over song (Gangnam Style) plays in
 * YouTube's embedded player while REVA does the horse-riding dance.
 *
 * The lengths and the song come from GET /v1/breaks/config, with the same
 * defaults built in so a break still works when the server is away.
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";

import { getBreakConfig } from "@/lib/api";
import {
  loadYouTubeApi,
  YT_ENDED,
  YT_PAUSED,
  YT_PLAYING,
  type YouTubePlayer,
} from "@/lib/youtube";
import type { BreakConfigResponse } from "@/types/reva";

export const DEFAULT_BREAK_CONFIG: BreakConfigResponse = {
  durations_minutes: [2, 5, 10, 15],
  song: { title: "Gangnam Style", artist: "PSY", youtube_id: "9bZkp7q19f0", start_seconds: 69 },
};

/** If the song has not started this long after the player is ready, offer a Play button. */
const AUTOPLAY_GRACE_MS = 4000;

type Phase = { kind: "pick" } | { kind: "running"; endsAt: number; minutes: number } | { kind: "done" };
/** The song, once time is up. REVA dances unless it is paused, over or stopped. */
type Music = "loading" | "playing" | "blocked" | "paused" | "ended" | "stopped" | "failed";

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
  /** REVA should dance while this is true. */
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

  // A break that started by itself still needs the player ready for the end.
  const startedByItself = useRef(phase.kind === "running");
  useEffect(() => {
    if (startedByItself.current) loadYouTubeApi().catch(() => {});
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

  const dancing = phase.kind === "done" && music !== "paused" && music !== "ended" && music !== "stopped";
  useEffect(() => {
    onDancingChange(dancing);
  }, [dancing, onDancingChange]);
  useEffect(() => () => onDancingChange(false), [onDancingChange]);

  // A click handler: picking a length starts the clock.
  const start = useCallback((minutes: number) => {
    // Start fetching YouTube's player now, inside the click, so it is ready at the end.
    loadYouTubeApi().catch(() => {});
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
          <p className="mb-3 text-[15px] text-tb-muted">How long? REVA has a dance ready for when it&apos;s over.</p>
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
        {phase.kind === "done" ? `Break's over! ${config.song.title} is playing and REVA is dancing.` : ""}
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
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<YouTubePlayer | null>(null);
  const playing = useRef(false);

  const markPlaying = useCallback(
    (state: number) => {
      if (state === YT_PLAYING) {
        playing.current = true;
        onMusic("playing");
      } else if (state === YT_PAUSED) onMusic("paused");
      else if (state === YT_ENDED) onMusic("ended");
    },
    [onMusic],
  );

  useEffect(() => {
    let cancelled = false;
    let grace: number | undefined;
    const mount = document.createElement("div");
    host.current?.appendChild(mount);
    loadYouTubeApi()
      .then((YT) => {
        if (cancelled) return;
        player.current = new YT.Player(mount, {
          videoId: song.youtube_id,
          width: 320,
          height: 200,
          // Start the song at the chosen point (1:09 for Gangnam Style).
          playerVars: { autoplay: 1, playsinline: 1, rel: 0, start: Math.max(0, Math.floor(song.start_seconds || 0)) },
          events: {
            onReady: (event) => {
              event.target.playVideo();
              // Browsers may refuse to start sound without a click: offer one.
              grace = window.setTimeout(() => {
                if (!playing.current) onMusic("blocked");
              }, AUTOPLAY_GRACE_MS);
            },
            onStateChange: (event) => markPlaying(event.data),
            onAutoplayBlocked: () => onMusic("blocked"),
            onError: () => onMusic("failed"),
          },
        });
      })
      .catch(() => {
        if (!cancelled) onMusic("failed");
      });
    return () => {
      cancelled = true;
      window.clearTimeout(grace);
      player.current?.destroy();
      player.current = null;
      mount.remove();
    };
  }, [song.youtube_id, song.start_seconds, markPlaying, onMusic]);

  const stopped = music === "stopped";
  return (
    <div>
      <p className="mb-3 text-[15px] text-tb-muted">
        Time&apos;s up! {song.title}
        {song.artist ? ` by ${song.artist}` : ""}, and REVA&apos;s doing the hook step.
      </p>
      <div
        ref={host}
        data-testid="break-player"
        className="mb-3 grid h-[200px] w-full place-items-center overflow-hidden rounded-2xl bg-tb-ink [&_iframe]:size-full"
      />
      {music === "failed" && (
        <p className="mb-3 text-[13px] font-medium text-tb-ink" data-testid="break-song-error">
          Couldn&apos;t load the song. Check the internet connection.
        </p>
      )}
      <div className="flex gap-2">
        {music === "blocked" ? (
          <button
            type="button"
            data-autofocus=""
            onClick={() => player.current?.playVideo()}
            data-testid="break-play"
            className={`flex-1 rounded-full bg-tb-cobalt py-2.5 text-[15px] font-medium text-white ${FOCUS_RING}`}
          >
            Play {song.title}
          </button>
        ) : (
          <button
            type="button"
            data-autofocus=""
            disabled={stopped || music === "failed"}
            onClick={() => {
              player.current?.stopVideo();
              onMusic("stopped");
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
