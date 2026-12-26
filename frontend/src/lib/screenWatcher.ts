/**
 * Screen Awareness (#62): what the student has on screen, as tiny text
 * signals for the check-in engine. Two modes behind one interface:
 *
 * - **extension**: the optional REBOT Screen Watch extension
 *   (extensions/rebot-screen-watch/) tells this page the active tab's
 *   hostname, nothing else. Study sites (the allowlist, and REBOT itself) are
 *   fine; a blocklisted or unknown site turns `site` on with its hostname.
 * - **visibility_fallback**: no extension. The Page Visibility API says only
 *   whether the REBOT tab is hidden: `tab_left` is on while it is.
 *
 * The watcher starts in the fallback and moves to the extension as soon as
 * it answers; if the extension goes away (disabled, its worker restarted), it
 * falls back and quietly tries again. Quick tab switches don't matter here:
 * the engine only asks once a signal has held for its whole window.
 */

import { backgroundInterval } from "@/lib/backgroundInterval";
import type { AwarenessSignalEvent } from "@/lib/checkInEngine";
import { normalizeHostname, type SiteCategory } from "@/lib/siteLists";

export type ScreenWatchMode = "extension" | "visibility_fallback";

/**
 * The extension's ID. The extension's manifest carries a fixed public key, so
 * every "Load unpacked" copy has this ID; set NEXT_PUBLIC_REBOT_EXTENSION_ID
 * for a build signed with another key.
 */
export const DEFAULT_REBOT_EXTENSION_ID = "fnfhphkdjjajdbebnlpoacnjfdpogfdc";

export function rebotExtensionId(configured = process.env.NEXT_PUBLIC_REBOT_EXTENSION_ID): string | null {
  const value = configured?.trim();
  if (value === "off") return null; // Visibility fallback only.
  return value && /^[a-p]{32}$/.test(value) ? value : DEFAULT_REBOT_EXTENSION_ID;
}

/** The message the extension sends: the active tab's hostname, or `null` (not a website, or no browser window in front). */
export interface ActiveHostMessage {
  type: "REBOT_ACTIVE_HOST";
  hostname: string | null;
  timestamp: number;
}

/** The part of `chrome.runtime.Port` the watcher uses. */
export interface ExtensionPort {
  postMessage(message: unknown): void;
  disconnect(): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: () => void): void };
}

/** The part of `chrome.runtime` a web page gets when an extension lists it in `externally_connectable`. */
export interface ExtensionRuntime {
  connect(extensionId: string, info?: { name?: string }): ExtensionPort;
}

