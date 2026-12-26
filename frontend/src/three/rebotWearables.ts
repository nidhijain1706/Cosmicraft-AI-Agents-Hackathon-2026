/**
 * Store items for the 3D REBOT, built from three.js primitives in REBOT's
 * style: flat toon colours with an Ink outline.
 *
 * Each builder returns a group for one slot's mount (see `createRebot`):
 *
 * - head: the head group (skull centre y 0.8, top y 1.58, headphone band to
 *   y 1.84; the face screen faces +z at z 0.75).
 * - body, back: the body group (torso centre y 0.95, front z 0.61, back
 *   z -0.61; the chest badge at y 1.0 stays visible through every top).
 * - hand: REBOT's left hand (the arm that doesn't wave), at (0, -0.62, 0).
 * - world: beside REBOT on the floor, on the viewer's left (around x -1.4),
 *   so it never crowds what REBOT holds and stays inside every framing.
 *
 * Face items are drawn on the face screen instead (`rebotFace.drawFaceWear`).
 * Items are looked up by `asset_key`; an unknown key builds an empty group.
 */

import * as THREE from "three";

import { outlined, toon } from "@/three/rebot";

export interface WearableArtLike {
  asset_key: string;
  color_hex?: string | null;
}

const HEX = /^#[0-9A-Fa-f]{6}$/;
const hexOr = (hex: string | null | undefined, fallback: string) => (hex && HEX.test(hex) ? hex : fallback);

/** An outlined toon mesh. */
const part = (geometry: THREE.BufferGeometry, color: string, outline = 0.02) =>
  outlined(geometry, toon(color), outline);
/** A toon mesh without an outline, for small details. */
const flat = (geometry: THREE.BufferGeometry, color: string) => new THREE.Mesh(geometry, toon(color));

function at<T extends THREE.Object3D>(obj: T, x: number, y: number, z: number): T {
  obj.position.set(x, y, z);
  return obj;
}

const GOLD = "#ffc83d";
const INK = "#121a33";
const WHITE = "#ffffff";

// ---------------------------------------------------------------------------
// Shared shapes
// ---------------------------------------------------------------------------

/** A dome over the top of the head, like a cap or helmet shell. */
function dome(color: string, opts: { y?: number; scaleY?: number; radius?: number } = {}): THREE.Mesh {
  const shell = part(
    new THREE.SphereGeometry(opts.radius ?? 1.04, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2),
    color,
    0.03,
  );
  shell.scale.set(1.02, opts.scaleY ?? 0.6, 0.82);
  shell.position.y = opts.y ?? 1.3;
  return shell;
}

/** A top over the torso, open at the front so the chest badge shows. */
function top(color: string, opts: { from?: number; to?: number } = {}): THREE.Mesh {
  const coat = part(
    new THREE.SphereGeometry(
      0.8,
      40,
      28,
      Math.PI * 0.62,
      Math.PI * 1.76,
      opts.from ?? 0,
      (opts.to ?? Math.PI) - (opts.from ?? 0),
    ),
    color,
    0.03,
  );
  coat.scale.set(1.02, 0.84, 0.8);
  coat.position.y = 0.95;
  return coat;
}

/** A ring around the torso at height `y` (a hem, a belt, a stripe). */
function band(color: string, y: number, tube = 0.05): THREE.Mesh {
  // The torso's half-width at this height, from its ellipsoid.
  const dy = (y - 0.95) / (0.82 * 0.8);
  const r = 0.8 * Math.sqrt(Math.max(0.05, 1 - dy * dy)) + 0.02;
  const ring = part(new THREE.TorusGeometry(r, tube, 10, 48), color, 0.015);
  ring.rotation.x = Math.PI / 2;
  ring.scale.set(1.02, 0.8, 1);
  ring.position.y = y;
  return ring;
}

/** A cape hanging from the shoulders down the back. */
function cape(color: string, trim?: string): THREE.Group {
  const group = new THREE.Group();
  const cloth = part(
    new THREE.CylinderGeometry(0.62, 1.0, 1.45, 32, 1, true, Math.PI * 0.62, Math.PI * 0.76),
    color,
    0.02,
  );
  (cloth.material as THREE.Material).side = THREE.DoubleSide;
  cloth.position.set(0, 0.82, -0.06);
  group.add(cloth);
  if (trim) {
    const collar = part(new THREE.TorusGeometry(0.5, 0.12, 12, 40), trim, 0.015);
    collar.rotation.x = Math.PI / 2;
    collar.scale.set(1.1, 0.85, 1);
    collar.position.set(0, 1.5, -0.05);
    group.add(collar);
  }
  return group;
}

