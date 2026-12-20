"use client";

/**
 * REVA Studio (PRD FR-18, AC-2): describe a behavior in plain English and
 * inspect how the agents built it.
 *
 * - Sends the prompt (and the selected mood) to `POST /v1/studio/generate`.
 * - Agent Trace Viewer: every step in order (Memory, Personality, Author,
 *   Tester), with the Tester's PASS/FAIL and the errors the Author retried on.
 * - Plays the final behavior on the robot, with a Replay button.
 * - Shows the raw hardware-portable BehaviorJSON with Copy and Download.
 *
 * The endpoint isn't streamed, so the trace appears when the run finishes.
 */

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { describeRequestError, useRevaSession } from "@/components/RevaSession";
import { generateStudioBehavior } from "@/lib/api";
import type { AgentName, AgentStepStatus, BehaviorJSON, StudioGenerateResponse } from "@/types/reva";

export const STUDIO_PROMPT_MAX_LENGTH = 500;

export const STUDIO_EXAMPLES = [
  "disco strobe party",
  "Tilt 90 degrees upside down and snap back!",
  "A calm, sleepy goodnight wave",
  "Celebrate finishing my homework",
] as const;

const AGENT_LABELS: Readonly<Record<AgentName, string>> = {
  memory: "Memory",
  personality: "Personality",
  author: "Author",
  tester: "Tester",
  orchestrator: "Orchestrator",
};

const STATUS_BADGES: Readonly<Record<AgentStepStatus, { text: string; className: string }>> = {
  passed: { text: "PASS", className: "border-emerald-400/50 bg-emerald-400/10 text-emerald-200" },
  failed: { text: "FAIL", className: "border-rose-400/60 bg-rose-400/10 text-rose-200" },
  fallback: { text: "FALLBACK", className: "border-amber-400/60 bg-amber-400/10 text-amber-200" },
  completed: { text: "DONE", className: "border-slate-600 bg-slate-800 text-slate-300" },
  running: { text: "RUNNING", className: "border-sky-400/50 bg-sky-400/10 text-sky-200" },
};

/** File name for the downloaded behavior: letters, digits, `-` and `_` only. */
export function behaviorFileName(behavior: Pick<BehaviorJSON, "behavior_id" | "name">): string {
  const base = (behavior.behavior_id || behavior.name || "reva_behavior")
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
  return `${base || "reva_behavior"}.json`;
}

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400";
const BUTTON =
  "rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

type RunState =
  | { status: "idle" }
  | { status: "pending"; prompt: string }
  | { status: "done"; result: StudioGenerateResponse }
  | { status: "error"; message: string };

