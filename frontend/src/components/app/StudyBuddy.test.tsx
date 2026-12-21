import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RevaSessionProvider } from "@/components/RevaSession";
import { BUDDY_MOVES, StudyBuddy, expressionBehavior } from "@/components/app/StudyBuddy";
import { soundSynth } from "@/lib/soundSynth";
import { render } from "@/test/render";
import { EYE_PRESETS, type MemoryListResponse, type ProactiveResponse } from "@/types/reva";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    getStoreCatalog: vi.fn(() => Promise.resolve({ items: [], categories: [], slots: [] })),
    getStreakStatus: vi.fn(() => import("@/test/streaks").then(({ streakStatus }) => streakStatus())),
    getStoreState: vi.fn(() =>
      Promise.resolve({ session_id: "student_default", coins: 0, owned_items: [], equipped_items: {} }),
    ),
    getProactiveGreeting: vi.fn(() => new Promise<ProactiveResponse>(() => {})),
    getConversationTurns: vi.fn(() => Promise.resolve({ session_id: "student_default", turns: [] })),
    listMemories: vi.fn(() => new Promise<MemoryListResponse>(() => {})),
    streamChat: vi.fn(),
  };
});

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  if (soundSynth.getSnapshot().muted) soundSynth.setMuted(false);
  document.body.innerHTML = "";
});

const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const robot = () => byTestId("study-reva")!;
const click = async (id: string) => {
  await act(async () => byTestId(id)!.click());
};

async function mount() {
  render(
    <RevaSessionProvider>
      <StudyBuddy />
    </RevaSessionProvider>,
  );
  await act(async () => {});
}

describe("StudyBuddy", () => {
  it("shows a live REVA with its status and the Faces tab first", async () => {
    await mount();
    expect(robot().getAttribute("role")).toBe("img");
    expect(robot().getAttribute("data-eyes")).toBe("neutral");
    expect(byTestId("buddy-status")!.textContent).toContain("Looks neutral");
    expect(byTestId("buddy-tab-faces")!.getAttribute("aria-selected")).toBe("true");
    for (const eyes of EYE_PRESETS) expect(byTestId(`buddy-face-${eyes}`)).not.toBeNull();
  });

  it("plays an expression on REVA, and Stop settles it", async () => {
    await mount();
    await click("buddy-face-dizzy");
    expect(robot().getAttribute("data-eyes")).toBe("dizzy");
    expect(byTestId("buddy-face-dizzy")!.getAttribute("aria-pressed")).toBe("true");
    expect(byTestId("buddy-status")!.textContent).toContain("Looks dizzy");
    await click("buddy-stop");
    expect(robot().getAttribute("data-eyes")).toBe("neutral");
  });

  it("plays every ready-made move from the Moves tab", async () => {
    await mount();
    await click("buddy-tab-moves");
    expect(byTestId("buddy-face-happy")).toBeNull();
    for (const move of BUDDY_MOVES) {
      await click(`buddy-move-${move.id}`);
      expect(robot().getAttribute("data-eyes")).toBe(move.behavior.keyframes[0].eyes);
    }
  });

  it("sets and clears the student's mood", async () => {
    await mount();
    await click("buddy-tab-mood");
    await click("buddy-mood-tired");
    expect(byTestId("buddy-mood-tired")!.getAttribute("aria-pressed")).toBe("true");
    await click("buddy-mood-tired");
    expect(byTestId("buddy-mood-tired")!.getAttribute("aria-pressed")).toBe("false");
  });

  it("mutes and unmutes REVA's sounds", async () => {
    await mount();
    await click("buddy-mute");
    expect(soundSynth.getSnapshot().muted).toBe(true);
    expect(byTestId("buddy-mute")!.getAttribute("aria-pressed")).toBe("true");
    await click("buddy-mute");
    expect(soundSynth.getSnapshot().muted).toBe(false);
  });

  it("folds the controls away on phones until asked", async () => {
    await mount();
    const toggle = byTestId("buddy-controls-toggle")!;
    const controls = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(controls.className).toContain("max-lg:hidden");
    await click("buddy-controls-toggle");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(controls.className).not.toContain("max-lg:hidden");
  });

  it("builds a valid one-keyframe behavior for each expression", () => {
    for (const eyes of EYE_PRESETS) {
      const behavior = expressionBehavior(eyes, "#2350FF");
      expect(behavior.keyframes).toHaveLength(1);
      expect(behavior.keyframes[0].eyes).toBe(eyes);
      expect(Math.abs(behavior.keyframes[0].tilt_deg)).toBeLessThanOrEqual(25);
      expect(behavior.keyframes[0].duration_ms).toBeGreaterThanOrEqual(400);
    }
  });
});