/** Five-point star shape, for flat emblems. */
function starShape(outer: number, inner: number): THREE.Shape {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i += 1) {
    const a = Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? outer : inner;
    if (i === 0) shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  shape.closePath();
  return shape;
}

/** Little gold stars scattered over a top. */
function sprinkleStars(group: THREE.Group, color = "#ffe04a") {
  const starGeo = new THREE.SphereGeometry(0.035, 8, 6);
  const spots: Array<[number, number]> = [
    [-0.5, 0.3],
    [-0.3, -0.2],
    [0.45, 0.1],
    [0.55, -0.25],
    [-0.6, -0.05],
    [0.35, 0.4],
  ];
  for (const [x, yy] of spots) {
    const z = Math.sqrt(Math.max(0, 1 - x * x - yy * yy)) * 0.62;
    group.add(at(flat(starGeo, color), x, 0.95 + yy * 0.65, z));
  }
}

// ---------------------------------------------------------------------------
// head
// ---------------------------------------------------------------------------

export function buildHeadWear(item: WearableArtLike): THREE.Group {
  const group = new THREE.Group();
  switch (item.asset_key) {
    case "scholar_beanie": {
      const knit = hexOr(item.color_hex, "#ff5b3a");
      const brim = part(new THREE.CylinderGeometry(1.06, 1.08, 0.22, 40), "#ec4e2f", 0.03);
      brim.scale.set(1, 1, 0.8);
      brim.position.y = 1.36;
      group.add(dome(knit, { y: 1.32, scaleY: 0.55, radius: 1.0 }), brim);
      group.add(at(part(new THREE.SphereGeometry(0.16, 16, 12), knit), 0, 1.92, 0));
      break;
    }
    case "star_helmet": {
      const star = part(new THREE.OctahedronGeometry(0.3), hexOr(item.color_hex, GOLD), 0.025);
      star.scale.set(1, 1.15, 0.6);
      star.position.y = 2.2;
      star.userData.spin = true;
      const ring = part(new THREE.TorusGeometry(0.9, 0.06, 10, 48), GOLD);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 1.62;
      group.add(star, ring);
      break;
    }
    case "cricket": {
      const navy = hexOr(item.color_hex, "#1e3a8a");
      group.add(dome(navy, { y: 1.22, scaleY: 0.66, radius: 1.08 }));
      // Peak over the eyes.
      const peak = part(
        new THREE.CylinderGeometry(1.12, 1.12, 0.06, 32, 1, false, -Math.PI * 0.3, Math.PI * 0.6),
        navy,
        0.02,
      );
      peak.scale.set(1, 1, 0.9);
      peak.position.y = 1.24;
      group.add(peak);
      // Steel grille in front of the mouth, below the eyes, joined to the ear guards.
      const steel = "#cbd5e1";
      for (const y of [0.3, 0.48]) {
        const bar = part(new THREE.CylinderGeometry(0.035, 0.035, 1.7, 10), steel, 0.014);
        bar.rotation.z = Math.PI / 2;
        bar.position.set(0, y, 0.9);
        group.add(bar);
      }
      const middle = part(new THREE.CylinderGeometry(0.035, 0.035, 0.3, 10), steel, 0.014);
      middle.position.set(0, 0.39, 0.92);
      group.add(middle);
      for (const side of [-1, 1]) {
        const guard = part(new THREE.CylinderGeometry(0.42, 0.42, 0.16, 28), navy, 0.02);
        guard.rotation.z = Math.PI / 2;
        guard.position.set(1.13 * side, 0.78, 0);
        const strut = part(new THREE.CylinderGeometry(0.035, 0.035, 0.75, 10), steel, 0.014);
        strut.rotation.x = Math.PI / 2;
        strut.position.set(0.85 * side, 0.4, 0.55);
        group.add(guard, strut);
      }
      break;
    }
    case "sweatband": {
      const ring = part(new THREE.TorusGeometry(0.99, 0.1, 12, 48), hexOr(item.color_hex, "#16a34a"), 0.02);
      ring.rotation.x = Math.PI / 2;
      ring.scale.set(1, 0.78, 1);
      ring.position.y = 1.36;
      const stripe = flat(new THREE.TorusGeometry(1.0, 0.045, 8, 48), WHITE);
      stripe.rotation.x = Math.PI / 2;
      stripe.scale.set(1.04, 0.81, 1);
      stripe.position.y = 1.36;
      group.add(ring, stripe);
      break;
    }
    case "courtside_cap": {
      const cap = hexOr(item.color_hex, "#ea580c");
      group.add(dome(cap, { y: 1.3, scaleY: 0.56 }));
      // Worn backwards and a little sideways, so the brim peeks out on one side.
      const brim = part(
        new THREE.CylinderGeometry(0.62, 0.62, 0.06, 32, 1, false, Math.PI * 0.6, Math.PI * 0.8),
        INK,
        0.02,
      );
      brim.position.set(0, 0, -0.62);
      const swivel = new THREE.Group();
      swivel.position.y = 1.32;
      swivel.rotation.y = -1.05;
      swivel.add(brim);
      group.add(swivel, at(part(new THREE.SphereGeometry(0.09, 12, 8), INK), 0, 1.92, 0));
      break;
    }
    case "grad_cap": {
      group.add(dome(INK, { y: 1.32, scaleY: 0.45, radius: 0.92 }));
      const board = part(new THREE.BoxGeometry(1.7, 0.08, 1.7), INK, 0.025);
      board.rotation.y = Math.PI / 4;
      board.position.y = 1.78;
      group.add(board);
      group.add(at(part(new THREE.SphereGeometry(0.07, 10, 8), GOLD, 0.012), 0, 1.84, 0));
      const cord = flat(new THREE.CylinderGeometry(0.02, 0.02, 0.55, 6), GOLD);
      cord.position.set(0.72, 1.55, 0.3);
      const tassel = part(new THREE.ConeGeometry(0.08, 0.22, 10), GOLD, 0.012);
      tassel.position.set(0.72, 1.2, 0.3);
      group.add(cord, tassel);
      break;
    }
    case "chef_hat": {
      const band = part(new THREE.CylinderGeometry(0.8, 0.84, 0.32, 32), WHITE, 0.025);
      band.position.y = 1.56;
      group.add(band);
      for (const [x, y, z, r] of [
        [0, 1.84, 0, 0.42],
        [-0.38, 1.76, 0.05, 0.34],
        [0.38, 1.76, 0.05, 0.34],
        [0, 1.76, -0.28, 0.34],
        [0, 1.74, 0.28, 0.32],
      ] as const) {
        group.add(at(part(new THREE.SphereGeometry(r, 20, 14), WHITE, 0.025), x, y, z));
      }
      break;
    }
    case "wizard_hat": {
      const robe = hexOr(item.color_hex, "#4c1d95");
      const brim = part(new THREE.CylinderGeometry(1.18, 1.18, 0.06, 40), robe, 0.025);
      brim.scale.set(1, 1, 0.82);
      brim.position.y = 1.56;
      const cone = part(new THREE.ConeGeometry(0.78, 1.1, 32), robe, 0.03);
      cone.position.set(0.06, 2.1, 0);
      cone.rotation.z = -0.18;
      const hatBand = part(new THREE.CylinderGeometry(0.76, 0.78, 0.12, 32), GOLD, 0.015);
      hatBand.position.y = 1.64;
      const star = part(new THREE.ShapeGeometry(starShape(0.14, 0.06)), GOLD, 0);
      star.position.set(0.0, 1.98, 0.5);
      group.add(brim, cone, hatBand, star);
      break;
    }
    case "crown": {
      const gold = hexOr(item.color_hex, "#f5b700");
      const ring = part(new THREE.CylinderGeometry(0.66, 0.6, 0.32, 40, 1, true), gold, 0.025);
      (ring.material as THREE.Material).side = THREE.DoubleSide;
      ring.position.y = 1.72;
      group.add(ring);
      for (let i = 0; i < 6; i += 1) {
        const a = (i / 6) * Math.PI * 2;
        const spike = part(new THREE.ConeGeometry(0.11, 0.32, 10), gold, 0.015);
        spike.position.set(Math.sin(a) * 0.64, 2.02, Math.cos(a) * 0.64);
        const jewel = part(new THREE.SphereGeometry(0.06, 10, 8), i % 2 ? "#2563eb" : "#dc2626", 0.01);
        jewel.position.set(Math.sin(a) * 0.67, 1.72, Math.cos(a) * 0.67);
        group.add(spike, jewel);
      }
      break;
    }
    case "party_hat": {
      const cone = part(new THREE.ConeGeometry(0.5, 1.1, 32), hexOr(item.color_hex, "#2350ff"), 0.025);
      cone.position.set(0.25, 2.05, 0.05);
      cone.rotation.z = -0.22;
      group.add(cone);
      for (const t of [0.25, 0.55]) {
        const stripe = flat(new THREE.TorusGeometry(0.5 * (1 - t) + 0.01, 0.04, 8, 32), GOLD);
        stripe.rotation.x = Math.PI / 2;
        stripe.position.set(0.25 + 1.1 * t * Math.sin(0.22) - 0.12, 1.5 + 1.1 * t * Math.cos(0.22), 0.05);
        stripe.rotation.y = 0;
        group.add(stripe);
      }
      group.add(at(part(new THREE.SphereGeometry(0.13, 14, 10), "#ff5b3a"), 0.37, 2.6, 0.05));
      break;
    }
    case "flower_crown": {
      const vine = part(new THREE.TorusGeometry(0.88, 0.045, 8, 48), "#16a34a", 0.012);
      vine.rotation.x = Math.PI / 2;
      vine.scale.set(1, 0.82, 1);
      vine.position.y = 1.6;
      group.add(vine);
      const colors = ["#f472b6", "#facc15", "#ffffff", "#a78bfa", "#fb7185", "#38bdf8", "#f472b6", "#facc15"];
      colors.forEach((color, i) => {
        const a = (i / colors.length) * Math.PI * 2;
        const flower = part(new THREE.SphereGeometry(0.13, 12, 8), color, 0.015);
        flower.scale.set(1, 0.6, 1);
        flower.position.set(Math.sin(a) * 0.88, 1.63, Math.cos(a) * 0.72);
        group.add(flower, at(flat(new THREE.SphereGeometry(0.05, 8, 6), GOLD), flower.position.x, 1.7, flower.position.z));
      });
      break;
    }
  }
  return group;
}

