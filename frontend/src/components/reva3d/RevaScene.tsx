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
    if (props.hop) rig.hop();
    invalidate();
  }, [rig, invalidate, props.hop]);
  useEffect(() => {
    if (props.wave) rig.wave();
    invalidate();
  }, [rig, invalidate, props.wave]);
  useEffect(() => {
    if (props.nod) rig.nod();
    invalidate();
  }, [rig, invalidate, props.nod]);
  useEffect(() => {
    if (props.squash) rig.squash();
    invalidate();
  }, [rig, invalidate, props.squash]);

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
      aria-hidden
    >
      <ambientLight intensity={1.62} />
      <directionalLight position={[-3, 6, 6]} intensity={1.5} />
      <Rig {...props} />
    </Canvas>
  );
}
