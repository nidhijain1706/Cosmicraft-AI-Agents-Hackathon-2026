import { act, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DeskFactsProvider } from "@/components/landing/DeskData";
import { deskFactsFrom } from "@/components/landing/deskFacts";
import { Landing, REPO_URL } from "@/components/landing/Landing";
import { IsoDesk } from "@/components/landing/IsoDesk";
import { SCENES, project, viewBoxFor } from "@/components/landing/world";
import * as api from "@/lib/api";
import { render } from "@/test/render";
import type { DeskResponse } from "@/types/rebot";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  getDesk: vi.fn(),
}));
const getDesk = vi.mocked(api.getDesk);

const STUDENT: DeskResponse = {
  session_id: "student_default",
  name: "Nidhi",
  subject: "Organic Chemistry",
  exam: "Monday",
  weak_topic: "SN2 reactions",
  likes: "worked examples",
  simon_high_score: 7,
  current_streak: 4,
  today_minutes: 25,
  daily_goal_minutes: 60,
  coins: 120,
};

beforeEach(() => {
  getDesk.mockReset();
  getDesk.mockReturnValue(new Promise<DeskResponse>(() => {}));
});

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
      "wardrobe",
    ]);
    expect(scene("hero").textContent).toContain(
      "REBOT remembers your exam, sits with you for 60 minutes a day and plays Simon Says on your breaks.",
    );
    expect(scene("hero").textContent).toContain("Remembers your exam. Sits with you 60 minutes a day.");
    expect(scene("memory").querySelector("h2")!.textContent).toBe("It remembers you");
    expect(scene("memory").textContent).toContain(
      "Tell REBOT once. Next week it still knows your exam is Friday and that eigenvalues are the hard part.",
    );
    expect(scene("focus").querySelector("h2")!.textContent).toBe("Sprint, then play");
    expect(scene("focus").textContent).toContain(
      "25 minutes on one topic, a check-in, then five minutes of Simon Says. 60 minutes a day keeps the streak.",
    );
    expect(scene("wardrobe").querySelector("h2")!.textContent).toBe("Dress REBOT up");
    expect(scene("wardrobe").textContent).toContain(
      "Every finished sprint pays coins. Spend them on a Cozy Beanie for 90, or save for the Galaxy Suit at 600.",
    );
    expect(document.querySelector("footer")!.textContent).toContain(
      "Built by a 4-person student team for the Cosmicraft Labs AI Agents Hackathon, 26 to 27 Dec 2026.",
    );
  });

  it("links the buttons, nav and footer to the right places", () => {
    render(<Landing />);
    for (const a of linksNamed("Meet REBOT")) expect(a.getAttribute("href")).toBe("/app");
    for (const a of linksNamed("Start studying")) expect(a.getAttribute("href")).toBe("/app/focus");
    for (const [sectionId, label, href] of [
      ["memory", "Open Memory →", "/app/memory"],
      ["focus", "Start a sprint →", "/app/focus"],
      ["wardrobe", "Open Wardrobe →", "/app/wardrobe"],
    ] as const) {
      const buttons = linksNamed(label);
      expect(buttons).toHaveLength(1);
      expect(buttons[0].getAttribute("href")).toBe(href);
      expect(buttons[0].closest("section")?.id).toBe(sectionId);
      const copy = scene(sectionId).querySelector("[data-scene-copy]")!;
      expect(copy.contains(buttons[0])).toBe(true);
      expect(copy.className).toContain("z-10");
      expect(buttons[0].className).toContain("self-start");
      expect(buttons[0].className).toContain("mt-2");
      expect(buttons[0].className).not.toContain("max-md:hidden");
    }
    expect(linksNamed("Meet REBOT").length).toBeGreaterThanOrEqual(2);
    expect(linksNamed("Sign in")).toEqual([]);
    expect(linksNamed("How it works")[0].getAttribute("href")).toBe("#memory");
    const nav = document.querySelector('nav[aria-label="Main"]')!;
    expect([...nav.querySelectorAll("a")].map((a) => a.textContent?.trim())).toEqual([
      "REBOT",
      "How it works",
      "Focus",
      "Wardrobe",
    ]);
    expect(nav.querySelector("div")?.className).toContain("max-md:hidden");
    const footer = document.querySelector('nav[aria-label="Footer"]')!;
    expect([...footer.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Study", "/app/study"],
      ["GitHub", REPO_URL],
      ["Privacy", "/privacy"],
    ]);
  });

  it("fills the desk with the student's own facts once they load", async () => {
    getDesk.mockResolvedValue(STUDENT);
    render(<Landing />);
    await act(async () => {});
    expect(getDesk).toHaveBeenCalledTimes(1);
    const memory = scene("memory").querySelector("svg[data-scene=memory]")!;
    expect(memory.textContent).toContain("Nidhi");
    expect(memory.textContent).toContain("SN2 reactions");
    expect(memory.textContent).not.toContain("Aarav");
    expect(memory.getAttribute("aria-label")).toContain("Nidhi, studying Organic Chemistry");
    expect(scene("hero").querySelector("svg")!.textContent).toContain("4 days");
    expect(scene("wardrobe").querySelector("svg")!.textContent).toContain("120");
  });

  it("keeps neutral placeholders when the backend can't be reached", async () => {
    getDesk.mockRejectedValue(new Error("offline"));
    render(<Landing />);
    await act(async () => {});
    const memory = scene("memory").querySelector("svg[data-scene=memory]")!;
    expect(memory.textContent).toContain("Tell REBOT");
    expect(memory.textContent).not.toContain("Aarav");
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
    const facts = deskFactsFrom(STUDENT);
    const withFacts = (node: ReactNode) => <DeskFactsProvider facts={facts}>{node}</DeskFactsProvider>;
    render(withFacts(<IsoDesk scene="hero" />));
    const hero = document.querySelector("svg")!;
    expect(hero.textContent).not.toContain("Aarav");
    expect(hero.querySelector('[data-solid="chest"]')).not.toBeNull();
    expect(hero.querySelector("image")!.getAttribute("href")).toBe("/landing/rebot-happy.webp");
    expect(hero.textContent).toContain("Study");
    expect(hero.textContent).not.toContain("Studio");
    document.body.innerHTML = "";

    render(withFacts(<IsoDesk scene="memory" />));
    const memory = document.querySelector("svg")!;
    expect(memory.textContent).toContain("Nidhi");
    expect(memory.textContent).toContain("SN2 reactions");
    expect(memory.textContent).toContain("worked examples");
    expect(memory.querySelector('[data-solid="chest"]')).toBeNull();
    document.body.innerHTML = "";

    document.body.innerHTML = "";

    render(withFacts(<IsoDesk scene="focus" />));
    const focus = document.querySelector("svg")!;
    expect(focus.textContent).toContain("SN2 reactions?");
    expect(focus.textContent).toContain("4 days");
    expect(focus.textContent).toContain("25 of 60 min today");
    document.body.innerHTML = "";

    render(withFacts(<IsoDesk scene="wardrobe" />));
    const wardrobe = document.querySelector("svg")!;
    expect(wardrobe.textContent).toContain("120");
    expect(wardrobe.textContent).toContain("Cozy Beanie, 90 coins");
    expect(wardrobe.querySelector("image")!.getAttribute("href")).toBe("/landing/rebot-dressed.webp");
  });

  it("makes each object a link to its part of the app, one tab stop per place", () => {
    render(<IsoDesk scene="hero" />);
    const tabStops = [...document.querySelectorAll<SVGAElement>("a[data-desk-link]:not([tabindex='-1'])")];
    expect(tabStops.map((a) => [a.dataset.deskObject, a.getAttribute("href"), a.getAttribute("aria-label")])).toEqual(
      expect.arrayContaining([
        ["rebot", "/app", "Open Today"],
        ["notebook", "/app/study", "Open Study"],
        ["tomato", "/app/focus", "Open Focus"],
        ["calendar", "/app/focus#streak", "See your daily streak"],
        ["pad-blue", "/app/games", "Play break games"],
        ["drawer", "/app/wardrobe", "Open the Wardrobe"],
      ]),
    );
    expect(tabStops).toHaveLength(6);
    // The rest of each object clicks through too, without extra tab stops.
    const href = (object: string) => document.querySelector(`a[data-desk-object="${object}"]`)?.getAttribute("href");
    expect(href("monitor")).toBe("/app/study");
    expect(href("pad-pink")).toBe("/app/games");
    expect(href("chest")).toBe("/app/wardrobe");
    for (const a of document.querySelectorAll("a[data-desk-link][tabindex='-1']")) expect(a.getAttribute("aria-hidden")).toBe("true");
    // The desk and the star aren't links.
    expect(document.querySelector('[data-solid="desk"]')!.closest("a")).toBeNull();
  });
});