// ---------------------------------------------------------------------------
// body
// ---------------------------------------------------------------------------

export function buildBodyWear(item: WearableArtLike): THREE.Group {
  const group = new THREE.Group();
  switch (item.asset_key) {
    case "galaxy_suit":
      group.add(top(hexOr(item.color_hex, "#2b2f78")));
      sprinkleStars(group);
      break;
    case "scholar_jacket": {
      group.add(top(hexOr(item.color_hex, "#1b2440")));
      const lapelMat = toon(GOLD);
      for (const side of [-1, 1]) {
        const lapel = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.5, 0.04), lapelMat);
        lapel.position.set(0.3 * side, 1.02, 0.6);
        lapel.rotation.z = 0.3 * side;
        group.add(lapel);
      }
      break;
    }
    case "cricket_whites": {
      group.add(top(hexOr(item.color_hex, "#fdf6e3")));
      const navy = "#1e3a8a";
      group.add(band(navy, 0.46, 0.04));
      // V-neck trim.
      for (const side of [-1, 1]) {
        const trim = part(new THREE.BoxGeometry(0.07, 0.34, 0.04), navy, 0.01);
        trim.position.set(0.13 * side, 1.36, 0.5);
        trim.rotation.z = 0.5 * side;
        group.add(trim);
      }
      break;
    }
    case "football_kit": {
      group.add(top(hexOr(item.color_hex, "#16a34a")));
      for (const y of [0.62, 0.84, 1.24]) group.add(band(WHITE, y, 0.045));
      break;
    }
    case "basketball_jersey": {
      group.add(top(hexOr(item.color_hex, "#f59e0b"), { from: Math.PI * 0.2 }));
      group.add(band("#6d28d9", 0.46, 0.05), band("#6d28d9", 1.43, 0.045));
      break;
    }
    case "hero_suit": {
      group.add(top(hexOr(item.color_hex, "#2563eb")));
      group.add(band("#dc2626", 0.58, 0.07), band(GOLD, 1.42, 0.04));
      break;
    }
    case "chef_apron": {
      // An apron over the lower front, below the badge, with a pocket and straps.
      const apron = part(
        new THREE.SphereGeometry(0.81, 32, 20, Math.PI * 0.2, Math.PI * 0.6, Math.PI * 0.55, Math.PI * 0.38),
        hexOr(item.color_hex, "#60a5fa"),
        0.02,
      );
      apron.scale.set(1.02, 0.84, 0.8);
      apron.position.y = 0.95;
      const pocket = part(new THREE.BoxGeometry(0.34, 0.18, 0.04), WHITE, 0.012);
      pocket.position.set(0, 0.6, 0.6);
      pocket.rotation.x = 0.35;
      group.add(apron, pocket, band(WHITE, 0.78, 0.035));
      break;
    }
    case "wizard_robe":
      group.add(top(hexOr(item.color_hex, "#4c1d95")));
      group.add(band(GOLD, 0.42, 0.04));
      sprinkleStars(group);
      break;
    case "cozy_hoodie": {
      const fabric = hexOr(item.color_hex, "#ff8a65");
      group.add(top(fabric));
      const hood = part(new THREE.TorusGeometry(0.42, 0.16, 12, 32), fabric, 0.02);
      hood.position.set(0, 1.5, -0.36);
      hood.rotation.x = -0.4;
      const pocket = part(new THREE.BoxGeometry(0.6, 0.22, 0.05), fabric, 0.015);
      pocket.position.set(0, 0.6, 0.6);
      pocket.rotation.x = 0.35;
      group.add(hood, pocket);
      for (const side of [-1, 1]) {
        const cord = flat(new THREE.CylinderGeometry(0.018, 0.018, 0.3, 6), WHITE);
        cord.position.set(0.17 * side, 1.3, 0.55);
        group.add(cord);
      }
      break;
    }
  }
  return group;
}

