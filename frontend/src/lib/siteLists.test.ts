import { describe, expect, it } from "vitest";

import {
  cacheSiteLists,
  categorizeHost,
  DEFAULT_ALLOWLIST,
  DEFAULT_BLOCKLIST,
  defaultSiteLists,
  MAX_SITES_PER_LIST,
  normalizeHostname,
  parseHostnameInput,
  readCachedSiteLists,
  sanitizeSiteList,
  SITE_LISTS_STORAGE_KEY,
  withStudySite,
} from "@/lib/siteLists";

function memoryStorage() {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  };
}

describe("siteLists: defaults", () => {
  it("matches the backend defaults, and leaves youtube.com on neither list", () => {
    expect(DEFAULT_ALLOWLIST).toEqual(["docs.google.com", "en.wikipedia.org", "khanacademy.org", "scholar.google.com", "localhost"]);
    expect(DEFAULT_BLOCKLIST).toEqual(["instagram.com", "tiktok.com", "twitch.tv", "reddit.com", "netflix.com"]);
    expect(categorizeHost("youtube.com", defaultSiteLists())).toBe("ambiguous");
  });
});

describe("siteLists: hostname-only input", () => {
  it.each(["youtube.com", "  YouTube.com ", "docs.google.com", "localhost", "a-b.example.co"])("accepts %j", (input) => {
    expect(parseHostnameInput(input)).toEqual({ ok: true, host: input.trim().toLowerCase() });
  });

  it.each([
    ["https://www.youtube.com/watch?v=abc", "youtube.com"],
    ["youtube.com/watch?v=abc", "youtube.com"],
    ["http://reddit.com:8080/r/x", "reddit.com"],
    ["user@instagram.com", "instagram.com"],
  ])("refuses the link %j and offers just its site name", (input, suggestion) => {
    const parsed = parseHostnameInput(input);
    expect(parsed).toMatchObject({ ok: false, suggestion });
    expect(parsed.ok ? "" : parsed.error).toContain(suggestion);
  });

  it.each(["", "   ", "*.youtube.com", "youtube", "you tube.com", "-bad.com", "bad-.com", "example.c0m", "a".repeat(254)])(
    "refuses %j",
    (input) => {
      expect(parseHostnameInput(input).ok).toBe(false);
    },
  );

  it("normalizes like the backend's validate_hostname", () => {
    expect(normalizeHostname("WWW.Example.org")).toBe("www.example.org");
    expect(normalizeHostname("example.org/path")).toBeNull();
    expect(normalizeHostname("example.org:443")).toBeNull();
    expect(normalizeHostname(42)).toBeNull();
  });
});

describe("siteLists: sorting a site", () => {
  const lists = { allowlist: ["docs.google.com", "khanacademy.org"], blocklist: ["reddit.com", "google.com"] };

  it("puts subdomains with their site", () => {
    expect(categorizeHost("www.reddit.com", lists)).toBe("distraction");
    expect(categorizeHost("old.reddit.com", lists)).toBe("distraction");
    expect(categorizeHost("www.khanacademy.org", lists)).toBe("study");
    expect(categorizeHost("notreddit.com", lists)).toBe("ambiguous");
  });

  it("lets the more specific entry win (docs.google.com is study, mail.google.com a distraction)", () => {
    expect(categorizeHost("docs.google.com", lists)).toBe("study");
    expect(categorizeHost("mail.google.com", lists)).toBe("distraction");
  });

  it("counts a site on both lists as study, and REBOT's own site as study", () => {
    expect(categorizeHost("both.com", { allowlist: ["both.com"], blocklist: ["both.com"] })).toBe("study");
    expect(categorizeHost("rebot.example.org", lists, "rebot.example.org")).toBe("study");
  });

  it("adds a confirmed study site to the allowlist and takes it off the blocklist", () => {
    expect(withStudySite(lists, "reddit.com")).toEqual({
      allowlist: ["docs.google.com", "khanacademy.org", "reddit.com"],
      blocklist: ["google.com"],
    });
    expect(withStudySite(lists, "khanacademy.org").allowlist).toEqual(lists.allowlist);
  });
});

describe("siteLists: untrusted lists and the offline copy", () => {
  it("keeps only valid, unique hostnames, at most the backend's limit", () => {
    expect(sanitizeSiteList(["YouTube.com", "youtube.com", "https://x.com/", 7, null])).toEqual(["youtube.com"]);
    expect(sanitizeSiteList("youtube.com")).toEqual([]);
    const many = Array.from({ length: 150 }, (_, i) => `site${i}.com`);
    expect(sanitizeSiteList(many)).toHaveLength(MAX_SITES_PER_LIST);
  });

  it("round-trips through storage, and falls back to the defaults on junk", () => {
    const storage = memoryStorage();
    expect(readCachedSiteLists(storage)).toEqual(defaultSiteLists());
    cacheSiteLists({ allowlist: ["khanacademy.org"], blocklist: ["reddit.com", "not a host"] }, storage);
    expect(readCachedSiteLists(storage)).toEqual({ allowlist: ["khanacademy.org"], blocklist: ["reddit.com"] });
    storage.store.set(SITE_LISTS_STORAGE_KEY, "{not json");
    expect(readCachedSiteLists(storage)).toEqual(defaultSiteLists());
    expect(readCachedSiteLists(null)).toEqual(defaultSiteLists());
  });
});
