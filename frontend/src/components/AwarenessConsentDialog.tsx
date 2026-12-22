"use client";

/**
 * The consent dialog shown before Focus Cam (#61) or Screen Watch (#62) is
 * turned on for the first time: what it notices, what stays private, a note
 * for under-18s and shared devices, and "Not now". Keyboard stays inside;
 * Escape is "Not now".
 */

import Link from "next/link";
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";
const BUTTON = "rounded-full px-5 py-2.5 text-[16.5px] font-medium transition-colors";
const LINK = "font-medium text-tb-ink underline decoration-tb-cloud-floor decoration-2 underline-offset-4";

export function AwarenessConsentDialog({
  title,
  acceptLabel,
  guardianNote,
  privacyHref,
  testIdPrefix,
  onClose,
  children,
}: {
  title: string;
  acceptLabel: string;
  guardianNote: ReactNode;
  privacyHref: string;
  /** `focus-cam` gives `focus-cam-consent`, `focus-cam-consent-accept`, ... */
  testIdPrefix: string;
  onClose: (accepted: boolean) => void;
  children: ReactNode;
}) {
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
        data-testid={`${testIdPrefix}-consent`}
        onKeyDown={handleKeyDown}
        className="flex max-h-[calc(100dvh-2rem)] w-[560px] max-w-full flex-col gap-4 overflow-y-auto rounded-[28px] bg-white p-7 text-[16.5px] leading-relaxed text-tb-ink shadow-[0_18px_48px_rgba(18,26,51,0.22)]"
      >
        <h2 id={titleId} className="text-[26px] font-semibold tracking-[-0.02em]">
          {title}
        </h2>
        {children}
        <p className="rounded-[16px] bg-tb-sunflower-tint px-4 py-3" data-testid={`${testIdPrefix}-guardian-note`}>
          {guardianNote}
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            ref={accept}
            type="button"
            onClick={() => onClose(true)}
            data-testid={`${testIdPrefix}-consent-accept`}
            className={`${BUTTON} bg-tb-ink text-white hover:bg-tb-ink/85 ${FOCUS_RING}`}
          >
            {acceptLabel}
          </button>
          <button
            type="button"
            onClick={() => onClose(false)}
            data-testid={`${testIdPrefix}-consent-cancel`}
            className={`${BUTTON} bg-tb-cloud text-tb-ink hover:bg-tb-cloud-floor ${FOCUS_RING}`}
          >
            Not now
          </button>
          <Link href={privacyHref} className={`${LINK} text-[15px]`}>
            Privacy details
          </Link>
        </div>
      </div>
    </div>
  );
}
