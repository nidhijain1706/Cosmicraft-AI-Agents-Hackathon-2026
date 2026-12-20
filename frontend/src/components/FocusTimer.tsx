"use client";

/**
 * Focus Mode timer (PRD FR-11, AC-4).
 *
 * - Presets: 25m Pomodoro, 5m break, plus 15s and 1m for live demos.
 * - Start, pause and reset. While a sprint runs, REVA rests with `focused`
 *   eyes (chat replies still play, then REVA goes back to focusing).
 * - The sprint is logged with `POST /v1/focus/start`. At zero REVA plays a
 *   celebration and the sprint is completed with `POST /v1/focus/complete`,
 *   which updates the `completed_focus_sprints` memory. Reset cancels it.
 * - The countdown is computed from a deadline, not by counting ticks, so it
 *   stays accurate when the browser throttles timers in a background tab.
 * - If the backend is down the timer still runs; the sprint just isn't saved.
 */

import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { useRevaSession } from "@/components/RevaSession";
import { completeFocus, startFocus } from "@/lib/api";
import type { RobotPose } from "@/lib/keyframePlayer";
import { FOCUS_COMPLETE_BEHAVIOR } from "@/lib/sampleBehaviors";

export const FOCUS_PRESETS = [
  { id: "25m", label: "25m", seconds: 25 * 60, hint: "Pomodoro" },
  { id: "5m", label: "5m", seconds: 5 * 60, hint: "Break" },
  { id: "1m", label: "1m", seconds: 60, hint: "Demo" },
  { id: "15s", label: "15s", seconds: 15, hint: "Quick demo" },
] as const;
export type FocusPresetId = (typeof FOCUS_PRESETS)[number]["id"];

/** Matches the backend limit for `topic`. */
export const FOCUS_TOPIC_MAX_LENGTH = 120;
/** How often the display refreshes while running. */
export const FOCUS_TICK_MS = 250;

/** REVA's pose while a sprint runs. */
export const FOCUSED_POSE: RobotPose = Object.freeze({
  eyes: "focused",
  tiltDeg: 0,
  color: "#22D3EE",
  transitionMs: 600,
});

