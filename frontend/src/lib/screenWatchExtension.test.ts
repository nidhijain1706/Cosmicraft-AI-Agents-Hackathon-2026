/**
 * The REBOT Screen Watch extension (extensions/rebot-screen-watch/, #62):
 * an audit of what its manifest may ask for, and its service worker run
 * against a fake `chrome` to check it sends hostnames only.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";

import { describe, expect, it } from "vitest";

import { DEFAULT_REBOT_EXTENSION_ID } from "@/lib/screenWatcher";

// Tests run from frontend/ (npm test, make check).
const dir = resolve(process.cwd(), "../extensions/rebot-screen-watch") + "/";
const manifest = JSON.parse(readFileSync(`${dir}manifest.json`, "utf8")) as Record<string, unknown>;
const workerSource = readFileSync(`${dir}background.js`, "utf8");

describe("REBOT Screen Watch manifest: minimum permissions", () => {
  it("is Manifest V3 with only the tabs permission", () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toEqual(["tabs"]);
  });

  it("asks for no host access, content scripts, history, cookies, network or capture", () => {
    for (const key of ["host_permissions", "optional_permissions", "optional_host_permissions", "content_scripts", "web_accessible_resources", "devtools_page", "chrome_url_overrides"]) {
      expect(manifest).not.toHaveProperty(key);
    }
    const text = JSON.stringify(manifest);
    for (const banned of ["<all_urls>", "*://*/*", "scripting", "webRequest", "declarativeNetRequest", "history", "cookies", "bookmarks", "storage", "tabCapture", "desktopCapture", "pageCapture", "debugger", "downloads", "notifications"]) {
      expect(text).not.toContain(`"${banned}"`);
    }
  });

  it("lets only REBOT on this computer connect (localhost), never every site", () => {
    expect(manifest.externally_connectable).toEqual({
      matches: ["http://localhost:3000/*", "http://127.0.0.1:3000/*", "http://localhost:3010/*", "http://127.0.0.1:3010/*"],
    });
  });

  it("runs one service worker, with a button and no popup page", () => {
    expect(manifest.background).toEqual({ service_worker: "background.js" });
    expect(manifest.action).toEqual({ default_title: expect.any(String) });
  });

  it("has the public key whose ID the app connects to", () => {
    const der = Buffer.from(String(manifest.key), "base64");
    const hex = createHash("sha256").update(der).digest("hex").slice(0, 32);
    const id = [...hex].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");
    expect(id).toBe(DEFAULT_REBOT_EXTENSION_ID);
  });

  it("never touches titles, page content, storage or the network in its code", () => {
    for (const banned of [".title", "fetch(", "XMLHttpRequest", "WebSocket", "chrome.storage", "chrome.scripting", "captureVisibleTab", "importScripts", "eval("]) {
      expect(workerSource).not.toContain(banned);
    }
  });
});

// ---------------------------------------------------------------------------
// The service worker, against a fake chrome.
// ---------------------------------------------------------------------------

type Listener = (...args: unknown[]) => unknown;
const event = () => {
  const listeners: Listener[] = [];
  return { addListener: (l: Listener) => void listeners.push(l), fire: (...args: unknown[]) => listeners.map((l) => l(...args)) };
};

interface FakeTab {
  id: number;
  windowId: number;
  url: string;
  title: string;
  active: boolean;
}

