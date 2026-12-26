import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StarMatchGame } from "@/components/games/StarMatchGame";
import type { GameComponentProps } from "@/components/games/types";
import { RebotSessionProvider } from "@/components/RebotSession";
import * as api from "@/lib/api";
import { ApiError } from "@/lib/api";
import { STAR_MATCH_MISMATCH_MS } from "@/lib/starMatch";
import { soundSynth } from "@/lib/soundSynth";
import { installMemoryStorage } from "@/test/memoryStorage";
import { render } from "@/test/render";
import type { GameResultResponse, ProactiveResponse } from "@/types/rebot";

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
    recordGameResult: vi.fn(),
  };
});

const recordGameResult = vi.mocked(api.recordGameResult);
const KEY = "rebot:game-best:star_match";

function seeded(seed = 7) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function saved(coins = 5): GameResultResponse {
  return {
    game_id: "gam_1",
    session_id: "student_default",
    game_type: "star_match",
    recorded: true,
    high_score: 90,
    best_metric: { moves: 6 },
    coins_earned: coins,
    total_coins: 105,
    memory_updates: [],
  };
}

const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const click = (id: string) => act(async () => byTestId(id).click());
const advance = (ms: number) => act(async () => vi.advanceTimersByTime(ms));
const cards = () => [...document.querySelectorAll<HTMLButtonElement>('[data-testid^="star-card-"]')];
/** The icon on each card (drawn face down too, just turned away). */
const icons = () => cards().map((card) => card.querySelector("svg[data-icon]")!.getAttribute("data-icon")!);
const faces = () => cards().map((card) => card.dataset.face);
const flip = (index: number) => act(async () => cards()[index].click());

function pairIndexes(): Array<[number, number]> {
  const seen = new Map<string, number>();
  const pairs: Array<[number, number]> = [];
  icons().forEach((icon, i) => {
    if (seen.has(icon)) pairs.push([seen.get(icon)!, i]);
    else seen.set(icon, i);
  });
  return pairs;
}

let props: GameComponentProps;
let uninstall: () => void;

