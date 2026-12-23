"use client";

/**
 * The R3F canvas for one 3D REVA. Loaded only in the browser (see
 * `RevaAvatar`), so three.js stays out of the server render and the first
 * JavaScript chunk.
 */

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";

import { createReva, type RevaRig, type RigWearables } from "@/three/reva";

export interface RevaSceneProps {
  eyes: string;
  tiltDeg: number;
  badge: string;
  paint: string;
  speaking: boolean;
  wearables?: RigWearables;
  /** One-shot moves: bump the counter to play it again. */
  hop?: number;
  wave?: number;
  nod?: number;
  squash?: number;
  /** Do the horse-riding dance while true. */
  dancing?: boolean;
  /** Turn REVA on the spot, in degrees (0 = facing the viewer, 180 = its back). */
  yawDeg?: number;
  /** Hold still: no idle motion, render only on change. */
  still: boolean;
  /** Camera framing. `bust` crops to head and chest. */
  framing?: "full" | "bust";
  /** Ink ellipse under REVA. */
  shadow?: boolean;
}

function Rig(props: RevaSceneProps) {
  const rig = useMemo<RevaRig>(() => createReva(), []);
  const invalidate = useThree((s) => s.invalidate);
  const elapsed = useRef(0);
  const seen = useRef({ hop: props.hop, wave: props.wave, nod: props.nod, squash: props.squash });

  useEffect(() => () => rig.dispose(), [rig]);
  useEffect(() => {
    rig.setExpression(props.eyes);
    rig.setTilt(props.tiltDeg);
    rig.setBadge(props.badge);
    rig.setPaint(props.paint);
    rig.setSpeaking(props.speaking);
    invalidate();
  }, [rig, invalidate, props.eyes, props.tiltDeg, props.badge, props.paint, props.speaking]);
  useEffect(() => {
    rig.setWearables(props.wearables);
    invalidate();
  }, [rig, invalidate, props.wearables]);
  useEffect(() => {
    // Play only on a bump after mount, not for a count left from earlier.
    if (props.hop && props.hop !== seen.current.hop) rig.hop();
    seen.current.hop = props.hop;
    invalidate();
  }, [rig, invalidate, props.hop]);
  useEffect(() => {
    // Play only on a bump after mount, not for a count left from earlier.
    if (props.wave && props.wave !== seen.current.wave) rig.wave();
    seen.current.wave = props.wave;
    invalidate();
  }, [rig, invalidate, props.wave]);
  useEffect(() => {
    // Play only on a bump after mount, not for a count left from earlier.
    if (props.nod && props.nod !== seen.current.nod) rig.nod();
    seen.current.nod = props.nod;
    invalidate();
  }, [rig, invalidate, props.nod]);
  useEffect(() => {
    // Play only on a bump after mount, not for a count left from earlier.
    if (props.squash && props.squash !== seen.current.squash) rig.squash();
    seen.current.squash = props.squash;
    invalidate();
  }, [rig, invalidate, props.squash]);

  useEffect(() => {
    rig.dance(Boolean(props.dancing));
    invalidate();
  }, [rig, invalidate, props.dancing]);

  useEffect(() => {
    rig.setYaw(props.yawDeg ?? 0);
    invalidate();
  }, [rig, invalidate, props.yawDeg]);

  useFrame((_, dt) => {
    elapsed.current += Math.min(dt, 0.1);
    rig.update(Math.min(dt, 0.1), elapsed.current, props.still);
  });

  return (
    <>
      <primitive object={rig.root} />
      {props.shadow !== false && (
        <mesh rotation-x={-Math.PI / 2} position={[0, 0.002, 0]} scale={[1, 0.55, 1]}>
          <circleGeometry args={[1.15, 48]} />
          <meshBasicMaterial color="#121a33" transparent opacity={0.14} />
        </mesh>
      )}
    </>
  );
}

export default function RevaScene(props: RevaSceneProps) {
  const bust = props.framing === "bust";
  return (
    <Canvas
      flat
      frameloop={props.still ? "demand" : "always"}
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true, powerPreference: "low-power" }}
      camera={{
        fov: bust ? 24 : 26,
        position: bust ? [0, 3.1, 8] : [0, 2.8, 10.5],
        near: 0.1,
        far: 100,
      }}
      onCreated={({ camera }) => camera.lookAt(0, bust ? 2.2 : 1.65, 0)}
      // The canvas is drawn at its box's size in pixels. Without this, that pixel width
      // also props the box (and the page columns around it) open, so after the window
      // narrows the box can't shrink back and REVA, centred in the canvas, sits off
      // to one side until a reload. Width now comes from the layout alone.
      style={{ contain: "inline-size" }}
      aria-hidden
    >
      <ambientLight intensity={1.62} />
      <directionalLight position={[-3, 6, 6]} intensity={1.5} />
      <Rig {...props} />
    </Canvas>
  );
}
