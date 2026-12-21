import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Landing, REPO_URL } from "@/components/landing/Landing";
import { IsoDesk } from "@/components/landing/IsoDesk";
import { SCENES, project, viewBoxFor } from "@/components/landing/world";
import { render } from "@/test/render";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

afterEach(() => {
  document.body.innerHTML = "";
});

const scene = (id: string) => document.getElementById(id)!;
const linksNamed = (name: string) =>
  [...document.querySelectorAll<HTMLAnchorElement>("a")].filter((a) => a.textContent?.trim() === name);

describe("Landing", () => {
  it("shows every scene's copy verbatim, in order", () => {
    render(<Landing />);
    expect(document.querySelector("h1")!.textContent).toBe("A study buddy for your desk");
    expect([...document.querySelectorAll("main section")].map((s) => s.id)).toEqual([
      "hero",
      "memory",
      "focus",
      "studio",
      "wardrobe",
    ]);
    expect(scene("hero").textContent).toContain(
      "REVA remembers your exam, sits with you for 60 minutes a day and plays Simon Says on your breaks.",
    );
    expect(scene("hero").textContent).toContain("Remembers your exam. Sits with you 60 minutes a day.");
    expect(scene("memory").querySelector("h2")!.textContent).toBe("It remembers you");
    expect(scene("memory").textContent).toContain(
      "Tell REVA once. Next week it still knows your exam is Friday and that eigenvalues are the hard part.",
    );
    expect(scene("focus").querySelector("h2")!.textContent).toBe("Sprint, then play");
    expect(scene("focus").textContent).toContain(
      "25 minutes on one topic, a check-in, then five minutes of Simon Says. 60 minutes a day keeps the streak.",
    );
    expect(scene("studio").querySelector("h2")!.textContent).toBe("Agents that check their own work");
    expect(scene("studio").textContent).toContain(
      "Type an idea. The Author drafts a dance for REVA, the Tester rejects anything unsafe, and the Author tries again until it passes.",
    );
    expect(scene("wardrobe").querySelector("h2")!.textContent).toBe("Dress REVA up");
    expect(scene("wardrobe").textContent).toContain(
      "Every finished sprint pays coins. Spend them on a Scholar Beanie for 90, or save for the Galaxy Suit at 600.",
    );
    expect(document.querySelector("footer")!.textContent).toContain(
      "Built by a 4-person student team for the Cosmicraft Labs AI Agents Hackathon, 26 to 27 Dec 2026.",
    );
  });

  it("links the buttons, nav and footer to the right places", () => {
    render(<Landing />);
    for (const a of linksNamed("Meet REVA")) expect(a.getAttribute("href")).toBe("/app");
    for (const a of linksNamed("Start studying")) expect(a.getAttribute("href")).toBe("/app/focus");
    expect(linksNamed("Meet REVA").length).toBeGreaterThanOrEqual(2);
    expect(linksNamed("Sign in")[0].getAttribute("href")).toBe("/app");
    expect(linksNamed("How it works")[0].getAttribute("href")).toBe("#memory");
    const nav = document.querySelector('nav[aria-label="Main"]')!;
    expect([...nav.querySelectorAll("a")].map((a) => a.textContent?.trim())).toEqual([
      "REVA",
      "How it works",
      "Studio",
      "Wardrobe",
      "Sign in",
    ]);
    const footer = document.querySelector('nav[aria-label="Footer"]')!;
    expect([...footer.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Studio", "/app/studio"],
      ["GitHub", REPO_URL],
      ["Privacy", "/privacy"],
    ]);
  });

  it("gives every scene a described still for desktop and phones", () => {
    render(<Landing />);
    for (const { id } of SCENES) {
      const stills = scene(id).querySelectorAll(`svg[data-scene=${id}]`);
      expect(stills).toHaveLength(2);
      for (const svg of stills) expect(svg.getAttribute("aria-label")).toBeTruthy();
    }
  });
});

describe("IsoDesk", () => {
  it("projects desk units onto the iso grid", () => {
    const [x, y] = project(1, 0, 0);
    expect(x).toBeCloseTo(Math.cos(Math.PI / 6));
    expect(y).toBeCloseTo(0.5);
    expect(project(0, 0, 2)).toEqual([0, -2]);
  });

  it("centres the camera's target where its frame says", () => {
    const camera = { at: [4, 2, 0] as [number, number, number], scale: 50, frame: [0.25, 0.75] as [number, number] };
    const [x0, y0, w, h] = viewBoxFor(camera, 1000, 500);
    const [tx, ty] = project(4, 2, 0);
    expect(w).toBe(20);
    expect(h).toBe(10);
    expect((tx - x0) / w).toBeCloseTo(0.25);
    expect((ty - y0) / h).toBeCloseTo(0.75);
  });

  it("shows each scene's own details and leaves out what it hides", () => {
    render(<IsoDesk scene="hero" />);
    const hero = document.querySelector("svg")!;
    expect(hero.textContent).not.toContain("Aarav");
    expect(hero.querySelector('[data-solid="chest"]')).not.toBeNull();
    expect(hero.querySelector("image")!.getAttribute("href")).toBe("/landing/reva-happy.webp");
    document.body.innerHTML = "";

    render(<IsoDesk scene="memory" />);
    const memory = document.querySelector("svg")!;
    expect(memory.textContent).toContain("Aarav");
    expect(memory.textContent).toContain("Eigenvalues");
    expect(memory.querySelector('[data-solid="chest"]')).toBeNull();
    document.body.innerHTML = "";

    render(<IsoDesk scene="studio" />);
    const studio = document.querySelector("svg")!;
    expect(studio.textContent).toContain("disco strobe party");
    expect(studio.textContent).toContain("passed");
    expect(studio.querySelector("image")).toBeNull();
    document.body.innerHTML = "";

    render(<IsoDesk scene="wardrobe" />);
    const wardrobe = document.querySelector("svg")!;
    expect(wardrobe.textContent).toContain("745");
    expect(wardrobe.textContent).toContain("Scholar Beanie, 90 coins");
    expect(wardrobe.querySelector("image")!.getAttribute("href")).toBe("/landing/reva-dressed.webp");
  });
});
