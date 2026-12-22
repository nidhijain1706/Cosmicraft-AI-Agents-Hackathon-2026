"use client";

/**
 * The Focus Cam card on the Focus page (#61): off by default, a plain-language
 * consent dialog before the first use, a visible "Camera on" light with
 * one-click Pause and Turn off, and a clear note while a break or a game has
 * paused it. What it notices and how it stays private:
 * docs/FOCUS_AWARENESS_PRIVACY.md and the /privacy page.
 */

import Link from "next/link";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { useFocusAwareness } from "@/lib/useFocusAwareness";

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";
const BUTTON = "rounded-full px-5 py-2.5 text-[16.5px] font-medium transition-colors";
const LINK = "font-medium text-tb-ink underline decoration-tb-cloud-floor decoration-2 underline-offset-4";

export function FocusCameraControl() {
  const awareness = useFocusAwareness();
  const [consentOpen, setConsentOpen] = useState(false);
  const turnOnButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  if (!awareness) return null;
  const { camState, camError, pausedFor } = awareness;

  function handleTurnOn() {
    if (!awareness) return;
    if (awareness.hasConsent()) void awareness.turnOn();
    else setConsentOpen(true);
  }

  function closeConsent(accepted: boolean) {
    setConsentOpen(false);
    if (accepted && awareness) {
      awareness.giveConsent();
      void awareness.turnOn();
      // The button is replaced while the camera starts: keep the keyboard in this card.
      heading.current?.focus();
    } else {
      turnOnButton.current?.focus();
    }
  }

  const isOn = camState === "on";
  return (
    <section
      aria-labelledby={headingId}
      data-testid="focus-cam-card"
      data-state={camState}
      className="flex flex-col gap-4 rounded-[24px] bg-tb-cobalt-tint p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 ref={heading} id={headingId} tabIndex={-1} className="text-[22px] font-semibold tracking-[-0.01em] text-tb-ink outline-none">
          Focus Cam
        </h2>
        {isOn && (
          <span
            role="status"
            data-testid="focus-cam-indicator"
            className="inline-flex items-center gap-2 rounded-full bg-white px-3 py-1 text-[14px] font-semibold text-tb-ink"
          >
            <span aria-hidden="true" className="size-2.5 rounded-full bg-tb-tomato motion-safe:animate-pulse" />
            Camera on
          </span>
        )}
      </div>

      <p className="text-[16.5px] leading-relaxed text-tb-ink" data-testid="focus-cam-status">
        {statusText(camState, pausedFor)}
      </p>

      {camError && (
        <p role="alert" data-testid="focus-cam-error" className="rounded-[16px] bg-white px-4 py-3 text-[15px] text-tb-ink">
          {camError}
        </p>
      )}

      <div className="flex flex-wrap gap-3">
        {camState === "off" && (
          <button
            ref={turnOnButton}
            type="button"
            onClick={handleTurnOn}
            data-testid="focus-cam-on"
            className={`${BUTTON} bg-tb-ink text-white hover:bg-tb-ink/85 ${FOCUS_RING}`}
          >
            {camError ? "Try again" : "Turn on Focus Cam"}
          </button>
        )}
        {camState === "starting" && (
          <button type="button" aria-disabled="true" className={`${BUTTON} bg-tb-ink/60 text-white ${FOCUS_RING}`}>
            Starting…
          </button>
        )}
        {isOn && (
          <button
            type="button"
            onClick={awareness.pause}
            data-testid="focus-cam-pause"
            className={`${BUTTON} bg-white text-tb-ink hover:bg-tb-cloud ${FOCUS_RING}`}
          >
            Pause
          </button>
        )}
        {camState === "paused" && (
          <button
            type="button"
            onClick={awareness.resume}
            data-testid="focus-cam-resume"
            className={`${BUTTON} bg-tb-ink text-white hover:bg-tb-ink/85 ${FOCUS_RING}`}
          >
            Resume
          </button>
        )}
        {camState !== "off" && (
          <button
            type="button"
            onClick={awareness.turnOff}
            data-testid="focus-cam-off"
            className={`${BUTTON} bg-white text-tb-ink hover:bg-tb-cloud ${FOCUS_RING}`}
          >
            Turn off
          </button>
        )}
      </div>

      <p className="text-[14px] text-tb-muted">
        Video stays on this device, and nothing is recorded.{" "}
        <Link href="/privacy#focus-cam" className={LINK}>
          How Focus Cam works
        </Link>
      </p>

      {consentOpen && <ConsentDialog onClose={closeConsent} />}
    </section>
  );
}

