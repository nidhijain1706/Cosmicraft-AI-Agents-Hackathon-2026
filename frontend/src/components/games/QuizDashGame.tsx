"use client";

/**
 * Quick Quiz Dash: 8 fast multiple-choice questions, 10 seconds each.
 *
 * Starts on the topic that matches the student's remembered subject. Fresh
 * questions come from `POST /v1/games/quiz/generate` when the backend offers
 * it; if that is missing, slow, offline or malformed, the round comes from
 * the offline bank (`quizBank.ts`), so the game always works.
 *
 * Keys 1–4 answer. Right answers in a row build a streak multiplier (×2 from
 * 3, ×3 from 6); a wrong answer or running out of time shows a one-line
 * explanation. The countdown stops while the Games page is hidden. Tones are
 * mute-aware. A finished round is saved with `useGameResultSaver`.
 */

import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent } from "react";

import type { GameComponentProps } from "@/components/games/types";
import { useRebotSession } from "@/components/RebotSession";
import { generateQuizQuestions } from "@/lib/api";
import { coinLine, useGameResultSaver, type SaveGameOutcome } from "@/lib/gameResults";
import {
  QUIZ_ROUND_SIZE,
  QUIZ_SECONDS,
  QUIZ_TOPICS,
  QUIZ_TOPIC_LABELS,
  bankRound,
  pointsFor,
  streakMultiplier,
  topicForSubject,
  validQuizQuestions,
  type QuizTopic,
} from "@/lib/quizBank";
import { QUIZ_CORRECT_BEHAVIOR, QUIZ_DONE_BEHAVIOR, QUIZ_WRONG_BEHAVIOR } from "@/lib/sampleBehaviors";
import { soundSynth } from "@/lib/soundSynth";
import type { QuizQuestion } from "@/types/rebot";

export const QUIZ_DASH_GAME_TYPE = "quiz_dash";
/** Give up on generated questions after this long and use the bank. */
export const QUIZ_GENERATE_TIMEOUT_MS = 4000;
/** A right answer shows for this long before the next question. */
export const QUIZ_CORRECT_PAUSE_MS = 900;
/** Most questions a generated round may have. */
const MAX_ROUND = 10;

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";
const BUTTON =
  "rounded-full px-5 py-2.5 text-[16.5px] font-medium transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-50";
const SECONDARY = `${BUTTON} bg-white text-tb-ink shadow-[inset_0_0_0_2px_var(--tb-cloud-floor)] hover:bg-tb-cloud ${FOCUS_RING}`;

const now = () => Date.now();

type Phase = "setup" | "loading" | "question" | "feedback" | "done";

interface Answer {
  /** The picked option, or null when time ran out. */
  choice: number | null;
  correct: boolean;
}

/** REBOT's closing line for a round. */
export function quizDoneMessage(correct: number, total: number): string {
  if (total > 0 && correct === total) return "A perfect round! You're a quiz star.";
  if (correct * 2 >= total) return `Great job! ${correct} of ${total} right.`;
  return `Good effort! ${correct} of ${total} right, and every round makes you sharper.`;
}

