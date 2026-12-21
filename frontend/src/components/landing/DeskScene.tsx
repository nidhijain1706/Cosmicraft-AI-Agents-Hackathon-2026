"use client";

/**
 * The Desk Diorama in real 3D: one orthographic camera on the isometric
 * diagonal, flying over one desk as the page scrolls (GSAP ScrollTrigger
 * scrubs one progress value from scene to scene).
 *
 * The desk is the same model as the SVG stills (`world.ts`): solids in flat
 * unlit tones (top, left, right) with Ink Navy edges, text drawn onto the
 * surfaces, the tomato and the star in toon shading, and REVA from the same
 * rig as the app. The camera maths matches `project()` exactly, so the 3D
 * scenes line up with the stills they replace.
 *
 * Loaded only on desktop, with WebGL and without reduced motion (see
 * `LandingStage`). `frameloop="demand"`: frames render only while something
 * moves.
 */

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useCallback, useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import { createReva, outlined, toon, type RevaRig, type RigWearables } from "@/three/reva";

import {
  BEANIE_TAG,
  CALENDAR_FRONT,
  CHECK_IN_NOTE,
  CHEST_COINS,
  FOCUS_CLOCK,
  NOTEBOOK_FACTS,
  NOTEBOOK_LINES,
  SCREEN_REST,
  SCREEN_TRACE,
  deskLabel,
  loadDeskFonts,
  makeTexture,
  type Drawing,
} from "./deskTextures";
import { FACING_VIEWER, RevaTour, SCENE_REACTIONS, angleDelta, type TourReaction } from "./revaTour";
import { DESK, DESK_LABELS, DESK_TONES as T, SCENES, SOLIDS, TOMATO_SPOT, drawer, type SceneCamera, type Solid } from "./world";

gsap.registerPlugin(ScrollTrigger);

/** True isometric: a desk unit projects to sqrt(2/3) of a unit on screen. */
const ISO = Math.sqrt(2 / 3);
const DIR = new THREE.Vector3(1, 1, 1).normalize();
const RIGHT = new THREE.Vector3(1, 0, -1).normalize();
const UP = new THREE.Vector3().crossVectors(DIR, RIGHT).normalize();

/** Desk coordinates (x right-down, y left-down, z up) to three.js (y up). */
const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, z, y);

const SCENE_COUNT = SCENES.length;
const REVA_SCALE = 1.4;
const DRESSED: RigWearables = { head: { asset_key: "scholar_beanie" }, face: { asset_key: "focus_glasses" } };
/** Segment eases, from the design's motion spec. */
const SEGMENT_EASES = ["power2.inOut", "sine.inOut", "power3.inOut", "power2.inOut"];

// ---------------------------------------------------------------------------
// Visibility: which scenes show what
// ---------------------------------------------------------------------------

type Visible = (scene: number) => number;
const inScenes = (...ids: string[]): Visible => (i) => (ids.includes(SCENES[i].id) ? 1 : 0);
const unlessHidden = (id: string): Visible => (i) => (SCENES[i].hide.includes(id) ? 0 : 1);

interface Entry {
  obj: THREE.Object3D;
  visible: Visible;
  fade: "opacity" | "scale";
  base: THREE.Vector3;
  /** Load-in group. */
  drop?: "a" | "b" | "c" | "chest";
  materials: THREE.Material[];
}

function collectMaterials(obj: THREE.Object3D): THREE.Material[] {
  const out: THREE.Material[] = [];
  obj.traverse((child) => {
    const material = (child as THREE.Mesh).material;
    if (Array.isArray(material)) out.push(...material);
    else if (material) out.push(material);
  });
  return [...new Set(out)];
}

const edgeMaterial = () => new THREE.LineBasicMaterial({ color: T.ink });

