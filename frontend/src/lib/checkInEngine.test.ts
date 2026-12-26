import { describe, expect, it } from "vitest";

import { DEFAULT_AWARENESS_THRESHOLDS, engineConfigFor } from "@/lib/awarenessConfig";
import { CheckInEngine, type EngineSignal, type EngineEvent } from "@/lib/checkInEngine";
import type { AwarenessThresholds } from "@/types/rebot";

const S = 1000;
const MIN = 60 * S;

/**
 * Wider windows (90 s drowsy, 3 minutes for the rest, 12-minute cooldown) for the tests of the
 * window mechanics and priority, which work the same at any length: the 20% allowance is easier
 * to see on a 3-minute window. Everything else uses the defaults.
 */
const WIDE: AwarenessThresholds = {
  ...DEFAULT_AWARENESS_THRESHOLDS,
  drowsy_threshold_sec: 90,
  phone_threshold_sec: 180,
  head_turned_threshold_sec: 180,
  away_threshold_sec: 180,
  signal_cooldown_sec: 720,
};

function setup(thresholds: AwarenessThresholds = DEFAULT_AWARENESS_THRESHOLDS) {
  const engine = new CheckInEngine(engineConfigFor(thresholds));
  const cam = (signal: EngineSignal, active: boolean, at: number) =>
    engine.ingest({ source: "camera", signal, active, timestamp: at });
  const screen = (signal: EngineSignal, active: boolean, at: number, hostname?: string) =>
    engine.ingest({ source: "screen", signal, active, timestamp: at, hostname });
  /** Evaluate every second over `[from, to]`, the way the app does; the first event wins. */
  const run = (from: number, to: number): { event: EngineEvent; at: number } | null => {
    for (let t = from; t <= to; t += S) {
      const event = engine.evaluate(t);
      if (event) return { event, at: t };
    }
    return null;
  };
  /**
   * Like `run`, but the camera's signals arrive as time passes, between ticks, the way the app
   * sends them: `frames(t)` sends what the camera sees at second `t`. Needed wherever how long
   * something has lasted matters (reading on paper, a lost face).
   */
  const play = (from: number, to: number, frames: (t: number) => void) => {
    for (let t = from; t <= to; t += S) {
      frames(t);
      const event = engine.evaluate(t);
      if (event) return { event, at: t };
    }
    return null;
  };
  return { engine, cam, screen, run, play };
}

