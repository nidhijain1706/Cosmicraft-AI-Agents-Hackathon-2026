import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { StillFit } from "./StillFit";

function sized(width: number, height: number) {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(width);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(height);
}

afterEach(() => vi.restoreAllMocks());

describe("StillFit", () => {
  it("moves the flat desk out from under the copy in a narrow window", () => {
    sized(768, 760);
    const { container } = render(
      <StillFit scene="hero">
        <svg />
      </StillFit>,
    );
    const fit = container.querySelector<HTMLElement>("[data-still-fit]")!;
    expect(fit.style.transform).toMatch(/^translate\(.+px, .+px\) scale\(0\.\d+\)$/);
    expect(fit.style.transformOrigin).toMatch(/px .+px$/);
  });

  it("leaves the picture alone at the size it was drawn for", () => {
    sized(1440, 900);
    const { container } = render(
      <StillFit scene="hero">
        <svg />
      </StillFit>,
    );
    expect(container.querySelector<HTMLElement>("[data-still-fit]")!.style.transform).toBe("");
  });
});
