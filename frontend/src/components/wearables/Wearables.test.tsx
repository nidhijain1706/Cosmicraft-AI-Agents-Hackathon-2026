import { describe, expect, it } from "vitest";

import { RebotRobot } from "@/components/RebotRobot";
import { hasWearableArt, type RobotWearables } from "@/components/wearables/Wearables";
import { render } from "@/test/render";
import { CATALOG_ITEMS, itemFixture } from "@/test/store";

const robot = () => document.querySelector("[data-testid=rebot-robot]") as SVGSVGElement;
const part = (name: string) => robot().querySelector(`[data-part="${name}"]`) as SVGGElement | null;

/** Every `data-part` in document (paint) order. */
const paintOrder = () =>
  [...robot().querySelectorAll("[data-part]")].map((el) => (el as SVGElement).dataset.part as string);

const ALL_SLOTS: RobotWearables = {
  world: itemFixture("world_aura_observatory"),
  back: itemFixture("back_study_jetpack"),
  body: itemFixture("body_galaxy_suit"),
  color: itemFixture("color_emerald_glow"),
  face: itemFixture("face_star_visor"),
  head: itemFixture("helm_star"),
};

describe("Store wearables on REBOT", () => {
  it("draws nothing extra without wearables (unchanged default robot)", () => {
    render(<RebotRobot />);
    expect(robot().querySelector("[data-part^=wear-]")).toBeNull();
    expect(robot().dataset.wearing).toBeUndefined();
  });

  it("has a drawing for every catalog item", () => {
    for (const item of CATALOG_ITEMS) {
      expect(hasWearableArt(item.slot, item), item.id).toBe(true);
    }
  });

  it("layers all six slots in the documented order", () => {
    render(<RebotRobot wearables={ALL_SLOTS} />);
    const order = paintOrder();
    const at = (name: string) => {
      const index = order.indexOf(name);
      expect(index, name).toBeGreaterThanOrEqual(0);
      return index;
    };
    // world < aura-backed body < back < torso < color tint < outfit < head base < face < head
    expect(at("wear-world")).toBeLessThan(at("body"));
    expect(at("body")).toBeLessThan(at("wear-back"));
    expect(at("wear-back")).toBeLessThan(at("wear-color-body"));
    expect(at("wear-color-body")).toBeLessThan(at("wear-body"));
    expect(at("wear-body")).toBeLessThan(at("head"));
    expect(at("head")).toBeLessThan(at("wear-color-head"));
    expect(at("wear-color-head")).toBeLessThan(at("wear-face"));
    expect(at("wear-face")).toBeLessThan(at("wear-head"));
    // The face and head items sit after the eyes and mouth, so they are drawn on top.
    expect(at("eye-left")).toBeLessThan(at("wear-face"));
    expect(robot().dataset.wearing).toBe(
      "world:aura_observatory back:study_jetpack body:galaxy_suit color:emerald_glow face:star_visor head:star_helmet",
    );
  });

  it("moves body and head items with REBOT, but keeps the backdrop still", () => {
    render(<RebotRobot wearables={ALL_SLOTS} tiltDeg={10} />);
    const head = part("head")!;
    const body = part("body")!;
    expect(head.contains(part("wear-head"))).toBe(true);
    expect(head.contains(part("wear-face"))).toBe(true);
    expect(body.contains(part("wear-back"))).toBe(true);
    expect(body.contains(part("wear-body"))).toBe(true);
    expect(body.contains(part("wear-world"))).toBe(false);
  });

  it("tints REBOT with the color item's hex", () => {
    render(<RebotRobot wearables={{ color: itemFixture("color_nebula_violet") }} />);
    const tint = part("wear-color-body")!;
    expect(tint.querySelector("[fill]")?.getAttribute("fill")).toBe("#A78BFA");
    expect(part("wear-color-head")).not.toBeNull();
  });

  it("skips items it cannot draw instead of failing", () => {
    render(
      <RebotRobot
        wearables={{
          head: { asset_key: "retired_hat", color_hex: null },
          color: { asset_key: "broken", color_hex: "violet" },
          face: { asset_key: "toString", color_hex: null },
          body: itemFixture("body_scholar_jacket"),
        }}
      />,
    );
    expect(part("wear-head")).toBeNull();
    expect(part("wear-face")).toBeNull();
    expect(part("wear-color-body")).toBeNull();
    expect(part("wear-body")?.dataset.item).toBe("scholar_jacket");
  });

  it("keeps wearables out of the accessibility tree and pointer events", () => {
    render(<RebotRobot wearables={ALL_SLOTS} label="REBOT" />);
    expect(robot().getAttribute("aria-label")).toBe("REBOT");
    for (const layer of robot().querySelectorAll("[data-part^=wear-]")) {
      expect(layer.getAttribute("pointer-events")).toBe("none");
    }
  });
});
