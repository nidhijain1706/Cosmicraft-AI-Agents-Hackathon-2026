/**
 * Screen Watch end to end inside the real providers (#62): consent, the
 * "Screen watch on" light and Pause/Off, the extension vs. the Page
 * Visibility fallback, auto-pause for breaks and games, Flow F (a site
 * check-in, "Studying" twice -> the allowlist offer, "Just a break", drift
 * escalation) and the student's site lists. The extension and the page's
 * visibility are fakes behind the real watcher; the Focus Awareness API goes
 * through a `fetch` spy (a fake backend), so every byte that leaves the page
 * is inspected.
 */
import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ActivityLockProvider, useActivityLock } from "@/components/activityLock";
import { ChatPanel } from "@/components/ChatPanel";
import { FocusAwarenessProvider } from "@/components/FocusAwareness";
import { RebotSessionProvider } from "@/components/RebotSession";
import { ScreenWatchControl, thresholdWords } from "@/components/ScreenWatchControl";
import type { AwarenessSignalEvent } from "@/lib/checkInEngine";
import { createScreenWatcher, DEFAULT_REBOT_EXTENSION_ID, type ExtensionPort, type ScreenWatchMode } from "@/lib/screenWatcher";
import { defaultSiteLists, normalizeHostname, type SiteCategory, type SiteLists } from "@/lib/siteLists";
import { AWARENESS_THRESHOLDS_STORAGE_KEY, DEFAULT_AWARENESS_THRESHOLDS } from "@/lib/awarenessConfig";
import { SCREEN_WATCH_CONSENT_KEY } from "@/lib/useFocusAwareness";
import { installFakeSpeech } from "@/test/fakeSpeech";
import { installMemoryStorage } from "@/test/memoryStorage";
import { render } from "@/test/render";
import type { AwarenessCheckinRequest, ProactiveResponse } from "@/types/rebot";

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
    getStoreCatalog: vi.fn(() => Promise.resolve({ items: [], categories: [], slots: [] })),
    getStreakStatus: vi.fn(() => import("@/test/streaks").then(({ streakStatus }) => streakStatus())),
    getStoreState: vi.fn(() =>
      Promise.resolve({ session_id: "student_default", coins: 0, owned_items: [], equipped_items: {} }),
    ),
    getProactiveGreeting: vi.fn(() => new Promise<ProactiveResponse>(() => {})),
    getConversationTurns: vi.fn(() => Promise.resolve({ session_id: "student_default", turns: [] })),
    streamChat: vi.fn(),
  };
});

// ---------------------------------------------------------------------------
// A fake REBOT backend for /v1/focus/awareness/* (its rules mirror rebot_service.py)
// ---------------------------------------------------------------------------

const ALLOWED_CHECKIN_KEYS = new Set([
  "session_id",
  "signal",
  "duration_sec",
  "host",
  "action",
  "checkins_today",
  "minutes_studied_today",
  "tuning_hint",
  "drift_count",
  "study_confirmations_for_host",
  "local_date",
  "timezone_offset_min",
]);
const ALLOWED_SETTINGS_KEYS = new Set([
  "session_id",
  "focus_cam_enabled",
  "screen_watch_enabled",
  "thresholds",
  "allowlist",
  "blocklist",
  "local_date",
  "timezone_offset_min",
]);

const behavior = (dialogue: string) => ({
  behavior_id: "beh_test",
  name: "test",
  version: "1.0",
  trigger: { type: "focus_timer" as const, condition: "awareness" },
  mood_tag: "calm",
  dialogue,
  keyframes: [{ eyes: "happy" as const, tilt_deg: 0, color: "#60A5FA", sound: "none" as const, duration_ms: 400 }],
});

const SITE_REPLIES = (host?: string) => [
  { id: "studying", label: "Studying", action: "studying", ...(host ? { host } : {}) },
  { id: "just_a_break", label: "Just a break", action: "just_a_break", duration_minutes: 5 },
  { id: "not_now", label: "Not now", action: "not_now" },
  { id: "false_alarm", label: "That's not right", action: "false_alarm" },
];

let server: { lists: SiteLists; screenWatchEnabled: boolean; siteThresholdSec: number };

