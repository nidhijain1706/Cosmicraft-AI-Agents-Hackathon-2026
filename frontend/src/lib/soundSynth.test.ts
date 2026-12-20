import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MUTE_STORAGE_KEY, SoundSynth, type MuteStorage } from "@/lib/soundSynth";

// ---------------------------------------------------------------------------
// A recording fake of the small Web Audio surface the synth uses.
// ---------------------------------------------------------------------------

class FakeParam {
  value = 1;
  calls: [string, ...number[]][] = [];
  setValueAtTime(v: number, t: number) {
    this.value = v;
    this.calls.push(["set", v, t]);
  }
  linearRampToValueAtTime(v: number, t: number) {
    this.calls.push(["linear", v, t]);
  }
  exponentialRampToValueAtTime(v: number, t: number) {
    this.calls.push(["exp", v, t]);
  }
  cancelScheduledValues(t: number) {
    this.calls.push(["cancel", t]);
  }
}

class FakeNode {
  connected: unknown[] = [];
  disconnected = false;
  connect(node: unknown) {
    this.connected.push(node);
  }
  disconnect() {
    this.disconnected = true;
  }
}

class FakeGain extends FakeNode {
  gain = new FakeParam();
}

class FakeOscillator extends FakeNode {
  type = "sine";
  frequency = new FakeParam();
  startedAt: number | null = null;
  stoppedAt: number[] = [];
  onended: (() => void) | null = null;
  start(t: number) {
    this.startedAt = t;
  }
  stop(t: number) {
    this.stoppedAt.push(t);
  }
}

type ResumeBehavior = "run" | "reject" | "stay-suspended" | "pending";

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  static resumeBehavior: ResumeBehavior = "run";
  static throwOnCreate = false;
  static initialState: AudioContextState = "suspended";

  state: AudioContextState = FakeAudioContext.initialState;
  currentTime = 5;
  destination = new FakeNode();
  onstatechange: (() => void) | null = null;
  gains: FakeGain[] = [];
  oscillators: FakeOscillator[] = [];
  resumeCalls = 0;
  closed = false;
  releaseResume: (() => void) | null = null;

  constructor() {
    if (FakeAudioContext.throwOnCreate) throw new Error("not allowed");
    FakeAudioContext.instances.push(this);
  }
  createGain() {
    const g = new FakeGain();
    this.gains.push(g);
    return g;
  }
  createOscillator() {
    const o = new FakeOscillator();
    this.oscillators.push(o);
    return o;
  }
  resume() {
    this.resumeCalls += 1;
    switch (FakeAudioContext.resumeBehavior) {
      case "reject":
        return Promise.reject(new DOMException("blocked", "NotAllowedError"));
      case "stay-suspended":
        return Promise.resolve();
      case "pending":
        return new Promise<void>((resolve) => {
          this.releaseResume = () => {
            this.state = "running";
            resolve();
          };
        });
      default:
        this.state = "running";
        return Promise.resolve();
    }
  }
  close() {
    this.closed = true;
    this.state = "closed";
    return Promise.resolve();
  }
}

const ctorOf = () => FakeAudioContext as unknown as new () => AudioContext;

function memoryStorage(initial: Record<string, string> = {}): MuteStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = v;
    },
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

/** A synth wired to the fake context, unlocked through a real DOM event. */
async function unlockedSynth(storage: MuteStorage | null = null) {
  const synth = new SoundSynth({ getAudioContextClass: ctorOf, storage });
  const target = new EventTarget();
  synth.attach(target);
  target.dispatchEvent(new Event("pointerdown"));
  await flush();
  const ctx = FakeAudioContext.instances.at(-1) as FakeAudioContext;
  return { synth, ctx, target };
}

