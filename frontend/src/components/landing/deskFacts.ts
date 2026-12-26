/**
 * What the landing page's desk prints: the student's own facts from
 * `GET /v1/desk` (name, subject, exam, weak spot, likes, Simon score, streak,
 * coins), never a made-up example. Until they load, or when REBOT doesn't know
 * something yet, the desk shows a neutral line instead ("Tell REBOT").
 *
 * Shared by the SVG stills (`IsoDesk`) and the 3D desk (`deskTextures`), so
 * both always print the same thing.
 */

import type { DeskResponse } from "@/types/rebot";

export interface DeskFacts {
  name: string;
  subject: string;
  exam: string;
  weakTopic: string;
  likes: string;
  simonHighScore: string;
  /** Days in the streak, for the calendar's dots (at most 7 are filled). */
  streakDays: number;
  /** "3 days". */
  streakLabel: string;
  /** "25 of 60 min today". */
  todayLine: string;
  coins: string;
  /** What the check-in note asks about: "Did you finish <topic>?". */
  checkInTopic: string;
}

export const DESK_PLACEHOLDERS: Readonly<DeskFacts> = {
  name: "You",
  subject: "Tell REBOT",
  exam: "Not set yet",
  weakTopic: "None yet",
  likes: "Tell REBOT",
  simonHighScore: "0",
  streakDays: 0,
  streakLabel: "0 days",
  todayLine: "60 min a day keeps it",
  coins: "0",
  checkInTopic: "today's goal",
};

const count = (n: unknown): number => (typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
const fact = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text || null;
};

/** The desk's text for a `GET /v1/desk` response, or the placeholders without one. */
export function deskFactsFrom(desk: DeskResponse | null | undefined): DeskFacts {
  if (!desk) return { ...DESK_PLACEHOLDERS };
  const days = count(desk.current_streak);
  const goal = count(desk.daily_goal_minutes) || 60;
  const subject = fact(desk.subject);
  const weakTopic = fact(desk.weak_topic);
  return {
    name: fact(desk.name) ?? DESK_PLACEHOLDERS.name,
    subject: subject ?? DESK_PLACEHOLDERS.subject,
    exam: fact(desk.exam) ?? DESK_PLACEHOLDERS.exam,
    weakTopic: weakTopic ?? DESK_PLACEHOLDERS.weakTopic,
    likes: fact(desk.likes) ?? DESK_PLACEHOLDERS.likes,
    simonHighScore: String(count(desk.simon_high_score)),
    streakDays: days,
    streakLabel: `${days} ${days === 1 ? "day" : "days"}`,
    todayLine: `${count(desk.today_minutes)} of ${goal} min today`,
    coins: String(count(desk.coins)),
    checkInTopic: weakTopic ?? subject ?? DESK_PLACEHOLDERS.checkInTopic,
  };
}

/** Rough width of a character of the display font, as a share of the font size. */
const CHAR_WIDTH = 0.56;

/**
 * Fit `text` into `maxWidth` desk units at font size `size`: shrink it (down
 * to `minScale` of the size), then cut it with an ellipsis if it still runs over.
 */
export function fitText(text: string, maxWidth: number, size: number, minScale = 0.6): { text: string; size: number } {
  const widthAt = (s: number, n = text.length) => n * s * CHAR_WIDTH;
  if (widthAt(size) <= maxWidth) return { text, size };
  const smallest = size * minScale;
  const fitted = maxWidth / (text.length * CHAR_WIDTH);
  if (fitted >= smallest) return { text, size: fitted };
  const chars = Math.max(1, Math.floor(maxWidth / (smallest * CHAR_WIDTH)) - 1);
  return { text: `${text.slice(0, chars).trimEnd()}…`, size: smallest };
}

/** The notebook's facts as runs on its top (5 x 3.2 units, from its top-left corner). */
export interface NotebookRun {
  text: string;
  x: number;
  y: number;
  size: number;
  weight?: number;
  muted?: boolean;
}

const LEFT_COLUMN = { x: 0.35, width: 2.2 };
const RIGHT_COLUMN = { x: 2.8, width: 2.05 };

export function notebookRuns(facts: DeskFacts): NotebookRun[] {
  const value = (text: string, column: typeof LEFT_COLUMN, y: number, size: number): NotebookRun => ({
    ...fitText(text, column.width, size),
    x: column.x,
    y,
    weight: 600,
  });
  const label = (text: string, column: typeof LEFT_COLUMN, y: number): NotebookRun => ({ text, x: column.x, y, size: 0.22, muted: true });
  return [
    value(facts.name, LEFT_COLUMN, 0.75, 0.5),
    label("Studying", LEFT_COLUMN, 1.35),
    value(facts.subject, LEFT_COLUMN, 1.75, 0.3),
    label("Exam", LEFT_COLUMN, 2.3),
    value(facts.exam, LEFT_COLUMN, 2.7, 0.3),
    label("Weak spot", RIGHT_COLUMN, 0.75),
    value(facts.weakTopic, RIGHT_COLUMN, 1.48, 0.38),
    label("Simon high score", RIGHT_COLUMN, 2.0),
    value(facts.simonHighScore, RIGHT_COLUMN, 2.35, 0.3),
    label("Likes", RIGHT_COLUMN, 2.7),
    value(facts.likes, RIGHT_COLUMN, 3.05, 0.3),
  ];
}

/** The check-in note's question, split over its two lines (1.8 units wide). */
export function checkInQuestion(facts: DeskFacts): { line: string; topic: { text: string; size: number } } {
  return { line: "Did you finish", topic: fitText(`${facts.checkInTopic}?`, 1.8, 0.26) };
}

/** One sentence for screen readers, per scene. */
export function sceneDescription(scene: "hero" | "memory" | "focus" | "wardrobe", facts: DeskFacts): string {
  switch (scene) {
    case "hero":
      return "REBOT on an isometric study desk with a notebook, a tomato timer, Simon Says pads, a streak calendar, a monitor and a drawer chest";
    case "memory":
      return `Close-up of REBOT's notebook: ${facts.name}, studying ${facts.subject}, exam ${facts.exam}, weak spot ${facts.weakTopic}, Simon high score ${facts.simonHighScore}, likes ${facts.likes}`;
    case "focus":
      return `The tomato timer, the streak calendar on ${facts.streakLabel} and the four Simon Says pads, with a note asking: did you finish ${facts.checkInTopic}?`;
    case "wardrobe":
      return `REBOT in a Cozy Beanie and glasses beside the open wardrobe drawer full of coins: ${facts.coins} coins to spend`;
  }
}
