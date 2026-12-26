import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ActivityLockProvider, useActivityLock } from "@/components/activityLock";
import { GamesPanel, type GameLaunch, type GamesPanelProps } from "@/components/GamesPanel";
import { RebotSessionProvider } from "@/components/RebotSession";
import * as api from "@/lib/api";
import { ApiError } from "@/lib/api";
import { GAMES_REGISTRY } from "@/lib/gamesRegistry";
import { installMemoryStorage } from "@/test/memoryStorage";
import { render } from "@/test/render";
import type { GameHighScoresResponse, ProactiveResponse } from "@/types/rebot";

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
    getGameHighScores: vi.fn(),
    generateQuizQuestions: vi.fn(() => Promise.reject(new Error("not built yet"))),
    recordGameResult: vi.fn(),
  };
});

const getGameHighScores = vi.mocked(api.getGameHighScores);

function highScores(scores: GameHighScoresResponse["scores"] = {}): GameHighScoresResponse {
  return { session_id: "student_default", scores };
}

const lock: { current?: ReturnType<typeof useActivityLock> } = {};
function LockProbe() {
  const value = useActivityLock();
  useEffect(() => {
    lock.current = value;
  });
  return null;
}

const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const click = (id: string) => act(async () => byTestId(id)!.click());
const bubble = () => byTestId("games-bubble")!.textContent;

function tree(props: GamesPanelProps) {
  return (
    <RebotSessionProvider>
      <ActivityLockProvider>
        <LockProbe />
        <GamesPanel {...props} />
      </ActivityLockProvider>
    </RebotSessionProvider>
  );
}

async function renderPanel(props: GamesPanelProps = {}) {
  const view = render(tree(props));
  await act(async () => {});
  return { ...view, update: (next: GamesPanelProps) => view.rerender(tree(next)) };
}

let storage: ReturnType<typeof installMemoryStorage>;
beforeEach(() => {
  storage = installMemoryStorage();
  getGameHighScores.mockResolvedValue(highScores());
});
afterEach(() => {
  storage.uninstall();
  vi.clearAllMocks();
});

