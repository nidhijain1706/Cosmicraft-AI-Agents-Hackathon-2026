"use client";

/**
 * Focus Awareness in the app shell (#61, #62): the provider that runs the
 * check-in engine (Focus Cam and Screen Watch) for every page, and the card that shows REBOT's open check-in with
 * its buttons (beside REBOT on Focus, and as a small card on other pages; the
 * Study chat shows the same buttons under her message).
 */

import { useEffect, useRef } from "react";

import { useActivityLock } from "@/components/activityLock";
import { useRebotSession, useRebotStreaks } from "@/components/RebotSession";
import { useOpenWorkspaceTab } from "@/components/layout/workspaceNav";
import type { AwarenessSignalEvent } from "@/lib/checkInEngine";
import type { FocusCamDetector } from "@/lib/focusCamDetector";
import type { ScreenWatcher, ScreenWatchMode } from "@/lib/screenWatcher";
import type { SiteCategory } from "@/lib/siteLists";
import {
  FocusAwarenessContext,
  useFocusAwareness,
  useFocusAwarenessController,
  type ActiveCheckIn,
} from "@/lib/useFocusAwareness";
import type { AwarenessQuickReply } from "@/types/rebot";

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";

export function FocusAwarenessProvider({
  children,
  createDetector,
  createScreenWatcher,
}: {
  children: React.ReactNode;
  /** Tests pass a fake camera. */
  createDetector?: (onSignal: (event: AwarenessSignalEvent) => void, onCameraLost: () => void) => FocusCamDetector;
  /** Tests pass a fake extension / page visibility. */
  createScreenWatcher?: (
    onSignal: (event: AwarenessSignalEvent) => void,
    categorize: (hostname: string) => SiteCategory,
    onModeChange: (mode: ScreenWatchMode) => void,
  ) => ScreenWatcher;
}) {
  const { sessionId, busy, addMessage, editMessage, playBehavior, sayAloud } = useRebotSession();
  const { streak } = useRebotStreaks();
  const { gameActive, focusBreakActive, studyBreakActive, requestBreak } = useActivityLock();
  const openTab = useOpenWorkspaceTab();
  const pausedFor = gameActive ? "game" : focusBreakActive || studyBreakActive ? "break" : null;
  const value = useFocusAwarenessController({
    sessionId,
    busy: busy !== null,
    pausedFor,
    minutesStudiedToday: streak?.today_minutes ?? 0,
    addMessage,
    editMessage,
    playBehavior,
    sayAloud,
    openTab,
    requestBreak,
    createDetector,
    createScreenWatcher,
  });
  return (
    <FocusAwarenessContext.Provider value={value}>
      {children}
      {/* Pages stay mounted but hidden, so a check-in is also announced from here, on any page. */}
      <p role="status" className="sr-only" data-testid="checkin-announcer">
        {value.checkIn ? `REBOT asks: ${value.checkIn.text}` : ""}
      </p>
    </FocusAwarenessContext.Provider>
  );
}

/** REBOT's check-in buttons. Shared by the chat, the Focus page and the card on other pages. */
export function CheckInButtons({
  replies,
  onPick,
  testIdPrefix,
}: {
  replies: readonly AwarenessQuickReply[];
  onPick: (reply: AwarenessQuickReply) => void;
  testIdPrefix: string;
}) {
  return (
    <div role="group" aria-label="Answer REBOT" className="flex flex-wrap gap-2">
      {replies.map((reply) => (
        <button
          key={reply.id}
          type="button"
          onClick={() => onPick(reply)}
          data-testid={`${testIdPrefix}-${reply.id}`}
          className={[
            "rounded-full px-4 py-2 text-[15px] font-semibold text-tb-ink transition-colors",
            reply.action === "false_alarm"
              ? "bg-white ring-1 ring-tb-cloud-floor hover:bg-tb-cloud"
              : "bg-tb-cobalt-tint hover:bg-tb-cobalt/20",
            FOCUS_RING,
          ].join(" ")}
        >
          {reply.label}
        </button>
      ))}
    </div>
  );
}

function CheckInBody({ checkIn, testId }: { checkIn: ActiveCheckIn; testId: string }) {
  const awareness = useFocusAwareness();
  return (
    <>
      <p className="text-[16.5px] leading-snug font-medium text-tb-ink" data-testid={`${testId}-text`}>
        {checkIn.text}
      </p>
      <CheckInButtons replies={checkIn.replies} onPick={(reply) => awareness?.respond(reply)} testIdPrefix={`${testId}-reply`} />
    </>
  );
}

/** Beside REBOT on the Focus page: her open check-in, so there's no need to switch pages. */
export function FocusCheckInCard() {
  const checkIn = useFocusAwareness()?.checkIn;
  const cardRef = useRef<HTMLElement>(null);
  const checkInId = checkIn?.messageId;
  // The card sits at the top of REBOT's column; if the student has scrolled down
  // (to the Focus Cam controls, say), bring the new question into view. "nearest"
  // doesn't move anything when it's already on screen.
  useEffect(() => {
    if (!checkInId) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    cardRef.current?.scrollIntoView?.({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
  }, [checkInId]);
  if (!checkIn) return null;
  return (
    <section
      ref={cardRef}
      aria-label="REBOT is checking in"
      data-testid="checkin-focus"
      className="flex w-full flex-col gap-3 rounded-[24px] bg-tb-sunflower-tint p-5 motion-safe:animate-[games-pop_240ms_ease-out_both]"
    >
      <CheckInBody checkIn={checkIn} testId="checkin-focus" />
    </section>
  );
}

/**
 * On the other pages (not Focus or Study, which show it already), a small card
 * so a check-in reaches the student wherever they are. Hidden during a Study
 * break (the Break window sits in the same corner).
 */
export function CheckInToast({ hidden }: { hidden: boolean }) {
  const awareness = useFocusAwareness();
  const checkIn = awareness?.checkIn;
  if (!checkIn || hidden || awareness.pausedFor === "break") return null;
  return (
    <section
      aria-label="REBOT is checking in"
      data-testid="checkin-toast"
      className="fixed right-6 bottom-6 z-40 flex w-[360px] max-w-[calc(100vw-2rem)] flex-col gap-3 rounded-[24px] bg-white p-5 shadow-[0_18px_48px_rgba(18,26,51,0.22)] max-lg:bottom-24 motion-safe:animate-[games-pop_240ms_ease-out_both]"
    >
      <p className="text-[13px] font-semibold tracking-wide text-tb-muted uppercase">REBOT</p>
      <CheckInBody checkIn={checkIn} testId="checkin-toast" />
    </section>
  );
}
