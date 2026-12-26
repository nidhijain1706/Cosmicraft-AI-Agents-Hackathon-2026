import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AwarenessSignalEvent } from "@/lib/checkInEngine";
import {
  createScreenWatcher,
  DEFAULT_REBOT_EXTENSION_ID,
  rebotExtensionId,
  type ExtensionPort,
  type ExtensionRuntime,
} from "@/lib/screenWatcher";
import { categorizeHost, defaultSiteLists, type SiteLists } from "@/lib/siteLists";

/** A fake extension: `connect()` hands out ports the test drives. */
function fakeRuntime(options: { refuse?: boolean } = {}) {
  const ports: (ExtensionPort & {
    sent: unknown[];
    closed: boolean;
    send(message: unknown): void;
    drop(): void;
  })[] = [];
  const runtime: ExtensionRuntime & { connect: ReturnType<typeof vi.fn> } = {
    connect: vi.fn((id: string) => {
      if (options.refuse) throw new Error(`no extension ${id}`);
      const messageListeners: ((message: unknown) => void)[] = [];
      const disconnectListeners: (() => void)[] = [];
      const port = {
        sent: [] as unknown[],
        closed: false,
        postMessage(message: unknown) {
          if (port.closed) throw new Error("closed");
          port.sent.push(message);
        },
        disconnect() {
          port.closed = true;
        },
        onMessage: { addListener: (listener: (message: unknown) => void) => void messageListeners.push(listener) },
        onDisconnect: { addListener: (listener: () => void) => void disconnectListeners.push(listener) },
        send(message: unknown) {
          messageListeners.forEach((listener) => listener(message));
        },
        drop() {
          port.closed = true;
          disconnectListeners.forEach((listener) => listener());
        },
      };
      ports.push(port);
      return port;
    }),
  };
  return { runtime, ports };
}

function fakeDocument() {
  let state: DocumentVisibilityState = "visible";
  const listeners = new Set<() => void>();
  return {
    get visibilityState() {
      return state;
    },
    addEventListener: (_type: "visibilitychange", listener: () => void) => void listeners.add(listener),
    removeEventListener: (_type: "visibilitychange", listener: () => void) => void listeners.delete(listener),
    set(next: DocumentVisibilityState) {
      state = next;
      listeners.forEach((listener) => listener());
    },
    listeners,
  };
}

function setup(options: { runtime?: ExtensionRuntime | null; lists?: SiteLists } = {}) {
  const events: AwarenessSignalEvent[] = [];
  const modes: string[] = [];
  let lists = options.lists ?? defaultSiteLists();
  const doc = fakeDocument();
  let clock = 1_000;
  const watcher = createScreenWatcher({
    onSignal: (event) => events.push(event),
    categorize: (host) => categorizeHost(host, lists, "localhost"),
    onModeChange: (mode) => modes.push(mode),
    extensionId: DEFAULT_REBOT_EXTENSION_ID,
    runtime: options.runtime === undefined ? null : options.runtime,
    doc,
    now: () => clock,
    heartbeatMs: 20_000,
    retryMs: 30_000,
  });
  const signals = () => events.map((e) => [e.signal, e.active, e.hostname ?? null]);
  return {
    watcher,
    events,
    signals,
    modes,
    doc,
    setLists: (next: SiteLists) => (lists = next),
    tick: (ms: number) => (clock += ms),
  };
}

const host = (hostname: string | null) => ({ type: "REBOT_ACTIVE_HOST", hostname, timestamp: 123 });

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("screenWatcher: Page Visibility fallback (no extension)", () => {
  it("turns tab_left on while the REBOT tab is hidden, and off when it's back", () => {
    const { watcher, doc, signals, modes } = setup();
    watcher.start();
    expect(watcher.mode).toBe("visibility_fallback");
    expect(modes).toEqual(["visibility_fallback"]);
    doc.set("hidden");
    doc.set("hidden"); // no repeats
    doc.set("visible");
    expect(signals()).toEqual([
      ["tab_left", true, null],
      ["tab_left", false, null],
    ]);
  });

  it("knows a tab that is already hidden when it starts, and sends only text (never a hostname)", () => {
    const { watcher, doc, events } = setup();
    doc.set("hidden");
    watcher.start();
    expect(events).toEqual([{ source: "screen", signal: "tab_left", active: true, timestamp: 1_000 }]);
  });

  it("stops listening when stopped", () => {
    const { watcher, doc, signals } = setup();
    watcher.start();
    watcher.stop();
    expect(doc.listeners.size).toBe(0);
    doc.set("hidden");
    expect(signals()).toEqual([]);
  });
});

