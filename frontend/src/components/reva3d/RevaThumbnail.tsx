"use client";

/**
 * A small still of REVA wearing something: the 3D REVA as a picture where
 * WebGL works (see `revaSnapshot`), the SVG robot otherwise (and in tests).
 * Same contract as before: `role="img"`, the label, `data-wearing`, and the
 * caller's test id.
 */

import { useEffect, useState } from "react";

import { RevaRobot, paintOf, wearingSummary, type RevaRobotProps } from "@/components/RevaRobot";

type RobotWearables = NonNullable<RevaRobotProps["wearables"]>;
import { snapshotKey, snapshotReva } from "@/components/reva3d/revaSnapshot";
import { canUseWebGL } from "@/components/reva3d/webgl";

export function RevaThumbnail({
  wearables,
  label,
  testId,
  className,
}: {
  wearables: RobotWearables;
  label: string;
  testId: string;
  className?: string;
}) {
  // undefined: not decided yet; null: draw the SVG robot.
  const [src, setSrc] = useState<string | null | undefined>(undefined);

  // Callers often pass a new object each render; the look is what matters.
  const key = snapshotKey(wearables);
  useEffect(() => {
    let live = true;
    if (!canUseWebGL()) {
      // Feature detection has to wait for the browser.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSrc(null);
      return;
    }
    void snapshotReva(wearables).then((url) => {
      if (live) setSrc(url);
    });
    return () => {
      live = false;
    };
    // `wearables` is read through `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (src === null) {
    return (
      <RevaRobot
        wearables={wearables}
        autoBlink={false}
        trackPointer={false}
        gaze={{ x: 0, y: 0 }}
        label={label}
        testId={testId}
        className={className}
      />
    );
  }
  return (
    // A data URL made in the browser: next/image has nothing to optimise.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={label}
      role="img"
      data-testid={testId}
      data-wearing={wearingSummary(wearables)}
      data-paint={paintOf(wearables)}
      className={`${className ?? ""} object-contain ${src ? "" : "invisible"}`}
    />
  );
}