// ---------------------------------------------------------------------------
// back
// ---------------------------------------------------------------------------

export function buildBackWear(item: WearableArtLike): THREE.Group {
  const group = new THREE.Group();
  switch (item.asset_key) {
    case "study_jetpack": {
      const tank = hexOr(item.color_hex, "#ff5b3a");
      for (const side of [-1, 1]) {
        group.add(at(part(new THREE.CapsuleGeometry(0.17, 0.5, 6, 16), tank, 0.025), 0.46 * side, 1.05, -0.5));
        const nozzle = part(new THREE.ConeGeometry(0.13, 0.22, 16), GOLD);
        nozzle.rotation.x = Math.PI;
        nozzle.position.set(0.46 * side, 0.62, -0.5);
        group.add(nozzle);
      }
      break;
    }
    case "backpack": {
      const bag = hexOr(item.color_hex, "#2350ff");
      const pack = part(new THREE.CapsuleGeometry(0.34, 0.38, 8, 20), bag, 0.025);
      pack.scale.set(1.25, 1, 0.65);
      pack.position.set(0, 1.0, -0.66);
      const pocket = part(new THREE.CapsuleGeometry(0.2, 0.12, 6, 16), GOLD, 0.02);
      pocket.scale.set(1.3, 1, 0.5);
      pocket.position.set(0, 0.8, -0.88);
      group.add(pack, pocket);
      for (const side of [-1, 1]) {
        const strap = part(new THREE.TorusGeometry(0.32, 0.045, 8, 24, Math.PI), bag, 0.012);
        strap.rotation.y = Math.PI / 2;
        strap.position.set(0.42 * side, 1.25, -0.05);
        group.add(strap);
      }
      break;
    }
    case "hero_cape":
      group.add(cape(hexOr(item.color_hex, "#dc2626")));
      break;
    case "royal_cape":
      group.add(cape(hexOr(item.color_hex, "#7e22ce"), WHITE));
      break;
    case "guitar": {
      const guitar = new THREE.Group();
      const body = hexOr(item.color_hex, "#7c3aed");
      const lower = part(new THREE.SphereGeometry(0.34, 24, 16), body, 0.02);
      lower.scale.set(1, 1, 0.3);
      const upper = at(part(new THREE.SphereGeometry(0.26, 24, 16), body, 0.02), 0, 0.36, 0);
      upper.scale.set(1, 1, 0.3);
      const neck = at(part(new THREE.BoxGeometry(0.09, 0.95, 0.06), "#78350f", 0.012), 0, 0.95, 0);
      const headstock = at(part(new THREE.BoxGeometry(0.16, 0.2, 0.06), INK, 0.012), 0, 1.48, 0);
      const pickup = at(flat(new THREE.BoxGeometry(0.22, 0.06, 0.02), WHITE), 0, 0.05, 0.11);
      guitar.add(lower, upper, neck, headstock, pickup);
      guitar.position.set(0.8, 0.45, -0.5);
      guitar.rotation.z = 0.75;
      group.add(guitar);
      break;
    }
    case "angel_wings": {
      for (const side of [-1, 1]) {
        const wing = new THREE.Group();
        for (const [x, y, s] of [
          [0, 0, 1],
          [0.22, -0.22, 0.8],
          [0.38, -0.42, 0.6],
        ] as const) {
          const feather = part(new THREE.SphereGeometry(0.42 * s, 20, 14), WHITE, 0.02);
          feather.scale.set(1.25, 0.6, 0.25);
          feather.position.set(x, y, 0);
          wing.add(feather);
        }
        wing.position.set(0.62 * side, 1.38, -0.62);
        wing.rotation.z = side * 0.35;
        wing.scale.x = side;
        group.add(wing);
      }
      break;
    }
  }
  return group;
}

