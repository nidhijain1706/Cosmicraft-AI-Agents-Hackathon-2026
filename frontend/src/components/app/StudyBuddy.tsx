"use client";

/**
 * REBOT beside the Study chat. REBOT is the star: a large live 3D REBOT, with no
 * ring or backdrop, fills about 70% of the card. The rest is a compact strip:
 *
 * - REBOT's name and what it is doing, with Voice and Sound toggles;
 * - today's mission: minutes studied of the daily goal (`GET /v1/streaks`);
 * - Start focus, with the coins a 25-minute sprint earns (from the server);
 * - Hype me and Quiz me, which ask REBOT in the chat (`POST /v1/chat`),
 *   and Break, which opens the Break window: a 2 to 15 minute timer, then
 *   the break tune while REBOT does the horse-riding dance (`GET /v1/breaks/config`).
 *
 * It shows the session's robot state (`useRebotRobot`), so chat replies and the
 * greeting play here too. It waves when a reply lands and nods when the
 * student sends a message. It wears only what the student bought.
 *
 * Its test ids start with `buddy-`.
 */

import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type Ref } from "react";

import { QUICK_REPLIES } from "@/components/ChatPanel";
import { useSoundSettings } from "@/components/MuteToggle";
import { useOptionalActivityLock } from "@/components/activityLock";
import { useRebotRobot, useRebotSession, useRebotStore, useRebotStreaks } from "@/components/RebotSession";
import { BreakWindow } from "@/components/app/BreakWindow";
import { rebotStatus } from "@/components/app/rebotStatus";
import { RebotAvatar } from "@/components/rebot3d/RebotAvatar";

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";
/** Used until the first `GET /v1/streaks` answers (the backend's defaults). */
const FALLBACK_GOAL_MINUTES = 60;
const FALLBACK_SPRINT_COINS = 20;

/** What Hype me sends REBOT. */
export const HYPE_MESSAGE = "Hype me up! Give me a quick pep talk to keep studying.";

/** What Quiz me sends REBOT: the chat's own recall-quiz prompt. */
export function quizMessage(topic: string | null): string {
  const quiz = QUICK_REPLIES.find((reply) => reply.id === "quiz");
  return quiz ? quiz.message(topic ?? undefined) : "Quiz me on what I'm studying.";
}

export interface StudyBuddyActions {
  /** Go to Focus, ready to start a sprint on `topic`. */
  startSprint: (topic: string) => void;
}

