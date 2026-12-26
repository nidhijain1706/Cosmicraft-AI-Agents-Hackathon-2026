import { Activity, act, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RebotSessionProvider } from "@/components/RebotSession";
import { AppWorkspace } from "@/components/app/AppWorkspace";
import { APP_VIEWS, type AppViewId } from "@/components/app/appViews";
import * as api from "@/lib/api";
import { REMATCH_INVITE_BEHAVIOR } from "@/lib/sampleBehaviors";
import { FOCUS_CAM_CONSENT_KEY } from "@/lib/useFocusAwareness";
import { installFakeSpeech } from "@/test/fakeSpeech";
import { installMemoryStorage } from "@/test/memoryStorage";
import { render } from "@/test/render";
import { CATALOG, storeState } from "@/test/store";
import { streakStatus } from "@/test/streaks";
import type { ChatStreamEvent, MemoryFact, MemoryListResponse, ProactiveResponse } from "@/types/rebot";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    getFocusPresets: vi.fn(() => new Promise(() => {})),
    // The provider loads the Store wallet on mount.
    getStoreCatalog: vi.fn(() => Promise.resolve({ items: [], categories: [], slots: [] })),
    // The provider also loads the daily streak on mount.
    getStreakStatus: vi.fn(() => import("@/test/streaks").then(({ streakStatus }) => streakStatus())),
    getStoreState: vi.fn(() =>
      Promise.resolve({ session_id: "student_default", coins: 0, owned_items: [], equipped_items: {} }),
    ),
    getProactiveGreeting: vi.fn(),
    // Today's bubble: one line from GET /v1/memory/welcome.
    getWelcome: vi.fn(() =>
      Promise.resolve({ session_id: "student_default", name: "Aarav", text: "Hello Aarav, Welcome back!" }),
    ),
    getConversationTurns: vi.fn(() => Promise.resolve({ session_id: "student_default", turns: [] })),
    listMemories: vi.fn(),
    startFocus: vi.fn(),
    completeFocus: vi.fn(),
    checkinFocus: vi.fn(),
    streamChat: vi.fn(),
    // The Games page: best scores per game, and saving a finished game.
    getGameHighScores: vi.fn(() => Promise.resolve({ session_id: "student_default", scores: {} })),
    recordGameResult: vi.fn(),
    generateQuizQuestions: vi.fn(() => Promise.reject(new Error("not built yet"))),
    // The Study card's Break window asks for its config on mount. Left to the real
    // module, that request goes to a backend that isn't there; on a slow runner the
    // failure lands after the test file has torn down its window, and React's late
    // update fails the run ("window is not defined"). It never answers here instead.
    getBreakConfig: vi.fn(() => new Promise(() => {})),
    // Focus Cam: the backend is down here, so REBOT uses her offline lines.
    getAwarenessSettings: vi.fn(() => Promise.reject(new Error("offline"))),
    updateAwarenessSettings: vi.fn(() => Promise.reject(new Error("offline"))),
    requestAwarenessCheckin: vi.fn(() => Promise.reject(new Error("offline"))),
    logAwarenessCheckin: vi.fn(() => Promise.reject(new Error("offline"))),
  };
});

/** A camera the tests drive by hand: they send its signals directly. */
const fakeCam = vi.hoisted(() => ({
  onSignal: null as null | ((event: import("@/lib/checkInEngine").AwarenessSignalEvent) => void),
  running: false,
  starts: 0,
}));
vi.mock("@/lib/focusCamDetector", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/focusCamDetector")>();
  return {
    ...actual,
    createFocusCamDetector: vi.fn(({ onSignal }: { onSignal: NonNullable<typeof fakeCam.onSignal> }) => {
      fakeCam.onSignal = onSignal;
      return {
        get running() {
          return fakeCam.running;
        },
        start: async () => {
          fakeCam.running = true;
          fakeCam.starts += 1;
        },
        stop: () => {
          fakeCam.running = false;
        },
        dispose: () => {
          fakeCam.running = false;
        },
      };
    }),
  };
});

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

// Monday 21 December 2026.
const MONDAY = new Date(2026, 11, 21, 9, 0);

/** Plays the router: the current page lives in state, nav links set it. */
function Harness({ initial = "today" as AppViewId }) {
  const [active, setActive] = useState<AppViewId>(initial);
  return (
    <RebotSessionProvider>
      <AppWorkspace active={active} onNavigate={setActive} today={MONDAY} />
    </RebotSessionProvider>
  );
}

