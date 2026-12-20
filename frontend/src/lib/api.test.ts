import { afterEach, describe, expect, it, vi } from "vitest";

import { checkinFocus, getConversationTurns, getProactiveGreeting } from "@/lib/api";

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
