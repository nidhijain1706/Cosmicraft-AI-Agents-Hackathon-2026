import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { MuteToggle } from "@/components/MuteToggle";
import { soundSynth } from "@/lib/soundSynth";
import { render } from "@/test/render";

const button = () => document.querySelector("[data-testid=mute-toggle]") as HTMLButtonElement;

afterEach(() => {
  act(() => soundSynth.setMuted(false));
});

describe("MuteToggle", () => {
  it("is a native toggle button that reflects and flips the mute state", () => {
    render(<MuteToggle />);
    expect(button().tagName).toBe("BUTTON");
    expect(button().type).toBe("button");
    expect(button().textContent).toContain("Mute");
    expect(button().getAttribute("aria-pressed")).toBe("false");

    act(() => button().click());
    expect(soundSynth.getSnapshot().muted).toBe(true);
    expect(button().getAttribute("aria-pressed")).toBe("true");

    act(() => button().click());
    expect(soundSynth.getSnapshot().muted).toBe(false);
    expect(button().getAttribute("aria-pressed")).toBe("false");
  });

  it("stays in sync when mute is changed elsewhere", () => {
    render(<MuteToggle />);
    act(() => soundSynth.setMuted(true));
    expect(button().getAttribute("aria-pressed")).toBe("true");
  });

  it("explains, and links to the button, when audio is unavailable", () => {
    render(<MuteToggle />);
    // happy-dom has no Web Audio: the first gesture reveals that.
    act(() => {
      window.dispatchEvent(new Event("pointerdown"));
    });
    const hint = document.querySelector("[data-testid=sound-hint]") as HTMLElement;
    expect(hint.textContent).toMatch(/isn't supported/);
    expect(button().getAttribute("aria-describedby")).toBe(hint.id);
    expect(button().title).toBe(hint.textContent);
    expect(button().dataset.audioStatus).toBe("unavailable");
    // No layout shift: the hint is visually hidden, the badge sits inside the button.
    expect(hint.className).toContain("sr-only");
    expect(button().querySelector("[data-testid=sound-warning]")).not.toBeNull();
    expect(button().parentElement?.firstElementChild).toBe(button());
    // Muting still works and never throws.
    act(() => button().click());
    expect(button().getAttribute("aria-pressed")).toBe("true");
  });
});
