import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { QUIZ_CORRECT_PAUSE_MS, QUIZ_GENERATE_TIMEOUT_MS, QuizDashGame, quizDoneMessage } from "@/components/games/QuizDashGame";
import type { GameComponentProps } from "@/components/games/types";
import { RebotSessionProvider } from "@/components/RebotSession";
import * as api from "@/lib/api";
import { ApiError } from "@/lib/api";
import { QUIZ_BANK } from "@/lib/quizBank";
import { soundSynth } from "@/lib/soundSynth";
import { installMemoryStorage } from "@/test/memoryStorage";
import { render } from "@/test/render";
import type { GameResultResponse, ProactiveResponse, QuizQuestion } from "@/types/rebot";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    getStoreCatalog: vi.fn(() => Promise.resolve({ items: [], categories: [], slots: [] })),
    getStoreState: vi.fn(() =>
      Promise.resolve({ session_id: "student_default", coins: 0, owned_items: [], equipped_items: {} }),
    ),
    getStreakStatus: vi.fn(() => import("@/test/streaks").then(({ streakStatus }) => streakStatus())),
    getProactiveGreeting: vi.fn(() => new Promise<ProactiveResponse>(() => {})),
    getConversationTurns: vi.fn(() => Promise.resolve({ session_id: "student_default", turns: [] })),
    generateQuizQuestions: vi.fn(),
    recordGameResult: vi.fn(),
  };
});

const generate = vi.mocked(api.generateQuizQuestions);
const recordGameResult = vi.mocked(api.recordGameResult);

/** 8 generated questions; the first answer is always right. */
const GENERATED: QuizQuestion[] = Array.from({ length: 8 }, (_, i) => ({
  id: `g${i}`,
  prompt: `Question ${i + 1}?`,
  options: ["Right", "Wrong A", "Wrong B", "Wrong C"],
  correct_index: 0,
  explanation: `Because ${i + 1}.`,
}));

function savedQuiz(): GameResultResponse {
  return {
    game_id: "gam_2",
    session_id: "student_default",
    game_type: "quiz_dash",
    recorded: true,
    high_score: 50,
    best_metric: { best_streak: 3 },
    coins_earned: 5,
    total_coins: 110,
    memory_updates: [],
  };
}

const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const click = (id: string) => act(async () => byTestId(id)!.click());
const advance = (ms: number) => act(async () => vi.advanceTimersByTime(ms));
const phase = () => byTestId("quiz-dash")!.dataset.phase;
const key = (k: string) =>
  act(async () => {
    byTestId("quiz-dash")!.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
  });

let props: GameComponentProps;
let uninstall: () => void;

async function renderQuiz(overrides: Partial<GameComponentProps> = {}) {
  props = {
    blockedReason: null,
    paused: false,
    onActiveChange: vi.fn(),
    onBack: vi.fn(),
    onBubble: vi.fn(),
    onMove: vi.fn(),
    storageKey: "rebot:game-best:quiz_dash",
    random: () => 0.3,
    ...overrides,
  };
  const view = render(
    <RebotSessionProvider>
      <QuizDashGame {...props} />
    </RebotSessionProvider>,
  );
  await act(async () => {});
  return {
    ...view,
    rerenderWith: (more: Partial<GameComponentProps>) => {
      props = { ...props, ...more };
      view.rerender(
        <RebotSessionProvider>
          <QuizDashGame {...props} />
        </RebotSessionProvider>,
      );
    },
  };
}

/** Start a round of the generated questions. */
async function startGenerated(overrides: Partial<GameComponentProps> = {}) {
  generate.mockResolvedValueOnce({ topic: "Science", source: "mock", questions: GENERATED });
  const view = await renderQuiz(overrides);
  await click("quiz-start");
  return view;
}

beforeEach(() => {
  vi.useFakeTimers();
  ({ uninstall } = installMemoryStorage());
});
afterEach(() => {
  uninstall();
  vi.clearAllMocks();
});

