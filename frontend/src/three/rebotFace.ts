/**
 * REBOT's screen face, drawn to a 2D canvas that the 3D model uses as a
 * texture. Kept apart from three.js so the expression logic can be unit
 * tested without WebGL.
 *
 * The face is a navy screen with cyan eyes, a small mouth and pink cheeks
 * (see the REBOT sheet in the design PDF, p. 14). Each of the 10 BehaviorJSON
 * eye presets has its own eye shape; `face` wearables (glasses, visor) are
 * drawn on the screen too, so they never clip the head.
 */

import { EYE_PRESETS, type EyePreset } from "@/types/rebot";

export const FACE_SCREEN = "#18213f";
export const FACE_EYE = "#8af3ff";
export const FACE_CHEEK = "#ff8fa3";

/** One eye, in the face canvas's own units (width 1, height 0.78). */
export type EyeShape =
  | "pill" //   vertical rounded bar (open)
  | "dot" //    round dot (neutral)
  | "arc" //    ∩, happy closed
  | "cup" //    ∪, sleepy closed
  | "dash" //   horizontal bar (focused, blink)
  | "gem" //    pentagon sparkle (excited)
  | "droop" //  pill with a sad lid
  | "spiral" // dizzy
  | "up"; //    pill looking up (thinking)

export type MouthShape = "smile" | "grin" | "o" | "flat" | "frown" | "wavy" | "small";

export interface FaceSpec {
  eyes: [EyeShape, EyeShape];
  mouth: MouthShape;
  cheeks: boolean;
  /** Three thinking dots beside the face. */
  dots: boolean;
}

export const FACES: Readonly<Record<EyePreset, FaceSpec>> = {
  neutral: { eyes: ["dot", "dot"], mouth: "small", cheeks: true, dots: false },
  happy: { eyes: ["arc", "arc"], mouth: "smile", cheeks: true, dots: false },
  curious: { eyes: ["pill", "pill"], mouth: "o", cheeks: true, dots: false },
  focused: { eyes: ["dash", "dash"], mouth: "small", cheeks: true, dots: false },
  sleepy: { eyes: ["cup", "cup"], mouth: "small", cheeks: true, dots: false },
  excited: { eyes: ["gem", "gem"], mouth: "grin", cheeks: true, dots: false },
  sad: { eyes: ["droop", "droop"], mouth: "frown", cheeks: false, dots: false },
  wink: { eyes: ["pill", "arc"], mouth: "smile", cheeks: true, dots: false },
  thinking: { eyes: ["up", "up"], mouth: "flat", cheeks: false, dots: true },
  dizzy: { eyes: ["spiral", "spiral"], mouth: "wavy", cheeks: true, dots: false },
};

/** Unknown presets fall back to `neutral`, like the SVG robot. */
export function resolvePreset(eyes: string | undefined | null): EyePreset {
  return (EYE_PRESETS as readonly string[]).includes(eyes ?? "") ? (eyes as EyePreset) : "neutral";
}

/** Eyes that read as open, so a blink can close them. */
const BLINKABLE: ReadonlySet<EyeShape> = new Set(["pill", "dot", "up", "droop"]);

export interface FaceState {
  preset: EyePreset;
  /** Eyes briefly closed. */
  blink?: boolean;
  /** 0 (closed) to 1: mouth opening while REBOT speaks. */
  mouthOpen?: number;
  /** `face` slot wearable, by asset key. */
  faceWear?: string | null;
}

/** The spec actually drawn: the preset, with blink and speech applied. */
export function faceFor(state: FaceState): FaceSpec {
  const base = FACES[resolvePreset(state.preset)];
  const eyes = base.eyes.map((eye) => (state.blink && BLINKABLE.has(eye) ? "dash" : eye)) as [
    EyeShape,
    EyeShape,
  ];
  return { ...base, eyes };
}

type Ctx = Pick<
  CanvasRenderingContext2D,
  | "beginPath"
  | "moveTo"
  | "lineTo"
  | "bezierCurveTo"
  | "arc"
  | "ellipse"
  | "closePath"
  | "fill"
  | "stroke"
  | "fillRect"
  | "clearRect"
  | "roundRect"
  | "save"
  | "restore"
  | "translate"
  | "rotate"
  | "quadraticCurveTo"
> & {
  fillStyle: CanvasRenderingContext2D["fillStyle"];
  strokeStyle: CanvasRenderingContext2D["strokeStyle"];
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
};

function pill(ctx: Ctx, x: number, y: number, w: number, h: number) {
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - h / 2, w, h, Math.min(w, h) / 2);
  ctx.fill();
}

