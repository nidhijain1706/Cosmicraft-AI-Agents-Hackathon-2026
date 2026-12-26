/**
 * Quick Quiz Dash: the offline question bank, topic matching and scoring.
 *
 * The bank works with no backend and no model. When the optional
 * `POST /v1/games/quiz/generate` answers with valid questions, those are
 * used instead (see `validQuizQuestions`); anything malformed or missing
 * falls back to this bank.
 */

import type { QuizQuestion } from "@/types/rebot";

export const QUIZ_TOPICS = ["science", "math", "general"] as const;
export type QuizTopic = (typeof QUIZ_TOPICS)[number];

export const QUIZ_TOPIC_LABELS: Record<QuizTopic, string> = {
  science: "Science",
  math: "Maths",
  general: "General Knowledge",
};

/** Questions in one round. */
export const QUIZ_ROUND_SIZE = 8;
/** Seconds to answer each question. */
export const QUIZ_SECONDS = 10;
/** Points for a right answer, before the streak multiplier. */
export const QUIZ_POINTS = 10;

type BankQuestion = Omit<QuizQuestion, "id">;

const SCIENCE: BankQuestion[] = [
  { prompt: "Which planet is known as the Red Planet?", options: ["Venus", "Mars", "Jupiter", "Mercury"], correct_index: 1, explanation: "Iron oxide (rust) in its soil makes Mars look red." },
  { prompt: "What gas do plants take in for photosynthesis?", options: ["Oxygen", "Nitrogen", "Carbon dioxide", "Helium"], correct_index: 2, explanation: "Plants use carbon dioxide, water and sunlight to make sugar, and release oxygen." },
  { prompt: "What is the chemical symbol for water?", options: ["H2O", "CO2", "O2", "NaCl"], correct_index: 0, explanation: "Water is two hydrogen atoms bonded to one oxygen atom: H2O." },
  { prompt: "Which part of the cell holds its DNA?", options: ["Cell wall", "Ribosome", "Nucleus", "Membrane"], correct_index: 2, explanation: "In plant and animal cells, DNA is kept inside the nucleus." },
  { prompt: "What force pulls objects toward Earth?", options: ["Magnetism", "Friction", "Gravity", "Inertia"], correct_index: 2, explanation: "Gravity attracts masses toward each other; Earth's pulls everything toward its centre." },
  { prompt: "Water boils at what temperature at sea level?", options: ["90 °C", "100 °C", "120 °C", "80 °C"], correct_index: 1, explanation: "At normal sea-level pressure, pure water boils at 100 °C." },
  { prompt: "Which organ pumps blood around the body?", options: ["Lungs", "Liver", "Heart", "Kidney"], correct_index: 2, explanation: "The heart is a muscle that pumps blood through the blood vessels." },
  { prompt: "What is the closest star to Earth?", options: ["Polaris", "Sirius", "The Sun", "Alpha Centauri A"], correct_index: 2, explanation: "The Sun is a star, about 150 million km away; the next nearest is over 4 light-years away." },
  { prompt: "What do we call animals that eat only plants?", options: ["Carnivores", "Herbivores", "Omnivores", "Decomposers"], correct_index: 1, explanation: "Herbivores, like cows and rabbits, eat only plants." },
  { prompt: "Which state of matter has a fixed shape?", options: ["Solid", "Liquid", "Gas", "Plasma"], correct_index: 0, explanation: "Particles in a solid are held in place, so it keeps its shape." },
  { prompt: "What is the SI unit of force?", options: ["Joule", "Watt", "Newton", "Pascal"], correct_index: 2, explanation: "Force is measured in newtons (N), named after Isaac Newton." },
  { prompt: "Which gas makes up most of Earth's air?", options: ["Oxygen", "Nitrogen", "Carbon dioxide", "Argon"], correct_index: 1, explanation: "About 78% of the air is nitrogen; oxygen is about 21%." },
];