describe("checkInEngine: the 80% sliding window", () => {
  it("asks about drowsiness once eyes stay closed for the full 90 s, not at 80% of it", () => {
    const { cam, run } = setup(WIDE);
    cam("eyes_closed", true, 0);
    const hit = run(0, 200 * S);
    expect(hit?.at).toBe(90 * S);
    expect(hit?.event).toMatchObject({ kind: "check_in", checkIn: { family: "drowsy", signal: "drowsy", durationSec: 90 } });
  });

  it("keeps counting through a brief interruption (a blink or a glance)", () => {
    const { cam, run } = setup(WIDE);
    cam("eyes_closed", true, 0);
    cam("eyes_closed", false, 40 * S);
    cam("eyes_closed", true, 45 * S); // 5 s open: well inside the 20% allowance (18 s)
    const hit = run(0, 200 * S);
    expect(hit?.at).toBe(90 * S);
    expect(hit?.event.kind).toBe("check_in");
  });

  it("still counts a run whose start was forgotten, when a short gap straddles the history cut", () => {
    const { engine, cam, run } = setup(WIDE);
    cam("away", true, 0);
    expect(run(0, 180 * S)?.at).toBe(180 * S);
    engine.respond("not_now", 181 * S); // away goes quiet for a while
    const quietEnds = engine.quietUntilFor("away");
    // A 15 s blip (inside the 36 s allowance) just as the oldest history is dropped.
    const blipOn = quietEnds - 186 * S;
    cam("away", false, blipOn);
    cam("away", true, blipOn + 15 * S);
    const hit = run(181 * S, quietEnds + 30 * S);
    expect(hit?.event.kind).toBe("check_in");
    expect(hit?.at).toBe(quietEnds); // not delayed until the blip is 180 s old
  });

  it("starts over after the signal clearly stops", () => {
    const { cam, run } = setup(WIDE);
    cam("eyes_closed", true, 0);
    cam("eyes_closed", false, 60 * S);
    cam("eyes_closed", true, 85 * S); // 25 s open: longer than the 18 s allowance
    expect(run(0, 174 * S)).toBeNull();
    expect(run(175 * S, 175 * S)?.event.kind).toBe("check_in"); // 85 s + 90 s
  });

  it("never asks while the signal flickers below 80%", () => {
    const { cam, run } = setup(WIDE);
    for (let t = 0; t < 400 * S; t += 20 * S) {
      cam("eyes_closed", true, t);
      cam("eyes_closed", false, t + 10 * S); // on half the time, 10 s gaps
    }
    expect(run(0, 400 * S)).toBeNull();
  });

  it("doesn't ask once the signal is off, even if the window was mostly on", () => {
    const { cam, run } = setup(WIDE);
    cam("away", true, 0);
    cam("away", false, 179 * S);
    expect(run(179 * S, 182 * S)).toBeNull();
  });

  it("by default asks after 1 minute of drowsy, phone, head turned or away, and 3 minutes on a site", () => {
    for (const signal of ["eyes_closed", "phone", "head_turned", "away"] as const) {
      const { cam, run } = setup();
      cam(signal, true, 0);
      const hit = run(0, 300 * S);
      expect(hit?.at, signal).toBe(60 * S);
      const family = signal === "eyes_closed" ? "drowsy" : signal;
      expect(hit?.event, signal).toMatchObject({ kind: "check_in", checkIn: { family, durationSec: 60 } });
    }
    const { screen, run } = setup();
    screen("site", true, 0, "youtube.com");
    expect(run(0, 300 * S)?.at).toBe(180 * S);
  });

  it("uses the 180 s window for phone, head turned and away when set to 3 minutes", () => {
    for (const signal of ["phone", "head_turned", "away"] as const) {
      const { cam, run } = setup(WIDE);
      cam(signal, true, 0);
      const hit = run(0, 300 * S);
      expect(hit?.at, signal).toBe(180 * S);
      expect(hit?.event, signal).toMatchObject({ kind: "check_in", checkIn: { family: signal, signal } });
    }
  });

  it("asks after 3 yawns within 10 minutes, but not 3 spread wider", () => {
    const spread = setup(WIDE);
    for (const t of [0, 6 * MIN, 12 * MIN]) {
      spread.cam("yawn", true, t);
      spread.cam("yawn", false, t + 3 * S);
      expect(spread.run(t, t + 6 * MIN - S)).toBeNull();
    }

    const close = setup(WIDE);
    for (const t of [0, 2 * MIN, 4 * MIN]) {
      close.cam("yawn", true, t);
      close.cam("yawn", false, t + 3 * S);
    }
    const hit = close.run(4 * MIN, 5 * MIN);
    expect(hit?.event).toMatchObject({ kind: "check_in", checkIn: { family: "drowsy", signal: "yawning" } });
  });

  it("follows the thresholds from settings", () => {
    const engine = new CheckInEngine(engineConfigFor({ ...DEFAULT_AWARENESS_THRESHOLDS, drowsy_threshold_sec: 110 }));
    engine.ingest({ source: "camera", signal: "eyes_closed", active: true, timestamp: 0 });
    expect(engine.evaluate(109 * S)).toBeNull();
    expect(engine.evaluate(110 * S)?.kind).toBe("check_in");
  });
});

describe("checkInEngine: priority and one at a time", () => {
  it("asks about the most important signal when several hold (drowsy > phone > site)", () => {
    const { cam, screen, run } = setup(WIDE);
    screen("site", true, 0, "youtube.com");
    cam("phone", true, 0);
    cam("eyes_closed", true, 90 * S); // drowsy reaches its 90 s at 180 s, with the others
    expect(run(0, 200 * S)?.event).toMatchObject({ kind: "check_in", checkIn: { family: "drowsy" } });
  });

  it("puts phone before site, and carries the site's hostname", () => {
    const first = setup(WIDE);
    first.screen("site", true, 0, "youtube.com");
    first.cam("phone", true, 0);
    expect(first.run(0, 200 * S)?.event).toMatchObject({ checkIn: { family: "phone" } });

    const siteOnly = setup(WIDE);
    siteOnly.screen("site", true, 0, "youtube.com");
    expect(siteOnly.run(0, 200 * S)?.event).toMatchObject({
      checkIn: { family: "site", signal: "site_check", host: "youtube.com" },
    });
  });

  it("has only one check-in open at a time", () => {
    const { engine, cam, run } = setup(WIDE);
    cam("eyes_closed", true, 0);
    cam("phone", true, 0);
    expect(run(0, 200 * S)?.event.kind).toBe("check_in");
    expect(engine.openCheckIn?.family).toBe("drowsy");
    expect(run(91 * S, 290 * S)).toBeNull(); // phone holds too, but one is already open
  });
});

