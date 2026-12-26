/**
 * Focus Awareness: every check-in timing rule in one place (#61).
 *
 * The thresholds mirror the backend defaults (`GET /v1/focus/awareness/settings`,
 * docs/API_CONTRACTS.md §11.4). When Focus Cam turns on, the app loads the
 * saved values from the backend and keeps a copy in localStorage, so a later
 * visit without the backend still uses them. Anything missing or out of range
 * falls back to the default.
 *
 * Thresholds are deliberately conservative: REBOT would rather miss a sleepy
 * moment than check in on a student who is fine (docs/FOCUS_AWARENESS_PRIVACY.md).
 */

import type { AwarenessThresholds } from "@/types/rebot";

/** Backend defaults (§11.4). */
export const DEFAULT_AWARENESS_THRESHOLDS: Readonly<AwarenessThresholds> = {
  // Focus Cam: 1 minute each for drowsy / eyes closed, phone, head turned and away from the desk.
  drowsy_threshold_sec: 60,
  phone_threshold_sec: 60,
  head_turned_threshold_sec: 60,
  away_threshold_sec: 60,
  // Screen Watch: about 3 minutes on a distracting or unknown site, or away from REBOT's tab.
  site_threshold_sec: 180,
  // Yawning: 3 yawns within 10 minutes.
  yawn_count_threshold: 3,
  yawn_window_sec: 600,
  // "Mostly present": the signal is on for at least 80% of its window.
  window_presence_ratio: 0.8,
  // At least 5 minutes from one check-in to the next (5 to 15), counted from when REBOT asked:
  // a student still on the phone after an unanswered check-in is asked again 5 minutes later.
  signal_cooldown_sec: 300,
  // "Studying" / "I'm fine": that kind of check-in stays quiet 25 minutes (20 to 30).
  studying_silence_sec: 1500,
};

/** The ranges the backend accepts (`AwarenessThresholds` in backend/app/schemas/activities.py). */
export const AWARENESS_THRESHOLD_RANGES: Readonly<Record<keyof AwarenessThresholds, readonly [number, number]>> = {
  drowsy_threshold_sec: [60, 120],
  phone_threshold_sec: [60, 180],
  head_turned_threshold_sec: [60, 180],
  away_threshold_sec: [60, 180],
  site_threshold_sec: [60, 180],
  yawn_count_threshold: [2, 6],
  yawn_window_sec: [300, 900],
  window_presence_ratio: [0.6, 1],
  signal_cooldown_sec: [300, 900],
  studying_silence_sec: [1200, 1800],
};

/**
 * What REBOT can check in about, most important first: if several hold at the
 * same moment, only the first one is asked about.
 */
export const CHECK_IN_PRIORITY = ["drowsy", "phone", "site", "head_turned", "away"] as const;
export type CheckInFamily = (typeof CHECK_IN_PRIORITY)[number];

/** Timing that is not a backend setting. */
export const AWARENESS_TIMING = {
  /** "That's not right": that kind of check-in stays quiet this many cooldowns (24 minutes by default). */
  falseAlarmCooldownMultiplier: 2,
  /** A check-in nobody answers closes by itself after this long. */
  checkInExpirySec: 300,
  /** After an away / head-turned check-in, the student counts as back once present this long. */
  returnPresenceSec: 5,
  /** How often the engine looks at the signals. */
  evaluateEveryMs: 1000,
  /** Camera analysis rate: 2.5 frames a second (2 to 3 FPS), never video rate. */
  cameraFrameIntervalMs: 400,
  /** REBOT's check-in line from the backend; slower than this, she uses her offline line. */
  checkInRequestTimeoutMs: 8000,
  /** Screen Watch: a site check-in this soon after a break ends counts as drifting (20 minutes). */
  driftAfterBreakSec: 1200,
  /**
   * Head down with eyes that look closed is how reading on paper looks, so it doesn't count as
   * sleepy at first. Kept up this long without a break, it is more likely dozing off over the
   * desk, and from then on it counts (so a slumped nap is asked about after about 3 minutes).
   */
  paperStudyGraceSec: 120,
  /**
   * The face tracker often loses a face whose eyes are closed (a nodding head, a tilted angle).
   * For this long after it does, the student still counts as eyes-closed, so flickering between
   * "eyes closed" and "no face" doesn't split a nap between two timers that then never fill.
   */
  faceLossCarrySec: 10,
} as const;

