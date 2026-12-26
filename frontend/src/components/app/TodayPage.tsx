"use client";

/**
 * Today (Toy Box, frame d1-today): one Cobalt block with today's minutes,
 * the next sprint and the streak, a big REBOT saying "Hello <name>, Welcome
 * back!" (GET /v1/memory/welcome) and a plain "Up next" list. Clicking REBOT
 * opens Study.
 *
 * On load the bar fills with a spring, the minutes roll up from 0 and REBOT
 * hops once while its bubble pops in. At the daily goal REBOT celebrates.
 * Reduced motion: everything shows in its final state.
 */

import { useEffect, useRef, useState } from "react";

import { useRebotSession, useRebotStore, useRebotStreaks } from "@/components/RebotSession";
import {
  goalFraction,
  storeSuggestion,
  streakSentence,
  subjectLine,
  type MemoryMap,
} from "@/components/app/todayData";
import { RebotAvatar } from "@/components/rebot3d/RebotAvatar";
import { getWelcome } from "@/lib/api";
import { DAILY_GOAL_MINUTES } from "@/lib/useStreaks";
import { usePrefersReducedMotion } from "@/lib/usePrefersReducedMotion";

export interface TodayActions {
  startSprint: (topic: string) => void;
  askAbout: (topic: string) => void;
  playSimon: () => void;
  tryOn: (itemId: string) => void;
  openStudy: () => void;
}

/** Shown until the server answers, and if it can't. */
export const WELCOME_FALLBACK = "Hi there! I'm REBOT.";

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";

/** Counts from 0 up to `target` once, after mount (or jumps there). */
function useCountUp(target: number, durationMs: number, instant: boolean): number {
  const [value, setValue] = useState(0);
  const started = useRef(false);
  useEffect(() => {
    if (instant || started.current) {
      const id = requestAnimationFrame(() => setValue(target));
      return () => cancelAnimationFrame(id);
    }
    started.current = true;
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - (1 - t) ** 3;
      setValue(Math.round(target * eased));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, durationMs, instant]);
  return value;
}

