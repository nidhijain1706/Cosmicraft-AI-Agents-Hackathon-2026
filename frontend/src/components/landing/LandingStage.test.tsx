import { afterEach, describe, expect, it, vi } from "vitest";

import { render } from "@/test/render";

const webgl = vi.hoisted(() => ({ ok: true }));
vi.mock("@/components/rebot3d/webgl", () => ({ canUseWebGL: () => webgl.ok }));
vi.mock("next/dynamic", () => ({ default: () => () => <div data-testid="desk-3d" /> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { LandingStage, wants3D } from "./LandingStage";

function setMedia(matches: Record<string, boolean>) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: matches[query] ?? false, media: query }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  webgl.ok = true;
});

describe("wants3D", () => {
  it("is on for a desktop window with WebGL and no reduced motion", () => {
    setMedia({ "(min-width: 768px)": true });
    expect(wants3D()).toBe(true);
  });

  it("keeps the stills with reduced motion", () => {
    setMedia({ "(min-width: 768px)": true, "(prefers-reduced-motion: reduce)": true });
    expect(wants3D()).toBe(false);
  });

  it("keeps the stills on phones", () => {
    setMedia({});
    expect(wants3D()).toBe(false);
  });

  it("keeps the stills without WebGL", () => {
    setMedia({ "(min-width: 768px)": true });
    webgl.ok = false;
    expect(wants3D()).toBe(false);
  });
});

describe("LandingStage", () => {
  it("renders nothing on the first pass, so the server and client match", () => {
    setMedia({ "(min-width: 768px)": true });
    const { container } = render(<LandingStage />);
    expect(container.querySelector("[data-testid=desk-3d]")).toBeNull();
  });

  it("mounts the 3D desk after the first frame when it can", async () => {
    setMedia({ "(min-width: 768px)": true });
    const { container } = render(<LandingStage />);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(container.querySelector("[data-testid=desk-3d]")).not.toBeNull();
  });
});