/** Where the last thresholds from the backend are kept for offline visits. */
export const AWARENESS_THRESHOLDS_STORAGE_KEY = "rebot:awareness-thresholds:v2";

/**
 * Thresholds from untrusted input (the backend, localStorage): each value
 * that is a number within its range is kept, anything else uses the default.
 */
export function sanitizeThresholds(raw: unknown): AwarenessThresholds {
  const result: AwarenessThresholds = { ...DEFAULT_AWARENESS_THRESHOLDS };
  if (raw === null || typeof raw !== "object") return result;
  const source = raw as Record<string, unknown>;
  for (const key of Object.keys(AWARENESS_THRESHOLD_RANGES) as (keyof AwarenessThresholds)[]) {
    const value = source[key];
    const [min, max] = AWARENESS_THRESHOLD_RANGES[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= min && value <= max) result[key] = value;
  }
  return result;
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null; // Storage can be blocked (privacy settings): defaults then.
  }
}

/** The thresholds saved on an earlier visit, or the defaults. Never throws. */
export function readCachedThresholds(storage: StorageLike | null = defaultStorage()): AwarenessThresholds {
  try {
    const text = storage?.getItem(AWARENESS_THRESHOLDS_STORAGE_KEY);
    return sanitizeThresholds(text ? JSON.parse(text) : null);
  } catch {
    return sanitizeThresholds(null);
  }
}

/** Keep the backend's thresholds for the next offline visit. Never throws. */
export function cacheThresholds(
  thresholds: AwarenessThresholds,
  storage: StorageLike | null = defaultStorage(),
): void {
  try {
    storage?.setItem(AWARENESS_THRESHOLDS_STORAGE_KEY, JSON.stringify(sanitizeThresholds(thresholds)));
  } catch {
    // Full or blocked storage: the defaults still work.
  }
}

/** The engine's view of the thresholds, in seconds per kind of check-in. */
export interface CheckInEngineConfig {
  windowSec: Record<CheckInFamily, number>;
  presenceRatio: number;
  yawnCount: number;
  yawnWindowSec: number;
  cooldownSec: number;
  silenceSec: number;
  falseAlarmSilenceSec: number;
  expirySec: number;
  returnPresenceSec: number;
  paperStudyGraceSec: number;
  faceLossCarrySec: number;
}

export function engineConfigFor(thresholds: AwarenessThresholds = DEFAULT_AWARENESS_THRESHOLDS): CheckInEngineConfig {
  const t = sanitizeThresholds(thresholds);
  return {
    windowSec: {
      drowsy: t.drowsy_threshold_sec,
      phone: t.phone_threshold_sec,
      site: t.site_threshold_sec,
      head_turned: t.head_turned_threshold_sec,
      away: t.away_threshold_sec,
    },
    presenceRatio: t.window_presence_ratio,
    yawnCount: t.yawn_count_threshold,
    yawnWindowSec: t.yawn_window_sec,
    cooldownSec: t.signal_cooldown_sec,
    silenceSec: t.studying_silence_sec,
    falseAlarmSilenceSec: t.signal_cooldown_sec * AWARENESS_TIMING.falseAlarmCooldownMultiplier,
    expirySec: AWARENESS_TIMING.checkInExpirySec,
    returnPresenceSec: AWARENESS_TIMING.returnPresenceSec,
    paperStudyGraceSec: AWARENESS_TIMING.paperStudyGraceSec,
    faceLossCarrySec: AWARENESS_TIMING.faceLossCarrySec,
  };
}
