import { describe, expect, it } from "vitest";

import { FACING_VIEWER, HERO_TOUR, RebotTour, SCENE_REACTIONS, angleDelta, headingTo, type TourReaction } from "./rebotTour";
import { SOLIDS, drawer, type Solid } from "./world";

const DT = 1 / 60;

/** Run the tour for `seconds`, returning each reaction and REBOT's positions. */
function run(seconds: number) {
  const tour = new RebotTour();
  const reactions: TourReaction[] = [];
  const path: Array<[number, number]> = [];
  for (let t = 0; t < seconds; t += DT) {
    const r = tour.step(DT);
    if (r) reactions.push(r);
    path.push([tour.x, tour.y]);
  }
  return { tour, reactions, path };
}

const loopSeconds = () => {
  // Hold times plus walking at 1.5 units per second, with margin.
  let s = 0;
  for (let i = 0; i < HERO_TOUR.length; i++) {
    const a = HERO_TOUR[i].at;
    const b = HERO_TOUR[(i + 1) % HERO_TOUR.length].at;
    s += HERO_TOUR[i].hold + Math.hypot(b[0] - a[0], b[1] - a[1]) / 1.5;
  }
  return s;
};

/** Distance from a point to a solid's footprint on the desk. */
function distanceTo(solid: Solid, [x, y]: [number, number]) {
  const dx = Math.max(solid.x - x, 0, x - (solid.x + solid.w));
  const dy = Math.max(solid.y - y, 0, y - (solid.y + solid.d));
  return Math.hypot(dx, dy);
}

describe("RebotTour", () => {
  it("starts home, facing the viewer", () => {
    const tour = new RebotTour();
    expect([tour.x, tour.y]).toEqual([...HERO_TOUR[0].at]);
    expect(tour.heading).toBe(FACING_VIEWER);
  });

  it("reacts at every stop, in order, and loops", () => {
    const { reactions } = run(loopSeconds() + 3);
    const expected = HERO_TOUR.map((s) => ({ eyes: s.eyes, act: s.act }));
    expect(reactions.slice(0, expected.length)).toEqual(expected);
    // Back at the start of the loop.
    expect(reactions[expected.length]).toEqual(expected[0]);
  });

  it("keeps clear of everything tall on the desk", () => {
    const tall = [...SOLIDS.filter((s) => s.h >= 0.8), drawer(false), drawer(true)];
    const coins = [
      [11.1, 9.1],
      [14.6, 4.8],
    ];
    const { path } = run(loopSeconds());
    for (const point of path) {
      for (const solid of tall) expect(distanceTo(solid, point), `${solid.id} at ${point}`).toBeGreaterThan(1);
      for (const c of coins) expect(Math.hypot(point[0] - c[0], point[1] - c[1])).toBeGreaterThan(1.4);
    }
  });

  it("turns towards what it reacts to, but keeps its face in view", () => {
    const tour = new RebotTour();
    const pads = HERO_TOUR[1];
    // Walk to the pads and settle there.
    for (let t = 0; t < 20 && !(tour.stop === pads && !tour.walking && tour.x === pads.at[0]); t += DT) tour.step(DT);
    for (let i = 0; i < 60; i++) tour.step(DT);
    const towardPads = headingTo(pads.at, pads.look!);
    const turned = angleDelta(FACING_VIEWER, tour.heading);
    const full = angleDelta(FACING_VIEWER, towardPads);
    expect(Math.sign(turned)).toBe(Math.sign(full));
    expect(Math.abs(turned)).toBeGreaterThan(0.3);
    expect(Math.abs(turned)).toBeLessThan(Math.abs(full));
  });

  it("never turns its face more than about 50 degrees from the viewer at a stop", () => {
    // Checked once REBOT has settled at each stop: the heading just before it walks on.
    const tour = new RebotTour();
    const settled: number[] = [];
    let wasWalking = false;
    for (let t = 0; t < loopSeconds() + 3; t += DT) {
      const heading = tour.heading;
      tour.step(DT);
      if (tour.walking && !wasWalking) settled.push(heading);
      wasWalking = tour.walking;
    }
    expect(settled.length).toBeGreaterThanOrEqual(HERO_TOUR.length - 2);
    for (const heading of settled) expect(Math.abs(angleDelta(FACING_VIEWER, heading))).toBeLessThanOrEqual(0.9 + 1e-9);
  });

  it("bobs while walking and stands still when it arrives", () => {
    const tour = new RebotTour();
    for (let t = 0; t < HERO_TOUR[0].hold + 0.5; t += DT) tour.step(DT);
    expect(tour.walking).toBe(true);
    let maxLift = 0;
    for (let i = 0; i < 30; i++) {
      tour.step(DT);
      maxLift = Math.max(maxLift, tour.lift);
    }
    expect(maxLift).toBeGreaterThan(0.05);
    for (let t = 0; t < 5; t += DT) tour.step(DT);
    expect(tour.walking).toBe(false);
    expect(tour.lift).toBe(0);
  });

  it("measures angles the short way round", () => {
    expect(angleDelta(0, Math.PI / 2)).toBeCloseTo(Math.PI / 2);
    expect(angleDelta(-3, 3)).toBeCloseTo(6 - Math.PI * 2);
    expect(angleDelta(1, 1 + Math.PI * 4)).toBeCloseTo(0);
  });

  it("has in-place reactions for the scenes REBOT stands in", () => {
    expect(SCENE_REACTIONS.memory!.length).toBeGreaterThan(0);
    expect(SCENE_REACTIONS.wardrobe!.length).toBeGreaterThan(0);
  });
});
