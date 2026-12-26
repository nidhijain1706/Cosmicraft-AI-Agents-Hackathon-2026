import { describe, expect, it } from "vitest";

import { rebotStatus } from "@/components/app/rebotStatus";

describe("rebotStatus", () => {
  it("says REBOT is thinking while a reply or a surprise is on its way", () => {
    expect(rebotStatus({ busy: "chat", speaking: true, eyes: "happy" })).toEqual({
      title: "Thinking",
      detail: "Working on a reply",
    });
    expect(rebotStatus({ busy: "surprise", speaking: false, eyes: "happy" }).detail).toBe("Picking a surprise");
  });

  it("says 'aloud' only when the voice is actually reading the reply", () => {
    expect(rebotStatus({ busy: null, speaking: true, aloud: true, eyes: "happy" }).detail).toBe(
      "Reading the reply aloud",
    );
    expect(rebotStatus({ busy: null, speaking: true, aloud: false, eyes: "happy" }).detail).toBe(
      "Acting out the reply",
    );
  });

  it("otherwise names REBOT's current expression", () => {
    expect(rebotStatus({ busy: null, speaking: false, eyes: "sleepy" })).toEqual({
      title: "REBOT",
      detail: "Looks sleepy",
    });
  });
});
