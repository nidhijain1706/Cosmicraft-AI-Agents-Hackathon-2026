/**
 * Canvas textures for the text printed on the desk's surfaces (labels,
 * notebook facts, the monitor, the calendar...). They are drawn flat; the
 * isometric camera shears them, so they read like the design's iso type.
 */

import * as THREE from "three";

import { DESK_TONES as T } from "./world";

/** Pixels per desk unit in the textures. */
const PX = 160;

export interface TextRun {
  text: string;
  /** Position in desk units from the plane's top-left corner (baseline). */
  x: number;
  y: number;
  /** Font size in desk units. */
  size: number;
  weight?: number;
  color?: string;
  italic?: boolean;
  mono?: boolean;
}

export interface Shape {
  kind: "rect" | "dot" | "line";
  x: number;
  y: number;
  w?: number;
  h?: number;
  r?: number;
  color: string;
  /** Line end, for `line`. */
  x2?: number;
  width?: number;
}

export interface Drawing {
  /** Plane size in desk units. */
  w: number;
  h: number;
  background?: string;
  shapes?: Shape[];
  runs?: TextRun[];
}

let displayFamily = "ui-sans-serif, system-ui, sans-serif";
let monoFamily = "ui-monospace, monospace";

/** Read the page's Gabarito and JetBrains Mono families (next/font gives them generated names). */
export async function loadDeskFonts(root: HTMLElement): Promise<void> {
  const style = getComputedStyle(root);
  const display = style.getPropertyValue("--theme-display").trim();
  const mono = style.getPropertyValue("--font-jetbrains").trim();
  if (display) displayFamily = display;
  if (mono) monoFamily = `${mono}, ui-monospace, monospace`;
  try {
    await Promise.all([
      document.fonts.load(`500 48px ${displayFamily}`),
      document.fonts.load(`600 48px ${displayFamily}`),
      document.fonts.load(`400 48px ${monoFamily}`),
    ]);
  } catch {
    // Fall back to system fonts; the text still reads.
  }
}

