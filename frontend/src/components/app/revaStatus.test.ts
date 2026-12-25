import { describe, expect, it } from "vitest";

import { revaStatus } from "@/components/app/revaStatus";

describe("revaStatus", () => {
  it("says REBOT is thinking while a reply or a surprise is on its way", () => {
    expect(revaStatus({ busy: "chat", speaking: true, eyes: "happy" })).toEqual({
      title: "Thinking",
      detail: "Working on a reply",
    });
    expect(revaStatus({ busy: "surprise", speaking: false, eyes: "happy" }).detail).toBe("Picking a surprise");
  });

  it("says 'aloud' only when the voice is actually reading the reply", () => {
    expect(revaStatus({ busy: null, speaking: true, aloud: true, eyes: "happy" }).detail).toBe(
      "Reading the reply aloud",
    );
    expect(revaStatus({ busy: null, speaking: true, aloud: false, eyes: "happy" }).detail).toBe(
      "Acting out the reply",
    );
  });

  it("otherwise names REBOT's current expression", () => {
    expect(revaStatus({ busy: null, speaking: false, eyes: "sleepy" })).toEqual({
      title: "REBOT",
      detail: "Looks sleepy",
    });
  });
});