function backendReply(body: AwarenessCheckinRequest) {
  const host = body.host ?? undefined;
  let dialogue: string;
  let quick_replies: unknown[] = [];
  let offer_allowlist = false;
  if (
    body.action === "studying" &&
    body.signal === "site_check" &&
    host &&
    (body.study_confirmations_for_host ?? 0) >= 2 &&
    !server.lists.allowlist.includes(host)
  ) {
    offer_allowlist = true;
    dialogue = `You've used ${host} for studying a few times now—want me to add it to your allowlist?`;
    quick_replies = [
      { id: "allowlist_yes", label: "Yes, allowlist it", action: "allowlist_yes", host },
      { id: "allowlist_no", label: "Just this once", action: "allowlist_no", host },
    ];
  } else if (body.action === "allowlist_yes" && host) {
    server.lists = {
      allowlist: [...server.lists.allowlist, host],
      blocklist: server.lists.blocklist.filter((h) => h !== host),
    };
    dialogue = `Got it! I'll treat ${host} as a study site for you.`;
  } else if (body.action) {
    dialogue = `Server reply to ${body.action}.`;
  } else if (body.signal === "site_check") {
    dialogue = `I see you're on ${host}. Is this for studying, or a little break?`;
    quick_replies = SITE_REPLIES(host);
  } else if (body.signal === "tab_left") {
    dialogue = "Looks like you stepped away from this tab, all good?";
    quick_replies = SITE_REPLIES();
  } else if (body.signal === "drift_escalate") {
    dialogue = `Drift step ${body.drift_count}.`;
    quick_replies = [
      { id: "play_game", label: "Play a game", action: "play_game" },
      { id: "short_rest", label: "Short rest", action: "short_rest", duration_minutes: 10 },
      { id: "im_fine", label: "I'm fine", action: "im_fine" },
    ];
  } else if (body.signal === "welcome_back") {
    dialogue = "Welcome back! Ready to jump in?";
  } else {
    dialogue = "Everything okay?";
  }
  return {
    dialogue,
    behavior: behavior(dialogue),
    quick_replies,
    validation_status: "passed",
    checkins_today: 1,
    tuning_hint_saved: false,
    offer_allowlist,
  };
}

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

let fetchSpy: ReturnType<typeof vi.fn<typeof fetch>>;
let backendDown = false;
/** While set, check-in requests wait for it (a slow backend). */
let checkinGate: Promise<void> | null = null;

function settingsBody() {
  return {
    session_id: "student_default",
    focus_cam_enabled: false,
    screen_watch_enabled: server.screenWatchEnabled,
    thresholds: {
      drowsy_threshold_sec: 90,
      phone_threshold_sec: 180,
      head_turned_threshold_sec: 180,
      away_threshold_sec: 180,
      site_threshold_sec: server.siteThresholdSec,
      yawn_count_threshold: 3,
      yawn_window_sec: 600,
      window_presence_ratio: 0.8,
      signal_cooldown_sec: 720,
      studying_silence_sec: 1500,
    },
    allowlist: server.lists.allowlist,
    blocklist: server.lists.blocklist,
    checkins_today: 0,
    checkins_date: "2026-12-23",
    updated_at: "2026-12-23T09:00:00Z",
  };
}

function requests(path: string) {
  return fetchSpy.mock.calls
    .filter(([url]) => new URL(String(url)).pathname === path)
    .map(([url, init]) => ({
      method: init?.method ?? "GET",
      body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
      url: String(url),
    }));
}
const checkins = () => requests("/v1/focus/awareness/checkin").map((r) => r.body!);

// ---------------------------------------------------------------------------
// A fake REBOT Screen Watch extension and page visibility behind the real watcher
// ---------------------------------------------------------------------------

interface FakePort extends ExtensionPort {
  open: boolean;
  received: unknown[];
  deliver(hostname: string | null): void;
  /** Chrome closes the port (extension disabled, its worker restarted). */
  drop(): void;
}

const extension = {
  installed: true,
  active: "localhost" as string | null,
  ports: [] as FakePort[],
  /** The student switches tabs: the extension tells every connected REBOT tab. */
  visit(hostname: string | null) {
    extension.active = hostname;
    for (const port of extension.ports) if (port.open) port.deliver(hostname);
  },
  openPorts: () => extension.ports.filter((p) => p.open),
};

