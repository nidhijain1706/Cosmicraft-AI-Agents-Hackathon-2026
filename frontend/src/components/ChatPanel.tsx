"use client";

/**
 * Chat tab (PRD FR-10): the transcript, streamed agent progress and the
 * composer with optional dictation (FR-16).
 *
 * Study Mode asks the agents for Socratic tutoring replies. After REBOT's
 * greeting or a Study Mode reply, quick-reply chips start a recall quiz or a
 * practice check in one click. Turns from earlier visits sit above a divider.
 *
 * Replies stream from `POST /v1/chat/stream`; the shared session plays each
 * reply's behavior on the robot. Typed chat never depends on the microphone:
 * when speech is unsupported or blocked, the mic button only explains why.
 */

import { Fragment, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { CheckInButtons } from "@/components/FocusAwareness";
import { useRebotSession, type ChatMessage } from "@/components/RebotSession";
import { useFocusAwareness } from "@/lib/useFocusAwareness";
import type { AgentStepStatus, AgentTraceStep, AwarenessQuickReply } from "@/types/rebot";

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";

const STEP_MARKS: Record<AgentStepStatus, string> = {
  running: "…",
  passed: "✓",
  completed: "✓",
  failed: "✗",
  fallback: "↺",
};

/** The chip's status icon; the mark stays in the text for tests and copy-paste. */
function StepMark({ status }: { status: AgentStepStatus }) {
  const mark = STEP_MARKS[status] ?? "";
  const tone =
    status === "running"
      ? "border-2 border-tb-cobalt border-r-transparent text-[0px] motion-safe:animate-spin"
      : status === "failed"
        ? "bg-tb-tomato text-tb-ink"
        : status === "fallback"
          ? "bg-tb-sunflower text-tb-ink"
          : "bg-tb-mint text-tb-ink";
  return (
    <span className={`order-first grid size-5 place-items-center rounded-full text-[11px] leading-none font-bold ${tone}`}>
      {` ${mark}`}
    </span>
  );
}

/** A step's status in words, for screen readers in the finished reply's "How REBOT answered". */
const STEP_WORDS: Record<AgentStepStatus, string> = {
  running: "running",
  passed: "passed",
  completed: "done",
  failed: "failed",
  fallback: "used the safe fallback",
};

function StepList({ steps, live = true }: { steps: AgentTraceStep[]; live?: boolean }) {
  if (steps.length === 0) return null;
  // While the reply streams, this is visual progress only: screen readers get the reply itself.
  // Afterwards the student opened "How REBOT answered" on purpose, so it is read out too.
  return (
    <ul aria-hidden={live || undefined} className="mt-3 flex flex-wrap gap-2" data-testid="agent-steps">
      {steps.map((step, index) => (
        <li
          key={`${step.step_index}-${step.agent}-${step.attempt}`}
          title={step.summary}
          style={{ animationDelay: `${index * 90}ms` }}
          className={[
            "inline-flex items-center gap-2 rounded-full py-1.5 pr-4 pl-2 text-[13px] font-medium capitalize text-tb-ink",
            "motion-safe:animate-[chip-in_240ms_cubic-bezier(.34,1.56,.64,1)_both]",
            step.status === "running" ? "bg-[#e5ebff]" : "bg-tb-cloud",
          ].join(" ")}
        >
          {step.agent}
          {step.attempt > 1 ? ` #${step.attempt}` : ""}
          <StepMark status={step.status} />
          {!live && <span className="sr-only">{`: ${STEP_WORDS[step.status] ?? step.status}`}</span>}
        </li>
      ))}
    </ul>
  );
}

export interface QuickReply {
  id: "quiz" | "practice" | "simpler";
  label: string;
  /** The message sent, phrased so the agents treat it as a study request. */
  message: (topic?: string) => string;
}

export const QUICK_REPLIES: readonly QuickReply[] = [
  {
    id: "quiz",
    label: "60s recall quiz",
    message: (topic) =>
      topic
        ? `Quiz me with a quick 60-second recall quiz on ${topic}.`
        : "Quiz me with a quick 60-second recall quiz on what I'm studying.",
  },
  {
    id: "practice",
    label: "Try a practice problem",
    message: (topic) =>
      topic
        ? `Give me one practice problem on ${topic} to solve, then check my answer.`
        : "Give me one practice problem to solve, then check my answer.",
  },
  {
    id: "simpler",
    label: "Explain simpler",
    message: () => "Explain that more simply, with one small example.",
  },
];

/** Which chips to offer under `message`, or none. Only the latest REBOT message gets chips. */
export function quickRepliesFor(message: ChatMessage | undefined): readonly QuickReply[] {
  if (!message || message.role !== "rebot" || message.status !== "done" || !message.text) return [];
  // "Explain simpler" needs something to simplify, so the greeting skips it.
  if (message.kind === "greeting") return QUICK_REPLIES.filter((reply) => reply.id !== "simpler");
  if (message.kind === "chat" && message.socratic) return QUICK_REPLIES;
  return [];
}

/** A Focus Cam check-in's buttons, under REBOT's question while it is still open. */
export function checkInRepliesFor(message: ChatMessage | undefined): readonly AwarenessQuickReply[] {
  if (!message || message.role !== "rebot" || message.kind !== "checkin") return [];
  return message.checkIn?.status === "open" ? message.checkIn.replies : [];
}

function CheckInReplies({ message }: { message: ChatMessage }) {
  const awareness = useFocusAwareness();
  const replies = checkInRepliesFor(message);
  if (!awareness || replies.length === 0) return null;
  return (
    <div className="sm:pl-14" data-testid="checkin-replies">
      <CheckInButtons replies={replies} onPick={awareness.respond} testIdPrefix="checkin-chat-reply" />
    </div>
  );
}

function QuickReplies({
  message,
  disabled,
  onPick,
}: {
  message: ChatMessage;
  disabled: boolean;
  onPick: (text: string) => void;
}) {
  const replies = quickRepliesFor(message);
  if (replies.length === 0) return null;
  return (
    <div role="group" aria-label="Quick replies" className="flex flex-wrap gap-2 sm:pl-14" data-testid="quick-replies">
      {replies.map((reply) => (
        // aria-disabled (not disabled) so a focused chip keeps focus while REBOT replies.
        <button
          key={reply.id}
          type="button"
          aria-disabled={disabled || undefined}
          onClick={() => {
            if (!disabled) onPick(reply.message(message.topic));
          }}
          data-testid={`quick-reply-${reply.id}`}
          className={[
            "rounded-full bg-tb-cloud px-5 py-2.5 text-[15px] font-semibold text-tb-ink transition-colors",
            "hover:bg-tb-cloud-floor aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
            FOCUS_RING,
          ].join(" ")}
        >
          {reply.label}
        </button>
      ))}
    </div>
  );
}

function pendingLabel(message: ChatMessage): string {
  if (message.kind === "greeting") return "REBOT is waking up…";
  if (message.kind === "surprise") return "REBOT is cooking up a surprise…";
  return "REBOT is thinking…";
}

function MessageBubble({ message }: { message: ChatMessage }) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end" data-testid="chat-message" data-role="user">
        <p
          className={[
            "max-w-[85%] whitespace-pre-wrap break-words rounded-[22px] rounded-br-md px-5 py-3 text-[16.5px]",
            message.kind === "surprise" ? "bg-tb-tomato text-tb-ink" : "bg-tb-cobalt text-white",
          ].join(" ")}
        >
          <span className="sr-only">You: </span>
          {message.text}
        </p>
      </div>
    );
  }

  const waiting = message.status === "pending" && !message.text;
  return (
    <div
      className="flex items-start justify-start gap-4"
      data-testid="chat-message"
      data-role="rebot"
      data-kind={message.kind}
      data-status={message.status}
    >
      <RebotFace />
      <div
        className={[
          "max-w-[85%] pt-1.5 text-[16.5px] leading-relaxed",
          message.status === "error" ? "rounded-[16px] bg-[#ffe6e0] px-4 py-2 text-tb-ink" : "text-tb-ink",
        ].join(" ")}
      >
        <p className="whitespace-pre-wrap break-words">
          <span className="sr-only">REBOT: </span>
          {waiting ? (
            <span className="text-tb-muted motion-safe:animate-pulse">{pendingLabel(message)}</span>
          ) : (
            message.text
          )}
        </p>
        {message.validation === "fallback" && (
          <p
            className="mt-2 inline-block rounded-full bg-tb-sunflower px-3 py-1 text-[13px] font-medium text-tb-ink"
            data-testid="fallback-badge"
            title="The agents couldn't validate a new animation, so REBOT used its safe default one."
          >
            Safe fallback animation
          </p>
        )}
        {message.status === "pending" && <StepList steps={message.steps ?? []} />}
        {message.status !== "pending" && (message.steps?.length ?? 0) > 0 && (
          <details className="group mt-2 text-[14px]" data-testid="agent-steps-details">
            <summary
              className={`inline-flex cursor-pointer list-none items-center gap-1.5 rounded-full py-1 text-tb-muted hover:text-tb-ink [&::-webkit-details-marker]:hidden ${FOCUS_RING}`}
            >
              <svg viewBox="0 0 12 12" aria-hidden="true" className="size-3 transition-transform group-open:rotate-90 motion-reduce:transition-none">
                <path d="M4 2.5 7.5 6 4 9.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              How REBOT answered
            </summary>
            <StepList steps={message.steps ?? []} live={false} />
          </details>
        )}
      </div>
    </div>
  );
}

