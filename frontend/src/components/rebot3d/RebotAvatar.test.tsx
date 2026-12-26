import { render } from "@/test/render";
import { describe, expect, it } from "vitest";

import { RebotAvatar, chooseRenderer } from "@/components/rebot3d/RebotAvatar";

describe("chooseRenderer", () => {
  it("waits for the browser before choosing", () => {
    expect(chooseRenderer({ mounted: false, webgl: true })).toBe("pending");
  });
  it("uses 3D only with WebGL", () => {
    expect(chooseRenderer({ mounted: true, webgl: true })).toBe("3d");
    expect(chooseRenderer({ mounted: true, webgl: false })).toBe("svg");
  });
  it("can be forced to the SVG robot", () => {
    expect(chooseRenderer({ mounted: false, webgl: true, forceSvg: true })).toBe("svg");
  });
});

describe("RebotAvatar without WebGL", () => {
  it("renders the SVG robot with the same accessibility contract", () => {
    render(
      <RebotAvatar
        eyes="excited"
        wearables={{ head: { asset_key: "scholar_beanie", color_hex: null } }}
      />,
    );
    const robot = document.querySelector("[data-testid=rebot-robot]")!;
    expect(robot.tagName.toLowerCase()).toBe("svg");
    expect(robot.getAttribute("role")).toBe("img");
    expect(robot.getAttribute("aria-label")).toBe("REBOT looks excited");
    expect(robot.getAttribute("data-wearing")).toBe("head:scholar_beanie");
  });
});
