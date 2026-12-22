import { afterEach, describe, expect, it, vi } from "vitest";

import { backgroundInterval } from "@/lib/backgroundInterval";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("backgroundInterval", () => {
  it("is a plain interval where there are no workers (and stops)", () => {
    vi.useFakeTimers();
    const beat = vi.fn();
    const stop = backgroundInterval(beat, 1000);
    vi.advanceTimersByTime(3000);
    expect(beat).toHaveBeenCalledTimes(3);
    stop();
    vi.advanceTimersByTime(3000);
    expect(beat).toHaveBeenCalledTimes(3);
  });

  it("keeps its clock in a worker when it can, and frees it on stop", () => {
    const workers: { url: string; onmessage: (() => void) | null; terminate: ReturnType<typeof vi.fn> }[] = [];
    vi.stubGlobal(
      "Worker",
      class {
        onmessage: (() => void) | null = null;
        terminate = vi.fn();
        constructor(public url: string) {
          workers.push(this);
        }
      },
    );
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    const beat = vi.fn();
    const stop = backgroundInterval(beat, 1000);
    expect(workers).toHaveLength(1);
    workers[0].onmessage?.();
    workers[0].onmessage?.();
    expect(beat).toHaveBeenCalledTimes(2);
    stop();
    expect(workers[0].terminate).toHaveBeenCalled();
    expect(revoke).toHaveBeenCalledWith(workers[0].url);
  });

  it("falls back to a plain interval if the worker can't start", () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          throw new Error("blocked");
        }
      },
    );
    const beat = vi.fn();
    const stop = backgroundInterval(beat, 500);
    vi.advanceTimersByTime(1000);
    expect(beat).toHaveBeenCalledTimes(2);
    stop();
  });
});
