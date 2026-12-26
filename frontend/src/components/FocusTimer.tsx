"use client";

/**
 * Focus Mode timer (PRD FR-11, AC-4).
 *
 * - Pomodoro options, each a focus sprint plus the break after it: 25/5,
 *   45/5, 50/10 and 90/15 minutes (`GET /v1/focus/presets`, with the same
 *   options built in for when the server is away).
 * - Start, pause and reset. While a sprint runs, REBOT rests with `focused`
 *   eyes (chat replies still play, then REBOT goes back to focusing).
 * - The sprint is logged with `POST /v1/focus/start`. At zero REBOT plays a
 *   celebration and the sprint is completed with `POST /v1/focus/complete`
 *   (with the student's local day), which updates the `completed_focus_sprints`
 *   memory and returns what it earned: coins, today's minutes toward the
 *   60-minute goal, and any streak milestone or comeback bonus. Those show in
 *   a reward card, the wallet and streak reload at once, and a goal, milestone
 *   or comeback gets REBOT's own reaction and confetti. Reset cancels it.
 * - Sprint goal check-in: if the sprint had a topic, REBOT asks "Did you finish
 *   it?" and saves the answer with `POST /v1/focus/checkin` (a
 *   `last_completed_goal` or `weak_topic` memory). If still working on it, the
 *   student can ask REBOT for help in Chat with Study Mode on.
 * - Focus -> Break -> Focus: after a sprint, one click starts the option's break
 *   (not logged as a sprint, and Simon Says stays playable), and when it ends
 *   one click starts the next sprint.
 * - Optional ambient brown noise: on means it plays, sprint or not, until it is
 *   turned off (or REBOT is muted).
 * - The countdown is computed from a deadline, not by counting ticks, so it
 *   stays accurate when the browser throttles timers in a background tab.
 * - If the backend is down the timer still runs; the sprint just isn't saved.
 */

import { useCallback, useEffect, useEffectEvent, useId, useRef, useState, useSyncExternalStore } from "react";

import { useOpenWorkspaceTab } from "@/components/layout/workspaceNav";
import { celebrationHeadline, FocusRewardCard, isStreakEvent, storeGoalNudge } from "@/components/FocusReward";
import { useRebotSession, useRebotStore, useRebotStreaks } from "@/components/RebotSession";
import { checkinFocus, completeFocus, getFocusPresets, startFocus } from "@/lib/api";
import type { RobotPose } from "@/lib/keyframePlayer";
import { FOCUS_COMPLETE_BEHAVIOR } from "@/lib/sampleBehaviors";
import { soundSynth } from "@/lib/soundSynth";
import { localDay } from "@/lib/useStreaks";
import type { FocusPreset, FocusRewardSummary } from "@/types/rebot";

/** The Pomodoro options, shortest first. The server's list replaces these when it loads. */
export const FOCUS_PRESETS: readonly FocusPreset[] = [
  { id: "25-5", focus_minutes: 25, break_minutes: 5, label: "Pomodoro" },
  { id: "45-5", focus_minutes: 45, break_minutes: 5, label: "Deep work" },
  { id: "50-10", focus_minutes: 50, break_minutes: 10, label: "Long" },
  { id: "90-15", focus_minutes: 90, break_minutes: 15, label: "Flow" },
];
/** The option picked when the page opens, and for "Start focus" from Today or Study. */
export const DEFAULT_FOCUS_PRESET_ID = "25-5";

/** Matches the backend limit for `topic`. */
export const FOCUS_TOPIC_MAX_LENGTH = 120;
/** How often the display refreshes while running. */
export const FOCUS_TICK_MS = 250;

/** REBOT's pose while a sprint runs. */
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

/** What "Ask REBOT for help" sends to Chat. */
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

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";
const BUTTON =
  "rounded-full px-5 py-2.5 text-[16.5px] font-medium transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-50";
/** Primary action: an Ink pill. */
const PRIMARY = "bg-tb-ink text-white hover:bg-tb-ink/90";
/** Secondary action: an outlined pill. */
const SECONDARY = "bg-white text-tb-ink shadow-[inset_0_0_0_2px_var(--tb-cloud-floor)] hover:bg-tb-cloud";
/** The segmented progress bar has one block a minute, capped so it stays one row. */
function progressBlocks(durationMs: number): number {
  return Math.min(25, Math.max(5, Math.round(durationMs / 60_000)));
}

