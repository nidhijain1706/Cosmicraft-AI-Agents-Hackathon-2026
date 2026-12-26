/**
 * Integration tests for the Memory Dashboard inside the real session provider.
 * Only the network layer (`@/lib/api`) is replaced.
 */

import { act, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MemoryDashboard, humanizeKey } from "@/components/MemoryDashboard";
import { RebotSessionProvider, useRebotSession, type RebotSessionValue } from "@/components/RebotSession";
import * as api from "@/lib/api";
import { ApiError } from "@/lib/api";
import { render } from "@/test/render";
import type {
  ChatStreamEvent,
  MemoryCategory,
  MemoryFact,
  MemoryListResponse,
  PersonalityState,
  ProactiveResponse,
} from "@/types/rebot";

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
    streamChat: vi.fn(),
    listMemories: vi.fn(),
    updateMemory: vi.fn(),
    deleteMemory: vi.fn(),
    resetMemories: vi.fn(),
  };
});

const getProactiveGreeting = vi.mocked(api.getProactiveGreeting);
const streamChat = vi.mocked(api.streamChat);
const listMemories = vi.mocked(api.listMemories);
const updateMemory = vi.mocked(api.updateMemory);
const deleteMemory = vi.mocked(api.deleteMemory);
const resetMemories = vi.mocked(api.resetMemories);

const fact = (key: string, value: string, category: MemoryCategory, id = `mem_${key}`): MemoryFact => ({
  id,
  session_id: "student_default",
  category,
  key,
  value,
  confidence: 1,
  updated_at: "2026-12-20T10:00:00Z",
});

const PERSONALITY: PersonalityState = {
  session_id: "student_default",
  mood: "encouraging",
  energy: 72,
  playfulness: 68,
  warmth: 85,
  updated_at: "2026-12-20T10:00:00Z",
};

const NAME = fact("name", "Aarav", "profile");
const SUBJECT = fact("current_subject", "Linear Algebra", "subject");
const SIMON = fact("last_simon_says", "Student won (score 5, 5 rounds)", "game_result");

const listed = (memories: MemoryFact[], personality: PersonalityState = PERSONALITY): MemoryListResponse => ({
  session_id: "student_default",
  memories,
  personality_state: personality,
});

const byTestId = <T extends Element = HTMLElement>(id: string) =>
  document.querySelector<T>(`[data-testid="${id}"]`);
const status = () => byTestId("memory-status")!.textContent;
const click = (el: Element | null) => act(async () => (el as HTMLElement).click());
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.getAttribute("aria-label") === label || b.textContent === label,
  )!;

const probe: { session?: RebotSessionValue } = {};
function SessionProbe() {
  const value = useRebotSession();
  useEffect(() => {
    probe.session = value;
  });
  return null;
}

async function renderDashboard(first: Promise<MemoryListResponse> | MemoryListResponse = listed([NAME, SUBJECT, SIMON])) {
  getProactiveGreeting.mockReturnValue(new Promise<ProactiveResponse>(() => {}));
  listMemories.mockImplementationOnce(() => Promise.resolve(first));
  const view = render(
    <RebotSessionProvider>
      <SessionProbe />
      <MemoryDashboard />
    </RebotSessionProvider>,
  );
  await act(async () => {});
  return view;
}

function typeInto(input: HTMLInputElement, text: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setValue.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const key = (target: Element, keyName: string) =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: keyName, bubbles: true, cancelable: true }));
  });

afterEach(() => {
  vi.clearAllMocks();
});

