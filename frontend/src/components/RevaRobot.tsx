"use client";

/**
 * Expressive SVG REVA (PRD FR-02), drawn from the team's character sheet:
 * a porcelain android with a navy bob and glowing streaks, white headphones
 * with cat ears, large glowing eyes, and a white chest plate with the heart-R
 * emblem.
 *
 * Every part is its own SVG group, animated with CSS transforms and opacity:
 * - head and body (tilt), eyes (lids, iris and pupil gaze), brows and mouth
 *   (expression), and the accent color and aura.
 *
 * It renders a pose only. `useBehaviorPlayer` in `@/lib/keyframePlayer`
 * decides which pose to show and when.
 *
 * Store items (`wearables`) are drawn in the same coordinate space, each slot
 * at its own depth (see `@/components/wearables/Wearables`), so they tilt and
 * breathe with REVA.
 */

import { useEffect, useId, useRef, type CSSProperties } from "react";

import { WearableLayer, type RobotWearables } from "@/components/wearables/Wearables";
import { IDLE_POSE } from "@/lib/keyframePlayer";
import { EYE_PRESETS, WEARABLE_SLOTS, type EyePreset } from "@/types/reva";

import styles from "./RevaRobot.module.css";

// ---------------------------------------------------------------------------
// Expression table
// ---------------------------------------------------------------------------

type MouthShape =
  | "smile"
  | "grin"
  | "open"
  | "o"
  | "flat"
  | "frown"
  | "smirk"
  | "pursed"
  | "wavy";

interface EyeShape {
  /** Upper lid closure, 0 (open) to 1 (closed). */
  lid: number;
  /** Lower lid raise, 0 to 1. */
  lower: number;
  /** Iris scale. */
  iris: number;
  /** Show the closed "^" arc instead of the open eye. */
  closed?: boolean;
  /** Show spiral irises. */
  spiral?: boolean;
}

interface BrowShape {
  /** Vertical offset in px; negative raises the brow. */
  lift: number;
  /** Degrees the inner end is raised; negative furrows it. */
  inner: number;
}

export interface Expression {
  /** Viewer's left and right. */
  eyes: [EyeShape, EyeShape];
  brows: [BrowShape, BrowShape];
  mouth: MouthShape;
  blush: boolean;
  sparkle: boolean;
  /** Gaze bias in [-1, 1], added to pointer tracking. */
  gaze: { x: number; y: number };
}

const OPEN: EyeShape = { lid: 0.06, lower: 0, iris: 1 };
const CLOSED: EyeShape = { lid: 0, lower: 0, iris: 1, closed: true };

