/**
 * The 3D REBOT, built from three.js primitives: white toon shell, navy screen
 * face, headphones, chest badge and a round base. Flat toon shading
 * (three tones per material) plus an inverted-hull Ink outline, no textures
 * except the face screen.
 *
 * `createRebot()` returns a rig: a `THREE.Group` and setters for expression,
 * paint, badge colour, wearables and one-shot moves (hop, wave, nod,
 * squash), plus the horse-riding dance (`dance`) for the end of a break. `RebotRig.update()` advances idle motion; call it every frame.
 * The R3F wrappers in `@/components/rebot3d` own the canvas.
 *
 * Units: REBOT stands on y = 0 and is about 3.3 units tall.
 */

import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

import { drawFace, resolvePreset } from "@/three/rebotFace";
import { buildBackWear, buildBodyWear, buildHandWear, buildHeadWear, buildWorldWear } from "@/three/rebotWearables";
import type { EyePreset, WearableSlot } from "@/types/rebot";

export const REBOT_INK = "#121a33";
export const REBOT_SHELL = "#ffffff";
export const REBOT_DEFAULT_PAINT = "#2350ff";
export const REBOT_DEFAULT_BADGE = "#ffc83d";

export interface WearableArt {
  asset_key: string;
  color_hex?: string | null;
}
export type RigWearables = Partial<Record<WearableSlot, WearableArt | null | undefined>>;

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

let gradientMap: THREE.DataTexture | null = null;

/** Three flat tones: shadow, mid, lit. */
function toonGradient(): THREE.DataTexture {
  if (gradientMap) return gradientMap;
  const data = new Uint8Array([188, 188, 188, 255, 228, 228, 228, 255, 255, 255, 255, 255]);
  gradientMap = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  gradientMap.minFilter = THREE.NearestFilter;
  gradientMap.magFilter = THREE.NearestFilter;
  gradientMap.generateMipmaps = false;
  gradientMap.needsUpdate = true;
  return gradientMap;
}

export function toon(color: string): THREE.MeshToonMaterial {
  return new THREE.MeshToonMaterial({ color, gradientMap: toonGradient() });
}

/** Inverted hull: back faces pushed out along the normal, drawn in Ink. */
export function outlineMaterial(thickness = 0.03, color = REBOT_INK): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { thickness: { value: thickness }, color: { value: new THREE.Color(color) } },
    vertexShader: /* glsl */ `
      uniform float thickness;
      void main() {
        vec3 p = position + normalize(normal) * thickness;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 color;
      void main() { gl_FragColor = vec4(color, 1.0); }`,
    side: THREE.BackSide,
  });
}

/** A toon mesh with its outline hull as a child. */
export function outlined(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  thickness = 0.03,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  if (thickness > 0) {
    const hull = new THREE.Mesh(geometry, outlineMaterial(thickness));
    hull.name = "outline";
    hull.raycast = () => {};
    mesh.add(hull);
  }
  return mesh;
}

// ---------------------------------------------------------------------------
// Rig
// ---------------------------------------------------------------------------

export interface RebotRig {
  root: THREE.Group;
  setExpression(preset: EyePreset | string): void;
  setPaint(hex: string): void;
  setBadge(hex: string): void;
  setTilt(deg: number): void;
  setSpeaking(on: boolean): void;
  setWearables(wearables: RigWearables | undefined): void;
  /** Wave the right arm for `seconds`. */
  wave(seconds?: number): void;
  hop(): void;
  nod(): void;
  /** Quick squash, e.g. when an item swaps on. */
  squash(): void;
  /**
   * Start or stop the horse-riding dance (the break-over celebration): a
   * gallop bounce on the beat, holding the reins, then swinging a lasso.
   */
  dance(on: boolean): void;
  /** Turn REBOT on the spot to `deg` (0 faces the viewer). It eases there. */
  setYaw(deg: number): void;
  /** Idle motion (breathing, blinking, speech). `still` freezes everything. */
  update(dt: number, elapsed: number, still?: boolean): boolean;
  dispose(): void;
}

const FACE_W = 512;
const FACE_H = 400;

function roundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

/** ShapeGeometry with UVs spanning the shape's bounding box. */
function screenGeometry(w: number, h: number, r: number): THREE.ShapeGeometry {
  const geometry = new THREE.ShapeGeometry(roundedRectShape(w, h, r), 8);
  const pos = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < pos.count; i += 1) {
    uv.setXY(i, pos.getX(i) / w + 0.5, pos.getY(i) / h + 0.5);
  }
  uv.needsUpdate = true;
  return geometry;
}

const HEX = /^#[0-9A-Fa-f]{6}$/;
const safeHex = (hex: string | null | undefined, fallback: string) =>
  hex && HEX.test(hex) ? hex : fallback;

