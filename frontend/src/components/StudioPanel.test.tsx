/**
 * Integration tests for REVA Studio with the real session provider and robot.
 * Only the network layer (`@/lib/api`) is replaced.
 */

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RobotPane } from "@/components/layout/RobotPane";
import { MOODS, RevaSessionProvider } from "@/components/RevaSession";
import { StudioPanel, behaviorFileName } from "@/components/StudioPanel";
import * as api from "@/lib/api";
import { ApiError } from "@/lib/api";
import { SAFE_FALLBACK_BEHAVIOR } from "@/lib/sampleBehaviors";
import { restoreMicPermission, stubMicPermission } from "@/test/fakeSpeech";
import { render } from "@/test/render";
import type { ProactiveResponse, StudioGenerateResponse } from "@/types/reva";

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
    generateStudioBehavior: vi.fn(),
  };
});

const getProactiveGreeting = vi.mocked(api.getProactiveGreeting);
const generateStudioBehavior = vi.mocked(api.generateStudioBehavior);

/** The example response from docs/API_CONTRACTS.md (`POST /v1/studio/generate`). */
const DISCO: StudioGenerateResponse = {
  run_id: "run_01JStudio",
  session_id: "student_default",
  prompt: "disco strobe party",
  validation_status: "passed",
  retry_count: 1,
  behavior: {
    behavior_id: "beh_studio_disco_01",
    name: "safe_disco_celebration",
    version: "1.0",
    trigger: { type: "manual_studio", condition: "studio_prompt" },
    mood_tag: "excited",
    dialogue: "Disco mode activated—smooth and eye-safe!",
    keyframes: [
      { eyes: "excited", tilt_deg: -15, color: "#EC4899", sound: "fanfare", duration_ms: 450 },
      { eyes: "happy", tilt_deg: 15, color: "#8B5CF6", sound: "chirp", duration_ms: 450 },
      { eyes: "wink", tilt_deg: 0, color: "#38BDF8", sound: "none", duration_ms: 500 },
    ],
  },
  trace: [
    { step_index: 0, agent: "author", status: "completed", attempt: 1, duration_ms: 420, summary: "Generated initial draft behavior.", errors: [] },
    {
      step_index: 1,
      agent: "tester",
      status: "failed",
      attempt: 1,
      duration_ms: 2,
      summary: "Rejected draft behavior.",
      errors: ["RuleViolation(ANTI_FLICKER): Keyframe 0 duration_ms 80 is below minimum 250ms."],
    },
    { step_index: 2, agent: "author", status: "completed", attempt: 2, duration_ms: 390, summary: "Revised keyframe durations to >= 450ms.", errors: [] },
    { step_index: 3, agent: "tester", status: "passed", attempt: 2, duration_ms: 2, summary: "All safety and schema checks passed.", errors: [] },
  ],
};

const FALLBACK: StudioGenerateResponse = {
  ...DISCO,
  validation_status: "fallback",
  retry_count: 3,
  behavior: SAFE_FALLBACK_BEHAVIOR,
  trace: [
    { step_index: 0, agent: "orchestrator", status: "fallback", attempt: 4, duration_ms: 1, summary: "Emitted SAFE_FALLBACK_BEHAVIOR after 3 retry attempt(s).", errors: [] },
  ],
};

const byTestId = <T extends Element = HTMLElement>(id: string) =>
  document.querySelector<T>(`[data-testid="${id}"]`);
const status = () => byTestId("studio-status")!.textContent;
const expression = () => byTestId("expression-label")!.textContent;
const prompt = () => byTestId<HTMLTextAreaElement>("studio-prompt")!;
const click = (el: Element | null) => act(async () => (el as HTMLElement).click());

function type(text: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setValue.call(prompt(), text);
    prompt().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function renderStudio() {
  getProactiveGreeting.mockReturnValue(new Promise<ProactiveResponse>(() => {}));
  const view = render(
    <RevaSessionProvider>
      <RobotPane />
      <StudioPanel />
    </RevaSessionProvider>,
  );
  await act(async () => {});
  return view;
}

const realObjectUrl = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };

beforeEach(() => stubMicPermission("prompt"));
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  URL.createObjectURL = realObjectUrl.create;
  URL.revokeObjectURL = realObjectUrl.revoke;
  restoreMicPermission();
});

