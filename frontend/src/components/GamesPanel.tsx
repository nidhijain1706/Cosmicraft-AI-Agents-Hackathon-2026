"use client";

/**
 * The Games page: a card for every game in the registry (`gamesRegistry`),
 * and the open game with a big live REBOT beside it.
 *
 * Each card shows the game's icon, name, one line and best score (the
 * server's `GET /v1/games/high-scores`, merged with the best kept on this
 * device so it shows offline too) and a Play button. A game opens on this
 * page with "Back to games"; when REBOT suggested it (a focus break, the Today
 * card) there's also "Back to studying".
 *
 * REBOT shows the session's robot (games play reactions on it), coaches in a
 * speech bubble, and nods, hops and waves as the game asks. A focus sprint
 * and a game can't run at the same time (`activityLock`). While the page is
 * hidden, the open game is told to pause its timers.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { GAME_BLOCKED_BY_FOCUS, useActivityLock } from "@/components/activityLock";
import type { RebotGameMove } from "@/components/games/types";
import { RebotAvatar } from "@/components/rebot3d/RebotAvatar";
import { useRebotRobot, useRebotSession, useRebotStore } from "@/components/RebotSession";
import { getGameHighScores } from "@/lib/api";
import { bestFromServer, mergeBest, readLocalBest, type GameBest } from "@/lib/gameResults";
import { GAMES_REGISTRY, findGame } from "@/lib/gamesRegistry";
import type { GameHighScore } from "@/types/rebot";

export { gameBubble } from "@/components/games/SimonSaysEntry";

/** Where "Back to studying" goes: the page that suggested the game. */
export type GameReturnTo = "focus" | "chat";

/** Open a game from elsewhere in the app. A new `nonce` opens it again. */
export interface GameLaunch {
  gameId: string;
  returnTo: GameReturnTo | null;
  nonce: number;
}

export interface GamesPanelProps {
  /** False while the Games page is hidden: the open game pauses its timers. */
  shown?: boolean;
  /** The student's remembered subject (Quick Quiz Dash starts on it). */
  subject?: string | null;
  /** Open this game (Play Simon Says from a focus break or the Today card). */
  launch?: GameLaunch | null;
  /** "Back to studying": go back to the page that suggested the game. */
  onReturn?: (to: GameReturnTo) => void;
}

const GRID_BUBBLE = "Pick a game! I'll play along with you.";
const BLOCKED_BUBBLE = "Let's finish your focus sprint first, then we can play!";

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";
const BUTTON = "rounded-full px-5 py-2.5 text-[16.5px] font-medium transition-colors";