function statusText(state: string, pausedFor: "break" | "game" | null): string {
  switch (state) {
    case "starting":
      return "Starting Focus Cam…";
    case "on":
      return "REVA is keeping you company. She'll only check in if you look like you need it.";
    case "paused":
      return "Focus Cam is paused. The camera is off until you resume.";
    case "auto_paused":
      return pausedFor === "game"
        ? "Paused while you play. The camera is off and comes back after your game."
        : "Paused for your break. The camera is off and comes back when the break ends.";
    default:
      return "Off. Turn it on and REVA can notice when you look sleepy, step away or pick up your phone, and check in kindly.";
  }
}

/** Shown before the first time Focus Cam turns on. */
function ConsentDialog({ onClose }: { onClose: (accepted: boolean) => void }) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const accept = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    accept.current?.focus();
  }, []);

  // Keep the keyboard inside the dialog; Escape is "Not now".
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose(false);
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...(box.current?.querySelectorAll<HTMLElement>("button, a[href]") ?? [])];
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-tb-ink/40 p-4"
      // A click on the dimmed backdrop mustn't move focus out (Tab would then reach the page behind).
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) event.preventDefault();
      }}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="focus-cam-consent"
        onKeyDown={handleKeyDown}
        className="flex max-h-[calc(100dvh-2rem)] w-[560px] max-w-full flex-col gap-4 overflow-y-auto rounded-[28px] bg-white p-7 text-[16.5px] leading-relaxed text-tb-ink shadow-[0_18px_48px_rgba(18,26,51,0.22)]"
      >
        <h2 id={titleId} className="text-[26px] font-semibold tracking-[-0.02em]">
          Turn on Focus Cam?
        </h2>
        <p>Focus Cam lets REVA notice a few things and check in kindly. It looks for:</p>
        <ul className="list-disc space-y-1 pl-6">
          <li>being away from your desk</li>
          <li>sleepy eyes or a drooping head</li>
          <li>yawning a few times in a row</li>
          <li>your head turned away for a while</li>
          <li>using your phone with your head down</li>
        </ul>
        <p>
          <strong className="font-semibold">Your video never leaves this device.</strong> Everything is worked out in
          your browser. REVA never records, saves or uploads video or pictures. When she checks in, she sends only
          what kind of check-in it is (like &ldquo;sleepy&rdquo;) and for how long.
        </p>
        <p>
          You&rsquo;re in charge: a &ldquo;Camera on&rdquo; light shows while it&rsquo;s on, and Pause or Turn off
          takes one click. It pauses itself during breaks and games, and it never costs you coins or your streak.
          The first time, your browser downloads the face model (a few megabytes, no video goes out).
        </p>
        <p className="rounded-[16px] bg-tb-sunflower-tint px-4 py-3" data-testid="focus-cam-guardian-note">
          <strong className="font-semibold">Under 18, or on a school or family device?</strong> Please check with a
          parent, guardian or teacher before you turn on the camera.
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            ref={accept}
            type="button"
            onClick={() => onClose(true)}
            data-testid="focus-cam-consent-accept"
            className={`${BUTTON} bg-tb-ink text-white hover:bg-tb-ink/85 ${FOCUS_RING}`}
          >
            Turn on Focus Cam
          </button>
          <button
            type="button"
            onClick={() => onClose(false)}
            data-testid="focus-cam-consent-cancel"
            className={`${BUTTON} bg-tb-cloud text-tb-ink hover:bg-tb-cloud-floor ${FOCUS_RING}`}
          >
            Not now
          </button>
          <Link href="/privacy#focus-cam" className={`${LINK} text-[15px]`}>
            Privacy details
          </Link>
        </div>
      </div>
    </div>
  );
}