/** REBOT's small round face beside its messages (static, no canvas). */
function RebotFace() {
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true" className="mt-0.5 size-10 shrink-0">
      <circle cx="20" cy="20" r="19" fill="#ffffff" stroke="#121a33" strokeWidth="1.5" />
      <path d="M5 14a15 13 0 0 1 30 0" fill="none" stroke="#2350ff" strokeWidth="3" />
      <rect x="9" y="13" width="22" height="16" rx="5" fill="#18213f" />
      <rect x="14" y="17.5" width="2.6" height="5" rx="1.3" fill="#8af3ff" />
      <rect x="23.4" y="17.5" width="2.6" height="5" rx="1.3" fill="#8af3ff" />
      <path d="M18 25a2.2 2.2 0 0 0 4 0" fill="none" stroke="#8af3ff" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

const MIC_UNSUPPORTED = "Voice input isn't supported in this browser. You can still type.";

/** How close to the bottom (px) still counts as "following the conversation". */
const STICKY_SCROLL_PX = 48;

export function ChatPanel() {
  const { messages, busy, sendMessage, speech, studyMode, setStudyMode } = useRebotSession();
  const [draft, setDraft] = useState("");
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const followRef = useRef(true);
  const inputId = useId();
  const micHintId = useId();

  // Follow new messages while the student is at the bottom, and always after
  // they send one; leave them alone while they scroll back through history.
  const lastMessage = messages.at(-1);
  useEffect(() => {
    const log = logRef.current;
    if (!log) return;
    if (followRef.current || lastMessage?.role === "user") log.scrollTop = log.scrollHeight;
  }, [messages, lastMessage]);

  // Replies can arrive while the Chat tab is hidden (zero height, so the
  // scroll above does nothing): catch up when the log becomes visible again.
  useEffect(() => {
    const log = logRef.current;
    if (!log || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (followRef.current) log.scrollTop = log.scrollHeight;
    });
    observer.observe(log);
    return () => observer.disconnect();
  }, []);

  function handleScroll() {
    const log = logRef.current;
    if (log) followRef.current = log.scrollHeight - log.scrollTop - log.clientHeight < STICKY_SCROLL_PX;
  }

  const canSend = busy === null && draft.trim().length > 0;
  // History is always first; the divider goes after its last message.
  const firstLiveIndex = messages.findIndex((message) => message.kind !== "history");
  const lastHistoryIndex = (firstLiveIndex === -1 ? messages.length : firstLiveIndex) - 1;

  function pickQuickReply(text: string) {
    if (busy !== null) return;
    followRef.current = true;
    // Chips are study requests, so they always ask for Socratic replies.
    void sendMessage(text, { studyMode: true });
  }

  function submit() {
    if (!canSend) return;
    const text = draft;
    setDraft("");
    // Send disables itself (empty draft): keep focus in the input, not on <body>.
    inputRef.current?.focus();
    void sendMessage(text);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends, Shift+Enter adds a line; never interrupt IME composition.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  }

  const { micStatus, micError } = speech;
  const micBlocked = micStatus === "unsupported" || micStatus === "denied";
  const micHint = micStatus === "unsupported" ? MIC_UNSUPPORTED : micError;
  const listening = micStatus === "listening";

  function handleMic() {
    if (micBlocked) return;
    if (listening) {
      speech.stopListening();
      return;
    }
    speech.startListening((heard) => {
      setDraft((current) => (current.trim() ? `${current.trimEnd()} ${heard}` : heard));
      inputRef.current?.focus();
    });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="chat-panel">
      <div
        ref={logRef}
        onScroll={handleScroll}
        role="log"
        aria-label="Conversation with REBOT"
        // `relative`: the messages' screen-reader labels (sr-only, absolutely
        // positioned) stay inside the log instead of stretching the page's scroll.
        className="relative flex max-h-[60vh] min-h-64 flex-1 flex-col gap-6 overflow-y-auto pr-1 lg:max-h-none"
        data-testid="chat-log"
      >
        {messages.length === 0 ? (
          <p className="m-auto text-[16.5px] text-tb-muted">Say hi to REBOT to get started.</p>
        ) : (
          messages.map((message, index) => (
            <Fragment key={message.id}>
              <MessageBubble message={message} />
              {/* A check-in's buttons stay under it while it is open, even if chat continues. */}
              <CheckInReplies message={message} />
              {index === messages.length - 1 && (
                <QuickReplies message={message} disabled={busy !== null} onPick={pickQuickReply} />
              )}
              {index === lastHistoryIndex && index < messages.length - 1 && (
                <div
                  role="separator"
                  aria-label="Earlier conversation above"
                  data-testid="history-divider"
                  className="flex items-center gap-3 text-[13px] text-tb-muted"
                >
                  <span aria-hidden="true" className="h-px flex-1 bg-tb-cloud-floor" />
                  Earlier conversation
                  <span aria-hidden="true" className="h-px flex-1 bg-tb-cloud-floor" />
                </div>
              )}
            </Fragment>
          ))
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex shrink-0 flex-col gap-2" aria-label="Message REBOT">
        <div className="flex items-center gap-2 rounded-[30px] bg-tb-cloud p-2 pl-5 focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-tb-cobalt">
          <label htmlFor={inputId} className="sr-only">
            Message REBOT
          </label>
          <textarea
            id={inputId}
            ref={inputRef}
            rows={1}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={listening ? "Listening…" : "Reply to REBOT"}
            data-testid="chat-input"
            className="min-h-12 flex-1 resize-none bg-transparent py-3 text-[16.5px] text-tb-ink placeholder:text-tb-muted focus-visible:outline-none"
          />

          {/* aria-disabled (not disabled) keeps the button focusable so its hint can be read. */}
          <button
            type="button"
            onClick={handleMic}
            aria-label="Dictate a message"
            aria-pressed={listening}
            aria-disabled={micBlocked || undefined}
            aria-describedby={micHint ? micHintId : undefined}
            title={micHint ?? (listening ? "Stop dictation" : "Dictate a message")}
            data-testid="mic-button"
            data-mic-status={micStatus}
            className={[
              "inline-flex size-12 shrink-0 items-center justify-center rounded-full transition-colors",
              FOCUS_RING,
              micBlocked
                ? "cursor-not-allowed text-tb-muted/60"
                : listening
                  ? "bg-tb-tomato text-tb-ink motion-safe:animate-pulse"
                  : "bg-white text-tb-ink hover:bg-tb-cloud-floor",
            ].join(" ")}
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" className="size-5" fill="none">
              <rect x="7" y="2.5" width="6" height="10" rx="3" fill="currentColor" />
              <path
                d="M4.5 9.5a5.5 5.5 0 0 0 11 0M10 15v2.5"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
              {micBlocked && <path d="M3 3l14 14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />}
            </svg>
          </button>

          {/* Fixed width: "Send" -> "Sending…" must not shift the input and mic. */}
          <button
            type="submit"
            disabled={!canSend}
            data-testid="chat-send"
            className={[
              "h-12 w-28 shrink-0 rounded-full bg-tb-ink px-4 text-[15px] font-semibold text-white transition-colors",
              "disabled:cursor-not-allowed disabled:bg-tb-cloud-floor disabled:text-tb-muted",
              FOCUS_RING,
            ].join(" ")}
          >
            {busy === "chat" ? "Sending…" : "Send"}
          </button>
        </div>

        <div className="flex min-h-4 flex-wrap justify-between gap-x-3 px-2 text-[13px] text-tb-muted">
          <p
            id={micHintId}
            role="status"
            data-testid="mic-hint"
            className={micStatus === "error" ? "font-medium text-tb-ink" : undefined}
          >
            {micHint ?? ""}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-pressed={studyMode}
              onClick={() => setStudyMode(!studyMode)}
              title="Study Mode: REBOT tutors step by step and ends with a quick check-in question."
              data-testid="study-mode-toggle"
              className={[
                "group inline-flex items-center gap-2.5 rounded-full py-1 pr-1 pl-3 text-[15px] font-medium text-tb-ink",
                FOCUS_RING,
              ].join(" ")}
            >
              {/* The label stays fixed; aria-pressed carries the on/off state. */}
              Study mode
              <span
                aria-hidden="true"
                className={`relative h-7 w-12 rounded-full transition-colors ${studyMode ? "bg-tb-cobalt" : "bg-tb-cloud-floor"}`}
              >
                <span
                  className={`absolute top-1 size-5 rounded-full bg-white transition-[left] duration-200 ${studyMode ? "left-6" : "left-1"}`}
                />
              </span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

