import { afterEach, describe, expect, it, vi } from "vitest";

import { getProactiveGreeting } from "@/lib/api";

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
