/**
 * Zero-dependency Web Audio synth for REVA's sound presets (PRD FR-04).
 *
 * Browser autoplay rules (PRD 11.2):
 * - No `AudioContext` is created until the first user gesture, so the browser
 *   never logs an autoplay warning on page load.
 * - Until audio is unlocked, muted, blocked or unavailable, `play()` is a
 *   silent no-op that returns `false`. Callers keep animating either way.
 * - Nothing here throws: every Web Audio call is guarded.
 *
 * Starting a new sound first fades out the one still playing (about 30 ms),
 * so interrupted behaviors never stack or click.
 */

import { SOUND_PRESETS, type SoundPreset } from "@/types/reva";

/**
 * - `locked`: waiting for the first user gesture.
 * - `unlocking`: a gesture happened and `resume()` is pending.
 * - `ready`: the context is running.
 * - `blocked`: the browser refused to start audio (retried on the next gesture).
 * - `unavailable`: no Web Audio support.
 */
export type AudioStatus = "locked" | "unlocking" | "ready" | "blocked" | "unavailable";

export interface SoundSynthSnapshot {
  muted: boolean;
  status: AudioStatus;
}

/** Minimal storage surface, so tests and private-mode browsers can swap it. */
export type MuteStorage = Pick<Storage, "getItem" | "setItem">;

export interface SoundSynthOptions {
  /** Returns the AudioContext constructor, or `undefined` if unsupported. */
  getAudioContextClass?: () => (new () => AudioContext) | undefined;
  /** Where the mute preference is persisted. `null` disables persistence. */
  storage?: MuteStorage | null;
  /** Master volume in [0, 1]. Kept low: REVA should never be intrusive. */
  volume?: number;
}

export const MUTE_STORAGE_KEY = "reva:sound-muted";

/** Events browsers accept as user activation for starting audio. */
const UNLOCK_EVENTS = ["pointerdown", "pointerup", "keydown", "touchend", "click"] as const;

const FADE_OUT_S = 0.03;

/** `playTone()` bounds: audible, gentle pitches and short notes only. */
const MIN_TONE_HZ = 50;
const MAX_TONE_HZ = 4000;
const MAX_TONE_MS = 2000;

interface Voice {
  bus: GainNode;
  sources: OscillatorNode[];
}

interface ToneSpec {
  type: OscillatorType;
  /** Start frequency in Hz. */
  freq: number;
  /** Optional glide target in Hz. */
  to?: number;
  /** Offset from the sound's start, in seconds. */
  at: number;
  /** Length in seconds. */
  dur: number;
  /** Peak gain in [0, 1]. */
  peak: number;
  /** Attack time in seconds. */
  attack?: number;
}

/** Each preset is a short list of enveloped oscillator tones. */
const RECIPES: Record<Exclude<SoundPreset, "none">, ToneSpec[]> = {
  // Soft two-note bell: A5 then E6, each with a quiet octave partial.
  chime: [
    { type: "sine", freq: 880, at: 0, dur: 0.9, peak: 0.5 },
    { type: "sine", freq: 1760, at: 0, dur: 0.45, peak: 0.12 },
    { type: "sine", freq: 1318.5, at: 0.14, dur: 1.0, peak: 0.45 },
    { type: "sine", freq: 2637, at: 0.14, dur: 0.5, peak: 0.1 },
  ],
  // Two quick rising bird-like sweeps.
  chirp: [
    { type: "sine", freq: 1200, to: 2400, at: 0, dur: 0.09, peak: 0.4 },
    { type: "sine", freq: 1400, to: 2900, at: 0.12, dur: 0.1, peak: 0.4 },
  ],
  // A friendly falling "boop".
  boop: [{ type: "sine", freq: 540, to: 260, at: 0, dur: 0.2, peak: 0.55 }],
  // Rising C-major arpeggio with a held top note.
  fanfare: [
    { type: "triangle", freq: 523.25, at: 0, dur: 0.14, peak: 0.4 },
    { type: "triangle", freq: 659.25, at: 0.11, dur: 0.14, peak: 0.4 },
    { type: "triangle", freq: 783.99, at: 0.22, dur: 0.14, peak: 0.4 },
    { type: "triangle", freq: 1046.5, at: 0.33, dur: 0.5, peak: 0.42 },
  ],
  // Slow downward glide with a soft attack.
  sigh: [{ type: "triangle", freq: 620, to: 300, at: 0, dur: 0.8, peak: 0.3, attack: 0.18 }],
  // Gentle two-tone attention cue, played twice.
  alert: [
    { type: "triangle", freq: 988, at: 0, dur: 0.13, peak: 0.35 },
    { type: "triangle", freq: 740, at: 0.16, dur: 0.13, peak: 0.35 },
    { type: "triangle", freq: 988, at: 0.34, dur: 0.13, peak: 0.35 },
    { type: "triangle", freq: 740, at: 0.5, dur: 0.13, peak: 0.35 },
  ],
};

