import { act } from "react";
import { describe, expect, it, vi } from "vitest";

import { EXPRESSIONS, RebotRobot } from "@/components/RebotRobot";
import { render } from "@/test/render";
import { EYE_PRESETS, type EyePreset } from "@/types/rebot";

const robot = () => document.querySelector("[data-testid=rebot-robot]") as SVGSVGElement;
const part = (name: string) => robot().querySelector(`[data-part="${name}"]`) as SVGElement;
const cssVar = (el: Element, name: string) => (el as SVGElement).style.getPropertyValue(name).trim();

/** Everything that makes a face look the way it does, read from the DOM. */
function faceSignature() {
  const eye = (side: "left" | "right") => {
    const el = part(`eye-${side}`);
    const lid = el.querySelector("[style*='--lid']") as Element;
    const lower = el.querySelector("[style*='--lower']") as Element;
    const iris = el.querySelector("[style*='--iris']") as Element;
    return {
      closed: el.dataset.closed,
      spiral: el.dataset.spiral,
      lid: cssVar(lid, "--lid"),
      lower: cssVar(lower, "--lower"),
      iris: cssVar(iris, "--iris"),
    };
  };
  const brow = (side: "left" | "right") => {
    const el = part(`brow-${side}`);
    return [cssVar(el, "--lift"), cssVar(el, "--inner")];
  };
  const activeMouths = [...robot().querySelectorAll("[data-mouth][data-active=true]")].map(
    (el) => (el as SVGElement).dataset.mouth,
  );
  return {
    eyes: [eye("left"), eye("right")],
    brows: [brow("left"), brow("right")],
    mouth: activeMouths,
    blush: (part("blush") as SVGElement).style.opacity,
    sparkle: (robot().querySelector("[data-part=sparkle]") as SVGElement).style.opacity,
    gaze: [cssVar(robot(), "--bx"), cssVar(robot(), "--by")],
  };
}

function renderPreset(eyes: EyePreset) {
  return render(<RebotRobot eyes={eyes} autoBlink={false} trackPointer={false} />);
}

describe("RebotRobot expressions", () => {
  it("renders all 10 presets, each with a visibly distinct face", () => {
    const signatures = new Map<EyePreset, string>();
    for (const preset of EYE_PRESETS) {
      const view = renderPreset(preset);
      expect(robot().dataset.eyes).toBe(preset);
      expect(robot().getAttribute("aria-label")).toBe(`REBOT looks ${preset}`);
      const signature = faceSignature();
      expect(signature.mouth).toHaveLength(1);
      signatures.set(preset, JSON.stringify(signature));
      view.unmount();
    }
    expect(signatures.size).toBe(10);
    expect(new Set(signatures.values()).size).toBe(10);
  });

  it.each([
    ["neutral", (s: ReturnType<typeof faceSignature>) => {
      expect(s.eyes.every((e) => e.closed === "false" && e.spiral === "false")).toBe(true);
      expect(s.mouth).toEqual(["smile"]);
    }],
    ["happy", (s: ReturnType<typeof faceSignature>) => {
      expect(s.eyes.map((e) => e.closed)).toEqual(["true", "true"]);
      expect(s.mouth).toEqual(["grin"]);
      expect(Number(s.blush)).toBeGreaterThan(0);
    }],
    ["curious", (s: ReturnType<typeof faceSignature>) => {
      expect(s.mouth).toEqual(["o"]);
      expect(Number(s.brows[0][0])).toBeLessThan(0); // raised
    }],
    ["focused", (s: ReturnType<typeof faceSignature>) => {
      expect(Number(s.brows[0][1])).toBeLessThan(0); // furrowed
      expect(Number(s.eyes[0].lid)).toBeGreaterThan(0.2);
    }],
    ["sleepy", (s: ReturnType<typeof faceSignature>) => {
      expect(s.eyes.every((e) => Number(e.lid) >= 0.5)).toBe(true);
    }],
    ["excited", (s: ReturnType<typeof faceSignature>) => {
      expect(s.mouth).toEqual(["open"]);
      expect(Number(s.sparkle)).toBe(1);
      expect(Number(s.eyes[0].iris)).toBeGreaterThan(1.1);
    }],
    ["sad", (s: ReturnType<typeof faceSignature>) => {
      expect(s.mouth).toEqual(["frown"]);
      expect(Number(s.brows[0][1])).toBeGreaterThan(10); // inner ends raised
    }],
    ["wink", (s: ReturnType<typeof faceSignature>) => {
      expect(s.eyes.map((e) => e.closed)).toEqual(["false", "true"]);
    }],
    ["thinking", (s: ReturnType<typeof faceSignature>) => {
      expect(Number(s.gaze[1])).toBeLessThan(0); // looking up
      expect(s.brows[0]).not.toEqual(s.brows[1]); // one brow raised
    }],
    ["dizzy", (s: ReturnType<typeof faceSignature>) => {
      expect(s.eyes.map((e) => e.spiral)).toEqual(["true", "true"]);
      expect(s.mouth).toEqual(["wavy"]);
    }],
  ] as const)("draws the %s preset's defining features", (preset, check) => {
    renderPreset(preset);
    check(faceSignature());
  });

  it("defines an expression for every preset in the shared contract", () => {
    expect(Object.keys(EXPRESSIONS).sort()).toEqual([...EYE_PRESETS].sort());
  });
});