const MATH: BankQuestion[] = [
  { prompt: "What is 7 × 8?", options: ["54", "56", "63", "48"], correct_index: 1, explanation: "7 × 8 = 56." },
  { prompt: "What is 15% of 200?", options: ["15", "20", "30", "35"], correct_index: 2, explanation: "10% of 200 is 20 and 5% is 10, so 15% is 30." },
  { prompt: "What is the square root of 81?", options: ["8", "9", "7", "9.5"], correct_index: 1, explanation: "9 × 9 = 81." },
  { prompt: "How many degrees are in a triangle's angles, added up?", options: ["90°", "180°", "270°", "360°"], correct_index: 1, explanation: "A triangle's three angles always add up to 180°." },
  { prompt: "Solve: 3x + 5 = 20. What is x?", options: ["3", "5", "6", "15"], correct_index: 1, explanation: "Subtract 5 to get 3x = 15, then divide by 3: x = 5." },
  { prompt: "What is 1/4 as a decimal?", options: ["0.4", "0.25", "0.14", "0.75"], correct_index: 1, explanation: "1 ÷ 4 = 0.25." },
  { prompt: "Which of these is a prime number?", options: ["21", "27", "29", "33"], correct_index: 2, explanation: "29 has no factors other than 1 and itself; the others divide by 3 or 7." },
  { prompt: "What is the area of a rectangle 6 cm by 4 cm?", options: ["10 cm²", "20 cm²", "24 cm²", "48 cm²"], correct_index: 2, explanation: "Area = length × width = 6 × 4 = 24 cm²." },
  { prompt: "What is 2 to the power of 5?", options: ["10", "25", "32", "64"], correct_index: 2, explanation: "2 × 2 × 2 × 2 × 2 = 32." },
  { prompt: "What is 12 squared?", options: ["124", "144", "132", "122"], correct_index: 1, explanation: "12 × 12 = 144." },
  { prompt: "What is the perimeter of a square with sides of 5 cm?", options: ["10 cm", "20 cm", "25 cm", "15 cm"], correct_index: 1, explanation: "A square has 4 equal sides: 4 × 5 = 20 cm." },
  { prompt: "What is 0.5 + 0.75?", options: ["1.25", "1.2", "0.125", "1.5"], correct_index: 0, explanation: "0.50 + 0.75 = 1.25." },
];

const GENERAL: BankQuestion[] = [
  { prompt: "How many continents are there?", options: ["5", "6", "7", "8"], correct_index: 2, explanation: "Africa, Antarctica, Asia, Australia (Oceania), Europe, North America and South America." },
  { prompt: "What is the largest ocean on Earth?", options: ["Atlantic", "Indian", "Arctic", "Pacific"], correct_index: 3, explanation: "The Pacific is the largest and deepest ocean." },
  { prompt: "How many days are in a leap year?", options: ["364", "365", "366", "367"], correct_index: 2, explanation: "A leap year adds 29 February, making 366 days." },
  { prompt: "Which is the longest river in India?", options: ["Ganga", "Yamuna", "Godavari", "Narmada"], correct_index: 0, explanation: "The Ganga flows about 2,500 km, the longest within India." },
  { prompt: "What is the capital of Japan?", options: ["Seoul", "Beijing", "Tokyo", "Osaka"], correct_index: 2, explanation: "Tokyo is Japan's capital and largest city." },
  { prompt: "How many sides does a hexagon have?", options: ["5", "6", "7", "8"], correct_index: 1, explanation: "\"Hex\" means six: a hexagon has 6 sides." },
  { prompt: "Which is the largest planet in our solar system?", options: ["Saturn", "Earth", "Neptune", "Jupiter"], correct_index: 3, explanation: "Jupiter is so big that all the other planets could fit inside it." },
  { prompt: "What colour do you get by mixing blue and yellow paint?", options: ["Green", "Purple", "Orange", "Brown"], correct_index: 0, explanation: "Blue and yellow paint mix to green." },
  { prompt: "How many minutes are in 2 hours?", options: ["100", "120", "140", "60"], correct_index: 1, explanation: "Each hour has 60 minutes, so 2 hours is 120 minutes." },
  { prompt: "Which animal is known as the Ship of the Desert?", options: ["Horse", "Camel", "Elephant", "Donkey"], correct_index: 1, explanation: "Camels can travel far across deserts with little water." },
  { prompt: "What is the national animal of India?", options: ["Lion", "Elephant", "Tiger", "Peacock"], correct_index: 2, explanation: "The Bengal tiger is India's national animal; the peacock is the national bird." },
  { prompt: "Which language has the most native speakers?", options: ["English", "Hindi", "Spanish", "Mandarin Chinese"], correct_index: 3, explanation: "Mandarin Chinese has the most native speakers, nearly a billion." },
];

