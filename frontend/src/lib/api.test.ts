import { afterEach, describe, expect, it, vi } from "vitest";

import {
  activateRestDay,
  ApiError,
  buyStoreItem,
  checkinFocus,
  equipStoreItem,
  getConversationTurns,
  getProactiveGreeting,
  getStoreCatalog,
  getStoreState,
  getStreakStatus,
  reactToStoreItem,
  unequipStoreSlot,
} from "@/lib/api";

function mockFetchOk(body: unknown) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const requestedUrl = (fetchMock: ReturnType<typeof mockFetchOk>) =>
  new URL(String((fetchMock.mock.calls[0] as unknown[])[0]));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getProactiveGreeting", () => {
  it("sends the client's time of day when given", async () => {
    const fetchMock = mockFetchOk({ dialogue: "hi" });
    await getProactiveGreeting("s1", undefined, "night");
    const url = requestedUrl(fetchMock);
    expect(url.pathname).toBe("/v1/proactive");
    expect(url.searchParams.get("session_id")).toBe("s1");
    expect(url.searchParams.get("time_of_day")).toBe("night");
  });

  it("stays backward compatible: no time_of_day unless asked", async () => {
    const fetchMock = mockFetchOk({ dialogue: "hi" });
    await getProactiveGreeting();
    const url = requestedUrl(fetchMock);
    expect(url.searchParams.get("session_id")).toBe("student_default");
    expect(url.searchParams.has("time_of_day")).toBe(false);
  });
});

describe("getConversationTurns", () => {
  it("asks for the latest 30 turns of the session by default", async () => {
    const fetchMock = mockFetchOk({ session_id: "s1", turns: [] });
    await getConversationTurns("s1");
    const url = requestedUrl(fetchMock);
    expect(url.pathname).toBe("/v1/turns");
    expect(url.searchParams.get("session_id")).toBe("s1");
    expect(url.searchParams.get("limit")).toBe("30");
  });

  it("clamps limit to the server's [1, 100] range", async () => {
    for (const [given, sent] of [
      [500, "100"],
      [0, "1"],
      [-4, "1"],
      [12.7, "12"],
      [Number.NaN, "30"],
      [Number.POSITIVE_INFINITY, "30"],
    ] as const) {
      const fetchMock = mockFetchOk({ session_id: "s1", turns: [] });
      await getConversationTurns("s1", given);
      expect(requestedUrl(fetchMock).searchParams.get("limit"), String(given)).toBe(sent);
    }
  });
});

describe("checkinFocus", () => {
  it("POSTs the check-in as JSON", async () => {
    const fetchMock = mockFetchOk({ focus_id: "foc_1", achieved: false, memory_updates: [] });
    const result = await checkinFocus({ session_id: "s1", focus_id: "foc_1", topic: "Eigenvalues", achieved: false });
    expect(requestedUrl(fetchMock).pathname).toBe("/v1/focus/checkin");
    const init = (fetchMock.mock.calls[0] as unknown[])[1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      session_id: "s1",
      focus_id: "foc_1",
      topic: "Eigenvalues",
      achieved: false,
    });
    expect(result.achieved).toBe(false);
  });
});

describe("Store helpers", () => {
  const callOf = (fetchMock: ReturnType<typeof mockFetchOk>) => {
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    return { url: new URL(String(url)), method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : undefined };
  };

  it("GETs the catalog and the session's wallet", async () => {
    let fetchMock = mockFetchOk({ items: [], categories: [], slots: [] });
    await getStoreCatalog();
    expect(callOf(fetchMock)).toMatchObject({ method: "GET" });
    expect(callOf(fetchMock).url.pathname).toBe("/v1/store/catalog");

    fetchMock = mockFetchOk({ session_id: "s1", coins: 5, owned_items: [], equipped_items: {} });
    await getStoreState("s1");
    expect(callOf(fetchMock).url.pathname).toBe("/v1/store/state");
    expect(callOf(fetchMock).url.searchParams.get("session_id")).toBe("s1");
  });

  it.each([
    ["buy", () => buyStoreItem({ session_id: "s1", item_id: "helm_star" }), "/v1/store/buy", { session_id: "s1", item_id: "helm_star" }],
    ["equip", () => equipStoreItem({ session_id: "s1", item_id: "helm_star" }), "/v1/store/equip", { session_id: "s1", item_id: "helm_star" }],
    ["unequip", () => unequipStoreSlot({ session_id: "s1", slot: "head" }), "/v1/store/unequip", { session_id: "s1", slot: "head" }],
    [
      "react",
      () => reactToStoreItem({ session_id: "s1", kind: "too_expensive_nudge", item_id: "helm_star" }),
      "/v1/store/react",
      { session_id: "s1", kind: "too_expensive_nudge", item_id: "helm_star" },
    ],
  ] as const)("%s POSTs its request as JSON", async (_name, call, path, body) => {
    const fetchMock = mockFetchOk({});
    await call();
    const sent = callOf(fetchMock);
    expect(sent.url.pathname).toBe(path);
    expect(sent.method).toBe("POST");
    expect(sent.body).toEqual(body);
  });

  it("rejects a purchase with too few coins as ApiError 400 carrying the server's message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ detail: "Not enough coins.", coins_needed: 30, coins: 90, price: 120 }), { status: 400 }),
      ),
    );
    const error = await buyStoreItem({ session_id: "s1", item_id: "helm_star" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(400);
    expect((error as ApiError).detail).toBe("Not enough coins.");
  });
});

describe("streak helpers", () => {
  it("GETs the streak for the student's local day", async () => {
    const fetchMock = mockFetchOk({});
    await getStreakStatus("s1", { local_date: "2026-12-20", timezone_offset_min: 330 });
    const url = requestedUrl(fetchMock);
    expect(url.pathname).toBe("/v1/streaks");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      session_id: "s1",
      local_date: "2026-12-20",
      timezone_offset_min: "330",
    });
  });

  it("leaves the local day out when none is given (server UTC)", async () => {
    const fetchMock = mockFetchOk({});
    await getStreakStatus("s1");
    expect(Object.fromEntries(requestedUrl(fetchMock).searchParams)).toEqual({ session_id: "s1" });
  });

  it("POSTs the rest day as JSON and surfaces a 409", async () => {
    const fetchMock = mockFetchOk({});
    await activateRestDay({ session_id: "s1", local_date: "2026-12-20", timezone_offset_min: -300 });
    const init = (fetchMock.mock.calls[0] as unknown[])[1] as RequestInit;
    expect(requestedUrl(fetchMock).pathname).toBe("/v1/streaks/rest-day");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ session_id: "s1", local_date: "2026-12-20", timezone_offset_min: -300 });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ detail: "Weekly Rest Day already claimed." }), { status: 409 })),
    );
    await expect(activateRestDay({ session_id: "s1" })).rejects.toMatchObject({ status: 409 });
  });
});