export function TodayPage({
  memories,
  today,
  actions,
  onScreen = true,
}: {
  memories: MemoryMap;
  today: Date | null;
  actions: TodayActions;
  /** Whether Today is the page on screen (the workspace keeps every page mounted). */
  onScreen?: boolean;
}) {
  const { sessionId, memoryVersion, sayAloud } = useRebotSession();
  const [welcome, setWelcome] = useState<string | null>(null);
  // Asked again when memories change, so a name told to REBOT shows up here.
  useEffect(() => {
    const controller = new AbortController();
    getWelcome(sessionId, controller.signal)
      .then((response) => setWelcome(response.text.trim() || WELCOME_FALLBACK))
      .catch(() => {
        if (!controller.signal.aborted) setWelcome((current) => current ?? WELCOME_FALLBACK);
      });
    return () => controller.abort();
  }, [sessionId, memoryVersion]);

  // With Voice on, REBOT says the welcome (and nothing else) once each time the
  // student arrives in the app: on load, and on coming back from the landing
  // page, when React re-runs this page's effects. Moving between the app's own
  // pages doesn't repeat it, and neither does a name being learned later.
  const greetOnArrival = useRef(true);
  useEffect(() => {
    greetOnArrival.current = true;
  }, []);
  useEffect(() => {
    if (!welcome || !onScreen || !greetOnArrival.current) return;
    greetOnArrival.current = false;
    sayAloud(welcome);
  }, [welcome, onScreen, sayAloud]);
  const { streak } = useRebotStreaks();
  const { catalog, ownedItems, coins, status: storeStatus, wornWearables } = useRebotStore();
  const reducedMotion = usePrefersReducedMotion();

  const minutes = streak?.today_minutes ?? 0;
  const goal = streak?.daily_goal_minutes ?? DAILY_GOAL_MINUTES;
  const done = streak !== null && minutes >= goal;
  const shown = useCountUp(minutes, 900, reducedMotion);
  const [filled, setFilled] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setFilled(true));
    return () => cancelAnimationFrame(id);
  }, []);
  const fraction = filled || reducedMotion ? goalFraction(minutes, goal) : 0;

  const bubble = welcome ?? "…";

  const [hop, setHop] = useState(0);
  useEffect(() => {
    const id = setTimeout(() => setHop((h) => h + 1), 350);
    return () => clearTimeout(id);
  }, [done]);

  const subject = today ? subjectLine(memories, today) : (memories.current_subject ?? null);
  const weakTopic = memories.weak_topic ?? memories.current_subject ?? null;
  const highScore = Number.parseInt(memories.simon_high_score ?? "", 10);
  const suggestion = storeStatus === "ready" ? storeSuggestion(catalog, ownedItems, coins) : null;

  return (
    <div data-testid="today-page" className="flex flex-col gap-10">
      {/* The block lays out by its own width (a container query), not the window's: REBOT
          stands beside the text only when the block is wide enough for both. Narrower, she
          stands on top and the text runs underneath, so the two never overlap. */}
      <div data-testid="today-hero" className="@container relative mt-24 sm:mt-28 lg:mt-20">
        <div className="relative rounded-[30px] bg-tb-cobalt px-6 pt-48 pb-6 text-white @3xl:px-12 @3xl:pt-11 @3xl:pb-11">
          <div data-testid="today-hero-text" className="@3xl:max-w-[58%] @5xl:max-w-[52%]">
            {/* Where the card is too narrow for the bubble beside REBOT (most Windows
                laptops at 125-150% scaling), REBOT's welcome sits at the top of the card. */}
            <p
              key={bubble}
              role="status"
              data-testid="today-bubble-inline"
              className="relative mb-6 inline-block max-w-full rounded-[20px] rounded-bl-md bg-white px-4 py-2.5 text-[16px] leading-snug origin-bottom-left text-tb-ink motion-safe:animate-[today-pop-inline_260ms_cubic-bezier(.34,1.56,.64,1)_350ms_both] @5xl:hidden"
            >
              {bubble}
            </p>
            {subject && <p className="text-[17px] font-medium sm:text-[19px]">{subject}</p>}
            <p
              data-testid="today-minutes"
              className="mt-4 font-display text-[60px] leading-[0.95] font-light tracking-[-0.045em] whitespace-nowrap tabular-nums [font-variation-settings:'opsz'_96] @3xl:text-[88px] @5xl:text-[104px] @6xl:text-[120px]"
            >
              <span>{shown}</span>
              <span className="text-[#b9c7ff]">
                {" "}
                of {goal} min
              </span>
            </p>
            <div
              role="progressbar"
              aria-label="Minutes today"
              aria-valuemin={0}
              aria-valuemax={goal}
              aria-valuenow={minutes}
              className="mt-8 h-4 overflow-hidden rounded-full bg-tb-cobalt-floor"
            >
              <div
                className="h-full rounded-full bg-tb-sunflower transition-[width] duration-[900ms] ease-[cubic-bezier(.34,1.4,.64,1)] motion-reduce:transition-none"
                style={{ width: `${fraction * 100}%` }}
              />
            </div>
            <div className="mt-8 flex flex-col gap-5 @xl:flex-row @xl:flex-wrap @xl:items-center @xl:gap-x-10">
              <button
                type="button"
                data-testid="today-start-sprint"
                onClick={() => actions.startSprint(weakTopic ?? "")}
                className="rounded-full bg-white px-9 py-4 text-[17px] font-semibold whitespace-nowrap text-tb-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:text-[19px]"
              >
                Start a 25-minute sprint
              </button>
              {streak && (
                <p data-testid="today-streak" className="max-w-[24rem] text-[16.5px] leading-snug @max-xl:hidden @xl:min-w-[13rem] @xl:flex-1">
                  {streakSentence(streak)}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* REBOT stands on the block's top edge, head above it. */}
        <div
          data-testid="today-rebot-stage"
          className="pointer-events-none absolute -top-24 right-[4%] h-[300px] w-[60%] sm:-top-28 lg:-top-24 @3xl:right-[3%] @3xl:h-[520px] @3xl:w-[32%] @5xl:right-[14%] @5xl:h-[600px] @5xl:lg:h-[540px]"
        >
          <RebotAvatar
            eyes={done ? "excited" : "happy"}
            paint="#ffc83d"
            wearables={wornWearables}
            hop={hop}
            shadow={false}
            testId="today-rebot"
            className="absolute inset-0"
          />
          {/* Clicking REBOT opens Study. Only REBOT's body takes the click: the
              rest of this box is see-through and must not cover the block's
              own buttons. */}
          <button
            type="button"
            onClick={actions.openStudy}
            aria-label="Study with REBOT"
            title="Study with REBOT"
            data-testid="today-rebot-open-study"
            className={`pointer-events-auto absolute inset-x-[14%] top-[9%] bottom-[11%] cursor-pointer rounded-[40px] ${FOCUS_RING}`}
          />
          <p
            key={bubble}
            role="status"
            data-testid="today-bubble"
            className="pointer-events-auto absolute top-[30%] left-[84%] w-60 -translate-x-6 rounded-[24px] bg-white px-5 py-4 text-[16.5px] leading-snug text-tb-ink motion-safe:animate-[today-pop_260ms_cubic-bezier(.34,1.56,.64,1)_350ms_both] @max-5xl:hidden"
          >
            <span className="line-clamp-4">{bubble}</span>
          </p>
        </div>
      </div>

      <section aria-labelledby="up-next-title">
        <h2 id="up-next-title" className="text-[17px] font-medium text-tb-muted">
          Up next
        </h2>
        <ul className="mt-2 divide-y divide-tb-cloud-floor">
          <UpNextRow
            dot="bg-tb-sunflower"
            label={weakTopic ? `${weakTopic} practice` : "Pick a topic and focus"}
            meta="25-minute sprint"
            verb="Start"
            testId="today-next-sprint"
            onClick={() => actions.startSprint(weakTopic ?? "")}
          />
          {weakTopic && (
            <UpNextRow
              dot="bg-tb-cobalt"
              label={`Ask REBOT about ${weakTopic}`}
              meta="Study Mode"
              verb="Ask"
              testId="today-next-ask"
              onClick={() => actions.askAbout(weakTopic)}
            />
          )}
          <UpNextRow
            dot="bg-tb-tomato"
            label={Number.isFinite(highScore) && highScore > 0 ? `Simon Says break, beat your ${highScore}` : "Simon Says break"}
            meta="5 min"
            verb="Play"
            testId="today-next-simon"
            onClick={actions.playSimon}
          />
          {suggestion && (
            <UpNextRow
              dot="bg-tb-mint"
              label={`${suggestion.item.name} is ${suggestion.item.price} coins`}
              meta={
                suggestion.affordable
                  ? `You have ${coins}`
                  : `${suggestion.item.price - coins} coins to go`
              }
              verb="Try on"
              testId="today-next-store"
              onClick={() => actions.tryOn(suggestion.item.id)}
            />
          )}
        </ul>
      </section>
    </div>
  );
}

function UpNextRow({
  dot,
  label,
  meta,
  verb,
  testId,
  onClick,
}: {
  dot: string;
  label: string;
  meta: string;
  verb: string;
  testId: string;
  onClick: () => void;
}) {
  return (
    <li className="flex items-center gap-4 py-5 sm:gap-6">
      <span aria-hidden className={`size-3 shrink-0 rounded-full ${dot}`} />
      <span className="min-w-0 flex-1 truncate text-[17px] sm:text-[19px]">{label}</span>
      <span className="text-[15px] text-tb-muted max-sm:hidden">{meta}</span>
      <button
        type="button"
        data-testid={testId}
        onClick={onClick}
        aria-label={`${verb}: ${label}`}
        className={`min-w-16 rounded-full px-3 py-1.5 text-right text-[17px] font-semibold ${FOCUS_RING}`}
      >
        {verb}
      </button>
    </li>
  );
}