const BANK: Record<QuizTopic, BankQuestion[]> = { science: SCIENCE, math: MATH, general: GENERAL };

/** Every bank question with a stable id (`science-0`, ...). */
export const QUIZ_BANK: Record<QuizTopic, QuizQuestion[]> = Object.fromEntries(
  QUIZ_TOPICS.map((topic) => [topic, BANK[topic].map((q, i) => ({ ...q, id: `${topic}-${i}` }))]),
) as Record<QuizTopic, QuizQuestion[]>;

/** Words in a subject that point at each bank topic. */
const TOPIC_WORDS: Array<[QuizTopic, RegExp]> = [
  [
    "math",
    /\b(math|maths|mathematics|algebra|geometry|calculus|arithmetic|trigonometry|statistics|fractions?|equations?|numbers?)\b/i,
  ],
  [
    "science",
    /\b(science|physics|chemistry|biology|bio|chem|astronomy|space|cells?|plants?|photosynthesis|atoms?|forces?|electricity|evs)\b/i,
  ],
];

/** The bank topic for the student's remembered subject (General Knowledge if nothing matches). */
export function topicForSubject(subject: string | null | undefined): QuizTopic {
  const text = (subject ?? "").trim();
  if (!text) return "general";
  for (const [topic, words] of TOPIC_WORDS) if (words.test(text)) return topic;
  return "general";
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A round from the bank: `count` different questions in a random order, each with its answers shuffled. */
export function bankRound(topic: QuizTopic, count = QUIZ_ROUND_SIZE, random: () => number = Math.random): QuizQuestion[] {
  return shuffled(QUIZ_BANK[topic], random)
    .slice(0, Math.min(count, QUIZ_BANK[topic].length))
    .map((q) => {
      const order = shuffled(
        q.options.map((_, i) => i),
        random,
      );
      return { ...q, options: order.map((i) => q.options[i]), correct_index: order.indexOf(q.correct_index) };
    });
}

/**
 * The usable questions from a generate response: 3–4 non-empty answers,
 * a correct index inside them, a prompt. Anything else is dropped.
 */
export function validQuizQuestions(raw: unknown): QuizQuestion[] {
  if (!Array.isArray(raw)) return [];
  const out: QuizQuestion[] = [];
  raw.forEach((item: unknown, i) => {
    if (!item || typeof item !== "object") return;
    const q = item as Partial<QuizQuestion>;
    const prompt = typeof q.prompt === "string" ? q.prompt.trim() : "";
    const options = Array.isArray(q.options) ? q.options : [];
    const okOptions =
      options.length >= 3 && options.length <= 4 && options.every((o) => typeof o === "string" && o.trim().length > 0);
    const index = q.correct_index;
    if (!prompt || !okOptions || typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= options.length) {
      return;
    }
    out.push({
      id: typeof q.id === "string" && q.id ? q.id : `gen-${i}`,
      prompt,
      options: options.map((o) => (o as string).trim()),
      correct_index: index,
      explanation: typeof q.explanation === "string" ? q.explanation.trim() : "",
    });
  });
  return out;
}

/** The streak multiplier: ×1 for the first 2 in a row, ×2 from 3, ×3 from 6. */
export function streakMultiplier(streak: number): number {
  if (streak >= 6) return 3;
  if (streak >= 3) return 2;
  return 1;
}

/** Points for a right answer that makes the streak `streak` long. */
export function pointsFor(streak: number): number {
  return QUIZ_POINTS * streakMultiplier(streak);
}
