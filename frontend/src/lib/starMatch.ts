/**
 * Star Match: a memory game with face-down space cards. Flip two at a time;
 * a pair stays open, two different cards turn back over. Find every pair.
 *
 * Pure state and scoring (the component owns timers, sound and REBOT), so the
 * rules can be tested without a browser.
 */

export const STAR_ICONS = ["planet", "rocket", "star", "moon", "alien", "comet", "satellite", "telescope"] as const;
export type StarIcon = (typeof STAR_ICONS)[number];

/** Spoken names for the cards (screen readers and the status line). */
export const STAR_ICON_LABELS: Record<StarIcon, string> = {
  planet: "Planet",
  rocket: "Rocket",
  star: "Star",
  moon: "Moon",
  alien: "Alien",
  comet: "Comet",
  satellite: "Satellite",
  telescope: "Telescope",
};

export type StarMatchGridId = "4x3" | "4x4";

export const STAR_MATCH_GRIDS: Record<StarMatchGridId, { cols: number; rows: number; pairs: number; label: string }> = {
  "4x3": { cols: 4, rows: 3, pairs: 6, label: "Easy" },
  "4x4": { cols: 4, rows: 4, pairs: 8, label: "Harder" },
};

/** How long two different cards stay face up before turning back over. */
export const STAR_MATCH_MISMATCH_MS = 900;

export interface StarCard {
  /** Position-independent id, stable for React keys. */
  id: number;
  icon: StarIcon;
}

export interface StarMatchState {
  grid: StarMatchGridId;
  cards: StarCard[];
  /** Indexes of face-up cards that aren't matched yet (0, 1 or 2). */
  flipped: number[];
  matched: boolean[];
  /** One move = turning over a second card. */
  moves: number;
  phase: "playing" | "won";
}

export type StarMatchAction = { type: "flip"; index: number } | { type: "hide"; pair: readonly number[] };

/** Fisher-Yates shuffle with an injectable random source in [0, 1). */
function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A fresh, shuffled board: `pairs` different icons, each twice. */
export function createStarMatch(grid: StarMatchGridId, random: () => number = Math.random): StarMatchState {
  const { pairs } = STAR_MATCH_GRIDS[grid];
  const icons = shuffle(STAR_ICONS, random).slice(0, pairs);
  const cards = shuffle([...icons, ...icons], random).map((icon, id) => ({ id, icon }));
  return { grid, cards, flipped: [], matched: cards.map(() => false), moves: 0, phase: "playing" };
}

export function starMatchReducer(state: StarMatchState, action: StarMatchAction): StarMatchState {
  if (action.type === "hide") {
    // Only turn back the pair that missed; a newer flip already moved on.
    const same = state.flipped.length === action.pair.length && state.flipped.every((i, k) => i === action.pair[k]);
    return same ? { ...state, flipped: [] } : state;
  }

  const { index } = action;
  if (state.phase !== "playing" || index < 0 || index >= state.cards.length) return state;
  if (state.matched[index] || state.flipped.includes(index)) return state;

  // Two different cards are still showing: turn them back and start over with this one.
  if (state.flipped.length === 2) return { ...state, flipped: [index] };
  if (state.flipped.length === 0) return { ...state, flipped: [index] };

  const first = state.flipped[0];
  const moves = state.moves + 1;
  if (state.cards[first].icon !== state.cards[index].icon) {
    return { ...state, flipped: [first, index], moves };
  }
  const matched = state.matched.map((m, i) => m || i === first || i === index);
  return { ...state, flipped: [], matched, moves, phase: matched.every(Boolean) ? "won" : "playing" };
}

export function pairsFound(state: StarMatchState): number {
  return state.matched.filter(Boolean).length / 2;
}

/**
 * Points for a finished board, higher is better (the backend keeps the
 * highest): 10 per pair, plus 5 for every move under twice the pair count.
 * A perfect easy board scores 90, a perfect harder one 120.
 */
export function starMatchScore(grid: StarMatchGridId, moves: number): number {
  const { pairs } = STAR_MATCH_GRIDS[grid];
  return pairs * 10 + Math.max(0, 2 * pairs - moves) * 5;
}
