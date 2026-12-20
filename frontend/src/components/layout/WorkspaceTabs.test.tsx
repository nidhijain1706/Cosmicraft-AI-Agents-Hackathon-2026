import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { WORKSPACE_TABS, WorkspaceTabs } from "@/components/layout/WorkspaceTabs";
import { RevaSessionProvider } from "@/components/RevaSession";
import * as api from "@/lib/api";
import { render } from "@/test/render";
import type { MemoryListResponse, ProactiveResponse } from "@/types/reva";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, getProactiveGreeting: vi.fn(), listMemories: vi.fn() };
});

afterEach(() => vi.clearAllMocks());

describe("WorkspaceTabs", () => {
  it("renders a real panel for every tab and keeps hidden ones mounted", async () => {
    vi.mocked(api.getProactiveGreeting).mockReturnValue(new Promise<ProactiveResponse>(() => {}));
    vi.mocked(api.listMemories).mockReturnValue(new Promise<MemoryListResponse>(() => {}));
    render(
      <RevaSessionProvider>
        <WorkspaceTabs />
      </RevaSessionProvider>,
    );
    await act(async () => {});

    const panelFor: Record<(typeof WORKSPACE_TABS)[number]["id"], string> = {
      chat: "chat-input",
      studio: "studio-panel",
      focus: "focus-games-panel",
      memory: "memory-dashboard",
    };
    const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs.map((t) => t.textContent)).toEqual(WORKSPACE_TABS.map((t) => t.label));
    expect(document.body.textContent).not.toContain("Coming soon");

    for (const [index, tab] of WORKSPACE_TABS.entries()) {
      await act(async () => tabs[index].click());
      const panel = document.querySelector(`[data-testid="${panelFor[tab.id]}"]`)!.closest('[role="tabpanel"]')!;
      expect(panel.hasAttribute("hidden")).toBe(false);
      expect(panel.getAttribute("aria-labelledby")).toBe(tabs[index].id);
      const others = [...document.querySelectorAll('[role="tabpanel"]')].filter((p) => p !== panel);
      expect(others.every((p) => p.hasAttribute("hidden"))).toBe(true);
    }
  });
});
