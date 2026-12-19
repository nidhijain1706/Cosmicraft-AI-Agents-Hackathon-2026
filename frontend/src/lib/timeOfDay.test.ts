import { describe, expect, it } from "vitest";

import { timeOfDayFor } from "@/lib/timeOfDay";

const at = (hour: number, minute = 0) => new Date(2026, 11, 19, hour, minute);

describe("timeOfDayFor", () => {
  it.each([
    [at(0), "night"],
    [at(4, 59), "night"],
    [at(5), "morning"],
    [at(11, 59), "morning"],
    [at(12), "afternoon"],
    [at(16, 59), "afternoon"],
    [at(17), "evening"],
    [at(20, 59), "evening"],
    [at(21), "night"],
    [at(23, 59), "night"],
  ])("maps %s to %s (same buckets as the backend)", (date, expected) => {
    expect(timeOfDayFor(date)).toBe(expected);
  });
});
