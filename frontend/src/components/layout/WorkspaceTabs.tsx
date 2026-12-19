"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";

import { ChatPanel } from "@/components/ChatPanel";

/**
 * Right pane of the split layout (PRD FR-01): tabs for Chat, REVA Studio,
 * Focus & Games and the Memory Dashboard.
 *
 * Follows the WAI-ARIA tabs pattern (arrow keys, Home/End, roving tabindex).
 * Inactive panels stay mounted but `hidden`, so state such as an in-progress
 * chat survives switching tabs. Chat is live; the other tabs are placeholders
 * until their PRs land.
 */

export const WORKSPACE_TABS = [
  {
    id: "chat",
    label: "Chat",
    description: "Talk with REVA about your studies and watch REVA react.",
  },
  {
    id: "studio",
    label: "REVA Studio",
    description: "Describe a behavior in plain English and inspect the agent trace and JSON.",
  },
  {
    id: "focus",
    label: "Focus & Games",
    description: "Run a focus timer or play Simon Says with REVA.",
  },
  {
    id: "memory",
    label: "Memory Dashboard",
    description: "See, edit or clear what REVA remembers about you.",
  },
] as const;

export type WorkspaceTabId = (typeof WORKSPACE_TABS)[number]["id"];

export function WorkspaceTabs() {
  const baseId = useId();
  const [activeTab, setActiveTab] = useState<WorkspaceTabId>("chat");
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const tabId = (id: WorkspaceTabId) => `${baseId}-tab-${id}`;
  const panelId = (id: WorkspaceTabId) => `${baseId}-panel-${id}`;

  /** Select and focus the tab at `index`, wrapping around at either end. */
  function focusTab(index: number) {
    const wrapped = (index + WORKSPACE_TABS.length) % WORKSPACE_TABS.length;
    setActiveTab(WORKSPACE_TABS[wrapped].id);
    tabRefs.current[wrapped]?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    switch (event.key) {
      case "ArrowRight":
        focusTab(index + 1);
        break;
      case "ArrowLeft":
        focusTab(index - 1);
        break;
      case "Home":
        focusTab(0);
        break;
      case "End":
        focusTab(WORKSPACE_TABS.length - 1);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  return (
    <section aria-label="REVA workspace" className="flex min-h-0 flex-1 flex-col">
      <div
        role="tablist"
        aria-label="Workspace sections"
        className="flex shrink-0 gap-1 overflow-x-auto border-b border-slate-800 px-2 [scrollbar-width:none] sm:px-4"
      >
        {WORKSPACE_TABS.map((tab, index) => {
          const selected = tab.id === activeTab;
          return (
            <button
              key={tab.id}
              ref={(node) => {
                tabRefs.current[index] = node;
              }}
              type="button"
              role="tab"
              id={tabId(tab.id)}
              aria-selected={selected}
              aria-controls={panelId(tab.id)}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(event) => handleKeyDown(event, index)}
              className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-sky-400 ${
                selected
                  ? "border-sky-400 text-sky-300"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {WORKSPACE_TABS.map((tab) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={panelId(tab.id)}
          aria-labelledby={tabId(tab.id)}
          hidden={tab.id !== activeTab}
          tabIndex={0}
          className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-sky-400 sm:p-6"
        >
          {tab.id === "chat" ? (
            <ChatPanel />
          ) : (
            <div className="flex min-h-48 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-700 p-6 text-center lg:h-full">
              <h2 className="text-base font-semibold text-slate-100">{tab.label}</h2>
              <p className="max-w-sm text-sm text-slate-400">{tab.description}</p>
              <p className="text-xs text-slate-400">Coming soon</p>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