// ---------------------------------------------------------------------------
// hand (REBOT's left hand, the arm that doesn't wave)
// ---------------------------------------------------------------------------

/** Something gripped in the hand, standing up from it. */
function upright(): THREE.Group {
  const grip = new THREE.Group();
  grip.position.set(0, -0.62, 0.12);
  // Undo the arm's outward swing so held things stand straight.
  grip.rotation.z = -0.28;
  return grip;
}

export function buildHandWear(item: WearableArtLike): THREE.Group {
  const group = new THREE.Group();
  switch (item.asset_key) {
    case "cricket_bat": {
      const bat = upright();
      const handle = at(part(new THREE.CylinderGeometry(0.055, 0.055, 0.42, 10), INK, 0.012), 0, 0.12, 0);
      const blade = part(new THREE.BoxGeometry(0.26, 0.95, 0.09), hexOr(item.color_hex, "#e9c98b"), 0.02);
      blade.position.set(0, -0.55, 0);
      const sticker = at(flat(new THREE.BoxGeometry(0.2, 0.18, 0.01), "#1e3a8a"), 0, -0.25, 0.05);
      bat.add(handle, blade, sticker);
      bat.rotation.x = -0.35;
      group.add(bat);
      break;
    }
    case "football": {
      const ball = part(new THREE.IcosahedronGeometry(0.3, 1), WHITE, 0.02);
      ball.position.set(0.05, -0.92, 0.22);
      const patchGeo = new THREE.CircleGeometry(0.075, 5);
      for (const [x, y, z] of [
        [0, 0, 1],
        [0.7, 0.4, 0.6],
        [-0.7, 0.4, 0.6],
        [0.4, -0.75, 0.55],
        [-0.4, -0.75, 0.55],
      ] as const) {
        const normal = new THREE.Vector3(x, y, z).normalize();
        const patch = flat(patchGeo, INK);
        patch.position.copy(normal.clone().multiplyScalar(0.305));
        patch.lookAt(normal.clone().multiplyScalar(2));
        ball.add(patch);
      }
      group.add(ball);
      break;
    }
    case "basketball": {
      const ball = part(new THREE.SphereGeometry(0.3, 24, 18), hexOr(item.color_hex, "#ea580c"), 0.02);
      ball.position.set(0.05, -0.92, 0.22);
      for (const [rx, ry] of [
        [Math.PI / 2, 0],
        [0, 0],
        [0, Math.PI / 2],
      ] as const) {
        const seam = flat(new THREE.TorusGeometry(0.302, 0.012, 6, 40), INK);
        seam.rotation.set(rx, ry, 0);
        ball.add(seam);
      }
      group.add(ball);
      break;
    }
    case "book": {
      const book = new THREE.Group();
      const cover = hexOr(item.color_hex, "#dc2626");
      for (const side of [-1, 1]) {
        const half = part(new THREE.BoxGeometry(0.34, 0.46, 0.04), cover, 0.015);
        half.position.set(0.17 * side, 0, 0);
        half.rotation.y = -side * 0.35;
        const pages = flat(new THREE.BoxGeometry(0.3, 0.42, 0.03), "#fffbeb");
        pages.position.set(0.16 * side, 0, 0.035);
        pages.rotation.y = -side * 0.35;
        book.add(half, pages);
      }
      book.position.set(-0.1, -0.78, 0.38);
      book.rotation.x = -0.3;
      group.add(book);
      break;
    }
    case "microphone": {
      const mic = upright();
      mic.add(at(part(new THREE.CylinderGeometry(0.05, 0.035, 0.42, 12), INK, 0.012), 0, 0.2, 0));
      mic.add(at(part(new THREE.SphereGeometry(0.12, 16, 12), hexOr(item.color_hex, "#cbd5e1"), 0.015), 0, 0.47, 0));
      group.add(mic);
      break;
    }
    case "whisk": {
      const whisk = upright();
      whisk.add(at(part(new THREE.CylinderGeometry(0.045, 0.045, 0.3, 10), "#f97316", 0.012), 0, 0.15, 0));
      for (let i = 0; i < 3; i += 1) {
        const loop = flat(new THREE.TorusGeometry(0.13, 0.012, 6, 24), "#94a3b8");
        loop.scale.set(1, 1.8, 1);
        loop.position.y = 0.52;
        loop.rotation.y = (i * Math.PI) / 3;
        whisk.add(loop);
      }
      group.add(whisk);
      break;
    }
    case "magic_wand": {
      const wand = upright();
      wand.rotation.x = 0.35;
      wand.add(at(part(new THREE.CylinderGeometry(0.03, 0.04, 0.62, 10), "#3b2416", 0.012), 0, 0.28, 0));
      const tip = part(new THREE.OctahedronGeometry(0.11), hexOr(item.color_hex, GOLD), 0.015);
      tip.position.y = 0.64;
      wand.add(tip);
      group.add(wand);
      break;
    }
    case "scepter": {
      const scepter = upright();
      const gold = hexOr(item.color_hex, "#f5b700");
      scepter.add(at(part(new THREE.CylinderGeometry(0.04, 0.05, 0.8, 12), gold, 0.012), 0, 0.3, 0));
      scepter.add(at(part(new THREE.SphereGeometry(0.1, 14, 10), gold, 0.015), 0, 0.72, 0));
      scepter.add(at(part(new THREE.OctahedronGeometry(0.1), "#dc2626", 0.015), 0, 0.88, 0));
      group.add(scepter);
      break;
    }
    case "cocoa_mug": {
      const mug = new THREE.Group();
      const color = hexOr(item.color_hex, "#ff5b3a");
      mug.add(part(new THREE.CylinderGeometry(0.17, 0.15, 0.3, 20), color, 0.015));
      const handle = part(new THREE.TorusGeometry(0.08, 0.025, 8, 16), color, 0.01);
      handle.position.set(0.19, 0, 0);
      const cocoa = at(flat(new THREE.CircleGeometry(0.15, 20), "#7c4a2d"), 0, 0.151, 0);
      cocoa.rotation.x = -Math.PI / 2;
      mug.add(handle, cocoa);
      mug.position.set(0.02, -0.72, 0.28);
      group.add(mug);
      break;
    }
  }
  return group;
}

