/**
 * Coarse time of day from the student's own clock.
 *
 * The backend can infer this itself, but it uses the server's timezone (UTC in
 * Docker), so a 9 pm study session could be greeted with "good morning".
 * The buckets match the backend's `_infer_time_of_day` exactly.
 */

export const TIMES_OF_DAY = ["morning", "afternoon", "evening", "night"] as const;
export type TimeOfDay = (typeof TIMES_OF_DAY)[number];

export function timeOfDayFor(date: Date = new Date()): TimeOfDay {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 21) return "evening";
  return "night";
}