const runtime = {
  connect: vi.fn((id: string): ExtensionPort => {
    if (!extension.installed || id !== DEFAULT_REBOT_EXTENSION_ID) throw new Error("Could not establish connection.");
    const onMessage: ((m: unknown) => void)[] = [];
    const onDisconnect: (() => void)[] = [];
    const port: FakePort = {
      open: true,
      received: [],
      postMessage: (m) => void port.received.push(m),
      disconnect: () => void (port.open = false),
      onMessage: { addListener: (l) => void onMessage.push(l) },
      onDisconnect: { addListener: (l) => void onDisconnect.push(l) },
      deliver: (hostname) => onMessage.forEach((l) => l({ type: "REBOT_ACTIVE_HOST", hostname, timestamp: 1 })),
      drop: () => {
        port.open = false;
        onDisconnect.forEach((l) => l());
      },
    };
    extension.ports.push(port);
    // Like the real worker: says where things stand right after connecting.
    void Promise.resolve().then(() => port.open && port.deliver(extension.active));
    return port;
  }),
};

const page = {
  state: "visible" as DocumentVisibilityState,
  listeners: new Set<() => void>(),
  get visibilityState() {
    return page.state;
  },
  addEventListener: (_t: "visibilitychange", l: () => void) => void page.listeners.add(l),
  removeEventListener: (_t: "visibilitychange", l: () => void) => void page.listeners.delete(l),
  set(next: DocumentVisibilityState) {
    page.state = next;
    page.listeners.forEach((l) => l());
  },
};

const screenSignals: AwarenessSignalEvent[] = [];

