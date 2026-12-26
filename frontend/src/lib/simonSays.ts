/**
 * Simon Says rules (PRD FR-12), kept free of React and timers so they are easy
 * to test. `SimonSaysGame` drives the timing, the robot and the sounds.
 *
 * Each round REBOT adds one pad to the sequence and shows the whole sequence;
 * the student repeats it. A wrong pad ends the game; repeating
 * `SIMON_WIN_ROUNDS` sequences wins it.
 */

import type { EyePreset } from "@/types/rebot";

export interface SimonPad {
  id: string;
  /** What the button says, e.g. "Happy". */
  label: string;
  /** Color name for screen readers and the legend. */
  colorName: string;
  /** REBOT's expression while this pad is lit. */
  eyes: EyePreset;
  /** Aura color while lit, `#RRGGBB`. */
  color: string;
  /** Pad tone in Hz (an E-major arpeggio, so every sequence sounds pleasant). */
  toneHz: number;
}

export const SIMON_PADS = [
  { id: "happy", label: "Happy", colorName: "green", eyes: "happy", color: "#34D399", toneHz: 329.63 },
  { id: "curious", label: "Curious", colorName: "blue", eyes: "curious", color: "#38BDF8", toneHz: 415.3 },
  { id: "excited", label: "Excited", colorName: "amber", eyes: "excited", color: "#F59E0B", toneHz: 493.88 },
  { id: "wink", label: "Wink", colorName: "pink", eyes: "wink", color: "#F472B6", toneHz: 659.25 },
] as const satisfies readonly SimonPad[];

export type SimonPadId = (typeof SIMON_PADS)[number]["id"];

/** Rounds to repeat correctly to win (the contract example logs a 5-round win). */
export const SIMON_WIN_ROUNDS = 5;
/**
 * How long each pad stays lit, and the dark gap between pads, while REBOT shows
 * the sequence. Both are at least the 250 ms anti-flicker minimum (PRD 9).
 */
export const SIMON_FLASH_MS = 550;
export const SIMON_GAP_MS = 300;
/** Pause before REBOT starts showing a sequence. */
export const SIMON_LEAD_IN_MS = 700;

export type SimonPhase = "idle" | "showing" | "input" | "won" | "lost";

export interface SimonState {
  phase: SimonPhase;
  sequence: SimonPadId[];
  /** How many pads of the current sequence the student has repeated. */
  inputIndex: number;
  /** Bumped on every new game, so a result is logged once per game. */
  gameId: number;
}

export type SimonAction =
  | { type: "start"; firstPad: SimonPadId }
  | { type: "shown" }
  | { type: "press"; pad: SimonPadId; nextPad: SimonPadId }
  | { type: "reset" };

export const SIMON_INITIAL_STATE: SimonState = { phase: "idle", sequence: [], inputIndex: 0, gameId: 0 };

export function getPad(id: SimonPadId): SimonPad {
  return SIMON_PADS.find((pad) => pad.id === id) ?? SIMON_PADS[0];
}

/** A random pad. `random` must return a number in [0, 1), like `Math.random`. */
export function randomPad(random: () => number = Math.random): SimonPadId {
  const index = Math.min(SIMON_PADS.length - 1, Math.max(0, Math.floor(random() * SIMON_PADS.length)));
  return SIMON_PADS[index].id;
}

export function simonReducer(state: SimonState, action: SimonAction): SimonState {
  switch (action.type) {
    case "start":
      return { phase: "showing", sequence: [action.firstPad], inputIndex: 0, gameId: state.gameId + 1 };
    case "shown":
      return state.phase === "showing" ? { ...state, phase: "input", inputIndex: 0 } : state;
    case "press": {
      if (state.phase !== "input") return state;
      if (action.pad !== state.sequence[state.inputIndex]) return { ...state, phase: "lost" };
      const inputIndex = state.inputIndex + 1;
      if (inputIndex < state.sequence.length) return { ...state, inputIndex };
      if (state.sequence.length >= SIMON_WIN_ROUNDS) return { ...state, phase: "won", inputIndex };
      return { ...state, phase: "showing", sequence: [...state.sequence, action.nextPad], inputIndex: 0 };
    }
    case "reset":
      return { ...SIMON_INITIAL_STATE, gameId: state.gameId };
  }
}

/**
 * Result to log for a finished game: `score` is the number of sequences
 * repeated correctly; `rounds` is the round the game ended on.
 */
export function simonResult(state: SimonState): { won: boolean; score: number; rounds: number } | null {
  if (state.phase === "won") {
    return { won: true, score: state.sequence.length, rounds: state.sequence.length };
  }
  if (state.phase === "lost") {
    return { won: false, score: state.sequence.length - 1, rounds: state.sequence.length };
  }
  return null;
}