async function renderGame(overrides: Partial<GameComponentProps> = {}) {
  props = {
    blockedReason: null,
    paused: false,
    onActiveChange: vi.fn(),
    onBack: vi.fn(),
    onBubble: vi.fn(),
    onMove: vi.fn(),
    storageKey: KEY,
    random: seeded(),
    ...overrides,
  };
  const view = render(
    <RebotSessionProvider>
      <StarMatchGame {...props} />
    </RebotSessionProvider>,
  );
  await act(async () => {});
  return {
    ...view,
    rerenderWith: (more: Partial<GameComponentProps>) => {
      props = { ...props, ...more };
      view.rerender(
        <RebotSessionProvider>
          <StarMatchGame {...props} />
        </RebotSessionProvider>,
      );
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  ({ uninstall } = installMemoryStorage());
});
afterEach(() => {
  uninstall();
  vi.clearAllMocks();
});

describe("Star Match", () => {
  it("deals a 4×3 board face down, or 4×4 on Harder", async () => {
    await renderGame();
    expect(byTestId("star-match").dataset.phase).toBe("setup");
    expect(vi.mocked(props.onBubble)).toHaveBeenLastCalledWith("Pick a board and I'll shuffle the stars!");
    await click("star-match-start");
    expect(cards()).toHaveLength(12);
    expect(faces().every((face) => face === "down")).toBe(true);
    expect(byTestId("star-match-moves").textContent).toBe("Moves: 0");
    expect(props.onActiveChange).toHaveBeenLastCalledWith(true);
    expect(props.onMove).toHaveBeenCalledWith("nod");
  });

  it("offers the harder 4×4 board", async () => {
    await renderGame();
    await click("star-match-grid-4x4");
    expect(byTestId("star-match-grid-4x4").getAttribute("aria-checked")).toBe("true");
    await click("star-match-start");
    expect(cards()).toHaveLength(16);
  });

  it("turns a mismatch back over after a moment, with a tone and REBOT's 'so close'", async () => {
    const tone = vi.spyOn(soundSynth, "playTone");
    await renderGame();
    await click("star-match-start");
    const [a] = pairIndexes()[0];
    const other = icons().findIndex((icon) => icon !== icons()[a]);
    await flip(a);
    await flip(other);
    expect(faces()[a]).not.toBe("down");
    expect(faces()[other]).not.toBe("down");
    expect(byTestId("star-match-moves").textContent).toBe("Moves: 1");
    expect(tone).toHaveBeenLastCalledWith(247, 160);
    expect(props.onBubble).toHaveBeenLastCalledWith("Ooh, so close! Remember where those were.");

    await advance(STAR_MATCH_MISMATCH_MS - 1);
    expect(faces()[a]).not.toBe("down");
    await advance(1);
    expect(faces()[a]).toBe("down");
    expect(faces()[other]).toBe("down");
  });

  it("keeps a pair face up, hops, and doesn't count re-clicks", async () => {
    await renderGame();
    await click("star-match-start");
    const [a, b] = pairIndexes()[0];
    await flip(a);
    await flip(a); // the same card again: not a move
    await flip(b);
    expect(cards()[a].dataset.matched).toBe("true");
    expect(cards()[a].getAttribute("aria-label")).toMatch(/matched$/);
    expect(byTestId("star-match-moves").textContent).toBe("Moves: 1");
    expect(props.onMove).toHaveBeenCalledWith("hop");
    await advance(5000);
    expect(faces()[a]).not.toBe("down");
    await flip(a); // matched: nothing happens
    expect(byTestId("star-match-moves").textContent).toBe("Moves: 1");
  });

  it("wins, saves the board for coins, and keeps the best on this device", async () => {
    recordGameResult.mockResolvedValueOnce(saved(5));
    const storeRefresh = vi.mocked(api.getStoreState);
    await renderGame();
    await click("star-match-start");
    await advance(3000); // the clock waits for the first flip
    expect(byTestId("star-match-time").textContent).toBe("Time: 0:00");
    for (const [a, b] of pairIndexes()) {
      await flip(a);
      await advance(2000);
      await flip(b);
    }
    expect(byTestId("star-match").dataset.phase).toBe("won");
    expect(byTestId("star-match-end").textContent).toContain("6 moves in 0:12 · 90 points");
    expect(props.onMove).toHaveBeenCalledWith("wave");
    expect(props.onActiveChange).toHaveBeenLastCalledWith(false);
    // Focus moves to Play again, bringing the end card into view.
    expect(document.activeElement).toBe(byTestId("star-match-again"));

    expect(recordGameResult).toHaveBeenCalledTimes(1);
    expect(recordGameResult.mock.calls[0][0]).toMatchObject({
      session_id: "student_default",
      game_type: "star_match",
      won: true,
      score: 90,
      rounds: 6,
      metadata: { moves: 6, elapsed_sec: 12, grid: "4x3", pairs: 6 },
    });
    expect(recordGameResult.mock.calls[0][0].local_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(byTestId("star-match-saved").textContent).toBe("+5 coins for playing!");
    // Coins changed, so the wallet is fetched again.
    expect(storeRefresh.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(JSON.parse(window.localStorage.getItem(KEY)!)).toEqual({
      high_score: 90,
      best_metric: { moves: 6, elapsed_sec: 12, pairs: 6 },
    });
  });

  it("still keeps the device best when the backend can't be reached", async () => {
    recordGameResult.mockRejectedValueOnce(new ApiError("offline", 0));
    await renderGame();
    await click("star-match-start");
    for (const [a, b] of pairIndexes()) {
      await flip(a);
      await flip(b);
    }
    expect(byTestId("star-match-saved").textContent).toBe(
      "REBOT couldn't reach the server. Your best is saved on this device.",
    );
    expect(JSON.parse(window.localStorage.getItem(KEY)!).high_score).toBe(90);
  });

  it("stops the clock while the Games page is hidden", async () => {
    const view = await renderGame();
    await click("star-match-start");
    await flip(0);
    await advance(5000);
    expect(byTestId("star-match-time").textContent).toBe("Time: 0:05");
    await act(async () => view.rerenderWith({ paused: true }));
    await advance(60_000);
    expect(byTestId("star-match-time").textContent).toBe("Time: 0:05");
    await act(async () => view.rerenderWith({ paused: false }));
    await advance(2000);
    expect(byTestId("star-match-time").textContent).toBe("Time: 0:07");
  });

  it("can't start during a focus sprint", async () => {
    await renderGame({ blockedReason: "Finish or reset your focus sprint first." });
    expect(props.onBubble).toHaveBeenLastCalledWith("Let's finish your focus sprint first, then we can play!");
    expect(byTestId("star-match-start").getAttribute("aria-disabled")).toBe("true");
    await click("star-match-start");
    expect(cards()).toHaveLength(0);
  });

  it("plays from the keyboard: arrows move between cards", async () => {
    await renderGame();
    await click("star-match-start");
    act(() => cards()[0].focus());
    const press = (key: string) =>
      act(async () => {
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      });
    await press("ArrowRight");
    expect(document.activeElement).toBe(cards()[1]);
    await press("ArrowDown");
    expect(document.activeElement).toBe(cards()[5]);
    await press("ArrowUp");
    await press("ArrowLeft");
    expect(document.activeElement).toBe(cards()[0]);
    await press("ArrowLeft"); // the edge: stays put
    expect(document.activeElement).toBe(cards()[0]);
  });

  it("Play again deals a fresh board; Back to games leaves", async () => {
    recordGameResult.mockResolvedValue(saved(0));
    await renderGame();
    await click("star-match-start");
    for (const [a, b] of pairIndexes()) {
      await flip(a);
      await flip(b);
    }
    expect(byTestId("star-match-saved").textContent).toBe("Saved! You've earned today's game coins already.");
    await click("star-match-again");
    expect(byTestId("star-match").dataset.phase).toBe("playing");
    expect(byTestId("star-match-moves").textContent).toBe("Moves: 0");
    expect(faces().every((face) => face === "down")).toBe(true);

    for (const [a, b] of pairIndexes()) {
      await flip(a);
      await flip(b);
    }
    await click("star-match-back");
    expect(props.onBack).toHaveBeenCalledTimes(1);
  });

  it("leaves no timers behind when it closes mid-game", async () => {
    const view = await renderGame();
    await click("star-match-start");
    await flip(0);
    await flip(icons().findIndex((icon) => icon !== icons()[0]));
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
