import { describe, expect, it } from "vitest";

import {
  QUIZ_BANK,
  QUIZ_ROUND_SIZE,
  QUIZ_TOPICS,
  bankRound,
  pointsFor,
  streakMultiplier,
  topicForSubject,
  validQuizQuestions,
} from "@/lib/quizBank";

describe("quiz bank", () => {
  it("has 30+ well-formed questions, at least a round's worth per topic", () => {
    const all = QUIZ_TOPICS.flatMap((topic) => QUIZ_BANK[topic]);
    expect(all.length).toBeGreaterThanOrEqual(30);
    for (const topic of QUIZ_TOPICS) expect(QUIZ_BANK[topic].length).toBeGreaterThanOrEqual(QUIZ_ROUND_SIZE);
    // Every bank question passes the same check generated ones must.
    expect(validQuizQuestions(all)).toEqual(all);
    for (const q of all) {
      expect(q.options.length === 3 || q.options.length === 4).toBe(true);
      expect(new Set(q.options).size).toBe(q.options.length);
      expect(q.explanation.trim()).not.toBe("");
    }
    expect(new Set(all.map((q) => q.id)).size).toBe(all.length);
  });

  it("deals a round of different questions with the right answer still right", () => {
    const round = bankRound("math", QUIZ_ROUND_SIZE, () => 0.42);
    expect(round).toHaveLength(QUIZ_ROUND_SIZE);
    expect(new Set(round.map((q) => q.id)).size).toBe(QUIZ_ROUND_SIZE);
    for (const q of round) {
      const original = QUIZ_BANK.math.find((b) => b.id === q.id)!;
      expect(q.options[q.correct_index]).toBe(original.options[original.correct_index]);
      expect([...q.options].sort()).toEqual([...original.options].sort());
    }
  });

  it("picks the topic from the student's subject", () => {
    expect(topicForSubject("Linear Algebra")).toBe("math");
    expect(topicForSubject("maths")).toBe("math");
    expect(topicForSubject("Physics")).toBe("science");
    expect(topicForSubject("organic chemistry")).toBe("science");
    expect(topicForSubject("History")).toBe("general");
    expect(topicForSubject("")).toBe("general");
    expect(topicForSubject(null)).toBe("general");
  });

  it("keeps only usable generated questions", () => {
    const good = { id: "g1", prompt: " 2 + 2? ", options: ["3", "4", "5"], correct_index: 1, explanation: "Two and two." };
    expect(
      validQuizQuestions([
        good,
        { ...good, id: "g2", options: ["only", "two"] },
        { ...good, id: "g3", options: ["a", "b", "c", "d", "e"] },
        { ...good, id: "g4", correct_index: 3 },
        { ...good, id: "g5", correct_index: 1.5 },
        { ...good, id: "g6", prompt: "  " },
        { ...good, id: "g7", options: ["a", "", "c"] },
        null,
        "nope",
      ]),
    ).toEqual([{ ...good, prompt: "2 + 2?" }]);
    expect(validQuizQuestions(undefined)).toEqual([]);
    expect(validQuizQuestions({ questions: [] })).toEqual([]);
    // Missing id and explanation are filled in, not fatal.
    expect(validQuizQuestions([{ prompt: "Q", options: ["a", "b", "c"], correct_index: 0 }])).toEqual([
      { id: "gen-0", prompt: "Q", options: ["a", "b", "c"], correct_index: 0, explanation: "" },
    ]);
  });

  it("multiplies points for a streak: ×1, ×2 from 3 in a row, ×3 from 6", () => {
    expect([1, 2, 3, 5, 6, 9].map(streakMultiplier)).toEqual([1, 1, 2, 2, 3, 3]);
    expect([1, 2, 3, 6].map(pointsFor)).toEqual([10, 10, 20, 30]);
  });
});
