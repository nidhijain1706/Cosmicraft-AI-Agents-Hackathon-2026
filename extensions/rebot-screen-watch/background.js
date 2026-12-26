// REBOT Screen Watch (hostname only): the whole extension.
//
// When an open REBOT tab connects (it does so only after the student turns on
// Screen Watch), this worker tells that tab the active tab's hostname, such
// as "youtube.com", every time it changes. That is all it ever sends:
//
//   { type: "REBOT_ACTIVE_HOST", hostname: "youtube.com" | null, timestamp }
//
// - The hostname is cut out of the tab's URL here, at once; the path, query,
//   fragment, port and the tab's title are never read, kept or sent.
// - Pages that aren't websites (chrome://, file://, the new-tab page) and
//   moments when no browser window is in front send `null`.
// - Nothing is stored (no storage permission), nothing goes to any server,
//   and with no REBOT tab connected nothing is sent at all.
//
// While REBOT asks a check-in, the toolbar button shows a "!" badge; clicking
// the button brings the REBOT tab to the front.

"use strict";

/**
 * Pages that may connect: REBOT on this computer, on its usual port 3000 or the preview port
 * 3010 only, so another
 * local app or dev server can't listen in. (Chrome enforces the same through
 * externally_connectable; keep the two in step if REBOT runs elsewhere.)
 */
const ALLOWED_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1):(3000|3010)$/;

/** Connected REBOT tabs: port -> { tabId, windowId, asking, last }; `last` = hostname last sent. */
const rebotPorts = new Map();

/** The hostname of a web page's URL, or null for anything that isn't http(s). */
function hostnameOf(url) {
  if (typeof url !== "string" || url === "") return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/** The active tab's hostname in the browser window that is in front, or null. */
async function currentHostname() {
  try {
    const win = await chrome.windows.getLastFocused({ populate: false });
    if (!win || !win.focused) return null;
    const [tab] = await chrome.tabs.query({ active: true, windowId: win.id });
    return hostnameOf(tab && tab.url);
  } catch {
    return null;
  }
}

/** Tell one REBOT tab the hostname, unless it was the last thing that tab heard. */
function send(port, hostname) {
  const info = rebotPorts.get(port);
  if (!info || info.last === hostname) return;
  try {
    port.postMessage({ type: "REBOT_ACTIVE_HOST", hostname, timestamp: Date.now() });
    info.last = hostname;
  } catch {
    rebotPorts.delete(port); // The tab went away.
  }
}

async function broadcast() {
  if (rebotPorts.size === 0) return;
  const hostname = await currentHostname();
  for (const port of rebotPorts.keys()) send(port, hostname);
}

function refreshBadge() {
  const asking = [...rebotPorts.values()].some((info) => info.asking);
  chrome.action.setBadgeText({ text: asking ? "!" : "" }).catch(() => {});
  if (asking) chrome.action.setBadgeBackgroundColor({ color: "#F4B400" }).catch(() => {});
}

chrome.runtime.onConnectExternal.addListener((port) => {
  const sender = port.sender || {};
  if (!ALLOWED_ORIGIN.test(sender.origin || "") || !sender.tab) {
    port.disconnect();
    return;
  }
  rebotPorts.set(port, { tabId: sender.tab.id, windowId: sender.tab.windowId, asking: false, last: undefined });

  port.onMessage.addListener((message) => {
    // REBOT_PING only keeps this worker awake while REBOT listens.
    if (message && message.type === "REBOT_CHECKIN") {
      const info = rebotPorts.get(port);
      if (info) info.asking = message.open === true;
      refreshBadge();
    }
  });
  port.onDisconnect.addListener(() => {
    rebotPorts.delete(port);
    refreshBadge();
  });

  // Tell the new tab where things stand now.
  currentHostname().then((hostname) => send(port, hostname));
});

chrome.tabs.onActivated.addListener(() => void broadcast());
chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  // Only a URL change of the active tab can change the hostname.
  if (changeInfo.url !== undefined && tab.active) void broadcast();
});
chrome.windows.onFocusChanged.addListener(() => void broadcast());

// The toolbar button: back to REBOT (the one that is asking, if any).
chrome.action.onClicked.addListener(() => {
  const infos = [...rebotPorts.values()];
  const target = infos.find((info) => info.asking) || infos[0];
  if (!target) return;
  chrome.tabs.update(target.tabId, { active: true }).catch(() => {});
  chrome.windows.update(target.windowId, { focused: true }).catch(() => {});
});