const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const navLink = (label: string) =>
  [...document.querySelectorAll<HTMLAnchorElement>('nav[aria-label="REBOT"] a')].find(
    (a) => a.textContent === label,
  )!;
const viewOf = (testId: string) => byTestId(testId)!.closest("section[data-view]")!;

function pendingGreetingAndMemories() {
  vi.mocked(api.getProactiveGreeting).mockReturnValue(new Promise<ProactiveResponse>(() => {}));
  vi.mocked(api.listMemories).mockReturnValue(new Promise<MemoryListResponse>(() => {}));
}

describe("AppWorkspace", () => {
  it("renders a real panel for every page and keeps hidden ones mounted", async () => {
    pendingGreetingAndMemories();
    render(<Harness />);
    await act(async () => {});

    const panelFor: Record<AppViewId, string> = {
      today: "today-page",
      chat: "chat-input",
      focus: "focus-panel",
      games: "games-panel",
      memory: "memory-dashboard",
      store: "store-panel",
    };
    expect(document.body.textContent).not.toContain("Coming soon");

    for (const view of APP_VIEWS) {
      await act(async () => navLink(view.label).click());
      const section = viewOf(panelFor[view.id]);
      expect(section.hasAttribute("hidden")).toBe(false);
      expect(section.getAttribute("aria-label")).toBe(view.title);
      expect(navLink(view.label).getAttribute("aria-current")).toBe("page");
      expect(document.querySelector("h1")!.textContent).toBe(view.title);
      const others = [...document.querySelectorAll("section[data-view]")].filter((s) => s !== section);
      expect(others.every((s) => s.hasAttribute("hidden"))).toBe(true);
      expect(
        [...document.querySelectorAll('nav[aria-label="REBOT"] a[aria-current="page"]')].map((a) => a.textContent),
      ).toEqual([view.label]);
    }
  });

  it("every nav link shows its page's icon, in the rail and the phone tab bar", async () => {
    pendingGreetingAndMemories();
    render(<Harness />);
    await act(async () => {});
    for (const view of APP_VIEWS) {
      const links = [...document.querySelectorAll<HTMLAnchorElement>(`nav a[href="${view.href}"]`)];
      expect(links).toHaveLength(2);
      for (const link of links) {
        const icon = link.querySelector("svg[data-icon]")!;
        expect(icon.getAttribute("data-icon")).toBe(view.id);
        // Decorative: the link is still named by its label alone.
        expect(icon.getAttribute("aria-hidden")).toBe("true");
        expect(link.textContent!.trim()).toBe(view.label);
      }
    }
  });

  it("nav links are real links to the page URLs", async () => {
    pendingGreetingAndMemories();
    render(<Harness />);
    await act(async () => {});
    expect(APP_VIEWS.map((v) => navLink(v.label).getAttribute("href"))).toEqual([
      "/app",
      "/app/study",
      "/app/focus",
      "/app/games",
      "/app/wardrobe",
      "/app/memory",
    ]);
  });

  it("has no REBOT dock: the Study buddy holds REBOT's controls, once", async () => {
    pendingGreetingAndMemories();
    render(<Harness />);
    await act(async () => {});
    expect(document.querySelector("#robot-pane-title")).toBeNull();
    expect(document.querySelector("[data-testid=robot-stage]")).toBeNull();
    expect(document.querySelectorAll("[data-testid=surprise-button]")).toHaveLength(0);
    expect(document.querySelectorAll("[data-testid=buddy-mute]")).toHaveLength(1);
  });

  it("'Ask REBOT for help' after a sprint check-in opens Study in Study Mode", async () => {
    vi.useFakeTimers();
    pendingGreetingAndMemories();
    vi.mocked(api.startFocus).mockResolvedValue({
      focus_id: "foc_1",
      session_id: "student_default",
      status: "in_progress",
      duration_sec: 15,
      topic: "Eigenvalues",
      started_at: "2026-12-20T10:00:00Z",
    });
    vi.mocked(api.completeFocus).mockResolvedValue({
      focus_id: "foc_1",
      status: "completed",
      completed_sprints_total: 1,
      memory_updates: [],
    });
    vi.mocked(api.checkinFocus).mockResolvedValue({ focus_id: "foc_1", achieved: false, memory_updates: [] });
    vi.mocked(api.streamChat).mockImplementation(async function* (): AsyncGenerator<ChatStreamEvent> {
      yield { event: "done", data: { run_id: "run_1", status: "completed" } };
    });
    render(<Harness />);
    await act(async () => {});

    await act(async () => navLink("Focus").click());
    await act(async () => byTestId("focus-preset-25-5")!.click());
    const topic = byTestId("focus-topic") as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(topic, "Eigenvalues");
      topic.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => byTestId("focus-start")!.click());
    await act(async () => vi.advanceTimersByTime(25 * 60_000));
    await act(async () => byTestId("focus-checkin-no")!.click());
    await act(async () => byTestId("focus-ask-help")!.click());

    expect(navLink("Study").getAttribute("aria-current")).toBe("page");
    expect(document.activeElement).toBe(navLink("Study"));
    expect(viewOf("chat-input").hasAttribute("hidden")).toBe(false);
    expect(byTestId("study-mode-toggle")!.getAttribute("aria-pressed")).toBe("true");
    expect(vi.mocked(api.streamChat).mock.calls[0][0]).toMatchObject({
      message: "I'm stuck on Eigenvalues. Can you help me understand it step by step?",
      context: { study_mode: "socratic" },
    });
    expect(document.body.textContent).toContain("I'm stuck on Eigenvalues.");
  });

  it("Wardrobe: leaving it cancels the preview, and opening it reloads the wallet", async () => {
    pendingGreetingAndMemories();
    vi.mocked(api.getStoreCatalog).mockResolvedValue(CATALOG);
    vi.mocked(api.getStoreState).mockResolvedValue(storeState({ coins: 20 }));
    render(<Harness />);
    await act(async () => {});
    expect(api.getStoreState).toHaveBeenCalledTimes(1);

    // Coins earned elsewhere (e.g. a focus sprint) show up when the Wardrobe opens.
    vi.mocked(api.getStoreState).mockResolvedValue(storeState({ coins: 68 }));
    await act(async () => navLink("Wardrobe").click());
    expect(api.getStoreState).toHaveBeenCalledTimes(2);
    expect(byTestId("store-coins")!.textContent).toContain("68 coins");
    expect(byTestId("topbar-coins")!.textContent).toBe("68");

    await act(async () => byTestId("store-preview-helm_star")!.click());
    expect(byTestId("store-preview-banner")).not.toBeNull();

    await act(async () => navLink("Study").click());
    expect(byTestId("store-preview-banner")).toBeNull();
    expect(document.querySelector("[data-testid=wardrobe-rebot]")!.getAttribute("data-wearing")).toBeNull();
    // Switching between other pages does not reload the Store.
    await act(async () => navLink("Memory").click());
    expect(api.getStoreState).toHaveBeenCalledTimes(2);
  });

  it("Focus: opening it reloads the streak, in case a new day started", async () => {
    pendingGreetingAndMemories();
    render(<Harness />);
    await act(async () => {});
    expect(api.getStreakStatus).toHaveBeenCalledTimes(1);
    await act(async () => navLink("Focus").click());
    expect(api.getStreakStatus).toHaveBeenCalledTimes(2);
    expect(document.querySelector("[data-testid=streak-widget]")).not.toBeNull();
    await act(async () => navLink("Study").click());
    expect(api.getStreakStatus).toHaveBeenCalledTimes(2);
  });

  it("the streak chip opens the streak widget as a popover", async () => {
    pendingGreetingAndMemories();
    render(<Harness />);
    await act(async () => {});
    const chip = [...document.querySelectorAll<HTMLButtonElement>("header button")].find((b) =>
      b.textContent!.startsWith("6 days"),
    )!;
    const panel = document.getElementById(chip.getAttribute("aria-controls")!)!;
    expect(panel.hidden).toBe(true);
    // Closed, it holds nothing: one streak widget per page (Focus has its own).
    expect(panel.querySelector("[data-testid=streak-widget]")).toBeNull();
    await act(async () => chip.click());
    expect(chip.getAttribute("aria-expanded")).toBe("true");
    expect(panel.hidden).toBe(false);
    expect(document.querySelectorAll("[data-testid=streak-widget]")).toHaveLength(2);
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(chip);
    expect(document.querySelectorAll("[data-testid=streak-widget]")).toHaveLength(1);
  });
});

