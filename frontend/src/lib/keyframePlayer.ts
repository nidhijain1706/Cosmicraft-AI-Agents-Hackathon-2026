/**
 * Deterministic BehaviorJSON keyframe player (PRD FR-03).
 *
 * `BehaviorPlayer` is framework-free. It turns hardware-portable keyframes
 * into a `RobotPose` timeline and fires sounds, using a single timer at a
 * time. `useBehaviorPlayer` wraps it for React.
 *
 * Guarantees:
 * - Keyframes play in order. Each one holds for its `duration_ms`, then the
 *   robot eases back to the idle pose.
 * - A new behavior (or `stop()`) cancels the current timer and fades out its
 *   sound before anything else happens. Rapid calls never overlap (PRD 11.2).
 * - As a client-side safety net (not a change to the contract), each
 *   keyframe is clamped to the Tester's per-keyframe limits (`BEHAVIOR_LIMITS`:
 *   duration, absolute tilt, valid enums and colors) and at most 12 keyframes
 *   play. Whole-behavior rules (total duration, sound count, tilt step) are
 *   left to the backend Tester.
 */

import { useEffect, useState, useSyncExternalStore } from "react";

import { soundSynth } from "@/lib/soundSynth";
import {
  BEHAVIOR_LIMITS,
  EYE_PRESETS,
  SOUND_PRESETS,
  type BehaviorJSON,
  type EyePreset,
  type Keyframe,
  type SoundPreset,
} from "@/types/rebot";

/** What the renderer needs to draw one moment of a behavior. */
export interface RobotPose {
  eyes: EyePreset;
  /** Head tilt in degrees, within [-25, 25]. */
  tiltDeg: number;
  /** Accent and aura color, `#RRGGBB`. */
  color: string;
  /** How long the renderer should take to ease into this pose. */
  transitionMs: number;
}

export type PlayerStatus = "idle" | "playing";

export interface PlayerState {
  status: PlayerStatus;
  pose: RobotPose;
  /** True while a behavior with non-empty dialogue is playing. */
  speaking: boolean;
  /** `behavior_id` of the behavior playing, or `null` when idle. */
  behaviorId: string | null;
  /** `mood_tag` of the behavior playing, or `null` when idle. */
  moodTag: string | null;
  /** Index of the current keyframe, or `-1` when idle. */
  keyframeIndex: number;
}

/** Anything that can play preset sounds, such as `soundSynth`. */
export interface SoundSink {
  play(preset: SoundPreset): unknown;
  stopAll(): void;
}