export function GamesPanel({ shown = true, subject = null, launch = null, onReturn }: GamesPanelProps = {}) {
  const { focusActive, setGameActive } = useActivityLock();
  const { pose, speaking } = useRebotRobot();
  const { wornWearables } = useRebotStore();
  const { sessionId, memoryVersion } = useRebotSession();

  const [openId, setOpenId] = useState<string | null>(null);
  const [returnTo, setReturnTo] = useState<GameReturnTo | null>(null);
  const [gameBubbleText, setGameBubbleText] = useState("");
  const [moves, setMoves] = useState({ hop: 0, wave: 0, nod: 0 });
  const [serverBests, setServerBests] = useState<Record<string, GameHighScore>>({});
  const [localBests, setLocalBests] = useState<Record<string, GameBest | null>>({});

  // A launch from another page opens its game straight away (during render,
  // so the game is on screen by the time that page hands focus over).
  const [seenLaunch, setSeenLaunch] = useState<number | null>(null);
  if (launch && launch.nonce !== seenLaunch) {
    setSeenLaunch(launch.nonce);
    if (findGame(launch.gameId)) {
      setOpenId(launch.gameId);
      setReturnTo(launch.returnTo);
      setGameBubbleText("");
    }
  }

  const open = findGame(openId);
  const cardsRef = useRef<HTMLUListElement>(null);
  const lastOpened = useRef<string | null>(null);

  // A game that closes (or is swapped for another) can't keep the lock.
  useEffect(() => () => setGameActive(false), [openId, setGameActive]);

  // Best scores: the server's, refreshed after every saved game.
  useEffect(() => {
    const controller = new AbortController();
    getGameHighScores(sessionId, controller.signal)
      .then((response) => setServerBests(response?.scores ?? {}))
      .catch(() => {
        // Offline: the device bests still show.
      });
    return () => controller.abort();
  }, [sessionId, memoryVersion]);

  // Device bests: read after mount and whenever the grid comes back.
  useEffect(() => {
    if (openId !== null) return;
    // localStorage is only readable in the browser, after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLocalBests(Object.fromEntries(GAMES_REGISTRY.map((game) => [game.id, readLocalBest(game.storageKey)])));
  }, [openId]);

  // Back on the grid, focus returns to the card of the game just closed.
  useEffect(() => {
    if (openId) {
      lastOpened.current = openId;
      return;
    }
    const id = lastOpened.current;
    if (!id) return;
    lastOpened.current = null;
    cardsRef.current?.querySelector<HTMLButtonElement>(`[data-testid="games-play-${id}"]`)?.focus();
  }, [openId]);

  const onMove = useCallback((move: RebotGameMove) => setMoves((m) => ({ ...m, [move]: m[move] + 1 })), []);

  function openGame(id: string) {
    setGameBubbleText("");
    setReturnTo(null);
    setOpenId(id);
  }

  const backToGames = useCallback(() => {
    setOpenId(null);
    setReturnTo(null);
  }, []);

  function backToStudying() {
    if (!returnTo) return;
    const to = returnTo;
    lastOpened.current = null;
    setOpenId(null);
    setReturnTo(null);
    onReturn?.(to);
  }

  const bubble = open ? gameBubbleText || "…" : focusActive ? BLOCKED_BUBBLE : GRID_BUBBLE;
  const Game = open?.component;

  return (
    <div
      data-testid="games-panel"
      data-open={openId ?? undefined}
      className={`grid gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(300px,420px)] xl:gap-10 ${
        // Picking a game, on wide screens: the list fills the page's height beside REBOT.
        open ? "items-start" : "items-start xl:min-h-[calc(100dvh-13rem)] xl:items-stretch"
      }`}
    >
      {/* On phones REBOT comes first, so it's on screen while you play. */}
      <div className="flex flex-col gap-4 max-xl:order-2 xl:min-h-0">
        {open && Game ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={backToGames}
                data-testid="games-back"
                className={`${BUTTON} inline-flex items-center gap-1.5 bg-white text-tb-ink shadow-[inset_0_0_0_2px_var(--tb-cloud-floor)] hover:bg-tb-cloud ${FOCUS_RING}`}
              >
                <span aria-hidden="true">←</span> Back to games
              </button>
              {returnTo && (
                <button
                  type="button"
                  onClick={backToStudying}
                  data-testid="games-back-to-study"
                  className={`${BUTTON} bg-tb-ink text-white hover:bg-tb-ink/90 ${FOCUS_RING}`}
                >
                  Back to studying
                </button>
              )}
            </div>
            <div className="flex flex-col *:flex-1">
              <Game
                key={open.id}
                blockedReason={focusActive ? GAME_BLOCKED_BY_FOCUS : null}
                paused={!shown}
                onActiveChange={setGameActive}
                onBack={backToGames}
                onBubble={setGameBubbleText}
                onMove={onMove}
                subject={subject}
                storageKey={open.storageKey}
              />
            </div>
          </>
        ) : (
          <section aria-labelledby="games-grid-title" data-testid="games-grid" className="flex flex-col gap-5 xl:flex-1">
            <div>
              <h2 id="games-grid-title" className="font-display text-[28px] leading-tight tracking-[-0.02em] text-tb-ink">
                Pick a game
              </h2>
              <p className="text-[16.5px] text-tb-muted">Quick brain breaks to play with REBOT. Each finished game earns coins.</p>
            </div>
            {/* Wide screens: one row per game, sharing the height; narrower: cards in two columns. */}
            <ul ref={cardsRef} className="grid gap-4 sm:grid-cols-2 xl:flex-1 xl:auto-rows-fr xl:grid-cols-1">
              {GAMES_REGISTRY.map((game) => {
                const best = mergeBest(bestFromServer(serverBests[game.id]), localBests[game.id] ?? null);
                const Icon = game.icon;
                return (
                  <li
                    key={game.id}
                    data-testid={`games-card-${game.id}`}
                    className="flex flex-col gap-3 rounded-[28px] bg-white p-5 shadow-[inset_0_0_0_2px_var(--tb-cloud-floor)] xl:flex-row xl:items-center xl:gap-6 xl:px-7"
                  >
                    <div className="flex items-center gap-3 xl:w-[17rem] xl:shrink-0 xl:gap-5">
                      <span
                        aria-hidden="true"
                        className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-[18px] xl:h-24 xl:w-24 xl:rounded-[26px] ${game.tint}`}
                      >
                        <Icon className="h-10 w-10 xl:h-16 xl:w-16" />
                      </span>
                      <div className="min-w-0">
                        <h3 className="font-display text-[20px] leading-tight text-tb-ink">{game.name}</h3>
                        <p data-testid={`games-best-${game.id}`} className="text-[13.5px] text-tb-muted">
                          {best && best.high_score > 0 ? game.formatBest(best) : "No best yet"}
                        </p>
                      </div>
                    </div>
                    <p className="text-[15.5px] leading-snug text-tb-ink xl:flex-1 xl:text-[16.5px]" title={game.howToPlay}>
                      {game.description}
                    </p>
                    <button
                      type="button"
                      onClick={() => openGame(game.id)}
                      aria-label={`Play ${game.name}`}
                      aria-describedby={`games-how-${game.id}`}
                      data-testid={`games-play-${game.id}`}
                      className={`${BUTTON} mt-auto self-start bg-tb-ink text-white hover:bg-tb-ink/90 xl:mt-0 xl:self-center ${FOCUS_RING}`}
                    >
                      Play
                    </button>
                    <span id={`games-how-${game.id}`} className="sr-only">
                      {game.howToPlay}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>

      <aside
        aria-label="REBOT plays with you"
        data-testid="games-companion"
        data-moves={`${moves.nod},${moves.hop},${moves.wave}`}
        className="flex flex-col items-center gap-4 max-xl:order-1"
      >
        <div className="relative aspect-square w-full max-w-[240px] xl:max-w-none">
          <div aria-hidden="true" className="absolute inset-[6%] rounded-full bg-tb-tomato" />
          <RebotAvatar
            eyes={pose.eyes}
            tiltDeg={pose.tiltDeg}
            color={pose.color}
            transitionMs={pose.transitionMs}
            speaking={speaking}
            wearables={wornWearables}
            hop={moves.hop}
            wave={moves.wave}
            nod={moves.nod}
            framing="full"
            shadow={false}
            label={open ? `REBOT plays ${open.name} with you` : "REBOT, ready to play"}
            testId="games-rebot"
            className="absolute inset-0"
          />
        </div>
        {/* Each game's own status line is the live region; this bubble is REBOT's voice, so it isn't announced twice. */}
        <p
          key={bubble}
          data-testid="games-bubble"
          className="max-w-[340px] rounded-[24px] bg-tb-cloud px-5 py-3 text-center text-[16.5px] leading-snug text-tb-ink motion-safe:animate-[games-pop_260ms_cubic-bezier(.34,1.56,.64,1)_both]"
        >
          {bubble}
        </p>
      </aside>
    </div>
  );
}
