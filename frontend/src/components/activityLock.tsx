"use client";

/**
 * Focus sprints and Simon Says both drive the same robot, so only one can run
 * at a time: while a sprint is running or paused, Simon Says can't start, and
 * the other way around. A break between sprints doesn't block Simon Says (it's
 * a good way to spend one).
 *
 * They live on different pages (Focus and Games), so the two flags are shared
 * here instead of inside one panel. Pages stay mounted, so the lock holds
 * across navigation.
 *
 * Breaks are shared here too: Focus Cam check-ins pause during the Focus
 * timer's break, the Study card's Break window and any game, and a check-in's
 * "Short rest" / "Just a break" asks the Study card to open its Break window.
 */

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

/** Open the Study card's Break window and start `minutes` at once. */
export interface BreakRequest {
  minutes: number;
  nonce: number;
}

interface ActivityLock {
  focusActive: boolean;
  gameActive: boolean;
  setFocusActive: (active: boolean) => void;
  setGameActive: (active: boolean) => void;
  /** The Focus timer's break is running or paused. */
  focusBreakActive: boolean;
  setFocusBreakActive: (active: boolean) => void;
  /** The Study card's Break window is open. */
  studyBreakActive: boolean;
  setStudyBreakActive: (active: boolean) => void;
  breakRequest: BreakRequest | null;
  requestBreak: (minutes: number) => void;
}

const ActivityLockContext = createContext<ActivityLock | null>(null);

export function ActivityLockProvider({ children }: { children: ReactNode }) {
  const [focusActive, setFocusActive] = useState(false);
  const [gameActive, setGameActive] = useState(false);
  const [focusBreakActive, setFocusBreakActive] = useState(false);
  const [studyBreakActive, setStudyBreakActive] = useState(false);
  const [breakRequest, setBreakRequest] = useState<BreakRequest | null>(null);
  const requestBreak = useCallback(
    (minutes: number) => setBreakRequest((prev) => ({ minutes, nonce: (prev?.nonce ?? 0) + 1 })),
    [],
  );
  const value = useMemo(
    () => ({
      focusActive,
      gameActive,
      setFocusActive,
      setGameActive,
      focusBreakActive,
      setFocusBreakActive,
      studyBreakActive,
      setStudyBreakActive,
      breakRequest,
      requestBreak,
    }),
    [focusActive, gameActive, focusBreakActive, studyBreakActive, breakRequest, requestBreak],
  );
  return <ActivityLockContext.Provider value={value}>{children}</ActivityLockContext.Provider>;
}

export function useActivityLock(): ActivityLock {
  const lock = useContext(ActivityLockContext);
  if (!lock) throw new Error("useActivityLock must be used inside <ActivityLockProvider>");
  return lock;
}

/** The lock, or `null` outside the app shell (e.g. a panel rendered alone in a test). */
export function useOptionalActivityLock(): ActivityLock | null {
  return useContext(ActivityLockContext);
}

export const FOCUS_BLOCKED_BY_GAME = "Finish or stop your game first.";
export const GAME_BLOCKED_BY_FOCUS = "Finish or reset your focus sprint first.";
