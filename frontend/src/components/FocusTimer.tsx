"use client";

/**
 * Focus Mode timer (PRD FR-11, AC-4).
 *
 * - Presets: 25m Pomodoro, 5m break, plus 15s and 1m for live demos.
 * - Start, pause and reset. While a sprint runs, REVA rests with `focused`
 *   eyes (chat replies still play, then REVA goes back to focusing).
 * - The sprint is logged with `POST /v1/focus/start`. At zero REVA plays a
 *   celebration and the sprint is completed with `POST /v1/focus/complete`
 *   (with the student's local day), which updates the `completed_focus_sprints`
 *   memory and returns what it earned: coins, today's minutes toward the
 *   60-minute goal, and any streak milestone or comeback bonus. Those show in
 *   a reward card, the wallet and streak reload at once, and a goal, milestone
 *   or comeback gets REVA's own reaction and confetti. Reset cancels it.
 * - Sprint goal check-in: if the sprint had a topic, REVA asks "Did you finish
 *   it?" and saves the answer with `POST /v1/focus/checkin` (a
 *   `last_completed_goal` or `weak_topic` memory). If still working on it, the
 *   student can ask REVA for help in Chat with Study Mode on.
 * - Focus -> Break -> Focus: after a sprint, one click starts a 5-minute break
 *   (not logged as a sprint, and Simon Says stays playable), and when it ends
 *   one click starts the next sprint.
 * - Optional ambient brown noise plays only while a focus sprint is running.
 * - The countdown is computed from a deadline, not by counting ticks, so it
 *   stays accurate when the browser throttles timers in a background tab.
 * - If the backend is down the timer still runs; the sprint just isn't saved.
 */

import { useCallback, useEffect, useEffectEvent, useId, useRef, useState, useSyncExternalStore } from "react";

import { useOpenWorkspaceTab } from "@/components/layout/workspaceNav";
import { celebrationHeadline, FocusRewardCard, isStreakEvent, storeGoalNudge } from "@/components/FocusReward";
import { useRevaSession, useRevaStore, useRevaStreaks } from "@/components/RevaSession";
import { checkinFocus, completeFocus, startFocus } from "@/lib/api";
import type { RobotPose } from "@/lib/keyframePlayer";
import { FOCUS_COMPLETE_BEHAVIOR } from "@/lib/sampleBehaviors";
import { soundSynth } from "@/lib/soundSynth";
import { localDay } from "@/lib/useStreaks";
import type { FocusRewardSummary } from "@/types/reva";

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
/** Length of the break offered after a sprint. */
export const BREAK_SECONDS = 5 * 60;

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
/** A focus sprint, or the break between two sprints. */
type Mode = "focus" | "break";

/** The sprint goal check-in shown after a sprint that had a topic. */
interface Checkin {
  topic: string;
  /** The finished sprint's `focus_id` (or `null` if it wasn't saved). */
  focusId: Promise<string | null> | null;
  status: "ask" | "saving" | "done";
  /** Set once answered. */
  achieved?: boolean;
  error?: string;
}

/** What "Ask REVA for help" sends to Chat. */
export function helpRequestFor(topic: string): string {
  return `I'm stuck on ${topic}. Can you help me understand it step by step?`;
}

interface Notice {
  tone: "info" | "success" | "warning";
  text: string;
}

/** What the last completed sprint earned, shown until the next sprint or Reset. */
interface Reward {
  summary: FocusRewardSummary;
  storeNudge: string | null;
}

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400";
const BUTTON =
  "rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

export interface FocusTimerProps {
  /** Why starting is not possible right now (e.g. a Simon Says game is on). */
  blockedReason?: string | null;
  /** Called with `true` while a focus sprint (not a break) is running or paused. */
  onActiveChange?: (active: boolean) => void;
  /** Shown during a break as a shortcut to Simon Says, when provided. */
  onPlaySimon?: () => void;
  /**
   * Fill in the topic and pick the 25-minute preset, e.g. from Today's
   * "Start a 25-minute sprint". Applied once per `nonce`, and only while no
   * timer is running, so it never interrupts a sprint.
   */
  initialTopic?: { text: string; nonce: number } | null;
}

