"use client";

/**
 * Today (Toy Box, frame d1-today): one Cobalt block with today's minutes,
 * the next sprint and the streak, a big REVA with the greeting, and a plain
 * "Up next" list. Built only from data the app already loads.
 *
 * On load the bar fills with a spring, the minutes roll up from 0 and REVA
 * hops once while its bubble pops in. At the daily goal REVA celebrates.
 * Reduced motion: everything shows in its final state.
 */

import { useEffect, useRef, useState } from "react";

import { GREETING_MESSAGE_ID, useRevaSession, useRevaStore, useRevaStreaks } from "@/components/RevaSession";
import {
  goalFraction,
  storeSuggestion,
  streakSentence,
  subjectLine,
  type MemoryMap,
} from "@/components/app/todayData";
import { RevaAvatar } from "@/components/reva3d/RevaAvatar";
import { DAILY_GOAL_MINUTES } from "@/lib/useStreaks";
import { usePrefersReducedMotion } from "@/lib/usePrefersReducedMotion";

export interface TodayActions {
  startSprint: (topic: string) => void;
  askAbout: (topic: string) => void;
  playSimon: () => void;
  tryOn: (itemId: string) => void;
}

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
}: {
  memories: MemoryMap;
  today: Date | null;
  actions: TodayActions;
}) {
  const { messages } = useRevaSession();
  const { streak } = useRevaStreaks();
  const { catalog, ownedItems, coins, status: storeStatus, displayedWearables } = useRevaStore();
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

  const greeting = messages.find((m) => m.id === GREETING_MESSAGE_ID);
  const bubble = done
    ? `${goal} of ${goal}. Today counts!`
    : greeting?.status === "done" && greeting.text
      ? greeting.text
      : greeting?.status === "pending"
        ? "…"
        : `${Math.max(0, goal - minutes)} to go. You've got this.`;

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
      <div className="relative mt-24 sm:mt-28 lg:mt-20">
        <div className="relative rounded-[30px] bg-tb-cobalt px-6 pt-48 pb-6 text-white sm:px-12 sm:pt-11 sm:pb-11">
          <div className="sm:max-w-[60%]">
            {subject && <p className="text-[17px] font-medium sm:text-[19px]">{subject}</p>}
            <p
              data-testid="today-minutes"
              className="mt-4 font-display text-[60px] leading-[0.95] font-light tracking-[-0.045em] whitespace-nowrap tabular-nums [font-variation-settings:'opsz'_96] sm:text-[88px] xl:text-[104px] 2xl:text-[120px]"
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
            <div className="mt-8 flex flex-col gap-5 sm:flex-row sm:items-center sm:gap-10">
              <button
                type="button"
                data-testid="today-start-sprint"
                onClick={() => actions.startSprint(weakTopic ?? "")}
                className="rounded-full bg-white px-9 py-4 text-[17px] font-semibold whitespace-nowrap text-tb-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:text-[19px]"
              >
                Start a 25-minute sprint
              </button>
              {streak && (
                <p data-testid="today-streak" className="max-w-[24rem] text-[16.5px] leading-snug max-sm:hidden">
                  {streakSentence(streak)}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* REVA stands on the block's top edge, head above it. */}
        <div className="pointer-events-none absolute -top-24 right-[4%] h-[300px] w-[60%] sm:-top-28 sm:right-[14%] sm:h-[600px] sm:w-[32%] lg:-top-24 lg:h-[540px]">
          <RevaAvatar
            eyes={done ? "excited" : "happy"}
            paint="#ffc83d"
            wearables={displayedWearables}
            hop={hop}
            shadow={false}
            testId="today-reva"
            className="absolute inset-0"
          />
          <p
            key={bubble}
            role="status"
            data-testid="today-bubble"
            className="pointer-events-auto absolute top-[30%] left-[84%] w-60 -translate-x-6 rounded-[24px] bg-white px-5 py-4 text-[16.5px] leading-snug text-tb-ink motion-safe:animate-[today-pop_260ms_cubic-bezier(.34,1.56,.64,1)_350ms_both] max-lg:hidden"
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
              label={`Ask REVA about ${weakTopic}`}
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