function watcherFactory(
  onSignal: (event: AwarenessSignalEvent) => void,
  categorize: (hostname: string) => SiteCategory,
  onModeChange: (mode: ScreenWatchMode) => void,
) {
  return createScreenWatcher({
    onSignal: (event) => {
      screenSignals.push(event);
      onSignal(event);
    },
    categorize,
    onModeChange,
    runtime,
    doc: page,
    extensionId: DEFAULT_REBOT_EXTENSION_ID,
  });
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

let lock: ReturnType<typeof useActivityLock>;
function LockProbe() {
  const value = useActivityLock();
  useEffect(() => {
    lock = value;
  });
  return null;
}

function Harness() {
  return (
    <RebotSessionProvider>
      <ActivityLockProvider>
        <FocusAwarenessProvider createScreenWatcher={watcherFactory}>
          <ScreenWatchControl />
          <ChatPanel />
          <LockProbe />
        </FocusAwarenessProvider>
      </ActivityLockProvider>
    </RebotSessionProvider>
  );
}

const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const click = async (id: string) => {
  const element = byTestId(id);
  if (!element) throw new Error(`No [data-testid="${id}"]`);
  await act(async () => element.click());
};
const flush = () => act(async () => {});
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const chatTexts = () =>
  [...document.querySelectorAll('[data-testid="chat-message"] p')].map((p) =>
    (p.textContent ?? "").replace(/^(REBOT|You): /, ""),
  );
const openReplies = () =>
  [...document.querySelectorAll<HTMLButtonElement>('[data-testid="checkin-replies"] button:not([disabled])')].map(
    (b) => b.textContent,
  );
const card = () => byTestId("screen-watch-card")!;
/** The sites shown on a list (without the remove buttons' ×). */
const sitesOn = (kind: "allowlist" | "blocklist") =>
  [...document.querySelectorAll(`[data-testid="site-list-${kind}"] li`)].map((li) => li.textContent!.replace("×", ""));
const type = async (id: string, value: string) => {
  const input = byTestId(id) as HTMLInputElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const submit = async (kind: "allowlist" | "blocklist", value: string) => {
  await type(`site-input-${kind}`, value);
  await click(`site-add-${kind}`);
  await flush();
};

let storage: ReturnType<typeof installMemoryStorage>;

beforeEach(() => {
  storage = installMemoryStorage();
  installFakeSpeech();
  server = { lists: defaultSiteLists(), screenWatchEnabled: false, siteThresholdSec: 180 };
  backendDown = false;
  checkinGate = null;
  extension.installed = true;
  extension.active = "localhost";
  extension.ports = [];
  page.state = "visible";
  page.listeners.clear();
  screenSignals.length = 0;
  runtime.connect.mockClear();
  fetchSpy = vi.fn<typeof fetch>(async (input, init) => {
    if (backendDown) throw new TypeError("Failed to fetch");
    const url = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    switch (url.pathname) {
      case "/v1/focus/awareness/settings": {
        if (init?.method === "PUT") {
          for (const key of Object.keys(body)) if (!ALLOWED_SETTINGS_KEYS.has(key)) return json({ detail: key }, 422);
          for (const list of ["allowlist", "blocklist"] as const) {
            if (body[list] === undefined) continue;
            if (!body[list].every((h: string) => normalizeHostname(h) === h)) return json({ detail: "hostname" }, 422);
            server.lists = { ...server.lists, [list]: body[list] };
          }
          if (typeof body.screen_watch_enabled === "boolean") server.screenWatchEnabled = body.screen_watch_enabled;
        }
        return json(settingsBody());
      }
      case "/v1/focus/awareness/checkin":
        if (checkinGate) await checkinGate;
        for (const key of Object.keys(body)) if (!ALLOWED_CHECKIN_KEYS.has(key)) return json({ detail: key }, 422);
        if (body.host !== undefined && body.host !== null && normalizeHostname(body.host) !== body.host) {
          return json({ detail: "host" }, 422);
        }
        return json(backendReply(body));
      case "/v1/focus/awareness/log":
        return json({ session_id: "student_default", checkins_today: 1, checkins_date: "2026-12-23", tuning_hint_saved: false });
      default:
        return new Response("not found", { status: 404 });
    }
  });
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
  storage.uninstall();
  document.body.innerHTML = "";
});

async function turnOnWithConsent() {
  const view = render(<Harness />);
  await flush();
  await click("screen-watch-on");
  await click("screen-watch-consent-accept");
  await flush();
  return view;
}

/** Spend `seconds` on a site (the extension reports it), evaluating like the app does. */
async function stayOn(hostname: string | null, seconds: number) {
  extension.visit(hostname);
  await advance(seconds * 1000);
}

// ---------------------------------------------------------------------------

describe("ScreenWatchControl: consent, the light and Pause/Off", () => {
  it("is off by default and connects to nothing, listens to nothing and sends nothing until the student agrees", async () => {
    render(<Harness />);
    await flush();
    expect(card().dataset.state).toBe("off");
    expect(byTestId("screen-watch-indicator")).toBeNull();
    // The status line is always there (a live region), so turning on, pausing and off are announced.
    expect(byTestId("screen-watch-status")!.getAttribute("role")).toBe("status");
    await click("screen-watch-on");
    const dialog = byTestId("screen-watch-consent")!;
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.textContent).toMatch(/only the\s+name of the site you’re on, like youtube\.com/);
    expect(dialog.textContent).toMatch(/only knows whether you’ve left this tab/);
    expect(dialog.textContent).toMatch(/No screenshots, page contents, titles, full links or browsing history/);
    expect(byTestId("screen-watch-guardian-note")?.textContent).toMatch(/parent, guardian or teacher/);

    await click("screen-watch-consent-cancel");
    expect(card().dataset.state).toBe("off");
    expect(runtime.connect).not.toHaveBeenCalled();
    expect(page.listeners.size).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(storage.store.get(SCREEN_WATCH_CONSENT_KEY)).toBeUndefined();
  });

  it("after consent: shows Screen watch on with the extension connected, and saves the switch", async () => {
    await turnOnWithConsent();
    expect(card().dataset.state).toBe("on");
    expect(card().dataset.mode).toBe("extension");
    expect(byTestId("screen-watch-indicator")?.textContent).toBe("Screen watch on· Extension connected");
    expect(storage.store.get(SCREEN_WATCH_CONSENT_KEY)).toBe("v1");
    expect(requests("/v1/focus/awareness/settings").map((r) => r.body?.screen_watch_enabled)).toEqual([undefined, true]);
  });

  it("says the real check-in time: the saved setting while off, the backend's once on", async () => {
    expect([60, 120, 180, 90].map(thresholdWords)).toEqual(["1 minute", "2 minutes", "3 minutes", "90 seconds"]);
    storage.store.set(
      AWARENESS_THRESHOLDS_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_AWARENESS_THRESHOLDS, site_threshold_sec: 60 }),
    );
    server.siteThresholdSec = 120;
    render(<Harness />);
    await flush();
    expect(byTestId("screen-watch-status")?.textContent).toMatch(/has held you for 1 minute, and check in kindly/);
    await click("screen-watch-on");
    await click("screen-watch-consent-accept");
    await flush();
    expect(byTestId("screen-watch-status")?.textContent).toMatch(/holds you for 2 minutes\./);
  });

  it("without the extension it uses tab visibility, and says so", async () => {
    extension.installed = false;
    await turnOnWithConsent();
    expect(card().dataset.mode).toBe("visibility_fallback");
    expect(byTestId("screen-watch-indicator")?.textContent).toContain("Tab only");
    expect(byTestId("screen-watch-status")?.textContent).toMatch(/only knows when you leave this tab/);
    expect(page.listeners.size).toBe(1);
  });

  it("Pause disconnects at once; Resume connects again; Turn off disconnects and saves off", async () => {
    await turnOnWithConsent();
    await click("screen-watch-pause");
    expect(card().dataset.state).toBe("paused");
    expect(extension.openPorts()).toHaveLength(0);
    expect(page.listeners.size).toBe(0);
    await click("screen-watch-resume");
    await flush();
    expect(card().dataset.state).toBe("on");
    expect(extension.openPorts()).toHaveLength(1);
    await click("screen-watch-off");
    expect(card().dataset.state).toBe("off");
    expect(extension.openPorts()).toHaveLength(0);
    expect(server.screenWatchEnabled).toBe(false);
  });

  it("doesn't ask again on this device once the student has agreed", async () => {
    storage.store.set(SCREEN_WATCH_CONSENT_KEY, "v1");
    render(<Harness />);
    await flush();
    await click("screen-watch-on");
    await flush();
    expect(byTestId("screen-watch-consent")).toBeNull();
    expect(card().dataset.state).toBe("on");
  });

  it("lets go of the extension when the app goes away", async () => {
    const view = await turnOnWithConsent();
    view.unmount();
    expect(extension.openPorts()).toHaveLength(0);
  });
});