/** `mm:ss`, rounding up so the clock reads 00:00 only when time is up. */
export function formatClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function describeDuration(seconds: number): string {
  if (seconds < 60) return `${seconds} seconds`;
  const minutes = seconds / 60;
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

type Phase = "idle" | "running" | "paused" | "done";

interface Notice {
  tone: "info" | "success" | "warning";
  text: string;
}

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400";
const BUTTON =
  "rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

export interface FocusTimerProps {
  /** Why starting is not possible right now (e.g. a Simon Says game is on). */
  blockedReason?: string | null;
  /** Called with `true` while a sprint is running or paused. */
  onActiveChange?: (active: boolean) => void;
}

export function FocusTimer({ blockedReason = null, onActiveChange }: FocusTimerProps) {
  const { sessionId, playBehavior, stopBehavior, setRestingPose, notifyMemoryChanged } = useRevaSession();
  const topicId = useId();
  const blockedId = useId();

  const [presetId, setPresetId] = useState<FocusPresetId>("25m");
  const [phase, setPhase] = useState<Phase>("idle");
  const [remainingMs, setRemainingMs] = useState<number>(FOCUS_PRESETS[0].seconds * 1000);
  const [topic, setTopic] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);

  const preset = FOCUS_PRESETS.find((p) => p.id === presetId) ?? FOCUS_PRESETS[0];
  const durationMs = preset.seconds * 1000;
  const active = phase === "running" || phase === "paused";

  /** When the running sprint ends, in `Date.now()` time. */
  const endsAtRef = useRef(0);
  /** Resolves to the server's `focus_id`, or `null` if the sprint isn't saved. */
  const focusIdRef = useRef<Promise<string | null> | null>(null);
  /** Bumped per sprint so late responses from an old sprint are ignored. */
  const sprintRef = useRef(0);
  const activeRef = useRef(false);

  const reportActive = useEffectEvent((value: boolean) => onActiveChange?.(value));
  useEffect(() => {
    activeRef.current = active;
    reportActive(active);
  }, [active]);

  // Leaving mid-sprint: give the robot back its normal idle pose and cancel
  // the sprint on the server (best effort).
  useEffect(
    () => () => {
      if (!activeRef.current) return;
      setRestingPose(null);
      const pending = focusIdRef.current;
      focusIdRef.current = null;
      void pending
        ?.then((focusId) =>
          focusId ? completeFocus({ session_id: sessionId, focus_id: focusId, completed: false }) : null,
        )
        .catch(() => undefined);
    },
    [setRestingPose, sessionId],
  );

  const finish = useEffectEvent(async () => {
    const sprint = sprintRef.current;
    setPhase("done");
    setRemainingMs(0);
    setRestingPose(null);
    playBehavior(FOCUS_COMPLETE_BEHAVIOR);
    setNotice({ tone: "success", text: "Sprint complete! Saving it to REVA's memory…" });

    const focusId = await focusIdRef.current;
    if (sprint !== sprintRef.current) return;
    if (!focusId) {
      setNotice({ tone: "warning", text: "Sprint complete! REVA couldn't reach the backend, so it wasn't saved." });
      return;
    }
    try {
      const result = await completeFocus({ session_id: sessionId, focus_id: focusId, completed: true });
      if (sprint !== sprintRef.current) return;
      const total = result.completed_sprints_total;
      setNotice({
        tone: "success",
        text: `Sprint complete! That's ${total} focus sprint${total === 1 ? "" : "s"} so far.`,
      });
      notifyMemoryChanged();
    } catch {
      if (sprint !== sprintRef.current) return;
      setNotice({ tone: "warning", text: "Sprint complete! REVA couldn't save it this time." });
    }
  });

  // Tick from the deadline while running.
  useEffect(() => {
    if (phase !== "running") return;
    const tick = () => {
      const left = Math.max(0, endsAtRef.current - Date.now());
      setRemainingMs(left);
      if (left === 0) {
        clearInterval(handle);
        void finish();
      }
    };
    const handle = setInterval(tick, FOCUS_TICK_MS);
    return () => clearInterval(handle);
  }, [phase]);

  function choosePreset(id: FocusPresetId) {
    if (active) return;
    const next = FOCUS_PRESETS.find((p) => p.id === id) ?? FOCUS_PRESETS[0];
    setPresetId(next.id);
    setRemainingMs(next.seconds * 1000);
    if (phase === "done") setPhase("idle");
  }

  function start() {
    if (active || blockedReason) return;
    const sprint = ++sprintRef.current;
    endsAtRef.current = Date.now() + durationMs;
    setRemainingMs(durationMs);
    setPhase("running");
    stopBehavior();
    setRestingPose(FOCUSED_POSE);
    setNotice({ tone: "info", text: `Focus sprint started: ${describeDuration(preset.seconds)}. REVA is focusing with you.` });

    const trimmedTopic = topic.trim();
    focusIdRef.current = startFocus({
      session_id: sessionId,
      duration_sec: preset.seconds,
      topic: trimmedTopic || null,
    }).then(
      (response) => response.focus_id,
      () => {
        if (sprint === sprintRef.current) {
          setNotice({
            tone: "warning",
            text: "REVA can't reach the backend, so this sprint won't be saved. The timer still works.",
          });
        }
        return null;
      },
    );
  }

  function pause() {
    if (phase !== "running") return;
    setRemainingMs(Math.max(0, endsAtRef.current - Date.now()));
    setPhase("paused");
    setRestingPose(null);
    setNotice({ tone: "info", text: "Paused. Resume when you're ready." });
  }

  function resume() {
    if (phase !== "paused") return;
    endsAtRef.current = Date.now() + remainingMs;
    setPhase("running");
    setRestingPose(FOCUSED_POSE);
    setNotice({ tone: "info", text: "Back to focusing." });
  }

  function reset() {
    const pending = focusIdRef.current;
    if (active && pending) {
      // Cancel the sprint on the server; it isn't counted as completed.
      void pending
        .then((focusId) =>
          focusId ? completeFocus({ session_id: sessionId, focus_id: focusId, completed: false }) : null,
        )
        .catch(() => undefined);
    }
    // Invalidate the cancelled sprint's late responses. A finished sprint
    // keeps its number so its "saved" message and memory refresh still land.
    if (active) sprintRef.current += 1;
    focusIdRef.current = null;
    if (active) setRestingPose(null);
    setPhase("idle");
    setRemainingMs(durationMs);
    setNotice(active ? { tone: "info", text: "Sprint cancelled." } : null);
  }

  const progress = durationMs > 0 ? 1 - remainingMs / durationMs : 0;
  const startBlocked = Boolean(blockedReason) && !active;

  return (
    <section
      aria-labelledby="focus-timer-title"
      data-testid="focus-timer"
      className="flex flex-col gap-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-4"
    >
      <div>
        <h2 id="focus-timer-title" className="text-base font-semibold text-slate-100">
          Focus Mode
        </h2>
        <p className="text-sm text-slate-400">REVA holds focused eyes while you work and celebrates when you finish.</p>
      </div>

      <div role="group" aria-label="Timer length" className="flex flex-wrap gap-2">
        {FOCUS_PRESETS.map((p) => {
          const selected = p.id === presetId;
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={selected}
              aria-disabled={active || undefined}
              onClick={() => choosePreset(p.id)}
              data-testid={`focus-preset-${p.id}`}
              className={[
                "rounded-full border px-3 py-1 text-sm transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-60",
                FOCUS_RING,
                selected
                  ? "border-sky-400 bg-sky-400/20 text-sky-100"
                  : "border-slate-700 bg-slate-800 text-slate-300 hover:border-slate-500 hover:text-slate-100",
              ].join(" ")}
            >
              {p.label} <span className="text-xs text-slate-400">{p.hint}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor={topicId} className="text-xs uppercase tracking-wide text-slate-400">
          What are you focusing on? (optional)
        </label>
        <input
          id={topicId}
          type="text"
          value={topic}
          maxLength={FOCUS_TOPIC_MAX_LENGTH}
          readOnly={active}
          onChange={(event) => setTopic(event.target.value)}
          placeholder="e.g. Linear Algebra"
          data-testid="focus-topic"
          className={`rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 placeholder:text-slate-500 read-only:opacity-70 ${FOCUS_RING}`}
        />
      </div>

      <div className="flex flex-col items-center gap-2">
        <p
          role="timer"
          aria-label="Time left"
          data-testid="focus-clock"
          className="font-mono text-5xl font-semibold tabular-nums text-slate-50"
        >
          {formatClock(remainingMs)}
        </p>
        <div aria-hidden="true" className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            className="h-full rounded-full bg-cyan-400 transition-[width] duration-300"
            style={{ width: `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%` }}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {phase === "running" ? (
          <button
            type="button"
            onClick={pause}
            data-testid="focus-pause"
            className={`${BUTTON} border-amber-400/50 bg-amber-400/10 text-amber-100 hover:bg-amber-400/20 ${FOCUS_RING}`}
          >
            Pause
          </button>
        ) : phase === "paused" ? (
          <button
            type="button"
            onClick={resume}
            data-testid="focus-resume"
            className={`${BUTTON} border-cyan-400/50 bg-cyan-400/10 text-cyan-100 hover:bg-cyan-400/20 ${FOCUS_RING}`}
          >
            Resume
          </button>
        ) : (
          <button
            type="button"
            onClick={start}
            aria-disabled={startBlocked || undefined}
            aria-describedby={startBlocked ? blockedId : undefined}
            data-testid="focus-start"
            className={`${BUTTON} border-cyan-400/50 bg-cyan-400/10 text-cyan-100 hover:bg-cyan-400/20 ${FOCUS_RING}`}
          >
            {phase === "done" ? "Start another" : "Start"}
          </button>
        )}
        <button
          type="button"
          onClick={reset}
          aria-disabled={phase === "idle" || undefined}
          data-testid="focus-reset"
          className={`${BUTTON} border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 ${FOCUS_RING}`}
        >
          Reset
        </button>
        {startBlocked && (
          <span id={blockedId} className="text-xs text-slate-400">
            {blockedReason}
          </span>
        )}
      </div>

      <p
        role="status"
        data-testid="focus-status"
        className={[
          "min-h-5 text-sm",
          notice?.tone === "warning" ? "text-amber-200" : notice?.tone === "success" ? "text-emerald-200" : "text-slate-300",
        ].join(" ")}
      >
        {notice?.text ?? ""}
      </p>
    </section>
  );
}