describe("screenWatcher: the REBOT Screen Watch extension", () => {
  it("connects to the extension's ID and switches to extension mode when it answers", () => {
    const { runtime, ports } = fakeRuntime();
    const { watcher, modes } = setup({ runtime });
    watcher.start();
    expect(runtime.connect).toHaveBeenCalledWith(DEFAULT_REBOT_EXTENSION_ID, { name: "rebot-screen-watch" });
    expect(watcher.mode).toBe("visibility_fallback"); // until it answers
    ports[0].send(host("localhost"));
    expect(watcher.mode).toBe("extension");
    expect(modes).toEqual(["visibility_fallback", "extension"]);
  });

  it("counts blocklisted and unknown sites with their hostname, never study sites or non-websites", () => {
    const { runtime, ports } = fakeRuntime();
    const { watcher, signals } = setup({ runtime });
    watcher.start();
    const port = ports[0];
    port.send(host("docs.google.com")); // study
    port.send(host("www.reddit.com")); // blocklist (subdomain)
    port.send(host("youtube.com")); // ambiguous: counts too
    port.send(host("khanacademy.org")); // study again
    port.send(host(null)); // a chrome:// page or another app
    port.send(host("youtube.com"));
    port.send(host(null));
    expect(signals()).toEqual([
      ["site", true, "www.reddit.com"],
      ["site", true, "youtube.com"],
      ["site", false, null],
      ["site", true, "youtube.com"],
      ["site", false, null],
    ]);
  });

  it("treats REBOT's own tab as study", () => {
    const { runtime, ports } = fakeRuntime();
    const { watcher, signals } = setup({ runtime, lists: { allowlist: [], blocklist: [] } });
    watcher.start();
    ports[0].send(host("localhost"));
    expect(signals()).toEqual([]);
  });

  it("ignores anything that isn't a bare hostname or isn't its message", () => {
    const { runtime, ports } = fakeRuntime();
    const { watcher, signals } = setup({ runtime });
    watcher.start();
    ports[0].send(host("https://youtube.com/watch?v=1"));
    ports[0].send({ type: "SOMETHING_ELSE", hostname: "youtube.com" });
    ports[0].send({ type: "REBOT_ACTIVE_HOST", hostname: 5 });
    ports[0].send("youtube.com");
    expect(signals()).toEqual([]);
    expect(watcher.mode).toBe("extension"); // the first one was from the extension, just not a website
  });

  it("ignores the tab being hidden in extension mode (the hostname says where they are)", () => {
    const { runtime, ports } = fakeRuntime();
    const { watcher, doc, signals } = setup({ runtime });
    doc.set("hidden");
    watcher.start();
    expect(signals()).toEqual([["tab_left", true, null]]);
    ports[0].send(host("khanacademy.org"));
    doc.set("visible");
    doc.set("hidden");
    expect(signals()).toEqual([
      ["tab_left", true, null],
      ["tab_left", false, null],
    ]);
  });

  it("sorts the current site again when the lists change (e.g. \"Yes, allowlist it\")", () => {
    const { runtime, ports } = fakeRuntime();
    const { watcher, signals, setLists } = setup({ runtime });
    watcher.start();
    ports[0].send(host("youtube.com"));
    setLists({ ...defaultSiteLists(), allowlist: [...defaultSiteLists().allowlist, "youtube.com"] });
    watcher.recategorize();
    expect(signals()).toEqual([
      ["site", true, "youtube.com"],
      ["site", false, null],
    ]);
  });

  it("keeps the extension's worker awake with a ping, and tells it while REBOT is asking", () => {
    const { runtime, ports } = fakeRuntime();
    const { watcher } = setup({ runtime });
    watcher.notifyCheckIn(true); // before connecting: remembered
    watcher.start();
    expect(ports[0].sent).toEqual([{ type: "REBOT_CHECKIN", open: true }]);
    vi.advanceTimersByTime(40_000);
    expect(ports[0].sent.filter((m) => (m as { type: string }).type === "REBOT_PING")).toHaveLength(2);
    watcher.notifyCheckIn(false);
    expect(ports[0].sent.at(-1)).toEqual({ type: "REBOT_CHECKIN", open: false });
  });

  it("falls back to tab visibility when the extension goes away, then reconnects", () => {
    const { runtime, ports } = fakeRuntime();
    const { watcher, doc, signals, modes } = setup({ runtime });
    watcher.start();
    ports[0].send(host("youtube.com"));
    doc.set("hidden");
    ports[0].drop();
    expect(watcher.mode).toBe("visibility_fallback");
    expect(signals()).toEqual([
      ["site", true, "youtube.com"],
      ["site", false, null],
      ["tab_left", true, null],
    ]);
    vi.advanceTimersByTime(30_000);
    expect(runtime.connect).toHaveBeenCalledTimes(2);
    ports[1].send(host("youtube.com"));
    expect(watcher.mode).toBe("extension");
    expect(modes).toEqual(["visibility_fallback", "extension", "visibility_fallback", "extension"]);
    expect(signals().slice(3)).toEqual([
      ["tab_left", false, null],
      ["site", true, "youtube.com"],
    ]);
  });

  it("stays in the fallback when no extension is there (and keeps trying quietly)", () => {
    const { runtime } = fakeRuntime({ refuse: true });
    const { watcher } = setup({ runtime });
    watcher.start();
    expect(watcher.mode).toBe("visibility_fallback");
    vi.advanceTimersByTime(60_000);
    expect(runtime.connect).toHaveBeenCalledTimes(3);
    watcher.stop();
    vi.advanceTimersByTime(60_000);
    expect(runtime.connect).toHaveBeenCalledTimes(3);
  });

  it("disconnects on stop (clearing the badge) and ignores a late message", () => {
    const { runtime, ports } = fakeRuntime();
    const { watcher, signals } = setup({ runtime });
    watcher.start();
    watcher.notifyCheckIn(true);
    watcher.stop();
    expect(ports[0].sent.at(-1)).toEqual({ type: "REBOT_CHECKIN", open: false });
    expect(ports[0].closed).toBe(true);
    ports[0].send(host("youtube.com"));
    expect(signals()).toEqual([]);
    vi.advanceTimersByTime(60_000);
    expect(runtime.connect).toHaveBeenCalledTimes(1);
  });

  it("starts fresh after a stop: connects again and re-reads the site", () => {
    const { runtime, ports } = fakeRuntime();
    const { watcher, signals } = setup({ runtime });
    watcher.start();
    ports[0].send(host("youtube.com"));
    watcher.stop();
    watcher.start();
    ports[1].send(host("youtube.com"));
    expect(signals()).toEqual([
      ["site", true, "youtube.com"],
      ["site", true, "youtube.com"],
    ]);
  });
});

describe("screenWatcher: the extension ID", () => {
  it("uses the ID of the extension's fixed key unless a valid one is configured", () => {
    expect(rebotExtensionId(undefined)).toBe(DEFAULT_REBOT_EXTENSION_ID);
    expect(rebotExtensionId("abcdefghijklmnopabcdefghijklmnop")).toBe("abcdefghijklmnopabcdefghijklmnop");
    expect(rebotExtensionId("not-an-id")).toBe(DEFAULT_REBOT_EXTENSION_ID);
    expect(rebotExtensionId("off")).toBeNull();
  });
});