describe("ScreenWatchControl: breaks and games pause it", () => {
  it("disconnects during a Study break, the Focus timer's break and a game, and comes back after each", async () => {
    await turnOnWithConsent();
    for (const set of [lock.setStudyBreakActive, lock.setFocusBreakActive, lock.setGameActive]) {
      await act(async () => set(true));
      expect(card().dataset.state).toBe("auto_paused");
      expect(extension.openPorts()).toHaveLength(0);
      await act(async () => set(false));
      await flush();
      expect(card().dataset.state).toBe("on");
      expect(extension.openPorts()).toHaveLength(1);
    }
    await act(async () => lock.setGameActive(true));
    expect(byTestId("screen-watch-status")?.textContent).toMatch(/Paused while you play/);
  });

  it("never asks about YouTube during a dance break", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 23, 9, 0) });
    await turnOnWithConsent();
    await act(async () => lock.setStudyBreakActive(true));
    await stayOn("youtube.com", 600);
    expect(checkins()).toEqual([]);
  });
});

describe("Flow F: site check-ins end to end", () => {
  it("ignores a quick look at YouTube, and asks kindly after 3 minutes there, with hostname-only data", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 23, 9, 0) });
    await turnOnWithConsent();
    await stayOn("www.youtube.com", 60);
    await stayOn("localhost", 120);
    expect(checkins()).toEqual([]);

    await stayOn("www.youtube.com", 181);
    expect(checkins()).toEqual([expect.objectContaining({ signal: "site_check", host: "www.youtube.com", duration_sec: 180 })]);
    expect(chatTexts()).toContain("I see you're on www.youtube.com. Is this for studying, or a little break?");
    expect(openReplies()).toEqual(["Studying", "Just a break", "Not now", "That's not right"]);
    // The extension shows its badge while REBOT asks.
    expect(extension.openPorts()[0].received.at(-1)).toEqual({ type: "REBOT_CHECKIN", open: true });
  });

  it("never asks about a study site, however long", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 23, 9, 0) });
    await turnOnWithConsent();
    await stayOn("docs.google.com", 1200);
    expect(checkins()).toEqual([]);
  });

  it("asks about a blocklisted site too", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 23, 9, 0) });
    await turnOnWithConsent();
    await stayOn("www.reddit.com", 181);
    expect(checkins()[0]).toMatchObject({ signal: "site_check", host: "www.reddit.com" });
  });

  it("\"Studying\" twice on the same site offers the allowlist; \"Yes\" makes it a study site everywhere", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 23, 9, 0) });
    await turnOnWithConsent();
    await stayOn("youtube.com", 181);
    await click("checkin-chat-reply-studying");
    await flush();
    expect(checkins().at(-1)).toMatchObject({ action: "studying", host: "youtube.com", study_confirmations_for_host: 1 });
    expect(extension.openPorts()[0].received.at(-1)).toEqual({ type: "REBOT_CHECKIN", open: false });

    // Quiet about YouTube for 25 minutes, then asked again.
    await advance(1499_000);
    expect(checkins()).toHaveLength(2);
    await advance(182_000);
    expect(checkins()).toHaveLength(3);
    await click("checkin-chat-reply-studying");
    await flush();
    expect(checkins().at(-1)).toMatchObject({ action: "studying", host: "youtube.com", study_confirmations_for_host: 2 });
    expect(chatTexts().at(-1)).toMatch(/want me to add it to your allowlist/);
    expect(openReplies()).toEqual(["Yes, allowlist it", "Just this once"]);

    await click("checkin-chat-reply-allowlist_yes");
    await flush();
    expect(checkins().at(-1)).toMatchObject({ action: "allowlist_yes", host: "youtube.com" });
    expect(chatTexts().at(-1)).toBe("Got it! I'll treat youtube.com as a study site for you.");
    // From now on YouTube is a study site: no more check-ins about it.
    await stayOn("localhost", 10);
    await stayOn("youtube.com", 3600);
    expect(checkins()).toHaveLength(5);
    // And the lists show it.
    await click("site-lists-toggle");
    await flush();
    expect(sitesOn("allowlist")).toContain("youtube.com");
  });

  it("\"Just this once\" isn't asked again this visit, and an unanswered offer lapses", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 23, 9, 0) });
    await turnOnWithConsent();
    /** Stay on YouTube until REBOT asks again (her 25-minute quiet for it ends), then say "Studying". */
    async function studyingOnYouTube(seconds = 1500 + 182) {
      await stayOn("youtube.com", seconds);
      await click("checkin-chat-reply-studying");
      await flush();
    }
    await stayOn("youtube.com", 181);
    await click("checkin-chat-reply-studying");
    await flush();
    await studyingOnYouTube();
    expect(openReplies()).toEqual(["Yes, allowlist it", "Just this once"]);
    // Nobody answers: the offer lapses like any question (and the extension's badge clears).
    await advance(301_000);
    expect(openReplies()).toEqual([]);
    expect(extension.openPorts()[0].received.at(-1)).toEqual({ type: "REBOT_CHECKIN", open: false });

    await studyingOnYouTube(1500 + 182 - 301);
    expect(openReplies()).toEqual(["Yes, allowlist it", "Just this once"]);
    await click("checkin-chat-reply-allowlist_no");
    await flush();
    await studyingOnYouTube(); // "Studying" again: no offer this time
    expect(checkins().at(-1)).toMatchObject({ action: "studying", host: "youtube.com" });
    expect(checkins().at(-1)).not.toHaveProperty("study_confirmations_for_host");
    expect(openReplies()).toEqual([]);
    expect(server.lists.allowlist).not.toContain("youtube.com");
  });

  it("turning Screen Watch off while REBOT asks closes her question, and Focus-wide quiet doesn't follow", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 23, 9, 0) });
    await turnOnWithConsent();
    await stayOn("youtube.com", 181);
    expect(openReplies()).toEqual(["Studying", "Just a break", "Not now", "That's not right"]);
    await click("screen-watch-off");
    await flush();
    expect(openReplies()).toEqual([]);
    // On again soon after: REBOT can ask after the usual 3 minutes (no 12-minute quiet from the old question).
    await click("screen-watch-on");
    await flush();
    const before = checkins().length;
    await stayOn("youtube.com", 181);
    expect(checkins().slice(before)).toEqual([expect.objectContaining({ signal: "site_check", host: "youtube.com" })]);
  });

  it("a question still loading when a break starts is dropped, and doesn't count as drifting", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 23, 9, 0) });
    await turnOnWithConsent();
    await stayOn("youtube.com", 181);
    await click("checkin-chat-reply-just_a_break");
    await flush();
    await act(async () => lock.setStudyBreakActive(true));
    await advance(5 * 60_000);
    await act(async () => lock.setStudyBreakActive(false));
    await flush();
    // Drifting after the break, but the backend is slow and a game starts meanwhile.
    let release!: () => void;
    checkinGate = new Promise((resolve) => (release = resolve));
    await stayOn("youtube.com", 10 * 60); // asked once the 12-minute cooldown ends (still loading)
    expect(checkins().at(-1)).toMatchObject({ signal: "site_check" });
    await act(async () => lock.setGameActive(true));
    checkinGate = null;
    await act(async () => release());
    await flush();
    expect(openReplies()).toEqual([]); // never shown
    await act(async () => lock.setGameActive(false));
    await flush();
    // Studying for a while (no drift), then another break and YouTube after it: that is the
    // first drift REBOT actually asked about, so a plain question, not an escalation.
    await stayOn("localhost", 25 * 60);
    await stayOn("youtube.com", 181);
    expect(openReplies()).toEqual(["Studying", "Just a break", "Not now", "That's not right"]);
    await click("checkin-chat-reply-just_a_break");
    await flush();
    await act(async () => lock.setStudyBreakActive(true));
    await advance(5 * 60_000);
    await act(async () => lock.setStudyBreakActive(false));
    await flush();
    await stayOn("youtube.com", 10 * 60);
    const asked = checkins().filter((b) => !b.action && b.signal !== "welcome_back");
    expect(asked.map((b) => b.signal)).toEqual(["site_check", "site_check", "site_check", "site_check"]);
    expect(openReplies()).toEqual(["Studying", "Just a break", "Not now", "That's not right"]);
  });

  it("\"Just a break\" starts a 5-minute Break window and welcomes them back after it", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 23, 9, 0) });
    await turnOnWithConsent();
    await stayOn("youtube.com", 181);
    await click("checkin-chat-reply-just_a_break");
    await flush();
    expect(lock.breakRequest).toMatchObject({ minutes: 5 });
    await act(async () => lock.setStudyBreakActive(true));
    await act(async () => lock.setStudyBreakActive(false));
    await flush();
    expect(checkins().at(-1)).toMatchObject({ signal: "welcome_back" });
    expect(chatTexts()).toContain("Welcome back! Ready to jump in?");
  });

  it("escalates gently when the student drifts again after breaks: plain question, then encouragement, then a game", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 23, 9, 0) });
    await turnOnWithConsent();
    async function takeBreak(reply: string) {
      await click(`checkin-chat-reply-${reply}`);
      await flush();
      await act(async () => lock.setStudyBreakActive(true));
      await advance(5 * 60_000);
      await act(async () => lock.setStudyBreakActive(false));
      await flush();
    }
    await stayOn("youtube.com", 181); // no break before: a normal check-in
    await takeBreak("just_a_break");
    // Drifting after the break: asked once the 12-minute cooldown is over (within 8 minutes here,
    // before the open check-in would expire).
    await stayOn("youtube.com", 8 * 60);
    await takeBreak("just_a_break");
    await stayOn("youtube.com", 8 * 60);
    expect(openReplies()).toEqual(["Play a game", "Short rest", "I'm fine"]);
    await takeBreak("short_rest");
    await stayOn("youtube.com", 8 * 60);

    const asked = checkins().filter((b) => !b.action && b.signal !== "welcome_back");
    expect(asked.map((b) => [b.signal, b.drift_count ?? null])).toEqual([
      ["site_check", null],
      ["site_check", null],
      ["drift_escalate", 1],
      ["drift_escalate", 2],
    ]);
    expect(chatTexts()).toContain("Drift step 1.");
    expect(chatTexts().at(-1)).toBe("Drift step 2.");
  });

  it("uses REBOT's offline lines and buttons when the backend is down", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 23, 9, 0) });
    await turnOnWithConsent();
    backendDown = true;
    await stayOn("youtube.com", 181);
    await advance(9000);
    expect(chatTexts()).toContain("I see you're on youtube.com. Is this for studying, or a little break?");
    expect(openReplies()).toEqual(["Studying", "Just a break", "Not now", "That's not right"]);
  });
});

