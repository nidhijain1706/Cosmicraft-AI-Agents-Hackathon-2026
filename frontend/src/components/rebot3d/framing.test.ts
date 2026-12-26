import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { FRAME_BOTTOM, FRAME_TOP, FULL_FOV, fullFrameCamera, THUMBNAIL_FOV } from "@/components/rebot3d/framing";
import { createRebot, type RebotRig, type RigWearables } from "@/three/rebot";

/** Every wearable in the store catalog (backend/app/economy_config.py), by slot; colours don't change her shape. */
const ITEMS: Record<string, string[]> = {
  head: ["scholar_beanie", "star_helmet", "cricket", "sweatband", "courtside_cap", "grad_cap", "chef_hat", "wizard_hat", "crown", "party_hat", "flower_crown"],
  face: ["focus_glasses", "star_visor", "hero_mask", "cool_shades", "heart_glasses"],
  back: ["study_jetpack", "backpack", "hero_cape", "guitar", "royal_cape", "angel_wings"],
  body: ["scholar_jacket", "galaxy_suit", "cricket_whites", "football_kit", "basketball_jersey", "hero_suit", "chef_apron", "wizard_robe", "cozy_hoodie"],
  hand: ["cricket_bat", "football", "basketball", "book", "microphone", "whisk", "magic_wand", "scepter", "cocoa_mug"],
  world: ["desk_plant", "aura_observatory", "cricket_stumps", "football_goal", "basketball_hoop", "book_tower", "speaker", "desk_lamp"],
};

function cameraFor(fov: number) {
  const frame = fullFrameCamera(fov);
  const camera = new THREE.PerspectiveCamera(fov, 1, 0.1, 100);
  camera.position.set(...frame.position);
  camera.lookAt(...frame.target);
  camera.updateMatrixWorld(true);
  return camera;
}

/** Where her visible meshes land on screen, vertex by vertex, in normalized device coordinates (-1..1 is the picture). */
function screenBox(rig: RebotRig, camera: THREE.PerspectiveCamera) {
  rig.root.updateMatrixWorld(true);
  const out = { top: -Infinity, bottom: Infinity, side: 0 };
  const p = new THREE.Vector3();
  rig.root.traverseVisible((node) => {
    const mesh = node as THREE.Mesh;
    const position = mesh.isMesh ? mesh.geometry.getAttribute("position") : null;
    if (!position) return;
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).project(camera);
      out.top = Math.max(out.top, p.y);
      out.bottom = Math.min(out.bottom, p.y);
      out.side = Math.max(out.side, Math.abs(p.x));
    }
  });
  return out;
}

/** Her box with `slot: asset` on, turned to front, side and back, standing and at the top of a hop. */
function worstCase(rig: RebotRig, camera: THREE.PerspectiveCamera, wearables: RigWearables) {
  rig.setWearables(wearables);
  const worst = { top: -Infinity, bottom: Infinity, side: 0 };
  for (const yaw of [0, 90, 180]) {
    rig.setYaw(yaw);
    rig.update(0.016, 10, true); // standing, turned at once
    const standing = screenBox(rig, camera);
    rig.update(0.016, 20, false);
    rig.hop();
    for (let i = 0; i < 30; i++) rig.update(0.01, 20 + i * 0.01, false); // into the hop's peak (0.55 s long)
    const hopping = screenBox(rig, camera);
    for (const b of [standing, hopping]) {
      worst.top = Math.max(worst.top, b.top);
      worst.bottom = Math.min(worst.bottom, b.bottom);
      worst.side = Math.max(worst.side, b.side);
    }
  }
  return worst;
}

describe("REBOT's full framing", () => {
  it("puts the band FRAME_BOTTOM..FRAME_TOP exactly edge to edge at her feet", () => {
    for (const fov of [FULL_FOV, THUMBNAIL_FOV]) {
      const camera = cameraFor(fov);
      expect(new THREE.Vector3(0, FRAME_TOP, 0).project(camera).y).toBeCloseTo(1, 5);
      expect(new THREE.Vector3(0, FRAME_BOTTOM, 0).project(camera).y).toBeCloseTo(-1, 5);
    }
  });

  it("is the same size whatever she wears: the camera doesn't depend on the outfit", () => {
    expect(fullFrameCamera(FULL_FOV)).toEqual(fullFrameCamera(FULL_FOV));
    expect(fullFrameCamera(FULL_FOV).position[2]).toBeGreaterThan(10);
  });

  for (const [label, fov] of [
    ["the live canvas", FULL_FOV],
    ["the Wardrobe thumbnails", THUMBNAIL_FOV],
  ] as const) {
    it(`keeps every item whole in ${label}, from the front, side and back, even mid-hop`, () => {
      const rig = createRebot();
      const camera = cameraFor(fov);
      const clipped: string[] = [];
      for (const [slot, assets] of Object.entries(ITEMS)) {
        for (const asset of assets) {
          const box = worstCase(rig, camera, { [slot]: { asset_key: asset } } as RigWearables);
          // A square picture: everything inside the edges, with a sliver to spare.
          if (box.top > 0.995 || box.bottom < -0.995 || box.side > 0.995) {
            clipped.push(`${slot}/${asset} top ${box.top.toFixed(3)} bottom ${box.bottom.toFixed(3)} side ${box.side.toFixed(3)}`);
          }
        }
      }
      rig.dispose();
      expect(clipped).toEqual([]);
    });
  }

  it("the Star Halo's star, which the old camera cut off, now has head room", () => {
    const rig = createRebot();
    const box = worstCase(rig, cameraFor(FULL_FOV), { head: { asset_key: "star_helmet" } });
    rig.dispose();
    expect(box.top).toBeLessThan(0.9);
  });
});