function drawEye(ctx: Ctx, shape: EyeShape, x: number, y: number, s: number, mirror: number) {
  ctx.fillStyle = FACE_EYE;
  ctx.strokeStyle = FACE_EYE;
  ctx.lineWidth = 0.055 * s;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  switch (shape) {
    case "pill":
      pill(ctx, x, y, 0.11 * s, 0.24 * s);
      break;
    case "up":
      pill(ctx, x + 0.02 * s, y - 0.05 * s, 0.11 * s, 0.17 * s);
      break;
    case "dot":
      ctx.beginPath();
      ctx.arc(x, y, 0.07 * s, 0, Math.PI * 2);
      ctx.fill();
      break;
    case "dash":
      pill(ctx, x, y, 0.2 * s, 0.06 * s);
      break;
    case "arc":
      ctx.beginPath();
      ctx.arc(x, y + 0.04 * s, 0.09 * s, Math.PI * 1.08, Math.PI * 1.92);
      ctx.stroke();
      break;
    case "cup":
      ctx.beginPath();
      ctx.arc(x, y - 0.03 * s, 0.09 * s, Math.PI * 0.1, Math.PI * 0.9);
      ctx.stroke();
      break;
    case "gem": {
      ctx.beginPath();
      for (let i = 0; i < 5; i += 1) {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / 5 + mirror * 0.2;
        const px = x + Math.cos(a) * 0.1 * s;
        const py = y + Math.sin(a) * 0.1 * s;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "droop":
      pill(ctx, x, y + 0.03 * s, 0.11 * s, 0.17 * s);
      // A slanted lid line above, inner end raised.
      ctx.beginPath();
      ctx.moveTo(x - 0.09 * s * mirror, y - 0.16 * s);
      ctx.lineTo(x + 0.08 * s * mirror, y - 0.1 * s);
      ctx.stroke();
      break;
    case "spiral": {
      ctx.lineWidth = 0.035 * s;
      ctx.beginPath();
      for (let t = 0; t <= 1; t += 0.02) {
        const a = t * Math.PI * 4 * mirror;
        const r = 0.01 * s + t * 0.09 * s;
        const px = x + Math.cos(a) * r;
        const py = y + Math.sin(a) * r;
        if (t === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      break;
    }
  }
}

function drawMouth(ctx: Ctx, shape: MouthShape, x: number, y: number, s: number, open: number) {
  ctx.strokeStyle = FACE_EYE;
  ctx.fillStyle = FACE_EYE;
  ctx.lineWidth = 0.035 * s;
  ctx.lineCap = "round";
  if (open > 0.05) {
    ctx.beginPath();
    ctx.ellipse(x, y + 0.01 * s, 0.05 * s, 0.015 * s + open * 0.045 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.beginPath();
  switch (shape) {
    case "small":
      ctx.arc(x, y - 0.015 * s, 0.035 * s, Math.PI * 0.15, Math.PI * 0.85);
      ctx.stroke();
      break;
    case "smile":
      ctx.arc(x, y - 0.025 * s, 0.05 * s, Math.PI * 0.12, Math.PI * 0.88);
      ctx.stroke();
      break;
    case "grin":
      ctx.moveTo(x - 0.06 * s, y - 0.01 * s);
      ctx.quadraticCurveTo(x, y + 0.09 * s, x + 0.06 * s, y - 0.01 * s);
      ctx.closePath();
      ctx.fill();
      break;
    case "o":
      ctx.ellipse(x, y + 0.005 * s, 0.025 * s, 0.03 * s, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    case "flat":
      ctx.moveTo(x - 0.035 * s, y);
      ctx.lineTo(x + 0.045 * s, y - 0.01 * s);
      ctx.stroke();
      break;
    case "frown":
      ctx.arc(x, y + 0.04 * s, 0.045 * s, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
      break;
    case "wavy":
      ctx.moveTo(x - 0.06 * s, y);
      ctx.quadraticCurveTo(x - 0.03 * s, y - 0.03 * s, x, y);
      ctx.quadraticCurveTo(x + 0.03 * s, y + 0.03 * s, x + 0.06 * s, y);
      ctx.stroke();
      break;
  }
}

function drawFaceWear(ctx: Ctx, key: string, w: number, h: number, eyeY: number, s: number) {
  if (key === "focus_glasses") {
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 0.03 * s;
    for (const ex of [0.3, 0.7]) {
      ctx.beginPath();
      ctx.arc(ex * w, eyeY, 0.13 * s, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(0.43 * w, eyeY);
    ctx.lineTo(0.57 * w, eyeY);
    ctx.stroke();
  } else if (key === "star_visor") {
    ctx.save();
    ctx.fillStyle = "#ffe04a";
    ctx.beginPath();
    ctx.roundRect(0.08 * w, eyeY - 0.12 * s, 0.84 * w, 0.24 * s, 0.12 * s);
    ctx.fill();
    ctx.fillStyle = FACE_SCREEN;
    for (const ex of [0.3, 0.7]) {
      ctx.beginPath();
      for (let i = 0; i < 10; i += 1) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 === 0 ? 0.075 * s : 0.032 * s;
        const px = ex * w + Math.cos(a) * r;
        const py = eyeY + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  } else if (key === "hero_mask") {
    // A red band across the eyes, with eye holes so the expression shows.
    ctx.save();
    ctx.fillStyle = "#dc2626";
    ctx.beginPath();
    ctx.roundRect(0.1 * w, eyeY - 0.13 * s, 0.8 * w, 0.26 * s, 0.13 * s);
    for (const ex of [0.3, 0.7]) {
      ctx.moveTo(ex * w + 0.1 * s, eyeY);
      ctx.ellipse(ex * w, eyeY, 0.1 * s, 0.085 * s, 0, 0, Math.PI * 2, true);
    }
    ctx.fill("evenodd");
    ctx.restore();
  } else if (key === "cool_shades") {
    ctx.save();
    ctx.fillStyle = "#0b1020";
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 0.02 * s;
    for (const ex of [0.3, 0.7]) {
      ctx.beginPath();
      ctx.roundRect(ex * w - 0.15 * s, eyeY - 0.09 * s, 0.3 * s, 0.17 * s, 0.07 * s);
      ctx.fill();
      ctx.stroke();
      // A glint.
      ctx.beginPath();
      ctx.moveTo(ex * w - 0.09 * s, eyeY - 0.04 * s);
      ctx.lineTo(ex * w - 0.03 * s, eyeY - 0.07 * s);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(0.3 * w + 0.15 * s, eyeY - 0.04 * s);
    ctx.lineTo(0.7 * w - 0.15 * s, eyeY - 0.04 * s);
    ctx.stroke();
    ctx.restore();
  } else if (key === "heart_glasses") {
    ctx.save();
    ctx.strokeStyle = "#f472b6";
    ctx.fillStyle = "rgba(244, 114, 182, 0.35)";
    ctx.lineWidth = 0.03 * s;
    for (const ex of [0.3, 0.7]) {
      const r = 0.13 * s;
      const cx = ex * w;
      const cy = eyeY - 0.02 * s;
      ctx.beginPath();
      ctx.moveTo(cx, cy + r);
      ctx.bezierCurveTo(cx - 1.4 * r, cy, cx - 0.9 * r, cy - 1.0 * r, cx, cy - 0.45 * r);
      ctx.bezierCurveTo(cx + 0.9 * r, cy - 1.0 * r, cx + 1.4 * r, cy, cx, cy + r);
      ctx.fill();
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(0.43 * w, eyeY - 0.03 * s);
    ctx.lineTo(0.57 * w, eyeY - 0.03 * s);
    ctx.stroke();
    ctx.restore();
  }
  void h;
}

/**
 * Draw the whole screen into a `w` by `h` canvas context. Returns the spec
 * it drew, which tests use to check the preset mapping.
 */
export function drawFace(ctx: Ctx, w: number, h: number, state: FaceState): FaceSpec {
  const spec = faceFor(state);
  const s = w; // shapes are sized relative to the screen width
  ctx.fillStyle = FACE_SCREEN;
  ctx.fillRect(0, 0, w, h);
  const eyeY = h * 0.43;
  drawEye(ctx, spec.eyes[0], w * 0.3, eyeY, s, -1);
  drawEye(ctx, spec.eyes[1], w * 0.7, eyeY, s, 1);
  if (spec.cheeks) {
    ctx.fillStyle = FACE_CHEEK;
    for (const cx of [0.12, 0.88]) {
      ctx.beginPath();
      ctx.arc(cx * w, h * 0.63, 0.045 * s, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  drawMouth(ctx, spec.mouth, w * 0.5, h * 0.7, s, state.mouthOpen ?? 0);
  if (spec.dots) {
    ctx.fillStyle = FACE_EYE;
    for (let i = 0; i < 3; i += 1) {
      ctx.beginPath();
      ctx.arc(w * (0.78 + i * 0.06), h * 0.18, 0.016 * s, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (state.faceWear) drawFaceWear(ctx, state.faceWear, w, h, eyeY, s);
  return spec;
}