interface VisibilityDocument {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

export interface ScreenWatcherOptions {
  onSignal: (event: AwarenessSignalEvent) => void;
  /** Study, distraction or ambiguous, from the student's lists. */
  categorize: (hostname: string) => SiteCategory;
  onModeChange?: (mode: ScreenWatchMode) => void;
  extensionId?: string | null;
  /** `chrome.runtime` on the page, if any. Tests pass a fake. */
  runtime?: ExtensionRuntime | null;
  doc?: VisibilityDocument;
  now?: () => number;
  /** Keeps the extension's service worker awake while REBOT listens. */
  heartbeatMs?: number;
  /** A repeating timer (default: one that keeps time in a hidden tab). Returns a stop function. */
  interval?: (callback: () => void, ms: number) => () => void;
  /** After the extension goes away, try again this often. */
  retryMs?: number;
}

export interface ScreenWatcher {
  readonly running: boolean;
  readonly mode: ScreenWatchMode;
  start(): void;
  stop(): void;
  /** The lists changed: sort the current site again. */
  recategorize(): void;
  /** Let the extension show a badge while REBOT is asking something. */
  notifyCheckIn(open: boolean): void;
}

function pageRuntime(): ExtensionRuntime | null {
  const chrome = (globalThis as { chrome?: { runtime?: Partial<ExtensionRuntime> } }).chrome;
  return typeof chrome?.runtime?.connect === "function" ? (chrome.runtime as ExtensionRuntime) : null;
}

function isActiveHostMessage(message: unknown): message is ActiveHostMessage {
  if (message === null || typeof message !== "object") return false;
  const m = message as Record<string, unknown>;
  return m.type === "REBOT_ACTIVE_HOST" && (m.hostname === null || typeof m.hostname === "string");
}

export function createScreenWatcher(options: ScreenWatcherOptions): ScreenWatcher {
  const {
    onSignal,
    categorize,
    onModeChange,
    extensionId = rebotExtensionId(),
    heartbeatMs = 20_000,
    retryMs = 30_000,
    interval = backgroundInterval,
  } = options;
  const now = options.now ?? (() => Date.now());
  const doc: VisibilityDocument | null = options.doc ?? (typeof document === "undefined" ? null : document);

  let running = false;
  let mode: ScreenWatchMode = "visibility_fallback";
  let port: ExtensionPort | null = null;
  let stopHeartbeat: (() => void) | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  /** The extension's last hostname (in extension mode). */
  let host: string | null = null;
  let siteOn = false;
  let tabLeftOn = false;
  let checkInOpen = false;

  const emit = (signal: "site" | "tab_left", active: boolean, hostname?: string) =>
    onSignal({ source: "screen", signal, active, timestamp: now(), ...(hostname ? { hostname } : {}) });

  function setSite(next: string | null) {
    // Only a distracting or unknown site counts; study sites and non-websites don't.
    const counted = next !== null && categorize(next) !== "study" ? next : null;
    if (counted) {
      siteOn = true;
      emit("site", true, counted);
    } else if (siteOn) {
      siteOn = false;
      emit("site", false);
    }
  }

  function setTabLeft(active: boolean) {
    if (active === tabLeftOn) return;
    tabLeftOn = active;
    emit("tab_left", active);
  }

  const onVisibility = () => {
    if (running && mode === "visibility_fallback" && doc) setTabLeft(doc.visibilityState === "hidden");
  };

  function setMode(next: ScreenWatchMode) {
    if (next === mode) return;
    mode = next;
    if (next === "extension") {
      setTabLeft(false);
    } else {
      host = null;
      setSite(null);
      onVisibility();
    }
    onModeChange?.(next);
  }

  function clearTimers() {
    stopHeartbeat?.();
    if (retry) clearTimeout(retry);
    stopHeartbeat = null;
    retry = null;
  }

  function connect() {
    retry = null;
    const runtime = options.runtime === undefined ? pageRuntime() : options.runtime;
    if (!running || !runtime || !extensionId) return;
    let opened: ExtensionPort;
    try {
      opened = runtime.connect(extensionId, { name: "rebot-screen-watch" });
    } catch {
      scheduleRetry();
      return;
    }
    port = opened;
    opened.onMessage.addListener((message) => {
      if (port !== opened || !running || !isActiveHostMessage(message)) return;
      // Hostnames only: anything that isn't a bare hostname is treated as "not a website".
      host = normalizeHostname(message.hostname);
      setMode("extension");
      setSite(host);
    });
    opened.onDisconnect.addListener(() => {
      if (port !== opened) return;
      port = null;
      stopHeartbeat?.();
      stopHeartbeat = null;
      if (!running) return;
      setMode("visibility_fallback");
      scheduleRetry();
    });
    stopHeartbeat = interval(() => {
      try {
        port?.postMessage({ type: "REBOT_PING" });
      } catch {
        // A closed port reports itself through onDisconnect.
      }
    }, heartbeatMs);
    if (checkInOpen) notifyCheckIn(true);
  }

  function scheduleRetry() {
    if (running && !retry) retry = setTimeout(connect, retryMs);
  }

  function notifyCheckIn(open: boolean) {
    checkInOpen = open;
    try {
      port?.postMessage({ type: "REBOT_CHECKIN", open });
    } catch {
      // Not connected: nothing to show.
    }
  }

  return {
    get running() {
      return running;
    },
    get mode() {
      return mode;
    },
    start() {
      if (running) return;
      running = true;
      mode = "visibility_fallback";
      onModeChange?.(mode);
      doc?.addEventListener("visibilitychange", onVisibility);
      onVisibility();
      connect();
    },
    stop() {
      if (!running) return;
      running = false;
      clearTimers();
      doc?.removeEventListener("visibilitychange", onVisibility);
      const closing = port;
      port = null;
      try {
        closing?.postMessage({ type: "REBOT_CHECKIN", open: false });
        closing?.disconnect();
      } catch {
        // Already gone.
      }
      host = null;
      siteOn = false;
      tabLeftOn = false;
      mode = "visibility_fallback";
    },
    recategorize() {
      if (running && mode === "extension") setSite(host);
    },
    notifyCheckIn,
  };
}