const fact = (key: string, value: string): MemoryFact => ({
  id: `m_${key}`,
  session_id: "student_default",
  category: "subject",
  key,
  value,
  confidence: 1,
  updated_at: "2026-12-20T10:00:00Z",
});

describe("Today", () => {
  function withMemories() {
    vi.mocked(api.getProactiveGreeting).mockReturnValue(new Promise<ProactiveResponse>(() => {}));
    vi.mocked(api.listMemories).mockResolvedValue({
      session_id: "student_default",
      memories: [
        fact("name", "Aarav"),
        fact("current_subject", "Linear Algebra"),
        fact("exam_date", "2026-12-25"),
        fact("weak_topic", "Eigenvalues"),
        fact("simon_high_score", "5"),
      ],
      personality_state: {} as MemoryListResponse["personality_state"],
    });
    vi.mocked(api.getStreakStatus).mockResolvedValue(
      streakStatus({ current_streak: 3, today_minutes: 38, next_milestone: { days: 7, bonus_coins: 120, days_remaining: 4 } }),
    );
    vi.mocked(api.getStoreCatalog).mockResolvedValue(CATALOG);
    vi.mocked(api.getStoreState).mockResolvedValue(storeState({ coins: 745 }));
  }

  it("shows the subject, minutes, streak and the up-next list from real data", async () => {
    withMemories();
    render(<Harness />);
    await act(async () => {});
    const page = byTestId("today-page")!;
    expect(page.textContent).toContain("Linear Algebra, exam on Friday");
    expect(byTestId("today-minutes")!.textContent).toContain("of 60 min");
    expect(page.querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("38");
    expect(byTestId("today-streak")!.textContent).toBe("3-day streak. 4 more days to your 7-day badge.");
    expect(byTestId("today-next-sprint")!.getAttribute("aria-label")).toBe("Start: Eigenvalues practice");
    expect(byTestId("today-next-simon")!.getAttribute("aria-label")).toBe("Play: Simon Says break, beat your 5");
    expect(byTestId("today-next-store")!.getAttribute("aria-label")).toBe("Try on: Cyber Focus Glasses is 40 coins");
    expect(document.querySelector("header")!.textContent).toContain("Monday, 21 December");
    expect(document.querySelector('header [role="img"]')!.textContent).toBe("A");
  });

  it("omits the top-right question-mark badge when no student name is set", async () => {
    withMemories();
    vi.mocked(api.listMemories).mockResolvedValue({
      session_id: "student_default",
      memories: [],
      personality_state: {} as MemoryListResponse["personality_state"],
    });
    render(<Harness />);
    await act(async () => {});
    expect(document.querySelector('header [role="img"]')).toBeNull();
    expect(document.querySelector("header")!.textContent).not.toContain("?");
  });

  it("Simon Says has its own Games page, and Today's Simon card opens it", async () => {
    withMemories();
    render(<Harness />);
    await act(async () => {});
    // Focus is only the timer and the streak now.
    expect(viewOf("focus-panel").querySelector('[data-testid="simon-says"]')).toBeNull();
    // The Games page starts on its cards, Simon Says first, with REBOT beside them.
    const games = viewOf("games-panel");
    expect(games.querySelector('[data-testid="games-grid"] li')?.getAttribute("data-testid")).toBe("games-card-simon_says");
    expect(games.querySelector('[data-testid="simon-says"]')).toBeNull();
    expect(games.querySelector('[data-testid="games-rebot"]')).not.toBeNull();

    // Today's card opens Simon itself, ready to start, with a way back to studying.
    await act(async () => byTestId("today-next-simon")!.click());
    expect(navLink("Games").getAttribute("aria-current")).toBe("page");
    expect((viewOf("games-panel") as HTMLElement).hidden).toBe(false);
    expect(document.activeElement).toBe(byTestId("simon-start"));

    await act(async () => byTestId("games-back-to-study")!.click());
    expect(navLink("Study").getAttribute("aria-current")).toBe("page");
    expect(viewOf("games-panel").querySelector('[data-testid="simon-says"]')).toBeNull();
  });

  const mockSprintStart = () =>
    vi.mocked(api.startFocus).mockResolvedValue({
      focus_id: "foc_1",
      session_id: "student_default",
      status: "in_progress",
      duration_sec: 1500,
      topic: "Eigenvalues",
      started_at: "2026-12-20T10:00:00Z",
    });

  it("'Start a 25-minute sprint' starts the 25-minute sprint on Focus, on the weak topic", async () => {
    withMemories();
    mockSprintStart();
    render(<Harness />);
    await act(async () => {});
    await act(async () => byTestId("today-start-sprint")!.click());
    expect(navLink("Focus").getAttribute("aria-current")).toBe("page");
    expect((byTestId("focus-topic") as HTMLInputElement).value).toBe("Eigenvalues");
    expect(byTestId("focus-preset-25-5")!.getAttribute("aria-pressed")).toBe("true");
    expect(byTestId("focus-clock")!.textContent).toBe("25:00");
    expect(byTestId("focus-pause")).not.toBeNull();
    expect(api.startFocus).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.startFocus).mock.calls[0][0]).toMatchObject({ duration_sec: 1500, topic: "Eigenvalues" });
    // Focus lands on the running sprint's Pause, not <body>.
    expect(document.activeElement).toBe(byTestId("focus-pause"));
  });

  it("Today's 'Start' row and the Study card's sprint button start it too", async () => {
    withMemories();
    mockSprintStart();
    render(<Harness />);
    await act(async () => {});
    await act(async () => byTestId("today-next-sprint")!.click());
    expect(api.startFocus).toHaveBeenCalledTimes(1);
    await act(async () => byTestId("focus-reset")!.click());
    await act(async () => navLink("Study").click());
    await act(async () => byTestId("buddy-start-focus")!.click());
    expect(navLink("Focus").getAttribute("aria-current")).toBe("page");
    expect(api.startFocus).toHaveBeenCalledTimes(2);
    expect(byTestId("focus-pause")).not.toBeNull();
  });

  it("never replaces a sprint that is already running", async () => {
    withMemories();
    mockSprintStart();
    render(<Harness />);
    await act(async () => {});
    await act(async () => navLink("Focus").click());
    await act(async () => byTestId("focus-preset-45-5")!.click());
    await act(async () => byTestId("focus-start")!.click());
    await act(async () => navLink("Today").click());
    await act(async () => byTestId("today-start-sprint")!.click());
    expect(api.startFocus).toHaveBeenCalledTimes(1);
    expect(byTestId("focus-preset-45-5")!.getAttribute("aria-pressed")).toBe("true");
    expect(byTestId("focus-status")!.textContent).toMatch(/still going/);
  });

  it("never starts a sprint over a game: Focus says to finish the game first", async () => {
    withMemories();
    mockSprintStart();
    render(<Harness />);
    await act(async () => {});
    await act(async () => byTestId("today-next-simon")!.click());
    await act(async () => byTestId("simon-start")!.click());
    await act(async () => navLink("Today").click());
    await act(async () => byTestId("today-start-sprint")!.click());
    expect(navLink("Focus").getAttribute("aria-current")).toBe("page");
    expect(api.startFocus).not.toHaveBeenCalled();
    expect(viewOf("focus-panel").textContent).toContain("Finish or stop your game first.");
  });

  it("REBOT's bubble says only hello and welcome back, with the name", async () => {
    withMemories();
    // The memory-rich greeting (Simon result, weak topic...) is not shown on Today.
    vi.mocked(api.getProactiveGreeting).mockResolvedValue({
      dialogue: "Welcome back, friend! Last Simon Says: Student lost (score 3, 4 rounds)—want a rematch?",
    } as ProactiveResponse);
    render(<Harness />);
    await act(async () => {});
    expect(api.getWelcome).toHaveBeenCalledWith("student_default", expect.any(AbortSignal));
    expect(byTestId("today-bubble")!.textContent).toBe("Hello Aarav, Welcome back!");
    expect(byTestId("today-bubble-inline")!.textContent).toBe("Hello Aarav, Welcome back!");
  });

  it("says a plain hello when the server can't be reached", async () => {
    withMemories();
    vi.mocked(api.getWelcome).mockRejectedValueOnce(new Error("offline"));
    render(<Harness />);
    await act(async () => {});
    expect(byTestId("today-bubble")!.textContent).toBe("Hi there! I'm REBOT.");
    // On narrower cards (most Windows laptops) the same welcome sits inside the card.
    expect(byTestId("today-bubble-inline")!.textContent).toBe("Hi there! I'm REBOT.");
  });

  it("with Voice on, coming back into the app says only the welcome, never the memory recap", async () => {
    const synth = installFakeSpeech();
    withMemories();
    const recap = "Welcome back, friend! Last Simon Says: Student lost (score 3, 4 rounds)—want a rematch?";
    vi.mocked(api.getProactiveGreeting).mockResolvedValue({
      session_id: "student_default",
      is_returning_user: true,
      dialogue: recap,
      validation_status: "passed",
      behavior: { ...REMATCH_INVITE_BEHAVIOR, dialogue: recap },
      referenced_memories: [],
      personality_state: {} as ProactiveResponse["personality_state"],
    });
    const spoken = () => synth.speak.mock.calls.map(([utterance]) => utterance.text);

    // Next keeps the app in memory while the landing page shows, and re-runs
    // its effects on the way back: <Activity> does the same here.
    function App() {
      const [mode, setMode] = useState<"visible" | "hidden">("visible");
      return (
        <>
          <button
            type="button"
            data-testid="toggle-app"
            onClick={() => setMode((m) => (m === "visible" ? "hidden" : "visible"))}
          />
          <Activity mode={mode}>
            <Harness />
          </Activity>
        </>
      );
    }
    render(<App />);
    await act(async () => {});
    expect(spoken()).toEqual([]); // Voice is off on a fresh load.

    // Study: Voice on. Then the landing page, and back through "Meet REBOT".
    await act(async () => navLink("Study").click());
    act(() => byTestId("buddy-voice")!.click());
    await act(async () => navLink("Today").click());
    expect(spoken()).toEqual([]); // Moving around inside the app says nothing.
    await act(async () => byTestId("toggle-app")!.click()); // off to the landing page
    await act(async () => byTestId("toggle-app")!.click()); // back through "Meet REBOT"
    await act(async () => {});

    expect(api.getProactiveGreeting).toHaveBeenCalledTimes(2); // Loaded again on the way back...
    expect(spoken()).toEqual(["Hello Aarav, Welcome back!"]); // ...but only the welcome is said.
    expect(byTestId("today-bubble")!.textContent).toBe("Hello Aarav, Welcome back!");
    vi.unstubAllGlobals();
  });

  it("clicking REBOT opens Study", async () => {
    withMemories();
    render(<Harness />);
    await act(async () => {});
    const rebot = byTestId("today-rebot-open-study")!;
    expect(rebot.tagName).toBe("BUTTON");
    expect(rebot.getAttribute("aria-label")).toBe("Study with REBOT");
    await act(async () => rebot.click());
    expect(navLink("Study").getAttribute("aria-current")).toBe("page");
  });

  it("'Try on' twice keeps the item on", async () => {
    withMemories();
    render(<Harness />);
    await act(async () => {});
    // A double tap: the second lands before the router has moved on.
    const tryOn = byTestId("today-next-store")!;
    await act(async () => tryOn.click());
    await act(async () => tryOn.click());
    expect(byTestId("store-preview-banner")).not.toBeNull();
  });

  it("'Try on' opens the Wardrobe with the item previewed", async () => {
    withMemories();
    render(<Harness />);
    await act(async () => {});
    await act(async () => byTestId("today-next-store")!.click());
    expect(navLink("Wardrobe").getAttribute("aria-current")).toBe("page");
    expect(byTestId("store-preview-banner")).not.toBeNull();
    expect(document.querySelector("[data-testid=wardrobe-rebot]")!.getAttribute("data-wearing")).toBe(
      "face:focus_glasses",
    );
    // Only the Wardrobe's REBOT tries things on: the others wear what is bought.
    for (const id of ["today-rebot", "games-rebot"]) {
      expect(document.querySelector(`[data-testid=${id}]`)!.getAttribute("data-wearing")).toBeNull();
    }
  });
});

