import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { bestFromServer, bestOf, coinLine, mergeBest, readLocalBest, saveLocalBest } from "@/lib/gameResults";
import { GAMES_REGISTRY, GAME_BEST_KEY_PREFIX, findGame } from "@/lib/gamesRegistry";
import { installMemoryStorage } from "@/test/memoryStorage";
import type { GameResultResponse } from "@/types/rebot";

let uninstall: () => void;
beforeEach(() => {
  ({ uninstall } = installMemoryStorage());
});
afterEach(() => uninstall());

describe("games registry", () => {
  it("lists Simon Says first, then Star Match and Quick Quiz Dash", () => {
    expect(GAMES_REGISTRY.map((game) => game.id)).toEqual(["simon_says", "star_match", "quiz_dash"]);
  });

  it("gives every game a backend slug, a unique storage key and everything a card needs", () => {
    const keys = new Set<string>();
    for (const game of GAMES_REGISTRY) {
      // The backend accepts `^[a-z0-9_]{1,40}$` as game_type.
      expect(game.id).toMatch(/^[a-z0-9_]{1,40}$/);
      expect(game.storageKey).toBe(`${GAME_BEST_KEY_PREFIX}${game.id}`);
      keys.add(game.storageKey);
      expect(game.name.trim()).not.toBe("");
      expect(game.description.trim()).not.toBe("");
      expect(game.howToPlay.trim()).not.toBe("");
      expect(typeof game.icon).toBe("function");
      expect(typeof game.component).toBe("function");
    }
    expect(keys.size).toBe(GAMES_REGISTRY.length);
  });

  it("formats each card's best the way that game is scored", () => {
    expect(findGame("simon_says")!.formatBest({ high_score: 1, best_metric: null })).toBe("Best: 1 round");
    expect(findGame("simon_says")!.formatBest({ high_score: 7, best_metric: { rounds: 7 } })).toBe("Best: 7 rounds");
    expect(findGame("star_match")!.formatBest({ high_score: 95, best_metric: { moves: 12 } })).toBe("Best: 12 moves");
    // No winning board yet: points instead of moves.
    expect(findGame("star_match")!.formatBest({ high_score: 40, best_metric: null })).toBe("Best: 40 points");
    expect(findGame("quiz_dash")!.formatBest({ high_score: 130, best_metric: { best_streak: 5 } })).toBe("Best: 130 points");
  });

  it("finds games by id and nothing else", () => {
    expect(findGame("star_match")?.name).toBe("Star Match");
    expect(findGame("tetris")).toBeNull();
    expect(findGame(null)).toBeNull();
  });
});

describe("game bests", () => {
  it("keeps the highest score, the fewest moves and seconds, and the longest streak", () => {
    expect(
      mergeBest(
        { high_score: 90, best_metric: { moves: 10, elapsed_sec: 50, best_streak: 2 } },
        { high_score: 80, best_metric: { moves: 8, elapsed_sec: 60, best_streak: 4 } },
      ),
    ).toEqual({ high_score: 90, best_metric: { moves: 8, elapsed_sec: 50, best_streak: 4 } });
    expect(mergeBest(null, null)).toBeNull();
    expect(mergeBest({ high_score: 3, best_metric: null }, null)).toEqual({ high_score: 3, best_metric: null });
  });

  it("only counts moves and time from a won game, like the backend", () => {
    expect(bestOf({ game_type: "star_match", won: false, score: 20, rounds: 2, metadata: { moves: 3, elapsed_sec: 9 } })).toEqual({
      high_score: 20,
      best_metric: null,
    });
    expect(
      bestOf({ game_type: "quiz_dash", won: true, score: 60, rounds: 8, metadata: { best_streak: 3, topic: "math" } }),
    ).toEqual({ high_score: 60, best_metric: { best_streak: 3 } });
  });

  it("saves the device best in localStorage and only ever improves it", () => {
    const key = `${GAME_BEST_KEY_PREFIX}star_match`;
    saveLocalBest(key, { game_type: "star_match", won: true, score: 90, rounds: 6, metadata: { moves: 10 } });
    saveLocalBest(key, { game_type: "star_match", won: true, score: 70, rounds: 6, metadata: { moves: 14 } });
    expect(readLocalBest(key)).toEqual({ high_score: 90, best_metric: { moves: 10 } });
  });

  it("ignores a broken or tampered stored best", () => {
    const key = `${GAME_BEST_KEY_PREFIX}quiz_dash`;
    window.localStorage.setItem(key, "{not json");
    expect(readLocalBest(key)).toBeNull();
    window.localStorage.setItem(key, JSON.stringify({ high_score: -5 }));
    expect(readLocalBest(key)).toBeNull();
    window.localStorage.setItem(key, JSON.stringify({ high_score: 40, best_metric: { best_streak: "lots", moves: 9 } }));
    expect(readLocalBest(key)).toEqual({ high_score: 40, best_metric: { moves: 9 } });
  });

  it("reads the server's line for a game", () => {
    expect(bestFromServer(undefined)).toBeNull();
    expect(
      bestFromServer({ game_type: "simon_says", high_score: 6, plays: 3, wins: 1, best_metric: { rounds: 6 }, last_played_at: "x" }),
    ).toEqual({ high_score: 6, best_metric: { rounds: 6 } });
  });

  it("tells the student about coins, the daily cap and offline saves", () => {
    const response = (coins: number) => ({ coins_earned: coins }) as GameResultResponse;
    const localBest = { high_score: 1, best_metric: null };
    expect(coinLine(null)).toBe("Saving…");
    expect(coinLine({ saved: true, response: response(5), localBest })).toBe("+5 coins for playing!");
    expect(coinLine({ saved: true, response: response(0), localBest })).toBe("Saved! You've earned today's game coins already.");
    expect(coinLine({ saved: false, localBest })).toBe("REBOT couldn't reach the server. Your best is saved on this device.");
  });
});
