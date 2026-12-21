import { describe, expect, it } from "vitest";

import { dockStatus } from "@/components/layout/RobotPane";

describe("dockStatus", () => {
  it("says REVA is thinking while a reply or a surprise is on its way", () => {
    expect(dockStatus({ busy: "chat", speaking: true, eyes: "happy" })).toEqual({
      title: "Thinking",
      detail: "Working on a reply",
    });
    expect(dockStatus({ busy: "surprise", speaking: false, eyes: "happy" }).detail).toBe("Picking a surprise");
  });

  it("says 'aloud' only when the voice is actually reading the reply", () => {
    expect(dockStatus({ busy: null, speaking: true, aloud: true, eyes: "happy" }).detail).toBe(
      "Reading the reply aloud",
    );
    expect(dockStatus({ busy: null, speaking: true, aloud: false, eyes: "happy" }).detail).toBe(
      "Acting out the reply",
    );
  });

  it("otherwise names REVA's current expression", () => {
    expect(dockStatus({ busy: null, speaking: false, eyes: "sleepy" })).toEqual({
      title: "REVA",
      detail: "Looks sleepy",
    });
  });
});