describe("Memory Dashboard", () => {
  it("shows REBOT's mood meters and memories grouped by category", async () => {
    await renderDashboard();

    expect(listMemories).toHaveBeenCalledWith("student_default", expect.any(AbortSignal));
    expect(byTestId("personality-mood")!.textContent).toBe("encouraging");
    for (const [name, value] of [
      ["energy", "72"],
      ["playfulness", "68"],
      ["warmth", "85"],
    ]) {
      const meter = byTestId(`meter-${name}`)!;
      expect(meter.getAttribute("role")).toBe("meter");
      expect(meter.getAttribute("aria-valuenow")).toBe(value);
    }

    expect(byTestId("memory-group-profile")!.textContent).toContain("About you");
    expect(byTestId("memory-name")!.textContent).toContain("Aarav");
    expect(byTestId("memory-group-subject")!.textContent).toContain("Linear Algebra");
    expect(byTestId("memory-group-game_result")!.textContent).toContain("Student won (score 5, 5 rounds)");
    expect(byTestId("memory-group-preference")).toBeNull();
    expect(byTestId("memory-empty")).toBeNull();
  });

  it("clamps out-of-range meters and lists unknown categories under Other", async () => {
    await renderDashboard(
      listed([fact("mystery", "???", "telepathy" as MemoryCategory)], { ...PERSONALITY, energy: 140, warmth: -5 }),
    );
    expect(byTestId("meter-energy")!.getAttribute("aria-valuenow")).toBe("100");
    expect(byTestId("meter-warmth")!.getAttribute("aria-valuenow")).toBe("0");
    expect(byTestId("memory-group-other")!.textContent).toContain("???");
  });

  it("shows a friendly empty state", async () => {
    await renderDashboard(listed([]));
    expect(byTestId("memory-empty")!.textContent).toContain("REBOT doesn't remember anything yet");
    expect(byTestId("memory-reset")).toBeNull();
  });

  it("explains a failed load and retries", async () => {
    await renderDashboard(Promise.reject(new ApiError("offline", 0)));
    expect(byTestId("memory-error")!.textContent).toContain("Is the REBOT backend running?");
    expect(byTestId("memory-empty")).toBeNull();

    listMemories.mockResolvedValueOnce(listed([NAME]));
    await click(button("Try again"));
    expect(byTestId("memory-error")).toBeNull();
    expect(byTestId("memory-name")!.textContent).toContain("Aarav");
  });

  it("reloads when a chat turn reports a memory update (live)", async () => {
    await renderDashboard(listed([]));
    listMemories.mockResolvedValueOnce(listed([NAME]));
    const events: ChatStreamEvent[] = [
      { event: "memory_update", data: { memory_updates: [NAME], personality_state: PERSONALITY } },
      { event: "done", data: { run_id: "r", status: "completed" } },
    ];
    streamChat.mockImplementationOnce(async function* () {
      yield* events;
    });

    await act(async () => probe.session!.sendMessage("Hi, I'm Aarav"));
    expect(listMemories).toHaveBeenCalledTimes(2);
    expect(byTestId("memory-name")!.textContent).toContain("Aarav");
  });

  it("edits a memory inline: Enter saves the trimmed value", async () => {
    await renderDashboard();
    updateMemory.mockResolvedValueOnce({ memory: { ...SUBJECT, value: "Calculus" } });

    await click(button("Edit Current subject"));
    const input = byTestId<HTMLInputElement>("memory-edit-input-current_subject")!;
    expect(document.activeElement).toBe(input);
    typeInto(input, "  Calculus ");
    await key(input, "Enter");

    expect(updateMemory).toHaveBeenCalledWith("mem_current_subject", { value: "Calculus" });
    expect(byTestId("memory-current_subject")!.textContent).toContain("Calculus");
    expect(status()).toBe("Updated Current subject.");
    expect(document.activeElement).toBe(button("Edit Current subject"));
  });

  it("Escape cancels an edit without saving", async () => {
    await renderDashboard();
    await click(button("Edit Name"));
    const input = byTestId<HTMLInputElement>("memory-edit-input-name")!;
    typeInto(input, "Someone else");
    await key(input, "Escape");
    expect(updateMemory).not.toHaveBeenCalled();
    expect(byTestId("memory-name")!.textContent).toContain("Aarav");
    expect(document.activeElement).toBe(button("Edit Name"));
  });

  it("refuses a blank value and skips unchanged saves", async () => {
    await renderDashboard();
    await click(button("Edit Name"));
    const input = byTestId<HTMLInputElement>("memory-edit-input-name")!;
    typeInto(input, "   ");
    await click(byTestId("memory-save-name"));
    expect(updateMemory).not.toHaveBeenCalled();
    expect(byTestId("memory-name")!.textContent).toContain("can't be empty");
    expect(input.getAttribute("aria-invalid")).toBe("true");

    typeInto(input, "Aarav");
    await click(byTestId("memory-save-name"));
    expect(updateMemory).not.toHaveBeenCalled();
    expect(byTestId("memory-edit-input-name")).toBeNull();
  });

  it("keeps the editor open with an error when saving fails", async () => {
    await renderDashboard();
    updateMemory.mockRejectedValueOnce(new ApiError("gone", 404));
    await click(button("Edit Name"));
    typeInto(byTestId<HTMLInputElement>("memory-edit-input-name")!, "Ana");
    await click(byTestId("memory-save-name"));
    expect(byTestId("memory-edit-input-name")).not.toBeNull();
    expect(byTestId("memory-name")!.textContent).toContain("This memory no longer exists.");
  });

  it("deletes a single memory", async () => {
    await renderDashboard();
    deleteMemory.mockResolvedValueOnce({ deleted: true, id: "mem_name" });
    await click(byTestId("memory-delete-name"));
    expect(deleteMemory).toHaveBeenCalledWith("mem_name");
    expect(byTestId("memory-name")).toBeNull();
    expect(byTestId("memory-current_subject")).not.toBeNull();
    expect(status()).toBe("Forgot Name.");
    expect(document.activeElement?.tagName).toBe("H2");
  });

  it("treats an already-deleted memory as deleted, and reports other failures", async () => {
    await renderDashboard();
    deleteMemory.mockRejectedValueOnce(new ApiError("not found", 404));
    await click(byTestId("memory-delete-name"));
    expect(byTestId("memory-name")).toBeNull();

    deleteMemory.mockRejectedValueOnce(new ApiError("boom", 500));
    await click(byTestId("memory-delete-current_subject"));
    expect(byTestId("memory-current_subject")).not.toBeNull();
    expect(status()).toBe("Couldn't delete Current subject. Please try again.");
  });

  it("Reset All needs confirmation, then shows the empty state", async () => {
    await renderDashboard();
    await click(byTestId("memory-reset"));
    expect(resetMemories).not.toHaveBeenCalled();
    // The confirm says what Reset really clears (the backend resets more than memories).
    expect(document.body.textContent).toContain(
      "Reset everything REBOT knows? This also clears your coins, wardrobe, streak and chat history.",
    );

    await click(byTestId("memory-reset-cancel"));
    expect(resetMemories).not.toHaveBeenCalled();
    expect(byTestId("memory-name")).not.toBeNull();

    resetMemories.mockResolvedValueOnce({ session_id: "student_default", deleted_count: 3 });
    // After a reset the server sends back default personality meters.
    const freshPersonality: PersonalityState = { ...PERSONALITY, mood: "curious", energy: 50, playfulness: 50, warmth: 50 };
    listMemories.mockResolvedValueOnce(listed([], freshPersonality));
    await click(byTestId("memory-reset"));
    await click(byTestId("memory-reset-confirm"));
    expect(resetMemories).toHaveBeenCalledWith("student_default");
    expect(byTestId("memory-empty")).not.toBeNull();
    expect(byTestId("memory-name")).toBeNull();
    expect(status()).toBe("Cleared 3 memories. REBOT is starting fresh.");
    expect(document.activeElement?.tagName).toBe("H2");
    // The meters are reloaded at once, not left showing the old personality.
    expect(listMemories).toHaveBeenCalledTimes(2);
    expect(byTestId("personality-mood")!.textContent).toBe("curious");
    expect(byTestId("meter-energy")!.getAttribute("aria-valuenow")).toBe("50");
  });

  it("Reset All also clears the chat transcript", async () => {
    await renderDashboard();
    expect(probe.session!.messages).toHaveLength(1); // the greeting placeholder
    resetMemories.mockResolvedValueOnce({ session_id: "student_default", deleted_count: 3 });
    listMemories.mockResolvedValueOnce(listed([]));
    await click(byTestId("memory-reset"));
    await click(byTestId("memory-reset-confirm"));
    expect(probe.session!.messages).toEqual([]);
  });

  it("Reset All reloads the Store wallet, which the server wiped too", async () => {
    await renderDashboard();
    const getStoreState = vi.mocked(api.getStoreState);
    expect(getStoreState).toHaveBeenCalledTimes(1);
    resetMemories.mockResolvedValueOnce({ session_id: "student_default", deleted_count: 3 });
    listMemories.mockResolvedValueOnce(listed([]));
    await click(byTestId("memory-reset"));
    await click(byTestId("memory-reset-confirm"));
    expect(getStoreState).toHaveBeenCalledTimes(2);
  });

  it("Reset All reloads the streak, which the server wiped too", async () => {
    await renderDashboard();
    const getStreakStatus = vi.mocked(api.getStreakStatus);
    expect(getStreakStatus).toHaveBeenCalledTimes(1);
    resetMemories.mockResolvedValueOnce({ session_id: "student_default", deleted_count: 3 });
    listMemories.mockResolvedValueOnce(listed([]));
    await click(byTestId("memory-reset"));
    await click(byTestId("memory-reset-confirm"));
    expect(getStreakStatus).toHaveBeenCalledTimes(2);
  });

  it("Reset All waits while REBOT is still replying", async () => {
    // A reply that never finishes keeps REBOT busy.
    streamChat.mockImplementationOnce(async function* () {
      await new Promise(() => {});
    });
    await renderDashboard();
    await act(async () => void probe.session!.sendMessage("hello"));
    expect(probe.session!.busy).toBe("chat");

    await click(byTestId("memory-reset"));
    await click(byTestId("memory-reset-confirm"));
    expect(resetMemories).not.toHaveBeenCalled();
    expect(status()).toBe("REBOT is still replying. Reset All once the reply has finished.");
    expect(byTestId("memory-name")).not.toBeNull();
  });

  it("a failed Reset All keeps the chat transcript", async () => {
    await renderDashboard();
    resetMemories.mockRejectedValueOnce(new ApiError("offline", 0));
    await click(byTestId("memory-reset"));
    await click(byTestId("memory-reset-confirm"));
    expect(probe.session!.messages).toHaveLength(1);
  });

  it("keeps memories when Reset All fails", async () => {
    await renderDashboard();
    resetMemories.mockRejectedValueOnce(new ApiError("offline", 0));
    await click(byTestId("memory-reset"));
    await click(byTestId("memory-reset-confirm"));
    expect(byTestId("memory-name")).not.toBeNull();
    expect(status()).toBe("Couldn't reset memories. Please try again.");
  });

  it("a refresh answered before a delete can't bring the memory back", async () => {
    await renderDashboard();
    let resolveStale!: (value: MemoryListResponse) => void;
    listMemories.mockReturnValueOnce(new Promise((resolve) => (resolveStale = resolve)));
    await click(byTestId("memory-refresh")); // e.g. a chat memory_update
    deleteMemory.mockResolvedValueOnce({ deleted: true, id: "mem_name" });
    listMemories.mockResolvedValueOnce(listed([SUBJECT, SIMON]));
    await click(byTestId("memory-delete-name"));
    expect(listMemories).toHaveBeenCalledTimes(3);

    await act(async () => resolveStale(listed([NAME, SUBJECT, SIMON])));
    expect(byTestId("memory-name")).toBeNull();
    expect(byTestId("memory-current_subject")).not.toBeNull();
  });

  it("doesn't reload after a change when nothing was loading", async () => {
    await renderDashboard();
    deleteMemory.mockResolvedValueOnce({ deleted: true, id: "mem_name" });
    await click(byTestId("memory-delete-name"));
    expect(listMemories).toHaveBeenCalledTimes(1);
  });

  it("closes an editor whose memory vanished and still moves focus after a delete", async () => {
    await renderDashboard();
    await click(button("Edit Name"));
    listMemories.mockResolvedValueOnce(listed([SUBJECT, SIMON]));
    await click(byTestId("memory-refresh"));
    expect(byTestId("memory-edit-input-name")).toBeNull();

    deleteMemory.mockResolvedValueOnce({ deleted: true, id: "mem_current_subject" });
    await click(byTestId("memory-delete-current_subject"));
    expect(document.activeElement?.tagName).toBe("H2");
  });

  it("won't edit a row that's being deleted, and explains a blocked save", async () => {
    await renderDashboard();
    let finishDelete!: () => void;
    deleteMemory.mockReturnValueOnce(
      new Promise((resolve) => (finishDelete = () => resolve({ deleted: true, id: "mem_name" }))),
    );
    await click(byTestId("memory-delete-name"));
    await click(button("Edit Name"));
    expect(byTestId("memory-edit-input-name")).toBeNull();

    await click(button("Edit Current subject"));
    typeInto(byTestId<HTMLInputElement>("memory-edit-input-current_subject")!, "Calculus");
    await click(byTestId("memory-save-current_subject"));
    expect(updateMemory).not.toHaveBeenCalled();
    expect(byTestId("memory-current_subject")!.textContent).toContain("still saving another change");
    await act(async () => finishDelete());
  });

  it("ignores a stale load that finishes after a newer one", async () => {
    let resolveOld!: (value: MemoryListResponse) => void;
    await renderDashboard(new Promise<MemoryListResponse>((resolve) => (resolveOld = resolve)));
    listMemories.mockResolvedValueOnce(listed([SUBJECT]));
    await click(byTestId("memory-refresh"));
    await act(async () => resolveOld(listed([NAME])));
    expect(byTestId("memory-current_subject")).not.toBeNull();
    expect(byTestId("memory-name")).toBeNull();
  });
});

describe("humanizeKey", () => {
  it.each([
    ["current_subject", "Current subject"],
    ["simon_high_score", "Simon high score"],
    ["name", "Name"],
    ["exam-date", "Exam date"],
    ["___", "___"],
  ])("%s -> %s", (input, expected) => {
    expect(humanizeKey(input)).toBe(expected);
  });
});