describe("Games page in the app", () => {
  function sprintMocks() {
    vi.mocked(api.getProactiveGreeting).mockReturnValue(new Promise<ProactiveResponse>(() => {}));
    vi.mocked(api.listMemories).mockResolvedValue({
      session_id: "student_default",
      memories: [],
      personality_state: {} as MemoryListResponse["personality_state"],
    });
    vi.mocked(api.startFocus).mockResolvedValue({
      focus_id: "foc_1",
      session_id: "student_default",
      status: "in_progress",
      duration_sec: 1500,
      topic: null,
      started_at: "2026-12-20T10:00:00Z",
    });
    vi.mocked(api.completeFocus).mockResolvedValue({
      focus_id: "foc_1",
      status: "completed",
      completed_sprints_total: 1,
      memory_updates: [],
    });
  }

  it("a focus break's 'Play Simon Says' opens Simon, and Back to studying returns to Focus", async () => {
    vi.useFakeTimers();
    sprintMocks();
    render(<Harness />);
    await act(async () => {});
    await act(async () => navLink("Focus").click());
    await act(async () => byTestId("focus-preset-25-5")!.click());
    await act(async () => byTestId("focus-start")!.click());
    await act(async () => vi.advanceTimersByTime(25 * 60_000));
    await act(async () => byTestId("focus-break")!.click());

    await act(async () => byTestId("focus-break-simon")!.click());
    expect(navLink("Games").getAttribute("aria-current")).toBe("page");
    expect(document.activeElement).toBe(byTestId("simon-start"));

    await act(async () => byTestId("games-back-to-study")!.click());
    expect(navLink("Focus").getAttribute("aria-current")).toBe("page");
    // The break is still on, and focus lands on the Focus page, not <body>.
    expect(viewOf("focus-panel").contains(document.activeElement)).toBe(true);
    expect(byTestId("focus-break-simon")).not.toBeNull();
  });

  it("pauses a game while another page is showing", async () => {
    vi.useFakeTimers();
    sprintMocks();
    render(<Harness initial="games" />);
    await act(async () => {});
    await act(async () => byTestId("games-play-star_match")!.click());
    await act(async () => byTestId("star-match-start")!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="star-card-0"]')!.click());
    await act(async () => vi.advanceTimersByTime(4000));

    await act(async () => navLink("Today").click());
    await act(async () => vi.advanceTimersByTime(120_000));
    await act(async () => navLink("Games").click());
    expect(byTestId("star-match-time")!.textContent).toBe("Time: 0:04");
    // The board waited where it was.
    expect(byTestId("star-card-0")!.dataset.face).not.toBe("down");
  });
});

