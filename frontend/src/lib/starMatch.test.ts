import { describe, expect, it } from "vitest";

import {
  STAR_ICONS,
  STAR_MATCH_GRIDS,
  createStarMatch,
  pairsFound,
  starMatchReducer,
  starMatchScore,
  type StarMatchState,
} from "@/lib/starMatch";

/** A seeded random source, so boards are shuffled but repeatable. */
function seeded(seed = 7) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/** Indexes of the two cards showing `icon`. */
function pairOf(state: StarMatchState, icon: string): [number, number] {
  const at = state.cards.flatMap((card, i) => (card.icon === icon ? [i] : []));
  return [at[0], at[1]];
}

function flip(state: StarMatchState, ...indexes: number[]) {
  return indexes.reduce((s, index) => starMatchReducer(s, { type: "flip", index }), state);
}

describe("Star Match rules", () => {
  it.each(Object.entries(STAR_MATCH_GRIDS))("deals a %s board: every icon exactly twice, all face down", (id, grid) => {
    const state = createStarMatch(id as keyof typeof STAR_MATCH_GRIDS, seeded());
    expect(state.cards).toHaveLength(grid.cols * grid.rows);
    expect(state.cards).toHaveLength(grid.pairs * 2);
    const counts = new Map<string, number>();
    for (const card of state.cards) counts.set(card.icon, (counts.get(card.icon) ?? 0) + 1);
    expect(counts.size).toBe(grid.pairs);
    expect([...counts.values()].every((n) => n === 2)).toBe(true);
    expect([...counts.keys()].every((icon) => (STAR_ICONS as readonly string[]).includes(icon))).toBe(true);
    expect(state).toMatchObject({ flipped: [], moves: 0, phase: "playing" });
  });

  it("shuffles: different seeds give different boards", () => {
    const a = createStarMatch("4x4", seeded(1)).cards.map((c) => c.icon).join();
    const b = createStarMatch("4x4", seeded(99)).cards.map((c) => c.icon).join();
    expect(a).not.toBe(b);
  });

  it("keeps a pair open and counts one move", () => {
    const start = createStarMatch("4x3", seeded());
    const [a, b] = pairOf(start, start.cards[0].icon);
    const next = flip(start, a, b);
    expect(next.matched[a] && next.matched[b]).toBe(true);
    expect(next.flipped).toEqual([]);
    expect(next.moves).toBe(1);
    expect(pairsFound(next)).toBe(1);
  });

  it("leaves a mismatch showing until it is hidden, and a third flip starts over", () => {
    const start = createStarMatch("4x3", seeded());
    const first = 0;
    const other = start.cards.findIndex((card) => card.icon !== start.cards[0].icon);
    const miss = flip(start, first, other);
    expect(miss.flipped).toEqual([first, other]);
    expect(miss.moves).toBe(1);
    expect(starMatchReducer(miss, { type: "hide", pair: [first, other] }).flipped).toEqual([]);

    const third = start.cards.findIndex((_, i) => i !== first && i !== other);
    expect(flip(miss, third).flipped).toEqual([third]);
    // A stale hide (the student already moved on) changes nothing.
    const moved = flip(miss, third);
    expect(starMatchReducer(moved, { type: "hide", pair: [first, other] })).toBe(moved);
  });

  it("ignores the same card twice, matched cards and out-of-range flips", () => {
    const start = createStarMatch("4x3", seeded());
    const once = flip(start, 0);
    expect(flip(once, 0)).toBe(once);
    const [a, b] = pairOf(start, start.cards[0].icon);
    const matched = flip(start, a, b);
    expect(flip(matched, a)).toBe(matched);
    expect(flip(start, -1)).toBe(start);
    expect(flip(start, 99)).toBe(start);
  });

  it("is won once every pair is found, and then takes no more flips", () => {
    let state = createStarMatch("4x3", seeded());
    for (const icon of new Set(state.cards.map((c) => c.icon))) state = flip(state, ...pairOf(state, icon));
    expect(state.phase).toBe("won");
    expect(state.moves).toBe(6);
    expect(flip(state, 0)).toBe(state);
  });

  it("scores higher for fewer moves, and the harder board higher", () => {
    expect(starMatchScore("4x3", 6)).toBe(90);
    expect(starMatchScore("4x4", 8)).toBe(120);
    expect(starMatchScore("4x3", 10)).toBe(70);
    // Never less than the pairs' worth.
    expect(starMatchScore("4x3", 40)).toBe(60);
    expect(starMatchScore("4x3", 7)).toBeGreaterThan(starMatchScore("4x3", 8));
  });
});