function paint(canvas: HTMLCanvasElement, drawing: Drawing) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (drawing.background) {
    ctx.fillStyle = drawing.background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  for (const shape of drawing.shapes ?? []) {
    ctx.fillStyle = shape.color;
    ctx.strokeStyle = shape.color;
    if (shape.kind === "rect") {
      const r = (shape.r ?? 0) * PX;
      ctx.beginPath();
      ctx.roundRect(shape.x * PX, shape.y * PX, (shape.w ?? 0) * PX, (shape.h ?? 0) * PX, r);
      ctx.fill();
    } else if (shape.kind === "dot") {
      ctx.beginPath();
      ctx.arc(shape.x * PX, shape.y * PX, (shape.r ?? 0.1) * PX, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.lineWidth = (shape.width ?? 0.1) * PX;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(shape.x * PX, shape.y * PX);
      ctx.lineTo((shape.x2 ?? shape.x) * PX, shape.y * PX);
      ctx.stroke();
    }
  }
  ctx.textBaseline = "alphabetic";
  for (const run of drawing.runs ?? []) {
    ctx.fillStyle = run.color ?? T.ink;
    const family = run.mono ? monoFamily : displayFamily;
    ctx.font = `${run.italic ? "italic " : ""}${run.weight ?? 500} ${run.size * PX}px ${family}`;
    ctx.fillText(run.text, run.x * PX, run.y * PX);
  }
}

/** A texture for `drawing`, plus a `repaint` to call once the fonts have loaded. */
export function makeTexture(drawing: Drawing): { texture: THREE.CanvasTexture; repaint: () => void } {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(2, Math.round(drawing.w * PX));
  canvas.height = Math.max(2, Math.round(drawing.h * PX));
  paint(canvas, drawing);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return {
    texture,
    repaint: () => {
      paint(canvas, drawing);
      texture.needsUpdate = true;
    },
  };
}

// ---------------------------------------------------------------------------
// The drawings (positions mirror IsoDesk's SVG stills)
// ---------------------------------------------------------------------------

export const NOTEBOOK_LINES: Drawing = {
  w: 5,
  h: 3.2,
  shapes: [0.7, 1.2, 1.7, 2.2, 2.7].flatMap((y) => [
    { kind: "line" as const, x: 0.3, x2: 2.1, y, width: 0.09, color: "#c8d6f5" },
    { kind: "line" as const, x: 2.8, x2: 4.6, y, width: 0.09, color: "#c8d6f5" },
  ]),
};

export const NOTEBOOK_FACTS: Drawing = {
  w: 5,
  h: 3.2,
  shapes: [{ kind: "rect", x: 2.75, y: 1.15, w: 2.15, h: 0.4, color: T.highlighter }],
  runs: [
    { text: "Aarav", x: 0.35, y: 0.75, size: 0.5, weight: 600 },
    { text: "Studying", x: 0.35, y: 1.35, size: 0.22, color: T.pencil },
    { text: "Linear Algebra", x: 0.35, y: 1.75, size: 0.3, weight: 600 },
    { text: "Exam", x: 0.35, y: 2.3, size: 0.22, color: T.pencil },
    { text: "Friday", x: 0.35, y: 2.7, size: 0.3, weight: 600 },
    { text: "Weak spot", x: 2.8, y: 0.75, size: 0.22, color: T.pencil },
    { text: "Eigenvalues", x: 2.8, y: 1.48, size: 0.38, weight: 600 },
    { text: "Simon high score", x: 2.8, y: 2.0, size: 0.22, color: T.pencil },
    { text: "5", x: 2.8, y: 2.35, size: 0.3, weight: 600 },
    { text: "Likes", x: 2.8, y: 2.7, size: 0.22, color: T.pencil },
    { text: "hints first", x: 2.8, y: 3.05, size: 0.3, weight: 600 },
  ],
};

/** The monitor's screen (4.7 x 3.4 units), at rest: "Studio" and three bars. */
export const SCREEN_REST: Drawing = {
  w: 4.7,
  h: 3.4,
  background: T.top,
  shapes: [
    { kind: "line", x: 0.3, x2: 2.55, y: 1.05, width: 0.12, color: "#c8d6f5" },
    { kind: "line", x: 0.3, x2: 3.55, y: 1.45, width: 0.12, color: T.pink },
    { kind: "line", x: 0.3, x2: 2.05, y: 1.85, width: 0.12, color: T.blue },
  ],
  runs: [{ text: "Studio", x: 0.3, y: 0.7, size: 0.42 }],
};

const TRACE_ROWS: Array<[string, string, string, string, string, string]> = [
  ["Author", "Draft 1: lights strobe every 120 ms", "draft", T.blue, "#e5ebff", T.blueLip],
  ["Tester", "Flash under 250 ms. Not safe.", "rejected", T.pink, "#ffe4e9", "#b4234a"],
  ["Author", "Draft 2: pulses every 400 ms", "draft", T.blue, "#e5ebff", T.blueLip],
  ["Tester", "Every flash is 250 ms or longer", "passed", T.pink, T.ink, "#ffffff"],
];

/** The Studio trace: the Author drafts, the Tester rejects, the second draft passes. */
export const SCREEN_TRACE: Drawing = {
  w: 4.7,
  h: 3.4,
  background: T.top,
  shapes: [
    ...TRACE_ROWS.flatMap(([, , , dot, tagFill], i): Shape[] => [
      { kind: "dot", x: 0.3, y: 0.88 + i * 0.48, r: 0.1, color: dot },
      { kind: "rect", x: 3.9, y: 0.72 + i * 0.48, w: 0.66, h: 0.27, r: 0.08, color: tagFill },
    ]),
    { kind: "rect", x: 0.2, y: 2.85, w: 1.9, h: 0.34, r: 0.08, color: T.blue },
  ],
  runs: [
    { text: "\u201cdisco strobe party\u201d", x: 0.2, y: 0.45, size: 0.3, weight: 600 },
    ...TRACE_ROWS.flatMap(([who, what, verdict, , , tagInk], i): TextRun[] => [
      { text: who, x: 0.5, y: 0.94 + i * 0.48, size: 0.17, weight: 600 },
      { text: what, x: 1.35, y: 0.94 + i * 0.48, size: 0.16, color: T.pencil },
      { text: verdict, x: 3.97, y: 0.92 + i * 0.48, size: 0.15, weight: 600, color: tagInk },
    ]),
    { text: "Export BehaviorJSON", x: 0.35, y: 3.08, size: 0.16, weight: 600, color: "#ffffff" },
    { text: "disco_strobe_party.v2", x: 2.25, y: 3.08, size: 0.14, color: T.pencil, mono: true },
  ],
};

/** The streak calendar's front (3 x 2.1 units). */
export const CALENDAR_FRONT: Drawing = {
  w: 2.8,
  h: 2.1,
  shapes: [0, 1, 2, 3, 4, 5, 6].map((i) => ({
    kind: "dot" as const,
    x: 0.42 + i * 0.36,
    y: 1.15,
    r: 0.12,
    color: i < 3 ? T.blue : "#d5e0f7",
  })),
  runs: [
    { text: "3 days", x: 0.25, y: 0.75, size: 0.5, weight: 600 },
    { text: "Sunday is rest", x: 0.25, y: 1.6, size: 0.16, color: T.pencil },
  ],
};

/** The chest's right side in the Wardrobe scene. */
export const CHEST_COINS: Drawing = {
  w: 3.1,
  h: 3.6,
  runs: [
    { text: "745", x: 0.4, y: 1.5, size: 0.85, weight: 600 },
    { text: "coins to spend", x: 0.4, y: 2.05, size: 0.3, color: T.pencil },
  ],
};

export function deskLabel(text: string, size = 0.42): Drawing {
  return { w: text.length * size * 0.62 + 0.2, h: size * 1.4, runs: [{ text, x: 0.05, y: size * 1.05, size, color: T.pencil, italic: true }] };
}

export const FOCUS_CLOCK: Drawing = { w: 3.6, h: 1.3, runs: [{ text: "18:42", x: 0.05, y: 1.05, size: 0.95, weight: 600 }] };

export const CHECK_IN_NOTE: Drawing = {
  w: 2.2,
  h: 2.2,
  background: T.highlighter,
  shapes: [{ kind: "rect", x: 0.3, y: 1.5, w: 0.65, h: 0.32, r: 0.08, color: T.ink }],
  runs: [
    { text: "REVA asks", x: 0.3, y: 0.5, size: 0.18, color: T.pencil },
    { text: "Did you finish", x: 0.3, y: 0.9, size: 0.26, weight: 600 },
    { text: "Eigenvalues?", x: 0.3, y: 1.25, size: 0.26, weight: 600 },
    { text: "Yes", x: 0.45, y: 1.73, size: 0.18, weight: 600, color: "#ffffff" },
    { text: "Not yet", x: 1.15, y: 1.73, size: 0.18 },
  ],
};

export const BEANIE_TAG: Drawing = {
  w: 4.4,
  h: 0.55,
  background: T.highlighter,
  runs: [{ text: "Scholar Beanie, 90 coins", x: 0.15, y: 0.4, size: 0.32, weight: 600 }],
};