describe("checkInEngine: paper study", () => {
  it("doesn't call a student reading on paper drowsy (head down, screen still, no phone)", () => {
    // Reading looks like this in bursts: eyes down for a while, then up to the screen or a pause.
    const { cam, play } = setup();
    const result = play(0, 20 * MIN, (t) => {
      if (t === 0) cam("head_down", true, t);
      if (t % (100 * S) === 0) cam("eyes_closed", true, t);
      if (t % (100 * S) === 85 * S) cam("eyes_closed", false, t); // eyes up for 15 s now and then
    });
    expect(result).toBeNull();
  });

  it("does ask once head-down, eyes-closed goes on without a break: dozing off over the desk", () => {
    // The 2-minute reading allowance, then the usual 1 minute: asked after 3 minutes.
    const { cam, run } = setup();
    cam("head_down", true, 0);
    cam("eyes_closed", true, 0);
    expect(run(0, 179 * S)).toBeNull();
    expect(run(180 * S, 180 * S)?.event).toMatchObject({ kind: "check_in", checkIn: { family: "drowsy" } });
  });

  it("notices a nap even when the camera keeps losing the face", () => {
    // Face found with eyes closed for 8 s, then lost for 8 s (the tracker often drops a sleeping
    // face), and so on.
    const asleep = (headDown: boolean) => {
      const { cam, play } = setup();
      return play(0, 10 * MIN, (t) => {
        const phase = t % (16 * S);
        if (phase === 0) {
          cam("away", false, t);
          cam("eyes_closed", true, t);
          cam("head_down", headDown, t);
        } else if (phase === 8 * S) {
          cam("away", true, t); // lost: the detector reports away first, then clears the face
          cam("eyes_closed", false, t);
          cam("head_down", false, t);
        }
      });
    };
    expect(asleep(false)).toMatchObject({ at: 60 * S, event: { checkIn: { family: "drowsy" } } });
    expect(asleep(true)).toMatchObject({ at: 180 * S, event: { checkIn: { family: "drowsy" } } });
  });

  it("counts a lost face as away, not asleep, once it has been gone more than a few seconds", () => {
    const { cam, run } = setup();
    cam("eyes_closed", true, 0);
    cam("away", true, 30 * S); // eyes closed for 30 s, then they leave
    cam("eyes_closed", false, 30 * S);
    expect(run(0, 200 * S)?.event).toMatchObject({ checkIn: { family: "away" }, kind: "check_in" });
  });

  it("does count closed eyes with the head down once a phone is in sight", () => {
    const { cam, run } = setup();
    cam("head_down", true, 0);
    cam("eyes_closed", true, 0);
    cam("phone", true, 0);
    expect(run(0, 200 * S)?.event).toMatchObject({ checkIn: { family: "drowsy" } });
  });

  it("does count them when the screen isn't still (a site is open)", () => {
    const { cam, screen, run } = setup();
    cam("head_down", true, 0);
    cam("eyes_closed", true, 0);
    screen("site", true, 0, "youtube.com");
    expect(run(0, 200 * S)?.event).toMatchObject({ checkIn: { family: "drowsy" } });
  });

  it("starts the drowsy count fresh when the head comes up from paper", () => {
    const { cam, run } = setup();
    cam("head_down", true, 0);
    cam("eyes_closed", true, 0);
    cam("head_down", false, 100 * S); // 100 s of reading (inside the allowance) did not count
    expect(run(0, 159 * S)).toBeNull();
    expect(run(160 * S, 160 * S)?.event.kind).toBe("check_in"); // 100 s + 60 s
  });
});

