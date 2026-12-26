"use client";

/**
 * Star Match: flip two space cards at a time and find every pair.
 *
 * Mouse, touch and keyboard (Tab or the arrow keys to move, Enter or Space to
 * flip). Cards flip with a CSS turn, instantly with reduced motion. Moves and
 * time count up; the timer starts on the first flip and stops while the
 * Games page is hidden. Tones go through the mute-aware sound synth, and
 * REBOT reacts to pairs, misses and the win. A finished board is saved with
 * `useGameResultSaver` (device best, then `POST /v1/games/result`).
 */

import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent } from "react";

import { SpaceIcon } from "@/components/games/SpaceIcons";
import type { GameComponentProps } from "@/components/games/types";
import { useRebotSession } from "@/components/RebotSession";
import { coinLine, useGameResultSaver, type SaveGameOutcome } from "@/lib/gameResults";
import { STAR_MATCH_MISS_BEHAVIOR, STAR_MATCH_PAIR_BEHAVIOR, STAR_MATCH_WIN_BEHAVIOR } from "@/lib/sampleBehaviors";
import { soundSynth } from "@/lib/soundSynth";
import {
  STAR_ICON_LABELS,
  STAR_MATCH_GRIDS,
  STAR_MATCH_MISMATCH_MS,
  createStarMatch,
  pairsFound,
  starMatchReducer,
  starMatchScore,
  type StarMatchGridId,
  type StarMatchState,
} from "@/lib/starMatch";

export const STAR_MATCH_GAME_TYPE = "star_match";

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";
const BUTTON =
  "rounded-full px-5 py-2.5 text-[16.5px] font-medium transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

/** Wall-clock time; only read from event handlers, effects and timers. */
const now = () => Date.now();

