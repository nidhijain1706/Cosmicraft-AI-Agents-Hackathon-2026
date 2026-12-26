"use client";

/**
 * Tests only: the session's REBOT on its own (pose, speaking and what it
 * wears), standing in for every REBOT outside the Wardrobe: like them, it wears
 * only what is bought, never a preview. Its `<svg>` is `data-testid="rebot-robot"`, inside `robot-stage`.
 */

import { useRebotRobot, useRebotStore } from "@/components/RebotSession";
import { RebotAvatar } from "@/components/rebot3d/RebotAvatar";

export function SessionRebot() {
  const { pose, speaking } = useRebotRobot();
  const { wornWearables } = useRebotStore();
  return (
    <span data-testid="robot-stage">
      <RebotAvatar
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
