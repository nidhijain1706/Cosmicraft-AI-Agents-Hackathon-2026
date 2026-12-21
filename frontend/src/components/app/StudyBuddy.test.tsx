import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RevaSessionProvider } from "@/components/RevaSession";
import { HYPE_MESSAGE, StudyBuddy, quizMessage, type StudyBuddyActions } from "@/components/app/StudyBuddy";
import * as api from "@/lib/api";
import { soundSynth } from "@/lib/soundSynth";
import { render } from "@/test/render";
import { streakStatus } from "@/test/streaks";
import type { ChatStreamEvent, MemoryListResponse, ProactiveResponse } from "@/types/reva";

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

/** A chat stream that never answers, so a turn stays in flight. */
async function* pending(): AsyncGenerator<ChatStreamEvent, void, undefined> {
  await new Promise(() => {});
}

async function mount(topic: string | null = null) {
  const actions: StudyBuddyActions = { startSprint: vi.fn(), playSimon: vi.fn() };
  render(
    <RevaSessionProvider>
      <StudyBuddy actions={actions} topic={topic} />
    </RevaSessionProvider>,
  );
  await act(async () => {});
  return actions;
}

const sentMessages = () => vi.mocked(api.streamChat).mock.calls.map(([request]) => request);

describe("StudyBuddy", () => {
  it("shows a live REVA in a plain cobalt ring, with its name and status", async () => {
    await mount();
    expect(robot().getAttribute("role")).toBe("img");
    expect(robot().getAttribute("data-eyes")).toBe("neutral");
    const stage = byTestId("buddy-stage")!;
    expect(stage.className).toContain("border-tb-cobalt");
    expect(stage.className).not.toContain("bg-tb-sunflower");
    expect(byTestId("buddy-status")!.textContent).toContain("REVA");
    expect(byTestId("buddy-status")!.textContent).toContain("Looks neutral");
    // The old controls are gone.
    for (const id of ["buddy-tab-faces", "buddy-surprise", "buddy-stop", "buddy-controls-toggle"]) {
      expect(byTestId(id)).toBeNull();
    }
  });

  it("shows today's mission and the sprint reward from the server", async () => {
    vi.mocked(api.getStreakStatus).mockResolvedValueOnce(
      streakStatus({ today_minutes: 48, daily_goal_minutes: 60, coins_per_25_minutes: 30 }),
    );
    await mount();
    expect(byTestId("buddy-mission-minutes")!.textContent).toBe("48 of 60 min");
    expect(byTestId("buddy-mission-bar")!.style.width).toBe("80%");
    const bar = byTestId("buddy-mission")!.querySelector('[role="progressbar"]')!;
    expect(bar.getAttribute("aria-valuenow")).toBe("48");
    expect(bar.getAttribute("aria-valuemax")).toBe("60");
    expect(byTestId("buddy-sprint-coins")!.textContent).toBe("+30 coins");
  });

  it("a finished mission fills the bar without overflowing it", async () => {
    vi.mocked(api.getStreakStatus).mockResolvedValueOnce(streakStatus({ today_minutes: 75, daily_goal_minutes: 60 }));
    await mount();
    expect(byTestId("buddy-mission-minutes")!.textContent).toBe("75 of 60 min");
    expect(byTestId("buddy-mission-bar")!.style.width).toBe("100%");
  });

  it("Start focus opens Focus on the current subject; Break opens a Simon Says break", async () => {
    const actions = await mount("Photosynthesis");
    await click("buddy-start-focus");
    expect(actions.startSprint).toHaveBeenCalledWith("Photosynthesis");
    await click("buddy-break");
    expect(actions.playSimon).toHaveBeenCalledTimes(1);
  });

  it("Hype me and Quiz me ask REVA in the chat, one turn at a time", async () => {
    vi.mocked(api.streamChat).mockImplementation(() => pending());
    await mount("Photosynthesis");
    await click("buddy-hype");
    expect(sentMessages()).toHaveLength(1);
    expect(sentMessages()[0].message).toBe(HYPE_MESSAGE);
    // A pep talk is not a Socratic study turn.
    expect(sentMessages()[0].context?.study_mode).toBeUndefined();

    // While REVA answers, the other chips wait.
    expect(byTestId("buddy-quiz")!.getAttribute("aria-disabled")).toBe("true");
    await click("buddy-quiz");
    expect(sentMessages()).toHaveLength(1);
  });

  it("Quiz me sends the recall quiz on the current subject, in Study Mode", async () => {
    vi.mocked(api.streamChat).mockImplementation(() => pending());
    await mount("Photosynthesis");
    await click("buddy-quiz");
    expect(sentMessages()[0].message).toBe(quizMessage("Photosynthesis"));
    expect(sentMessages()[0].message).toContain("Photosynthesis");
    expect(sentMessages()[0].context?.study_mode).toBe("socratic");
  });

  it("mutes and unmutes REVA's sounds", async () => {
    await mount();
    expect(byTestId("buddy-mute")!.getAttribute("aria-pressed")).toBe("false");
    await click("buddy-mute");
    expect(soundSynth.getSnapshot().muted).toBe(true);
    expect(byTestId("buddy-mute")!.getAttribute("aria-pressed")).toBe("true");
    await click("buddy-mute");
    expect(soundSynth.getSnapshot().muted).toBe(false);
  });
});

describe("quizMessage", () => {
  it("names the topic when there is one", () => {
    expect(quizMessage("Algebra")).toContain("Algebra");
    expect(quizMessage(null)).toContain("what I'm studying");
  });
});