export function isSoundPreset(value: unknown): value is SoundPreset {
  return typeof value === "string" && (SOUND_PRESETS as readonly string[]).includes(value);
}

function defaultAudioContextClass(): (new () => AudioContext) | undefined {
  if (typeof window === "undefined") return undefined;
  const scope = globalThis as typeof globalThis & {
    webkitAudioContext?: new () => AudioContext;
  };
  return scope.AudioContext ?? scope.webkitAudioContext;
}

function defaultStorage(): MuteStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    // Some privacy modes throw on access.
    return null;
  }
}

export class SoundSynth {
  private readonly getCtor: () => (new () => AudioContext) | undefined;
  private readonly storage: MuteStorage | null;
  private readonly volume: number;

  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private voices = new Set<Voice>();
  private listeners = new Set<() => void>();
  private snapshot: SoundSynthSnapshot;

  private unlockTarget: EventTarget | null = null;
  private attachCount = 0;

  constructor(options: SoundSynthOptions = {}) {
    this.getCtor = options.getAudioContextClass ?? defaultAudioContextClass;
    this.storage = options.storage === undefined ? defaultStorage() : options.storage;
    this.volume = Math.min(1, Math.max(0, options.volume ?? 0.35));
    this.snapshot = { muted: this.readMuted(), status: "locked" };
  }

  // -- Subscription (shaped for React's useSyncExternalStore) ---------------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): SoundSynthSnapshot => this.snapshot;

  // -- Unlocking -------------------------------------------------------------

  /**
   * Listen for the first user gesture to unlock audio. Reference counted:
   * every caller must call the returned function on cleanup.
   */
  attach = (target?: EventTarget): (() => void) => {
    this.attachCount += 1;
    if (!this.unlockTarget && this.snapshot.status !== "ready") {
      const resolved = target ?? (typeof window === "undefined" ? null : window);
      if (resolved) this.addUnlockListeners(resolved);
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.attachCount -= 1;
      if (this.attachCount <= 0) {
        this.attachCount = 0;
        this.removeUnlockListeners();
      }
    };
  };

  /** Create or resume the AudioContext. Call only from a user gesture. */
  unlock = (): void => {
    const status = this.snapshot.status;
    if (status === "unavailable" || status === "ready") return;

    if (!this.ctx && !this.createContext()) return;
    const ctx = this.ctx as AudioContext;

    if (ctx.state === "running") {
      // Some browsers create the context already running; no statechange
      // follows, so stop listening for gestures here too.
      this.setStatus("ready");
      this.removeUnlockListeners();
      return;
    }

    // Retried on every gesture until the context runs: resume() is idempotent,
    // and a resume() that never settles must not leave audio stuck.
    if (status !== "blocked") this.setStatus("unlocking");
    let pending: Promise<void>;
    try {
      pending = Promise.resolve(ctx.resume());
    } catch {
      this.markBlocked();
      return;
    }
    pending.then(
      () => this.syncStatusFromContext(),
      () => this.markBlocked(),
    );
  };

  // -- Playback --------------------------------------------------------------

