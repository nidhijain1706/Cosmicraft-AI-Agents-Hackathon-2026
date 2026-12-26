import type { FocusRewardSummary, StreakStatusResponse } from "@/types/rebot";

/** A `GET /v1/streaks` response; a 6-day streak with 42 of 60 minutes today by default. */
export function streakStatus(overrides: Partial<StreakStatusResponse> = {}): StreakStatusResponse {
  return {
    session_id: "student_default",
    coins: 140,
    current_streak: 6,
    longest_streak: 6,
    streak_broken: false,
    last_goal_date: "2026-12-19",
    today_date: "2026-12-20",
    today_minutes: 42,
    daily_goal_minutes: 60,
    coins_per_25_minutes: 20,
    freezes_available: 0,
    rest_day_available_this_week: true,
    last_rest_date: null,
    claimed_milestones: [3],
    next_milestone: { days: 7, bonus_coins: 120, days_remaining: 1 },
    status_note: "18 minutes more and today counts!",
    ...overrides,
  };
}

/** A `reward_summary` for an ordinary 25-minute sprint (no goal, milestone or comeback). */
export function rewardSummary(overrides: Partial<FocusRewardSummary> = {}): FocusRewardSummary {
  return {
    coins_earned: 20,
    total_coins: 20,
    minutes_added: 25,
    today_minutes: 25,
    daily_goal_minutes: 60,
    daily_goal_just_completed: false,
    streak: 0,
    longest_streak: 0,
    milestone_reached: null,
    milestone_bonus_coins: 0,
    freeze_earned: 0,
    freezes_available: 0,
    comeback_bonus: 0,
    next_milestone: { days: 3, bonus_coins: 50, days_remaining: 3 },
    reaction: null,
    ...overrides,
  };
}
