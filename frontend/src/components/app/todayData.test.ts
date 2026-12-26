import { describe, expect, it } from "vitest";

import {
  examPhrase,
  goalFraction,
  longDate,
  memoryMap,
  storeSuggestion,
  streakSentence,
  subjectLine,
} from "@/components/app/todayData";
import { CATALOG_ITEMS } from "@/test/store";
import { streakStatus } from "@/test/streaks";
import type { MemoryFact } from "@/types/rebot";

const fact = (key: string, value: string, updated_at = "2026-12-20T10:00:00Z"): MemoryFact => ({
  id: `m_${key}_${updated_at}`,
  session_id: "student_default",
  category: "subject",
  key,
  value,
  confidence: 1,
  updated_at,
});

// Monday 21 December 2026.
const MONDAY = new Date(2026, 11, 21, 9, 0);

describe("Today data", () => {
  it("formats the date like the design", () => {
    expect(longDate(MONDAY)).toBe("Monday, 21 December");
  });

  it("keeps the newest value per memory key", () => {
    const map = memoryMap([
      fact("weak_topic", "Matrices", "2026-12-19T10:00:00Z"),
      fact("weak_topic", "Eigenvalues", "2026-12-20T10:00:00Z"),
      fact("name", "  "),
    ]);
    expect(map.weak_topic).toBe("Eigenvalues");
    expect(map.name).toBeUndefined();
  });

  it("phrases the exam date relative to today", () => {
    expect(examPhrase("2026-12-25", MONDAY)).toBe("exam on Friday");
    expect(examPhrase("2026-12-21", MONDAY)).toBe("exam today");
    expect(examPhrase("2026-12-22", MONDAY)).toBe("exam tomorrow");
    expect(examPhrase("2027-01-09", MONDAY)).toBe("exam on 9 January");
    expect(examPhrase("2026-12-01", MONDAY)).toBeNull();
    expect(examPhrase("Friday", MONDAY)).toBe("exam on Friday");
    expect(examPhrase("next week", MONDAY)).toBe("exam next week");
    expect(examPhrase(undefined, MONDAY)).toBeNull();
  });

  it("builds the subject line from whatever is known", () => {
    expect(subjectLine({ current_subject: "Linear Algebra", exam_date: "2026-12-25" }, MONDAY)).toBe(
      "Linear Algebra, exam on Friday",
    );
    expect(subjectLine({ current_subject: "Linear Algebra" }, MONDAY)).toBe("Linear Algebra");
    expect(subjectLine({ exam_date: "2026-12-25" }, MONDAY)).toBe("Exam on Friday");
    expect(subjectLine({}, MONDAY)).toBeNull();
  });

  it("says how far the next badge is", () => {
    expect(streakSentence(streakStatus({ current_streak: 3, next_milestone: { days: 7, bonus_coins: 120, days_remaining: 4 } }))).toBe(
      "3-day streak. 4 more days to your 7-day badge.",
    );
    expect(streakSentence(streakStatus({ current_streak: 6, next_milestone: { days: 7, bonus_coins: 120, days_remaining: 1 } }))).toBe(
      "6-day streak. 1 more day to your 7-day badge.",
    );
    expect(streakSentence(streakStatus({ streak_broken: true, current_streak: 0 }))).toContain("Streak paused");
    expect(streakSentence(streakStatus({ current_streak: 100, next_milestone: null }))).toBe("100-day streak.");
    expect(streakSentence(null)).toBeNull();
  });

  it("clamps the goal bar", () => {
    expect(goalFraction(38, 60)).toBeCloseTo(38 / 60);
    expect(goalFraction(90, 60)).toBe(1);
    expect(goalFraction(5, 0)).toBe(0);
  });

  it("suggests the cheapest affordable item, else the next one to save for", () => {
    expect(storeSuggestion(CATALOG_ITEMS, [], 745)).toMatchObject({ item: { price: 40 }, affordable: true });
    expect(storeSuggestion(CATALOG_ITEMS, ["face_focus_glasses"], 745)).toMatchObject({ item: { price: 50 } });
    expect(storeSuggestion(CATALOG_ITEMS, [], 10)).toMatchObject({ item: { price: 40 }, affordable: false });
    expect(storeSuggestion(CATALOG_ITEMS, CATALOG_ITEMS.map((i) => i.id), 10)).toBeNull();
  });
});
