/**
 * Pure helpers for the Today page: everything is derived from data the app
 * already loads (memories, streak status, Store catalog and wallet).
 */

import type { MemoryFact, StoreItem, StreakStatusResponse } from "@/types/rebot";

export type MemoryMap = Partial<Record<string, string>>;

/** Memory facts by key (the newest wins when a key repeats). */
export function memoryMap(memories: readonly MemoryFact[] | null | undefined): MemoryMap {
  const map: MemoryMap = {};
  const sorted = [...(memories ?? [])].sort((a, b) => a.updated_at.localeCompare(b.updated_at));
  for (const fact of sorted) {
    const value = fact.value.trim();
    if (value) map[fact.key] = value;
  }
  return map;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "Monday, 21 December". */
export function longDate(date: Date): string {
  return `${WEEKDAYS[date.getDay()]}, ${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

/**
 * "exam on Friday" for an ISO date within the next week, "exam on 9 January"
 * further out, "exam today", or the stored text as is ("exam next week").
 */
export function examPhrase(examDate: string | undefined, today: Date): string | null {
  if (!examDate) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(examDate);
  if (!iso) return `exam ${/^(on|in|next|this|tomorrow|today)\b/i.test(examDate) ? "" : "on "}${examDate}`;
  const exam = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const days = Math.round((exam.getTime() - start.getTime()) / 86_400_000);
  if (days < 0) return null;
  if (days === 0) return "exam today";
  if (days === 1) return "exam tomorrow";
  if (days < 7) return `exam on ${WEEKDAYS[exam.getDay()]}`;
  return `exam on ${exam.getDate()} ${MONTHS[exam.getMonth()]}`;
}

/** "Linear Algebra, exam on Friday", or whichever half is known. */
export function subjectLine(memories: MemoryMap, today: Date): string | null {
  const subject = memories.current_subject ?? null;
  const exam = examPhrase(memories.exam_date, today);
  if (subject && exam) return `${subject}, ${exam}`;
  if (subject) return subject;
  if (exam) return exam.charAt(0).toUpperCase() + exam.slice(1);
  return null;
}

/** "3-day streak. 4 more days to your 7-day badge." */
export function streakSentence(streak: StreakStatusResponse | null): string | null {
  if (!streak) return null;
  if (streak.streak_broken) return "Streak paused. Reach your daily goal to start a new one.";
  const days = streak.current_streak;
  const head = days > 0 ? `${days}-day streak.` : "No streak yet. Today can be day 1.";
  const next = streak.next_milestone;
  if (!next) return head;
  const more = next.days_remaining;
  return `${head} ${more} more ${more === 1 ? "day" : "days"} to your ${next.days}-day badge.`;
}

/** Fill fraction for the daily goal bar, in [0, 1]. */
export function goalFraction(minutes: number, goal: number): number {
  if (!(goal > 0)) return 0;
  return Math.max(0, Math.min(1, minutes / goal));
}

export interface StoreSuggestion {
  item: StoreItem;
  affordable: boolean;
}

/**
 * The Store row on Today: the cheapest item the student can afford and
 * doesn't own; failing that, the cheapest one they're saving for.
 */
export function storeSuggestion(
  catalog: readonly StoreItem[],
  owned: readonly string[],
  coins: number,
): StoreSuggestion | null {
  const candidates = catalog
    .filter((item) => !owned.includes(item.id))
    .sort((a, b) => a.price - b.price || a.name.localeCompare(b.name));
  if (candidates.length === 0) return null;
  const affordable = candidates.find((item) => item.price <= coins);
  return affordable ? { item: affordable, affordable: true } : { item: candidates[0], affordable: false };
}
