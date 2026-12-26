import { describe, expect, it } from "vitest";

import { createRebot, DANCE_BEAT_S } from "@/three/rebot";

/** Body group (bounces) and the two shoulder pivots (arms). */
function parts(rig: ReturnType<typeof createRebot>) {
  const body = rig.root.children[0];
  // The shoulder pivots sit at x = -0.66 (REBOT's right) and 0.66, y = 1.28.
  const shoulder = (x: number) =>
    body.children.find((child) => Math.abs(child.position.x - x) < 1e-6 && Math.abs(child.position.y - 1.28) < 1e-6)!;
  return { body, right: shoulder(-0.66), left: shoulder(0.66) };
}

/** Run the rig at 60 fps from `from` to `to` seconds. */
function play(rig: ReturnType<typeof createRebot>, from: number, to: number) {
  let moving = false;
  for (let t = from; t <= to; t += 1 / 60) moving = rig.update(1 / 60, t) || moving;
  return moving;
}

describe("REBOT's horse-riding dance", () => {
  it("bounces on the beat with both hands forward on the reins", () => {
    const rig = createRebot();
    const { body, right, left } = parts(rig);
    play(rig, 0, 1);
    rig.dance(true);
    expect(play(rig, 1, 1 + 2.5 * DANCE_BEAT_S)).toBe(true);
    expect(body.position.y).toBeGreaterThan(0.1); // mid-gallop, up in the air
    expect(left.rotation.x).toBeLessThan(-1); // arms raised forward
    expect(right.rotation.x).toBeLessThan(-1);
    expect(right.rotation.z).toBeGreaterThan(0.2); // crossed toward the middle
    rig.dispose();
  });

  it("swings a lasso overhead in the second eight beats", () => {
    const rig = createRebot();
    const { right, left } = parts(rig);
    rig.dance(true);
    play(rig, 0, 9 * DANCE_BEAT_S);
    expect(right.rotation.z).toBeLessThan(-2.3); // right hand high overhead
    expect(left.rotation.x).toBeLessThan(-1); // left hand still on the reins
    rig.dispose();
  });

  it("settles back to the resting pose when it stops", () => {
    const rig = createRebot();
    const { body, right, left } = parts(rig);
    rig.dance(true);
    play(rig, 0, 3);
    rig.dance(false);
    play(rig, 3, 4);
    expect(Math.abs(body.position.x)).toBeLessThan(0.01);
    expect(Math.abs(left.rotation.x)).toBeLessThan(0.01);
    expect(left.rotation.z).toBeCloseTo(0.28, 2);
    expect(right.rotation.z).toBeCloseTo(-0.28, 2);
    rig.dispose();
  });
});

describe("turning REBOT (the Wardrobe preview)", () => {
  it("eases round to the angle asked for", () => {
    const rig = createRebot();
    rig.setYaw(180);
    play(rig, 0, 0.05);
    expect(rig.root.rotation.y).toBeGreaterThan(0.1);
    expect(rig.root.rotation.y).toBeLessThan(Math.PI - 0.1); // still on its way
    play(rig, 0.05, 1.5);
    expect(rig.root.rotation.y).toBeCloseTo(Math.PI, 3);
    rig.dispose();
  });

  it("turns at once when holding still (reduced motion)", () => {
    const rig = createRebot();
    rig.setYaw(90);
    rig.update(1 / 60, 0, true);
    expect(rig.root.rotation.y).toBeCloseTo(Math.PI / 2, 6);
    rig.dispose();
  });
});