describe("Games page", () => {
  it("shows a card for every game in the registry, in order", async () => {
    await renderPanel();
    const cards = [...document.querySelectorAll('[data-testid="games-grid"] li')];
    expect(cards.map((card) => card.getAttribute("data-testid"))).toEqual(
      GAMES_REGISTRY.map((game) => `games-card-${game.id}`),
    );
    for (const game of GAMES_REGISTRY) {
      const card = byTestId(`games-card-${game.id}`)!;
      expect(card.querySelector("h3")!.textContent).toBe(game.name);
      expect(card.textContent).toContain(game.description);
      expect(byTestId(`games-best-${game.id}`)!.textContent).toBe("No best yet");
      const play = byTestId(`games-play-${game.id}`)!;
      expect(play.getAttribute("aria-label")).toBe(`Play ${game.name}`);
      expect(document.getElementById(play.getAttribute("aria-describedby")!)!.textContent).toBe(game.howToPlay);
    }
    expect(bubble()).toBe("Pick a game! I'll play along with you.");
  });

  it("shows the server's best scores", async () => {
    getGameHighScores.mockResolvedValue(
      highScores({
        simon_says: { game_type: "simon_says", high_score: 7, plays: 4, wins: 1, best_metric: { rounds: 7 }, last_played_at: "x" },
        star_match: { game_type: "star_match", high_score: 95, plays: 2, wins: 2, best_metric: { moves: 12 }, last_played_at: "x" },
        quiz_dash: { game_type: "quiz_dash", high_score: 130, plays: 1, wins: 1, best_metric: { best_streak: 5 }, last_played_at: "x" },
      }),
    );
    await renderPanel();
    expect(getGameHighScores).toHaveBeenCalledWith("student_default", expect.any(AbortSignal));
    expect(byTestId("games-best-simon_says")!.textContent).toBe("Best: 7 rounds");
    expect(byTestId("games-best-star_match")!.textContent).toBe("Best: 12 moves");
    expect(byTestId("games-best-quiz_dash")!.textContent).toBe("Best: 130 points");
  });

  it("shows the best kept on this device when the server can't be reached, and the better of the two", async () => {
    getGameHighScores.mockRejectedValue(new ApiError("offline", 0));
    storage.store.set("rebot:game-best:star_match", JSON.stringify({ high_score: 80, best_metric: { moves: 9 } }));
    storage.store.set("rebot:game-best:quiz_dash", "{broken");
    await renderPanel();
    expect(byTestId("games-best-star_match")!.textContent).toBe("Best: 9 moves");
    expect(byTestId("games-best-quiz_dash")!.textContent).toBe("No best yet");
  });

  it("opens a game beside REBOT, and Back to games returns to its card", async () => {
    await renderPanel();
    await click("games-play-star_match");
    expect(byTestId("games-panel")!.dataset.open).toBe("star_match");
    expect(byTestId("games-grid")).toBeNull();
    expect(byTestId("star-match")).not.toBeNull();
    expect(byTestId("games-rebot")).not.toBeNull();
    expect(bubble()).toBe("Pick a board and I'll shuffle the stars!");
    // Opened from the grid: nothing to go back to but the games.
    expect(byTestId("games-back-to-study")).toBeNull();

    await click("games-back");
    expect(byTestId("games-grid")).not.toBeNull();
    expect(document.activeElement).toBe(byTestId("games-play-star_match"));
  });

  it("keeps Simon Says' test ids, and its coaching bubble", async () => {
    await renderPanel();
    await click("games-play-simon_says");
    for (const id of ["simon-says", "simon-start", "simon-status", "simon-pad-happy"]) expect(byTestId(id)).not.toBeNull();
    expect(bubble()).toBe("Ready when you are! Press Start game and watch my face.");
  });

  it("holds the focus lock while any game runs, and frees it when the game closes", async () => {
    vi.useFakeTimers();
    await renderPanel();
    await click("games-play-star_match");
    expect(lock.current!.gameActive).toBe(false);
    const timersBefore = vi.getTimerCount();
    await click("star-match-start");
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="star-card-0"]')!.click());
    expect(lock.current!.gameActive).toBe(true);
    expect(vi.getTimerCount()).toBeGreaterThan(timersBefore); // the game's clock is running
    await click("games-back"); // mid-game: the board is dropped
    expect(lock.current!.gameActive).toBe(false);
    // Nothing the game started keeps running once REBOT's short reactions finish.
    await act(async () => vi.advanceTimersByTime(5000));
    expect(vi.getTimerCount()).toBe(timersBefore);
  });

  it("blocks every game during a focus sprint", async () => {
    await renderPanel();
    await act(async () => lock.current!.setFocusActive(true));
    expect(bubble()).toBe("Let's finish your focus sprint first, then we can play!");
    for (const [game, start] of [
      ["simon_says", "simon-start"],
      ["star_match", "star-match-start"],
      ["quiz_dash", "quiz-start"],
    ]) {
      await click(`games-play-${game}`);
      expect(byTestId(start)!.getAttribute("aria-disabled")).toBe("true");
      expect(bubble()).toBe("Let's finish your focus sprint first, then we can play!");
      await click("games-back");
    }
    // And the lock's message no longer names one game.
    await click("games-play-quiz_dash");
    expect(byTestId("quiz-dash")!.textContent).toContain("Finish or reset your focus sprint first.");
  });

  it("opens a game REBOT suggested, with Back to studying", async () => {
    const onReturn = vi.fn();
    const launch: GameLaunch = { gameId: "simon_says", returnTo: "focus", nonce: 1 };
    const view = await renderPanel({ onReturn });
    await act(async () => view.update({ onReturn, launch }));
    expect(byTestId("simon-start")).not.toBeNull();
    await click("games-back-to-study");
    expect(onReturn).toHaveBeenCalledWith("focus");
    expect(byTestId("games-grid")).not.toBeNull();

    // The same launch again (a new nonce) opens it again; an unknown game is ignored.
    await act(async () => view.update({ onReturn, launch: { ...launch, returnTo: "chat", nonce: 2 } }));
    expect(byTestId("simon-says")).not.toBeNull();
    await click("games-back");
    await act(async () => view.update({ onReturn, launch: { gameId: "tetris", returnTo: "chat", nonce: 3 } }));
    expect(byTestId("games-grid")).not.toBeNull();
  });

  it("tells the open game to pause while the page is hidden", async () => {
    vi.useFakeTimers();
    const view = await renderPanel({ shown: true });
    await click("games-play-star_match");
    await click("star-match-start");
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="star-card-0"]')!.click());
    await act(async () => vi.advanceTimersByTime(3000));
    await act(async () => view.update({ shown: false }));
    await act(async () => vi.advanceTimersByTime(60_000));
    await act(async () => view.update({ shown: true }));
    expect(byTestId("star-match-time")!.textContent).toBe("Time: 0:03");
  });

  it("starts the quiz on the remembered subject", async () => {
    await renderPanel({ subject: "Organic Chemistry" });
    await click("games-play-quiz_dash");
    expect(byTestId("quiz-topic-science")!.getAttribute("aria-checked")).toBe("true");
  });

  it("re-reads best scores after a game is saved", async () => {
    vi.useFakeTimers();
    vi.mocked(api.recordGameResult).mockResolvedValue({
      game_id: "gam_1",
      session_id: "student_default",
      game_type: "star_match",
      recorded: true,
      high_score: 90,
      best_metric: { moves: 6 },
      coins_earned: 5,
      total_coins: 5,
      memory_updates: [],
    });
    await renderPanel();
    expect(getGameHighScores).toHaveBeenCalledTimes(1);
    await click("games-play-star_match");
    await click("star-match-start");
    // Solve the board: pair up the cards by their (hidden) icons.
    const cards = [...document.querySelectorAll<HTMLButtonElement>('[data-testid^="star-card-"]')];
    const firstAt = new Map<string, number>();
    for (const [i, card] of cards.entries()) {
      const icon = card.querySelector("svg[data-icon]")!.getAttribute("data-icon")!;
      if (!firstAt.has(icon)) {
        firstAt.set(icon, i);
        continue;
      }
      await act(async () => cards[firstAt.get(icon)!].click());
      await act(async () => card.click());
    }
    expect(byTestId("star-match-saved")!.textContent).toBe("+5 coins for playing!");
    expect(getGameHighScores).toHaveBeenCalledTimes(2);
    await click("games-back");
    expect(byTestId("games-best-star_match")!.textContent).toBe("Best: 6 moves");
  });
});