describe("RebotRobot pose props", () => {
  it("applies tilt, accent color, transition time and speaking", () => {
    render(
      <RebotRobot eyes="happy" tiltDeg={-12} color="#F59E0B" transitionMs={225} speaking autoBlink={false} trackPointer={false} />,
    );
    const svg = robot();
    expect(svg.dataset).toMatchObject({ tilt: "-12", color: "#F59E0B", speaking: "true" });
    expect(cssVar(svg, "--tilt")).toBe("-12");
    expect(cssVar(svg, "--rebot-t")).toBe("225ms");
    expect(svg.style.color.toLowerCase()).toMatch(/#f59e0b|rgb\(245, 158, 11\)/);
  });

  it("falls back safely on invalid input", () => {
    render(
      <RebotRobot eyes={"angry" as EyePreset} tiltDeg={90} color="red" autoBlink={false} trackPointer={false} />,
    );
    expect(robot().dataset).toMatchObject({ eyes: "neutral", tilt: "25", color: "#38BDF8" });
  });

  it("clamps negative tilt and ignores NaN", () => {
    const view = render(<RebotRobot tiltDeg={-40} autoBlink={false} trackPointer={false} />);
    expect(robot().dataset.tilt).toBe("-25");
    view.rerender(<RebotRobot tiltDeg={Number.NaN} autoBlink={false} trackPointer={false} />);
    expect(robot().dataset.tilt).toBe("0");
  });

  it("gives each instance unique SVG ids", () => {
    render(
      <>
        <RebotRobot autoBlink={false} trackPointer={false} />
        <RebotRobot autoBlink={false} trackPointer={false} />
      </>,
    );
    const ids = [...document.querySelectorAll("[id]")].map((el) => el.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("RebotRobot blinking", () => {
  it("blinks on a natural timer and clears it on unmount", () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const view = render(<RebotRobot trackPointer={false} />);
    const svg = robot();

    // First blink after 1200 + 0.5 * 2000 = 2200 ms; lids close for 130 ms.
    act(() => vi.advanceTimersByTime(2199));
    expect(svg.dataset.blink).toBeUndefined();
    act(() => vi.advanceTimersByTime(1));
    expect(svg.dataset.blink).toBe("true");
    act(() => vi.advanceTimersByTime(130));
    expect(svg.dataset.blink).toBe("false");
    // Next blink after 2600 + 0.5 * 3200 = 4200 ms.
    act(() => vi.advanceTimersByTime(4200));
    expect(svg.dataset.blink).toBe("true");

    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not blink when autoBlink is off", () => {
    vi.useFakeTimers();
    render(<RebotRobot autoBlink={false} trackPointer={false} />);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("RebotRobot gaze", () => {
  it("follows the pointer once per animation frame, then cleans up", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1000 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    const remove = vi.spyOn(window, "removeEventListener");
    const view = render(<RebotRobot autoBlink={false} />);
    const svg = robot();
    svg.getBoundingClientRect = () => ({ left: 400, top: 200, width: 200, height: 200 }) as DOMRect;

    act(() => {
      window.dispatchEvent(new PointerEvent("pointermove", { clientX: 1000, clientY: 90 }));
      window.dispatchEvent(new PointerEvent("pointermove", { clientX: 1000, clientY: 90 }));
    });
    expect(cssVar(svg, "--gx")).toBe("0.000"); // Not until the next frame.
    act(() => vi.advanceTimersByTime(16));
    expect(Number(cssVar(svg, "--gx"))).toBe(1);
    expect(Number(cssVar(svg, "--gy"))).toBeLessThan(0);

    // Drifts back to center when the pointer rests.
    act(() => vi.advanceTimersByTime(4000));
    expect(cssVar(svg, "--gx")).toBe("0.000");

    view.unmount();
    expect(remove.mock.calls.some(([type]) => type === "pointermove")).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("uses a fixed gaze instead of tracking when given one", () => {
    const add = vi.spyOn(window, "addEventListener");
    render(<RebotRobot gaze={{ x: -2, y: 0.5 }} autoBlink={false} />);
    expect(cssVar(robot(), "--gx")).toBe("-1.000");
    expect(cssVar(robot(), "--gy")).toBe("0.500");
    expect(add.mock.calls.some(([type]) => type === "pointermove")).toBe(false);
  });
});
