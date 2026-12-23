"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { SCENES, stillFit, type SceneId } from "./world";

/**
 * Moves a scene's flat desk picture the way the 3D desk moves in narrower windows
 * (`stillFit`): smaller, and down and to the right, out from under the copy. Wide
 * windows get the same size and place as the 3D desk too (it scales with the width).
 */
export function StillFit({ scene, children }: { scene: SceneId; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    const camera = SCENES.find((s) => s.id === scene)?.camera;
    if (!el || !camera) return;
    const fit = () => {
      // The layout size, not getBoundingClientRect: that one includes our own transform.
      const width = el.offsetWidth;
      const height = el.offsetHeight;
      if (width === 0 || height === 0) return;
      const { origin, translate, scale } = stillFit(camera, width, height);
      if (Math.abs(scale - 1) < 1e-6 && Math.abs(translate[0]) < 0.5 && Math.abs(translate[1]) < 0.5) {
        el.style.transform = "";
        el.style.transformOrigin = "";
        return;
      }
      el.style.transformOrigin = `${origin[0]}px ${origin[1]}px`;
      el.style.transform = `translate(${translate[0]}px, ${translate[1]}px) scale(${scale})`;
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [scene]);
  return (
    <div ref={ref} data-still-fit className="size-full">
      {children}
    </div>
  );
}
