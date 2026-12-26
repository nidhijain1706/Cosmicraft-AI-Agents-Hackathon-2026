import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  BehaviorPlayer,
  IDLE_POSE,
  transitionMsFor,
  useBehaviorPlayer,
  type PlayerState,
  type Scheduler,
  type SoundSink,
} from "@/lib/keyframePlayer";
import {
  EXPRESSION_TOUR_BEHAVIOR,
  REMATCH_INVITE_BEHAVIOR,
  SAFE_FALLBACK_BEHAVIOR,
} from "@/lib/sampleBehaviors";
import { SoundSynth } from "@/lib/soundSynth";
import { render } from "@/test/render";
import type { BehaviorJSON, Keyframe, SoundPreset } from "@/types/rebot";

function sink() {
  return {
    play: vi.fn<(preset: SoundPreset) => unknown>(),
    stopAll: vi.fn<() => void>(),
  } satisfies SoundSink;
}

function behavior(id: string, keyframes: Partial<Keyframe>[], dialogue = "Hi"): BehaviorJSON {
  return {
    behavior_id: id,
    name: id,
    version: "1.0",
    trigger: { type: "manual_studio", condition: "test" },
    mood_tag: "test",
    dialogue,
    keyframes: keyframes.map((k) => ({
      eyes: "neutral",
      tilt_deg: 0,
      color: "#38BDF8",
      sound: "none",
      duration_ms: 500,
      ...k,
    })) as Keyframe[],
  };
}