beforeEach(() => {
  FakeAudioContext.instances = [];
  FakeAudioContext.resumeBehavior = "run";
  FakeAudioContext.throwOnCreate = false;
  FakeAudioContext.initialState = "suspended";
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------

describe("SoundSynth autoplay handling", () => {
  it("creates no AudioContext and plays nothing before a user gesture", () => {
    const synth = new SoundSynth({ getAudioContextClass: ctorOf, storage: null });
    expect(synth.getSnapshot()).toEqual({ muted: false, status: "locked" });
    expect(synth.play("chime")).toBe(false);
    expect(FakeAudioContext.instances).toHaveLength(0);
  });

  it("unlocks on the first gesture, then stops listening", async () => {
    const { synth, ctx, target } = await unlockedSynth();
    expect(FakeAudioContext.instances).toHaveLength(1);
    expect(ctx.resumeCalls).toBe(1);
    expect(synth.getSnapshot().status).toBe("ready");

    target.dispatchEvent(new Event("keydown"));
    await flush();
    expect(ctx.resumeCalls).toBe(1);
    expect(FakeAudioContext.instances).toHaveLength(1);
  });

  it("stops listening for gestures when the context is created already running", () => {
    FakeAudioContext.initialState = "running";
    const synth = new SoundSynth({ getAudioContextClass: ctorOf, storage: null });
    const target = new EventTarget();
    const removed = vi.spyOn(target, "removeEventListener");
    synth.attach(target);
    target.dispatchEvent(new Event("pointerdown"));
    expect(synth.getSnapshot().status).toBe("ready");
    expect(FakeAudioContext.instances[0].resumeCalls).toBe(0);
    expect(removed).toHaveBeenCalledTimes(5);

    // Later gestures no longer reach the synth.
    const unlock = vi.spyOn(synth, "unlock");
    target.dispatchEvent(new Event("keydown"));
    expect(unlock).not.toHaveBeenCalled();
  });

  it("schedules the gesture's own sound while resume() is still pending", async () => {
    FakeAudioContext.resumeBehavior = "pending";
    const synth = new SoundSynth({ getAudioContextClass: ctorOf, storage: null });
    const target = new EventTarget();
    synth.attach(target);
    target.dispatchEvent(new Event("click"));
    expect(synth.getSnapshot().status).toBe("unlocking");
    expect(synth.play("chirp")).toBe(true);

    FakeAudioContext.instances[0].releaseResume?.();
    await flush();
    expect(synth.getSnapshot().status).toBe("ready");
  });

  it("reports blocked autoplay without throwing and retries on the next gesture", async () => {
    FakeAudioContext.resumeBehavior = "reject";
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const { synth, ctx, target } = await unlockedSynth();
      expect(synth.getSnapshot().status).toBe("blocked");
      expect(synth.play("alert")).toBe(false);
      expect(ctx.oscillators).toHaveLength(0);

      FakeAudioContext.resumeBehavior = "run";
      target.dispatchEvent(new Event("pointerdown"));
      await flush();
      expect(ctx.resumeCalls).toBe(2);
      expect(synth.getSnapshot().status).toBe("ready");
      expect(synth.play("alert")).toBe(true);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("ignores events that are not real user activation (Escape, synthetic events)", () => {
    const activation = { isActive: false };
    Object.defineProperty(navigator, "userActivation", { configurable: true, value: activation });
    try {
      const synth = new SoundSynth({ getAudioContextClass: ctorOf, storage: null });
      const target = new EventTarget();
      synth.attach(target);
      target.dispatchEvent(new Event("keydown"));
      expect(FakeAudioContext.instances).toHaveLength(0);
      expect(synth.getSnapshot().status).toBe("locked");

      activation.isActive = true;
      target.dispatchEvent(new Event("keydown"));
      expect(FakeAudioContext.instances).toHaveLength(1);
    } finally {
      delete (navigator as { userActivation?: unknown }).userActivation;
    }
  });

  it("calls resume() again on the next gesture if the first never settles", () => {
    FakeAudioContext.resumeBehavior = "pending";
    const synth = new SoundSynth({ getAudioContextClass: ctorOf, storage: null });
    const target = new EventTarget();
    synth.attach(target);
    target.dispatchEvent(new Event("pointerdown"));
    target.dispatchEvent(new Event("pointerdown"));
    expect(FakeAudioContext.instances).toHaveLength(1);
    expect(FakeAudioContext.instances[0].resumeCalls).toBe(2);
  });

  it.each(["reject", "stay-suspended"] as const)(
    "drops sounds queued while unlocking when resume() ends %s, so they never play late",
    async (behavior) => {
      FakeAudioContext.resumeBehavior = behavior;
      const synth = new SoundSynth({ getAudioContextClass: ctorOf, storage: null });
      const target = new EventTarget();
      synth.attach(target);
      target.dispatchEvent(new Event("click"));
      expect(synth.getSnapshot().status).toBe("unlocking");
      expect(synth.play("fanfare")).toBe(true);
      const ctx = FakeAudioContext.instances[0];
      const queued = [...ctx.oscillators];
      const [master, ...rest] = ctx.gains;
      const bus = rest.find((g) => g.connected.includes(master)) as FakeGain;
      expect(bus).toBeDefined();

      await flush();
      expect(synth.getSnapshot().status).toBe("blocked");
      expect(synth.activeVoiceCount).toBe(0);
      // Stopped and cut off right away (no wall-clock fade: a suspended context's clock is frozen).
      expect(bus.disconnected).toBe(true);
      for (const osc of queued) expect(osc.stoppedAt).toContain(0);

      // A later successful gesture starts fresh: nothing old is replayed.
      FakeAudioContext.resumeBehavior = "run";
      target.dispatchEvent(new Event("pointerdown"));
      await flush();
      expect(synth.getSnapshot().status).toBe("ready");
      expect(ctx.oscillators).toHaveLength(queued.length);
      expect(synth.activeVoiceCount).toBe(0);
    },
  );

  it("treats a resume() that leaves the context suspended as blocked", async () => {
    FakeAudioContext.resumeBehavior = "stay-suspended";
    const { synth } = await unlockedSynth();
    expect(synth.getSnapshot().status).toBe("blocked");
    expect(synth.play("boop")).toBe(false);
  });

  it("reports unavailable audio when Web Audio is missing", async () => {
    const synth = new SoundSynth({ getAudioContextClass: () => undefined, storage: null });
    const target = new EventTarget();
    synth.attach(target);
    expect(() => target.dispatchEvent(new Event("pointerdown"))).not.toThrow();
    await flush();
    expect(synth.getSnapshot().status).toBe("unavailable");
    expect(synth.play("chime")).toBe(false);
  });

  it("reports unavailable audio when the AudioContext constructor throws", () => {
    FakeAudioContext.throwOnCreate = true;
    const synth = new SoundSynth({ getAudioContextClass: ctorOf, storage: null });
    expect(() => synth.unlock()).not.toThrow();
    expect(synth.getSnapshot().status).toBe("unavailable");
    expect(synth.play("chime")).toBe(false);
  });

  it("is unavailable in a browser without Web Audio (happy-dom has none)", () => {
    expect("AudioContext" in globalThis).toBe(false);
    const synth = new SoundSynth({ storage: null });
    synth.unlock();
    expect(synth.getSnapshot().status).toBe("unavailable");
    expect(synth.play("fanfare")).toBe(false);
  });

  it("reference-counts gesture listeners", () => {
    const synth = new SoundSynth({ getAudioContextClass: ctorOf, storage: null });
    const target = new EventTarget();
    const remove = vi.spyOn(target, "removeEventListener");
    const releaseA = synth.attach(target);
    const releaseB = synth.attach(target);
    releaseA();
    releaseA(); // A second call is a no-op.
    expect(remove).not.toHaveBeenCalled();
    releaseB();
    expect(remove).toHaveBeenCalled();
    target.dispatchEvent(new Event("pointerdown"));
    expect(FakeAudioContext.instances).toHaveLength(0);
  });
});

describe("SoundSynth presets", () => {
  it.each(["chime", "chirp", "boop", "fanfare", "sigh", "alert"] as const)(
    "schedules %s as enveloped oscillators",
    async (preset) => {
      const { synth, ctx } = await unlockedSynth();
      expect(synth.play(preset)).toBe(true);
      expect(ctx.oscillators.length).toBeGreaterThan(0);
      for (const osc of ctx.oscillators) {
        expect(osc.startedAt).toBeGreaterThanOrEqual(ctx.currentTime);
        expect(osc.stoppedAt[0]).toBeGreaterThan(osc.startedAt as number);
        // Every tone starts from (near) silence: no click.
        expect(osc.connected[0]).toBeInstanceOf(FakeGain);
        const env = osc.connected[0] as FakeGain;
        expect(env.gain.calls[0]).toEqual(["set", 0.0001, osc.startedAt]);
      }
      expect(synth.activeVoiceCount).toBe(1);
    },
  );

  it("ignores 'none' and unknown presets", async () => {
    const { synth, ctx } = await unlockedSynth();
    expect(synth.play("none")).toBe(false);
    expect(synth.play("kaboom")).toBe(false);
    expect(ctx.oscillators).toHaveLength(0);
  });

  it("fades out the previous sound before starting a new one", async () => {
    const { synth, ctx } = await unlockedSynth();
    synth.play("chime");
    const firstBus = ctx.gains[1]; // gains[0] is the master volume.
    const firstOscillators = [...ctx.oscillators];

    ctx.currentTime = 6;
    synth.play("chirp");

    expect(firstBus.gain.calls).toContainEqual(["linear", 0, 6.03]);
    for (const osc of firstOscillators) {
      expect(osc.stoppedAt.at(-1)).toBeCloseTo(6.04);
      expect(osc.onended).toBeNull();
    }
    expect(synth.activeVoiceCount).toBe(1);
  });

  it("never throws if the audio graph fails mid-play", async () => {
    const { synth, ctx } = await unlockedSynth();
    ctx.createOscillator = () => {
      throw new Error("graph broken");
    };
    expect(() => synth.play("boop")).not.toThrow();
    expect(synth.play("boop")).toBe(false);
  });

  it("disconnects a voice once all its tones end", async () => {
    const { synth, ctx } = await unlockedSynth();
    synth.play("chirp");
    const bus = ctx.gains[1];
    for (const osc of ctx.oscillators) osc.onended?.();
    expect(bus.disconnected).toBe(true);
    expect(synth.activeVoiceCount).toBe(0);
  });
});

describe("SoundSynth tones", () => {
  it("plays one enveloped sine at the requested pitch and length", async () => {
    const { synth, ctx } = await unlockedSynth();
    expect(synth.playTone(440, 500)).toBe(true);
    expect(ctx.oscillators).toHaveLength(1);
    const [osc] = ctx.oscillators;
    expect(osc.type).toBe("sine");
    expect(osc.frequency.calls[0]).toEqual(["set", 440, osc.startedAt]);
    expect(osc.stoppedAt[0]).toBeCloseTo((osc.startedAt as number) + 0.5 + 0.02);
    const env = osc.connected[0] as FakeGain;
    expect(env.gain.calls[0]).toEqual(["set", 0.0001, osc.startedAt]);
  });

  it("replaces the sound already playing", async () => {
    const { synth, ctx } = await unlockedSynth();
    synth.play("chime");
    synth.playTone(330, 300);
    expect(synth.activeVoiceCount).toBe(1);
    expect(ctx.oscillators.slice(0, 4).every((o) => o.onended === null)).toBe(true);
  });

  it("caps long tones at 2 seconds", async () => {
    const { synth, ctx } = await unlockedSynth();
    synth.playTone(440, 60_000);
    const [osc] = ctx.oscillators;
    expect(osc.stoppedAt[0]).toBeCloseTo((osc.startedAt as number) + 2 + 0.02);
  });

  it.each([
    [0, 300],
    [-440, 300],
    [Number.NaN, 300],
    [20_000, 300],
    [440, 0],
    [440, Number.POSITIVE_INFINITY],
  ])("rejects frequency %s Hz for %s ms", async (hz, ms) => {
    const { synth, ctx } = await unlockedSynth();
    expect(synth.playTone(hz, ms)).toBe(false);
    expect(ctx.oscillators).toHaveLength(0);
  });

  it("stays silent while muted or before audio is unlocked", async () => {
    const locked = new SoundSynth({ getAudioContextClass: ctorOf, storage: null });
    expect(locked.playTone(440, 300)).toBe(false);

    const { synth, ctx } = await unlockedSynth();
    synth.setMuted(true);
    expect(synth.playTone(440, 300)).toBe(false);
    expect(ctx.oscillators).toHaveLength(0);
  });
});

describe("SoundSynth mute", () => {
  it("silences playing sounds, blocks new ones and persists the choice", async () => {
    const storage = memoryStorage();
    const { synth, ctx } = await unlockedSynth(storage);
    const listener = vi.fn();
    synth.subscribe(listener);

    synth.play("fanfare");
    synth.setMuted(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(synth.getSnapshot().muted).toBe(true);
    expect(storage.data[MUTE_STORAGE_KEY]).toBe("1");
    expect(synth.activeVoiceCount).toBe(0);
    expect(ctx.oscillators.every((o) => o.stoppedAt.length >= 2)).toBe(true);

    const before = ctx.oscillators.length;
    expect(synth.play("chime")).toBe(false);
    expect(ctx.oscillators).toHaveLength(before);

    synth.toggleMuted();
    expect(synth.getSnapshot().muted).toBe(false);
    expect(storage.data[MUTE_STORAGE_KEY]).toBe("0");
    expect(synth.play("chime")).toBe(true);
  });

  it("restores the saved preference", () => {
    const synth = new SoundSynth({
      getAudioContextClass: ctorOf,
      storage: memoryStorage({ [MUTE_STORAGE_KEY]: "1" }),
    });
    expect(synth.getSnapshot().muted).toBe(true);
  });

  it("keeps working when storage throws (for example private mode)", () => {
    const broken: MuteStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    const synth = new SoundSynth({ getAudioContextClass: ctorOf, storage: broken });
    expect(synth.getSnapshot().muted).toBe(false);
    expect(() => synth.setMuted(true)).not.toThrow();
    expect(synth.getSnapshot().muted).toBe(true);
  });

  it("does not notify when the value does not change", () => {
    const synth = new SoundSynth({ getAudioContextClass: ctorOf, storage: null });
    const listener = vi.fn();
    synth.subscribe(listener);
    synth.setMuted(false);
    expect(listener).not.toHaveBeenCalled();
  });

  it("closes the context on dispose", async () => {
    const { synth, ctx } = await unlockedSynth();
    synth.dispose();
    expect(ctx.closed).toBe(true);
    expect(synth.play("chime")).toBe(false);
  });
});