describe("Page Visibility fallback end to end", () => {
  it("asks gently after 3 minutes away from the REBOT tab, with no hostname, and welcomes them back", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 23, 9, 0) });
    extension.installed = false;
    await turnOnWithConsent();
    page.set("hidden");
    await advance(30_000);
    page.set("visible"); // a quick switch: nothing
    await advance(60_000);
    expect(checkins()).toEqual([]);

    page.set("hidden");
    await advance(181_000);
    expect(checkins()).toEqual([expect.objectContaining({ signal: "tab_left", duration_sec: 180 })]);
    expect(checkins()[0]).not.toHaveProperty("host");
    expect(chatTexts()).toContain("Looks like you stepped away from this tab, all good?");

    page.set("visible");
    await advance(6_000);
    expect(checkins().at(-1)).toMatchObject({ signal: "welcome_back" });
    expect(chatTexts().at(-1)).toBe("Welcome back! Ready to jump in?");
    expect(openReplies()).toEqual([]);
  });

  it("falls back when the extension goes away, and moves back to it when it reconnects", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 23, 9, 0) });
    await turnOnWithConsent();
    expect(card().dataset.mode).toBe("extension");
    extension.installed = false;
    await act(async () => extension.openPorts()[0].drop());
    expect(card().dataset.mode).toBe("visibility_fallback");
    expect(byTestId("screen-watch-indicator")?.textContent).toContain("Tab only");

    page.set("hidden");
    await advance(181_000);
    expect(checkins().map((b) => b.signal)).toEqual(["tab_left"]);

    extension.installed = true;
    extension.active = "khanacademy.org";
    await advance(30_000); // it tries again
    expect(card().dataset.mode).toBe("extension");
    expect(runtime.connect.mock.calls.length).toBeGreaterThanOrEqual(3);
  });
});

