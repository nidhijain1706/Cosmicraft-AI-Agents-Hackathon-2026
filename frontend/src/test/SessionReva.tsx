"use client";

/**
 * Tests only: the session's REVA on its own (pose, speaking and what it
 * wears or tries on), so a test can watch the robot without mounting a whole
 * page. Its `<svg>` is `data-testid="reva-robot"`, inside `robot-stage`.
 */

import { useRevaRobot, useRevaStore } from "@/components/RevaSession";
import { RevaAvatar } from "@/components/reva3d/RevaAvatar";

export function SessionReva() {
  const { pose, speaking } = useRevaRobot();
  const { displayedWearables } = useRevaStore();
  return (
    <span data-testid="robot-stage">
      <RevaAvatar
        eyes={pose.eyes}
        tiltDeg={pose.tiltDeg}
        color={pose.color}
        transitionMs={pose.transitionMs}
        speaking={speaking}
        wearables={displayedWearables}
        framing="bust"
        shadow={false}
      />
    </span>
  );
}