describe("Quick Quiz Dash", () => {
  it("starts on the topic of the student's subject", async () => {
    await renderQuiz({ subject: "Physics" });
    expect(byTestId("quiz-topic-science")!.getAttribute("aria-checked")).toBe("true");
    expect(props.onBubble).toHaveBeenLastCalledWith("You're studying Physics, so I picked Science. Ready?");
  });

  it("falls back to the offline bank when generating isn't available", async () => {
    generate.mockRejectedValueOnce(new ApiError("Not Found", 404));
    await renderQuiz({ subject: "Linear Algebra" });
    await click("quiz-start");
    expect(generate.mock.calls[0][0]).toMatchObject({ topic: "Maths", count: 8, difficulty: "mixed" });
    expect(phase()).toBe("question");
    expect(byTestId("quiz-dash")!.dataset.source).toBe("bank");
    expect(byTestId("quiz-progress")!.textContent).toBe("Question 1 of 8");
    const prompts = QUIZ_BANK.math.map((q) => q.prompt);
    expect(prompts).toContain(byTestId("quiz-question")!.textContent);
  });

  it("falls back when the generated questions are malformed or too few", async () => {
    generate.mockResolvedValueOnce({
      topic: "Science",
      source: "llm",
      questions: [...GENERATED.slice(0, 5), { ...GENERATED[5], correct_index: 9 }],
    });
    await renderQuiz();
    await click("quiz-start");
    expect(byTestId("quiz-dash")!.dataset.source).toBe("bank");
  });

  it("gives up on a slow generator and uses the bank", async () => {
    generate.mockImplementationOnce(
      (_request, signal) =>
        new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
    );
    await renderQuiz();
    await click("quiz-start");
    expect(phase()).toBe("loading");
    expect(props.onActiveChange).toHaveBeenLastCalledWith(true);
    await advance(QUIZ_GENERATE_TIMEOUT_MS);
    expect(phase()).toBe("question");
    expect(byTestId("quiz-dash")!.dataset.source).toBe("bank");
  });

  it("uses valid generated questions", async () => {
    await startGenerated();
    expect(byTestId("quiz-dash")!.dataset.source).toBe("server");
    expect(byTestId("quiz-question")!.textContent).toBe("Question 1?");
  });

  it("answers with keys 1-4, cheers right answers and builds a ×2 streak", async () => {
    const tone = vi.spyOn(soundSynth, "playTone");
    await startGenerated();
    await key("1");
    expect(byTestId("quiz-option-0")!.dataset.correct).toBe("true");
    expect(tone).toHaveBeenLastCalledWith(880, 120);
    expect(props.onMove).toHaveBeenCalledWith("hop");
    await advance(QUIZ_CORRECT_PAUSE_MS);
    expect(byTestId("quiz-progress")!.textContent).toBe("Question 2 of 8");
    await key("1");
    await advance(QUIZ_CORRECT_PAUSE_MS);
    await key("1");
    expect(props.onBubble).toHaveBeenLastCalledWith("3 in a row! Points ×2!");
    expect(byTestId("quiz-score")!.textContent).toContain("Score: 40"); // 10 + 10 + 20
    expect(byTestId("quiz-score")!.textContent).toContain("×2");
  });

  it("explains a wrong answer and waits for Next; the streak resets", async () => {
    await startGenerated();
    await key("1");
    await advance(QUIZ_CORRECT_PAUSE_MS);
    await key("3");
    expect(phase()).toBe("feedback");
    expect(byTestId("quiz-explanation")!.textContent).toBe("The answer is Right. Because 2.");
    expect(byTestId("quiz-status")!.textContent).toBe("Not quite. The answer is Right.");
    await advance(10_000); // no auto-advance after a wrong answer
    expect(phase()).toBe("feedback");
    expect(document.activeElement).toBe(byTestId("quiz-next"));
    await click("quiz-next");
    expect(byTestId("quiz-progress")!.textContent).toBe("Question 3 of 8");
    await key("1");
    expect(byTestId("quiz-score")!.textContent).toContain("Score: 20");
  });

  it("runs out of time after 10 seconds, and counts that once", async () => {
    await startGenerated();
    await advance(9_900);
    expect(phase()).toBe("question");
    expect(byTestId("quiz-timer")!.getAttribute("aria-valuenow")).toBe("1");
    await advance(100);
    expect(phase()).toBe("feedback");
    expect(byTestId("quiz-explanation")!.textContent).toMatch(/^Time's up! The answer is Right\./);
    expect(props.onBubble).toHaveBeenLastCalledWith("Time's up! It was Right.");
    // A key pressed as time ran out doesn't count as a second answer.
    await key("1");
    expect(byTestId("quiz-score")!.textContent).toContain("Score: 0");
  });

  it("pauses the countdown while the Games page is hidden", async () => {
    const view = await startGenerated();
    await advance(4_000);
    await act(async () => view.rerenderWith({ paused: true }));
    await advance(60_000);
    expect(phase()).toBe("question");
    expect(byTestId("quiz-timer")!.getAttribute("aria-valuenow")).toBe("6");
    await act(async () => view.rerenderWith({ paused: false }));
    await advance(6_000);
    expect(phase()).toBe("feedback");
  });

  it("ends with score, best streak and coins, saves the round, and offers what next", async () => {
    recordGameResult.mockResolvedValueOnce(savedQuiz());
    await startGenerated();
    for (let i = 0; i < 8; i += 1) {
      if (i === 4) {
        await key("2"); // one miss in the middle
        await click("quiz-next");
      } else {
        await key("1");
        await advance(QUIZ_CORRECT_PAUSE_MS);
      }
    }
    expect(phase()).toBe("done");
    expect(document.activeElement).toBe(byTestId("quiz-again"));
    expect(byTestId("quiz-end")!.textContent).toContain("Great job! 7 of 8 right.");
    // Streak 1,2,3,4 = 10+10+20+20, miss, then 1,2,3 = 10+10+20.
    expect(byTestId("quiz-final-score")!.textContent).toBe("100 points");
    expect(byTestId("quiz-end")!.textContent).toContain("best streak 4");
    expect(props.onMove).toHaveBeenCalledWith("wave");
    expect(props.onActiveChange).toHaveBeenLastCalledWith(false);
    expect(recordGameResult.mock.calls[0][0]).toMatchObject({
      game_type: "quiz_dash",
      won: true,
      score: 100,
      rounds: 8,
      metadata: { correct: 7, total: 8, best_streak: 4, topic: "general", source: "server" },
    });
    expect(byTestId("quiz-saved")!.textContent).toBe("+5 coins for playing!");
    expect(JSON.parse(window.localStorage.getItem("rebot:game-best:quiz_dash")!)).toEqual({
      high_score: 100,
      best_metric: { correct: 7, total: 8, best_streak: 4 },
    });

    await click("quiz-topics");
    expect(phase()).toBe("setup");
    generate.mockRejectedValueOnce(new ApiError("offline", 0));
    await click("quiz-start");
    expect(byTestId("quiz-progress")!.textContent).toBe("Question 1 of 8");
  });

  it("Play again starts a fresh round; Back to games leaves", async () => {
    recordGameResult.mockRejectedValue(new ApiError("offline", 0));
    await startGenerated();
    for (let i = 0; i < 8; i += 1) {
      await key("4");
      await click("quiz-next");
    }
    expect(byTestId("quiz-end")!.textContent).toContain("Good effort! 0 of 8 right");
    expect(byTestId("quiz-saved")!.textContent).toBe("REBOT couldn't reach the server. Your best is saved on this device.");
    generate.mockResolvedValueOnce({ topic: "x", source: "mock", questions: GENERATED });
    await click("quiz-again");
    expect(byTestId("quiz-score")!.textContent).toContain("Score: 0");
    expect(byTestId("quiz-progress")!.textContent).toBe("Question 1 of 8");
    await act(async () => {}); // let the round settle
    for (let i = 0; i < 8; i += 1) {
      await key("4");
      await click("quiz-next");
    }
    await click("quiz-back");
    expect(props.onBack).toHaveBeenCalledTimes(1);
  });

  it("can't start during a focus sprint", async () => {
    await renderQuiz({ blockedReason: "Finish or reset your focus sprint first." });
    expect(byTestId("quiz-start")!.getAttribute("aria-disabled")).toBe("true");
    await click("quiz-start");
    expect(phase()).toBe("setup");
    expect(generate).not.toHaveBeenCalled();
  });

  it("cancels a pending question fetch and leaves no timers when it closes", async () => {
    let signal: AbortSignal | undefined;
    generate.mockImplementationOnce((_request, s) => {
      signal = s;
      return new Promise(() => {});
    });
    const view = await renderQuiz();
    await click("quiz-start");
    view.unmount();
    expect(signal?.aborted).toBe(true);

    const again = await startGenerated();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    again.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("says something kind at every score", () => {
    expect(quizDoneMessage(8, 8)).toBe("A perfect round! You're a quiz star.");
    expect(quizDoneMessage(4, 8)).toBe("Great job! 4 of 8 right.");
    expect(quizDoneMessage(1, 8)).toBe("Good effort! 1 of 8 right, and every round makes you sharper.");
  });
});
