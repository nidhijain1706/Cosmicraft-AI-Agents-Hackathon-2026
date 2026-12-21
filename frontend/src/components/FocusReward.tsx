"use client";

/**
 * What a completed Focus sprint earned (`reward_summary`, docs/API_CONTRACTS.md §8.3):
 * coins with a nudge toward the next Store item, today's minutes, and, for
 * the daily goal, a streak milestone or a comeback, a celebration card.
 * Confetti is decorative and skipped for reduced motion.
 */

import { Confetti } from "@/components/Confetti";
import type { FocusRewardSummary, StoreItem } from "@/types/reva";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * A Store goal for the coins the student now has: the cheapest item they
 * don't own yet and can't afford ("You're 30 away from the Star Visor."), or,
 * if they can afford everything left, the priciest of those. `null` when the
 * catalog isn't loaded or everything is owned.
 */
export function storeGoalNudge(catalog: readonly StoreItem[], ownedItems: readonly string[], coins: number): string | null {
  const notOwned = catalog.filter((item) => !ownedItems.includes(item.id)).sort((a, b) => a.price - b.price);
  if (notOwned.length === 0) return null;
  const nextGoal = notOwned.find((item) => item.price > coins);
  if (nextGoal) return `You're ${plural(nextGoal.price - coins, "coin")} away from the ${nextGoal.name}.`;
  return `You can afford the ${notOwned[notOwned.length - 1].name} in the Store!`;
}

/** Worth a celebration: REVA plays the backend's reaction for these. */
export function isStreakEvent(reward: FocusRewardSummary): boolean {
  return Boolean(reward.milestone_reached) || reward.daily_goal_just_completed || reward.comeback_bonus > 0;
}

/** The celebration's headline, or `null` for an ordinary sprint. */
export function celebrationHeadline(reward: FocusRewardSummary): string | null {
  if (reward.milestone_reached) {
    const freeze = reward.freeze_earned > 0 ? ` + ${plural(reward.freeze_earned, "Streak Freeze")}` : "";
    return `Day ${reward.milestone_reached} milestone! +${reward.milestone_bonus_coins} bonus coins${freeze}`;
  }
  if (reward.daily_goal_just_completed) {
    return `Today's ${reward.daily_goal_minutes}-minute goal complete! Day ${reward.streak} of your streak.`;
  }
  return null;
}

/** The coins line: "+20 coins! You're 30 away from the Star Visor." */
export function coinsLine(reward: FocusRewardSummary, nudge: string | null): string {
  if (reward.coins_earned <= 0 && reward.minutes_added <= 0) {
    return "Sprints shorter than a minute don't earn coins or minutes. Try a 25m sprint!";
  }
  return [`+${plural(reward.coins_earned, "coin")}!`, nudge].filter(Boolean).join(" ");
}

export function FocusRewardCard({ reward, storeNudge }: { reward: FocusRewardSummary; storeNudge: string | null }) {
  const headline = celebrationHeadline(reward);
  const comeback = reward.comeback_bonus > 0;
  const dialogue = reward.reaction?.dialogue?.trim();
  return (
    <section
      aria-label="Sprint rewards"
      data-testid="focus-reward"
      data-celebrating={headline ? "true" : undefined}
      className={[
        "relative flex flex-col gap-1.5 overflow-hidden rounded-xl border p-3",
        headline ? "border-amber-400/60 bg-amber-400/10" : "border-slate-700 bg-slate-950/60",
      ].join(" ")}
    >
      {headline && <Confetti />}
      {headline && (
        <p className="text-sm font-semibold text-amber-100" data-testid="focus-reward-celebration">
          {headline}
        </p>
      )}
      {comeback && (
        <p className="text-sm text-sky-100" data-testid="focus-reward-comeback">
          No worries, let&apos;s start again together! +{plural(reward.comeback_bonus, "comeback coin")}.
        </p>
      )}
      <p className="text-sm text-slate-100" data-testid="focus-reward-coins">
        {coinsLine(reward, storeNudge)}
      </p>
      {reward.minutes_added > 0 && (
        <p className="text-xs text-slate-400" data-testid="focus-reward-minutes">
          +{plural(reward.minutes_added, "minute")} · {reward.today_minutes} of {reward.daily_goal_minutes} minutes today
        </p>
      )}
      {dialogue && (
        <p className="text-sm italic text-slate-300" data-testid="focus-reward-reva">
          REVA: “{dialogue}”
        </p>
      )}
    </section>
  );
}
