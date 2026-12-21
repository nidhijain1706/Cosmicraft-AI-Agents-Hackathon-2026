import { act } from "react";
import { describe, expect, it, vi } from "vitest";

import { render } from "@/test/render";

vi.mock("@/components/reva3d/webgl", () => ({ canUseWebGL: () => true }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));

import { RevaAvatar } from "@/components/reva3d/RevaAvatar";

describe("RevaAvatar with WebGL", () => {
  it("reports the same clamped tilt and checked colour as the SVG robot", async () => {
    await act(async () => {
      render(<RevaAvatar tiltDeg={40} color="red" />);
    });
    const robot = document.querySelector("[data-testid=reva-robot]")!;
    expect(robot.getAttribute("data-renderer")).toBe("3d");
    expect(robot.getAttribute("data-tilt")).toBe("25");
    expect(robot.getAttribute("data-color")).toBe("#38BDF8");
  });
});