export interface FocusTimerProps {
  /** Why starting is not possible right now (e.g. a Simon Says game is on). */
  blockedReason?: string | null;
  /** Called with `true` while a focus sprint (not a break) is running or paused. */
  onActiveChange?: (active: boolean) => void;
  /** Called with `true` while the break between sprints is running or paused (Focus Cam pauses then). */
  onBreakChange?: (onBreak: boolean) => void;
  /**
   * Focus Cam is on. If it was on at any point of a sprint, finishing that
   * sprint says so (`focus_cam_active`): a possible bonus, never a penalty.
   */
  focusCamOn?: boolean;
  /** Shown during a break as a shortcut to Simon Says, when provided. */
  onPlaySimon?: () => void;
  /**
   * Fill in the topic and pick the 25-minute preset, e.g. from Today's
   * "Start a 25-minute sprint"; with `start`, also start that sprint. Applied
   * once per `nonce`, and only while no timer is running, so it never
   * interrupts a sprint or a break (nor starts while a game blocks Start).
   */
  initialTopic?: { text: string; nonce: number; start?: boolean } | null;
}

const SERVER_AUDIO_SNAPSHOT = { muted: false, status: "locked" } as const;

export function FocusTimer({
  blockedReason = null,
  onActiveChange,
  onBreakChange,
  focusCamOn = false,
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
  } = useRebotSession();
  const { catalog, ownedItems, refreshStoreState } = useRebotStore();
  const { applyReward } = useRebotStreaks();
  const openTab = useOpenWorkspaceTab();
  const topicId = useId();
  const blockedId = useId();
  const ambientHintId = useId();
  const audio = useSyncExternalStore(soundSynth.subscribe, soundSynth.getSnapshot, () => SERVER_AUDIO_SNAPSHOT);

  const [presets, setPresets] = useState<readonly FocusPreset[]>(FOCUS_PRESETS);
  const [presetId, setPresetId] = useState<string>(DEFAULT_FOCUS_PRESET_ID);
  const [phase, setPhase] = useState<Phase>("idle");
  const [remainingMs, setRemainingMs] = useState<number>(FOCUS_PRESETS[0].focus_minutes * 60_000);
  const [topic, setTopic] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  /** A "Start a 25-minute sprint" button asked for a sprint: start it after this render. */
  const [autoStart, setAutoStart] = useState(false);
  const [mode, setMode] = useState<Mode>("focus");
  const [checkin, setCheckin] = useState<Checkin | null>(null);
  const [ambientOn, setAmbientOn] = useState(false);
  const [reward, setReward] = useState<Reward | null>(null);
  const [appliedPrefill, setAppliedPrefill] = useState<number | null>(null);

  const preset = presets.find((p) => p.id === presetId) ?? presets[0];
  const focusMs = preset.focus_minutes * 60_000;
  const breakMs = preset.break_minutes * 60_000;
  const durationMs = mode === "break" ? breakMs : focusMs;
  /** A countdown (sprint or break) is running or paused. */
  const timerActive = phase === "running" || phase === "paused";
  /** A focus sprint is running or paused (a break doesn't count). */
  const active = timerActive && mode === "focus";

  // Prefill from Today (adjusting state during render, once per nonce).
  // A request that arrives mid-sprint is dropped, not saved for later: it
  // would otherwise overwrite the topic once the sprint ends.
  if (initialTopic && initialTopic.nonce !== appliedPrefill && timerActive) {
    setAppliedPrefill(initialTopic.nonce);
    if (initialTopic.start) {
      setNotice({
        tone: "info",
        text: mode === "focus" ? "Your sprint is still going. Finish or reset it first." : "You're on a break. Reset it first to start a new sprint.",
      });
    }
  } else if (initialTopic && initialTopic.nonce !== appliedPrefill) {
    setAppliedPrefill(initialTopic.nonce);
    setTopic(initialTopic.text.slice(0, FOCUS_TOPIC_MAX_LENGTH));
    const startNow = Boolean(initialTopic.start) && !blockedReason;
    if (mode === "focus" || startNow) {
      const standard = presets.find((p) => p.id === DEFAULT_FOCUS_PRESET_ID) ?? presets[0];
      setPresetId(standard.id);
      setRemainingMs(standard.focus_minutes * 60_000);
    }
    // Started after this render, once the topic and the 25-minute option are in state.
    if (startNow) setAutoStart(true);
  }

  // The server's options replace the built-in ones (same ids), unless a timer is already set up.
  useEffect(() => {
    const controller = new AbortController();
    getFocusPresets(controller.signal)
      .then((response) => {
        const valid = response.presets.filter((p) => p.focus_minutes > 0 && p.break_minutes > 0);
        if (valid.length) setPresets(valid);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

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

  const onBreak = timerActive && mode === "break";
  const reportBreak = useEffectEvent((value: boolean) => onBreakChange?.(value));
  useEffect(() => {
    reportBreak(onBreak);
  }, [onBreak]);
  useEffect(() => () => reportBreak(false), []);

  /** Focus Cam was on at some point of the current sprint. */
  const camUsedRef = useRef(false);
  useEffect(() => {
    if (active && focusCamOn) camUsedRef.current = true;
  }, [active, focusCamOn]);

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

  // Ambient noise plays for as long as it is on, sprint or not, and stops when
  // turned off or unmounted (the synth also respects Mute).
  useEffect(() => {
    if (!ambientOn) return;
    soundSynth.startAmbient("brown_noise");
    return () => soundSynth.stopAmbient();
  }, [ambientOn]);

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
    setNotice({ tone: "success", text: "Sprint complete! Saving it to REBOT's memory…" });
    const sprintTopic = sprintTopicRef.current;
    if (sprintTopic) setCheckin({ topic: sprintTopic, focusId: focusIdRef.current, status: "ask" });

    // Once a break has started, its message stays on the status line.
    const report = (next: Notice) => {
      if (modeRef.current !== "break") setNotice(next);
    };
    const focusId = await focusIdRef.current;
    if (sprint !== sprintRef.current) return;
    if (!focusId) {
      report({ tone: "warning", text: "Sprint complete! REBOT couldn't reach the backend, so it wasn't saved." });
      return;
    }
    try {
      const result = await completeFocus({
        session_id: sessionId,
        focus_id: focusId,
        completed: true,
        // Sent only when true, so a sprint without Focus Cam looks exactly as before.
        ...(camUsedRef.current ? { focus_cam_active: true } : {}),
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
      report({ tone: "warning", text: "Sprint complete! REBOT couldn't save it this time." });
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

  function choosePreset(id: string) {
    if (timerActive) return;
    const next = presets.find((p) => p.id === id) ?? presets[0];
    setPresetId(next.id);
    setRemainingMs(next.focus_minutes * 60_000);
    setMode("focus");
    clearCheckin();
    setReward(null);
    if (phase === "done") setPhase("idle");
  }

  const startRequested = useEffectEvent(() => start());
  useEffect(() => {
    if (!autoStart) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a one-shot request from a button
    setAutoStart(false);
    startRequested();
  }, [autoStart]);

  function start() {
    if (timerActive || blockedReason) return;
    const sprint = ++sprintRef.current;
    // Always a focus sprint, also when called from a finished break.
    setMode("focus");
    clearCheckin();
    setReward(null);
    camUsedRef.current = focusCamOn;
    endsAtRef.current = Date.now() + focusMs;
    setRemainingMs(focusMs);
    setPhase("running");
    stopBehavior();
    setRestingPose(FOCUSED_POSE);
    setNotice({
      tone: "info",
      text: `Focus sprint started: ${describeDuration(preset.focus_minutes * 60)}. REBOT is focusing with you.`,
    });

    const trimmedTopic = topic.trim();
    sprintTopicRef.current = trimmedTopic;
    focusIdRef.current = startFocus({
      session_id: sessionId,
      duration_sec: preset.focus_minutes * 60,
      topic: trimmedTopic || null,
    }).then(
      (response) => response.focus_id,
      () => {
        if (sprint === sprintRef.current) {
          setNotice({
            tone: "warning",
            text: "REBOT can't reach the backend, so this sprint won't be saved. The timer still works.",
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

  /** After a sprint: the option's break (5 minutes for 25/5). It isn't logged as a focus sprint. */
  function startBreak() {
    if (phase !== "done" || mode !== "focus") return;
    setMode("break");
    endsAtRef.current = Date.now() + breakMs;
    setRemainingMs(breakMs);
    setPhase("running");
    setNotice({
      tone: "info",
      text: `Break time: ${describeDuration(preset.break_minutes * 60)}. Stretch, grab some water, or play Simon Says with REBOT.`,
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
        error: "REBOT couldn't reach the backend, so this check-in wasn't saved.",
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

  /** Open Chat in Study Mode and ask REBOT for help with the sprint's topic. */
  function askForHelp(topicText: string) {
    // Only one chat turn runs at a time; say so here rather than switching to
    // Chat and silently dropping the question.
    if (busy !== null) {
      setNotice({ tone: "info", text: "REBOT is still answering in Chat. Try again in a moment." });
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

  const blocks = progressBlocks(durationMs);
  const filled = Math.round(Math.min(1, Math.max(0, progress)) * blocks);

  return (
    <section aria-labelledby="focus-timer-title" data-testid="focus-timer" className="flex flex-col gap-6">
      <h2 id="focus-timer-title" className="sr-only">
        Focus Mode
      </h2>

      <div className="flex flex-col gap-2">
        <label htmlFor={topicId} className="sr-only">
          What are you focusing on? (optional)
        </label>
        <input
          id={topicId}
          type="text"
          value={topic}
          maxLength={FOCUS_TOPIC_MAX_LENGTH}
          readOnly={timerActive}
          onChange={(event) => setTopic(event.target.value)}
          placeholder="What are you focusing on? (optional)"
          data-testid="focus-topic"
          className={`rounded-[14px] bg-transparent px-3 py-1.5 text-[clamp(18px,1.6vw,22px)] font-medium text-tb-ink placeholder:font-normal placeholder:text-tb-muted hover:bg-tb-cloud read-only:hover:bg-transparent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-tb-cobalt`}
        />
      </div>

      <div className="flex flex-col gap-5">
        {mode === "break" && (
          <p className="text-[15px] font-medium text-tb-ink" data-testid="focus-mode-label">
            <span aria-hidden="true" className="mr-2 inline-block size-2.5 rounded-full bg-tb-mint" />
            Break
          </p>
        )}
        <p
          role="timer"
          aria-label={mode === "break" ? "Break time left" : "Time left"}
          data-testid="focus-clock"
          className="font-display text-[clamp(88px,11vw,168px)] leading-[0.85] tracking-[-0.04em] tabular-nums text-tb-ink"
        >
          {formatClock(remainingMs)}
        </p>
        <div aria-hidden="true" className="flex max-w-[560px] gap-1.5">
          {Array.from({ length: blocks }, (_, index) => (
            <span
              key={index}
              className={`h-4 flex-1 rounded-[5px] transition-colors duration-300 ${
                index < filled ? (mode === "break" ? "bg-tb-mint" : "bg-tb-ink") : "bg-tb-cloud"
              }`}
            />
          ))}
        </div>
      </div>

      <div role="group" aria-label="Timer length" className="flex flex-wrap gap-1">
        {presets.map((p) => {
          const selected = p.id === presetId;
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={selected}
              aria-disabled={timerActive || undefined}
              onClick={() => choosePreset(p.id)}
              aria-label={`${p.focus_minutes} minutes focus, ${p.break_minutes} minutes break (${p.label})`}
              data-testid={`focus-preset-${p.id}`}
              className={[
                "rounded-full px-3.5 py-1.5 text-[15px] transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-60",
                FOCUS_RING,
                selected ? "bg-tb-cloud font-medium text-tb-ink" : "text-tb-muted hover:text-tb-ink",
              ].join(" ")}
            >
              {p.focus_minutes}/{p.break_minutes} <span className="text-[13px] text-tb-muted">{p.label}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {phase === "running" ? (
          <button type="button" onClick={pause} data-testid="focus-pause" className={`${BUTTON} ${PRIMARY} ${FOCUS_RING}`}>
            Pause
          </button>
        ) : phase === "paused" ? (
          <button type="button" onClick={resume} data-testid="focus-resume" className={`${BUTTON} ${PRIMARY} ${FOCUS_RING}`}>
            Resume
          </button>
        ) : breakOver ? (
          <button
            type="button"
            onClick={start}
            aria-disabled={startBlocked || undefined}
            aria-describedby={startBlocked ? blockedId : undefined}
            data-testid="focus-next-sprint"
            className={`${BUTTON} ${PRIMARY} ${FOCUS_RING}`}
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
            className={`${BUTTON} ${PRIMARY} ${FOCUS_RING}`}
          >
            {phase === "done" ? "Start another" : "Start"}
          </button>
        )}
        {sprintOver && (
          <button type="button" onClick={startBreak} data-testid="focus-break" className={`${BUTTON} bg-tb-mint text-tb-ink hover:bg-tb-mint-floor ${FOCUS_RING}`}>
            Take a {preset.break_minutes}m break with REBOT
          </button>
        )}
        {mode === "break" && timerActive && onPlaySimon && (
          <button type="button" onClick={onPlaySimon} data-testid="focus-break-simon" className={`${BUTTON} bg-tb-tomato text-tb-ink hover:bg-tb-tomato-floor ${FOCUS_RING}`}>
            Play Simon Says
          </button>
        )}
        <button
          type="button"
          onClick={reset}
          aria-disabled={(phase === "idle" && mode === "focus") || undefined}
          data-testid="focus-reset"
          className={`${BUTTON} ${SECONDARY} ${FOCUS_RING}`}
        >
          {/* It cancels: no coins, and the sprint isn't saved. */}
          {timerActive && mode === "focus" ? "Cancel sprint" : "Reset"}
        </button>
        {startBlocked && (
          <span id={blockedId} className="text-[15px] text-tb-muted">
            {blockedReason}
          </span>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <p className="text-[15px] font-medium text-tb-muted">Ambient sound</p>
        <div className="flex w-fit rounded-full bg-tb-cloud p-1">
          <button
            type="button"
            aria-pressed={ambientOn}
            aria-describedby={ambientOn && audio.muted ? ambientHintId : undefined}
            onClick={() => setAmbientOn(!ambientOn)}
            title="Soft brown noise in the background until you turn it off"
            data-testid="focus-ambient"
            className={[
              "rounded-full px-4 py-2 text-[15px] font-medium transition-colors",
              FOCUS_RING,
              ambientOn ? "bg-tb-ink text-white" : "text-tb-ink hover:bg-white",
            ].join(" ")}
          >
            <span className="sr-only">Ambient sound: </span>Brown noise {ambientOn ? "on" : "off"}
          </button>
        </div>
      </div>
      {ambientOn && audio.muted && (
        <p id={ambientHintId} className="-mt-3 text-[13px] text-tb-muted" data-testid="focus-ambient-muted">
          Sound is muted. Unmute to hear the ambient noise.
        </p>
      )}

      {reward && <FocusRewardCard reward={reward.summary} storeNudge={reward.storeNudge} />}

      {checkin && (
        <div
          role="group"
          aria-label="Sprint goal check-in"
          data-testid="focus-checkin"
          className="flex flex-col gap-3 border-t border-tb-cloud-floor pt-5"
        >
          {checkin.status === "done" ? (
            <p className="text-[17px] text-tb-ink" data-testid="focus-checkin-result">
              {checkin.achieved
                ? `Nice work on ${checkin.topic}! REBOT will remember that.`
                : `No worries. REBOT will help you review ${checkin.topic} next time.`}
            </p>
          ) : (
            <>
              <p className="flex items-center gap-3 text-[17px] text-tb-ink">
                <span aria-hidden="true" className="size-3 shrink-0 rounded-full bg-tb-sunflower shadow-[0_0_0_5px_var(--tb-sunflower-tint)]" />
                <span>
                  Check-in: <span className="font-medium">&ldquo;Did you finish {checkin.topic}?&rdquo;</span>
                </span>
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void answerCheckin(true)}
                  aria-disabled={checkin.status === "saving" || undefined}
                  data-testid="focus-checkin-yes"
                  className={`${BUTTON} bg-tb-mint text-tb-ink hover:bg-tb-mint-floor ${FOCUS_RING}`}
                >
                  Yes, nailed it!
                </button>
                <button
                  type="button"
                  onClick={() => void answerCheckin(false)}
                  aria-disabled={checkin.status === "saving" || undefined}
                  data-testid="focus-checkin-no"
                  className={`${BUTTON} ${SECONDARY} ${FOCUS_RING}`}
                >
                  Still working on it
                </button>
              </div>
            </>
          )}
          {checkin.error && (
            <p className="text-xs text-tb-ink" data-testid="focus-checkin-error">
              {checkin.error}
            </p>
          )}
          {checkin.status === "done" && checkin.achieved === false && (
            <button
              type="button"
              onClick={() => askForHelp(checkin.topic)}
              data-testid="focus-ask-help"
              className={`${BUTTON} self-start bg-tb-cobalt text-white hover:bg-tb-cobalt-floor ${FOCUS_RING}`}
            >
              Ask REBOT for help
            </button>
          )}
        </div>
      )}

      <p
        role="status"
        data-testid="focus-status"
        className={[
          "min-h-5 text-[15px]",
          notice?.tone === "warning" ? "text-tb-ink" : notice?.tone === "success" ? "text-tb-ink" : "text-tb-muted",
        ].join(" ")}
      >
        {notice?.text ?? ""}
      </p>
    </section>
  );
}
