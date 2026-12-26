/**
 * REBOT's full-figure camera, shared by the live canvas (`RebotScene`) and the
 * Wardrobe thumbnails (`rebotSnapshot`), so both frame her the same way.
 *
 * The frame is a fixed band of height, not fitted to what she wears: it has
 * room for the tallest item (the party and wizard hats, 4.5 units, with a hop on top)
 * whatever is on, so swapping a hat never zooms her in or out. A fitted frame
 * would make her jump in size with every try-on.
 */

/**
 * Lowest point kept in frame, in the plane she stands in. Lower than anything she wears
 * (the bat hangs to -0.3) because world items stand on the floor in front of her, and
 * the camera looks down, so they reach further down the picture (framing.test.ts).
 */
export const FRAME_BOTTOM = -0.85;
/** Highest point kept in frame: the party and wizard hats' tips (4.5) plus a hop (0.375), and a margin. */
export const FRAME_TOP = 5;
/** Her height with nothing on (base to the top of the headphones). */
export const REBOT_HEIGHT = 3.64;

/**
 * Where she stands in a full-framed picture, as fractions of its height from
 * the top and from the bottom (ignoring the slight perspective), so a flat
 * picture of her can stand in the same place until the 3D one is drawn.
 */
export const FULL_FRAME_INSET = {
  top: (FRAME_TOP - REBOT_HEIGHT) / (FRAME_TOP - FRAME_BOTTOM),
  bottom: -FRAME_BOTTOM / (FRAME_TOP - FRAME_BOTTOM),
} as const;

/** The camera looks down at her a little, as it always has. */
export const LOOK_DOWN_DEG = 6.25;

const rad = (deg: number) => (deg * Math.PI) / 180;

export interface FrameCamera {
  position: [number, number, number];
  target: [number, number, number];
}

/**
 * Where a camera with this vertical field of view must stand so that, looking
 * down by LOOK_DOWN_DEG, the plane she stands in (z = 0) shows exactly
 * FRAME_BOTTOM to FRAME_TOP from the bottom edge to the top edge.
 */
export function fullFrameCamera(fovDeg: number): FrameCamera {
  const half = rad(fovDeg / 2);
  const down = rad(LOOK_DOWN_DEG);
  const above = Math.tan(half - down); // top edge, rising
  const below = Math.tan(half + down); // bottom edge, falling
  const distance = (FRAME_TOP - FRAME_BOTTOM) / (above + below);
  const height = FRAME_TOP - distance * above;
  const targetY = height - distance * Math.tan(down);
  return { position: [0, height, distance], target: [0, targetY, 0] };
}

/** The live canvas's field of view in full framing. */
export const FULL_FOV = 26;
/** The thumbnails' field of view (square pictures, a touch wider for world items beside her). */
export const THUMBNAIL_FOV = 28;
