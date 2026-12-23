/**
 * Pointing at the 3D desk: which desk object (and so which link) is under the
 * pointer. Kept apart from `DeskScene` so it can be tested without a canvas.
 */

import * as THREE from "three";

import { deskLinkFor, type DeskLinkId } from "./world";

/** Clicks on these are the page's own, not the desk's. */
export const PAGE_TARGETS = "a, button, input, select, textarea, label, summary, [role='button'], h1, h2, p, nav, header, footer";

const raycaster = new THREE.Raycaster();
// Edges are drawn as lines; only the faces count as the object.
raycaster.params.Line = { threshold: 0 };

function shown(obj: THREE.Object3D): boolean {
  for (let node: THREE.Object3D | null = obj; node; node = node.parent) if (!node.visible) return false;
  const material = (obj as THREE.Mesh).material;
  const materials = Array.isArray(material) ? material : material ? [material] : [];
  return materials.every((m) => m.opacity > 0.5);
}

/** The desk object a mesh belongs to; an empty tag ("") marks a part that counts as bare desk. */
function deskObjectOf(obj: THREE.Object3D): string | null {
  for (let node: THREE.Object3D | null = obj; node; node = node.parent) {
    const id = node.userData.deskObject;
    if (typeof id === "string") return id;
  }
  return null;
}

/** The link of the front-most shown object under a point (NDC), or null (the desk, or nothing). */
export function deskLinkAt(root: THREE.Object3D, camera: THREE.Camera, ndc: THREE.Vector2): DeskLinkId | null {
  raycaster.setFromCamera(ndc, camera);
  for (const hit of raycaster.intersectObject(root, true)) {
    if (hit.object.type === "LineSegments" || hit.object.type === "Line" || !shown(hit.object)) continue;
    const object = deskObjectOf(hit.object);
    return object ? deskLinkFor(object) : null;
  }
  return null;
}