describe("Focus Cam check-ins across pages", () => {
  let storage: ReturnType<typeof installMemoryStorage>;
  beforeEach(() => {
    storage = installMemoryStorage();
    storage.store.set(FOCUS_CAM_CONSENT_KEY, "v1"); // agreed on an earlier visit
    fakeCam.running = false;
    fakeCam.starts = 0;
    pendingGreetingAndMemories();
    vi.useFakeTimers({ now: MONDAY });
  });
  afterEach(() => storage.uninstall());

  const sees = (signal: "away" | "eyes_closed", active: boolean) =>
    act(async () => fakeCam.onSignal?.({ source: "camera", signal, active, timestamp: Date.now() }));
  const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const shown = (testId: string) => {
    const element = byTestId(testId);
    return !!element && !element.closest("[hidden]");
  };

  async function camOnFromFocus() {
    render(<Harness initial="focus" />);
    await act(async () => {});
    await act(async () => byTestId("focus-cam-on")!.click());
    await act(async () => {});
    expect(fakeCam.running).toBe(true);
  }

  it("reaches the student on any page: a card on Wardrobe, beside REBOT on Focus, and in the Study chat", async () => {
    await camOnFromFocus();
    await act(async () => navLink("Wardrobe").click());
    await sees("away", true);
    await advance(181_000);

    const question = "Everything okay? Take your time, I'll be here.";
    expect(shown("checkin-toast")).toBe(true);
    expect(byTestId("checkin-toast-text")?.textContent).toBe(question);
    // The same question waits beside REBOT on Focus and under her message in the Study chat.
    expect(byTestId("checkin-focus-text")?.textContent).toBe(question);
    expect(byTestId("checkin-replies")).not.toBeNull();

    await act(async () => navLink("Focus").click());
    expect(byTestId("checkin-toast")).toBeNull(); // Focus shows it beside REBOT instead
    expect(shown("checkin-focus")).toBe(true);
    await act(async () => navLink("Wardrobe").click());

    await act(async () => byTestId("checkin-toast-reply-im_fine")!.click());
    await act(async () => {});
    expect(byTestId("checkin-toast")).toBeNull();
    expect(byTestId("checkin-focus")).toBeNull();
    expect(byTestId("checkin-replies")).toBeNull();
    const chat = viewOf("chat-log").textContent ?? "";
    expect(chat).toContain("I'm fine");
    expect(chat).toContain("Awesome, thanks for letting me know!");
  });

  it("brings the check-in beside REBOT into view when the student has scrolled down Focus", async () => {
    const scrolls: Array<{ testId: string | undefined; options: unknown }> = [];
    const scrollIntoView = vi.fn(function (this: HTMLElement, options?: unknown) {
      scrolls.push({ testId: this.dataset.testid, options });
    });
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      await camOnFromFocus();
      await sees("away", true);
      await advance(181_000);
      expect(shown("checkin-focus")).toBe(true);
      expect(scrolls).toEqual([{ testId: "checkin-focus", options: { block: "nearest", behavior: "smooth" } }]);
      // Re-rendering the same check-in doesn't scroll again.
      await advance(5_000);
      expect(scrolls).toHaveLength(1);
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it("\"Short rest\" opens the Study card's Break window already counting down; the camera waits for the break", async () => {
    await camOnFromFocus();
    await sees("eyes_closed", true);
    await advance(91_000);
    await act(async () => byTestId("checkin-focus-reply-short_rest")!.click());
    await act(async () => {});

    expect(navLink("Study").getAttribute("aria-current")).toBe("page");
    expect(byTestId("break-countdown")?.textContent).toBe("10:00");
    expect(fakeCam.running).toBe(false);
    expect(byTestId("focus-cam-card")?.dataset.state).toBe("auto_paused");

    await advance(60_000);
    expect(byTestId("break-countdown")?.textContent).toBe("9:00");
    await act(async () => byTestId("break-close")!.click());
    await act(async () => {});
    expect(fakeCam.running).toBe(true);
    expect(fakeCam.starts).toBe(2);
    expect(viewOf("chat-log").textContent).toContain("Welcome back! Ready to jump in?");
  });

  it("\"Play a game\" opens the Games page", async () => {
    await camOnFromFocus();
    await sees("eyes_closed", true);
    await advance(91_000);
    await act(async () => byTestId("checkin-focus-reply-play_game")!.click());
    await act(async () => {});
    expect(navLink("Games").getAttribute("aria-current")).toBe("page");
    expect(viewOf("chat-log").textContent).toContain("Have fun resetting in Games!");
  });
});

describe("collapsible sidebar", () => {
  // happy-dom here has no localStorage; give the shell an in-memory one.
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) },
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(window, "localStorage");
  });

  const shell = () => document.querySelector<HTMLElement>("[data-nav]")!;
  const toggle = () => byTestId("nav-collapse")!;

  it("collapses to just the buttons and expands again", async () => {
    pendingGreetingAndMemories();
    render(<Harness />);
    await act(async () => {});

    expect(shell().dataset.nav).toBe("expanded");
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(toggle().getAttribute("aria-label")).toBe("Collapse sidebar");
    // A plain arrow: "<" folds the sidebar away, ">" brings it back.
    const arrow = () => toggle().querySelector("svg")!;
    expect(arrow().dataset.arrow).toBe("left");
    expect(arrow().querySelectorAll("path, rect")).toHaveLength(1);

    await act(async () => toggle().click());
    expect(shell().dataset.nav).toBe("collapsed");
    expect(toggle().getAttribute("aria-label")).toBe("Expand sidebar");
    expect(arrow().dataset.arrow).toBe("right");
    // Labels stay for screen readers, and show as a tooltip.
    const study = navLink("Study");
    expect(study.querySelector("span.sr-only")!.textContent).toBe("Study");
    expect(study.title).toBe("Study");
    // The links still work.
    await act(async () => study.click());
    expect(viewOf("chat-panel").hasAttribute("hidden")).toBe(false);

    await act(async () => toggle().click());
    expect(shell().dataset.nav).toBe("expanded");
    expect(navLink("Study").querySelector("span.sr-only")).toBeNull();
  });

  it("remembers the choice for the next visit", async () => {
    pendingGreetingAndMemories();
    const first = render(<Harness />);
    await act(async () => {});
    await act(async () => toggle().click());
    expect(store.get("rebot:nav-collapsed")).toBe("1");
    first.unmount();

    render(<Harness />);
    await act(async () => {});
    expect(shell().dataset.nav).toBe("collapsed");
  });
});