export function StudyBuddy({
  actions,
  topic = null,
  className = "",
}: {
  actions: StudyBuddyActions;
  /** What the student is studying (memory `current_subject`), if known. */
  topic?: string | null;
  className?: string;
}) {
  const { pose, speaking } = useRebotRobot();
  const { messages, busy, speech, voiceReplies, setVoiceReplies, sendMessage } = useRebotSession();
  const { wornWearables } = useRebotStore();
  const { streak } = useRebotStreaks();
  const { muted, toggleMuted } = useSoundSettings();
  const [wave, setWave] = useState(0);
  const [nod, setNod] = useState(0);
  const [breakOpen, setBreakOpen] = useState(false);
  const [dancing, setDancing] = useState(false);
  /** A break a Focus Cam check-in asked for: opens the window already counting down. */
  const [autoBreak, setAutoBreak] = useState<{ minutes: number; nonce: number } | null>(null);
  const [appliedBreak, setAppliedBreak] = useState<number | null>(null);
  const breakButton = useRef<HTMLButtonElement>(null);
  const closeBreak = useCallback(() => {
    setBreakOpen(false);
    setDancing(false);
    setAutoBreak(null);
    breakButton.current?.focus();
  }, []);

  // Breaks pause Focus Cam check-ins, and a check-in can ask for one.
  const lock = useOptionalActivityLock();
  const setStudyBreakActive = lock?.setStudyBreakActive;
  const breakRequest = lock?.breakRequest ?? null;
  useEffect(() => {
    setStudyBreakActive?.(breakOpen);
  }, [breakOpen, setStudyBreakActive]);
  useEffect(() => () => setStudyBreakActive?.(false), [setStudyBreakActive]);
  // Adjusting state during render, once per request. A break already open is left alone.
  if (breakRequest && breakRequest.nonce !== appliedBreak) {
    setAppliedBreak(breakRequest.nonce);
    if (!breakOpen) {
      setBreakOpen(true);
      setAutoBreak(breakRequest);
    }
  }
  const titleId = useId();
  const missionId = useId();
  const status = rebotStatus({ busy, speaking, aloud: speech.speaking, eyes: pose.eyes });

  const minutes = streak?.today_minutes ?? 0;
  const goal = streak?.daily_goal_minutes ?? FALLBACK_GOAL_MINUTES;
  const sprintCoins = streak?.coins_per_25_minutes ?? FALLBACK_SPRINT_COINS;
  const progress = goal > 0 ? Math.min(1, minutes / goal) : 0;
  const subject = topic?.trim() || null;

  // Wave when a reply finishes, nod when the student sends something. Only
  // messages that arrive after mount count, so opening the page is quiet.
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    const done = messages.filter((m) => m.status === "done" || m.role === "user");
    if (seen.current === null) {
      seen.current = new Set(done.map((m) => m.id));
      return;
    }
    for (const message of done) {
      if (seen.current.has(message.id)) continue;
      seen.current.add(message.id);
      // Reacting to new messages is what this effect is for.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (message.role === "user") setNod((n) => n + 1);
      else if (message.kind !== "history") setWave((n) => n + 1);
    }
  }, [messages]);

  const voiceUnsupported = !speech.synthesisSupported;
  const chatBusy = busy !== null;

  return (
    <aside
      aria-labelledby={titleId}
      data-testid="study-buddy"
      className={`flex min-h-0 flex-col gap-3 rounded-[28px] bg-tb-cloud p-4 lg:p-5 ${className}`}
    >
      {/* About 70% of the card is REBOT. The camera sizes REBOT by the stage's
          height, so the stage fills the whole area (not a square) and REBOT is
          as big as the card allows, with its waving arm still in view. */}
      <div className="flex min-h-0 max-lg:h-[260px] lg:flex-[7_1_0%]">
        <div data-testid="buddy-stage" data-dancing={dancing ? "true" : "false"} className="relative size-full">
          <RebotAvatar
            eyes={dancing ? "excited" : pose.eyes}
            tiltDeg={pose.tiltDeg}
            color={pose.color}
            transitionMs={pose.transitionMs}
            speaking={speaking}
            wearables={wornWearables}
            wave={wave}
            nod={nod}
            dancing={dancing}
            framing="full"
            shadow={false}
            testId="study-rebot"
            className="absolute inset-x-0 top-0 h-[94%] w-full"
          />
        </div>
      </div>

      {/* About 30%: a compact strip of what to do next. On a short window it can
          reach up into the bottom of REBOT's stage, which is see-through there; it
          sits above the stage so its buttons, not the stage, get the clicks. */}
      <div
        data-testid="buddy-controls"
        className="relative z-10 flex shrink-0 flex-col justify-end gap-3 lg:min-h-0 lg:flex-[3_1_0%]"
      >
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1" data-testid="buddy-status">
            <h2 id={titleId} className="font-display text-[22px] leading-tight tracking-[-0.02em] text-tb-ink">
              REBOT
            </h2>
            <p className="truncate text-[13px] text-tb-muted">{dancing ? "Doing the hook step" : status.detail}</p>
          </div>
          <IconToggle
            pressed={voiceReplies}
            disabled={voiceUnsupported}
            label="Voice replies"
            title={
              voiceUnsupported
                ? "Voice replies aren't supported in this browser."
                : voiceReplies
                  ? "Voice on: REBOT reads her replies aloud"
                  : "Turn on REBOT's voice: she reads her replies aloud"
            }
            onClick={() => setVoiceReplies(!voiceReplies)}
            testId="buddy-voice"
          >
            {/* A talking speech bubble (not a microphone: dictation is the mic in the reply box). */}
            <path d="M3.5 4h8a1.5 1.5 0 0 1 1.5 1.5v4.5a1.5 1.5 0 0 1-1.5 1.5H8l-3 2.5v-2.5H3.5A1.5 1.5 0 0 1 2 10V5.5A1.5 1.5 0 0 1 3.5 4z" />
            <path d="M15.5 6a3.5 3.5 0 0 1 0 4.5M17.5 4a6.5 6.5 0 0 1 0 8.5" />
          </IconToggle>
          <IconToggle
            pressed={muted}
            label="Mute REBOT's sounds"
            title={muted ? "Turn REBOT's sounds on" : "Mute REBOT's sounds"}
            onClick={toggleMuted}
            testId="buddy-mute"
          >
            <path d="M3.5 7.5h3l4-3.5v12l-4-3.5h-3z" />
            {muted ? <path d="M13.5 8l4 4M17.5 8l-4 4" /> : <path d="M13.5 7.5a3.5 3.5 0 0 1 0 5M15.5 5a7 7 0 0 1 0 10" />}
          </IconToggle>
        </div>

        {voiceReplies && muted ? (
          <p role="status" data-testid="buddy-voice-muted" className="text-[13px] leading-snug font-medium text-tb-ink">
            REBOT is muted, so you won&apos;t hear her voice. Press the speaker button to unmute.
          </p>
        ) : voiceReplies && speech.voiceError ? (
          <p role="status" data-testid="buddy-voice-error" className="text-[13px] leading-snug font-medium text-tb-ink">
            {speech.voiceError}
          </p>
        ) : null}

        <div data-testid="buddy-mission">
          <div className="flex items-baseline justify-between gap-2 text-[13px]">
            <span id={missionId} className="font-medium text-tb-ink">
              Today&apos;s mission
            </span>
            <span className="tabular-nums text-tb-muted" data-testid="buddy-mission-minutes">
              {minutes} of {goal} min
            </span>
          </div>
          <div
            role="progressbar"
            aria-labelledby={missionId}
            aria-valuemin={0}
            aria-valuemax={goal}
            aria-valuenow={Math.min(minutes, goal)}
            className="mt-1.5 h-2 overflow-hidden rounded-full bg-white"
          >
            <div
              data-testid="buddy-mission-bar"
              className="h-full rounded-full bg-tb-tomato transition-[width] duration-500 motion-reduce:transition-none"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </div>
        </div>

        <button
          type="button"
          onClick={() => actions.startSprint(subject ?? "")}
          data-testid="buddy-start-focus"
          className={`flex items-center justify-between gap-3 rounded-full bg-tb-cobalt py-1.5 pr-1.5 pl-5 text-[15px] font-medium text-white hover:bg-tb-cobalt-floor ${FOCUS_RING}`}
        >
          <span className="flex items-center gap-2">
            <svg aria-hidden viewBox="0 0 12 12" className="size-3" fill="currentColor">
              <path d="M2.5 1.5v9l8-4.5z" />
            </svg>
            Start focus
          </span>
          <span
            data-testid="buddy-sprint-coins"
            className="rounded-full bg-white px-2.5 py-1 text-[12px] font-semibold text-tb-cobalt"
          >
            +{sprintCoins} coins
          </span>
        </button>

        <div className="grid grid-cols-3 gap-2">
          {/* aria-disabled, not disabled: disabling the focused button would drop focus to <body>. */}
          <ActionChip
            tone="bg-tb-tomato-tint text-tb-ink hover:bg-tb-tomato/20"
            iconTone="text-tb-tomato"
            disabled={chatBusy}
            onClick={() => void sendMessage(HYPE_MESSAGE, { studyMode: false })}
            testId="buddy-hype"
            label="Hype me"
          >
            <path d="M10 2.5c.4 2.8-3.5 4.4-3.5 8.3a3.5 3.5 0 0 0 7 0c0-1.5-.7-2.4-1.3-3.1 2 .8 3.3 2.5 3.3 4.6a5.5 5.5 0 0 1-11 0c0-4.6 4.5-6.1 5.5-9.8z" />
          </ActionChip>
          <ActionChip
            tone="bg-tb-cobalt-tint text-tb-ink hover:bg-tb-cobalt/15"
            iconTone="text-tb-cobalt"
            disabled={chatBusy}
            onClick={() => void sendMessage(quizMessage(subject), { studyMode: true })}
            testId="buddy-quiz"
            label="Quiz me"
          >
            <circle cx="10" cy="10" r="7.5" />
            <path d="M7.8 8a2.3 2.3 0 1 1 3.2 2.1c-.6.3-1 .8-1 1.4v.4M10 14.4v.1" />
          </ActionChip>
          <ActionChip
            tone="bg-tb-mint-tint text-tb-ink hover:bg-tb-mint/25"
            iconTone="text-tb-mint-floor"
            onClick={() => (breakOpen ? closeBreak() : setBreakOpen(true))}
            expanded={breakOpen}
            buttonRef={breakButton}
            testId="buddy-break"
            label="Break"
          >
            <path d="M4 8h9v3.5a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zM13 9h1.3a2 2 0 0 1 0 4H13M7 3.5c-.5.8.5 1.3 0 2.1M10 3.5c-.5.8.5 1.3 0 2.1" />
          </ActionChip>
        </div>
      </div>
      {breakOpen && (
        <BreakWindow
          key={autoBreak?.nonce ?? "picked"}
          onClose={closeBreak}
          onDancingChange={setDancing}
          startMinutes={autoBreak?.minutes}
        />
      )}
    </aside>
  );
}

