import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { WORKSPACE_TABS, WorkspaceTabs } from "@/components/layout/WorkspaceTabs";
import { RevaSessionProvider } from "@/components/RevaSession";
import * as api from "@/lib/api";
import { RobotPane } from "@/components/layout/RobotPane";
import { render } from "@/test/render";
import { CATALOG, storeState } from "@/test/store";
import type { ChatStreamEvent, MemoryListResponse, ProactiveResponse } from "@/types/reva";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    // The provider loads the Store wallet on mount.
    getStoreCatalog: vi.fn(() => Promise.resolve({ items: [], categories: [], slots: [] })),
    // The provider also loads the daily streak on mount.
    getStreakStatus: vi.fn(() => import("@/test/streaks").then(({ streakStatus }) => streakStatus())),
    getStoreState: vi.fn(() =>
      Promise.resolve({ session_id: "student_default", coins: 0, owned_items: [], equipped_items: {} }),
    ),
    getProactiveGreeting: vi.fn(),
    getConversationTurns: vi.fn(() => Promise.resolve({ session_id: "student_default", turns: [] })),
    listMemories: vi.fn(),
    startFocus: vi.fn(),
    completeFocus: vi.fn(),
    checkinFocus: vi.fn(),
    streamChat: vi.fn(),
  };
});

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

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
      store: "store-panel",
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

  it("'Ask REVA for help' after a sprint check-in opens Chat in Study Mode", async () => {
    vi.useFakeTimers();
    vi.mocked(api.getProactiveGreeting).mockReturnValue(new Promise<ProactiveResponse>(() => {}));
    vi.mocked(api.listMemories).mockReturnValue(new Promise<MemoryListResponse>(() => {}));
    vi.mocked(api.startFocus).mockResolvedValue({
      focus_id: "foc_1",
      session_id: "student_default",
      status: "in_progress",
      duration_sec: 15,
      topic: "Eigenvalues",
      started_at: "2026-12-20T10:00:00Z",
    });
    vi.mocked(api.completeFocus).mockResolvedValue({
      focus_id: "foc_1",
      status: "completed",
      completed_sprints_total: 1,
      memory_updates: [],
    });
    vi.mocked(api.checkinFocus).mockResolvedValue({ focus_id: "foc_1", achieved: false, memory_updates: [] });
    vi.mocked(api.streamChat).mockImplementation(async function* (): AsyncGenerator<ChatStreamEvent> {
      yield { event: "done", data: { run_id: "run_1", status: "completed" } };
    });
    render(
      <RevaSessionProvider>
        <WorkspaceTabs />
      </RevaSessionProvider>,
    );
    await act(async () => {});
    const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
    const tab = (label: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((t) => t.textContent === label)!;

    await act(async () => tab("Focus & Games").click());
    await act(async () => byTestId("focus-preset-15s").click());
    const topic = byTestId("focus-topic") as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(topic, "Eigenvalues");
      topic.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => byTestId("focus-start").click());
    await act(async () => vi.advanceTimersByTime(15_000));
    await act(async () => byTestId("focus-checkin-no").click());
    await act(async () => byTestId("focus-ask-help").click());

    expect(tab("Chat").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tab("Chat"));
    expect(byTestId("chat-input").closest('[role="tabpanel"]')!.hasAttribute("hidden")).toBe(false);
    expect(byTestId("study-mode-toggle").getAttribute("aria-pressed")).toBe("true");
    expect(vi.mocked(api.streamChat).mock.calls[0][0]).toMatchObject({
      message: "I'm stuck on Eigenvalues. Can you help me understand it step by step?",
      context: { study_mode: "socratic" },
    });
    expect(document.body.textContent).toContain("I'm stuck on Eigenvalues.");
  });

  it("Store tab: leaving it cancels the preview, and opening it reloads the wallet", async () => {
    vi.mocked(api.getProactiveGreeting).mockReturnValue(new Promise<ProactiveResponse>(() => {}));
    vi.mocked(api.listMemories).mockReturnValue(new Promise<MemoryListResponse>(() => {}));
    vi.mocked(api.getStoreCatalog).mockResolvedValue(CATALOG);
    vi.mocked(api.getStoreState).mockResolvedValue(storeState({ coins: 20 }));
    render(
      <RevaSessionProvider>
        <RobotPane />
        <WorkspaceTabs />
      </RevaSessionProvider>,
    );
    await act(async () => {});
    const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    const tab = (label: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((t) => t.textContent === label)!;
    expect(api.getStoreState).toHaveBeenCalledTimes(1);

    // Coins earned elsewhere (e.g. a focus sprint) show up when the Store opens.
    vi.mocked(api.getStoreState).mockResolvedValue(storeState({ coins: 68 }));
    await act(async () => tab("Store").click());
    expect(api.getStoreState).toHaveBeenCalledTimes(2);
    expect(byTestId("store-coins")!.textContent).toContain("68 coins");

    await act(async () => byTestId("store-preview-helm_star")!.click());
    expect(byTestId("preview-pill")).not.toBeNull();

    await act(async () => tab("Chat").click());
    expect(byTestId("preview-pill")).toBeNull();
    expect(document.querySelector("[data-testid=reva-robot]")!.getAttribute("data-wearing")).toBeNull();
    // Switching between other tabs does not reload the Store.
    await act(async () => tab("REVA Studio").click());
    expect(api.getStoreState).toHaveBeenCalledTimes(2);
  });

  it("Focus & Games tab: opening it reloads the streak, in case a new day started", async () => {
    vi.mocked(api.getProactiveGreeting).mockReturnValue(new Promise<ProactiveResponse>(() => {}));
    vi.mocked(api.listMemories).mockReturnValue(new Promise<MemoryListResponse>(() => {}));
    render(
      <RevaSessionProvider>
        <WorkspaceTabs />
      </RevaSessionProvider>,
    );
    await act(async () => {});
    const tab = (label: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((t) => t.textContent === label)!;
    expect(api.getStreakStatus).toHaveBeenCalledTimes(1);
    await act(async () => tab("Focus & Games").click());
    expect(api.getStreakStatus).toHaveBeenCalledTimes(2);
    expect(document.querySelector("[data-testid=streak-widget]")).not.toBeNull();
    await act(async () => tab("Chat").click());
    expect(api.getStreakStatus).toHaveBeenCalledTimes(2);
  });
});