/** The 10 presets, mirroring the "Expressions & Emotions" reference sheet. */
export const EXPRESSIONS: Readonly<Record<EyePreset, Expression>> = {
  neutral: {
    eyes: [OPEN, OPEN],
    brows: [{ lift: 0, inner: 0 }, { lift: 0, inner: 0 }],
    mouth: "smile",
    blush: false,
    sparkle: false,
    gaze: { x: 0, y: 0 },
  },
  happy: {
    eyes: [CLOSED, CLOSED],
    brows: [{ lift: -4, inner: 2 }, { lift: -4, inner: 2 }],
    mouth: "grin",
    blush: true,
    sparkle: false,
    gaze: { x: 0, y: 0 },
  },
  curious: {
    eyes: [
      { lid: 0, lower: 0, iris: 1.08 },
      { lid: 0, lower: 0, iris: 1.08 },
    ],
    brows: [{ lift: -8, inner: 3 }, { lift: -6, inner: 1 }],
    mouth: "o",
    blush: false,
    sparkle: false,
    gaze: { x: 0.2, y: -0.15 },
  },
  focused: {
    eyes: [
      { lid: 0.3, lower: 0.25, iris: 0.92 },
      { lid: 0.3, lower: 0.25, iris: 0.92 },
    ],
    brows: [{ lift: 4, inner: -14 }, { lift: 4, inner: -14 }],
    mouth: "flat",
    blush: false,
    sparkle: false,
    gaze: { x: 0, y: 0.1 },
  },
  sleepy: {
    eyes: [
      { lid: 0.56, lower: 0.12, iris: 0.96 },
      { lid: 0.6, lower: 0.12, iris: 0.96 },
    ],
    brows: [{ lift: 4, inner: -2 }, { lift: 4, inner: -2 }],
    mouth: "pursed",
    blush: false,
    sparkle: false,
    gaze: { x: 0, y: 0.45 },
  },
  excited: {
    eyes: [
      { lid: 0, lower: 0, iris: 1.14 },
      { lid: 0, lower: 0, iris: 1.14 },
    ],
    brows: [{ lift: -9, inner: 4 }, { lift: -9, inner: 4 }],
    mouth: "open",
    blush: true,
    sparkle: true,
    gaze: { x: 0, y: -0.1 },
  },
  sad: {
    eyes: [
      { lid: 0.24, lower: 0.05, iris: 1.04 },
      { lid: 0.24, lower: 0.05, iris: 1.04 },
    ],
    brows: [{ lift: -2, inner: 16 }, { lift: -2, inner: 16 }],
    mouth: "frown",
    blush: false,
    sparkle: false,
    gaze: { x: 0, y: 0.45 },
  },
  wink: {
    eyes: [OPEN, CLOSED],
    brows: [{ lift: -5, inner: 2 }, { lift: 3, inner: -4 }],
    mouth: "smirk",
    blush: true,
    sparkle: false,
    gaze: { x: -0.1, y: 0 },
  },
  thinking: {
    eyes: [
      { lid: 0.16, lower: 0.08, iris: 1 },
      { lid: 0.16, lower: 0.08, iris: 1 },
    ],
    brows: [{ lift: 1, inner: -6 }, { lift: -8, inner: 8 }],
    mouth: "flat",
    blush: false,
    sparkle: false,
    gaze: { x: 0.7, y: -0.75 },
  },
  dizzy: {
    eyes: [
      { lid: 0.04, lower: 0, iris: 1.04, spiral: true },
      { lid: 0.04, lower: 0, iris: 1.04, spiral: true },
    ],
    brows: [{ lift: -3, inner: 12 }, { lift: 1, inner: -5 }],
    mouth: "wavy",
    blush: false,
    sparkle: false,
    gaze: { x: 0, y: 0 },
  },
};

const MOUTH_SHAPES: readonly MouthShape[] = [
  "smile",
  "grin",
  "open",
  "o",
  "flat",
  "frown",
  "smirk",
  "pursed",
  "wavy",
];

// ---------------------------------------------------------------------------
// Static geometry
// ---------------------------------------------------------------------------

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

const EYE_CENTERS = [
  { x: 155, y: 208 },
  { x: 245, y: 208 },
] as const;

const BROW_Y = 170;

/**
 * The drawing spans x 0..400. The viewBox adds 28 units on each side so the
 * outer cat ear and headphone cup stay inside it at the full ±25° tilt.
 */
const VIEW_BOX = "-28 0 456 460";

/** Eye outline, in eye-local coordinates (center at 0,0). */
const EYE_PATH =
  "M-25,0 C-25,-14 -13,-22 0,-22 C13,-22 25,-14 25,0 C25,13 13,21 0,21 C-13,21 -25,13 -25,0 Z";

/**
 * Upper lid mask: everything above the eye's top contour. It reaches far up
 * because a lowered lid is also squashed (see `.lidTop`), and it must still
 * cover the top of the eye then.
 */
const UPPER_LID_PATH =
  "M-40,-400 H40 V0 H25 C25,-14 13,-22 0,-22 C-13,-22 -25,-14 -25,0 H-40 Z";

/** Lash line on the top contour, with a flick at the outer corner (viewer's left eye). */
const LASH_PATH = "M22,-9 C17,-17 10,-22 0,-22 C-13,-22 -25,-14 -25,-1 L-30,-7";
const LASH_PATH_MIRRORED = "M-22,-9 C-17,-17 -10,-22 0,-22 C13,-22 25,-14 25,-1 L30,-7";