  /**
   * Play a preset. Returns `true` if the sound was scheduled. Never throws.
   * `"none"`, unknown presets, muted, locked, blocked and unavailable audio
   * all return `false`.
   */
  play = (preset: SoundPreset | string): boolean => {
    if (!isSoundPreset(preset) || preset === "none") return false;
    return this.playSpecs(RECIPES[preset]);
  };

  /**
   * Play one soft sine tone, for example a Simon Says pad. Same rules as
   * `play()`: replaces the sound playing, never throws, and returns `false`
   * when muted, locked, blocked, unavailable or given a bad frequency/length.
   */
  playTone = (frequencyHz: number, durationMs: number): boolean => {
    if (!Number.isFinite(frequencyHz) || frequencyHz < MIN_TONE_HZ || frequencyHz > MAX_TONE_HZ) {
      return false;
    }
    if (!Number.isFinite(durationMs) || durationMs <= 0) return false;
    const dur = Math.min(durationMs, MAX_TONE_MS) / 1000;
    return this.playSpecs([{ type: "sine", freq: frequencyHz, at: 0, dur, peak: 0.45, attack: 0.02 }]);
  };

  private playSpecs(specs: readonly ToneSpec[]): boolean {
    if (this.snapshot.muted) return false;
    const { status } = this.snapshot;
    // While `unlocking`, the context accepts scheduling and starts the sound
    // as soon as resume() settles, so the gesture's own sound is not lost.
    if (status !== "ready" && status !== "unlocking") return false;
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return false;

    this.stopAll();

    try {
      const bus = ctx.createGain();
      bus.gain.value = 1;
      bus.connect(master);
      const voice: Voice = { bus, sources: [] };
      const t0 = ctx.currentTime + 0.01;
      for (const spec of specs) {
        voice.sources.push(this.scheduleTone(ctx, bus, spec, t0));
      }
      this.voices.add(voice);
      let remaining = voice.sources.length;
      const onEnded = () => {
        remaining -= 1;
        if (remaining > 0) return;
        this.voices.delete(voice);
        try {
          bus.disconnect();
        } catch {
          // Already disconnected.
        }
      };
      for (const source of voice.sources) source.onended = onEnded;
      return true;
    } catch {
      return false;
    }
  }

  /** Fade out and stop everything that is playing. Never throws. */
  stopAll = (): void => {
    const ctx = this.ctx;
    if (!ctx || this.voices.size === 0) return;
    const now = ctx.currentTime;
    for (const voice of this.voices) {
      try {
        const gain = voice.bus.gain;
        gain.cancelScheduledValues(now);
        gain.setValueAtTime(gain.value, now);
        gain.linearRampToValueAtTime(0, now + FADE_OUT_S);
      } catch {
        // Ignore: the voice is being torn down anyway.
      }
      for (const source of voice.sources) {
        source.onended = null;
        try {
          source.stop(now + FADE_OUT_S + 0.01);
        } catch {
          // Already stopped.
        }
      }
      const bus = voice.bus;
      setTimeout(
        () => {
          try {
            bus.disconnect();
          } catch {
            // Already disconnected.
          }
        },
        (FADE_OUT_S + 0.05) * 1000,
      );
    }
    this.voices.clear();
  };

  // -- Mute ------------------------------------------------------------------

  setMuted = (muted: boolean): void => {
    if (muted) this.stopAll();
    if (muted === this.snapshot.muted) return;
    this.snapshot = { ...this.snapshot, muted };
    try {
      this.storage?.setItem(MUTE_STORAGE_KEY, muted ? "1" : "0");
    } catch {
      // Quota or privacy mode: keep the in-memory value.
    }
    this.emit();
  };

  toggleMuted = (): void => this.setMuted(!this.snapshot.muted);

  /** Number of sounds still playing (for tests and diagnostics). */
  get activeVoiceCount(): number {
    return this.voices.size;
  }

