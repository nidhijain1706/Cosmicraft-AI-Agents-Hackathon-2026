import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MUTE_STORAGE_KEY, SoundSynth, fillBrownNoise, type MuteStorage } from "@/lib/soundSynth";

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

class FakeBiquad extends FakeNode {
  type = "lowpass";
  frequency = new FakeParam();
}

class FakeBuffer {
  readonly data: Float32Array;
  constructor(
    readonly numberOfChannels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {
    this.data = new Float32Array(length);
  }
  getChannelData() {
    return this.data;
  }
}

class FakeBufferSource extends FakeNode {
  buffer: FakeBuffer | null = null;
  loop = false;
  startedAt: number | null = null;
  stoppedAt: number[] = [];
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
  buffers: FakeBuffer[] = [];
  bufferSources: FakeBufferSource[] = [];
  filters: FakeBiquad[] = [];
  sampleRate = 1000;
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
  createBuffer(channels: number, length: number, sampleRate: number) {
    const b = new FakeBuffer(channels, length, sampleRate);
    this.buffers.push(b);
    return b;
  }
  createBufferSource() {
    const s = new FakeBufferSource();
    this.bufferSources.push(s);
    return s;
  }
  createBiquadFilter() {
    const f = new FakeBiquad();
    this.filters.push(f);
    return f;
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

describe("SoundSynth ambient focus noise", () => {
  it("plays looping, low-passed brown noise that fades in, under the master volume", async () => {
    const { synth, ctx } = await unlockedSynth();
    expect(synth.startAmbient()).toBe(true);
    expect(synth.ambientPlaying).toBe(true);

    const source = ctx.bufferSources[0];
    expect(source.loop).toBe(true);
    expect(source.startedAt).toBe(ctx.currentTime);
    expect(source.buffer).toBe(ctx.buffers[0]);
    expect(ctx.buffers[0].length).toBe(4 * ctx.sampleRate);

    const filter = ctx.filters[0];
    expect(filter.type).toBe("lowpass");
    // Low-pass high enough that laptop speakers still play it (600 Hz was inaudible there).
    expect(filter.frequency.value).toBe(1500);
    expect(source.connected).toEqual([filter]);

    // Fade in from silence; the ambient gain feeds the master gain.
    const master = ctx.gains[0];
    const ambientGain = filter.connected[0] as FakeGain;
    expect(ambientGain.connected).toEqual([master]);
    expect(ambientGain.gain.calls[0]).toEqual(["set", 0, ctx.currentTime]);
    expect(ambientGain.gain.calls[1][0]).toBe("linear");
    expect(ambientGain.gain.calls[1][2]).toBeGreaterThan(ctx.currentTime);
    // Fades up to full ambient level (the master gain keeps it soft overall).
    expect(ambientGain.gain.calls[1][1]).toBe(1);
  });

  it("is idempotent and keeps playing when effect sounds play over it", async () => {
    const { synth, ctx } = await unlockedSynth();
    synth.startAmbient();
    synth.startAmbient();
    expect(ctx.bufferSources).toHaveLength(1);

    expect(synth.play("chime")).toBe(true);
    synth.stopAll();
    expect(synth.ambientPlaying).toBe(true);
    expect(ctx.bufferSources[0].stoppedAt).toEqual([]);
  });

  it("fades out on stopAmbient, then disconnects", async () => {
    const { synth, ctx } = await unlockedSynth();
    // After the unlock: `unlockedSynth` waits on a real timer.
    vi.useFakeTimers();
    synth.startAmbient();
    const source = ctx.bufferSources[0];
    const ambientGain = ctx.filters[0].connected[0] as FakeGain;

    synth.stopAmbient();
    expect(synth.ambientPlaying).toBe(false);
    expect(ambientGain.gain.calls.at(-1)?.[0]).toBe("linear");
    expect(ambientGain.gain.calls.at(-1)?.[1]).toBe(0);
    expect(source.stoppedAt[0]).toBeGreaterThan(ctx.currentTime);
    expect(source.disconnected).toBe(false);

    vi.advanceTimersByTime(1000);
    expect(source.disconnected).toBe(true);
    expect(ctx.filters[0].disconnected).toBe(true);
    expect(ambientGain.disconnected).toBe(true);
  });

  it("holds the live level when stopped mid fade-in (cancelAndHoldAtTime)", async () => {
    const { synth, ctx } = await unlockedSynth();
    synth.startAmbient();
    const param = (ctx.filters[0].connected[0] as FakeGain).gain as FakeParam & {
      cancelAndHoldAtTime?: (t: number) => void;
    };
    param.cancelAndHoldAtTime = (t: number) => {
      param.calls.push(["hold", t]);
    };
    synth.stopAmbient();
    const tail = param.calls.slice(-2);
    expect(tail[0]).toEqual(["hold", ctx.currentTime]);
    expect(tail[1][0]).toBe("linear");
    // No jump to `.value` (which can be the fade-in target, not the live level).
    expect(param.calls.filter((c) => c[0] === "set")).toHaveLength(1);
  });

  it("respects Mute: stops when muted and comes back when unmuted", async () => {
    const { synth, ctx } = await unlockedSynth();
    synth.startAmbient();
    synth.setMuted(true);
    expect(synth.ambientPlaying).toBe(false);
    expect(ctx.bufferSources[0].stoppedAt).toHaveLength(1);

    synth.setMuted(false);
    expect(synth.ambientPlaying).toBe(true);
    expect(ctx.bufferSources).toHaveLength(2);
    // The noise is generated once and reused.
    expect(ctx.buffers).toHaveLength(1);
  });

  it("doesn't start while muted, and doesn't come back after stopAmbient", async () => {
    const { synth, ctx } = await unlockedSynth();
    synth.setMuted(true);
    expect(synth.startAmbient()).toBe(false);
    expect(ctx.bufferSources).toHaveLength(0);

    synth.stopAmbient();
    synth.setMuted(false);
    expect(synth.ambientPlaying).toBe(false);
    expect(ctx.bufferSources).toHaveLength(0);
  });

  it("waits for the autoplay unlock instead of creating audio early", async () => {
    const synth = new SoundSynth({ getAudioContextClass: ctorOf, storage: null });
    const target = new EventTarget();
    synth.attach(target);
    expect(synth.startAmbient()).toBe(false);
    expect(FakeAudioContext.instances).toHaveLength(0);

    target.dispatchEvent(new Event("pointerdown"));
    await flush();
    expect(synth.getSnapshot().status).toBe("ready");
    expect(synth.ambientPlaying).toBe(true);
  });

  it("stops at once when audio gets blocked, and on dispose", async () => {
    const { synth, ctx } = await unlockedSynth();
    synth.startAmbient();
    ctx.state = "suspended";
    ctx.onstatechange?.();
    expect(synth.getSnapshot().status).toBe("blocked");
    expect(synth.ambientPlaying).toBe(false);
    expect(ctx.bufferSources[0].stoppedAt).toEqual([0]);

    const second = await unlockedSynth();
    second.synth.startAmbient();
    second.synth.dispose();
    expect(second.synth.ambientPlaying).toBe(false);
    expect(second.ctx.bufferSources[0].disconnected).toBe(true);
  });

  it("returns false instead of throwing when Web Audio fails", async () => {
    const { synth, ctx } = await unlockedSynth();
    ctx.createBufferSource = () => {
      throw new Error("boom");
    };
    expect(synth.startAmbient()).toBe(false);
    expect(synth.ambientPlaying).toBe(false);
  });
});

describe("fillBrownNoise", () => {
  it("makes a seamless loop that stays within [-0.9, 0.9]", () => {
    let seed = 1;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const data = new Float32Array(4000);
    fillBrownNoise(data, random);
    const peak = Math.max(...data.map(Math.abs));
    expect(peak).toBeCloseTo(0.9, 5);
    // The end meets the start, so looping doesn't click.
    expect(Math.abs(data[data.length - 1] - data[0])).toBeLessThan(1e-6);
    // Brown noise is smooth: neighbouring samples are close.
    const maxStep = Math.max(...data.slice(1).map((v, i) => Math.abs(v - data[i])));
    expect(maxStep).toBeLessThan(0.2);
  });

  it("handles empty and one-sample buffers", () => {
    expect(() => fillBrownNoise(new Float32Array(0))).not.toThrow();
    const one = new Float32Array(1);
    fillBrownNoise(one, () => 1);
    expect(Number.isFinite(one[0])).toBe(true);
  });
});
