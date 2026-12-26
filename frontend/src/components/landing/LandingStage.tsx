"use client";

/**
 * Mounts the 3D desk behind the landing page's copy when it can run well:
 * a desktop-width window, WebGL, and no reduced-motion preference. Otherwise
 * the server-rendered SVG stills stay, and the page reads the same.
 *
 * Once the first 3D frame is drawn, the landing root gets
 * `data-stage="3d"`, which fades the desktop stills out.
 */

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { canUseWebGL } from "@/components/rebot3d/webgl";

import { useDeskFacts } from "./DeskData";

const DeskScene = dynamic(() => import("./DeskScene"), { ssr: false });

/** Whether this browser should get the 3D desk. */
export function wants3D(): boolean {
  if (typeof window === "undefined") return false;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return false;
  if (!window.matchMedia?.("(min-width: 768px)").matches) return false;
  return canUseWebGL();
}

export function LandingStage() {
  const [on, setOn] = useState(false);
  const facts = useDeskFacts();
  const router = useRouter();

  useEffect(() => {
    // Decide after mount: the server and the first client render both show the stills.
    const decide = () => setOn(wants3D());
    const id = requestAnimationFrame(decide);
    return () => cancelAnimationFrame(id);
  }, []);

  if (!on) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-0 max-md:hidden" aria-hidden>
      <DeskScene
        facts={facts}
        navigate={(href) => router.push(href)}
        onReady={() => {
          document.querySelector<HTMLElement>("[data-landing]")?.setAttribute("data-stage", "3d");
        }}
      />
    </div>
  );
}
