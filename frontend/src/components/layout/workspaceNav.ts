"use client";

/**
 * Lets a panel open another app page, e.g. Focus Mode's "Ask REBOT for help"
 * opening Study. The ids are the old workspace tab ids (see `appViews`), so
 * panels didn't change when the tabs became routes.
 */

import { createContext, useContext } from "react";

import type { WorkspaceTabId } from "@/components/app/appViews";

export type { WorkspaceTabId };

export const WorkspaceNavContext = createContext<((tab: WorkspaceTabId) => void) | null>(null);

/** Open (and focus the nav link of) an app page, or `null` outside the app shell. */
export function useOpenWorkspaceTab(): ((tab: WorkspaceTabId) => void) | null {
  return useContext(WorkspaceNavContext);
}
