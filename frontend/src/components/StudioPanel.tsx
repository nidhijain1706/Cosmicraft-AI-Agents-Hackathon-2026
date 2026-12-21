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
  passed: { text: "PASS", className: "bg-tb-mint text-tb-ink" },
  failed: { text: "FAIL", className: "bg-tb-tomato text-tb-ink" },
  fallback: { text: "FALLBACK", className: "bg-tb-sunflower text-tb-ink" },
  completed: { text: "DONE", className: "bg-tb-cloud text-tb-ink" },
  running: { text: "RUNNING", className: "bg-tb-cloud text-tb-ink" },
};

/** File name for the downloaded behavior: letters, digits, `-` and `_` only. */
export function behaviorFileName(behavior: Pick<BehaviorJSON, "behavior_id" | "name">): string {
  const base = (behavior.behavior_id || behavior.name || "reva_behavior")
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
  return `${base || "reva_behavior"}.json`;
}

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-ink";
const BUTTON =
  "rounded-full border px-5 py-2.5 text-[15px] font-semibold transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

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
    <section aria-labelledby="studio-title" data-testid="studio-panel" className="flex flex-col gap-8">
      <div className="flex flex-col gap-5 rounded-[30px] bg-tb-tomato p-6 text-tb-ink sm:p-10">
      <div>
        <h2 id="studio-title" className="font-display text-[34px] leading-[0.95] font-light tracking-[-0.045em] [font-variation-settings:'opsz'_96] sm:text-[40px]">
          Agents that check their own work
        </h2>
        <p className="mt-3 max-w-[46rem] text-[17px]">
          Type an idea. The Author drafts a dance for REVA, the Tester rejects anything unsafe, and the Author tries
          again until it passes.
        </p>
      </div>

      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void generate();
        }}
      >
        <label htmlFor={promptId} className="text-[15px] font-medium">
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
          className={`resize-y rounded-[20px] bg-white px-5 py-4 text-[16.5px] text-tb-ink placeholder:text-tb-muted ${FOCUS_RING}`}
        />
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[15px]">Try:</span>
          {STUDIO_EXAMPLES.map((example) => (
            <button
              key={example}
              type="button"
              onClick={() => chooseExample(example)}
              className={`rounded-full bg-tb-tomato-floor px-4 py-1.5 text-[13px] font-medium text-tb-ink hover:bg-white/40 ${FOCUS_RING}`}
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
            className={`${BUTTON} w-36 border-transparent bg-tb-ink text-white ${FOCUS_RING}`}
          >
            {pending ? "Generating…" : "Generate"}
          </button>
          {pending ? (
            <button
              type="button"
              onClick={cancel}
              data-testid="studio-cancel"
              className={`${BUTTON} border-transparent bg-white text-tb-ink ${FOCUS_RING}`}
            >
              Cancel
            </button>
          ) : (
            <span className="text-[13px]">Ctrl+Enter to generate</span>
          )}
        </div>
      </form>
      </div>

      <p role="status" data-testid="studio-status" className="min-h-5 text-[16.5px] text-tb-ink">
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
          <section aria-labelledby={traceTitleId} data-testid="studio-trace" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id={traceTitleId} className="text-[17px] font-medium text-tb-muted">
                Agent trace
              </h3>
              <span
                data-testid="studio-validation"
                className={`rounded-full px-3 py-1 text-[13px] font-semibold ${
                  result.validation_status === "passed" ? STATUS_BADGES.passed.className : STATUS_BADGES.fallback.className
                }`}
              >
                {result.validation_status === "passed" ? "Tester approved" : "Safe fallback"} · {retries} retr
                {retries === 1 ? "y" : "ies"}
              </span>
            </div>
            {result.trace.length === 0 ? (
              <p className="text-[16.5px] text-tb-muted">No trace was returned for this run.</p>
            ) : (
              <ol className="flex flex-col divide-y divide-tb-cloud-floor">
                {result.trace.map((step, index) => {
                  const badge = STATUS_BADGES[step.status] ?? STATUS_BADGES.completed;
                  const rejected = step.agent === "tester" && step.status === "failed";
                  return (
                    <li
                      key={`${step.step_index}-${index}`}
                      data-testid="studio-trace-step"
                      data-agent={step.agent}
                      data-status={step.status}
                      className="flex flex-col gap-1.5 py-4"
                    >
                      <div className="flex flex-wrap items-center gap-3 text-[16.5px]">
                        <span className="font-medium text-tb-ink">{AGENT_LABELS[step.agent] ?? step.agent}</span>
                        <span className="text-[15px] text-tb-muted">attempt {step.attempt}</span>
                        <span className={`rounded-full px-2.5 py-0.5 text-[13px] font-semibold ${badge.className}`}>
                          {badge.text}
                        </span>
                        <span className="ml-auto text-[15px] tabular-nums text-tb-muted">{step.duration_ms} ms</span>
                      </div>
                      <p className="text-[15px] text-tb-muted">{step.summary}</p>
                      {step.errors.length > 0 && (
                        <div className="text-[15px] text-tb-ink">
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
              <h3 id={jsonTitleId} className="text-[17px] font-medium text-tb-muted">
                BehaviorJSON
              </h3>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => playBehavior(result.behavior)}
                  data-testid="studio-replay"
                  className={`${BUTTON} border-transparent bg-tb-cloud text-tb-ink hover:bg-tb-cloud-floor ${FOCUS_RING}`}
                >
                  Replay on REVA
                </button>
                <button
                  type="button"
                  onClick={() => void copyJson()}
                  data-testid="studio-copy"
                  className={`${BUTTON} border-transparent bg-tb-cloud text-tb-ink hover:bg-tb-cloud-floor ${FOCUS_RING}`}
                >
                  Copy JSON
                </button>
                <button
                  type="button"
                  onClick={downloadJson}
                  data-testid="studio-download"
                  className={`${BUTTON} border-transparent bg-tb-cloud text-tb-ink hover:bg-tb-cloud-floor ${FOCUS_RING}`}
                >
                  Download .json
                </button>
              </div>
            </div>
            <p role="status" data-testid="studio-action-status" className="min-h-4 text-[13px] text-tb-muted">
              {actionNotice}
            </p>
            <pre
              tabIndex={0}
              aria-label="BehaviorJSON"
              data-testid="studio-json"
              className={`max-h-96 overflow-auto rounded-[16px] bg-tb-ink p-5 font-mono-json text-[13px] leading-relaxed text-white ${FOCUS_RING}`}
            >
              <code>{json}</code>
            </pre>
          </section>
        </>
      )}
    </section>
  );
}