  /** Stop audio, drop listeners and close the context. */
  dispose = (): void => {
    this.stopAll();
    this.removeUnlockListeners();
    this.attachCount = 0;
    const ctx = this.ctx;
    this.ctx = null;
    this.master = null;
    if (ctx) {
      try {
        void Promise.resolve(ctx.close()).catch(() => undefined);
      } catch {
        // Ignore.
      }
    }
  };

  // -- Internals -------------------------------------------------------------

  private readMuted(): boolean {
    try {
      return this.storage?.getItem(MUTE_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  }

  /**
   * Enter `blocked` and drop every queued voice. Sounds scheduled while
   * `unlocking` sit in the suspended context's frozen clock; without this, a
   * later successful gesture would play them late.
   */
  private markBlocked(): void {
    this.discardVoices();
    this.setStatus("blocked");
  }

  /** Stop and disconnect every voice at once, without a fade. */
  private discardVoices(): void {
    for (const voice of this.voices) {
      for (const source of voice.sources) {
        source.onended = null;
        try {
          source.stop(0);
        } catch {
          // Already stopped.
        }
      }
      try {
        voice.bus.disconnect();
      } catch {
        // Already disconnected.
      }
    }
    this.voices.clear();
  }

  private createContext(): boolean {
    const Ctor = this.getCtor();
    if (!Ctor) {
      this.setStatus("unavailable");
      this.removeUnlockListeners();
      return false;
    }
    try {
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = this.volume;
      master.connect(ctx.destination);
      ctx.onstatechange = () => this.syncStatusFromContext();
      this.ctx = ctx;
      this.master = master;
      return true;
    } catch {
      this.setStatus("unavailable");
      this.removeUnlockListeners();
      return false;
    }
  }

  private syncStatusFromContext(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (ctx.state === "running") {
      this.setStatus("ready");
      this.removeUnlockListeners();
    } else if (ctx.state === "closed") {
      this.setStatus("unavailable");
    } else if (this.snapshot.status !== "locked") {
      // Suspended or interrupted (for example by iOS): retry on the next gesture.
      this.markBlocked();
      if (!this.unlockTarget && this.attachCount > 0 && typeof window !== "undefined") {
        this.addUnlockListeners(window);
      }
    }
  }

  private scheduleTone(ctx: AudioContext, dest: AudioNode, spec: ToneSpec, t0: number) {
    const start = t0 + spec.at;
    const end = start + spec.dur;
    const attack = Math.min(spec.attack ?? 0.012, spec.dur / 2);

    const osc = ctx.createOscillator();
    osc.type = spec.type;
    osc.frequency.setValueAtTime(spec.freq, start);
    if (spec.to) osc.frequency.exponentialRampToValueAtTime(spec.to, end);

    // Exponential ramps cannot reach 0, so the envelope starts and ends at a
    // tiny value. That avoids clicks at both ends.
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(spec.peak, start + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, end);

    osc.connect(env);
    env.connect(dest);
    osc.start(start);
    osc.stop(end + 0.02);
    return osc;
  }

  private handleGesture = () => {
    // Some events (Escape, synthetic events) are not user activation. Creating
    // a context then would only log an autoplay warning, so wait for a real one.
    const activation =
      typeof navigator === "undefined"
        ? undefined
        : (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
    if (activation && !activation.isActive) return;
    this.unlock();
  };

  private addUnlockListeners(target: EventTarget) {
    this.unlockTarget = target;
    for (const type of UNLOCK_EVENTS) {
      target.addEventListener(type, this.handleGesture, { capture: true, passive: true });
    }
  }

  private removeUnlockListeners() {
    const target = this.unlockTarget;
    if (!target) return;
    for (const type of UNLOCK_EVENTS) {
      target.removeEventListener(type, this.handleGesture, { capture: true });
    }
    this.unlockTarget = null;
  }

  private setStatus(status: AudioStatus) {
    if (status === this.snapshot.status) return;
    this.snapshot = { ...this.snapshot, status };
    this.emit();
  }

  private emit() {
    for (const listener of [...this.listeners]) listener();
  }
}

/** App-wide synth shared by the robot, the mute toggle and the mini-games. */
export const soundSynth = new SoundSynth();
