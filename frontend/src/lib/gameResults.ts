/**
 * Saving finished mini-games.
 *
 * Every game keeps its best result on this device (localStorage), so the
 * Games page shows a best score even offline, then reports the game to
 * `POST /v1/games/result`, which keeps the server high score, updates REBOT's
 * memories and credits game coins (5 a game, at most 25 a day).
 *
 * Simon Says still reports to its own `POST /v1/games/simon/result`; the
 * Games page reads its best from `GET /v1/games/high-scores` like the others.
 */

import { useCallback } from "react";

import { useRebotSession, useRebotStore } from "@/components/RebotSession";
import { recordGameResult } from "@/lib/api";
import { localDay } from "@/lib/useStreaks";
import type { GameHighScore, GameMetadataValue, GameResultResponse } from "@/types/rebot";

/** A game's best result: the highest score, plus the best of each metric (lowest moves/time, highest streak). */
export interface GameBest {
  high_score: number;
  best_metric: Record<string, GameMetadataValue> | null;
}

/** One finished game, as a game component reports it. */
export interface FinishedGame {
  game_type: string;
  won: boolean;
  score: number;
  rounds: number;
  metadata?: Record<string, GameMetadataValue>;
}

/** Metrics where lower is better; every other numeric metric is higher-is-better. */
const LOWER_IS_BETTER = new Set(["moves", "elapsed_sec"]);
/** Metrics that only count when the game was won (a half-finished board's moves mean nothing). */
const WIN_ONLY = new Set(["moves", "elapsed_sec"]);

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Combine two bests (local and server, or old and new): highest score, best of each metric. */
export function mergeBest(a: GameBest | null, b: GameBest | null): GameBest | null {
  if (!a) return b;
  if (!b) return a;
  const metric: Record<string, GameMetadataValue> = { ...(a.best_metric ?? {}) };
  for (const [key, value] of Object.entries(b.best_metric ?? {})) {
    const current = metric[key];
    if (!isNumber(value)) continue;
    if (!isNumber(current)) metric[key] = value;
    else metric[key] = LOWER_IS_BETTER.has(key) ? Math.min(current, value) : Math.max(current, value);
  }
  return {
    high_score: Math.max(a.high_score, b.high_score),
    best_metric: Object.keys(metric).length ? metric : null,
  };
}

/** The best a single finished game sets. */
export function bestOf(game: FinishedGame): GameBest {
  const metric: Record<string, GameMetadataValue> = {};
  for (const [key, value] of Object.entries(game.metadata ?? {})) {
    if (!isNumber(value)) continue;
    if (WIN_ONLY.has(key) && !game.won) continue;
    metric[key] = value;
  }
  return { high_score: game.score, best_metric: Object.keys(metric).length ? metric : null };
}

/** The server's line for a game, as a `GameBest`. */
export function bestFromServer(entry: GameHighScore | undefined): GameBest | null {
  return entry ? { high_score: entry.high_score, best_metric: entry.best_metric } : null;
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null; // Storage can be blocked (privacy settings).
  }
}

/** The best saved on this device under `storageKey`, or null (nothing saved, or unreadable). */
export function readLocalBest(storageKey: string): GameBest | null {
  try {
    const raw = storage()?.getItem(storageKey);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const { high_score, best_metric } = parsed as Partial<GameBest>;
    if (!isNumber(high_score) || high_score < 0) return null;
    const metric =
      best_metric && typeof best_metric === "object"
        ? Object.fromEntries(Object.entries(best_metric).filter(([, v]) => isNumber(v)))
        : {};
    return { high_score, best_metric: Object.keys(metric).length ? metric : null };
  } catch {
    return null;
  }
}

/** Fold one finished game into the device best. Returns the new best. */
export function saveLocalBest(storageKey: string, game: FinishedGame): GameBest {
  const best = mergeBest(readLocalBest(storageKey), bestOf(game)) as GameBest;
  try {
    storage()?.setItem(storageKey, JSON.stringify(best));
  } catch {
    // Full or blocked storage: the best still shows until the page reloads.
  }
  return best;
}

export type SaveGameOutcome =
  | { saved: true; response: GameResultResponse; localBest: GameBest }
  | { saved: false; localBest: GameBest };

/**
 * Save a finished game: device best first (never lost), then the backend,
 * which credits game coins. On success the coin balance and REBOT's memories
 * refresh. Never throws: offline, `saved` is false and the device best stands.
 */
export function useGameResultSaver(): (storageKey: string, game: FinishedGame) => Promise<SaveGameOutcome> {
  const { sessionId, notifyMemoryChanged } = useRebotSession();
  const { refreshStoreState } = useRebotStore();
  return useCallback(
    async (storageKey, game) => {
      const localBest = saveLocalBest(storageKey, game);
      try {
        const response = await recordGameResult({
          session_id: sessionId,
          game_type: game.game_type,
          won: game.won,
          score: game.score,
          rounds: game.rounds,
          metadata: game.metadata ?? null,
          ...localDay(),
        });
        notifyMemoryChanged();
        if (response.coins_earned > 0) void refreshStoreState();
        return { saved: true, response, localBest };
      } catch {
        return { saved: false, localBest };
      }
    },
    [notifyMemoryChanged, refreshStoreState, sessionId],
  );
}

/** "+5 coins" / "Daily game coins reached" line for an end screen. */
export function coinLine(outcome: SaveGameOutcome | null): string {
  if (!outcome) return "Saving…";
  if (!outcome.saved) return "REBOT couldn't reach the server. Your best is saved on this device.";
  const { coins_earned } = outcome.response;
  if (coins_earned > 0) return `+${coins_earned} coins for playing!`;
  return "Saved! You've earned today's game coins already.";
}