/** A solid as a box with its three tones and Ink edges. */
function solidMesh(solid: Solid): THREE.Group {
  const group = new THREE.Group();
  const geometry = new THREE.BoxGeometry(solid.w, solid.h, solid.d);
  const mat = (color: string) => new THREE.MeshBasicMaterial({ color });
  const right = mat(solid.tones.right);
  const top = mat(solid.tones.top);
  const left = mat(solid.tones.left);
  // BoxGeometry groups: +X, -X, +Y, -Y, +Z, -Z. +X is the desk's right face, +Z its left face.
  const mesh = new THREE.Mesh(geometry, [right, right, top, top, left, left]);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), edgeMaterial());
  group.add(mesh, edges);
  group.position.copy(v3(solid.x + solid.w / 2, solid.y + solid.d / 2, solid.z + solid.h / 2));
  return group;
}

type Face = "top" | "front" | "side";

/** A textured plane on a surface: `top` lies on a top face, `front` faces +y (lower left), `side` faces +x (lower right). */
function printed(drawing: Drawing, face: Face, x: number, y: number, z: number, repaints: Array<() => void>): THREE.Mesh {
  const { texture, repaint } = makeTexture(drawing);
  repaints.push(repaint);
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(drawing.w, drawing.h), material);
  const eps = 0.012;
  if (face === "top") {
    mesh.rotation.x = -Math.PI / 2;
    // (x, y) is the drawing's top-left corner on the desk.
    mesh.position.copy(v3(x + drawing.w / 2, y + drawing.h / 2, z + eps));
  } else if (face === "front") {
    // (x, z) is the top-left corner on the plane y = const.
    mesh.position.copy(v3(x + drawing.w / 2, y + eps, z - drawing.h / 2));
  } else {
    // (y, z) is the top-left corner on the plane x = const; reads towards -y.
    mesh.rotation.y = Math.PI / 2;
    mesh.position.copy(v3(x + eps, y - drawing.w / 2, z - drawing.h / 2));
  }
  mesh.renderOrder = 2;
  return mesh;
}

function coin(x: number, y: number, z: number): THREE.Mesh {
  const geometry = new THREE.CylinderGeometry(0.62, 0.62, 0.14, 40);
  const mesh = new THREE.Mesh(geometry, [
    new THREE.MeshBasicMaterial({ color: "#e0b400" }),
    new THREE.MeshBasicMaterial({ color: T.coin }),
    new THREE.MeshBasicMaterial({ color: "#e0b400" }),
  ]);
  mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 30), edgeMaterial()));
  mesh.position.copy(v3(x, y, z + 0.07));
  return mesh;
}

interface World {
  root: THREE.Group;
  entries: Entry[];
  rig: RevaRig;
  drawerGroup: THREE.Group;
  drawerClosedZ: number;
  star: THREE.Object3D;
  repaints: Array<() => void>;
  dispose: () => void;
}