/** One beat of the break-over tune (132 BPM), in seconds. */
export const DANCE_BEAT_S = 60 / 132;

export function createRebot(): RebotRig {
  const root = new THREE.Group();
  root.name = "rebot";
  const disposables: Array<{ dispose(): void }> = [];
  const track = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };

  const shell = track(toon(REBOT_SHELL));
  const ink = track(toon(REBOT_INK));
  const paint = track(toon(REBOT_DEFAULT_PAINT));
  const badgeDot = track(toon(REBOT_DEFAULT_BADGE));

  // Body group bobs and squashes; head sits on top of it and tilts.
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const base = outlined(track(new THREE.CylinderGeometry(0.55, 0.7, 0.38, 40)), paint);
  base.position.y = 0.19;
  bodyGroup.add(base);

  const torsoGeo = track(new THREE.SphereGeometry(0.78, 40, 28));
  const torso = outlined(torsoGeo, shell);
  torso.scale.set(1, 0.82, 0.78);
  torso.position.y = 0.95;
  bodyGroup.add(torso);

  // Chest badge: paint ring, sunflower centre.
  const badgeRing = new THREE.Mesh(track(new THREE.CircleGeometry(0.2, 40)), paint);
  badgeRing.position.set(0, 1.0, 0.615);
  badgeRing.rotation.x = -0.12;
  bodyGroup.add(badgeRing);
  const badgeCore = new THREE.Mesh(track(new THREE.CircleGeometry(0.095, 32)), badgeDot);
  badgeCore.position.set(0, 1.0, 0.622);
  badgeCore.rotation.x = -0.12;
  bodyGroup.add(badgeCore);

  // Arms hang from shoulder pivots so they can wave.
  const armGeo = track(new THREE.CapsuleGeometry(0.15, 0.42, 6, 16));
  const handGeo = track(new THREE.SphereGeometry(0.19, 24, 16));
  const arms: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(0.66 * side, 1.28, 0);
    const arm = outlined(armGeo, shell, 0.025);
    arm.position.y = -0.3;
    const hand = outlined(handGeo, paint, 0.025);
    hand.position.y = -0.62;
    pivot.add(arm, hand);
    pivot.rotation.z = 0.28 * side;
    bodyGroup.add(pivot);
    arms.push(pivot);
  }

  const neck = new THREE.Mesh(track(new THREE.CylinderGeometry(0.2, 0.24, 0.3, 24)), ink);
  neck.position.y = 1.62;
  bodyGroup.add(neck);

  // Head.
  const head = new THREE.Group();
  head.position.y = 1.72;
  bodyGroup.add(head);
  const skull = outlined(track(new RoundedBoxGeometry(1.95, 1.55, 1.5, 6, 0.55)), shell, 0.035);
  skull.position.y = 0.8;
  head.add(skull);

  const faceCanvas =
    typeof document !== "undefined" ? document.createElement("canvas") : null;
  if (faceCanvas) {
    faceCanvas.width = FACE_W;
    faceCanvas.height = FACE_H;
  }
  const faceTexture = track(new THREE.CanvasTexture(faceCanvas ?? undefined!));
  faceTexture.colorSpace = THREE.SRGBColorSpace;
  faceTexture.anisotropy = 4;
  const screen = new THREE.Mesh(
    track(screenGeometry(1.36, 1.06, 0.2)),
    track(new THREE.MeshBasicMaterial({ map: faceTexture, toneMapped: false })),
  );
  screen.position.set(0, 0.78, 0.752);
  head.add(screen);

  // Headphones: band over the top, a cup on each side.
  const band = outlined(track(new THREE.TorusGeometry(1.02, 0.075, 12, 48, Math.PI)), paint, 0.02);
  band.position.set(0, 0.82, -0.1);
  head.add(band);
  const cupGeo = track(new THREE.CylinderGeometry(0.36, 0.36, 0.26, 32));
  const padGeo = track(new THREE.CylinderGeometry(0.22, 0.22, 0.06, 32));
  for (const side of [-1, 1]) {
    const cup = outlined(cupGeo, paint, 0.025);
    cup.rotation.z = Math.PI / 2;
    cup.position.set(1.04 * side, 0.78, 0);
    const pad = new THREE.Mesh(padGeo, shell);
    pad.position.y = 0.15 * side;
    cup.add(pad);
    head.add(cup);
  }

  // Wearable mounts.
  const mounts: Record<WearableSlot, THREE.Group> = {
    world: new THREE.Group(),
    back: new THREE.Group(),
    body: new THREE.Group(),
    hand: new THREE.Group(),
    color: new THREE.Group(),
    face: new THREE.Group(),
    head: new THREE.Group(),
  };
  root.add(mounts.world);
  bodyGroup.add(mounts.back, mounts.body);
  // Held things go in REBOT's left hand (viewer's right): the other arm waves.
  arms[1].add(mounts.hand);
  head.add(mounts.head);

  // State.
  let preset: EyePreset = "neutral";
  let faceWear: string | null = null;
  let blink = false;
  let speaking = false;
  let mouthOpen = 0;
  let nextBlink = 2 + Math.random() * 3;
  let blinkUntil = 0;
  let tiltTarget = 0;
  let basePaint = REBOT_DEFAULT_PAINT;
  let colorWear: string | null = null;
  let waveUntil = -1;
  let hopStart = -1;
  let nodStart = -1;
  let squashStart = -1;
  let danceStart = -1;
  let yawTarget = 0;
  let clock = 0;
  let faceDirty = true;

  function redrawFace() {
    const ctx = faceCanvas?.getContext("2d");
    if (ctx) {
      drawFace(ctx, FACE_W, FACE_H, { preset, blink, mouthOpen, faceWear });
      faceTexture.needsUpdate = true;
    }
    faceDirty = false;
  }

  function applyPaint() {
    paint.color.set(colorWear ?? basePaint);
  }

  function clearMount(group: THREE.Group) {
    for (const child of [...group.children]) {
      group.remove(child);
      child.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry.dispose();
          (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((m) =>
            m.dispose(),
          );
        }
      });
    }
  }

  function setWearables(wearables: RigWearables | undefined) {
    for (const slot of Object.keys(mounts) as WearableSlot[]) clearMount(mounts[slot]);
    faceWear = wearables?.face?.asset_key ?? null;
    colorWear = wearables?.color ? safeHex(wearables.color.color_hex, "#a78bfa") : null;
    applyPaint();
    faceDirty = true;
    const head = wearables?.head;
    if (head) mounts.head.add(buildHeadWear(head));
    const body = wearables?.body;
    if (body) mounts.body.add(buildBodyWear(body));
    const back = wearables?.back;
    if (back) mounts.back.add(buildBackWear(back));
    const hand = wearables?.hand;
    if (hand) mounts.hand.add(buildHandWear(hand));
    const world = wearables?.world;
    if (world) mounts.world.add(buildWorldWear(world));
  }

  redrawFace();

  return {
    root,
    setExpression(next) {
      const resolved = resolvePreset(next);
      if (resolved !== preset) {
        preset = resolved;
        faceDirty = true;
      }
    },
    setPaint(hex) {
      basePaint = safeHex(hex, REBOT_DEFAULT_PAINT);
      applyPaint();
    },
    setBadge(hex) {
      badgeDot.color.set(safeHex(hex, REBOT_DEFAULT_BADGE));
    },
    setTilt(deg) {
      tiltTarget = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(deg || 0, -25, 25));
    },
    setSpeaking(on) {
      speaking = on;
    },
    setWearables,
    wave(seconds = 1.6) {
      waveUntil = clock + seconds;
    },
    hop() {
      hopStart = clock;
    },
    nod() {
      nodStart = clock;
    },
    squash() {
      squashStart = clock;
    },
    setYaw(deg) {
      yawTarget = Number.isFinite(deg) ? THREE.MathUtils.degToRad(deg) : 0;
    },
    dance(on) {
      if (on && danceStart < 0) danceStart = clock;
      if (!on) danceStart = -1;
    },
    update(dt, elapsed, still = false) {
      clock = elapsed;
      let moving = false;
      if (still) {
        // Holding still (reduced motion, off screen): turn at once, no easing.
        root.rotation.y = yawTarget;
        head.rotation.z = tiltTarget;
        bodyGroup.position.y = 0;
        bodyGroup.scale.set(1, 1, 1);
        if (blink || mouthOpen !== 0) {
          blink = false;
          mouthOpen = 0;
          faceDirty = true;
        }
        if (faceDirty) redrawFace();
        return false;
      }

      // Blink every 3 to 6 s.
      if (elapsed > nextBlink && !blink) {
        blink = true;
        blinkUntil = elapsed + 0.13;
        faceDirty = true;
      } else if (blink && elapsed > blinkUntil) {
        blink = false;
        nextBlink = elapsed + 3 + Math.random() * 3;
        faceDirty = true;
      }

      // Speech: the mouth opens and closes about 6 times a second.
      const targetMouth = speaking ? 0.5 + 0.5 * Math.sin(elapsed * 18) : 0;
      if (Math.abs(targetMouth - mouthOpen) > 0.08) {
        mouthOpen = targetMouth < 0.1 ? 0 : targetMouth;
        faceDirty = true;
      }

      // Turning: ease round to the requested angle.
      const turnGap = yawTarget - root.rotation.y;
      if (Math.abs(turnGap) > 0.0005) {
        root.rotation.y += turnGap * Math.min(1, dt * 14);
        moving = true;
      } else root.rotation.y = yawTarget;

      // Breathing bob.
      let y = Math.sin(elapsed * 2) * 0.025;
      let sx = 1;
      let sy = 1;

      if (hopStart >= 0) {
        const t = (elapsed - hopStart) / 0.55;
        if (t >= 1) hopStart = -1;
        else {
          y += Math.sin(t * Math.PI) * 0.35;
          const land = t > 0.85 ? (t - 0.85) / 0.15 : 0;
          sy = 1 - Math.sin(land * Math.PI) * 0.08;
          sx = 1 + Math.sin(land * Math.PI) * 0.05;
          moving = true;
        }
      }
      if (squashStart >= 0) {
        const t = (elapsed - squashStart) / 0.18;
        if (t >= 1) squashStart = -1;
        else {
          sy *= 1 - Math.sin(t * Math.PI) * 0.1;
          sx *= 1 + Math.sin(t * Math.PI) * 0.07;
          moving = true;
        }
      }
      // The dance: beats at the song's 132 BPM. A gallop bounce every beat,
      // a step to each side every two, and the pose swaps every eight beats:
      // both hands on the reins, then the right hand swings a lasso overhead.
      const dancing = danceStart >= 0;
      const beat = dancing ? (elapsed - danceStart) / DANCE_BEAT_S : 0;
      const lasso = dancing && Math.floor(beat / 8) % 2 === 1;
      let sway = 0;
      if (dancing) {
        y += Math.abs(Math.sin(Math.PI * beat)) * 0.16;
        sway = Math.sin((Math.PI * beat) / 2);
        moving = true;
      }
      bodyGroup.position.y = y;
      bodyGroup.scale.set(sx, sy, sx);
      bodyGroup.position.x += (sway * 0.12 - bodyGroup.position.x) * Math.min(1, dt * 12);
      bodyGroup.rotation.z += (sway * 0.07 - bodyGroup.rotation.z) * Math.min(1, dt * 12);

      // Head tilt eases toward the pose; nods dip it forward.
      head.rotation.z += (tiltTarget - head.rotation.z) * Math.min(1, dt * 8);
      let nod = 0;
      if (nodStart >= 0) {
        const t = (elapsed - nodStart) / 0.5;
        if (t >= 1) nodStart = -1;
        else {
          nod = Math.sin(t * Math.PI * 2) * 0.12;
          moving = true;
        }
      }
      head.rotation.x = dancing ? Math.sin(2 * Math.PI * beat) * 0.08 : nod;

      // Arms. Each eases toward where it should be this frame.
      const ease = Math.min(1, dt * 14);
      const [right, left] = arms; // right is the viewer's left
      if (dancing) {
        // Reins: hands forward and crossed at the wrists, pumping on the beat.
        const pump = Math.sin(2 * Math.PI * beat) * 0.12;
        left.rotation.x += (-1.25 + pump - left.rotation.x) * ease;
        left.rotation.z += (-0.45 - left.rotation.z) * ease;
        if (lasso) {
          // Lasso: the right hand up high, circling once a beat.
          const turn = 2 * Math.PI * beat;
          right.rotation.x += (Math.sin(turn) * 0.45 - right.rotation.x) * ease;
          right.rotation.z += (-2.8 + Math.cos(turn) * 0.3 - right.rotation.z) * ease;
        } else {
          right.rotation.x += (-1.25 + pump - right.rotation.x) * ease;
          right.rotation.z += (0.45 - right.rotation.z) * ease;
        }
      } else {
        left.rotation.x += (0 - left.rotation.x) * ease;
        left.rotation.z += (0.28 - left.rotation.z) * ease;
        right.rotation.x += (0 - right.rotation.x) * ease;
        if (elapsed < waveUntil) {
          // Right arm waves.
          right.rotation.z = -2.5 + Math.sin(elapsed * 10) * 0.35;
          moving = true;
        } else {
          right.rotation.z += (-0.28 - right.rotation.z) * Math.min(1, dt * 10);
        }
      }

      // Slow orbit for world props that spin.
      mounts.world.children.forEach((child) => {
        if (child.userData.spin) child.rotation.y += dt * 0.4;
      });

      if (faceDirty) redrawFace();
      return moving;
    },
    dispose() {
      for (const slot of Object.keys(mounts) as WearableSlot[]) clearMount(mounts[slot]);
      root.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (mesh.isMesh && mesh.name === "outline") (mesh.material as THREE.Material).dispose();
      });
      disposables.forEach((d) => d.dispose());
    },
  };
}
