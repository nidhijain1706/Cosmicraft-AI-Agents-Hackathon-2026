import { describe, expect, it } from "vitest";

import {
  AWARENESS_THRESHOLD_RANGES,
  AWARENESS_THRESHOLDS_STORAGE_KEY,
  AWARENESS_TIMING,
  CHECK_IN_PRIORITY,
  DEFAULT_AWARENESS_THRESHOLDS,
  cacheThresholds,
  engineConfigFor,
  readCachedThresholds,
  sanitizeThresholds,
} from "@/lib/awarenessConfig";

function memory() {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  };
}

describe("awarenessConfig", () => {
  it("asks after 1 minute for Focus Cam, 3 for Screen Watch, at least 5 minutes apart (as the backend)", () => {
    expect(DEFAULT_AWARENESS_THRESHOLDS).toEqual({
      drowsy_threshold_sec: 60,
      phone_threshold_sec: 60,
      head_turned_threshold_sec: 60,
      away_threshold_sec: 60,
      site_threshold_sec: 180,
      yawn_count_threshold: 3,
      yawn_window_sec: 600,
      window_presence_ratio: 0.8,
      signal_cooldown_sec: 300,
      studying_silence_sec: 1500,
    });
    expect(AWARENESS_THRESHOLD_RANGES.signal_cooldown_sec).toEqual([300, 900]);
    expect(CHECK_IN_PRIORITY).toEqual(["drowsy", "phone", "site", "head_turned", "away"]);
    // 2 to 3 frames a second.
    expect(1000 / AWARENESS_TIMING.cameraFrameIntervalMs).toBeGreaterThanOrEqual(2);
    expect(1000 / AWARENESS_TIMING.cameraFrameIntervalMs).toBeLessThanOrEqual(3);
  });

  it("keeps in-range values from the backend and replaces anything else with the default", () => {
    const result = sanitizeThresholds({
      drowsy_threshold_sec: 60,
      phone_threshold_sec: 5, // below the 60 s minimum
      window_presence_ratio: "0.9", // not a number
      studying_silence_sec: Number.NaN,
      signal_cooldown_sec: 900,
      picture: "data:image/png;base64,AAAA", // unknown keys are dropped
    });
    expect(result).toEqual({
      ...DEFAULT_AWARENESS_THRESHOLDS,
      drowsy_threshold_sec: 60,
      signal_cooldown_sec: 900,
    });
    expect(result).not.toHaveProperty("picture");
    expect(sanitizeThresholds(null)).toEqual(DEFAULT_AWARENESS_THRESHOLDS);
  });

  it("remembers the backend's thresholds for an offline visit, and survives broken storage", () => {
    const storage = memory();
    expect(readCachedThresholds(storage)).toEqual(DEFAULT_AWARENESS_THRESHOLDS);
    cacheThresholds({ ...DEFAULT_AWARENESS_THRESHOLDS, away_threshold_sec: 120 }, storage);
    expect(readCachedThresholds(storage).away_threshold_sec).toBe(120);

    storage.store.set(AWARENESS_THRESHOLDS_STORAGE_KEY, "{not json");
    expect(readCachedThresholds(storage)).toEqual(DEFAULT_AWARENESS_THRESHOLDS);
    const throwing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readCachedThresholds(throwing)).toEqual(DEFAULT_AWARENESS_THRESHOLDS);
    expect(() => cacheThresholds(DEFAULT_AWARENESS_THRESHOLDS, throwing)).not.toThrow();
    expect(readCachedThresholds(null)).toEqual(DEFAULT_AWARENESS_THRESHOLDS);
  });

  it("doesn't bring back a copy cached under the old timings (a new storage key)", () => {
    const storage = memory();
    storage.store.set("rebot:awareness-thresholds", JSON.stringify({ phone_threshold_sec: 180, signal_cooldown_sec: 720 }));
    expect(readCachedThresholds(storage)).toEqual(DEFAULT_AWARENESS_THRESHOLDS);
    expect(AWARENESS_THRESHOLDS_STORAGE_KEY).not.toBe("rebot:awareness-thresholds");
  });

  it("turns thresholds into the engine's windows and quiet times", () => {
    expect(engineConfigFor()).toEqual({
      windowSec: { drowsy: 60, phone: 60, site: 180, head_turned: 60, away: 60 },
      presenceRatio: 0.8,
      yawnCount: 3,
      yawnWindowSec: 600,
      cooldownSec: 300,
      silenceSec: 1500,
      falseAlarmSilenceSec: 600,
      expirySec: 300,
      returnPresenceSec: 5,
      paperStudyGraceSec: 120,
      faceLossCarrySec: 10,
    });
  });
});
