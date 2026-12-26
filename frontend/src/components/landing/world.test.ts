import { describe, expect, it } from "vitest";
import { DESKTOP_VIEW, NARROW_SHIFT, NARROW_SHRINK, SCENES, SOLIDS, deskFit, narrowness, project, stillFit } from "./world";

const camera = SCENES[0].camera;

describe("narrowness", () => {
  it("is 0 in wide windows, 1 at the narrowest desktop width, and in between", () => {
    expect(narrowness(1920)).toBe(0);
    expect(narrowness(1280)).toBe(0);
    expect(narrowness(1024)).toBeCloseTo(0.5);
    expect(narrowness(768)).toBe(1);
    expect(narrowness(400)).toBe(1);
  });
});

describe("deskFit: one rule for the 3D desk and the flat pictures", () => {
  const scale = (width: number, height: number) => deskFit(camera, width, height).scale;

  it("is the scene as drawn at 1440 x 900", () => {
    const fit = deskFit(camera, 1440, 900);
    expect(fit.scale).toBeCloseTo(1);
    expect(fit.at[0]).toBeCloseTo(camera.frame[0] * 1440);
    expect(fit.at[1]).toBeCloseTo(camera.frame[1] * 900);
  });

  it("fits the height too: a wide, short window shrinks the desk instead of cropping it", () => {
    // 1882 x 888 (a 1080p laptop with a toolbar) used to scale by width, 1.31x, and crop the desk.
    expect(scale(1882, 888)).toBeCloseTo(888 / 900);
    // The spare width is shared by both sides, so the desk keeps clear of the copy.
    const fit = deskFit(camera, 1882, 888);
    const drawn = DESKTOP_VIEW[0] * fit.scale;
    expect(fit.at[0]).toBeCloseTo((1882 - drawn) / 2 + camera.frame[0] * drawn);
  });

  it("doesn't zoom in past the window's height in a big window (2560 x 1300)", () => {
    expect(scale(2560, 1300)).toBeCloseTo(1300 / 900);
    expect(scale(2560, 1300)).toBeLessThan(2560 / 1440);
  });

  it("fits the width in a taller window, centring the scene in the spare height", () => {
    expect(scale(1440, 1100)).toBeCloseTo(1);
    expect(deskFit(camera, 1440, 1100).at[1]).toBeCloseTo(100 + camera.frame[1] * 900);
  });

  it("shrinks and moves the desk out from under the copy in narrow landscape windows", () => {
    const fit = deskFit(camera, 900, 600);
    const n = narrowness(900);
    const plain = Math.min(900 / 1440, 600 / 900);
    expect(fit.scale).toBeCloseTo(plain * (1 - NARROW_SHRINK * n));
    const centred = [(900 - 1440 * plain) / 2 + camera.frame[0] * 1440 * plain, (600 - 900 * plain) / 2 + camera.frame[1] * 900 * plain];
    expect(fit.at[0]).toBeCloseTo(centred[0] + NARROW_SHIFT[0] * n * 900);
    expect(fit.at[1]).toBeCloseTo(centred[1] + NARROW_SHIFT[1] * n * 600);
  });

  it("only moves it down on portrait tablets, where the copy is above it (a step right would crop it)", () => {
    const fit = deskFit(camera, 820, 1180);
    expect(fit.at[0]).toBeCloseTo(camera.frame[0] * 820);
    expect(fit.at[1]).toBeGreaterThan((1180 - 900 * (820 / 1440)) / 2 + camera.frame[1] * 900 * (820 / 1440));
  });

  it("the flat picture lands exactly where the 3D desk does, for every scene and window", () => {
    const windows = [[1366, 768], [1440, 900], [1882, 888], [1920, 1080], [2560, 1300], [820, 1180], [1024, 700]];
    for (const scene of SCENES) {
      for (const [width, height] of windows) {
        const fit = deskFit(scene.camera, width, height);
        const { origin, translate, scale: still } = stillFit(scene.camera, width, height);
        const slice = Math.max(width / DESKTOP_VIEW[0], height / DESKTOP_VIEW[1]);
        expect(origin[0] + translate[0]).toBeCloseTo(fit.at[0]);
        expect(origin[1] + translate[1]).toBeCloseTo(fit.at[1]);
        expect(slice * still).toBeCloseTo(fit.scale);
      }
    }
  });
});

describe("the Memory scene", () => {
  it("stands REBOT beside the notebook, not in front of its weak-topic line", () => {
    const memory = SCENES.find((scene) => scene.id === "memory")!;
    const notebook = SOLIDS.find((solid) => solid.id === "notebook")!;
    // The notebook's rightmost point on screen is its back-right corner.
    const notebookRight = project(notebook.x + notebook.w, notebook.y)[0];
    // REBOT's picture is centred on her spot, 492:797 like the still.
    const rebot = memory.rebot!;
    const rebotLeft = project(rebot.x, rebot.y)[0] - (rebot.height * (492 / 797)) / 2;
    expect(rebotLeft).toBeGreaterThan(notebookRight);
  });
});