describe("Site lists", () => {
  it("loads the lists, adds and removes sites (saved at once) and resets to the defaults", async () => {
    render(<Harness />);
    await flush();
    await click("site-lists-toggle");
    await flush();
    expect(sitesOn("allowlist")).toContain("khanacademy.org");
    expect(sitesOn("blocklist")).toContain("reddit.com");

    await submit("blocklist", "YouTube.com");
    expect(server.lists.blocklist).toContain("youtube.com");
    expect((byTestId("site-input-blocklist") as HTMLInputElement).value).toBe("");

    await click("site-remove-blocklist-reddit.com");
    await flush();
    expect(server.lists.blocklist).not.toContain("reddit.com");

    // A site moved to the other list leaves the first one.
    await submit("allowlist", "youtube.com");
    expect(server.lists.allowlist).toContain("youtube.com");
    expect(server.lists.blocklist).not.toContain("youtube.com");

    await click("site-lists-reset");
    await flush();
    expect(server.lists).toEqual(defaultSiteLists());
    expect(sitesOn("allowlist")).not.toContain("youtube.com");
  });

  it("refuses a full link (offering just its site name) and anything that isn't a hostname, without saving", async () => {
    render(<Harness />);
    await flush();
    await click("site-lists-toggle");
    await flush();
    const puts = () => requests("/v1/focus/awareness/settings").filter((r) => r.method === "PUT");

    await submit("blocklist", "https://www.youtube.com/watch?v=abc");
    expect(byTestId("site-problem-blocklist")?.textContent).toMatch(/Did you mean youtube\.com\?/);
    expect(byTestId("site-input-blocklist")?.getAttribute("aria-invalid")).toBe("true");
    await submit("blocklist", "*.tiktok.com");
    expect(byTestId("site-problem-blocklist")?.textContent).toMatch(/Just the site name/);
    await submit("blocklist", "reddit.com");
    expect(byTestId("site-problem-blocklist")?.textContent).toMatch(/already on this list/);
    expect(puts()).toEqual([]);
  });

  it("says so when it can't save, and keeps the lists as they were", async () => {
    render(<Harness />);
    await flush();
    await click("site-lists-toggle");
    await flush();
    backendDown = true;
    await submit("blocklist", "youtube.com");
    expect(byTestId("site-lists-error")?.textContent).toMatch(/Couldn't save your site lists/);
    expect(sitesOn("blocklist")).not.toContain("youtube.com");
    expect((byTestId("site-input-blocklist") as HTMLInputElement).value).toBe("youtube.com");
  });

  it("works offline from the last saved copy", async () => {
    backendDown = true;
    render(<Harness />);
    await flush();
    await click("site-lists-toggle");
    await flush();
    expect(sitesOn("blocklist")).toContain("reddit.com");
  });
});

describe("privacy: what leaves the page", () => {
  it("sends only small text, with bare hostnames: never URLs, paths, titles or screenshots", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 23, 9, 0) });
    await turnOnWithConsent();
    await stayOn("youtube.com", 181);
    await click("checkin-chat-reply-studying");
    await flush();
    extension.installed = false;
    await click("screen-watch-off");
    for (const [, init] of fetchSpy.mock.calls) {
      const text = String(init?.body ?? "");
      expect(text.length).toBeLessThan(600);
      expect(text).not.toMatch(/https?:|\/watch|title|image|frame|screenshot|data:/i);
    }
    // Every signal the engine got from the screen is text: a kind, on/off, a time, a hostname.
    for (const event of screenSignals) {
      expect(Object.keys(event).sort()).toEqual(
        event.hostname ? ["active", "hostname", "signal", "source", "timestamp"] : ["active", "signal", "source", "timestamp"],
      );
    }
  });
});
