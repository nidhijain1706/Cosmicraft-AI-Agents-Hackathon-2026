"use client";

/**
 * REBOT, in 3D where the browser can draw it and as the SVG robot where it
 * can't (no WebGL, or tests under happy-dom).
 *
 * Both paths keep the same accessibility contract: one `role="img"` element
 * labelled "REBOT looks {eyes}" with `data-eyes`, `data-wearing`,
 * `data-color` and `data-speaking`, under the same `data-testid`.
 *
 * The 3D canvas is a client-only dynamic import, so three.js loads after
 * the page's text has painted.
 */

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";

import { RebotRobot, paintOf, wearingSummary, type RebotRobotProps } from "@/components/RebotRobot";
import { FULL_FRAME_INSET } from "@/components/rebot3d/framing";
import { canUseWebGL } from "@/components/rebot3d/webgl";
import { usePrefersReducedMotion } from "@/lib/usePrefersReducedMotion";
import { IDLE_POSE } from "@/lib/keyframePlayer";
import { REBOT_DEFAULT_BADGE, REBOT_DEFAULT_PAINT } from "@/three/rebot";
import { resolvePreset } from "@/three/rebotFace";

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

const RebotScene = dynamic(() => import("@/components/rebot3d/RebotScene"), {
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

export interface RebotAvatarProps extends RebotRobotProps {
  /** Shell accent paint (headphones, hands, base). Colour wearables override it. */
  paint?: string;
  /** Bump to replay a move. */
  hop?: number;
  wave?: number;
  nod?: number;
  squash?: number;
  /** Do the horse-riding dance while true (3D only; the SVG REBOT stays put). */
  dancing?: boolean;
  /** Turn REBOT on the spot, in degrees (3D only). 0 faces the viewer. */
  yawDeg?: number;
  /** Told which renderer is in use, e.g. to hide 3D-only controls on the SVG REBOT. */
  onRendererChange?: (renderer: AvatarRenderer) => void;
  framing?: "full" | "bust";
  shadow?: boolean;
  /** Always use the SVG robot. */
  forceSvg?: boolean;
}

const HEX = /^#[0-9A-Fa-f]{6}$/;
/** A still of the 3D REBOT (the landing page's), cropped to her: shown while the 3D one loads. */
const STAND_IN_SRC = "/landing/rebot-happy.webp";

export function RebotAvatar({
  eyes = IDLE_POSE.eyes,
  tiltDeg = IDLE_POSE.tiltDeg,
  color = IDLE_POSE.color,
  speaking = false,
  wearables,
  label,
  className,
  testId = "rebot-robot",
  paint = REBOT_DEFAULT_PAINT,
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
}: RebotAvatarProps) {
  const [mounted, setMounted] = useState(false);
  const [webgl, setWebgl] = useState(false);
  /** The 3D canvas has drawn: the flat stand-in fades out, then goes. */
  const [drawn, setDrawn] = useState(false);
  const [standInGone, setStandInGone] = useState(false);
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
  // The pose colour lights the chest badge; REBOT's default cyan reads as the
  // brand Sunflower there.
  const badge = HEX.test(color) && color !== IDLE_POSE.color ? color : REBOT_DEFAULT_BADGE;
  // Same normalisation as RebotRobot, so data-tilt and data-color read the
  // same whichever renderer runs.
  const tilt = Number.isFinite(tiltDeg) ? Math.min(25, Math.max(-25, tiltDeg)) : 0;
  const accent = HEX.test(color) ? color : IDLE_POSE.color;
  const rigWearables = useMemo(() => wearables, [wearables]);

  if (renderer === "svg") {
    return (
      <RebotRobot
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

  // Until the 3D canvas has drawn (three.js still loading, the first frame not out yet), a
  // still of the 3D REBOT (the landing page's) stands exactly where she will, so the page never
  // shows an empty space. It needs a positioned box; absolute ones already are.
  const positioned = /\b(absolute|fixed|relative|sticky)\b/.test(className ?? "");
  const standIn = framing === "full" && !standInGone && (
    <div
      aria-hidden="true"
      data-testid={`${testId}-standin`}
      className={`pointer-events-none absolute inset-x-0 flex justify-center transition-opacity duration-300 motion-reduce:transition-none ${
        drawn ? "opacity-0" : "opacity-100"
      }`}
      style={{ top: `${FULL_FRAME_INSET.top * 100}%`, bottom: `${FULL_FRAME_INSET.bottom * 100}%` }}
      onTransitionEnd={() => setStandInGone(true)}
    >
      {/* The still is cropped from her base to the top of her headphones, like REBOT_HEIGHT. */}
      {/* eslint-disable-next-line @next/next/no-img-element -- a fixed local still, shown for a moment */}
      <img src={STAND_IN_SRC} alt="" draggable={false} className="h-full w-auto max-w-none" />
    </div>
  );

  return (
    <div
      ref={box}
      role="img"
      aria-label={label ?? `REBOT looks ${preset}`}
      className={positioned ? className : `relative ${className ?? ""}`}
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
      data-drawn={drawn ? "true" : "false"}
    >
      {standIn}
      {renderer === "3d" && (
        <RebotScene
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
          onFirstFrame={() => {
            setDrawn(true);
            if (reducedMotion) setStandInGone(true);
          }}
        />
      )}
    </div>
  );
}
