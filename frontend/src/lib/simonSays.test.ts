import { describe, expect, it } from "vitest";

import {
  SIMON_FLASH_MS,
  SIMON_GAP_MS,
  SIMON_INITIAL_STATE,
  SIMON_PADS,
  SIMON_WIN_ROUNDS,
  getPad,
  randomPad,
  simonReducer,
  simonResult,
  type SimonAction,
  type SimonState,
} from "@/lib/simonSays";
import { BEHAVIOR_LIMITS, EYE_PRESETS } from "@/types/rebot";

const run = (actions: SimonAction[], from: SimonState = SIMON_INITIAL_STATE) => actions.reduce(simonReducer, from);
const press = (pad: SimonState["sequence"][number], nextPad: SimonState["sequence"][number] = "curious"): SimonAction => ({
  type: "press",
  pad,
  nextPad,
});

describe("Simon Says pads", () => {
  it("are four distinct expressions, colors and tones", () => {
    expect(SIMON_PADS).toHaveLength(4);
    expect(new Set(SIMON_PADS.map((p) => p.eyes)).size).toBe(4);
    expect(new Set(SIMON_PADS.map((p) => p.color)).size).toBe(4);
    expect(new Set(SIMON_PADS.map((p) => p.toneHz)).size).toBe(4);
    for (const pad of SIMON_PADS) {
      expect(EYE_PRESETS).toContain(pad.eyes);
      expect(pad.color).toMatch(/^#[0-9A-F]{6}$/);
    }
  });

  it("flash and gap respect the 250 ms anti-flicker minimum", () => {
    expect(SIMON_FLASH_MS).toBeGreaterThanOrEqual(BEHAVIOR_LIMITS.minKeyframeDurationMs);
    expect(SIMON_GAP_MS).toBeGreaterThanOrEqual(BEHAVIOR_LIMITS.minKeyframeDurationMs);
  });

  it("randomPad maps [0, 1) onto every pad and clamps bad sources", () => {
    expect(randomPad(() => 0)).toBe("happy");
    expect(randomPad(() => 0.3)).toBe("curious");
    expect(randomPad(() => 0.6)).toBe("excited");
    expect(randomPad(() => 0.999)).toBe("wink");
    expect(randomPad(() => 1)).toBe("wink");
    expect(randomPad(() => -0.5)).toBe("happy");
  });

  it("getPad falls back to the first pad for an unknown id", () => {
    expect(getPad("wink").label).toBe("Wink");
    expect(getPad("nope" as never).id).toBe("happy");
  });
});

describe("simonReducer", () => {
  it("starts a new game showing a one-pad sequence", () => {
    const state = run([{ type: "start", firstPad: "excited" }]);
    expect(state).toEqual({ phase: "showing", sequence: ["excited"], inputIndex: 0, gameId: 1 });
  });

  it("ignores presses until REBOT has finished showing", () => {
    const showing = run([{ type: "start", firstPad: "happy" }]);
    expect(simonReducer(showing, press("happy"))).toBe(showing);
    expect(simonReducer(SIMON_INITIAL_STATE, press("happy"))).toBe(SIMON_INITIAL_STATE);
  });

  it("adds a pad and shows again after a correct round", () => {
    const state = run([{ type: "start", firstPad: "happy" }, { type: "shown" }, press("happy", "wink")]);
    expect(state.phase).toBe("showing");
    expect(state.sequence).toEqual(["happy", "wink"]);
    expect(state.inputIndex).toBe(0);
  });

  it("tracks progress within a round", () => {
    const state = run([
      { type: "start", firstPad: "happy" },
      { type: "shown" },
      press("happy", "wink"),
      { type: "shown" },
      press("happy"),
    ]);
    expect(state.phase).toBe("input");
    expect(state.inputIndex).toBe(1);
  });

  it("loses on the first wrong pad", () => {
    const state = run([{ type: "start", firstPad: "happy" }, { type: "shown" }, press("wink")]);
    expect(state.phase).toBe("lost");
    expect(simonResult(state)).toEqual({ won: false, score: 0, rounds: 1 });
  });

  it(`wins after repeating ${SIMON_WIN_ROUNDS} rounds`, () => {
    let state = run([{ type: "start", firstPad: "happy" }]);
    for (let round = 1; round <= SIMON_WIN_ROUNDS; round++) {
      state = simonReducer(state, { type: "shown" });
      for (const pad of [...state.sequence]) state = simonReducer(state, press(pad, "happy"));
    }
    expect(state.phase).toBe("won");
    expect(state.sequence).toHaveLength(SIMON_WIN_ROUNDS);
    expect(simonResult(state)).toEqual({ won: true, score: SIMON_WIN_ROUNDS, rounds: SIMON_WIN_ROUNDS });
  });

  it("scores the rounds completed when losing later", () => {
    const state = run([
      { type: "start", firstPad: "happy" },
      { type: "shown" },
      press("happy", "curious"),
      { type: "shown" },
      press("happy"),
      press("wink"),
    ]);
    expect(simonResult(state)).toEqual({ won: false, score: 1, rounds: 2 });
  });

  it("reset returns to idle but keeps counting games", () => {
    const state = run([{ type: "start", firstPad: "happy" }, { type: "reset" }, { type: "start", firstPad: "wink" }]);
    expect(state.gameId).toBe(2);
    expect(run([{ type: "start", firstPad: "happy" }, { type: "reset" }])).toMatchObject({ phase: "idle", gameId: 1 });
    expect(simonResult(run([{ type: "reset" }]))).toBeNull();
  });

  it("ignores a stray 'shown' outside the showing phase", () => {
    const input = run([{ type: "start", firstPad: "happy" }, { type: "shown" }]);
    expect(simonReducer(input, { type: "shown" })).toBe(input);
  });
});
