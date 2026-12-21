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
 */

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

interface ActivityLock {
  focusActive: boolean;
  gameActive: boolean;
  setFocusActive: (active: boolean) => void;
  setGameActive: (active: boolean) => void;
}

const ActivityLockContext = createContext<ActivityLock | null>(null);

export function ActivityLockProvider({ children }: { children: ReactNode }) {
  const [focusActive, setFocusActive] = useState(false);
  const [gameActive, setGameActive] = useState(false);
  const value = useMemo(() => ({ focusActive, gameActive, setFocusActive, setGameActive }), [focusActive, gameActive]);
  return <ActivityLockContext.Provider value={value}>{children}</ActivityLockContext.Provider>;
}

export function useActivityLock(): ActivityLock {
  const lock = useContext(ActivityLockContext);
  if (!lock) throw new Error("useActivityLock must be used inside <ActivityLockProvider>");
  return lock;
}

export const FOCUS_BLOCKED_BY_GAME = "Finish or stop the Simon Says game first.";
export const GAME_BLOCKED_BY_FOCUS = "Finish or reset your focus sprint first.";
