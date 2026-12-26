import { describe, expect, it } from "vitest";

import { FACES, faceFor, resolvePreset } from "@/three/rebotFace";
import { EYE_PRESETS } from "@/types/rebot";

describe("REBOT 3D face", () => {
  it("has a face for every BehaviorJSON eye preset", () => {
    expect(Object.keys(FACES).sort()).toEqual([...EYE_PRESETS].sort());
  });

  it("gives every preset a distinct face", () => {
    const keys = EYE_PRESETS.map((preset) => JSON.stringify(FACES[preset]));
    expect(new Set(keys).size).toBe(EYE_PRESETS.length);
  });

  it("falls back to neutral for unknown presets", () => {
    expect(resolvePreset("grumpy")).toBe("neutral");
    expect(resolvePreset(undefined)).toBe("neutral");
    expect(resolvePreset("wink")).toBe("wink");
  });

  it("closes open eyes on a blink but leaves closed shapes alone", () => {
    expect(faceFor({ preset: "curious", blink: true }).eyes).toEqual(["dash", "dash"]);
    expect(faceFor({ preset: "happy", blink: true }).eyes).toEqual(["arc", "arc"]);
    expect(faceFor({ preset: "wink", blink: true }).eyes).toEqual(["dash", "arc"]);
  });

  it("winks with one open eye and one closed", () => {
    expect(FACES.wink.eyes[0]).not.toBe(FACES.wink.eyes[1]);
  });
});
