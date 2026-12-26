/**
 * Still pictures of the 3D REBOT, for lists that show REBOT many times (the
 * Wardrobe's item thumbnails). A canvas per row would need a WebGL context
 * per row, and browsers cap those at about 16, so one offscreen renderer
 * draws each look once, hands back a PNG data URL, and is released when the
 * queue is empty. Results are cached by look.
 */

import * as THREE from "three";

import { fullFrameCamera, THUMBNAIL_FOV } from "@/components/rebot3d/framing";
import { createRebot, type RebotRig, type RigWearables } from "@/three/rebot";

const SIZE = 160;
const cache = new Map<string, Promise<string | null>>();

let renderer: THREE.WebGLRenderer | null = null;
let scene: THREE.Scene | null = null;
let camera: THREE.PerspectiveCamera | null = null;
let rig: RebotRig | null = null;
let pending = 0;

function setUp(): boolean {
  if (renderer) return true;
  try {
    const canvas = document.createElement("canvas");
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  } catch {
    renderer = null;
    return false;
  }
  renderer.setPixelRatio(1);
  renderer.setSize(SIZE, SIZE, false);
  // Same look as the live canvas (R3F's `flat`: no tone mapping).
  renderer.toneMapping = THREE.NoToneMapping;
  scene = new THREE.Scene();
  scene.add(new THREE.AmbientLight(0xffffff, 1.62));
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(-3, 6, 6);
  scene.add(sun);
  // The live avatar's full framing, a little wider, so hats, helmets and
  // world items beside REBOT all stay in the picture.
  const frame = fullFrameCamera(THUMBNAIL_FOV);
  camera = new THREE.PerspectiveCamera(THUMBNAIL_FOV, 1, 0.1, 100);
  camera.position.set(...frame.position);
  camera.lookAt(...frame.target);
  rig = createRebot();
  scene.add(rig.root);
  return true;
}

function tearDown() {
  rig?.dispose();
  renderer?.dispose();
  renderer?.forceContextLoss();
  renderer = null;
  scene = null;
  camera = null;
  rig = null;
}

/** The look's cache key: what is worn in each slot. */
export function snapshotKey(wearables: RigWearables): string {
  return Object.entries(wearables)
    .filter(([, art]) => art)
    .map(([slot, art]) => `${slot}:${art!.asset_key}:${art!.color_hex ?? ""}`)
    .sort()
    .join("|");
}

/** A PNG data URL of REBOT wearing `wearables`, or `null` if it can't be drawn. */
export function snapshotRebot(wearables: RigWearables): Promise<string | null> {
  const key = snapshotKey(wearables);
  const hit = cache.get(key);
  if (hit) return hit;
  pending += 1;
  const shot = new Promise<string | null>((resolve) => {
    // A task per picture, so a long list doesn't block a frame.
    setTimeout(() => {
      try {
        if (!setUp() || !renderer || !scene || !camera || !rig) return resolve(null);
        rig.setWearables(wearables);
        rig.setExpression("happy");
        rig.update(0, 0, true);
        renderer.render(scene, camera);
        resolve(renderer.domElement.toDataURL("image/png"));
      } catch {
        resolve(null);
      } finally {
        pending -= 1;
        if (pending === 0) tearDown();
      }
    }, 0);
  });
  cache.set(key, shot);
  return shot;
}