describe("checkInEngine: cooldowns", () => {
  /** Open a drowsy check-in at 60 s and keep the eyes closed. */
  function drowsyOpen() {
    const ctx = setup();
    ctx.cam("eyes_closed", true, 0);
    expect(ctx.run(0, 60 * S)?.event.kind).toBe("check_in");
    return ctx;
  }

  it("keeps check-ins at least 5 minutes apart, counted from when REBOT asked", () => {
    const { engine, cam, run } = drowsyOpen();
    engine.respond("stretch", 100 * S);
    cam("eyes_closed", false, 100 * S);
    cam("phone", true, 100 * S);
    expect(engine.quietUntilFor("phone")).toBe(60 * S + 5 * MIN);
    expect(run(100 * S, 60 * S + 5 * MIN - S)).toBeNull();
    expect(run(60 * S + 5 * MIN, 60 * S + 6 * MIN)).toMatchObject({
      at: 60 * S + 5 * MIN,
      event: { checkIn: { family: "phone" } },
    });
  });

  it("asks again every 5 minutes while the student stays on the phone and doesn't answer", () => {
    const { engine, cam, run } = setup();
    cam("phone", true, 0);
    const asked: number[] = [];
    for (let t = 0; t <= 20 * MIN; t += S) {
      const event = engine.evaluate(t);
      if (event?.kind === "check_in") asked.push(t / S);
    }
    // First after 1 minute; each unanswered one closes after 5 minutes and the next follows at once.
    expect(asked).toEqual([60, 361, 662, 963]);
    for (let i = 1; i < asked.length; i++) expect(asked[i] - asked[i - 1]).toBeGreaterThanOrEqual(300);
    expect(run(20 * MIN + S, 20 * MIN + S)).toBeNull();
  });

  it("keeps that kind quiet 25 minutes after \"I'm fine\" (20 to 30 minutes)", () => {
    const { engine, run } = drowsyOpen();
    engine.respond("im_fine", 100 * S);
    expect(engine.quietUntilFor("drowsy")).toBe(100 * S + 25 * MIN);
    expect(engine.quietUntilFor("phone")).toBe(60 * S + 5 * MIN);
    expect(run(100 * S, 100 * S + 25 * MIN - S)).toBeNull(); // eyes still closed the whole time
    expect(run(100 * S + 25 * MIN, 100 * S + 26 * MIN)?.event.kind).toBe("check_in");
  });

  it("silences phone check-ins 25 minutes after \"Studying\"", () => {
    const { engine, cam, run } = setup();
    cam("phone", true, 0);
    expect(run(0, 60 * S)?.event).toMatchObject({ checkIn: { family: "phone" } });
    engine.respond("studying", 80 * S);
    expect(run(80 * S, 80 * S + 25 * MIN - S)).toBeNull();
    expect(run(80 * S + 25 * MIN, 80 * S + 26 * MIN)?.event).toMatchObject({ checkIn: { family: "phone" } });
  });

  it("extends the quiet time after \"That's not right\" (twice the cooldown, 10 minutes, for that kind)", () => {
    const { engine } = drowsyOpen();
    engine.respond("false_alarm", 100 * S);
    expect(engine.quietUntilFor("drowsy")).toBe(100 * S + 10 * MIN);
    expect(engine.quietUntilFor("drowsy")).toBeGreaterThan(engine.quietUntilFor("phone"));
  });

  it("backs off after \"Not now\", asks once more, then stays quiet the long way", () => {
    const { engine, run } = drowsyOpen();
    engine.respond("not_now", 100 * S);
    expect(engine.quietUntilFor("drowsy")).toBe(100 * S + 5 * MIN);
    const retry = run(100 * S, 100 * S + 6 * MIN);
    expect(retry?.at).toBe(100 * S + 5 * MIN);
    engine.respond("not_now", retry!.at);
    expect(engine.quietUntilFor("drowsy")).toBe(retry!.at + 25 * MIN);
  });

  it("lets an unanswered check-in go after 5 minutes, and may ask again straight away", () => {
    const { engine, run } = drowsyOpen();
    const expired = run(61 * S, 60 * S + 5 * MIN);
    expect(expired).toMatchObject({ at: 60 * S + 5 * MIN, event: { kind: "expired" } });
    expect(engine.openCheckIn).toBeNull();
    expect(engine.quietUntilFor("drowsy")).toBe(60 * S + 5 * MIN);
    expect(run(60 * S + 5 * MIN + S, 60 * S + 5 * MIN + S)?.event.kind).toBe("check_in"); // eyes still closed
  });

  it("follows a longer cooldown from settings (up to 15 minutes)", () => {
    const { engine, cam, run } = setup({ ...DEFAULT_AWARENESS_THRESHOLDS, signal_cooldown_sec: 900 });
    cam("phone", true, 0);
    expect(run(0, 60 * S)?.at).toBe(60 * S);
    engine.respond("stretch", 70 * S);
    expect(run(70 * S, 60 * S + 15 * MIN - S)).toBeNull();
    expect(run(60 * S + 15 * MIN, 60 * S + 15 * MIN)?.event.kind).toBe("check_in");
  });
});

