"use client";

/**
 * REVA, in 3D where the browser can draw it and as the SVG robot where it
 * can't (no WebGL, or tests under happy-dom).
 *
 * Both paths keep the same accessibility contract: one `role="img"` element
 * labelled "REVA looks {eyes}" with `data-eyes`, `data-wearing`,
 * `data-color` and `data-speaking`, under the same `data-testid`.
 *
 * The 3D canvas is a client-only dynamic import, so three.js loads after
 * the page's text has painted.
 */

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";

import { RevaRobot, paintOf, wearingSummary, type RevaRobotProps } from "@/components/RevaRobot";
import { canUseWebGL } from "@/components/reva3d/webgl";
import { usePrefersReducedMotion } from "@/lib/usePrefersReducedMotion";
import { IDLE_POSE } from "@/lib/keyframePlayer";
import { REVA_DEFAULT_BADGE, REVA_DEFAULT_PAINT } from "@/three/reva";
import { resolvePreset } from "@/three/revaFace";

/**
 * Whether `ref`'s element is on screen. The app keeps hidden pages mounted
 * (display: none), so an avatar there would otherwise keep drawing frames.
 * Without IntersectionObserver it reports true.
 */
function useOnScreen(ref: React.RefObject<HTMLElement | null>, enabled: boolean): boolean {
  const [onScreen, setOnScreen] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry) setOnScreen(entry.isIntersecting);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, enabled]);
  return onScreen;
}

const RevaScene = dynamic(() => import("@/components/reva3d/RevaScene"), {
  ssr: false,
  loading: () => null,
});

export type AvatarRenderer = "pending" | "3d" | "svg";

/** Which renderer to use: 3D only with WebGL and when not forced to SVG. */
export function chooseRenderer(options: {
  mounted: boolean;
  webgl: boolean;
  forceSvg?: boolean;
}): AvatarRenderer {
  if (options.forceSvg) return "svg";
  if (!options.mounted) return "pending";
  return options.webgl ? "3d" : "svg";
}

export interface RevaAvatarProps extends RevaRobotProps {
  /** Shell accent paint (headphones, hands, base). Colour wearables override it. */
  paint?: string;
  /** Bump to replay a move. */
  hop?: number;
  wave?: number;
  nod?: number;
  squash?: number;
  /** Do the horse-riding dance while true (3D only; the SVG REVA stays put). */
  dancing?: boolean;
  /** Turn REVA on the spot, in degrees (3D only). 0 faces the viewer. */
  yawDeg?: number;
  /** Told which renderer is in use, e.g. to hide 3D-only controls on the SVG REVA. */
  onRendererChange?: (renderer: AvatarRenderer) => void;
  framing?: "full" | "bust";
  shadow?: boolean;
  /** Always use the SVG robot. */
  forceSvg?: boolean;
}

const HEX = /^#[0-9A-Fa-f]{6}$/;

export function RevaAvatar({
  eyes = IDLE_POSE.eyes,
  tiltDeg = IDLE_POSE.tiltDeg,
  color = IDLE_POSE.color,
  speaking = false,
  wearables,
  label,
  className,
  testId = "reva-robot",
  paint = REVA_DEFAULT_PAINT,
  hop,
  wave,
  nod,
  squash,
  dancing = false,
  yawDeg = 0,
  onRendererChange,
  framing = "full",
  shadow,
  forceSvg,
  ...svgOnly
}: RevaAvatarProps) {
  const [mounted, setMounted] = useState(false);
  const [webgl, setWebgl] = useState(false);
  const reducedMotion = usePrefersReducedMotion();
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Feature detection has to wait for the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setWebgl(canUseWebGL());
    setMounted(true);
  }, []);

  const renderer = chooseRenderer({ mounted, webgl, forceSvg });
  const onScreen = useOnScreen(box, renderer === "3d");
  useEffect(() => {
    onRendererChange?.(renderer);
  }, [renderer, onRendererChange]);
  const preset = resolvePreset(eyes);
  // The pose colour lights the chest badge; REVA's default cyan reads as the
  // brand Sunflower there.
  const badge = HEX.test(color) && color !== IDLE_POSE.color ? color : REVA_DEFAULT_BADGE;
  // Same normalisation as RevaRobot, so data-tilt and data-color read the
  // same whichever renderer runs.
  const tilt = Number.isFinite(tiltDeg) ? Math.min(25, Math.max(-25, tiltDeg)) : 0;
  const accent = HEX.test(color) ? color : IDLE_POSE.color;
  const rigWearables = useMemo(() => wearables, [wearables]);

  if (renderer === "svg") {
    return (
      <RevaRobot
        eyes={eyes}
        tiltDeg={tiltDeg}
        color={color}
        speaking={speaking}
        wearables={wearables}
        label={label}
        className={className}
        testId={testId}
        {...svgOnly}
      />
    );
  }

  return (
    <div
      ref={box}
      role="img"
      aria-label={label ?? `REBOT looks ${preset}`}
      className={className}
      data-testid={testId}
      data-renderer={renderer}
      data-eyes={preset}
      data-tilt={tilt}
      data-color={accent}
      data-wearing={wearingSummary(wearables)}
      data-paint={paintOf(wearables)}
      data-speaking={speaking ? "true" : "false"}
      data-dancing={dancing ? "true" : "false"}
      data-yaw={yawDeg}
    >
      {renderer === "3d" && (
        <RevaScene
          eyes={preset}
          tiltDeg={tilt}
          badge={badge}
          paint={paint}
          speaking={speaking}
          wearables={rigWearables}
          hop={hop}
          wave={wave}
          nod={nod}
          squash={squash}
          dancing={dancing}
          yawDeg={yawDeg}
          // Off screen (a hidden page, scrolled away): hold still and stop drawing.
          still={reducedMotion || !onScreen}
          framing={framing}
          shadow={shadow}
        />
      )}
    </div>
  );
}
