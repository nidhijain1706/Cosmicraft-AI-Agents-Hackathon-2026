import { describe, expect, it } from "vitest";

import * as samples from "@/lib/sampleBehaviors";
import { BEHAVIOR_LIMITS, EYE_PRESETS, SOUND_PRESETS, type BehaviorJSON } from "@/types/rebot";

/**
 * The Tester Agent's rules (docs/API_CONTRACTS.md section 1.2), applied to one behavior.
 * Its anti-flicker rule (>= 250 ms between visual changes) holds whenever every
 * keyframe lasts at least `minKeyframeDurationMs`, which is checked below.
 */
function testerErrors(behavior: BehaviorJSON): string[] {
  const errors: string[] = [];
  const { keyframes } = behavior;
  if (keyframes.length < BEHAVIOR_LIMITS.minKeyframes || keyframes.length > BEHAVIOR_LIMITS.maxKeyframes) {
    errors.push("keyframe count");
  }
  let total = 0;
  let sounds = 0;
  keyframes.forEach((k, i) => {
    if (!(EYE_PRESETS as readonly string[]).includes(k.eyes)) errors.push(`eyes ${i}`);
    if (!(SOUND_PRESETS as readonly string[]).includes(k.sound)) errors.push(`sound ${i}`);
    if (!/^#[0-9A-Fa-f]{6}$/.test(k.color)) errors.push(`color ${i}`);
    if (Math.abs(k.tilt_deg) > BEHAVIOR_LIMITS.maxAbsTiltDeg) errors.push(`tilt ${i}`);
    if (i > 0 && Math.abs(k.tilt_deg - keyframes[i - 1].tilt_deg) > BEHAVIOR_LIMITS.maxTiltStepDeg) {
      errors.push(`tilt step ${i}`);
    }
    if (
      !Number.isInteger(k.duration_ms) ||
      k.duration_ms < BEHAVIOR_LIMITS.minKeyframeDurationMs ||
      k.duration_ms > BEHAVIOR_LIMITS.maxKeyframeDurationMs
    ) {
      errors.push(`duration ${i}`);
    }
    total += k.duration_ms;
    if (k.sound !== "none") sounds += 1;
  });
  if (total < BEHAVIOR_LIMITS.minTotalDurationMs || total > BEHAVIOR_LIMITS.maxTotalDurationMs) {
    errors.push("total duration");
  }
  if (sounds > BEHAVIOR_LIMITS.maxSoundTriggers) errors.push("sound count");
  return errors;
}

describe("sample behaviors", () => {
  it.each(Object.entries(samples))("%s satisfies every Tester rule", (_name, behavior) => {
    expect(testerErrors(behavior)).toEqual([]);
  });
});
