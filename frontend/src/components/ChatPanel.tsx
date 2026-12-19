"use client";

/**
 * Chat tab (PRD FR-10): the transcript, streamed agent progress and the
 * composer with optional dictation (FR-16).
 *
 * Replies stream from `POST /v1/chat/stream`; the shared session plays each
 * reply's behavior on the robot. Typed chat never depends on the microphone:
 * when speech is unsupported or blocked, the mic button only explains why.
 */

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { MOODS, useRevaSession, type ChatMessage } from "@/components/RevaSession";
import type { AgentStepStatus, AgentTraceStep } from "@/types/reva";

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400";

const STEP_MARKS: Record<AgentStepStatus, string> = {
  running: "…",
  passed: "✓",
  completed: "✓",
  failed: "✗",
  fallback: "↺",
};

function StepList({ steps }: { steps: AgentTraceStep[] }) {
  if (steps.length === 0) return null;
  // Visual progress only: screen readers get the reply itself, not every step.
  return (
    <ul aria-hidden="true" className="mt-2 flex flex-wrap gap-1.5" data-testid="agent-steps">
      {steps.map((step) => (
        <li
          key={`${step.step_index}-${step.agent}-${step.attempt}`}
          title={step.summary}
          className={[
            "rounded-full border px-2 py-0.5 text-xs capitalize",
            step.status === "failed"
              ? "border-rose-400/50 text-rose-200"
              : step.status === "fallback"
                ? "border-amber-400/50 text-amber-200"
                : "border-slate-700 text-slate-300",
          ].join(" ")}
        >
          {step.agent}
          {step.attempt > 1 ? ` #${step.attempt}` : ""} {STEP_MARKS[step.status] ?? ""}
        </li>
      ))}
    </ul>
  );
}

function pendingLabel(message: ChatMessage): string {
  if (message.kind === "greeting") return "REVA is waking up…";
  if (message.kind === "surprise") return "REVA is cooking up a surprise…";
  return "REVA is thinking…";
}

function MessageBubble({ message }: { message: ChatMessage }) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end" data-testid="chat-message" data-role="user">
        <p
          className={[
            "max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md px-4 py-2 text-sm",
            message.kind === "surprise"
              ? "border border-fuchsia-400/40 bg-fuchsia-400/10 text-fuchsia-100"
              : "bg-sky-500/20 text-sky-50",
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
      className="flex justify-start"
      data-testid="chat-message"
      data-role="reva"
      data-kind={message.kind}
      data-status={message.status}
    >
      <div
        className={[
          "max-w-[85%] rounded-2xl rounded-bl-md border px-4 py-2 text-sm",
          message.status === "error"
            ? "border-rose-400/40 bg-rose-400/10 text-rose-50"
            : "border-slate-700 bg-slate-800/80 text-slate-100",
        ].join(" ")}
      >
        <p className="whitespace-pre-wrap break-words">
          <span className="sr-only">REVA: </span>
          {waiting ? (
            <span className="animate-pulse text-slate-400">{pendingLabel(message)}</span>
          ) : (
            message.text
          )}
        </p>
        {message.validation === "fallback" && (
          <p
            className="mt-1.5 text-xs text-amber-200"
            data-testid="fallback-badge"
            title="The agents couldn't validate a new animation, so REVA used its safe default one."
          >
            Safe fallback animation
          </p>
        )}
        {message.status === "pending" && <StepList steps={message.steps ?? []} />}
      </div>
    </div>
  );
}

const MIC_UNSUPPORTED = "Voice input isn't supported in this browser. You can still type.";

/** How close to the bottom (px) still counts as "following the conversation". */
const STICKY_SCROLL_PX = 48;

export function ChatPanel() {
  const { messages, busy, mood, sendMessage, speech } = useRevaSession();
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
  const moodLabel = MOODS.find((m) => m.value === mood)?.label;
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
        aria-label="Conversation with REVA"
        className="flex max-h-[60vh] min-h-64 flex-1 flex-col gap-3 overflow-y-auto pr-1 lg:max-h-none"
        data-testid="chat-log"
      >
        {messages.length === 0 ? (
          <p className="m-auto text-sm text-slate-400">Say hi to REVA to get started.</p>
        ) : (
          messages.map((message) => <MessageBubble key={message.id} message={message} />)
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex shrink-0 flex-col gap-1.5" aria-label="Message REVA">
        <div className="flex items-end gap-2">
          <label htmlFor={inputId} className="sr-only">
            Message REVA
          </label>
          <textarea
            id={inputId}
            ref={inputRef}
            rows={2}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={listening ? "Listening…" : "Ask REVA anything…"}
            data-testid="chat-input"
            className="min-h-11 flex-1 resize-none rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus-visible:border-sky-400 focus-visible:outline-none"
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
              "inline-flex size-11 shrink-0 items-center justify-center rounded-xl border transition-colors",
              FOCUS_RING,
              micBlocked
                ? "cursor-not-allowed border-slate-800 bg-slate-900 text-slate-600"
                : listening
                  ? "animate-pulse border-rose-400/70 bg-rose-400/20 text-rose-100"
                  : "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700",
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
              "h-11 w-26 shrink-0 rounded-xl bg-sky-500 px-3 text-sm font-semibold text-slate-950 transition-colors",
              "hover:bg-sky-400 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400",
              FOCUS_RING,
            ].join(" ")}
          >
            {busy === "chat" ? "Sending…" : "Send"}
          </button>
        </div>

        <div className="flex min-h-4 flex-wrap justify-between gap-x-3 text-xs text-slate-400">
          <p
            id={micHintId}
            role="status"
            data-testid="mic-hint"
            className={micStatus === "error" ? "text-amber-200" : undefined}
          >
            {micHint ?? ""}
          </p>
          {moodLabel && <p data-testid="chat-mood">Mood: {moodLabel}</p>}
        </div>
      </form>
    </div>
  );
}
