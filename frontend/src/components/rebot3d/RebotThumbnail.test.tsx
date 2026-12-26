import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { render } from "@/test/render";

const gl = vi.hoisted(() => ({ ok: false }));
vi.mock("@/components/rebot3d/webgl", () => ({ canUseWebGL: () => gl.ok }));
const snapshot = vi.hoisted(() => vi.fn(async () => "data:image/png;base64,AAAA"));
vi.mock("@/components/rebot3d/rebotSnapshot", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/rebot3d/rebotSnapshot")>()),
  snapshotRebot: snapshot,
}));

import { RebotThumbnail } from "@/components/rebot3d/RebotThumbnail";

const beanie = { head: { asset_key: "scholar_beanie", color_hex: null } };

afterEach(() => {
  gl.ok = false;
  snapshot.mockClear();
  document.body.innerHTML = "";
});

describe("RebotThumbnail", () => {
  it("is a picture of the 3D REBOT where WebGL works", async () => {
    gl.ok = true;
    await act(async () => {
      render(<RebotThumbnail wearables={beanie} label="Scholar Beanie on REBOT" testId="store-thumb" />);
    });
    const thumb = document.querySelector("[data-testid=store-thumb]")!;
    expect(thumb.tagName.toLowerCase()).toBe("img");
    expect(thumb.getAttribute("alt")).toBe("Scholar Beanie on REBOT");
    expect(thumb.getAttribute("data-wearing")).toBe("head:scholar_beanie");
    expect(snapshot).toHaveBeenCalledTimes(1);
  });

  it("is the SVG robot without WebGL", async () => {
    await act(async () => {
      render(<RebotThumbnail wearables={beanie} label="Scholar Beanie on REBOT" testId="store-thumb" />);
    });
    const thumb = document.querySelector("[data-testid=store-thumb]")!;
    expect(thumb.tagName.toLowerCase()).toBe("svg");
    expect(thumb.getAttribute("aria-label")).toBe("Scholar Beanie on REBOT");
    expect(snapshot).not.toHaveBeenCalled();
  });

  it("doesn't redraw for a new object with the same look", async () => {
    gl.ok = true;
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(<RebotThumbnail wearables={{ ...beanie }} label="x" testId="t" />);
    });
    await act(async () => view.rerender(<RebotThumbnail wearables={{ ...beanie }} label="x" testId="t" />));
    expect(snapshot).toHaveBeenCalledTimes(1);
  });
});
