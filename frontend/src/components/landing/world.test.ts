import { describe, expect, it } from "vitest";
import { DESKTOP_VIEW, NARROW_SHIFT, NARROW_SHRINK, SCENES, narrowness, stillFit } from "./world";

const camera = SCENES[0].camera;

/** Where the transformed picture draws the scene's frame point, and the desk's scale vs the window's width. */
function placed(width: number, height: number) {
  const { origin, translate, scale } = stillFit(camera, width, height);
  const slice = Math.max(width / DESKTOP_VIEW[0], height / DESKTOP_VIEW[1]);
  return { at: [origin[0] + translate[0], origin[1] + translate[1]], deskScale: slice * scale };
}

describe("narrowness", () => {
  it("is 0 in wide windows, 1 at the narrowest desktop width, and in between", () => {
    expect(narrowness(1920)).toBe(0);
    expect(narrowness(1280)).toBe(0);
    expect(narrowness(1024)).toBeCloseTo(0.5);
    expect(narrowness(768)).toBe(1);
    expect(narrowness(400)).toBe(1);
  });
});

describe("stillFit", () => {
  it("leaves the picture as drawn at the size the scenes were drawn for", () => {
    const fit = stillFit(camera, 1440, 900);
    expect(fit.scale).toBeCloseTo(1);
    expect(fit.translate[0]).toBeCloseTo(0);
    expect(fit.translate[1]).toBeCloseTo(0);
  });

  it("scales the flat desk with the window's width, like the 3D desk", () => {
    // A short wide window: the picture would fill by height; the 3D desk scales by width.
    expect(placed(1440, 700).deskScale).toBeCloseTo(1);
    expect(placed(1920, 900).deskScale).toBeCloseTo(1920 / 1440);
  });

  it("shrinks and moves the desk down and right in narrow windows, out from under the copy", () => {
    const { at, deskScale } = placed(768, 760);
    expect(deskScale).toBeCloseTo((768 / 1440) * (1 - NARROW_SHRINK));
    expect(at[0]).toBeCloseTo((camera.frame[0] + NARROW_SHIFT[0]) * 768);
    expect(at[1]).toBeCloseTo((camera.frame[1] + NARROW_SHIFT[1]) * 760);
    // Further right and lower than plain scaling would put it.
    expect(at[0]).toBeGreaterThan(camera.frame[0] * 768);
    expect(at[1]).toBeGreaterThan(camera.frame[1] * 760);
  });
});
