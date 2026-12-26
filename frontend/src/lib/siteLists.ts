/**
 * Screen Awareness site lists (#62): which sites count as study, which as a
 * distraction, and everything else (asked about kindly, never assumed).
 *
 * Hostnames only (`youtube.com`), never URLs, paths or titles. The rules
 * mirror the backend (`validate_hostname` in backend/app/schemas/activities.py
 * and the defaults in backend/app/economy_config.py), so what the student
 * types here is what `PUT /v1/focus/awareness/settings` accepts.
 */

/** Study sites: REBOT never asks about them (defaults from the backend). */
export const DEFAULT_ALLOWLIST: readonly string[] = [
  "docs.google.com",
  "en.wikipedia.org",
  "khanacademy.org",
  "scholar.google.com",
  "localhost",
];

/** Known distractions: count towards a check-in. */
export const DEFAULT_BLOCKLIST: readonly string[] = [
  "instagram.com",
  "tiktok.com",
  "twitch.tv",
  "reddit.com",
  "netflix.com",
];

/** The backend's limit per list. */
export const MAX_SITES_PER_LIST = 100;
const MAX_HOSTNAME_LENGTH = 253;
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD = /^[a-z]{2,63}$/;

export interface SiteLists {
  allowlist: string[];
  blocklist: string[];
}

/**
 * - `study`: on the allowlist (or REBOT itself): never asked about.
 * - `distraction`: on the blocklist.
 * - `ambiguous`: on neither (e.g. youtube.com): counts the same, and REBOT
 *   asks kindly instead of assuming.
 */
export type SiteCategory = "study" | "distraction" | "ambiguous";

export function defaultSiteLists(): SiteLists {
  return { allowlist: [...DEFAULT_ALLOWLIST], blocklist: [...DEFAULT_BLOCKLIST] };
}

/** A bare hostname the backend accepts, lowercased; `null` for anything else. */
export function normalizeHostname(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const host = value.trim().toLowerCase();
  if (!host || host.length > MAX_HOSTNAME_LENGTH || /[^a-z0-9.-]/.test(host)) return null;
  if (host === "localhost") return host;
  const labels = host.split(".");
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label)) || !TLD.test(labels.at(-1)!)) return null;
  return host;
}

export type HostnameInput = { ok: true; host: string } | { ok: false; error: string; suggestion?: string };

/**
 * Check what the student typed into a site list. A pasted link is refused
 * with its site name offered instead, so no path or query is ever saved.
 */
export function parseHostnameInput(input: string): HostnameInput {
  const text = input.trim();
  if (!text) return { ok: false, error: "Type a site name, like youtube.com." };
  const host = normalizeHostname(text);
  if (host) return { ok: true, host };
  if (/[/:?#@\s*]/.test(text)) {
    const suggestion = hostFromLink(text);
    return {
      ok: false,
      error: suggestion
        ? `Just the site name, please (no https:// or anything after the /). Did you mean ${suggestion}?`
        : "Just the site name, please, like youtube.com (no https://, paths, spaces or *).",
      suggestion: suggestion ?? undefined,
    };
  }
  return { ok: false, error: `“${text}” doesn't look like a site name. Try something like youtube.com.` };
}

function hostFromLink(text: string): string | null {
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    return normalizeHostname(url.hostname.replace(/^www\./, ""));
  } catch {
    return null;
  }
}

/** Keep valid, unique hostnames, at most the backend's limit. */
export function sanitizeSiteList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const value of raw) {
    const host = normalizeHostname(value);
    if (host) seen.add(host);
    if (seen.size >= MAX_SITES_PER_LIST) break;
  }
  return [...seen];
}

/** Length of the longest list entry `host` falls under (`m.youtube.com` falls under `youtube.com`), or -1. */
function matchLength(host: string, list: readonly string[]): number {
  let best = -1;
  for (const entry of list) {
    if ((host === entry || host.endsWith(`.${entry}`)) && entry.length > best) best = entry.length;
  }
  return best;
}

/**
 * Sort a site into study / distraction / ambiguous. Subdomains count as
 * their site; when both lists match, the more specific entry wins, and a
 * tie counts as study (REBOT would rather not interrupt). `ownHost` is the
 * site REBOT runs on, which is always study.
 */
export function categorizeHost(host: string, lists: SiteLists, ownHost?: string | null): SiteCategory {
  const name = host.toLowerCase().replace(/\.$/, "");
  if (ownHost && name === ownHost.toLowerCase()) return "study";
  const study = matchLength(name, lists.allowlist);
  const distraction = matchLength(name, lists.blocklist);
  if (study < 0 && distraction < 0) return "ambiguous";
  return study >= distraction ? "study" : "distraction";
}

/** A site the student confirmed as study: on the allowlist, and off the blocklist. */
export function withStudySite(lists: SiteLists, host: string): SiteLists {
  const allowlist = lists.allowlist.includes(host) ? lists.allowlist : [...lists.allowlist, host].slice(0, MAX_SITES_PER_LIST);
  return { allowlist, blocklist: lists.blocklist.filter((entry) => entry !== host) };
}

// ---------------------------------------------------------------------------
// The last lists from the backend, kept for visits when it can't be reached
// (settings, not browsing history: only what the student put on the lists).
// ---------------------------------------------------------------------------

export const SITE_LISTS_STORAGE_KEY = "rebot:screen-site-lists";
type StorageLike = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readCachedSiteLists(storage: StorageLike | null = defaultStorage()): SiteLists {
  try {
    const text = storage?.getItem(SITE_LISTS_STORAGE_KEY);
    const raw = text ? (JSON.parse(text) as Partial<SiteLists>) : null;
    if (!raw || typeof raw !== "object") return defaultSiteLists();
    return { allowlist: sanitizeSiteList(raw.allowlist), blocklist: sanitizeSiteList(raw.blocklist) };
  } catch {
    return defaultSiteLists();
  }
}

export function cacheSiteLists(lists: SiteLists, storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.setItem(
      SITE_LISTS_STORAGE_KEY,
      JSON.stringify({ allowlist: sanitizeSiteList(lists.allowlist), blocklist: sanitizeSiteList(lists.blocklist) }),
    );
  } catch {
    // Full or blocked storage: the lists still come from the backend next time.
  }
}