/** Records every state the player emits, stamped with fake time. */
function record(player: BehaviorPlayer) {
  const start = Date.now();
  const log: { t: number; state: PlayerState }[] = [];
  player.subscribe(() => log.push({ t: Date.now() - start, state: player.getState() }));
  return log;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("BehaviorPlayer sequencing", () => {
  it("plays keyframes in order, for exactly their duration_ms, then returns to idle", () => {
    const sound = sink();
    const player = new BehaviorPlayer({ sound });
    const log = record(player);

    player.play(REMATCH_INVITE_BEHAVIOR);
    vi.advanceTimersByTime(449);
    expect(player.getState().keyframeIndex).toBe(0);
    vi.advanceTimersByTime(1);
    expect(player.getState().keyframeIndex).toBe(1);
    vi.runAllTimers();

    expect(
      log.map(({ t, state }) => [t, state.keyframeIndex, state.pose.eyes, state.pose.tiltDeg, state.pose.color]),
    ).toEqual([
      [0, 0, "curious", -10, "#38BDF8"],
      [450, 1, "excited", 12, "#F59E0B"],
      [1200, 2, "happy", 0, "#34D399"],
      [1700, -1, "neutral", 0, "#38BDF8"],
    ]);
    expect(player.getState()).toMatchObject({ status: "idle", behaviorId: null, speaking: false });
    expect(player.getState().pose).toEqual(IDLE_POSE);
    expect(player.hasPendingTimer).toBe(false);
  });

  it("fires each keyframe's sound at the moment that keyframe starts", () => {
    const sound = sink();
    const player = new BehaviorPlayer({ sound });
    player.play(REMATCH_INVITE_BEHAVIOR);
    expect(sound.play.mock.calls).toEqual([["chirp"]]);
    vi.advanceTimersByTime(450);
    expect(sound.play.mock.calls).toEqual([["chirp"], ["fanfare"]]);
    vi.runAllTimers();
    // The third keyframe is "none": no extra call.
    expect(sound.play.mock.calls).toEqual([["chirp"], ["fanfare"]]);
  });

  it("eases into each keyframe over half its duration, within 150-450 ms", () => {
    expect(transitionMsFor(250)).toBe(150);
    expect(transitionMsFor(500)).toBe(250);
    expect(transitionMsFor(5000)).toBe(450);
    const player = new BehaviorPlayer({ sound: null });
    player.play(REMATCH_INVITE_BEHAVIOR);
    expect(player.getState().pose.transitionMs).toBe(225);
  });

  it("reports speaking only while a behavior with dialogue plays", () => {
    const player = new BehaviorPlayer({ sound: null });
    player.play(behavior("talk", [{}], "Hello!"));
    expect(player.getState().speaking).toBe(true);
    player.play(behavior("quiet", [{}], "   "));
    expect(player.getState().speaking).toBe(false);
  });

  it("accepts an injected scheduler for fully deterministic playback", () => {
    const queue: { fn: () => void; ms: number }[] = [];
    const scheduler: Scheduler = {
      setTimeout: (fn, ms) => queue.push({ fn, ms }),
      clearTimeout: vi.fn(),
    };
    const player = new BehaviorPlayer({ sound: null, scheduler });
    player.play(SAFE_FALLBACK_BEHAVIOR);
    expect(queue.map((q) => q.ms)).toEqual([450]);
    queue.shift()?.fn();
    expect(player.getState().keyframeIndex).toBe(1);
    expect(queue.map((q) => q.ms)).toEqual([450]);
    queue.shift()?.fn();
    expect(player.getState().status).toBe("idle");
    expect(queue).toHaveLength(0);
  });
});

describe("BehaviorPlayer interruption", () => {
  it("cancels the old behavior and silences it when a new one arrives", () => {
    const sound = sink();
    const player = new BehaviorPlayer({ sound });
    const log = record(player);

    player.play(EXPRESSION_TOUR_BEHAVIOR);
    vi.advanceTimersByTime(1000); // into keyframe 1 of 6
    const stopsBefore = sound.stopAll.mock.calls.length;
    player.play(REMATCH_INVITE_BEHAVIOR);

    expect(sound.stopAll.mock.calls.length).toBe(stopsBefore + 1);
    expect(vi.getTimerCount()).toBe(1);
    const cut = log.length - 1;
    vi.runAllTimers();

    const after = log.slice(cut).map(({ state }) => state.behaviorId);
    expect(after).toEqual(["beh_rematch_01", "beh_rematch_01", "beh_rematch_01", null]);
    expect(player.getState().status).toBe("idle");
  });

  it("handles a burst of rapid behaviors with a single timer and no overlap", () => {
    const sound = sink();
    const player = new BehaviorPlayer({ sound });
    const burst = Array.from({ length: 20 }, (_, i) =>
      behavior(`burst_${i}`, [{ eyes: "happy", sound: "chirp" }, { eyes: "sad" }]),
    );
    for (const b of burst) {
      player.play(b);
      expect(vi.getTimerCount()).toBe(1);
    }
    expect(player.getState().behaviorId).toBe("burst_19");

    // Every new sound is preceded by stopping the previous one.
    const stopOrder = sound.stopAll.mock.invocationCallOrder;
    const playOrder = sound.play.mock.invocationCallOrder;
    expect(playOrder).toHaveLength(20);
    playOrder.forEach((order, i) => expect(stopOrder[i]).toBeLessThan(order));

    vi.runAllTimers();
    expect(player.getState().status).toBe("idle");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ignores a stale timer callback that fires after an interruption", () => {
    const callbacks: (() => void)[] = [];
    const scheduler: Scheduler = {
      setTimeout: (fn) => callbacks.push(fn),
      clearTimeout: () => undefined, // Pretend clearing failed.
    };
    const player = new BehaviorPlayer({ sound: null, scheduler });
    player.play(EXPRESSION_TOUR_BEHAVIOR);
    player.play(SAFE_FALLBACK_BEHAVIOR);
    callbacks[0](); // Stale "next keyframe" callback from the tour.
    expect(player.getState()).toMatchObject({ behaviorId: "beh_safe_fallback_01", keyframeIndex: 0 });

    // A stale "last keyframe ended" callback must not end the new behavior
    // or drop its pending timer.
    player.play(behavior("one_frame_a", [{ eyes: "wink" }]));
    const staleFinish = callbacks.at(-1) as () => void;
    player.play(behavior("one_frame_b", [{ eyes: "sad" }]));
    staleFinish();
    expect(player.getState()).toMatchObject({
      status: "playing",
      behaviorId: "one_frame_b",
      keyframeIndex: 0,
    });
    expect(player.hasPendingTimer).toBe(true);
  });

  it("stop() returns to idle, clears the timer and silences sound", () => {
    const sound = sink();
    const player = new BehaviorPlayer({ sound });
    player.play(REMATCH_INVITE_BEHAVIOR);
    player.stop();
    expect(player.getState().status).toBe("idle");
    expect(player.getState().pose).toEqual(IDLE_POSE);
    expect(vi.getTimerCount()).toBe(0);
    expect(sound.stopAll).toHaveBeenCalled();
  });
});

describe("BehaviorPlayer input safety", () => {
  it("clamps tilt and duration to the Tester limits", () => {
    const player = new BehaviorPlayer({ sound: null });
    player.play(behavior("wild", [{ tilt_deg: 90, duration_ms: 10 }, { tilt_deg: -90, duration_ms: 99999 }]));
    expect(player.getState().pose.tiltDeg).toBe(25);
    vi.advanceTimersByTime(249);
    expect(player.getState().keyframeIndex).toBe(0);
    vi.advanceTimersByTime(1);
    expect(player.getState().pose.tiltDeg).toBe(-25);
    vi.advanceTimersByTime(4999);
    expect(player.getState().keyframeIndex).toBe(1);
    vi.advanceTimersByTime(1);
    expect(player.getState().status).toBe("idle");
  });

  it("falls back on unknown eyes, sounds and colors", () => {
    const sound = sink();
    const player = new BehaviorPlayer({ sound });
    player.play(
      behavior("bad", [
        { color: "#a78bfa" },
        { eyes: "angry" as never, sound: "kaboom" as never, color: "red" },
      ]),
    );
    expect(player.getState().pose.color).toBe("#A78BFA");
    vi.advanceTimersByTime(500);
    expect(player.getState().pose).toMatchObject({ eyes: "neutral", color: "#A78BFA" });
    expect(sound.play).not.toHaveBeenCalled();
  });

  it("skips keyframes that are not objects instead of throwing", () => {
    const player = new BehaviorPlayer({ sound: null });
    const valid = behavior("ok", [{ eyes: "happy", duration_ms: 400 }]).keyframes[0];
    const messy = { ...behavior("messy", []), keyframes: [null, valid, 7, "x"] as unknown as Keyframe[] };
    expect(() => player.play(messy)).not.toThrow();
    expect(player.getState()).toMatchObject({ status: "playing", keyframeIndex: 0 });
    expect(player.getState().pose.eyes).toBe("happy");
    vi.advanceTimersByTime(400);
    expect(player.getState().status).toBe("idle");

    expect(() => player.play({ ...messy, keyframes: [null] as unknown as Keyframe[] })).not.toThrow();
    expect(player.getState().status).toBe("idle");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("plays at most 12 keyframes", () => {
    const player = new BehaviorPlayer({ sound: null });
    player.play(behavior("long", Array.from({ length: 20 }, () => ({ duration_ms: 250 }))));
    vi.advanceTimersByTime(250 * 11);
    expect(player.getState().keyframeIndex).toBe(11);
    vi.advanceTimersByTime(250);
    expect(player.getState().status).toBe("idle");
  });

  it("goes straight to idle for a behavior without keyframes", () => {
    const player = new BehaviorPlayer({ sound: null });
    player.play(REMATCH_INVITE_BEHAVIOR);
    player.play(behavior("empty", []));
    expect(player.getState().status).toBe("idle");
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("BehaviorPlayer without sound", () => {
  const timeline = (player: BehaviorPlayer) => {
    const log = record(player);
    player.play(REMATCH_INVITE_BEHAVIOR);
    vi.runAllTimers();
    return log.map(({ t, state }) => [t, state.pose.eyes, state.pose.tiltDeg, state.pose.color]);
  };

  it("animates identically with no sound sink, a throwing sink, or a muted synth", () => {
    const reference = timeline(new BehaviorPlayer({ sound: sink() }));

    expect(timeline(new BehaviorPlayer({ sound: null }))).toEqual(reference);

    const throwing: SoundSink = {
      play: () => {
        throw new Error("audio exploded");
      },
      stopAll: () => {
        throw new Error("audio exploded");
      },
    };
    expect(timeline(new BehaviorPlayer({ sound: throwing }))).toEqual(reference);

    const muted = new SoundSynth({ storage: null });
    muted.setMuted(true);
    const play = vi.spyOn(muted, "play");
    expect(timeline(new BehaviorPlayer({ sound: muted }))).toEqual(reference);
    expect(play.mock.results.map((r) => r.value)).toEqual([false, false]);

    // Default environment: happy-dom has no Web Audio at all.
    const unavailable = new SoundSynth({ storage: null });
    unavailable.unlock();
    expect(unavailable.getSnapshot().status).toBe("unavailable");
    expect(timeline(new BehaviorPlayer({ sound: unavailable }))).toEqual(reference);
  });
});

// ---------------------------------------------------------------------------
// React hook
// ---------------------------------------------------------------------------

function Probe({ behavior, sound }: { behavior?: BehaviorJSON | null; sound?: SoundSink | null }) {
  const player = useBehaviorPlayer(behavior, { sound });
  return (
    <output
      data-testid="probe"
      data-status={player.status}
      data-eyes={player.pose.eyes}
      data-index={player.keyframeIndex}
      data-behavior={player.behaviorId ?? "none"}
    />
  );
}

const probe = () => document.querySelector("[data-testid=probe]") as HTMLElement;

async function advance(ms: number) {
  const { act } = await import("react");
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe("useBehaviorPlayer", () => {
  it("plays a behavior passed as a prop and returns to idle", async () => {
    const sound = sink();
    render(<Probe behavior={REMATCH_INVITE_BEHAVIOR} sound={sound} />);
    expect(probe().dataset).toMatchObject({ status: "playing", eyes: "curious", index: "0" });
    await advance(450);
    expect(probe().dataset).toMatchObject({ eyes: "excited", index: "1" });
    await advance(1250);
    expect(probe().dataset).toMatchObject({ status: "idle", eyes: "neutral", index: "-1" });
  });

  it("switches to a newer behavior mid-playback without stale frames", async () => {
    const sound = sink();
    const view = render(<Probe behavior={EXPRESSION_TOUR_BEHAVIOR} sound={sound} />);
    await advance(1000);
    view.rerender(<Probe behavior={SAFE_FALLBACK_BEHAVIOR} sound={sound} />);
    expect(probe().dataset).toMatchObject({ behavior: "beh_safe_fallback_01", eyes: "happy" });
    expect(vi.getTimerCount()).toBe(1);
    await advance(900);
    expect(probe().dataset).toMatchObject({ status: "idle", behavior: "none" });
    await advance(10000);
    expect(probe().dataset.status).toBe("idle");
  });

  it("does not restart when re-rendered with the same behavior object", async () => {
    const sound = sink();
    const view = render(<Probe behavior={REMATCH_INVITE_BEHAVIOR} sound={sound} />);
    await advance(450);
    view.rerender(<Probe behavior={REMATCH_INVITE_BEHAVIOR} sound={sound} />);
    expect(probe().dataset.index).toBe("1");
  });

  it("clears timers and silences sound on unmount, with no React warnings", async () => {
    const consoleError = vi.spyOn(console, "error");
    const sound = sink();
    const view = render(<Probe behavior={EXPRESSION_TOUR_BEHAVIOR} sound={sound} />);
    await advance(300);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(sound.stopAll).toHaveBeenCalled();
    await advance(10000);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("works under StrictMode's double effects", async () => {
    const consoleError = vi.spyOn(console, "error");
    const sound = sink();
    render(
      <StrictMode>
        <Probe behavior={REMATCH_INVITE_BEHAVIOR} sound={sound} />
      </StrictMode>,
    );
    expect(probe().dataset).toMatchObject({ status: "playing", index: "0" });
    expect(vi.getTimerCount()).toBe(1);
    await advance(1700);
    expect(probe().dataset.status).toBe("idle");
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("arms the shared synth's unlock listeners and releases them on unmount", () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const view = render(<Probe />);
    expect(add.mock.calls.some(([type]) => type === "pointerdown")).toBe(true);
    view.unmount();
    expect(remove.mock.calls.some(([type]) => type === "pointerdown")).toBe(true);
  });
});
