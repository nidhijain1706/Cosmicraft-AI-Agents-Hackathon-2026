# REBOT Screen Watch (hostname only)

An optional Chrome extension for REBOT's **Screen Watch** (Focus page). With it, REBOT can tell a
study site from a distraction: it tells your open REBOT tab the **name of the site** in your active
tab, like `youtube.com`. Nothing else.

Without it, Screen Watch still works in **Tab only** mode: REBOT then knows only whether you've left
her tab (the browser's Page Visibility API), not where you went.

The whole extension is two files: [`manifest.json`](./manifest.json) and
[`background.js`](./background.js) (about 100 lines, no dependencies, no build step). Read them
before you install it.

## What it sends, and what it never does

It sends this, and only to a REBOT tab that has connected to it (REBOT connects only while you have
Screen Watch turned on):

```json
{ "type": "REBOT_ACTIVE_HOST", "hostname": "youtube.com", "timestamp": 1766400000000 }
```

- `hostname` is cut out of the active tab's address inside the extension, at once. The path,
  query, `#fragment`, port and the tab's **title are never read, kept or sent**.
- `hostname` is `null` for pages that aren't websites (`chrome://`, `file://`, the new-tab page)
  and while no Chrome window is in front.
- It stores nothing (it has no storage permission), talks to no server, and sends nothing when no
  REBOT tab is connected.
- REBOT's tab sends it only `REBOT_PING` (keeps it awake while REBOT listens) and
  `REBOT_CHECKIN { open }`: while REBOT is asking you something, the toolbar button shows a yellow
  **!**, and clicking the button brings REBOT's tab to the front.

### Permissions

| Manifest entry | Why |
| :--- | :--- |
| `"permissions": ["tabs"]` | The only way to see the active tab's address (to cut the hostname out of it). Chrome describes it as "Read your browsing history", because it *could* read every tab's address and title; this extension reads only the active tab's address and drops all but the hostname. |
| `"externally_connectable": { "matches": ["http://localhost:3000/*", "http://127.0.0.1:3000/*", "http://localhost:3010/*", "http://127.0.0.1:3010/*"] }` | Lets only REBOT running on this computer, on its usual port 3000 or the preview port 3010, connect. No other web page can talk to it, not even another app on another `localhost` port. |
| `"action"` | The toolbar button (badge and "back to REBOT"). Needs no permission. |
| `"key"` | A public key that fixes the extension's ID (`fnfhphkdjjajdbebnlpoacnjfdpogfdc`) for every unpacked copy, so the app knows which extension to connect to. |

It has **no** `host_permissions` (no `<all_urls>`), no content scripts (no access to any page's
content), and no `scripting`, `history`, `cookies`, `storage`, `webRequest`, `tabCapture`,
`desktopCapture` or screenshot access. `frontend/src/lib/screenWatchExtension.test.ts` checks
all of this on every test run.

## Install it (Load unpacked)

1. Open `chrome://extensions` in Chrome (or Edge, Brave or Arc: any Chromium browser,
   version 116 or newer).
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose this folder, `extensions/rebot-screen-watch`.
4. Check the card: it should say **REBOT Screen Watch (hostname only)** with the ID
   `fnfhphkdjjajdbebnlpoacnjfdpogfdc`.
5. Open REBOT (`http://localhost:3000/app/focus`, or reload it if it was open), find the
   **Screen Watch** card and press **Turn on Screen Watch**. The light should read
   **Screen watch on · Extension connected**. If it reads **Tab only**, see below.

To pause it, use **Pause** or **Turn off** on the Screen Watch card; to remove it, click
**Remove** on its card in `chrome://extensions`.

### "Tab only" instead of "Extension connected"?

- REBOT must be opened on `http://localhost:3000` or `http://127.0.0.1:3000` (or the same on port
  `3010`). If you run it on
  another port or address, change `externally_connectable.matches` in `manifest.json` *and*
  `ALLOWED_ORIGIN` in `background.js` to that exact origin, then press the reload button on the
  extension's card. Never use `<all_urls>` or a pattern without a port: any page matching it
  could connect and hear which sites you visit.
- If you loaded a copy with a different `key`, set `NEXT_PUBLIC_REBOT_EXTENSION_ID` (in `.env`)
  to the ID shown on its card and rebuild the frontend.
- REBOT tries to reconnect every 30 seconds, and immediately when you turn Screen Watch off and on.

## Check its privacy yourself

1. Read `background.js`. Search it for `title`, `fetch`, `storage` and `scripting`: none are used.
2. On `chrome://extensions`, click **Details** on its card: the only permission listed is the
   one about your tabs (Chrome words it as reading your browsing history), and it has no site
   access to any page.
3. Click **service worker** on its card (DevTools for the extension), open the **Network** tab
   and browse: there are no requests.
4. In REBOT's tab, open DevTools → **Network**, turn on Screen Watch and stay on a site for
   3 minutes: the only request is `POST /v1/focus/awareness/checkin` to REBOT's backend, with a
   body like `{"signal":"site_check","host":"www.youtube.com","duration_sec":180,...}`. No path,
   query, title or screenshot.
5. Run the automated audit: `cd frontend && npx vitest run src/lib/screenWatchExtension.test.ts`.

More: [docs/FOCUS_AWARENESS_PRIVACY.md](../../docs/FOCUS_AWARENESS_PRIVACY.md) (ADR-2) and REBOT's
`/privacy` page.