describe("checkInEngine: away and welcome back", () => {
  it("welcomes the student back once they've been present 5 s, closing the open check-in", () => {
    const { engine, cam, run } = setup();
    cam("away", true, 0);
    expect(run(0, 180 * S)?.event).toMatchObject({ checkIn: { family: "away" } });
    cam("away", false, 300 * S);
    expect(run(300 * S, 304 * S)).toBeNull();
    expect(run(305 * S, 305 * S)?.event).toMatchObject({ kind: "welcome_back", family: "away" });
    expect(engine.openCheckIn).toBeNull();
    expect(run(306 * S, 400 * S)).toBeNull(); // only once
  });

  it("still welcomes them back after the check-in expired unanswered", () => {
    const { cam, run } = setup();
    cam("head_turned", true, 0);
    expect(run(0, 180 * S)?.event.kind).toBe("check_in");
    expect(run(181 * S, 480 * S)?.event.kind).toBe("expired");
    cam("head_turned", false, 600 * S);
    expect(run(600 * S, 610 * S)?.event).toMatchObject({ kind: "welcome_back", family: "head_turned" });
  });

  it("doesn't welcome back an empty chair when a head-turned student walks away", () => {
    const { engine, cam, run } = setup();
    cam("head_turned", true, 0);
    expect(run(0, 180 * S)?.event).toMatchObject({ kind: "check_in", checkIn: { family: "head_turned" } });
    // They stand up and leave: no face, so head_turned goes off and away comes on.
    cam("head_turned", false, 200 * S);
    cam("away", true, 200 * S);
    expect(run(200 * S, 260 * S)?.event.kind).not.toBe("welcome_back");
    expect(engine.openCheckIn).toMatchObject({ family: "head_turned" });
    // Back at the desk: welcomed once they've been present 5 s.
    cam("away", false, 270 * S);
    expect(run(270 * S, 274 * S)).toBeNull();
    expect(run(275 * S, 275 * S)?.event).toMatchObject({ kind: "welcome_back", family: "head_turned" });
  });

  it("doesn't welcome back after an answer (they were at the screen to click it)", () => {
    const { engine, cam, run } = setup();
    cam("away", true, 0);
    run(0, 180 * S);
    engine.respond("im_fine", 190 * S);
    cam("away", false, 200 * S);
    expect(run(200 * S, 260 * S)).toBeNull();
  });
});

describe("checkInEngine: pause for breaks and games", () => {
  it("ignores signals while paused and starts fresh afterwards", () => {
    const { engine, cam, run } = setup();
    cam("eyes_closed", true, 0);
    engine.pause();
    expect(run(0, 200 * S)).toBeNull();
    cam("eyes_closed", true, 100 * S); // ignored while paused
    engine.resume();
    expect(run(200 * S, 300 * S)).toBeNull(); // what was seen before the break is gone
    cam("eyes_closed", true, 300 * S);
    expect(run(300 * S, 390 * S)?.at).toBe(360 * S);
  });

  it("drops a pending welcome back when a break starts", () => {
    const { engine, cam, run } = setup();
    cam("away", true, 0);
    run(0, 180 * S);
    engine.pause();
    engine.resume();
    cam("away", false, 300 * S);
    expect(run(300 * S, 400 * S)?.event.kind).not.toBe("welcome_back");
  });

  it("ignores unknown signals and screen signals posing as camera ones", () => {
    const { engine, run } = setup();
    engine.ingest({ source: "camera", signal: "site", active: true, timestamp: 0, hostname: "youtube.com" });
    engine.ingest({ source: "screen", signal: "phone", active: true, timestamp: 0 });
    engine.ingest({ source: "camera", signal: "selfie" as EngineSignal, active: true, timestamp: 0 });
    expect(run(0, 400 * S)).toBeNull();
  });
});

