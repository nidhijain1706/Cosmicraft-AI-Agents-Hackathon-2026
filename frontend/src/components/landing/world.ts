/**
 * The Desk Diorama world: one isometric study desk whose objects are REBOT's
 * features (notebook = Memory, tomato timer = Focus, Simon pads = break games,
 * calendar = streak, monitor = Study, drawer chest = Wardrobe).
 *
 * Coordinates are desk units: `x` runs to the lower right, `y` to the lower
 * left and `z` up. `project` turns them into flat iso screen units, used by
 * the server-rendered stills (`IsoDesk`); the 3D scene uses the same numbers
 * as world positions, so both agree on where everything sits.
 */

export const COS30 = Math.cos(Math.PI / 6);

/** Flat iso projection: desk units to screen units (y grows downwards). */
export function project(x: number, y: number, z = 0): [number, number] {
  return [(x - y) * COS30, (x + y) * 0.5 - z];
}

/** The 3 flat tones of a solid: its top, its lower-left face and its lower-right face. */
export interface Tones {
  top: string;
  left: string;
  right: string;
}

export interface Solid {
  id: string;
  x: number;
  y: number;
  z: number;
  /** Size along x. */
  w: number;
  /** Size along y. */
  d: number;
  /** Height. */
  h: number;
  tones: Tones;
}

export const DESK_TONES = {
  sky: "#eaf1ff",
  top: "#ffffff",
  edge: "#c8d6f5",
  left: "#d5e0f7",
  right: "#bcccf0",
  blue: "#3a62ff",
  blueLip: "#2643c4",
  highlighter: "#ffe04a",
  pink: "#ff9db4",
  ink: "#1b2440",
  pencil: "#56618a",
  coin: "#ffd21f",
} as const;

const T = DESK_TONES;

export const DESK: Solid = {
  id: "desk",
  x: 0,
  y: 0,
  z: -0.9,
  w: 16,
  d: 10,
  h: 0.9,
  tones: { top: T.top, left: T.left, right: T.right },
};

/** Fixed solids, back to front. */
export const SOLIDS: Solid[] = [
  { id: "monitor-base", x: 12.3, y: 0.5, z: 0, w: 2, d: 1.6, h: 0.16, tones: { top: T.top, left: T.left, right: T.right } },
  { id: "monitor-neck", x: 13.1, y: 0.6, z: 0.16, w: 0.4, d: 0.3, h: 1.1, tones: { top: T.ink, left: T.ink, right: "#11182e" } },
  { id: "monitor", x: 10.6, y: 0.45, z: 1.15, w: 5.2, d: 0.45, h: 3.9, tones: { top: "#2c375e", left: T.ink, right: "#11182e" } },
  { id: "notebook", x: 4, y: 1.4, z: 0, w: 5, d: 3.2, h: 0.32, tones: { top: T.top, left: T.blue, right: T.blueLip } },
  { id: "calendar", x: 0.4, y: 6.3, z: 0, w: 2.8, d: 0.8, h: 2.1, tones: { top: T.top, left: T.top, right: T.right } },
  { id: "chest", x: 12.8, y: 3.6, z: 0, w: 3, d: 3.1, h: 3.6, tones: { top: T.top, left: T.left, right: T.right } },
  { id: "pad-blue", x: 6.2, y: 6.3, z: 0, w: 1.5, d: 1.5, h: 0.36, tones: { top: T.blue, left: T.blueLip, right: T.blueLip } },
  { id: "pad-yellow", x: 7.8, y: 6.3, z: 0, w: 1.5, d: 1.5, h: 0.36, tones: { top: T.highlighter, left: "#e0bd1d", right: "#c9a812" } },
  { id: "pad-pink", x: 6.2, y: 7.9, z: 0, w: 1.5, d: 1.5, h: 0.36, tones: { top: T.pink, left: "#e88aa1", right: "#d97690" } },
  { id: "pad-ink", x: 7.8, y: 7.9, z: 0, w: 1.5, d: 1.5, h: 0.36, tones: { top: T.ink, left: "#11182e", right: "#0b1020" } },
  { id: "block", x: 8.4, y: 9.5, z: 0, w: 0.8, d: 0.8, h: 0.8, tones: { top: T.pink, left: "#f5a9bb", right: "#e88aa1" } },
];

/** The drawer, closed (hero) or pulled out 1.5 units with coins inside (Wardrobe scene). */
export function drawer(open: boolean): Solid {
  return {
    id: "drawer",
    x: 13.1,
    // Its front sits 0.8 proud of the chest (front face at y = 6.7), or 1.5 units further out.
    y: (open ? 9 : 7.5) - 2.6,
    z: 1.9,
    w: 2.5,
    d: 2.6,
    h: 1.4,
    tones: { top: T.blueLip, left: T.blue, right: T.blueLip },
  };
}

