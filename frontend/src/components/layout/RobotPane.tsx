"use client";

/**
 * The REVA dock (Toy Box shell): a small live REVA that reacts to the whole
 * app, and the mood, Surprise Me, voice and mute controls in a popover.
 *
 * It is the only `MoodAndTriggerBar` in the app. The behavior player lives in
 * `RevaSessionProvider`, so chat replies, the proactive greeting and Surprise
 * Me all drive this one robot. It also wears what the student owns and wears
 * in the Wardrobe, plus anything being tried on.
 *
 * Desktop: a card at the bottom of the left nav, the controls open upward.
 * Phones: a round REVA button above the tab bar.
 */

import { useEffect, useId, useRef, useState } from "react";

import { MoodAndTriggerBar } from "@/components/MoodAndTriggerBar";
import { useRevaRobot, useRevaSession, useRevaStore } from "@/components/RevaSession";
import { RevaAvatar } from "@/components/reva3d/RevaAvatar";

/** The dock's one-line status: what REVA is doing right now. */
export function dockStatus(options: {
  busy: "chat" | "surprise" | null;
  speaking: boolean;
  /** Whether the reply is being read out loud (voice replies on). */
  aloud?: boolean;
  eyes: string;
}): { title: string; detail: string } {
  if (options.busy === "chat") return { title: "Thinking", detail: "Working on a reply" };
  if (options.busy === "surprise") return { title: "Thinking", detail: "Picking a surprise" };
  if (options.speaking) {
    return { title: "Talking", detail: options.aloud ? "Reading the reply aloud" : "Acting out the reply" };
  }
  return { title: "REVA", detail: `Looks ${options.eyes}` };
}

export function RobotPane({
  className = "relative",
  compact = false,
}: {
  className?: string;
  /** Desktop rail collapsed: just the round REVA, like on phones. */
  compact?: boolean;
}) {
  const { pose, speaking } = useRevaRobot();
  const { busy, speech } = useRevaSession();
  const { displayedWearables, previewing } = useRevaStore();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef<HTMLElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const status = dockStatus({ busy, speaking, aloud: speech.speaking, eyes: pose.eyes });

  // Close the controls on Escape or a click outside the dock.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onPointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  return (
    <section ref={rootRef} aria-labelledby="robot-pane-title" className={className}>
      <h2 id="robot-pane-title" className="sr-only">
        Simulated REVA robot
      </h2>

      <div
        id={panelId}
        hidden={!open}
        className="absolute bottom-[calc(100%+12px)] left-0 z-30 w-[min(360px,calc(100vw-32px))] rounded-[24px] bg-white p-4 text-tb-ink shadow-[0_0_0_1px_var(--tb-cloud-floor)] max-lg:right-0 max-lg:left-auto"
      >
        <MoodAndTriggerBar />
      </div>

      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className={`flex w-full items-center gap-3 rounded-[24px] bg-white p-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt max-lg:size-14 max-lg:justify-center max-lg:rounded-full max-lg:p-0 ${
          compact ? "lg:size-16 lg:justify-center lg:rounded-full lg:p-0" : ""
        }`}
      >
        <span
          data-testid="robot-stage"
          className={`relative block size-16 shrink-0 overflow-hidden rounded-full bg-tb-cloud max-lg:size-12 ${compact ? "lg:size-14" : ""}`}
        >
          <RevaAvatar
            eyes={pose.eyes}
            tiltDeg={pose.tiltDeg}
            color={pose.color}
            transitionMs={pose.transitionMs}
            speaking={speaking}
            wearables={displayedWearables}
            framing="bust"
            shadow={false}
            className="absolute inset-0 size-full"
          />
        </span>
        <span className={`min-w-0 max-lg:sr-only ${compact ? "lg:sr-only" : ""}`}>
          <span className="block text-[15px] font-medium">{status.title}</span>
          <span className="block truncate text-[13px] text-tb-muted">{status.detail}</span>
          <span className="sr-only">. Open mood and sound controls.</span>
        </span>
      </button>

      {previewing && (
        <p
          data-testid="preview-pill"
          role="status"
          className={`absolute -top-3 right-0 -translate-y-full rounded-full bg-tb-mint px-3 py-1 text-[13px] font-semibold whitespace-nowrap text-tb-ink lg:right-auto ${
            compact ? "lg:left-0" : "lg:left-1/2 lg:-translate-x-1/2"
          }`}
        >
          Previewing, not bought yet
        </p>
      )}
    </section>
  );
}