const SERVER_AUDIO_SNAPSHOT = { muted: false, status: "locked" } as const;

export function FocusTimer({
  blockedReason = null,
  onActiveChange,
  onPlaySimon,
  initialTopic = null,
}: FocusTimerProps) {
  const {
    sessionId,
    busy,
    playBehavior,
    stopBehavior,
    setRestingPose,
    notifyMemoryChanged,
    sendMessage,
    setStudyMode,
  } = useRevaSession();
  const { catalog, ownedItems, refreshStoreState } = useRevaStore();
  const { applyReward } = useRevaStreaks();
  const openTab = useOpenWorkspaceTab();
  const topicId = useId();
  const blockedId = useId();
  const ambientHintId = useId();
  const audio = useSyncExternalStore(soundSynth.subscribe, soundSynth.getSnapshot, () => SERVER_AUDIO_SNAPSHOT);

  const [presetId, setPresetId] = useState<FocusPresetId>("25m");
  const [phase, setPhase] = useState<Phase>("idle");
  const [remainingMs, setRemainingMs] = useState<number>(FOCUS_PRESETS[0].seconds * 1000);
  const [topic, setTopic] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [mode, setMode] = useState<Mode>("focus");
  const [checkin, setCheckin] = useState<Checkin | null>(null);
  const [ambientOn, setAmbientOn] = useState(false);
  const [reward, setReward] = useState<Reward | null>(null);
  const [appliedPrefill, setAppliedPrefill] = useState<number | null>(null);

  const preset = FOCUS_PRESETS.find((p) => p.id === presetId) ?? FOCUS_PRESETS[0];
  const focusMs = preset.seconds * 1000;
  const durationMs = mode === "break" ? BREAK_SECONDS * 1000 : focusMs;
  /** A countdown (sprint or break) is running or paused. */
  const timerActive = phase === "running" || phase === "paused";
  /** A focus sprint is running or paused (a break doesn't count). */
  const active = timerActive && mode === "focus";

  // Prefill from Today (adjusting state during render, once per nonce).
  // A request that arrives mid-sprint is dropped, not saved for later: it
  // would otherwise overwrite the topic once the sprint ends.
  if (initialTopic && initialTopic.nonce !== appliedPrefill && timerActive) {
    setAppliedPrefill(initialTopic.nonce);
  } else if (initialTopic && initialTopic.nonce !== appliedPrefill) {
    setAppliedPrefill(initialTopic.nonce);
    setTopic(initialTopic.text.slice(0, FOCUS_TOPIC_MAX_LENGTH));
    if (mode === "focus") {
      setPresetId("25m");
      setRemainingMs((FOCUS_PRESETS.find((p) => p.id === "25m") ?? FOCUS_PRESETS[0]).seconds * 1000);
    }
  }

  /** When the running sprint ends, in `Date.now()` time. */
  const endsAtRef = useRef(0);
  /** Resolves to the server's `focus_id`, or `null` if the sprint isn't saved. */
  const focusIdRef = useRef<Promise<string | null> | null>(null);
  /** Bumped per sprint so late responses from an old sprint are ignored. */
  const sprintRef = useRef(0);
  const activeRef = useRef(false);
  /** The topic the running sprint started with (the input stays editable later). */
  const sprintTopicRef = useRef("");
  /** Bumped whenever the check-in is cleared, so a late save can't bring it back. */
  const checkinTokenRef = useRef(0);
  /** Read after awaits: a break started meanwhile owns the status line. */
  const modeRef = useRef<Mode>("focus");
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  const clearCheckin = useCallback(() => {
    checkinTokenRef.current += 1;
    setCheckin(null);
  }, []);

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

  // Ambient noise only while a focus sprint runs: pausing, resetting, finishing,
  // a break and unmounting all stop it (the synth also respects Mute).
  useEffect(() => {
    if (!ambientOn || mode !== "focus" || phase !== "running") return;
    soundSynth.startAmbient("brown_noise");
    return () => soundSynth.stopAmbient();
  }, [ambientOn, mode, phase]);

  const finish = useEffectEvent(async () => {
    setPhase("done");
    setRemainingMs(0);
    if (mode === "break") {
      setNotice({ tone: "success", text: "Break's up — ready for round 2?" });
      return;
    }

    const sprint = sprintRef.current;
    setRestingPose(null);
    playBehavior(FOCUS_COMPLETE_BEHAVIOR);
    setNotice({ tone: "success", text: "Sprint complete! Saving it to REVA's memory…" });
    const sprintTopic = sprintTopicRef.current;
    if (sprintTopic) setCheckin({ topic: sprintTopic, focusId: focusIdRef.current, status: "ask" });

    // Once a break has started, its message stays on the status line.
    const report = (next: Notice) => {
      if (modeRef.current !== "break") setNotice(next);
    };
    const focusId = await focusIdRef.current;
    if (sprint !== sprintRef.current) return;
    if (!focusId) {
      report({ tone: "warning", text: "Sprint complete! REVA couldn't reach the backend, so it wasn't saved." });
      return;
    }
    try {
      const result = await completeFocus({
        session_id: sessionId,
        focus_id: focusId,
        completed: true,
        ...localDay(),
      });
      const summary = result.reward_summary ?? null;
      // The coins are banked whatever the timer does next, so always reload them.
      if (summary) {
        applyReward(summary);
        void refreshStoreState();
      }
      if (sprint !== sprintRef.current) return;
      const total = result.completed_sprints_total;
      // The reward card isn't a live region, so a celebration is announced here.
      const sprints =
        (summary && celebrationHeadline(summary)) ?? `That's ${total} focus sprint${total === 1 ? "" : "s"} so far.`;
      if (summary) {
        setReward({ summary, storeNudge: storeGoalNudge(catalog, ownedItems, summary.total_coins) });
        if (summary.reaction && isStreakEvent(summary)) playBehavior(summary.reaction.behavior);
      }
      report({
        tone: "success",
        text:
          summary && summary.coins_earned > 0
            ? `Sprint complete! +${summary.coins_earned} coin${summary.coins_earned === 1 ? "" : "s"}. ${sprints}`
            : `Sprint complete! ${sprints}`,
      });
      notifyMemoryChanged();
    } catch {
      if (sprint !== sprintRef.current) return;
      report({ tone: "warning", text: "Sprint complete! REVA couldn't save it this time." });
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
    if (timerActive) return;
    const next = FOCUS_PRESETS.find((p) => p.id === id) ?? FOCUS_PRESETS[0];
    setPresetId(next.id);
    setRemainingMs(next.seconds * 1000);
    setMode("focus");
    clearCheckin();
    setReward(null);
    if (phase === "done") setPhase("idle");
  }

  function start() {
    if (timerActive || blockedReason) return;
    const sprint = ++sprintRef.current;
    // Always a focus sprint, also when called from a finished break.
    setMode("focus");
    clearCheckin();
    setReward(null);
    endsAtRef.current = Date.now() + focusMs;
    setRemainingMs(focusMs);
    setPhase("running");
    stopBehavior();
    setRestingPose(FOCUSED_POSE);
    setNotice({ tone: "info", text: `Focus sprint started: ${describeDuration(preset.seconds)}. REVA is focusing with you.` });

    const trimmedTopic = topic.trim();
    sprintTopicRef.current = trimmedTopic;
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
    // A break never set the robot's pose (Simon Says may be using it), so leave it alone.
    if (mode === "focus") setRestingPose(null);
    setNotice({ tone: "info", text: "Paused. Resume when you're ready." });
  }

  function resume() {
    if (phase !== "paused") return;
    endsAtRef.current = Date.now() + remainingMs;
    setPhase("running");
    if (mode === "break") {
      setNotice({ tone: "info", text: "Back to your break." });
      return;
    }
    setRestingPose(FOCUSED_POSE);
    setNotice({ tone: "info", text: "Back to focusing." });
  }

  /** After a sprint: a 5-minute break. It isn't logged as a focus sprint. */
  function startBreak() {
    if (phase !== "done" || mode !== "focus") return;
    const breakMs = BREAK_SECONDS * 1000;
    setMode("break");
    endsAtRef.current = Date.now() + breakMs;
    setRemainingMs(breakMs);
    setPhase("running");
    setNotice({
      tone: "info",
      text: `Break time: ${describeDuration(BREAK_SECONDS)}. Stretch, grab some water, or play Simon Says with REVA.`,
    });
  }

  async function answerCheckin(achieved: boolean) {
    if (!checkin || checkin.status === "saving") return;
    // Start clean: a failed earlier attempt's error must not outlive the retry.
    const current: Checkin = { ...checkin, error: undefined };
    const token = checkinTokenRef.current;
    const stale = () => token !== checkinTokenRef.current;
    setCheckin({ ...current, status: "saving" });

    const focusId = await current.focusId;
    if (stale()) return;
    if (!focusId) {
      setCheckin({
        ...current,
        status: "done",
        achieved,
        error: "REVA couldn't reach the backend, so this check-in wasn't saved.",
      });
      return;
    }
    try {
      await checkinFocus({ session_id: sessionId, focus_id: focusId, topic: current.topic, achieved });
      // Saved either way, so the Memory Dashboard should refresh.
      notifyMemoryChanged();
      if (stale()) return;
      setCheckin({ ...current, status: "done", achieved });
    } catch {
      if (stale()) return;
      // Let the student try again.
      setCheckin({ ...current, status: "ask", error: "Couldn't save your check-in. Please try again." });
    }
  }

  /** Open Chat in Study Mode and ask REVA for help with the sprint's topic. */
  function askForHelp(topicText: string) {
    // Only one chat turn runs at a time; say so here rather than switching to
    // Chat and silently dropping the question.
    if (busy !== null) {
      setNotice({ tone: "info", text: "REVA is still answering in Chat. Try again in a moment." });
      return;
    }
    setStudyMode(true);
    openTab?.("chat");
    void sendMessage(helpRequestFor(topicText), { studyMode: true });
  }

  function reset() {
    if (mode === "break") {
      // A break has nothing on the server to cancel.
      setMode("focus");
      setPhase("idle");
      setRemainingMs(focusMs);
      clearCheckin();
      setReward(null);
      setNotice(timerActive ? { tone: "info", text: "Break ended." } : null);
      return;
    }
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
    setRemainingMs(focusMs);
    clearCheckin();
    setReward(null);
    setNotice(active ? { tone: "info", text: "Sprint cancelled." } : null);
  }

  const progress = durationMs > 0 ? 1 - remainingMs / durationMs : 0;
  const startBlocked = Boolean(blockedReason) && !timerActive;
  const breakOver = mode === "break" && phase === "done";
  const sprintOver = mode === "focus" && phase === "done";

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
              aria-disabled={timerActive || undefined}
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
          readOnly={timerActive}
          onChange={(event) => setTopic(event.target.value)}
          placeholder="e.g. Linear Algebra"
          data-testid="focus-topic"
          className={`rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 placeholder:text-slate-500 read-only:opacity-70 ${FOCUS_RING}`}
        />
      </div>

      <div className="flex flex-col items-center gap-2">
        {mode === "break" && (
          <p className="text-xs font-semibold uppercase tracking-wide text-emerald-300" data-testid="focus-mode-label">
            Break
          </p>
        )}
        <p
          role="timer"
          aria-label={mode === "break" ? "Break time left" : "Time left"}
          data-testid="focus-clock"
          className="font-mono text-5xl font-semibold tabular-nums text-slate-50"
        >
          {formatClock(remainingMs)}
        </p>
        <div aria-hidden="true" className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            className={`h-full rounded-full transition-[width] duration-300 ${mode === "break" ? "bg-emerald-400" : "bg-cyan-400"}`}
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
        ) : breakOver ? (
          <button
            type="button"
            onClick={start}
            aria-disabled={startBlocked || undefined}
            aria-describedby={startBlocked ? blockedId : undefined}
            data-testid="focus-next-sprint"
            className={`${BUTTON} border-cyan-400/50 bg-cyan-400/10 text-cyan-100 hover:bg-cyan-400/20 ${FOCUS_RING}`}
          >
            Start next focus sprint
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
        {sprintOver && (
          <button
            type="button"
            onClick={startBreak}
            data-testid="focus-break"
            className={`${BUTTON} border-emerald-400/50 bg-emerald-400/10 text-emerald-100 hover:bg-emerald-400/20 ${FOCUS_RING}`}
          >
            Take a 5m break with REVA
          </button>
        )}
        {mode === "break" && timerActive && onPlaySimon && (
          <button
            type="button"
            onClick={onPlaySimon}
            data-testid="focus-break-simon"
            className={`${BUTTON} border-fuchsia-400/50 bg-fuchsia-400/10 text-fuchsia-100 hover:bg-fuchsia-400/20 ${FOCUS_RING}`}
          >
            Play Simon Says
          </button>
        )}
        <button
          type="button"
          onClick={reset}
          aria-disabled={(phase === "idle" && mode === "focus") || undefined}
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

      <button
        type="button"
        aria-pressed={ambientOn}
        aria-describedby={ambientOn && audio.muted ? ambientHintId : undefined}
        onClick={() => setAmbientOn(!ambientOn)}
        title="Soft brown noise while a focus sprint runs"
        data-testid="focus-ambient"
        className={[
          "self-start rounded-full border px-3 py-1 text-xs font-medium transition-colors",
          FOCUS_RING,
          ambientOn
            ? "border-cyan-400/60 bg-cyan-400/15 text-cyan-100 hover:bg-cyan-400/25"
            : "border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700",
        ].join(" ")}
      >
        Ambient sound
      </button>
      {ambientOn && audio.muted && (
        <p id={ambientHintId} className="-mt-2 text-xs text-slate-400" data-testid="focus-ambient-muted">
          Sound is muted. Unmute to hear the ambient noise.
        </p>
      )}

      {reward && <FocusRewardCard reward={reward.summary} storeNudge={reward.storeNudge} />}

      {checkin && (
        <div
          role="group"
          aria-label="Sprint goal check-in"
          data-testid="focus-checkin"
          className="flex flex-col gap-2 rounded-xl border border-slate-700 bg-slate-950/60 p-3"
        >
          {checkin.status === "done" ? (
            <p className="text-sm text-slate-200" data-testid="focus-checkin-result">
              {checkin.achieved
                ? `Nice work on ${checkin.topic}! REVA will remember that.`
                : `No worries. REVA will help you review ${checkin.topic} next time.`}
            </p>
          ) : (
            <>
              <p className="text-sm font-medium text-slate-100">Did you finish {checkin.topic}?</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void answerCheckin(true)}
                  aria-disabled={checkin.status === "saving" || undefined}
                  data-testid="focus-checkin-yes"
                  className={`${BUTTON} border-emerald-400/50 bg-emerald-400/10 text-emerald-100 hover:bg-emerald-400/20 ${FOCUS_RING}`}
                >
                  Yes, nailed it!
                </button>
                <button
                  type="button"
                  onClick={() => void answerCheckin(false)}
                  aria-disabled={checkin.status === "saving" || undefined}
                  data-testid="focus-checkin-no"
                  className={`${BUTTON} border-amber-400/50 bg-amber-400/10 text-amber-100 hover:bg-amber-400/20 ${FOCUS_RING}`}
                >
                  Still working on it
                </button>
              </div>
            </>
          )}
          {checkin.error && (
            <p className="text-xs text-amber-200" data-testid="focus-checkin-error">
              {checkin.error}
            </p>
          )}
          {checkin.status === "done" && checkin.achieved === false && (
            <button
              type="button"
              onClick={() => askForHelp(checkin.topic)}
              data-testid="focus-ask-help"
              className={`${BUTTON} self-start border-violet-400/50 bg-violet-400/10 text-violet-100 hover:bg-violet-400/20 ${FOCUS_RING}`}
            >
              Ask REVA for help
            </button>
          )}
        </div>
      )}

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