/** A printed label lying flat on the desk top, reading towards the lower right. */
export interface DeskLabel {
  text: string;
  x: number;
  y: number;
  size: number;
}

export const DESK_LABELS: DeskLabel[] = [
  { text: "Memory", x: 4.3, y: 5.15, size: 0.42 },
  { text: "Focus", x: 3.6, y: 6.55, size: 0.42 },
  { text: "Break games", x: 5.7, y: 9.75, size: 0.42 },
  { text: "Wardrobe", x: 12.4, y: 9.55, size: 0.42 },
];

/**
 * Each desk object opens the part of the app it stands for: REBOT opens Today,
 * the notebook and monitor Study, the tomato timer Focus, the calendar the
 * Daily Streak (on the Focus page), the Simon pads Games and the drawer chest
 * the Wardrobe.
 */
export const DESK_LINKS = {
  rebot: { href: "/app", label: "Open Today" },
  study: { href: "/app/study", label: "Open Study" },
  focus: { href: "/app/focus", label: "Open Focus" },
  streak: { href: "/app/focus#streak", label: "See your daily streak" },
  games: { href: "/app/games", label: "Play break games" },
  wardrobe: { href: "/app/wardrobe", label: "Open the Wardrobe" },
} as const;

export type DeskLinkId = keyof typeof DESK_LINKS;

/** Which link a desk object (a solid's id, or "rebot", "tomato", ...) opens, if any. */
export function deskLinkFor(objectId: string): DeskLinkId | null {
  if (objectId === "rebot") return "rebot";
  if (objectId === "notebook" || objectId === "pencil" || objectId.startsWith("monitor")) return "study";
  if (objectId === "tomato" || objectId === "note") return "focus";
  if (objectId === "calendar") return "streak";
  if (objectId.startsWith("pad-") || objectId === "block") return "games";
  if (objectId === "chest" || objectId === "drawer" || objectId === "coins") return "wardrobe";
  return null;
}

/** Where the tomato timer sits. */
export const TOMATO_SPOT = { x: 4.9, y: 5.6 } as const;

/** Where REBOT stands, and the still each scene shows. */
export const REBOT_SPOT = { x: 9.5, y: 5.1 } as const;

export type SceneId = "hero" | "memory" | "focus" | "wardrobe";

export interface SceneCamera {
  /** Desk point the camera looks at. */
  at: [number, number, number];
  /** Zoom: screen pixels per desk unit at the reference size (1440 x 900, or 390 x 440 on phones). */
  scale: number;
  /** Where on screen the target lands, as fractions of width and height. */
  frame: [number, number];
}

export interface SceneDef {
  id: SceneId;
  camera: SceneCamera;
  /** Phone camera, for a portrait still below the copy. */
  mobile: SceneCamera;
  /** REBOT in this scene: which still, and where she stands. */
  rebot: { src: string; x: number; y: number; height: number } | null;
  /** Things this scene leaves out (they fade out during the camera move). */
  hide: readonly string[];
  /** Where the copy sits: above the desk, or under it for close-ups high on the screen. */
  copy: "top" | "bottom";
}

const PADS = ["pad-blue", "pad-yellow", "pad-pink", "pad-ink", "block"];
const MONITOR = ["monitor", "monitor-neck", "monitor-base"];

/**
 * Scene order and cameras. Desktop zooms keep the ratios of the design's
 * per-scene `S` values (58, 150, 118, 108), calibrated so the hero desk
 * spans the frame the way `landing-02-hero` does.
 */
export const SCENES: readonly SceneDef[] = [
  {
    id: "hero",
    camera: { at: [8, 5, 0], scale: 42, frame: [0.72, 0.62] },
    mobile: { at: [9, 4.4, 1], scale: 21, frame: [0.5, 0.5] },
    rebot: { src: "/landing/rebot-happy.webp", x: REBOT_SPOT.x, y: REBOT_SPOT.y, height: 6.2 },
    hide: ["note"],
    copy: "top",
  },
  {
    id: "memory",
    camera: { at: [6.5, 3, 0.3], scale: 74, frame: [0.55, 0.64] },
    mobile: { at: [8.2, 2.6, 0.3], scale: 32, frame: [0.49, 0.5] },
    // Beside the notebook (to the right of its right edge on screen, x - y > 10.2), not in
    // front of its "Weak topic" line.
    rebot: { src: "/landing/rebot-happy.webp", x: 12.4, y: 2.1, height: 6.2 },
    hide: ["calendar", ...PADS, "chest", "drawer", ...MONITOR, "note", "tomato", "coins", "star"],
    copy: "top",
  },
  {
    id: "focus",
    camera: { at: [6, 7.2, 0.5], scale: 64, frame: [0.67, 0.56] },
    mobile: { at: [6.3, 7.4, 0.5], scale: 30, frame: [0.5, 0.5] },
    rebot: null,
    hide: ["chest", "drawer", ...MONITOR, "coins", "star", "pencil", "block"],
    copy: "top",
  },
  {
    id: "wardrobe",
    camera: { at: [12.4, 6, 1.6], scale: 76, frame: [0.68, 0.56] },
    mobile: { at: [12.6, 6.2, 1.6], scale: 31, frame: [0.5, 0.5] },
    rebot: { src: "/landing/rebot-dressed.webp", x: 10.3, y: 6.4, height: 6.2 },
    hide: ["notebook", "pencil", "calendar", ...PADS, ...MONITOR, "note", "tomato", "coins", "star"],
    copy: "top",
  },
];