// ---------------------------------------------------------------------------
// world (beside REBOT)
// ---------------------------------------------------------------------------

export function buildWorldWear(item: WearableArtLike): THREE.Group {
  const group = new THREE.Group();
  switch (item.asset_key) {
    case "desk_plant": {
      group.add(at(part(new THREE.CylinderGeometry(0.28, 0.22, 0.4, 24), "#ff5b3a", 0.025), 1.65, 0.2, 0.2));
      const leaf = hexOr(item.color_hex, "#2fcb8a");
      for (const [x, y, rz] of [
        [0, 0.68, 0],
        [-0.14, 0.58, -0.5],
        [0.14, 0.58, 0.5],
      ] as const) {
        const cone = at(part(new THREE.ConeGeometry(0.13, 0.55, 12), leaf), 1.65 + x, y, 0.2);
        cone.rotation.z = rz;
        group.add(cone);
      }
      break;
    }
    case "aura_observatory": {
      const ring = part(new THREE.TorusGeometry(1.9, 0.05, 10, 80), GOLD);
      ring.position.set(0, 1.7, -0.9);
      group.add(ring);
      const orbit = new THREE.Group();
      orbit.position.y = 1.7;
      orbit.userData.spin = true;
      for (let i = 0; i < 5; i += 1) {
        const a = (i / 5) * Math.PI * 2;
        const star = part(new THREE.OctahedronGeometry(0.12), "#ffe04a", 0.015);
        star.position.set(Math.cos(a) * 1.9, Math.sin(a * 2) * 0.25, Math.sin(a) * 1.9);
        orbit.add(star);
      }
      group.add(orbit);
      break;
    }
    case "cricket_stumps": {
      const wood = hexOr(item.color_hex, "#f3d9a4");
      for (const x of [1.5, 1.68, 1.86]) {
        group.add(at(part(new THREE.CylinderGeometry(0.045, 0.045, 1.15, 10), wood, 0.015), x, 0.575, 0.1));
      }
      for (const x of [1.59, 1.77]) {
        const bail = part(new THREE.CylinderGeometry(0.03, 0.03, 0.2, 8), wood, 0.012);
        bail.rotation.z = Math.PI / 2;
        bail.position.set(x, 1.17, 0.1);
        group.add(bail);
      }
      break;
    }
    case "football_goal": {
      for (const x of [1.3, 2.2]) {
        group.add(at(part(new THREE.CylinderGeometry(0.04, 0.04, 1.0, 10), WHITE, 0.015), x, 0.5, -0.1));
      }
      const bar = part(new THREE.CylinderGeometry(0.04, 0.04, 0.94, 10), WHITE, 0.015);
      bar.rotation.z = Math.PI / 2;
      bar.position.set(1.75, 1.0, -0.1);
      const net = new THREE.Mesh(
        new THREE.PlaneGeometry(0.9, 0.98, 6, 6),
        new THREE.MeshBasicMaterial({ color: "#94a3b8", wireframe: true }),
      );
      net.position.set(1.75, 0.5, -0.4);
      group.add(bar, net);
      break;
    }
    case "basketball_hoop": {
      group.add(at(part(new THREE.CylinderGeometry(0.05, 0.06, 2.4, 12), "#64748b", 0.015), 2.05, 1.2, -0.4));
      group.add(at(part(new THREE.BoxGeometry(0.75, 0.5, 0.05), WHITE, 0.02), 1.85, 2.4, -0.35));
      group.add(at(flat(new THREE.BoxGeometry(0.3, 0.22, 0.01), "#ea580c"), 1.85, 2.34, -0.32));
      const rim = part(new THREE.TorusGeometry(0.2, 0.025, 8, 24), "#ea580c", 0.01);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(1.75, 2.2, -0.1);
      const net = new THREE.Mesh(
        new THREE.CylinderGeometry(0.2, 0.13, 0.3, 10, 2, true),
        new THREE.MeshBasicMaterial({ color: WHITE, wireframe: true }),
      );
      net.position.set(1.75, 2.04, -0.1);
      group.add(rim, net);
      break;
    }
    case "book_tower": {
      const books: Array<[string, number, number]> = [
        ["#2350ff", 0.62, 0.0],
        ["#ff5b3a", 0.55, 0.25],
        ["#2fcb8a", 0.58, -0.2],
        ["#ffc83d", 0.5, 0.15],
      ];
      books.forEach(([color, w, ry], i) => {
        const book = part(new THREE.BoxGeometry(w, 0.15, 0.42), color, 0.015);
        book.position.set(1.7, 0.075 + i * 0.16, 0.15);
        book.rotation.y = ry;
        group.add(book);
      });
      break;
    }
    case "speaker": {
      group.add(at(part(new THREE.BoxGeometry(0.6, 0.95, 0.5), INK, 0.025), 1.75, 0.475, -0.05));
      for (const [y, r] of [
        [0.68, 0.17],
        [0.3, 0.12],
      ] as const) {
        const cone = flat(new THREE.CircleGeometry(r, 24), "#475569");
        cone.position.set(1.75, y, 0.205);
        const dot = flat(new THREE.CircleGeometry(r * 0.35, 16), hexOr(item.color_hex, "#7c3aed"));
        dot.position.set(1.75, y, 0.21);
        group.add(cone, dot);
      }
      break;
    }
    case "desk_lamp": {
      const lamp = hexOr(item.color_hex, "#2fcb8a");
      group.add(at(part(new THREE.CylinderGeometry(0.25, 0.28, 0.08, 24), lamp, 0.02), 1.7, 0.04, 0.1));
      const arm = part(new THREE.CylinderGeometry(0.035, 0.035, 0.85, 8), lamp, 0.012);
      arm.position.set(1.78, 0.45, 0.1);
      arm.rotation.z = -0.2;
      const arm2 = part(new THREE.CylinderGeometry(0.035, 0.035, 0.6, 8), lamp, 0.012);
      arm2.position.set(1.65, 1.0, 0.1);
      arm2.rotation.z = 0.9;
      const shade = part(new THREE.ConeGeometry(0.24, 0.32, 20, 1, true), lamp, 0.02);
      (shade.material as THREE.Material).side = THREE.DoubleSide;
      shade.position.set(1.38, 1.12, 0.1);
      shade.rotation.z = 0.6;
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 8), new THREE.MeshBasicMaterial({ color: "#fff3b0" }));
      bulb.position.set(1.34, 1.04, 0.1);
      group.add(arm, arm2, shade, bulb);
      break;
    }
  }
  // Props are modelled around x 1.7; stand them on REBOT's other side, nearer,
  // so they stay in frame and never collide with what REBOT holds.
  if (item.asset_key !== "aura_observatory") group.position.x = -2.95;
  return group;
}
