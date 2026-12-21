/**
 * Whether this browser can draw the 3D REVA. Checked once and cached.
 * happy-dom (tests) and browsers without WebGL get `false`, so they render
 * the SVG robot instead.
 */

let cached: boolean | null = null;

export function canUseWebGL(): boolean {
  if (cached !== null) return cached;
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    const gl =
      (canvas.getContext("webgl2") as WebGL2RenderingContext | null) ??
      (canvas.getContext("webgl") as WebGLRenderingContext | null);
    cached = Boolean(gl);
  } catch {
    cached = false;
  }
  return cached;
}

/** For tests only. */
export function resetWebGLCacheForTests(value: boolean | null = null) {
  cached = value;
}