/** Archimedean spiral for the dizzy eyes, about 3.5 turns out to r = 14. */
const SPIRAL_PATH = (() => {
  const turns = 3.5;
  const maxTheta = turns * Math.PI * 2;
  const steps = 84;
  const points: string[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const theta = (i / steps) * maxTheta;
    const r = (theta / maxTheta) * 14;
    points.push(`${(r * Math.cos(theta)).toFixed(2)},${(r * Math.sin(theta)).toFixed(2)}`);
  }
  return `M${points.join(" L")}`;
})();

const INK = "#0F172A";
const LIP = "#9F4459";
const MOUTH_FILL = "#7A2B41";
const SKIN = "#E9EEF4";
const HAIR = "#1B2A4E";
const HAIR_DARK = "#0F1A33";
const SHELL = "#F1F5F9";
const SHELL_EDGE = "#A8B5C6";
const JOINT = "#283548";

type CssVars = CSSProperties & Record<`--${string}`, string | number>;

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export interface RevaRobotProps {
  /** Eye preset; unknown values fall back to `neutral`. */
  eyes?: EyePreset;
  /** Head and body tilt in degrees, clamped to [-25, 25]. */
  tiltDeg?: number;
  /** Accent and aura color, `#RRGGBB`. Invalid values use REVA cyan. */
  color?: string;
  /** Show the speaking pulse (mouth and aura). */
  speaking?: boolean;
  /** Time to ease into a new pose, in ms. */
  transitionMs?: number;
  /** Blink naturally every few seconds. Default `true`. */
  autoBlink?: boolean;
  /** Follow the pointer with the pupils. Default `true`. */
  trackPointer?: boolean;
  /** Fixed gaze in [-1, 1] on both axes. Overrides pointer tracking. */
  gaze?: { x: number; y: number } | null;
  /** Store items to draw on REVA, by slot. Unknown items draw nothing. */
  wearables?: RobotWearables;
  /** Accessible label. Defaults to a description of the expression. */
  label?: string;
  className?: string;
  /** `data-testid` of the `<svg>`. Default `"reva-robot"`. */
  testId?: string;
}