/** Timer functions, injectable so tests can drive time deterministically. */
export interface Scheduler {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface BehaviorPlayerOptions {
  /** Where keyframe sounds go. Defaults to none (silent). */
  sound?: SoundSink | null;
  scheduler?: Scheduler;
  idlePose?: RobotPose;
}

/** REBOT's resting look: open eyes, level head, signature cyan. */
export const IDLE_POSE: RobotPose = Object.freeze({
  eyes: "neutral",
  tiltDeg: 0,
  color: "#38BDF8",
  transitionMs: 600,
});

export const IDLE_STATE: PlayerState = Object.freeze({
  status: "idle",
  pose: IDLE_POSE,
  speaking: false,
  behaviorId: null,
  moodTag: null,
  keyframeIndex: -1,
});

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;
const MIN_TRANSITION_MS = 150;
const MAX_TRANSITION_MS = 450;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Easing time into a keyframe: about half its hold time, between 150 and
 * 450 ms, so even the shortest (250 ms) keyframe settles before it ends.
 */
export function transitionMsFor(durationMs: number): number {
  return Math.round(clamp(durationMs * 0.5, MIN_TRANSITION_MS, MAX_TRANSITION_MS));
}

export interface PlayableKeyframe {
  pose: RobotPose;
  sound: SoundPreset;
  durationMs: number;
}

/**
 * Convert one keyframe into something safe to render: unknown enums fall back
 * to `neutral`/`none`, bad colors to the previous color, and numbers are
 * clamped to the Tester limits.
 */
export function toPlayableKeyframe(keyframe: Keyframe, previousColor: string): PlayableKeyframe {
  const rawDuration = Number(keyframe.duration_ms);
  const durationMs = Math.round(
    clamp(
      Number.isFinite(rawDuration) ? rawDuration : BEHAVIOR_LIMITS.minKeyframeDurationMs,
      BEHAVIOR_LIMITS.minKeyframeDurationMs,
      BEHAVIOR_LIMITS.maxKeyframeDurationMs,
    ),
  );
  const rawTilt = Number(keyframe.tilt_deg);
  const tiltDeg = clamp(
    Number.isFinite(rawTilt) ? rawTilt : 0,
    -BEHAVIOR_LIMITS.maxAbsTiltDeg,
    BEHAVIOR_LIMITS.maxAbsTiltDeg,
  );
  const eyes = (EYE_PRESETS as readonly string[]).includes(keyframe.eyes) ? keyframe.eyes : "neutral";
  const sound = (SOUND_PRESETS as readonly string[]).includes(keyframe.sound) ? keyframe.sound : "none";
  const color =
    typeof keyframe.color === "string" && HEX_COLOR.test(keyframe.color)
      ? keyframe.color.toUpperCase()
      : previousColor;
  return {
    pose: { eyes, tiltDeg, color, transitionMs: transitionMsFor(durationMs) },
    sound,
    durationMs,
  };
}

const defaultScheduler: Scheduler = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export class BehaviorPlayer {
  private state: PlayerState;
  private readonly idlePose: RobotPose;
  private readonly scheduler: Scheduler;
  private sound: SoundSink | null;
  private listeners = new Set<() => void>();

  private timer: unknown = null;
  /** Bumped on every play/stop, so a stale timer can never apply a frame. */
  private generation = 0;
  private frames: PlayableKeyframe[] = [];
  private current: BehaviorJSON | null = null;

  constructor(options: BehaviorPlayerOptions = {}) {
    this.idlePose = options.idlePose ?? IDLE_POSE;
    this.scheduler = options.scheduler ?? defaultScheduler;
    this.sound = options.sound ?? null;
    this.state =
      this.idlePose === IDLE_POSE ? IDLE_STATE : { ...IDLE_STATE, pose: this.idlePose };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getState = (): PlayerState => this.state;

  setSound = (sound: SoundSink | null): void => {
    this.sound = sound;
  };

  /** Whether a timer is pending (for tests and diagnostics). */
  get hasPendingTimer(): boolean {
    return this.timer !== null;
  }

  /** Play a behavior from its first keyframe, replacing anything playing. */
  play = (behavior: BehaviorJSON): void => {
    this.cancel(true);
    const generation = this.generation;

    // Skip anything that is not a keyframe object (e.g. `null`) instead of
    // throwing inside a React effect.
    const keyframes = Array.isArray(behavior?.keyframes)
      ? behavior.keyframes
          .filter((k): k is Keyframe => k !== null && typeof k === "object")
          .slice(0, BEHAVIOR_LIMITS.maxKeyframes)
      : [];
    let color = this.state.pose.color;
    this.frames = keyframes.map((keyframe) => {
      const frame = toPlayableKeyframe(keyframe, color);
      color = frame.pose.color;
      return frame;
    });

    if (this.frames.length === 0) {
      this.finish();
      return;
    }
    this.current = behavior;
    this.applyFrame(0, generation);
  };

  /** Stop playback, silence its sound and ease back to idle. */
  stop = (): void => {
    const wasPlaying = this.state.status === "playing";
    this.cancel(wasPlaying);
    if (wasPlaying) this.finish();
  };

  private applyFrame(index: number, generation: number) {
    if (generation !== this.generation) return;
    const frame = this.frames[index];
    const behavior = this.current;
    if (!frame || !behavior) {
      this.finish();
      return;
    }

    this.setState({
      status: "playing",
      pose: frame.pose,
      speaking: typeof behavior.dialogue === "string" && behavior.dialogue.trim() !== "",
      behaviorId: behavior.behavior_id ?? null,
      moodTag: behavior.mood_tag ?? null,
      keyframeIndex: index,
    });

    if (frame.sound !== "none" && this.sound) {
      try {
        this.sound.play(frame.sound);
      } catch {
        // Sound is decoration: a failing sink must never stop the animation.
      }
    }

    this.timer = this.scheduler.setTimeout(() => {
      // A stale callback must not touch the timer of a newer behavior.
      if (generation !== this.generation) return;
      this.timer = null;
      if (index + 1 < this.frames.length) {
        this.applyFrame(index + 1, generation);
      } else {
        this.generation += 1;
        this.finish();
      }
    }, frame.durationMs);
  }

  /** Clear the pending timer and invalidate in-flight callbacks. */
  private cancel(silence: boolean) {
    this.generation += 1;
    if (this.timer !== null) {
      this.scheduler.clearTimeout(this.timer);
      this.timer = null;
    }
    if (silence && this.sound) {
      try {
        this.sound.stopAll();
      } catch {
        // Ignore: nothing else to clean up.
      }
    }
  }

  private finish() {
    this.frames = [];
    this.current = null;
    this.setState({ ...IDLE_STATE, pose: this.idlePose });
  }

  private setState(next: PlayerState) {
    this.state = next;
    for (const listener of [...this.listeners]) listener();
  }
}

export interface UseBehaviorPlayerOptions {
  /** Defaults to the shared `soundSynth`. Pass `null` to play silently. */
  sound?: SoundSink | null;
}

export interface BehaviorPlayerControls extends PlayerState {
  play: (behavior: BehaviorJSON) => void;
  stop: () => void;
}

const getServerState = () => IDLE_STATE;

/**
 * React hook around `BehaviorPlayer`.
 *
 * Pass a behavior to play it whenever that object changes (for example each
 * new `behavior` SSE event), or call `play()` yourself. Playback stops and
 * timers are cleared when the component unmounts.
 */
export function useBehaviorPlayer(
  behavior?: BehaviorJSON | null,
  options: UseBehaviorPlayerOptions = {},
): BehaviorPlayerControls {
  const sound = options.sound === undefined ? soundSynth : options.sound;
  const [player] = useState(() => new BehaviorPlayer({ sound }));
  const state = useSyncExternalStore(player.subscribe, player.getState, getServerState);

  useEffect(() => {
    player.setSound(sound);
  }, [player, sound]);

  // Listen for the first user gesture so sounds can start (shared synth only).
  useEffect(() => {
    if (sound !== soundSynth) return;
    return soundSynth.attach();
  }, [sound]);

  useEffect(() => {
    if (behavior) player.play(behavior);
  }, [player, behavior]);

  useEffect(() => () => player.stop(), [player]);

  return { ...state, play: player.play, stop: player.stop };
}