/** "1:05" */
export function formatClock(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

type Phase = "setup" | "playing" | "won";

export function StarMatchGame({
  blockedReason,
  paused,
  onActiveChange,
  onBack,
  onBubble,
  onMove,
  storageKey,
  random = Math.random,
}: GameComponentProps) {
  const { playBehavior } = useRebotSession();
  const saveGame = useGameResultSaver();
  const blockedId = useId();
  const titleId = useId();

  const [grid, setGrid] = useState<StarMatchGridId>("4x3");
  const [game, setGame] = useState<StarMatchState | null>(null);
  const [started, setStarted] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [finalSec, setFinalSec] = useState(0);
  const [outcome, setOutcome] = useState<SaveGameOutcome | null>(null);
  const [status, setStatus] = useState("");
  /** Bumped per new board, so a late save from an old board is ignored. */
  const boardRef = useRef(0);
  const cardRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const againRef = useRef<HTMLButtonElement>(null);

  const phase: Phase = !game ? "setup" : game.phase === "won" ? "won" : "playing";
  const active = phase === "playing";
  const startBlocked = Boolean(blockedReason) && !active;

  const reportActive = useEffectEvent((value: boolean) => onActiveChange(value));
  useEffect(() => {
    reportActive(active);
  }, [active]);

  // REBOT's opening line, and the focus-sprint reminder.
  const say = useEffectEvent((text: string) => onBubble(text));
  useEffect(() => {
    if (phase !== "setup") return;
    say(blockedReason ? "Let's finish your focus sprint first, then we can play!" : "Pick a board and I'll shuffle the stars!");
  }, [phase, blockedReason]);

  // The clock: runs from the first flip, stops while the page is hidden.
  const elapsedMsRef = useRef(0);
  const runSinceRef = useRef<number | null>(null);
  const running = active && started && !paused;
  useEffect(() => {
    if (!running) return;
    runSinceRef.current = now();
    const tick = setInterval(() => {
      const since = runSinceRef.current ?? now();
      setElapsedSec(Math.floor((elapsedMsRef.current + now() - since) / 1000));
    }, 250);
    return () => {
      clearInterval(tick);
      if (runSinceRef.current !== null) elapsedMsRef.current += now() - runSinceRef.current;
      runSinceRef.current = null;
    };
  }, [running]);

  // A win moves focus to "Play again", which scrolls the end card into view.
  useEffect(() => {
    if (phase === "won") againRef.current?.focus();
  }, [phase]);

  // Two different cards turn back over after a moment.
  const flipped = game?.flipped;
  const hidePair = useEffectEvent((pair: readonly number[]) =>
    setGame((current) => (current ? starMatchReducer(current, { type: "hide", pair }) : current)),
  );
  useEffect(() => {
    if (!flipped || flipped.length !== 2) return;
    const pair = flipped;
    const timer = setTimeout(() => hidePair(pair), STAR_MATCH_MISMATCH_MS);
    return () => clearTimeout(timer);
  }, [flipped]);

  function start() {
    if (startBlocked) return;
    boardRef.current += 1;
    elapsedMsRef.current = 0;
    runSinceRef.current = null;
    setGame(createStarMatch(grid, random));
    setStarted(false);
    setElapsedSec(0);
    setFinalSec(0);
    setOutcome(null);
    setStatus("");
    onMove("nod");
    onBubble("Flip two cards. Find the matching pairs!");
  }

  function flip(index: number) {
    if (!game || game.phase !== "playing") return;
    const next = starMatchReducer(game, { type: "flip", index });
    if (next === game) return;
    setGame(next);
    if (!started) setStarted(true);
    const card = STAR_ICON_LABELS[next.cards[index].icon];
    soundSynth.playTone(523, 70);

    if (next.moves === game.moves) {
      setStatus(`${card}. Pick another card.`);
      return;
    }
    const { pairs } = STAR_MATCH_GRIDS[next.grid];
    const found = pairsFound(next);
    if (found > pairsFound(game)) {
      soundSynth.playTone(784, 140);
      if (next.phase === "won") {
        void finish(next);
        return;
      }
      playBehavior(STAR_MATCH_PAIR_BEHAVIOR);
      onMove("hop");
      setStatus(`${card}: a match! ${found} of ${pairs} pairs found.`);
      onBubble(`Nice match! ${found} of ${pairs} pairs.`);
    } else {
      soundSynth.playTone(247, 160);
      playBehavior(STAR_MATCH_MISS_BEHAVIOR);
      setStatus(`${card}: not a match. They'll turn back over.`);
      onBubble("Ooh, so close! Remember where those were.");
    }
  }

  async function finish(done: StarMatchState) {
    const runMs = runSinceRef.current !== null ? now() - runSinceRef.current : 0;
    const seconds = Math.max(1, Math.round((elapsedMsRef.current + runMs) / 1000));
    setFinalSec(seconds);
    setElapsedSec(seconds);
    playBehavior(STAR_MATCH_WIN_BEHAVIOR);
    onMove("wave");
    const { pairs } = STAR_MATCH_GRIDS[done.grid];
    setStatus(`You found all ${pairs} pairs in ${done.moves} moves!`);
    onBubble(`All ${pairs} pairs in ${done.moves} moves! You've got a great memory.`);

    const board = boardRef.current;
    const saved = await saveGame(storageKey, {
      game_type: STAR_MATCH_GAME_TYPE,
      won: true,
      score: starMatchScore(done.grid, done.moves),
      rounds: pairs,
      metadata: { moves: done.moves, elapsed_sec: seconds, grid: done.grid, pairs },
    });
    if (boardRef.current === board) setOutcome(saved);
  }

  /** Arrow keys move between cards (row by row), like a grid. */
  function onGridKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!game) return;
    const { cols } = STAR_MATCH_GRIDS[game.grid];
    const from = cardRefs.current.findIndex((node) => node === document.activeElement);
    if (from < 0) return;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[event.key];
    if (step === undefined) return;
    const to = from + step;
    if (to < 0 || to >= game.cards.length) return;
    event.preventDefault();
    cardRefs.current[to]?.focus();
  }

  const cols = game ? STAR_MATCH_GRIDS[game.grid].cols : 4;

  return (
    <section aria-labelledby={titleId} data-testid="star-match" data-phase={phase} className="flex flex-col gap-5">
      <div>
        <h2 id={titleId} className="font-display text-[28px] leading-tight tracking-[-0.02em] text-tb-ink">
          Star Match
        </h2>
        <p className="text-[16.5px] text-tb-muted">Flip two cards at a time and find every pair of space friends.</p>
      </div>

      {phase === "setup" && (
        <div className="flex flex-col gap-4">
          <div role="radiogroup" aria-label="Board size" className="flex flex-wrap gap-2">
            {(Object.keys(STAR_MATCH_GRIDS) as StarMatchGridId[]).map((id) => {
              const option = STAR_MATCH_GRIDS[id];
              const selected = grid === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setGrid(id)}
                  data-testid={`star-match-grid-${id}`}
                  className={`${BUTTON} ${
                    selected ? "bg-tb-cobalt text-white" : "bg-white text-tb-ink shadow-[inset_0_0_0_2px_var(--tb-cloud-floor)] hover:bg-tb-cloud"
                  } ${FOCUS_RING}`}
                >
                  {option.label} · {option.cols}×{option.rows}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={start}
              aria-disabled={startBlocked || undefined}
              aria-describedby={startBlocked ? blockedId : undefined}
              data-testid="star-match-start"
              className={`${BUTTON} bg-tb-ink text-white hover:bg-tb-ink/90 ${FOCUS_RING}`}
            >
              Start game
            </button>
            {startBlocked && (
              <span id={blockedId} className="text-[13px] text-tb-muted">
                {blockedReason}
              </span>
            )}
          </div>
        </div>
      )}

      {game && (
        <>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-[15px] text-tb-ink" aria-live="off">
            <span data-testid="star-match-moves">
              Moves: <strong>{game.moves}</strong>
            </span>
            <span data-testid="star-match-time">
              Time: <strong>{formatClock(phase === "won" ? finalSec : elapsedSec)}</strong>
            </span>
            <span>
              Pairs: <strong>{pairsFound(game)}</strong> of {STAR_MATCH_GRIDS[game.grid].pairs}
            </span>
          </div>

          <div
            role="group"
            aria-label="Star Match cards"
            onKeyDown={onGridKeyDown}
            data-testid="star-match-grid"
            className="grid w-full max-w-[440px] gap-2.5 [perspective:800px] sm:gap-3"
            style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
          >
            {game.cards.map((card, index) => {
              const matched = game.matched[index];
              const faceUp = matched || game.flipped.includes(index);
              const name = STAR_ICON_LABELS[card.icon];
              return (
                <button
                  key={card.id}
                  ref={(node) => {
                    cardRefs.current[index] = node;
                  }}
                  type="button"
                  onClick={() => flip(index)}
                  aria-label={`Card ${index + 1}, ${faceUp ? name : "face down"}${matched ? ", matched" : ""}`}
                  aria-disabled={faceUp || phase !== "playing" || undefined}
                  data-testid={`star-card-${index}`}
                  data-face={faceUp ? card.icon : "down"}
                  data-matched={matched || undefined}
                  className={`relative aspect-square rounded-[18px] ${FOCUS_RING} aria-disabled:cursor-default`}
                >
                  <span
                    className={`absolute inset-0 transition-transform duration-300 [transform-style:preserve-3d] motion-reduce:transition-none ${
                      faceUp ? "[transform:rotateY(180deg)]" : ""
                    }`}
                  >
                    {/* Back: a starry Cobalt tile. */}
                    <span className="absolute inset-0 flex items-center justify-center rounded-[18px] bg-tb-cobalt [backface-visibility:hidden]">
                      <svg viewBox="0 0 24 24" aria-hidden="true" className="h-1/3 w-1/3 text-white/80">
                        <path fill="currentColor" d="M12 2l2.4 6.9L21 9.6l-5.3 4.3L17.6 21 12 17l-5.6 4 1.9-7.1L3 9.6l6.6-.7Z" />
                      </svg>
                    </span>
                    {/* Face: the icon on Cloud (Mint once matched). */}
                    <span
                      className={`absolute inset-0 flex items-center justify-center rounded-[18px] [backface-visibility:hidden] [transform:rotateY(180deg)] ${
                        matched ? "bg-tb-mint-tint shadow-[inset_0_0_0_3px_var(--tb-mint)]" : "bg-white shadow-[inset_0_0_0_2px_var(--tb-cloud-floor)]"
                      }`}
                    >
                      <SpaceIcon icon={card.icon} className="h-3/4 w-3/4" />
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}

      {phase === "won" && game && (
        <div data-testid="star-match-end" className="flex flex-col gap-3 rounded-[24px] bg-tb-sunflower-tint p-5">
          <p className="font-display text-[22px] leading-tight text-tb-ink">You found every pair!</p>
          <p className="text-[16px] text-tb-ink">
            {game.moves} moves in {formatClock(finalSec)} · {starMatchScore(game.grid, game.moves)} points
          </p>
          <p data-testid="star-match-saved" className="text-[14px] text-tb-muted">
            {coinLine(outcome)}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              ref={againRef}
              type="button"
              onClick={start}
              aria-disabled={startBlocked || undefined}
              data-testid="star-match-again"
              className={`${BUTTON} bg-tb-ink text-white hover:bg-tb-ink/90 ${FOCUS_RING}`}
            >
              Play again
            </button>
            <button
              type="button"
              onClick={onBack}
              data-testid="star-match-back"
              className={`${BUTTON} bg-white text-tb-ink shadow-[inset_0_0_0_2px_var(--tb-cloud-floor)] hover:bg-tb-cloud ${FOCUS_RING}`}
            >
              Back to games
            </button>
          </div>
        </div>
      )}

      <p role="status" data-testid="star-match-status" className="min-h-5 text-[15px] text-tb-muted">
        {status}
      </p>
    </section>
  );
}
