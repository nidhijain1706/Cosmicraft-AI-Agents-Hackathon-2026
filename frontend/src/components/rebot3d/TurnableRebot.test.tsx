import { act } from "react";
import { describe, expect, it, vi } from "vitest";

import { render } from "@/test/render";

// The 3D REBOT (its canvas stubbed out): only the 3D REBOT can turn.
vi.mock("@/components/rebot3d/webgl", () => ({ canUseWebGL: () => true }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));

import { describeYaw, normalizeYaw, TurnableRebot, TURN_STEP_DEG } from "@/components/rebot3d/TurnableRebot";

const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const yaw = () => Number(byTestId("wardrobe-rebot").getAttribute("data-yaw"));
const slider = () => byTestId("wardrobe-turn-turn");

async function mount() {
  await act(async () => {
    render(<TurnableRebot testId="wardrobe-rebot" turnTestId="wardrobe-turn" label="REBOT in the wardrobe" />);
  });
}

function pointer(type: string, clientX: number, extra: Record<string, unknown> = {}) {
  const event = new MouseEvent(type, { bubbles: true, clientX, button: 0, ...extra });
  Object.assign(event, { pointerId: 1, pointerType: "mouse" });
  act(() => {
    slider().dispatchEvent(event);
  });
}

describe("TurnableRebot", () => {
  it("is a slider for REBOT's angle, facing front to start", async () => {
    await mount();
    expect(byTestId("wardrobe-rebot").getAttribute("data-renderer")).toBe("3d");
    expect(slider().getAttribute("role")).toBe("slider");
    expect(slider().getAttribute("tabindex")).toBe("0");
    expect(slider().getAttribute("aria-valuenow")).toBe("0");
    expect(slider().getAttribute("aria-valuetext")).toBe("Front (0°)");
    expect(yaw()).toBe(0);
  });

  it("turns as you drag sideways, and stays where you leave it", async () => {
    await mount();
    pointer("pointerdown", 100);
    pointer("pointermove", 400); // 300px at 0.6°/px
    expect(yaw()).toBe(180);
    expect(slider().getAttribute("aria-valuetext")).toBe("Back (180°)");
    pointer("pointerup", 400);
    pointer("pointermove", 500); // not dragging any more
    expect(yaw()).toBe(180);
  });

  it("turns with the buttons and the arrow keys; Front and Home face it forward", async () => {
    await mount();
    act(() => byTestId("wardrobe-turn-right").click());
    expect(yaw()).toBe(TURN_STEP_DEG);
    expect(byTestId("wardrobe-turn-front").textContent).toContain("Front left");
    act(() => byTestId("wardrobe-turn-left").click());
    act(() => byTestId("wardrobe-turn-left").click());
    expect(normalizeYaw(yaw())).toBe(315);

    act(() => {
      slider().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      slider().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      slider().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(normalizeYaw(yaw())).toBe(90);
    act(() => {
      slider().dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    });
    expect(normalizeYaw(yaw())).toBe(0);

    act(() => byTestId("wardrobe-turn-right").click());
    act(() => byTestId("wardrobe-turn-right").click());
    act(() => byTestId("wardrobe-turn-front").click());
    expect(yaw()).toBe(0);
  });

  it("names the side that faces you", () => {
    expect([0, 45, 90, 135, 180, 225, 270, 315, 360, -90].map(describeYaw)).toEqual([
      "Front",
      "Front left",
      "Left side",
      "Back left",
      "Back",
      "Back right",
      "Right side",
      "Front right",
      "Front",
      "Right side",
    ]);
  });
});