describe("checkInEngine: Screen Awareness (#62)", () => {
  it("ignores a quick tab switch, and asks once a site has held its full 3 minutes", () => {
    const { screen, run } = setup();
    screen("site", true, 0, "youtube.com");
    screen("site", false, 40 * S); // back to study after 40 s
    expect(run(0, 300 * S)).toBeNull();
    screen("site", true, 400 * S, "youtube.com");
    expect(run(400 * S, 700 * S)).toMatchObject({ at: 580 * S, event: { checkIn: { host: "youtube.com" } } });
  });

  it("asks about the site the student is on, after hopping between two distracting sites", () => {
    const { screen, run } = setup();
    screen("site", true, 0, "reddit.com");
    screen("site", true, 100 * S, "youtube.com");
    expect(run(0, 200 * S)?.event).toMatchObject({ checkIn: { signal: "site_check", host: "youtube.com" } });
  });

  it("\"Studying\" quiets only that site: another distracting site is asked about after the cooldown", () => {
    const { engine, screen, run } = setup();
    screen("site", true, 0, "youtube.com");
    expect(run(0, 180 * S)?.at).toBe(180 * S);
    engine.respond("studying", 181 * S);
    expect(engine.isHostQuiet("youtube.com", 181 * S)).toBe(true);
    const cooldownEnds = engine.quietUntilFor("site");
    expect(cooldownEnds).toBe(180 * S + 300 * S); // the site family keeps the usual 5 minutes only
    // Still on YouTube for the whole quiet time: no check-in about it.
    expect(run(181 * S, 181 * S + 1500 * S - S)).toBeNull();

    const other = setup();
    other.screen("site", true, 0, "youtube.com");
    other.run(0, 180 * S);
    other.engine.respond("studying", 181 * S);
    other.screen("site", true, 200 * S, "reddit.com");
    // Asked once the 5-minute cooldown after the YouTube check-in (asked at 180 s) is over.
    expect(other.run(200 * S, 2000 * S)).toMatchObject({ at: 480 * S, event: { checkIn: { host: "reddit.com" } } });
  });

  it("counts a studied site again once its 25 quiet minutes are over", () => {
    const { engine, screen, run } = setup();
    screen("site", true, 0, "youtube.com");
    run(0, 180 * S);
    engine.respond("studying", 180 * S);
    const quietEnds = 180 * S + 1500 * S;
    expect(run(181 * S, quietEnds + 179 * S)).toBeNull();
    expect(run(quietEnds + 180 * S, quietEnds + 180 * S)?.event).toMatchObject({ checkIn: { host: "youtube.com" } });
  });

  it("\"That's not right\" on a site quiets that site for twice the cooldown (10 minutes)", () => {
    const { engine, screen } = setup();
    screen("site", true, 0, "youtube.com");
    engine.evaluate(180 * S);
    engine.respond("false_alarm", 180 * S);
    expect(engine.isHostQuiet("youtube.com", 180 * S + 10 * MIN - 1)).toBe(true);
    expect(engine.isHostQuiet("youtube.com", 180 * S + 10 * MIN)).toBe(false);
  });

  it("tab_left (no extension) asks after 3 minutes away from the REBOT tab, then welcomes them back", () => {
    const { engine, screen, run } = setup();
    screen("tab_left", true, 0);
    screen("tab_left", false, 20 * S); // a quick look elsewhere
    expect(run(0, 100 * S)).toBeNull();
    screen("tab_left", true, 100 * S);
    const asked = run(100 * S, 400 * S);
    expect(asked).toMatchObject({ at: 280 * S, event: { checkIn: { family: "site", signal: "tab_left" } } });
    expect((asked?.event as { checkIn: { host?: string } }).checkIn.host).toBeUndefined();
    screen("tab_left", false, 300 * S);
    expect(run(300 * S, 304 * S)).toBeNull();
    expect(run(305 * S, 305 * S)?.event).toMatchObject({ kind: "welcome_back", family: "site" });
    expect(engine.openCheckIn).toBeNull();
  });

  it("a camera that stops keeps the screen's signals, and the other way round", () => {
    const { engine, cam, screen, run } = setup();
    screen("site", true, 0, "youtube.com");
    cam("away", true, 0);
    engine.clearSignals("camera");
    expect(run(0, 180 * S)?.event).toMatchObject({ checkIn: { family: "site" } });

    const other = setup();
    other.screen("site", true, 0, "youtube.com");
    other.cam("away", true, 0);
    other.engine.clearSignals("screen");
    expect(other.run(0, 180 * S)?.event).toMatchObject({ checkIn: { family: "away" } });
  });

  it("stopping Screen Watch stops waiting for a tab-left welcome back, but not for an away one", () => {
    const { engine, screen, run } = setup();
    screen("tab_left", true, 0);
    expect(run(0, 180 * S)?.event.kind).toBe("check_in");
    engine.clearSignals("camera"); // Focus Cam turned off: the tab-left check-in still waits
    screen("tab_left", false, 200 * S);
    expect(run(200 * S, 205 * S)?.event).toMatchObject({ kind: "welcome_back", family: "site" });
    const left = setup();
    left.screen("tab_left", true, 0);
    left.run(0, 180 * S);
    left.engine.clearSignals("screen"); // Screen Watch turned off: nobody to wait for
    expect(left.engine.openCheckIn).toBeNull(); // its question is withdrawn...
    expect(left.run(181 * S, 600 * S)).toBeNull(); // ...so no welcome back, and nothing expires later
    const away = setup();
    away.cam("away", true, 0);
    away.run(0, 180 * S);
    away.engine.clearSignals("screen");
    away.cam("away", false, 200 * S);
    expect(away.run(200 * S, 205 * S)?.event.kind).toBe("welcome_back");
  });

  it("a stopped source's open check-in is withdrawn: it doesn't block the other source or start a quiet time", () => {
    const { engine, cam, screen, run } = setup();
    screen("site", true, 0, "youtube.com");
    expect(run(0, 180 * S)?.event.checkIn.family).toBe("site");
    engine.clearSignals("screen"); // Screen Watch turned off while REBOT asks
    expect(engine.openCheckIn).toBeNull();
    expect(engine.quietUntilFor("away")).toBeLessThanOrEqual(180 * S); // no quiet time from it
    cam("away", true, 200 * S); // Focus Cam can still ask straight away
    expect(run(200 * S, 600 * S)?.event).toMatchObject({ kind: "check_in", checkIn: { family: "away" } });
    engine.clearSignals("screen"); // ...and stopping Screen Watch leaves Focus Cam's question alone
    expect(engine.openCheckIn?.family).toBe("away");
  });

  it("withdraw drops an unshown check-in without any cooldown", () => {
    const { engine, screen, run } = setup();
    screen("site", true, 0, "youtube.com");
    const opened = run(0, 180 * S)!.event.checkIn;
    expect(engine.withdraw(opened.id + 1)).toBe(false);
    expect(engine.withdraw(opened.id)).toBe(true);
    expect(engine.openCheckIn).toBeNull();
    expect(engine.quietUntilFor("site")).toBeLessThanOrEqual(180 * S);
    expect(run(181 * S, 185 * S)?.event.kind).toBe("check_in"); // still on the site: asks again
  });

  it("stopping Screen Watch re-judges eyes that look closed (the screen counts as still again)", () => {
    const { engine, cam, screen, run } = setup();
    screen("site", true, 0, "youtube.com");
    cam("head_down", true, 0);
    cam("eyes_closed", true, 0); // head down + eyes closed on a video: counts towards sleepy
    engine.clearSignals("screen"); // Screen Watch off: now it looks like reading on paper
    // The 2-minute reading allowance counts from the next tick (1 s), then the usual minute: a nap.
    expect(run(1 * S, 180 * S)).toBeNull();
    expect(run(181 * S, 181 * S)?.event.kind).toBe("check_in");
  });

  it("a studied site counts as a still screen, so reading on paper isn't called sleepy", () => {
    const { engine, cam, screen, run } = setup();
    screen("site", true, 0, "youtube.com");
    run(0, 180 * S);
    engine.respond("studying", 180 * S);
    cam("head_down", true, 200 * S);
    cam("eyes_closed", true, 200 * S);
    expect(run(200 * S, 400 * S)?.event.kind).toBeUndefined();
  });
});
