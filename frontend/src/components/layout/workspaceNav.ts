"use client";

/**
 * Lets a panel inside the workspace switch tabs, e.g. Focus Mode's
 * "Ask REVA for help" opening Chat. Lives apart from `WorkspaceTabs` so panels
 * can use it without importing the tab bar (which imports the panels).
 */

import { createContext, useContext } from "react";

import type { WorkspaceTabId } from "@/components/layout/WorkspaceTabs";

export const WorkspaceNavContext = createContext<((tab: WorkspaceTabId) => void) | null>(null);

/** Select (and focus) a workspace tab, or `null` outside `<WorkspaceTabs>`. */
export function useOpenWorkspaceTab(): ((tab: WorkspaceTabId) => void) | null {
  return useContext(WorkspaceNavContext);
}