function loadWorker() {
  const tabs: FakeTab[] = [
    { id: 1, windowId: 10, url: "http://localhost:3000/app/focus", title: "REBOT", active: true },
    { id: 2, windowId: 10, url: "https://www.youtube.com/watch?v=secret&t=42#frag", title: "Secret video title", active: false },
  ];
  let focusedWindow: number | null = 10;
  const badge: { text?: string } = {};
  const updates: unknown[] = [];
  const chrome = {
    runtime: { onConnectExternal: event() },
    tabs: {
      onActivated: event(),
      onUpdated: event(),
      query: async ({ windowId }: { windowId: number }) => tabs.filter((t) => t.active && t.windowId === windowId),
      update: async (id: number, props: unknown) => void updates.push(["tab", id, props]),
    },
    windows: {
      onFocusChanged: event(),
      getLastFocused: async () => ({ id: 10, focused: focusedWindow === 10 }),
      update: async (id: number, props: unknown) => void updates.push(["window", id, props]),
    },
    action: {
      onClicked: event(),
      setBadgeText: async ({ text }: { text: string }) => void (badge.text = text),
      setBadgeBackgroundColor: async () => {},
    },
  };
  vm.runInNewContext(workerSource, { chrome, URL, Date, Promise, console });

  const connect = (origin = "http://localhost:3000", tab: { id: number; windowId: number } | null = { id: 1, windowId: 10 }) => {
    const sent: unknown[] = [];
    const onMessage = event();
    const onDisconnect = event();
    const port = {
      sender: { origin, tab: tab ?? undefined },
      disconnected: false,
      postMessage: (m: unknown) => void sent.push(JSON.parse(JSON.stringify(m))),
      disconnect: () => void (port.disconnected = true),
      onMessage,
      onDisconnect,
    };
    chrome.runtime.onConnectExternal.fire(port);
    return { port, sent, send: (m: unknown) => onMessage.fire(m), close: () => onDisconnect.fire() };
  };
  const activate = (id: number) => {
    for (const tab of tabs) tab.active = tab.id === id;
    chrome.tabs.onActivated.fire({ tabId: id, windowId: 10 });
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { chrome, tabs, connect, activate, settle, badge, updates, setFocus: (w: number | null) => (focusedWindow = w) };
}

describe("REBOT Screen Watch worker: hostnames only", () => {
  it("tells a connecting REBOT tab the active tab's hostname", async () => {
    const w = loadWorker();
    const rebot = w.connect();
    await w.settle();
    expect(rebot.sent).toEqual([{ type: "REBOT_ACTIVE_HOST", hostname: "localhost", timestamp: expect.any(Number) }]);
  });

  it("sends only the hostname of a new active tab: no path, query, fragment or title", async () => {
    const w = loadWorker();
    const rebot = w.connect();
    await w.settle();
    w.activate(2);
    await w.settle();
    expect(rebot.sent.at(-1)).toEqual({ type: "REBOT_ACTIVE_HOST", hostname: "www.youtube.com", timestamp: expect.any(Number) });
    const everything = JSON.stringify(rebot.sent);
    for (const secret of ["watch", "secret", "t=42", "frag", "Secret video title", "https"]) expect(everything).not.toContain(secret);
    expect(Object.keys(rebot.sent.at(-1) as object).sort()).toEqual(["hostname", "timestamp", "type"]);
  });

  it("follows the active tab's navigation, sending only when the hostname changes", async () => {
    const w = loadWorker();
    const rebot = w.connect();
    await w.settle();
    w.activate(2);
    await w.settle();
    const count = rebot.sent.length;
    w.tabs[1].url = "https://www.youtube.com/watch?v=other";
    w.chrome.tabs.onUpdated.fire(2, { url: w.tabs[1].url }, w.tabs[1]);
    await w.settle();
    expect(rebot.sent).toHaveLength(count); // same site, nothing sent
    w.tabs[1].url = "https://www.reddit.com/r/all";
    w.chrome.tabs.onUpdated.fire(2, { url: w.tabs[1].url }, w.tabs[1]);
    w.chrome.tabs.onUpdated.fire(2, { title: "ignored" }, w.tabs[1]); // not a URL change
    await w.settle();
    expect(rebot.sent.slice(count).map((m) => (m as { hostname: string }).hostname)).toEqual(["www.reddit.com"]);
  });

  it.each(["chrome://newtab/", "file:///Users/me/notes.pdf", "chrome-extension://abc/page.html", "about:blank", ""])(
    "sends null for %j (not a website)",
    async (url) => {
      const w = loadWorker();
      const rebot = w.connect();
      await w.settle();
      w.tabs[1].url = url;
      w.activate(2);
      await w.settle();
      expect((rebot.sent.at(-1) as { hostname: unknown }).hostname).toBeNull();
    },
  );

  it("sends null while no browser window is in front", async () => {
    const w = loadWorker();
    const rebot = w.connect();
    await w.settle();
    w.activate(2);
    await w.settle();
    w.setFocus(null);
    w.chrome.windows.onFocusChanged.fire(-1);
    await w.settle();
    expect((rebot.sent.at(-1) as { hostname: unknown }).hostname).toBeNull();
  });

  it("sends nothing when no REBOT tab is connected, and refuses other pages", async () => {
    const w = loadWorker();
    const stranger = w.connect("https://evil.example");
    const noTab = w.connect("http://localhost:3000", null);
    await w.settle();
    expect(stranger.port.disconnected).toBe(true);
    expect(noTab.port.disconnected).toBe(true);
    w.activate(2);
    await w.settle();
    expect(stranger.sent).toEqual([]);
    expect(noTab.sent).toEqual([]);
  });

  it("refuses REBOT look-alikes on other localhost ports (another local app can't listen in)", async () => {
    const w = loadWorker();
    const others = ["http://localhost:5173", "http://127.0.0.1:8080", "http://localhost", "https://localhost:3000", "http://localhost:3011", "http://localhost:30100"].map(
      (origin) => w.connect(origin),
    );
    await w.settle();
    for (const other of others) {
      expect(other.port.disconnected).toBe(true);
      expect(other.sent).toEqual([]);
    }
    expect(w.connect("http://127.0.0.1:3000").port.disconnected).toBe(false);
    expect(w.connect("http://localhost:3010").port.disconnected).toBe(false);
  });

  it("after a reconnect, still says when the student comes back to REBOT (per-connection memory)", async () => {
    const w = loadWorker();
    const first = w.connect();
    await w.settle(); // first hears "localhost"
    w.activate(2);
    await w.settle();
    w.activate(1); // a quick look elsewhere and back: the worker last broadcast "localhost"
    await w.settle();
    first.close(); // Screen Watch pauses for a break...
    w.activate(2); // ...the student browses youtube during it...
    await w.settle();
    const second = w.connect(); // ...the break ends while they are still there
    await w.settle();
    w.activate(1); // and they come back to REBOT
    await w.settle();
    expect(second.sent.map((m) => (m as { hostname: string }).hostname)).toEqual(["www.youtube.com", "localhost"]);
  });

  it("stops sending to a REBOT tab that disconnected", async () => {
    const w = loadWorker();
    const rebot = w.connect();
    await w.settle();
    rebot.close();
    w.activate(2);
    await w.settle();
    expect(rebot.sent).toHaveLength(1);
  });

  it("shows a badge while REBOT asks, and its button brings the REBOT tab to the front", async () => {
    const w = loadWorker();
    const rebot = w.connect();
    await w.settle();
    rebot.send({ type: "REBOT_PING" });
    expect(w.badge.text ?? "").toBe("");
    rebot.send({ type: "REBOT_CHECKIN", open: true });
    expect(w.badge.text).toBe("!");
    w.chrome.action.onClicked.fire({});
    expect(w.updates).toEqual([
      ["tab", 1, { active: true }],
      ["window", 10, { focused: true }],
    ]);
    rebot.send({ type: "REBOT_CHECKIN", open: false });
    expect(w.badge.text).toBe("");
    rebot.send({ type: "REBOT_CHECKIN", open: true });
    rebot.close();
    expect(w.badge.text).toBe("");
  });
});