/** E.g. `"head:star_helmet face:star_visor"`, bottom layer first; `undefined` when bare. */
export function wearingSummary(wearables: RobotWearables | undefined): string | undefined {
  const worn = WEARABLE_SLOTS.filter((slot) => wearables?.[slot]).map(
    (slot) => `${slot}:${wearables?.[slot]?.asset_key}`,
  );
  return worn.length > 0 ? worn.join(" ") : undefined;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function randomBetween(min: number, max: number) {
  return min + Math.random() * (max - min);
}

export function RevaRobot({
  eyes = IDLE_POSE.eyes,
  tiltDeg = IDLE_POSE.tiltDeg,
  color = IDLE_POSE.color,
  speaking = false,
  transitionMs = IDLE_POSE.transitionMs,
  autoBlink = true,
  trackPointer = true,
  gaze = null,
  wearables,
  label,
  className,
  testId = "reva-robot",
}: RevaRobotProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const uid = useId().replace(/[^A-Za-z0-9_-]/g, "");
  const id = (name: string) => `reva-${uid}-${name}`;

  const preset: EyePreset = (EYE_PRESETS as readonly string[]).includes(eyes) ? eyes : "neutral";
  const expression = EXPRESSIONS[preset];
  const accent = HEX_COLOR.test(color) ? color : IDLE_POSE.color;
  const tilt = Number.isFinite(tiltDeg) ? clamp(tiltDeg, -25, 25) : 0;
  const duration = Number.isFinite(transitionMs) ? clamp(transitionMs, 0, 2000) : 400;

  const gazeX = gaze ? clamp(gaze.x, -1, 1) : null;
  const gazeY = gaze ? clamp(gaze.y, -1, 1) : null;

  // Natural blinking: every 2.6 to 5.8 s, sometimes a quick double blink.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !autoBlink) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (ms: number) => {
      timer = setTimeout(blink, ms);
    };
    const blink = () => {
      svg.dataset.blink = "true";
      timer = setTimeout(() => {
        svg.dataset.blink = "false";
        schedule(Math.random() < 0.15 ? 220 : randomBetween(2600, 5800));
      }, 130);
    };
    schedule(randomBetween(1200, 3200));
    return () => {
      clearTimeout(timer);
      delete svg.dataset.blink;
    };
  }, [autoBlink]);

  // Pupil gaze: fixed, or following the pointer, batched to one write per frame.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const setGaze = (x: number, y: number) => {
      svg.style.setProperty("--gx", x.toFixed(3));
      svg.style.setProperty("--gy", y.toFixed(3));
    };

    if (gazeX !== null && gazeY !== null) {
      setGaze(gazeX, gazeY);
      return;
    }
    setGaze(0, 0);
    if (!trackPointer || typeof window === "undefined") return;

    let frame = 0;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let pointer = { x: 0, y: 0 };

    const apply = () => {
      frame = 0;
      const rect = svg.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      // Eye line sits at about 45% of the drawing's height.
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height * 0.45;
      const reachX = Math.max(window.innerWidth / 2, 1);
      const reachY = Math.max(window.innerHeight / 2, 1);
      setGaze(clamp((pointer.x - cx) / reachX, -1, 1), clamp((pointer.y - cy) / reachY, -1, 1));
    };

    const onPointerMove = (event: PointerEvent) => {
      pointer = { x: event.clientX, y: event.clientY };
      if (!frame) frame = requestAnimationFrame(apply);
      clearTimeout(idleTimer);
      // Drift back to the center when the pointer rests.
      idleTimer = setTimeout(() => setGaze(0, 0), 4000);
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      if (frame) cancelAnimationFrame(frame);
      clearTimeout(idleTimer);
    };
  }, [gazeX, gazeY, trackPointer]);

  const rootStyle: CssVars = {
    color: accent,
    "--tilt": tilt,
    "--reva-t": `${Math.round(duration)}ms`,
    "--bx": expression.gaze.x,
    "--by": expression.gaze.y,
  };

  return (
    <svg
      ref={svgRef}
      viewBox={VIEW_BOX}
      preserveAspectRatio="xMidYMax meet"
      role="img"
      aria-label={label ?? `REVA looks ${preset}`}
      className={[styles.root, className].filter(Boolean).join(" ")}
      style={rootStyle}
      data-testid={testId}
      data-wearing={wearingSummary(wearables)}
      data-eyes={preset}
      data-tilt={tilt}
      data-color={accent}
      data-speaking={speaking ? "true" : "false"}
    >
      <defs>
        <radialGradient id={id("aura")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.42" />
          <stop offset="55%" stopColor="currentColor" stopOpacity="0.14" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={id("skin")} cx="45%" cy="40%" r="65%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="70%" stopColor={SKIN} />
          <stop offset="100%" stopColor="#CBD5E1" />
        </radialGradient>
        <linearGradient id={id("hair")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={HAIR} />
          <stop offset="100%" stopColor={HAIR_DARK} />
        </linearGradient>
        <radialGradient id={id("iris")} cx="50%" cy="42%" r="55%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.95" />
          <stop offset="38%" stopColor="currentColor" />
          <stop offset="100%" stopColor="currentColor" />
        </radialGradient>
      </defs>

      {/* Backdrop items stay still: they sit outside the breathing body. */}
      <WearableLayer slot="world" art={wearables?.world} />

      {/* Aura and speaking pulse sit behind everything else. */}
      <circle className={styles.aura} cx="200" cy="205" r="205" fill={`url(#${id("aura")})`} />
      <circle
        className={styles.auraPulse}
        cx="200"
        cy="205"
        r="170"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        data-part="aura-pulse"
      />

      <g className={styles.breathe}>
        <g className={styles.body} data-part="body">
          <WearableLayer slot="back" art={wearables?.back} />
          <Body />
          <WearableLayer slot="color" part="body" art={wearables?.color} />
          <WearableLayer slot="body" art={wearables?.body} />
          <g className={styles.head} data-part="head">
            <HairBack fill={`url(#${id("hair")})`} />
            <Headband />
            <path
              d="M200,94 C266,94 296,142 294,200 C292,250 254,290 200,293 C146,290 108,250 106,200 C104,142 134,94 200,94 Z"
              fill={`url(#${id("skin")})`}
            />
            <FaceDetails />
            <ellipse
              className={styles.fade}
              cx="133"
              cy="243"
              rx="13"
              ry="7"
              fill="#F472B6"
              style={{ opacity: expression.blush ? 0.38 : 0 }}
              data-part="blush"
            />
            <ellipse
              className={styles.fade}
              cx="267"
              cy="243"
              rx="13"
              ry="7"
              fill="#F472B6"
              style={{ opacity: expression.blush ? 0.38 : 0 }}
            />

            {EYE_CENTERS.map((center, side) => (
              <Eye
                key={side}
                x={center.x}
                y={center.y}
                shape={expression.eyes[side]}
                sparkle={expression.sparkle}
                maskId={id(side === 0 ? "eye-mask-left" : "eye-mask-right")}
                irisFill={`url(#${id("iris")})`}
                side={side === 0 ? "left" : "right"}
              />
            ))}

            {EYE_CENTERS.map((center, side) => (
              <g
                key={side}
                transform={
                  side === 0
                    ? `translate(${center.x} ${BROW_Y})`
                    : `translate(${center.x} ${BROW_Y}) scale(-1 1)`
                }
              >
                <path
                  className={styles.brow}
                  d="M-17,4 Q-3,-5 17,0"
                  fill="none"
                  stroke={HAIR}
                  strokeWidth="3.8"
                  strokeLinecap="round"
                  style={
                    {
                      "--lift": expression.brows[side].lift,
                      "--inner": expression.brows[side].inner,
                    } as CssVars
                  }
                  data-part={side === 0 ? "brow-left" : "brow-right"}
                />
              </g>
            ))}

            <g transform="translate(200 258)">
              <g className={styles.talk} data-part="mouth">
                {MOUTH_SHAPES.map((shape) => (
                  <g
                    key={shape}
                    className={styles.fade}
                    style={{ opacity: shape === expression.mouth ? 1 : 0 }}
                    data-mouth={shape}
                    data-active={shape === expression.mouth ? "true" : "false"}
                  >
                    <Mouth shape={shape} />
                  </g>
                ))}
              </g>
            </g>

            <HairFront fill={`url(#${id("hair")})`} />
            <Headphones />
            <WearableLayer slot="color" part="head" art={wearables?.color} />
            <WearableLayer slot="face" art={wearables?.face} />
            <WearableLayer slot="head" art={wearables?.head} />
          </g>
        </g>
      </g>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------

function Eye({
  x,
  y,
  shape,
  sparkle,
  maskId,
  irisFill,
  side,
}: {
  x: number;
  y: number;
  shape: EyeShape;
  sparkle: boolean;
  maskId: string;
  irisFill: string;
  side: "left" | "right";
}) {
  const lidStyle = { "--lid": shape.lid } as CssVars;
  return (
    <g
      transform={`translate(${x} ${y}) scale(1.12)`}
      data-part={`eye-${side}`}
      data-closed={shape.closed ? "true" : "false"}
      data-spiral={shape.spiral ? "true" : "false"}
    >
      {/*
        The lids are a mask, not skin-colored shapes: lowering a lid hides
        the eye and lets the real face shading show through.
      */}
      <mask id={maskId} maskUnits="userSpaceOnUse" x="-40" y="-40" width="80" height="80">
        <path d={EYE_PATH} fill="#FFFFFF" />
        <g className={styles.lidTop} style={lidStyle}>
          <path d={UPPER_LID_PATH} fill="#000000" />
        </g>
        <g className={styles.lidBottom} style={{ "--lower": shape.lower } as CssVars}>
          <path d="M-36,90 H36 V14 Q0,34 -36,14 Z" fill="#000000" />
        </g>
      </mask>
      <g className={styles.fade} style={{ opacity: shape.closed ? 0 : 1 }}>
        {/* Blinks squash the whole open eye into a line. */}
        <g className={styles.blinker}>
          <g mask={`url(#${maskId})`}>
            <path d={EYE_PATH} fill="#FFFFFF" />
            <g className={styles.gaze}>
              <g className={styles.irisScale} style={{ "--iris": shape.iris } as CssVars}>
                <g className={styles.fade} style={{ opacity: shape.spiral ? 0 : 1 }}>
                  <circle r="17.5" fill={irisFill} />
                  <circle r="16.5" fill="none" stroke={INK} strokeOpacity="0.35" strokeWidth="2.5" />
                  <circle r="7" fill="#0B1A2E" />
                  <circle cx="-6.5" cy="-7.5" r="5" fill="#FFFFFF" />
                  <circle cx="6.5" cy="5.5" r="2.2" fill="#FFFFFF" fillOpacity="0.9" />
                  <path
                    className={styles.fade}
                    d="M8,-13 L9.3,-9.3 L13,-8 L9.3,-6.7 L8,-3 L6.7,-6.7 L3,-8 L6.7,-9.3 Z"
                    fill="#FFFFFF"
                    style={{ opacity: sparkle ? 1 : 0 }}
                    data-part="sparkle"
                  />
                </g>
                <g className={styles.fade} style={{ opacity: shape.spiral ? 1 : 0 }}>
                  <g className={shape.spiral ? styles.spiral : undefined}>
                    <circle r="17.5" fill="currentColor" fillOpacity="0.22" />
                    <path
                      d={SPIRAL_PATH}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.6"
                      strokeLinecap="round"
                    />
                  </g>
                </g>
              </g>
            </g>
          </g>
          {/* Lash line rides on the upper lid. */}
          <g className={styles.lidTop} style={lidStyle}>
            <path
              className={styles.lash}
              d={side === "left" ? LASH_PATH : LASH_PATH_MIRRORED}
              fill="none"
              stroke={INK}
              strokeWidth="4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
          <path d="M-19,15 Q0,26 19,15" fill="none" stroke="#94A3B8" strokeWidth="1.2" />
        </g>
      </g>
      {/* Closed, smiling eye ("^") for happy and wink. */}
      <path
        className={styles.fade}
        d="M-19,5 Q0,-16 19,5"
        fill="none"
        stroke={INK}
        strokeWidth="4.2"
        strokeLinecap="round"
        style={{ opacity: shape.closed ? 1 : 0 }}
        data-part="closed-arc"
      />
    </g>
  );
}

function Mouth({ shape }: { shape: MouthShape }) {
  const line = {
    fill: "none",
    stroke: LIP,
    strokeWidth: 2.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  switch (shape) {
    case "smile":
      return <path d="M-12,-1 Q0,8 12,-1" {...line} />;
    case "grin":
      return (
        <>
          <path d="M-15,-3 Q0,-1 15,-3 Q12,13 0,13 Q-12,13 -15,-3 Z" fill={MOUTH_FILL} />
          <path d="M-12.5,-2.4 Q0,-0.8 12.5,-2.4 L11.5,1.2 Q0,2.6 -11.5,1.2 Z" fill="#FFFFFF" />
          <ellipse cx="0" cy="9" rx="6" ry="3" fill="#E07A93" />
        </>
      );
    case "open":
      return (
        <>
          <path d="M-14,-5 Q0,-7 14,-5 Q13,18 0,18 Q-13,18 -14,-5 Z" fill={MOUTH_FILL} />
          <path d="M-11.5,-4.6 Q0,-5.8 11.5,-4.6 L10.8,-1.2 Q0,0.2 -10.8,-1.2 Z" fill="#FFFFFF" />
          <ellipse cx="0" cy="12" rx="7" ry="4" fill="#E07A93" />
        </>
      );
    case "o":
      return <ellipse cx="0" cy="2" rx="5" ry="6.5" fill={MOUTH_FILL} />;
    case "flat":
      return <path d="M-9,1 Q0,2.5 9,1" {...line} />;
    case "frown":
      return <path d="M-10,5 Q0,-4 10,5" {...line} />;
    case "smirk":
      return <path d="M-12,0 Q2,8 13,-3" {...line} />;
    case "pursed":
      return <path d="M-6,1.5 Q0,-0.5 6,1.5" {...line} />;
    case "wavy":
      return <path d="M-14,1 q3.5,-4.5 7,0 t7,0 t7,0 t7,0" {...line} />;
  }
}

function Body() {
  return (
    <g data-part="torso">
      {/* Neck with glowing seams. */}
      <rect x="181" y="270" width="38" height="70" rx="8" fill={JOINT} />
      <path d="M184,296 H216 M184,310 H216" stroke="#1E293B" strokeWidth="2" />
      <path
        d="M188,286 V334 M212,286 V334"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
      />

      {/* Dark frame under the shell. */}
      <path d="M66,520 V480 C66,404 100,356 158,336 L242,336 C300,356 334,404 334,480 V520 Z" fill={JOINT} />

      {/* Chest shell. */}
      <path
        d="M110,520 V480 C108,410 124,366 162,340 Q200,360 238,340 C276,366 292,410 290,480 V520 Z"
        fill="#FFFFFF"
        stroke={SHELL_EDGE}
        strokeWidth="1.5"
      />
      <path d="M162,342 L189,388 L211,388 L238,342" fill="none" stroke="#CBD5E1" strokeWidth="1.6" />
      <path d="M190,388 L210,388 L206,398 L194,398 Z" fill="currentColor" />

      {/*
        Shoulder pads and joints. The torso shapes run past the bottom of the
        viewBox (y 460) so a tilted body never shows their lower edge.
      */}
      <ShoulderPad />
      <g transform="matrix(-1 0 0 1 400 0)">
        <ShoulderPad />
      </g>

      {/* Collar. */}
      <path d="M156,338 Q200,366 244,338 L234,328 Q200,352 166,328 Z" fill="#1E293B" />
      <path
        d="M163,335 Q200,360 237,335"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />

      {/* Heart-R chest emblem. */}
      <g transform="translate(234 424) scale(1.5)" data-part="emblem">
        <path
          d="M0,7 C-9,1 -12,-5 -9,-9 C-6,-13 -1,-11 0,-7 C1,-11 6,-13 9,-9 C12,-5 9,1 0,7 Z"
          fill="currentColor"
          fillOpacity="0.18"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <path
          d="M-2.6,2.4 V-7.4 H0.8 A2.5,2.5 0 0 1 0.8,-2.4 H-2.6 M0.4,-2.4 L3.2,2.2"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </g>
  );
}

function ShoulderPad() {
  return (
    <g>
      <path
        d="M40,520 V480 C36,436 52,402 92,390 C116,383 134,394 138,414 L141,520 Z"
        fill="#FFFFFF"
        stroke={SHELL_EDGE}
        strokeWidth="1.5"
      />
      <path d="M54,436 C58,416 70,404 90,398" fill="none" stroke="#E2E8F0" strokeWidth="3" strokeLinecap="round" />
      <path d="M138,414 L141,520" fill="none" stroke="#CBD5E1" strokeWidth="1.5" />
      <circle cx="98" cy="447" r="13" fill="#1E293B" stroke="#3B4A61" strokeWidth="3" />
      <circle cx="98" cy="447" r="4.5" fill="#475569" />
    </g>
  );
}

function HairBack({ fill }: { fill: string }) {
  return (
    <path
      d="M200,58 C272,58 318,106 318,184 C318,236 324,278 312,308 C294,316 274,311 262,301 L138,301 C126,311 106,316 88,308 C76,278 82,236 82,184 C82,106 128,58 200,58 Z"
      fill={fill}
      stroke="#2B4170"
      strokeWidth="2"
      data-part="hair"
    />
  );
}

function HairFront({ fill }: { fill: string }) {
  const side = (
    <>
      {/* Bangs sweeping from the center part. */}
      <path
        d="M200,82 C164,84 130,102 116,138 C107,162 106,192 109,222 C115,194 126,170 145,150 C163,132 186,116 200,97 Z"
        fill={fill}
      />
      {/* Side lock framing the cheek. */}
      <path
        d="M110,150 C99,198 101,262 118,310 C128,306 134,296 135,285 C124,252 121,208 125,168 Z"
        fill={fill}
      />
      {/* Shine and glowing streaks. */}
      <path
        d="M176,66 C150,72 124,92 110,122"
        fill="none"
        stroke="#33508A"
        strokeWidth="4"
        strokeLinecap="round"
        strokeOpacity="0.8"
      />
      <path
        d="M186,96 C164,108 146,126 136,150"
        fill="none"
        stroke="#3B5486"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path
        d="M194,92 C170,104 150,124 138,156"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeOpacity="0.9"
      />
      <path
        d="M114,198 C111,234 114,266 123,294"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeOpacity="0.75"
      />
    </>
  );
  return (
    <g data-part="hair-front">
      {side}
      <g transform="matrix(-1 0 0 1 400 0)">{side}</g>
    </g>
  );
}

function FaceDetails() {
  return (
    <g fill="none" strokeLinecap="round">
      {/* Panel seams. */}
      <path d="M142,240 C141,260 152,276 172,286" stroke="#C3CDDA" strokeWidth="1.2" />
      <path d="M258,240 C259,260 248,276 228,286" stroke="#C3CDDA" strokeWidth="1.2" />
      {/* Nose. */}
      <path d="M197,234 Q200,237 203,234" stroke="#B4BFCD" strokeWidth="1.6" />
    </g>
  );
}

function CatEar() {
  return (
    <g data-part="cat-ear">
      <path
        d="M96,108 Q90,62 102,28 Q144,38 172,64 Z"
        fill={SHELL}
        stroke={SHELL_EDGE}
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M108,92 Q105,62 113,44 Q138,52 157,68 Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="7"
        strokeOpacity="0.35"
        strokeLinejoin="round"
      />
      <path d="M108,92 Q105,62 113,44 Q138,52 157,68 Z" fill="currentColor" />
    </g>
  );
}

function Headband() {
  return (
    <g data-part="headband">
      <CatEar />
      <g transform="matrix(-1 0 0 1 400 0)">
        <CatEar />
      </g>
      <path
        d="M80,178 C76,96 138,52 200,52 C262,52 324,96 320,178"
        fill="none"
        stroke={SHELL_EDGE}
        strokeWidth="16"
        strokeLinecap="round"
      />
      <path
        d="M80,178 C76,96 138,52 200,52 C262,52 324,96 320,178"
        fill="none"
        stroke={SHELL}
        strokeWidth="12"
        strokeLinecap="round"
      />
    </g>
  );
}

function Headphones() {
  const cup = (
    <>
      <rect x="94" y="170" width="12" height="66" rx="6" fill="#334155" />
      <rect x="60" y="158" width="40" height="90" rx="18" fill={SHELL} stroke={SHELL_EDGE} strokeWidth="2" />
      <rect x="66" y="178" width="6" height="52" rx="3" fill="currentColor" />
      <rect
        x="64"
        y="176"
        width="10"
        height="56"
        rx="5"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.3"
        strokeWidth="3"
      />
    </>
  );
  return (
    <g data-part="headphones">
      {cup}
      <g transform="matrix(-1 0 0 1 400 0)">{cup}</g>
    </g>
  );
}