function buildWorld(): World {
  const root = new THREE.Group();
  const entries: Entry[] = [];
  const repaints: Array<() => void> = [];
  const add = (obj: THREE.Object3D, visible: Visible, options: Partial<Pick<Entry, "fade" | "drop">> = {}) => {
    root.add(obj);
    entries.push({ obj, visible, fade: options.fade ?? "opacity", drop: options.drop, base: obj.position.clone(), materials: collectMaterials(obj) });
  };
  const always: Visible = () => 1;

  add(solidMesh(DESK), always);
  const drops: Record<string, Entry["drop"]> = {
    notebook: "a",
    monitor: "a",
    "monitor-neck": "a",
    "monitor-base": "a",
    calendar: "b",
    "pad-blue": "b",
    "pad-yellow": "b",
    "pad-pink": "b",
    "pad-ink": "b",
    block: "b",
    chest: "chest",
  };
  for (const solid of SOLIDS) add(solidMesh(solid), unlessHidden(solid.id), { drop: drops[solid.id] });

  // The drawer slides out along +y in the Wardrobe scene; its coins ride along.
  const closed = drawer(false);
  const drawerGroup = solidMesh(closed);
  const handle = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.3), new THREE.MeshBasicMaterial({ color: T.highlighter }));
  handle.position.set(0, 0.25, closed.d / 2 + 0.012);
  drawerGroup.add(handle);
  const drawerCoins = new THREE.Group();
  drawerCoins.add(coin(-0.6, -0.4, 0), coin(-0.1, 0.1, 0), coin(-0.1, 0.1, 0.22));
  drawerCoins.position.set(0, closed.h / 2 - 0.07, 0);
  drawerGroup.add(drawerCoins);
  add(drawerGroup, unlessHidden("drawer"), { drop: "chest" });
  const drawerCoinsEntry: Entry = { obj: drawerCoins, visible: inScenes("wardrobe"), fade: "scale", base: drawerCoins.position.clone(), materials: [] };
  entries.push(drawerCoinsEntry);

  // Printed surfaces.
  const notebook = SOLIDS.find((s) => s.id === "notebook")!;
  const nbTop = notebook.z + notebook.h;
  add(printed(NOTEBOOK_LINES, "top", notebook.x, notebook.y, nbTop, repaints), (i) => (SCENES[i].id === "memory" ? 0 : unlessHidden("notebook")(i)), { drop: "a" });
  add(printed(NOTEBOOK_FACTS, "top", notebook.x, notebook.y, nbTop, repaints), inScenes("memory"), { drop: "a" });
  const spine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([v3(6.5, notebook.y, nbTop + 0.015), v3(6.5, notebook.y + notebook.d, nbTop + 0.015)]),
    edgeMaterial(),
  );
  add(spine, unlessHidden("notebook"), { drop: "a" });

  const screenY = 0.9;
  add(printed(SCREEN_REST, "front", 10.85, screenY, 4.8, repaints), (i) => (SCENES[i].id === "studio" ? 0 : unlessHidden("monitor")(i)), { drop: "a" });
  add(printed(SCREEN_TRACE, "front", 10.85, screenY, 4.8, repaints), inScenes("studio"), { drop: "a" });

  const calendar = SOLIDS.find((s) => s.id === "calendar")!;
  add(printed(CALENDAR_FRONT, "front", calendar.x, calendar.y + calendar.d, calendar.h, repaints), unlessHidden("calendar"), { drop: "b" });

  const chest = SOLIDS.find((s) => s.id === "chest")!;
  add(printed(CHEST_COINS, "side", chest.x + chest.w, chest.y + chest.d, chest.h, repaints), inScenes("wardrobe"), { drop: "chest" });
  add(coin(14.6, 4.8, chest.h), (i) => (SCENES[i].id === "wardrobe" ? 0 : unlessHidden("chest")(i)), { drop: "chest" });

  for (const label of DESK_LABELS) {
    const visible = label.text === "Focus" ? inScenes("hero", "focus") : inScenes("hero");
    add(printed(deskLabel(label.text, label.size), "top", label.x, label.y - label.size * 1.05, 0, repaints), visible);
  }
  const simon = DESK_LABELS.find((l) => l.text === "Break games")!;
  add(printed(deskLabel("Simon Says, round 4", simon.size), "top", simon.x, simon.y - simon.size * 1.05, 0, repaints), inScenes("focus"));
  add(printed(FOCUS_CLOCK, "top", 3.2, 8.95 - 1.0, 0, repaints), inScenes("focus"));
  add(printed(BEANIE_TAG, "top", 11.7, 8.75, 0, repaints), inScenes("wardrobe"));

  // The check-in note: a thin Highlighter slab.
  const noteSolid: Solid = { id: "note", x: 9.9, y: 6.9, z: 0, w: 2.2, d: 2.2, h: 0.12, tones: { top: T.highlighter, left: "#e0bd1d", right: "#c9a812" } };
  const note = solidMesh(noteSolid);
  note.add(printed(CHECK_IN_NOTE, "top", -noteSolid.w / 2, -noteSolid.d / 2, noteSolid.h / 2, repaints));
  add(note, unlessHidden("note"));

  // Coins on the desk.
  const coins = new THREE.Group();
  coins.add(coin(10.9, 8.9, 0), coin(11.3, 9.3, 0), coin(11.3, 9.3, 0.22));
  add(coins, unlessHidden("coins"));

  // Pencil: body, eraser and a cone tip.
  const pencil = new THREE.Group();
  pencil.add(
    solidMesh({ id: "pencil", x: 5.9, y: 5.25, z: 0, w: 2.3, d: 0.26, h: 0.26, tones: { top: T.blue, left: T.blue, right: T.blueLip } }),
    solidMesh({ id: "eraser", x: 8.2, y: 5.25, z: 0, w: 0.4, d: 0.26, h: 0.26, tones: { top: T.pink, left: T.pink, right: "#e88aa1" } }),
  );
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.6, 12), new THREE.MeshBasicMaterial({ color: "#ffe0a8" }));
  tip.rotation.z = Math.PI / 2;
  tip.position.copy(v3(5.6, 5.38, 0.13));
  pencil.add(tip);
  add(pencil, unlessHidden("pencil"));

  // Tomato timer: toon sphere, leaf and its plate ring.
  const tomato = new THREE.Group();
  const ball = outlined(new THREE.SphereGeometry(1, 40, 28), toon(T.pink), 0.045);
  ball.position.copy(v3(TOMATO_SPOT.x, TOMATO_SPOT.y, 0.95));
  const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.4, 5), toon(T.blue));
  leaf.position.copy(v3(TOMATO_SPOT.x, TOMATO_SPOT.y, 2.0));
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.45, 1.52, 64), new THREE.MeshBasicMaterial({ color: T.edge }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.copy(v3(TOMATO_SPOT.x, TOMATO_SPOT.y, 0.01));
  tomato.add(ball, leaf, ring);
  add(tomato, unlessHidden("tomato"), { fade: "scale", drop: "b" });

  // The star above the notebook.
  const star = outlined(new THREE.OctahedronGeometry(0.75), toon(T.highlighter), 0.035);
  star.position.copy(v3(9.8, 1.4, 2.2));
  add(star, unlessHidden("star"), { fade: "scale" });

  // REVA.
  const rig = createReva();
  rig.root.scale.setScalar(REVA_SCALE);
  rig.root.rotation.y = Math.PI / 4;
  root.add(rig.root);
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(1.9, 48), new THREE.MeshBasicMaterial({ color: T.left }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.scale.set(1, 1, 1);
  rig.root.add(shadow);
  shadow.position.y = 0.005;
  shadow.scale.setScalar(1 / REVA_SCALE);

  return {
    root,
    entries,
    rig,
    drawerGroup,
    drawerClosedZ: drawerGroup.position.z,
    star,
    repaints,
    dispose: () => {
      rig.dispose();
      root.traverse((child) => {
        const mesh = child as THREE.Mesh;
        mesh.geometry?.dispose();
        for (const material of collectMaterials(mesh)) {
          (material as THREE.MeshBasicMaterial).map?.dispose();
          material.dispose();
        }
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Applying a scroll position
// ---------------------------------------------------------------------------

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function cameraAt(p: number): SceneCamera {
  const i0 = Math.max(0, Math.min(SCENE_COUNT - 1, Math.floor(p)));
  const i1 = Math.min(SCENE_COUNT - 1, i0 + 1);
  const t = p - i0;
  const a = SCENES[i0].camera;
  const b = SCENES[i1].camera;
  return {
    at: [lerp(a.at[0], b.at[0], t), lerp(a.at[1], b.at[1], t), lerp(a.at[2], b.at[2], t)],
    // Zoom in log space, so it feels even.
    scale: Math.exp(lerp(Math.log(a.scale), Math.log(b.scale), t)),
    frame: [lerp(a.frame[0], b.frame[0], t), lerp(a.frame[1], b.frame[1], t)],
  };
}

function weightAt(visible: Visible, p: number): number {
  const i0 = Math.max(0, Math.min(SCENE_COUNT - 1, Math.floor(p)));
  const i1 = Math.min(SCENE_COUNT - 1, i0 + 1);
  return lerp(visible(i0), visible(i1), p - i0);
}

export interface LoadIn {
  desk: number;
  a: number;
  b: number;
  c: number;
  chest: number;
  reva: number;
  star: number;
}

const SETTLED: LoadIn = { desk: 0, a: 0, b: 0, c: 0, chest: 0, reva: 0, star: 1 };

/** How much REVA's desk walk shows at scroll progress `p`: all of it on the hero, none by halfway to the next scene. */
export function tourWeight(p: number): number {
  return Math.min(1, Math.max(0, 1 - p / 0.5));
}

function applyState(
  world: World,
  camera: THREE.OrthographicCamera,
  size: { width: number; height: number },
  p: number,
  load: LoadIn,
  tour: RevaTour | null = null,
) {
  // Camera.
  const cam = cameraAt(p);
  // Scale with the window's width: the copy sits on the left at a fixed
  // width, so the desk keeps to the right of it. A window taller than 16:10
  // just shows more desk above and below (covering the height instead
  // zoomed REVA into the copy).
  const k = size.width / 1440;
  const zoom = (cam.scale * k) / ISO;
  const target = v3(...cam.at);
  const center = target
    .clone()
    .addScaledVector(RIGHT, -((cam.frame[0] - 0.5) * size.width) / zoom)
    .addScaledVector(UP, ((cam.frame[1] - 0.5) * size.height) / zoom);
  camera.zoom = zoom;
  camera.position.copy(center).addScaledVector(DIR, 60);
  camera.up.set(0, 1, 0);
  camera.lookAt(center);
  camera.updateProjectionMatrix();

  // Objects.
  for (const entry of world.entries) {
    const w = weightAt(entry.visible, p);
    entry.obj.visible = w > 0.01;
    if (entry.fade === "opacity") {
      for (const material of entry.materials) {
        material.transparent = true;
        material.opacity = w;
        material.depthWrite = w > 0.99;
      }
    } else {
      entry.obj.scale.setScalar(Math.max(0.001, w));
    }
    const drop = entry.drop ? load[entry.drop] : 0;
    entry.obj.position.set(entry.base.x, entry.base.y + drop, entry.base.z);
  }
  world.root.position.y = load.desk;

  // Drawer: out 1.5 units in the Wardrobe scene.
  const open = weightAt(inScenes("wardrobe"), p);
  world.drawerGroup.position.z = world.drawerClosedZ + 1.5 * open;

  // REVA: between the scenes she appears in; she shrinks away where she doesn't.
  const i0 = Math.max(0, Math.min(SCENE_COUNT - 1, Math.floor(p)));
  const i1 = Math.min(SCENE_COUNT - 1, i0 + 1);
  const t = p - i0;
  const ra = SCENES[i0].reva;
  const rb = SCENES[i1].reva;
  const from = ra ?? rb;
  const to = rb ?? ra;
  const weight = lerp(ra ? 1 : 0, rb ? 1 : 0, t);
  // On the hero, REVA walks the desk (`RevaTour`); scrolling on blends it back to its scene spot.
  const walk = tour ? tourWeight(p) : 0;
  if (from && to) {
    const x = lerp(from.x, to.x, t) + (tour ? (tour.x - SCENES[0].reva!.x) * walk : 0);
    const y = lerp(from.y, to.y, t) + (tour ? (tour.y - SCENES[0].reva!.y) * walk : 0);
    world.rig.root.position.copy(v3(x, y, load.reva + (tour ? tour.lift * walk : 0)));
  }
  world.rig.root.rotation.y = FACING_VIEWER + (tour ? angleDelta(FACING_VIEWER, tour.heading) * walk : 0);
  world.rig.root.visible = weight > 0.01;
  world.rig.root.scale.setScalar(REVA_SCALE * Math.max(0.001, weight));
  world.star.scale.multiplyScalar(load.star);
}

// ---------------------------------------------------------------------------
// The scene
// ---------------------------------------------------------------------------

const LOADED_KEY = "reva-landing-loaded";

function Desk({ onReady }: { onReady: () => void }) {
  const world = useMemo(() => buildWorld(), []);
  const camera = useThree((s) => s.camera) as THREE.OrthographicCamera;
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const progress = useRef({ p: 0 });
  /** The scroll progress the last frame was drawn at. */
  const drawnP = useRef(-1);
  const load = useRef<LoadIn>({ ...SETTLED });
  const dressed = useRef(false);
  const elapsed = useRef(0);
  const animating = useRef(0);
  /** REVA's walk around the hero desk; it starts once the load-in is over. */
  const tour = useMemo(() => new RevaTour(), []);
  const touring = useRef(false);

  useEffect(() => () => world.dispose(), [world]);

  // Text needs the page's fonts: repaint once they are in.
  useEffect(() => {
    const root = document.querySelector<HTMLElement>("[data-landing]");
    if (!root) return;
    let live = true;
    void loadDeskFonts(root).then(() => {
      if (!live) return;
      for (const repaint of world.repaints) repaint();
      invalidate();
    });
    return () => {
      live = false;
    };
  }, [world, invalidate]);

  // Scroll: one tween per scene change, each scrubbed by its section's scroll.
  useEffect(() => {
    const sections = SCENES.map((scene) => document.getElementById(scene.id));
    const ctx = gsap.context(() => {
      sections.forEach((section, i) => {
        const previous = sections[i - 1];
        if (i === 0 || !section || !previous) return;
        gsap.fromTo(
          progress.current,
          { p: i - 1 },
          {
            p: i,
            ease: SEGMENT_EASES[i - 1],
            immediateRender: false,
            // Segment i runs while the section before it scrolls out, so the
            // segments follow the sections' real heights (capped at 1000px)
            // and never overlap, even in windows taller than a section.
            // The last one ends where the page does: in a window taller than
            // the last section, Wardrobe never reaches the top.
            scrollTrigger: {
              trigger: previous,
              start: "top top",
              end: () =>
                Math.min(
                  previous.getBoundingClientRect().bottom + window.scrollY,
                  ScrollTrigger.maxScroll(window),
                ),
              scrub: 0.6,
            },
            onUpdate: invalidate,
          },
        );
      });
      // The footer rises like the floor as the page ends.
      const footer = document.querySelector("[data-landing] footer");
      if (footer) {
        gsap.from(footer, {
          yPercent: 40,
          ease: "power2.out",
          scrollTrigger: { trigger: footer, start: "top bottom", end: "bottom bottom", scrub: 0.4 },
        });
      }
    });
    return () => ctx.revert();
  }, [invalidate]);

  // Load-in, once per session: desk up, objects drop in, REVA lands and waves, copy fades up.
  useEffect(() => {
    const copy = document.querySelector<HTMLElement>("#hero [data-scene-copy]");
    let seen = false;
    try {
      seen = sessionStorage.getItem(LOADED_KEY) === "1";
      sessionStorage.setItem(LOADED_KEY, "1");
    } catch {
      // Private mode: play it every time.
    }
    // The walk starts a moment after REVA has landed (or at once if the load-in is skipped).
    const startTour = (delay: number) => window.setTimeout(() => {
      touring.current = true;
      invalidate();
    }, delay);
    if (seen || window.scrollY > 40) {
      const timer = startTour(1500);
      return () => window.clearTimeout(timer);
    }
    let timer = 0;
    Object.assign(load.current, { desk: -3, a: 2.4, b: 2.4, chest: 2.4, reva: 4, star: 0 });
    animating.current += 1;
    const tl = gsap.timeline({
      onUpdate: invalidate,
      onComplete: () => {
        animating.current -= 1;
        timer = startTour(2200);
      },
    });
    tl.to(load.current, { desk: 0, duration: 0.35, ease: "power3.out" }, 0)
      .to(load.current, { a: 0, duration: 0.3, ease: "back.out(2)" }, 0.35)
      .to(load.current, { b: 0, duration: 0.3, ease: "back.out(2)" }, 0.55)
      .to(load.current, { chest: 0, duration: 0.3, ease: "back.out(2)" }, 0.9)
      .to(load.current, { reva: 0, duration: 0.45, ease: "elastic.out(1, 0.6)" }, 1.2)
      .add(() => world.rig.wave(1.6), 1.5)
      .to(load.current, { star: 1, duration: 0.35, ease: "back.out(3)" }, 1.4);
    if (copy) tl.from(copy, { y: 12, opacity: 0, duration: 0.3, ease: "power2.out" }, 1.5);
    return () => {
      tl.progress(1).kill();
      window.clearTimeout(timer);
    };
  }, [world, invalidate]);

  // Plays a reaction on REVA and draws it.
  const react = useCallback(
    (reaction: TourReaction) => {
      world.rig.setExpression(reaction.eyes);
      if (reaction.act) world.rig[reaction.act]();
      invalidate();
    },
    [world, invalidate],
  );

  // In the other scenes REVA stays put but keeps reacting while the page rests there.
  useEffect(() => {
    let turn = 0;
    const timer = window.setInterval(() => {
      const p = progress.current.p;
      const index = Math.round(p);
      if (Math.abs(p - index) > 0.12 || document.hidden) return;
      const list = SCENE_REACTIONS[SCENES[index]?.id ?? ""];
      if (!list) return;
      react(list[turn % list.length]);
      turn += 1;
    }, 3400);
    return () => window.clearInterval(timer);
  }, [react]);

  // While REVA waves, keep frames coming. Also catch up when the scroll
  // progress moved past the last frame drawn: a scrub's final update can
  // land after the frame that consumed its invalidate, leaving the canvas
  // one step behind (seen in tall windows as a half-faded scene).
  useEffect(() => {
    const tick = () => {
      const walking = touring.current && tourWeight(progress.current.p) > 0 && !document.hidden;
      if (walking || animating.current > 0 || progress.current.p !== drawnP.current) invalidate();
    };
    gsap.ticker.add(tick);
    return () => gsap.ticker.remove(tick);
  }, [invalidate]);

  const readyRef = useRef(false);
  const wasMoving = useRef(false);
  useFrame((_, dt) => {
    const p = progress.current.p;
    const wantDressed = weightAt(inScenes("wardrobe"), p) > 0.5;
    if (wantDressed !== dressed.current) {
      dressed.current = wantDressed;
      world.rig.setWearables(wantDressed ? DRESSED : undefined);
      world.rig.setExpression("happy");
      if (wantDressed) world.rig.squash();
      animating.current += 1;
      setTimeout(() => (animating.current -= 1), 600);
    }
    elapsed.current += Math.min(dt, 0.1);
    const step = Math.min(dt, 0.1);
    if (touring.current && tourWeight(p) > 0) {
      const reaction = tour.step(step);
      if (reaction) react(reaction);
      // A little head sway in step with the walk.
      world.rig.setTilt(tour.walking ? (tour.lift / 0.12 - 0.5) * 8 : 0);
    }
    const moving = world.rig.update(step, elapsed.current, false);
    applyState(world, camera, size, p, load.current, touring.current ? tour : null);
    drawnP.current = p;
    // One more frame after a move ends, so REVA settles back to rest.
    if (moving || wasMoving.current) invalidate();
    wasMoving.current = moving;
    if (!readyRef.current) {
      readyRef.current = true;
      requestAnimationFrame(onReady);
    }
  });

  return <primitive object={world.root} />;
}

export default function DeskScene({ onReady }: { onReady: () => void }) {
  return (
    <Canvas
      flat
      orthographic
      frameloop="demand"
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      camera={{ position: [60, 60, 60], near: 0.1, far: 400, zoom: 40 }}
      aria-hidden
    >
      <ambientLight intensity={1.62} />
      <directionalLight position={[-3, 6, 6]} intensity={1.5} />
      <Desk onReady={onReady} />
    </Canvas>
  );
}
