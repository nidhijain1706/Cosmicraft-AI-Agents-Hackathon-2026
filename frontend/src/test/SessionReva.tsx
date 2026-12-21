"use client";

/**
 * Tests only: the session's REVA on its own (pose, speaking and what it
 * wears), standing in for every REVA outside the Wardrobe: like them, it wears
 * only what is bought, never a preview. Its `<svg>` is `data-testid="reva-robot"`, inside `robot-stage`.
 */

import { useRevaRobot, useRevaStore } from "@/components/RevaSession";
import { RevaAvatar } from "@/components/reva3d/RevaAvatar";

export function SessionReva() {
  const { pose, speaking } = useRevaRobot();
  const { wornWearables } = useRevaStore();
  return (
    <span data-testid="robot-stage">
      <RevaAvatar
        eyes={pose.eyes}
        tiltDeg={pose.tiltDeg}
        color={pose.color}
        transitionMs={pose.transitionMs}
        speaking={speaking}
        wearables={wornWearables}
        framing="bust"
        shadow={false}
      />
    </span>
  );
}