export function StudioPanel() {
  const { sessionId, mood, playBehavior } = useRevaSession();
  const promptId = useId();
  const traceTitleId = useId();
  const jsonTitleId = useId();

  const [prompt, setPrompt] = useState("");
  const [run, setRun] = useState<RunState>({ status: "idle" });
  const [actionNotice, setActionNotice] = useState("");
  const controllerRef = useRef<AbortController | null>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);

  // Abort a run in flight when the panel goes away.
  useEffect(() => () => controllerRef.current?.abort(), []);

  const pending = run.status === "pending";

  async function generate(text = prompt) {
    const trimmed = text.trim();
    if (!trimmed || pending) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setRun({ status: "pending", prompt: trimmed });
    setActionNotice("");
    try {
      const result = await generateStudioBehavior(
        { session_id: sessionId, prompt: trimmed, mood },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setRun({ status: "done", result });
      playBehavior(result.behavior);
    } catch (error) {
      if (controller.signal.aborted) return;
      setRun({ status: "error", message: describeRequestError(error) });
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  }

  /** Give up on a run that's taking too long; the prompt stays for a retry. */
  function cancel() {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setRun({ status: "error", message: "Cancelled. Edit your idea or try again." });
  }

  function chooseExample(example: string) {
    setPrompt(example);
    promptRef.current?.focus();
  }

  function onPromptKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Ctrl/Cmd+Enter generates; plain Enter adds a new line.
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void generate();
    }
  }

  const result = run.status === "done" ? run.result : null;
  const json = result ? JSON.stringify(result.behavior, null, 2) : "";

  async function copyJson() {
    if (!json) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard API unavailable");
      await navigator.clipboard.writeText(json);
      setActionNotice("Copied the BehaviorJSON to your clipboard.");
    } catch {
      setActionNotice("Couldn't copy here. Select the JSON below and copy it by hand.");
    }
  }

  function downloadJson() {
    if (!result) return;
    try {
      const blob = new Blob([`${json}\n`], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = behaviorFileName(result.behavior);
      document.body.appendChild(link);
      link.click();
      link.remove();
      // Give the browser a moment to start the download before freeing the URL.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setActionNotice(`Downloaded ${link.download}.`);
    } catch {
      setActionNotice("Couldn't start the download in this browser.");
    }
  }

  const retries = result?.retry_count ?? 0;

  return (
    <section aria-labelledby="studio-title" data-testid="studio-panel" className="flex flex-col gap-4">
      <div>
        <h2 id="studio-title" className="text-base font-semibold text-slate-100">
          REVA Studio
        </h2>
        <p className="text-sm text-slate-400">
          Describe a behavior in plain English. The Author agent drafts it, the Tester checks it for safety, and you
          can watch every retry.
        </p>
      </div>

      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void generate();
        }}
      >
        <label htmlFor={promptId} className="text-xs uppercase tracking-wide text-slate-400">
          Behavior prompt
        </label>
        <textarea
          id={promptId}
          ref={promptRef}
          value={prompt}
          rows={3}
          maxLength={STUDIO_PROMPT_MAX_LENGTH}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={onPromptKeyDown}
          placeholder="e.g. Make REVA throw an intense flashing disco strobe!"
          data-testid="studio-prompt"
          className={`resize-y rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 ${FOCUS_RING}`}
        />
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-400">Try:</span>
          {STUDIO_EXAMPLES.map((example) => (
            <button
              key={example}
              type="button"
              onClick={() => chooseExample(example)}
              className={`rounded-full border border-slate-700 bg-slate-800 px-2.5 py-0.5 text-xs text-slate-300 hover:border-slate-500 hover:text-slate-100 ${FOCUS_RING}`}
            >
              {example}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            aria-disabled={pending || !prompt.trim() || undefined}
            aria-busy={pending}
            data-testid="studio-generate"
            className={`${BUTTON} w-32 border-violet-400/50 bg-violet-400/10 text-violet-100 hover:bg-violet-400/20 ${FOCUS_RING}`}
          >
            {pending ? "Generating…" : "Generate"}
          </button>
          {pending ? (
            <button
              type="button"
              onClick={cancel}
              data-testid="studio-cancel"
              className={`${BUTTON} border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 ${FOCUS_RING}`}
            >
              Cancel
            </button>
          ) : (
            <span className="text-xs text-slate-500">Ctrl+Enter to generate</span>
          )}
        </div>
      </form>

      <p role="status" data-testid="studio-status" className="min-h-5 text-sm text-slate-300">
        {run.status === "pending"
          ? "The agents are working: Memory, Personality, Author, then Tester…"
          : run.status === "error"
            ? run.message
            : result
              ? result.validation_status === "fallback"
                ? "The Tester never approved a draft, so REVA played the safe fallback behavior."
                : retries > 0
                  ? `The Tester caught ${retries} unsafe draft${retries === 1 ? "" : "s"}; the Author fixed ${retries === 1 ? "it" : "them"}. Passed after ${retries} retr${retries === 1 ? "y" : "ies"}.`
                  : "Passed the Tester on the first try."
              : ""}
      </p>

      {result && (
        <>
          <section aria-labelledby={traceTitleId} data-testid="studio-trace" className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id={traceTitleId} className="text-sm font-semibold text-slate-100">
                Agent trace
              </h3>
              <span
                data-testid="studio-validation"
                className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${
                  result.validation_status === "passed" ? STATUS_BADGES.passed.className : STATUS_BADGES.fallback.className
                }`}
              >
                {result.validation_status === "passed" ? "Tester approved" : "Safe fallback"} · {retries} retr
                {retries === 1 ? "y" : "ies"}
              </span>
            </div>
            {result.trace.length === 0 ? (
              <p className="text-sm text-slate-400">No trace was returned for this run.</p>
            ) : (
              <ol className="flex flex-col gap-2">
                {result.trace.map((step, index) => {
                  const badge = STATUS_BADGES[step.status] ?? STATUS_BADGES.completed;
                  const rejected = step.agent === "tester" && step.status === "failed";
                  return (
                    <li
                      key={`${step.step_index}-${index}`}
                      data-testid="studio-trace-step"
                      data-agent={step.agent}
                      data-status={step.status}
                      className={`flex flex-col gap-1 rounded-xl border px-3 py-2 ${
                        rejected ? "border-rose-400/40 bg-rose-400/5" : "border-slate-800 bg-slate-900"
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-semibold text-slate-100">{AGENT_LABELS[step.agent] ?? step.agent}</span>
                        <span className="text-xs text-slate-400">attempt {step.attempt}</span>
                        <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${badge.className}`}>
                          {badge.text}
                        </span>
                        <span className="ml-auto font-mono text-xs tabular-nums text-slate-500">{step.duration_ms} ms</span>
                      </div>
                      <p className="text-sm text-slate-300">{step.summary}</p>
                      {step.errors.length > 0 && (
                        <div className="text-xs text-rose-200">
                          <p className="font-semibold">{rejected ? "Retry reason:" : "Errors:"}</p>
                          <ul className="list-disc pl-5">
                            {step.errors.map((error, errorIndex) => (
                              <li key={errorIndex} className="break-words">
                                {error}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          <section aria-labelledby={jsonTitleId} className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id={jsonTitleId} className="text-sm font-semibold text-slate-100">
                BehaviorJSON
              </h3>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => playBehavior(result.behavior)}
                  data-testid="studio-replay"
                  className={`${BUTTON} border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 ${FOCUS_RING}`}
                >
                  Replay on REVA
                </button>
                <button
                  type="button"
                  onClick={() => void copyJson()}
                  data-testid="studio-copy"
                  className={`${BUTTON} border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 ${FOCUS_RING}`}
                >
                  Copy JSON
                </button>
                <button
                  type="button"
                  onClick={downloadJson}
                  data-testid="studio-download"
                  className={`${BUTTON} border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 ${FOCUS_RING}`}
                >
                  Download .json
                </button>
              </div>
            </div>
            <p role="status" data-testid="studio-action-status" className="min-h-4 text-xs text-slate-400">
              {actionNotice}
            </p>
            <pre
              tabIndex={0}
              aria-label="BehaviorJSON"
              data-testid="studio-json"
              className={`max-h-80 overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-200 ${FOCUS_RING}`}
            >
              <code>{json}</code>
            </pre>
          </section>
        </>
      )}
    </section>
  );
}