function IconToggle({
  pressed,
  disabled = false,
  label,
  title,
  onClick,
  testId,
  children,
}: {
  pressed: boolean;
  disabled?: boolean;
  label: string;
  title: string;
  onClick: () => void;
  testId: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={label}
      aria-disabled={disabled || undefined}
      title={title}
      onClick={() => {
        if (!disabled) onClick();
      }}
      data-testid={testId}
      className={`grid size-9 shrink-0 place-items-center rounded-full transition-colors aria-disabled:opacity-50 ${FOCUS_RING} ${
        pressed ? "bg-tb-ink text-white" : "bg-white text-tb-ink hover:bg-tb-cloud-floor"
      }`}
    >
      <svg
        aria-hidden
        viewBox="0 0 20 20"
        className="size-[18px]"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {children}
      </svg>
    </button>
  );
}

function ActionChip({
  tone,
  iconTone,
  onClick,
  disabled = false,
  expanded,
  buttonRef,
  testId,
  label,
  children,
}: {
  tone: string;
  iconTone: string;
  onClick: () => void;
  disabled?: boolean;
  /** For a button that opens a window: whether it is open. */
  expanded?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  testId: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={() => {
        if (!disabled) onClick();
      }}
      aria-disabled={disabled || undefined}
      aria-expanded={expanded}
      ref={buttonRef}
      data-testid={testId}
      className={`flex flex-col items-center gap-1 rounded-2xl px-2 py-2 text-[13px] font-medium transition-colors aria-disabled:opacity-60 ${tone} ${FOCUS_RING}`}
    >
      <svg
        aria-hidden
        viewBox="0 0 20 20"
        className={`size-5 ${iconTone}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {children}
      </svg>
      {label}
    </button>
  );
}