export function QuizDashGame({
  blockedReason,
  paused,
  onActiveChange,
  onBack,
  onBubble,
  onMove,
  subject = null,
  storageKey,
  random = Math.random,
}: GameComponentProps) {
  const { sessionId, playBehavior } = useRebotSession();
  const saveGame = useGameResultSaver();
  const titleId = useId();
  const blockedId = useId();
  const questionId = useId();

  const suggested = topicForSubject(subject);
  const [topic, setTopic] = useState<QuizTopic>(suggested);
  const [phase, setPhase] = useState<Phase>("setup");
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [source, setSource] = useState<"bank" | "server">("bank");
  const [index, setIndex] = useState(0);
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [bestStreak, setBestStreak] = useState(0);
  const [correctCount, setCorrectCount] = useState(0);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [remainingMs, setRemainingMs] = useState(QUIZ_SECONDS * 1000);
  const [outcome, setOutcome] = useState<SaveGameOutcome | null>(null);

  /** Bumped per round, so a late fetch or save from an old round is ignored. */
  const roundRef = useRef(0);
  /** The question index already answered (a tap and the timeout can't both count). */
  const answeredRef = useRef(-1);
  const remainingRef = useRef(QUIZ_SECONDS * 1000);
  const fetchRef = useRef<AbortController | null>(null);
  const fetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const firstOptionRef = useRef<HTMLButtonElement>(null);
  const againRef = useRef<HTMLButtonElement>(null);

  const active = phase === "loading" || phase === "question" || phase === "feedback";
  const startBlocked = Boolean(blockedReason) && !active;
  const question = questions[index] ?? null;

  const reportActive = useEffectEvent((value: boolean) => onActiveChange(value));
  useEffect(() => {
    reportActive(active);
  }, [active]);

  // A pending question fetch (and its time limit) never outlives the game.
  useEffect(
    () => () => {
      fetchRef.current?.abort();
      if (fetchTimerRef.current !== null) clearTimeout(fetchTimerRef.current);
    },
    [],
  );

  const say = useEffectEvent((text: string) => onBubble(text));
  useEffect(() => {
    if (phase !== "setup") return;
    if (blockedReason) say("Let's finish your focus sprint first, then we can play!");
    else if (subject?.trim() && suggested !== "general")
      say(`You're studying ${subject.trim()}, so I picked ${QUIZ_TOPIC_LABELS[suggested]}. Ready?`);
    else say("Pick a topic and I'll quiz you. Ten seconds a question!");
  }, [phase, blockedReason, subject, suggested]);

  // The countdown: runs while a question is up and the page is showing.
  const timeUp = useEffectEvent(() => submit(null));
  useEffect(() => {
    if (phase !== "question" || paused) return;
    let last = now();
    const tick = setInterval(() => {
      const t = now();
      remainingRef.current = Math.max(0, remainingRef.current - (t - last));
      last = t;
      setRemainingMs(remainingRef.current);
      if (remainingRef.current <= 0) timeUp();
    }, 100);
    return () => clearInterval(tick);
  }, [phase, paused, index]);

  // After a right answer, the next question comes on its own.
  const advance = useEffectEvent(() => next());
  useEffect(() => {
    if (phase !== "feedback" || !answer?.correct || paused) return;
    const timer = setTimeout(() => advance(), QUIZ_CORRECT_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [phase, answer, paused]);

  // Keyboard users land on the answers, then on Next, then on Play again
  // (which also scrolls the end card into view).
  useEffect(() => {
    if (phase === "question") firstOptionRef.current?.focus({ preventScroll: true });
    if (phase === "feedback") nextRef.current?.focus({ preventScroll: true });
    if (phase === "done") againRef.current?.focus();
  }, [phase, index]);

  function showQuestion(at: number) {
    answeredRef.current = -1;
    remainingRef.current = QUIZ_SECONDS * 1000;
    setRemainingMs(remainingRef.current);
    setAnswer(null);
    setIndex(at);
    setPhase("question");
  }

  async function start() {
    if (startBlocked) return;
    const round = ++roundRef.current;
    setPhase("loading");
    setScore(0);
    setStreak(0);
    setBestStreak(0);
    setCorrectCount(0);
    setOutcome(null);
    onMove("nod");
    onBubble("Shuffling the questions…");

    let picked: QuizQuestion[] = [];
    let from: "bank" | "server" = "bank";
    fetchRef.current?.abort();
    const controller = new AbortController();
    fetchRef.current = controller;
    if (fetchTimerRef.current !== null) clearTimeout(fetchTimerRef.current);
    const timeout = setTimeout(() => controller.abort(), QUIZ_GENERATE_TIMEOUT_MS);
    fetchTimerRef.current = timeout;
    try {
      const response = await generateQuizQuestions(
        { session_id: sessionId, topic: QUIZ_TOPIC_LABELS[topic], count: QUIZ_ROUND_SIZE, difficulty: "mixed" },
        controller.signal,
      );
      const valid = validQuizQuestions(response?.questions);
      if (valid.length >= QUIZ_ROUND_SIZE) {
        picked = valid.slice(0, MAX_ROUND);
        from = "server";
      }
    } catch {
      // Not built yet (404), offline, slow or malformed: the bank has it covered.
    } finally {
      clearTimeout(timeout);
      if (fetchTimerRef.current === timeout) fetchTimerRef.current = null;
      if (fetchRef.current === controller) fetchRef.current = null;
    }
    if (roundRef.current !== round) return;
    if (!picked.length) picked = bankRound(topic, QUIZ_ROUND_SIZE, random);

    setQuestions(picked);
    setSource(from);
    onBubble(`Question 1 of ${picked.length}. You've got this!`);
    showQuestion(0);
  }

  function submit(choice: number | null) {
    if (phase !== "question" || !question || answeredRef.current === index) return;
    answeredRef.current = index;
    const correct = choice === question.correct_index;
    setAnswer({ choice, correct });
    setPhase("feedback");
    const right = question.options[question.correct_index];

    if (correct) {
      const run = streak + 1;
      setStreak(run);
      setBestStreak((best) => Math.max(best, run));
      setCorrectCount((n) => n + 1);
      setScore((s) => s + pointsFor(run));
      soundSynth.playTone(880, 120);
      playBehavior(QUIZ_CORRECT_BEHAVIOR);
      onMove("hop");
      onBubble(
        streakMultiplier(run) > 1 ? `${run} in a row! Points ×${streakMultiplier(run)}!` : "That's right!",
      );
    } else {
      setStreak(0);
      soundSynth.playTone(220, 220);
      playBehavior(QUIZ_WRONG_BEHAVIOR);
      onBubble(choice === null ? `Time's up! It was ${right}.` : `Good try! It was ${right}.`);
    }
  }

  function next() {
    if (phase !== "feedback") return;
    if (index + 1 < questions.length) {
      onBubble(`Question ${index + 2} of ${questions.length}.`);
      showQuestion(index + 1);
    } else {
      void finish();
    }
  }

  async function finish() {
    setPhase("done");
    const total = questions.length;
    const message = quizDoneMessage(correctCount, total);
    playBehavior(QUIZ_DONE_BEHAVIOR);
    onMove("wave");
    onBubble(message);
    const round = roundRef.current;
    const saved = await saveGame(storageKey, {
      game_type: QUIZ_DASH_GAME_TYPE,
      won: correctCount * 2 >= total,
      score,
      rounds: total,
      metadata: { correct: correctCount, total, best_streak: bestStreak, topic, source },
    });
    if (roundRef.current === round) setOutcome(saved);
  }

  function pickAnotherTopic() {
    roundRef.current += 1;
    setPhase("setup");
  }

  /** Keys 1–4 pick an answer. */
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (phase !== "question" || !question) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
    if (!/^[1-9]$/.test(event.key)) return;
    const choice = Number(event.key) - 1;
    if (choice >= question.options.length) return;
    event.preventDefault();
    submit(choice);
  }

  const secondsLeft = Math.ceil(remainingMs / 1000);
  const fraction = Math.max(0, Math.min(1, remainingMs / (QUIZ_SECONDS * 1000)));

  return (
    <section
      aria-labelledby={titleId}
      data-testid="quiz-dash"
      data-phase={phase}
      data-source={source}
      onKeyDown={onKeyDown}
      className="flex flex-col gap-5"
    >
      <div>
        <h2 id={titleId} className="font-display text-[28px] leading-tight tracking-[-0.02em] text-tb-ink">
          Quick Quiz Dash
        </h2>
        <p className="text-[16.5px] text-tb-muted">Answer fast! Right answers in a row multiply your points.</p>
      </div>

      {phase === "setup" && (
        <div className="flex flex-col gap-4">
          <div role="radiogroup" aria-label="Quiz topic" className="flex flex-wrap gap-2">
            {QUIZ_TOPICS.map((id) => {
              const selected = topic === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setTopic(id)}
                  data-testid={`quiz-topic-${id}`}
                  className={`${BUTTON} ${
                    selected ? "bg-tb-cobalt text-white" : "bg-white text-tb-ink shadow-[inset_0_0_0_2px_var(--tb-cloud-floor)] hover:bg-tb-cloud"
                  } ${FOCUS_RING}`}
                >
                  {QUIZ_TOPIC_LABELS[id]}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void start()}
              aria-disabled={startBlocked || undefined}
              aria-describedby={startBlocked ? blockedId : undefined}
              data-testid="quiz-start"
              className={`${BUTTON} bg-tb-ink text-white hover:bg-tb-ink/90 ${FOCUS_RING}`}
            >
              Start quiz
            </button>
            {startBlocked && (
              <span id={blockedId} className="text-[13px] text-tb-muted">
                {blockedReason}
              </span>
            )}
          </div>
          <p className="text-[13px] text-tb-muted">Tip: press keys 1 to 4 to answer.</p>
        </div>
      )}

      {phase === "loading" && (
        <p data-testid="quiz-loading" className="text-[16px] text-tb-muted">
          Getting your questions ready…
        </p>
      )}

      {(phase === "question" || phase === "feedback") && question && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[15px] text-tb-ink">
            <span data-testid="quiz-progress">
              Question {index + 1} of {questions.length}
            </span>
            <span data-testid="quiz-score">
              Score: <strong>{score}</strong>
              {streak >= 3 && <span className="ml-2 rounded-full bg-tb-sunflower px-2 py-0.5 text-[13px]">×{streakMultiplier(streak)}</span>}
            </span>
          </div>

          <div
            role="progressbar"
            aria-label="Time left"
            aria-valuemin={0}
            aria-valuemax={QUIZ_SECONDS}
            aria-valuenow={secondsLeft}
            aria-valuetext={`${secondsLeft} seconds left`}
            data-testid="quiz-timer"
            className="h-3 w-full overflow-hidden rounded-full bg-tb-cloud"
          >
            <div
              className={`h-full rounded-full ${fraction > 0.3 ? "bg-tb-mint" : "bg-tb-tomato"}`}
              style={{ width: `${fraction * 100}%` }}
            />
          </div>

          <p id={questionId} data-testid="quiz-question" className="font-display text-[22px] leading-snug text-tb-ink">
            {question.prompt}
          </p>

          <div role="group" aria-labelledby={questionId} className="grid gap-2.5 sm:grid-cols-2">
            {question.options.map((option, i) => {
              const done = phase === "feedback";
              const isRight = i === question.correct_index;
              const picked = answer?.choice === i;
              const tone = !done
                ? "bg-white shadow-[inset_0_0_0_2px_var(--tb-cloud-floor)] hover:bg-tb-cloud"
                : isRight
                  ? "bg-tb-mint text-tb-ink"
                  : picked
                    ? "bg-tb-tomato text-tb-ink"
                    : "bg-white opacity-60 shadow-[inset_0_0_0_2px_var(--tb-cloud-floor)]";
              return (
                <button
                  key={`${question.id}-${i}`}
                  ref={i === 0 ? firstOptionRef : undefined}
                  type="button"
                  onClick={() => submit(i)}
                  aria-disabled={done || undefined}
                  data-testid={`quiz-option-${i}`}
                  data-correct={done && isRight ? true : undefined}
                  className={`flex items-center gap-3 rounded-[18px] px-4 py-3 text-left text-[16.5px] text-tb-ink transition-colors aria-disabled:cursor-default ${tone} ${FOCUS_RING}`}
                >
                  <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-tb-cloud text-[13px] font-medium">
                    {i + 1}
                  </span>
                  {option}
                </button>
              );
            })}
          </div>

          {phase === "feedback" && answer && !answer.correct && (
            <div className="flex flex-col gap-3 rounded-[20px] bg-tb-cobalt-tint p-4">
              <p data-testid="quiz-explanation" className="text-[15.5px] text-tb-ink">
                {answer.choice === null ? "Time's up! " : ""}
                The answer is <strong>{question.options[question.correct_index]}</strong>.
                {question.explanation ? ` ${question.explanation}` : ""}
              </p>
              <button ref={nextRef} type="button" onClick={next} data-testid="quiz-next" className={`${BUTTON} self-start bg-tb-ink text-white hover:bg-tb-ink/90 ${FOCUS_RING}`}>
                {index + 1 < questions.length ? "Next question" : "See my score"}
              </button>
            </div>
          )}
        </div>
      )}

      {phase === "done" && (
        <div data-testid="quiz-end" className="flex flex-col gap-3 rounded-[24px] bg-tb-sunflower-tint p-5">
          <p className="font-display text-[22px] leading-tight text-tb-ink">{quizDoneMessage(correctCount, questions.length)}</p>
          <p className="text-[16px] text-tb-ink">
            <span data-testid="quiz-final-score">{score} points</span> · {correctCount} of {questions.length} right · best streak{" "}
            {bestStreak}
          </p>
          <p data-testid="quiz-saved" className="text-[14px] text-tb-muted">
            {coinLine(outcome)}
          </p>
          <div className="flex flex-wrap gap-2">
            <button ref={againRef} type="button" onClick={() => void start()} aria-disabled={startBlocked || undefined} data-testid="quiz-again" className={`${BUTTON} bg-tb-ink text-white hover:bg-tb-ink/90 ${FOCUS_RING}`}>
              Play again
            </button>
            <button type="button" onClick={pickAnotherTopic} data-testid="quiz-topics" className={SECONDARY}>
              Pick another topic
            </button>
            <button type="button" onClick={onBack} data-testid="quiz-back" className={SECONDARY}>
              Back to games
            </button>
          </div>
        </div>
      )}

      <p role="status" className="sr-only" data-testid="quiz-status">
        {phase === "feedback" && answer && question
          ? answer.correct
            ? "Correct!"
            : `${answer.choice === null ? "Time's up." : "Not quite."} The answer is ${question.options[question.correct_index]}.`
          : ""}
      </p>
    </section>
  );
}
