/**
 * REBOT's walk around the hero desk: a loop of stops, each next to something
 * on the desk, where REBOT turns to it and reacts (the Simon pads make it
 * excited, the tomato timer focused, and so on), then heads on.
 *
 * Pure logic in desk units, no three.js: `DeskScene` reads `pose` each frame
 * and plays the reactions `step` returns. The stops and the straight paths
 * between them keep about a REBOT's width clear of every solid on the desk
 * (`world.ts`): notebook, Simon pads, chest and drawer, monitor, coin stack.
 */

import type { EyePreset } from "@/types/rebot";

import { REBOT_SPOT } from "./world";

export type TourAct = "hop" | "nod" | "wave" | "squash";

export interface TourStop {
  /** Where REBOT stands, in desk units. */
  at: readonly [number, number];
  /** What it turns to while it reacts; `null` turns to the viewer. */
  look: readonly [number, number] | null;
  eyes: EyePreset;
  act: TourAct | null;
  /** Seconds it stays before walking on. */
  hold: number;
}

export interface TourReaction {
  eyes: EyePreset;
  act: TourAct | null;
}

/** REBOT's heading when it faces the camera (the iso view looks down -x, -z). */
export const FACING_VIEWER = Math.PI / 4;

const HOME = [REBOT_SPOT.x, REBOT_SPOT.y] as const;
const PADS = [10.9, 7.2] as const;

export const HERO_TOUR: readonly TourStop[] = [
  { at: HOME, look: null, eyes: "happy", act: null, hold: 2.2 },
  { at: PADS, look: [7.8, 7.9], eyes: "excited", act: "hop", hold: 2.4 }, // Simon pads
  { at: PADS, look: [11.1, 9.1], eyes: "happy", act: "wave", hold: 2.2 }, // the coins
  { at: HOME, look: null, eyes: "wink", act: "nod", hold: 2.2 },
  { at: [6.9, 5.4], look: [4.9, 5.6], eyes: "focused", act: "nod", hold: 2.6 }, // tomato timer
  { at: HOME, look: null, eyes: "happy", act: null, hold: 1.2 },
  { at: [11.0, 3.0], look: [13.0, 0.7], eyes: "thinking", act: null, hold: 2.6 }, // the Study monitor
  { at: HOME, look: null, eyes: "happy", act: "wave", hold: 2.6 },
];

/** Desk units per second. */
const SPEED = 1.5;
/** Radians per second REBOT turns at. */
const TURN = 5;
/** How far REBOT turns from the viewer to an object: enough to read, the face stays in view. */
const LOOK_SHARE = 0.6;
/** And never more than this (radians), even for things behind it. */
const MAX_LOOK = 0.9;
const STEPS_PER_UNIT = 2.2;
const BOB = 0.12;

/** The heading that points from `from` to `to` (desk x, y map to three x, z). */
export function headingTo(from: readonly [number, number], to: readonly [number, number]): number {
  return Math.atan2(to[0] - from[0], to[1] - from[1]);
}

/** Shortest signed difference `b - a`, in (-PI, PI]. */
export function angleDelta(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d <= -Math.PI) d += Math.PI * 2;
  return d;
}

function turnToward(current: number, target: number, maxStep: number): number {
  const d = angleDelta(current, target);
  return Math.abs(d) <= maxStep ? target : current + Math.sign(d) * maxStep;
}

export class RebotTour {
  x: number;
  y: number;
  heading = FACING_VIEWER;
  /** Height of the walking bob, in desk units. */
  lift = 0;
  walking = false;
  private leg = 0;
  private held = 0;
  private stride = 0;
  private arrived = false;

  constructor(private readonly stops: readonly TourStop[] = HERO_TOUR) {
    [this.x, this.y] = stops[0].at;
  }

  /** The stop REBOT is at or walking to. */
  get stop(): TourStop {
    return this.stops[this.leg];
  }

  /** Advance by `dt` seconds. Returns the reaction to play, if one starts now. */
  step(dt: number): TourReaction | null {
    const stop = this.stops[this.leg];
    const dx = stop.at[0] - this.x;
    const dy = stop.at[1] - this.y;
    const dist = Math.hypot(dx, dy);

    if (!this.arrived) {
      if (dist > 1e-3) {
        this.walking = true;
        const move = Math.min(SPEED * dt, dist);
        this.x += (dx / dist) * move;
        this.y += (dy / dist) * move;
        this.heading = turnToward(this.heading, Math.atan2(dx, dy), TURN * dt);
        this.stride += move * STEPS_PER_UNIT * Math.PI;
        this.lift = Math.abs(Math.sin(this.stride)) * BOB;
        return null;
      }
      this.walking = false;
      this.lift = 0;
      this.arrived = true;
      this.held = 0;
      return { eyes: stop.eyes, act: stop.act };
    }

    const facing = stop.look
      ? FACING_VIEWER +
        Math.max(-MAX_LOOK, Math.min(MAX_LOOK, angleDelta(FACING_VIEWER, headingTo(stop.at, stop.look)) * LOOK_SHARE))
      : FACING_VIEWER;
    this.heading = turnToward(this.heading, facing, TURN * dt);
    this.held += dt;
    if (this.held >= stop.hold) {
      this.leg = (this.leg + 1) % this.stops.length;
      this.arrived = false;
    }
    return null;
  }
}

/** Little reactions REBOT plays in place, by scene, while the page sits there. */
export const SCENE_REACTIONS: Partial<Record<string, readonly TourReaction[]>> = {
  memory: [
    { eyes: "thinking", act: null },
    { eyes: "curious", act: "nod" },
    { eyes: "happy", act: "nod" },
  ],
  wardrobe: [
    { eyes: "happy", act: "hop" },
    { eyes: "wink", act: null },
    { eyes: "excited", act: "squash" },
  ],
};