describe("REVA Studio", () => {
  it("generates from a prompt and shows the Author <-> Tester retry trace", async () => {
    let resolve!: (value: StudioGenerateResponse) => void;
    generateStudioBehavior.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    await renderStudio();

    type("  disco strobe party  ");
    await click(byTestId("studio-generate"));
    expect(generateStudioBehavior).toHaveBeenCalledWith(
      { session_id: "student_default", prompt: "disco strobe party", mood: null },
      expect.any(AbortSignal),
    );
    expect(byTestId("studio-generate")!.textContent).toBe("Generating…");
    expect(byTestId("studio-generate")!.getAttribute("aria-busy")).toBe("true");
    expect(status()).toContain("The agents are working");

    await act(async () => resolve(DISCO));
    const steps = [...document.querySelectorAll<HTMLElement>('[data-testid="studio-trace-step"]')];
    expect(steps.map((s) => `${s.dataset.agent}:${s.dataset.status}`)).toEqual([
      "author:completed",
      "tester:failed",
      "author:completed",
      "tester:passed",
    ]);
    expect(steps[1].textContent).toContain("FAIL");
    expect(steps[1].textContent).toContain("Retry reason:");
    expect(steps[1].textContent).toContain("ANTI_FLICKER");
    expect(steps[3].textContent).toContain("PASS");
    expect(steps[2].textContent).toContain("attempt 2");
    expect(byTestId("studio-validation")!.textContent).toContain("Tester approved · 1 retry");
    expect(status()).toBe("The Tester caught 1 unsafe draft; the Author fixed it. Passed after 1 retry.");

    // The approved behavior plays on the robot.
    expect(expression()).toBe("excited");
    expect(JSON.parse(byTestId("studio-json")!.textContent!)).toEqual(DISCO.behavior);
  });

  it("sends the selected mood", async () => {
    generateStudioBehavior.mockResolvedValueOnce(DISCO);
    await renderStudio();
    await click(byTestId(`mood-${MOODS[1].value}`));
    type("party time");
    await click(byTestId("studio-generate"));
    expect(generateStudioBehavior.mock.calls[0][0].mood).toBe(MOODS[1].value);
  });

  it("explains a fallback result", async () => {
    generateStudioBehavior.mockResolvedValueOnce(FALLBACK);
    await renderStudio();
    type("rapid strobe");
    await click(byTestId("studio-generate"));
    expect(status()).toBe("The Tester never approved a draft, so REVA played the safe fallback behavior.");
    expect(byTestId("studio-validation")!.textContent).toContain("Safe fallback · 3 retries");
    expect(byTestId("studio-trace")!.textContent).toContain("FALLBACK");
  });

  it("shows a friendly error and keeps the prompt", async () => {
    generateStudioBehavior.mockRejectedValueOnce(new ApiError("offline", 0));
    await renderStudio();
    type("disco");
    await click(byTestId("studio-generate"));
    expect(status()).toContain("I can't reach my brain right now");
    expect(prompt().value).toBe("disco");
    expect(byTestId("studio-trace")).toBeNull();
  });

  it("does nothing for an empty prompt or while a run is pending", async () => {
    generateStudioBehavior.mockReturnValueOnce(new Promise(() => {}));
    await renderStudio();
    await click(byTestId("studio-generate"));
    expect(generateStudioBehavior).not.toHaveBeenCalled();
    expect(byTestId("studio-generate")!.getAttribute("aria-disabled")).toBe("true");

    type("disco");
    await click(byTestId("studio-generate"));
    await click(byTestId("studio-generate"));
    expect(generateStudioBehavior).toHaveBeenCalledTimes(1);
  });

  it("example chips fill the prompt; Ctrl+Enter generates", async () => {
    generateStudioBehavior.mockResolvedValueOnce(DISCO);
    await renderStudio();
    const chip = [...document.querySelectorAll("button")].find((b) => b.textContent === "disco strobe party")!;
    await click(chip);
    expect(prompt().value).toBe("disco strobe party");
    expect(document.activeElement).toBe(prompt());

    await act(async () => {
      prompt().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(generateStudioBehavior).not.toHaveBeenCalled();
    await act(async () => {
      prompt().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect(generateStudioBehavior).toHaveBeenCalledTimes(1);
  });

  it("replays the behavior on the robot", async () => {
    vi.useFakeTimers();
    generateStudioBehavior.mockResolvedValueOnce(DISCO);
    await renderStudio();
    type("disco");
    await click(byTestId("studio-generate"));
    await act(async () => vi.advanceTimersByTime(3000));
    expect(expression()).toBe("neutral");
    await click(byTestId("studio-replay"));
    expect(expression()).toBe("excited");
  });

  it("copies the JSON to the clipboard", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    generateStudioBehavior.mockResolvedValueOnce(DISCO);
    await renderStudio();
    type("disco");
    await click(byTestId("studio-generate"));
    await click(byTestId("studio-copy"));
    expect(writeText).toHaveBeenCalledWith(JSON.stringify(DISCO.behavior, null, 2));
    expect(byTestId("studio-action-status")!.textContent).toBe("Copied the BehaviorJSON to your clipboard.");
  });

  it("explains when copying isn't allowed", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } });
    generateStudioBehavior.mockResolvedValueOnce(DISCO);
    await renderStudio();
    type("disco");
    await click(byTestId("studio-generate"));
    await click(byTestId("studio-copy"));
    expect(byTestId("studio-action-status")!.textContent).toContain("Couldn't copy here");
  });

  it("downloads valid JSON named after the behavior", async () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => "blob:reva");
    const revokeObjectURL = vi.fn();
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    const clicked: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this);
    });
    generateStudioBehavior.mockResolvedValueOnce(DISCO);
    await renderStudio();
    type("disco");
    await click(byTestId("studio-generate"));
    await click(byTestId("studio-download"));

    expect(clicked).toHaveLength(1);
    expect(clicked[0].download).toBe("beh_studio_disco_01.json");
    expect(clicked[0].href).toBe("blob:reva");
    const blob = createObjectURL.mock.calls[0][0];
    expect(blob.type).toBe("application/json");
    expect(JSON.parse(await blob.text())).toEqual(DISCO.behavior);
    expect(byTestId("studio-action-status")!.textContent).toBe("Downloaded beh_studio_disco_01.json.");

    expect(revokeObjectURL).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(1000));
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:reva");
  });

  it("can cancel a run that takes too long", async () => {
    generateStudioBehavior.mockReturnValueOnce(new Promise(() => {}));
    await renderStudio();
    expect(byTestId("studio-cancel")).toBeNull();
    type("disco");
    await click(byTestId("studio-generate"));
    const signal = generateStudioBehavior.mock.calls[0][1]!;
    await click(byTestId("studio-cancel"));
    expect(signal.aborted).toBe(true);
    expect(status()).toBe("Cancelled. Edit your idea or try again.");
    expect(byTestId("studio-generate")!.textContent).toBe("Generate");
    expect(prompt().value).toBe("disco");

    generateStudioBehavior.mockResolvedValueOnce(DISCO);
    await click(byTestId("studio-generate"));
    expect(byTestId("studio-validation")).not.toBeNull();
  });

  it("aborts the request in flight on unmount", async () => {
    generateStudioBehavior.mockReturnValueOnce(new Promise(() => {}));
    const view = await renderStudio();
    type("disco");
    await click(byTestId("studio-generate"));
    const signal = generateStudioBehavior.mock.calls[0][1]!;
    expect(signal.aborted).toBe(false);
    view.unmount();
    expect(signal.aborted).toBe(true);
  });
});

describe("behaviorFileName", () => {
  it.each([
    [{ behavior_id: "beh_studio_disco_01", name: "x" }, "beh_studio_disco_01.json"],
    [{ behavior_id: "../../etc/passwd", name: "x" }, "etc_passwd.json"],
    [{ behavior_id: "", name: "safe disco!" }, "safe_disco.json"],
    [{ behavior_id: "", name: "" }, "reva_behavior.json"],
    [{ behavior_id: "///", name: "" }, "reva_behavior.json"],
  ])("%o -> %s", (behavior, expected) => {
    expect(behaviorFileName(behavior)).toBe(expected);
  });
});