export const DESKTOP_VIEW = [1440, 900] as const;

/**
 * The copy doesn't shrink as fast as the window, so between these widths the desk
 * (3D and the flat pictures alike) moves out from under it: from the designed layout
 * at 1280 px to the narrowest desktop layout at 768 px (below that, phones stack the
 * picture under the text).
 */
export const NARROW_FROM = 1280;
export const NARROW_TO = 768;
/** At the narrowest, the desk is this much smaller than plain scaling to the window makes it... */
export const NARROW_SHRINK = 0.2;
/** ...and its frame point moves this far right and down (fractions of the window). */
export const NARROW_SHIFT: [number, number] = [0.08, 0.12];

/** 0 in a wide window (the designed layout), rising to 1 at the narrowest desktop width. */
export function narrowness(width: number): number {
  return Math.min(1, Math.max(0, (NARROW_FROM - width) / (NARROW_FROM - NARROW_TO)));
}

/**
 * How a scene sits in a `width` x `height` window, for the 3D desk and the flat pictures
 * alike (one rule, so they can't drift apart). The scene was drawn for DESKTOP_VIEW; it
 * scales to fit that box into the window both ways (never cropped by a wide, short window
 * or blown up by a wide, tall one), and the box sits centred in the window, so the spare
 * width or height goes to the margins. Narrow desktop windows then shrink it a little more
 * and slide it out from under the copy (`narrowness`): down, and in landscape windows right
 * as well (in portrait ones the copy is above the desk, and a step right would crop it).
 *
 * Returns `scale`, screen pixels per design pixel, and `at`, where on screen the scene's
 * frame point (its camera target) lands.
 */
export function deskFit(camera: SceneCamera, width: number, height: number) {
  const [vw, vh] = DESKTOP_VIEW;
  const n = narrowness(width);
  const fit = Math.min(width / vw, height / vh);
  const at: [number, number] = [
    (width - vw * fit) / 2 + camera.frame[0] * vw * fit + (width > height ? NARROW_SHIFT[0] * n * width : 0),
    (height - vh * fit) / 2 + camera.frame[1] * vh * fit + NARROW_SHIFT[1] * n * height,
  ];
  return { scale: fit * (1 - NARROW_SHRINK * n), at };
}

/**
 * Where a flat desk picture (an SVG of DESKTOP_VIEW, `xMidYMid slice` over the whole
 * window) must move to match the 3D desk in a `width` x `height` window: a CSS
 * transform about the scene's frame point (`deskFit`). It is the identity only at the
 * 1440 x 900 the scenes were drawn for.
 */
export function stillFit(camera: SceneCamera, width: number, height: number) {
  const [vw, vh] = DESKTOP_VIEW;
  const slice = Math.max(width / vw, height / vh);
  // Where the frame point is drawn now, and how big the desk is.
  const at: [number, number] = [
    (width - vw * slice) / 2 + camera.frame[0] * vw * slice,
    (height - vh * slice) / 2 + camera.frame[1] * vh * slice,
  ];
  // Where the 3D desk puts it, and how big.
  const goal = deskFit(camera, width, height);
  const scale = goal.scale / slice;
  const translate: [number, number] = [goal.at[0] - at[0], goal.at[1] - at[1]];
  return { origin: at, translate, scale };
}
export const MOBILE_VIEW = [390, 440] as const;

/** The SVG viewBox for a camera on a reference viewport of `width` x `height` pixels. */
export function viewBoxFor(camera: SceneCamera, width: number, height: number): [number, number, number, number] {
  const unitsWide = width / camera.scale;
  const unitsHigh = height / camera.scale;
  const [cx, cy] = project(...camera.at);
  return [cx - camera.frame[0] * unitsWide, cy - camera.frame[1] * unitsHigh, unitsWide, unitsHigh];
}
