"use client";

/**
 * Simon Says mini-game (PRD FR-12).
 *
 * REBOT shows each sequence on the robot (expression + aura color) and with a
 * Web Audio tone per pad; the matching pad lights up here too. The student
 * repeats it with the pad buttons (mouse, touch or keyboard). The finished
 * game is logged with `POST /v1/games/simon/result`, which updates the
 * `last_simon_says` and `simon_high_score` memories.
 *
 * While a game runs it holds the robot, so chat or Surprise Me behaviors can't hide
 * the sequence.
 *
 * Photosensitive safety: the robot never changes pose faster than the
 * Tester's 250 ms anti-flicker limit. Flashes and gaps are longer than that,
 * and fast pad presses light the pad but leave the robot as it is.
 */

import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent } from "react";

import { useRebotSession } from "@/components/RebotSession";
import { recordSimonResult } from "@/lib/api";
import type { RobotPose } from "@/lib/keyframePlayer";
import { SIMON_LOSS_BEHAVIOR, SIMON_WIN_BEHAVIOR } from "@/lib/sampleBehaviors";
import {
  SIMON_FLASH_MS,
  SIMON_GAP_MS,
  SIMON_INITIAL_STATE,
  SIMON_LEAD_IN_MS,
  SIMON_PADS,
  SIMON_WIN_ROUNDS,
  getPad,
  randomPad,
  simonReducer,
  simonResult,
  type SimonAction,
  type SimonPadId,
  type SimonState,
} from "@/lib/simonSays";
import { soundSynth } from "@/lib/soundSynth";

/** How long a pad stays lit after the student presses it. */
export const SIMON_PRESS_FLASH_MS = 300;
/** Shortest time between two robot pose changes (Tester anti-flicker rule). */
const MIN_POSE_MS = 250;
/** Wall-clock time; only ever read from event handlers and timers. */
const now = () => Date.now();

/** REBOT between flashes while showing a sequence: dim and neutral. */
const GAP_POSE: RobotPose = Object.freeze({ eyes: "neutral", tiltDeg: 0, color: "#64748B", transitionMs: 150 });
/** REBOT while waiting for the student's answer. */
const LISTEN_POSE: RobotPose = Object.freeze({ eyes: "thinking", tiltDeg: -6, color: "#64748B", transitionMs: 300 });

function padPose(id: SimonPadId): RobotPose {
  const pad = getPad(id);
  return { eyes: pad.eyes, tiltDeg: 0, color: pad.color, transitionMs: 150 };
}

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";
const BUTTON =
  "rounded-full px-5 py-2.5 text-[16.5px] font-medium transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-50";
/** Toy Box tones for the 4 pads, in pad order: a soft tint at rest, the full colour when lit. */
// Each pad's colour matches the name it is announced with (simonSays.ts):
// green, blue, amber, pink. Pink isn't a Toy Box colour, so Wink uses
// the pad's own pink (#F472B6, the colour REBOT glows for it).
const PAD_TONES: Record<string, { rest: string; lit: string }> = {
  happy: { rest: "bg-tb-mint-tint text-tb-ink", lit: "bg-tb-mint text-tb-ink" },
  curious: { rest: "bg-tb-cobalt-tint text-tb-ink", lit: "bg-tb-cobalt text-white" },
  excited: { rest: "bg-tb-sunflower-tint text-tb-ink", lit: "bg-tb-sunflower text-tb-ink" },
  wink: { rest: "bg-[#fde4f0] text-tb-ink", lit: "bg-[#f472b6] text-tb-ink" },
};
const FALLBACK_TONE = PAD_TONES.happy;

export interface SimonSaysGameProps {
  /** Why a new game can't start right now (e.g. a focus sprint is running). */
  blockedReason?: string | null;
  /** Called with `true` while a game is in progress. */
  onActiveChange?: (active: boolean) => void;
  /** Called whenever the game moves on: its phase, the round, and how much of it was repeated. */
  onProgress?: (progress: SimonProgress) => void;
  /** Random source in [0, 1); injectable for tests. */
  random?: () => number;
}

export interface SimonProgress {
  phase: SimonState["phase"];
  round: number;
  repeated: number;
}

export function SimonSaysGame({
  blockedReason = null,
  onActiveChange,
  onProgress,
  random = Math.random,
}: SimonSaysGameProps) {
  const { sessionId, playBehavior, stopBehavior, setRestingPose, holdRobot, notifyMemoryChanged } = useRebotSession();
  const blockedId = useId();
  const keysHintId = useId();

  const [game, setGame] = useState<SimonState>(SIMON_INITIAL_STATE);
  const [litPad, setLitPad] = useState<SimonPadId | null>(null);
  const [resultText, setResultText] = useState("");

  const active = game.phase === "showing" || game.phase === "input";
  const activeRef = useRef(false);
  /** The current game's id, so a late "saved" response from an old game is ignored. */
  const gameIdRef = useRef(game.gameId);
  const pressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** When the robot last changed pose (ms since epoch). */
  const posedAtRef = useRef(0);
  /** True while the robot shows a pad the student pressed. */
  const showsPressRef = useRef(false);

  const poseRobot = (pose: RobotPose | null, fromPress = false) => {
    posedAtRef.current = now();
    showsPressRef.current = fromPress;
    setRestingPose(pose);
  };

  const clearPressTimer = () => {
    if (pressTimerRef.current !== null) {
      clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  const reportActive = useEffectEvent((value: boolean) => onActiveChange?.(value));
  useEffect(() => {
    activeRef.current = active;
    reportActive(active);
  }, [active]);

  const reportProgress = useEffectEvent((progress: SimonProgress) => onProgress?.(progress));
  useEffect(() => {
    reportProgress({ phase: game.phase, round: game.sequence.length, repeated: game.inputIndex });
  }, [game.phase, game.sequence.length, game.inputIndex]);

  // Leaving mid-game: stop timers and give the robot back.
  useEffect(
    () => () => {
      clearPressTimer();
      if (activeRef.current) {
        setRestingPose(null);
        holdRobot(false);
      }
    },
    [setRestingPose, holdRobot],
  );

  /** Light one pad on the robot and the board, with its tone. */
  const lightPad = (id: SimonPadId, ms: number) => {
    setLitPad(id);
    poseRobot(padPose(id));
    soundSynth.playTone(getPad(id).toneHz, ms - 50);
  };
  const showPad = useEffectEvent((id: SimonPadId) => lightPad(id, SIMON_FLASH_MS));
  const finishShowing = useEffectEvent(() => {
    setLitPad(null);
    poseRobot(LISTEN_POSE);
    setGame((current) => simonReducer(current, { type: "shown" }));
  });
  const dim = useEffectEvent(() => {
    setLitPad(null);
    poseRobot(GAP_POSE);
  });

  // REBOT shows the sequence: lead-in, then flash and gap for every pad.
  const { phase, sequence } = game;
  useEffect(() => {
    if (phase !== "showing") return;
    clearPressTimer();
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    const at = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));
    // Let the last pressed pad finish its flash before dimming.
    at(SIMON_PRESS_FLASH_MS, dim);
    let t = SIMON_LEAD_IN_MS;
    for (const id of sequence) {
      at(t, () => showPad(id));
      t += SIMON_FLASH_MS;
      at(t, dim);
      t += SIMON_GAP_MS;
    }
    at(t, finishShowing);
    return () => timers.forEach(clearTimeout);
  }, [phase, sequence]);

  function apply(action: SimonAction): SimonState {
    const next = simonReducer(game, action);
    gameIdRef.current = next.gameId;
    setGame(next);
    return next;
  }

  function start() {
    if (active || blockedReason) return;
    stopBehavior();
    holdRobot(true);
    setResultText("");
    apply({ type: "start", firstPad: randomPad(random) });
  }

  function stop() {
    if (!active) return;
    clearPressTimer();
    setLitPad(null);
    setRestingPose(null);
    holdRobot(false);
    apply({ type: "reset" });
    setResultText("Game stopped. It wasn't recorded.");
  }

  function press(id: SimonPadId) {
    if (game.phase !== "input") return;
    const expected = game.sequence[game.inputIndex];
    const next = apply({ type: "press", pad: id, nextPad: randomPad(random) });

    clearPressTimer();
    setLitPad(id);
    soundSynth.playTone(getPad(id).toneHz, SIMON_PRESS_FLASH_MS - 50);
    // Mashing pads must not flicker the robot: only follow presses 250 ms apart.
    if (now() - posedAtRef.current >= MIN_POSE_MS) poseRobot(padPose(id), true);
    if (next.phase === "input" && showsPressRef.current) {
      pressTimerRef.current = setTimeout(() => {
        pressTimerRef.current = null;
        setLitPad(null);
        poseRobot(LISTEN_POSE);
      }, SIMON_PRESS_FLASH_MS);
    }

    const result = simonResult(next);
    if (result) void endGame(next, result, expected);
  }

  async function endGame(
    finished: SimonState,
    result: { won: boolean; score: number; rounds: number },
    expected: SimonPadId,
  ) {
    clearPressTimer();
    setLitPad(null);
    setRestingPose(null);
    holdRobot(false);
    playBehavior(result.won ? SIMON_WIN_BEHAVIOR : SIMON_LOSS_BEHAVIOR);

    const summary = result.won
      ? `You won! All ${result.rounds} rounds.`
      : `Oops, that one was ${getPad(expected).label}. You reached round ${result.rounds} with a score of ${result.score}.`;
    setResultText(`${summary} Saving…`);
    try {
      const response = await recordSimonResult({ session_id: sessionId, ...result });
      notifyMemoryChanged();
      if (gameIdRef.current === finished.gameId) setResultText(`${summary} High score: ${response.high_score}.`);
    } catch {
      if (gameIdRef.current === finished.gameId) setResultText(`${summary} REBOT couldn't save this game.`);
    }
  }

  /** Keys 1-4 press the pads while focus is anywhere inside the game. */
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
    const pad = SIMON_PADS[Number(event.key) - 1];
    if (!pad || !/^[1-9]$/.test(event.key)) return;
    event.preventDefault();
    press(pad.id);
  }

  const round = sequence.length;
  const statusText =
    phase === "showing"
      ? `Round ${round} of ${SIMON_WIN_ROUNDS}: watch REBOT…`
      : phase === "input"
        ? `Your turn: ${game.inputIndex} of ${round} repeated.`
        : resultText || `Watch REBOT's sequence, then repeat it. Reach round ${SIMON_WIN_ROUNDS} to win.`;
  const startBlocked = Boolean(blockedReason) && !active;

  return (
    <section
      aria-labelledby="simon-title"
      aria-describedby={keysHintId}
      data-testid="simon-says"
      onKeyDown={onKeyDown}
      className="flex flex-col gap-5"
    >
      <div>
        <h2 id="simon-title" className="font-display text-[28px] leading-tight tracking-[-0.02em] text-tb-ink">
          Simon Says
        </h2>
        <p className="text-[16.5px] text-tb-muted">REBOT flashes expressions, colors and tones. Can you repeat them?</p>
        <p id={keysHintId} className="text-[13px] text-tb-muted">
          Tip: press keys 1 to 4 for the pads.
        </p>
      </div>

      <div role="group" aria-label="Simon Says pads" className="grid grid-cols-2 gap-3">
        {SIMON_PADS.map((pad, index) => {
          const lit = litPad === pad.id;
          return (
            <button
              key={pad.id}
              type="button"
              onClick={() => press(pad.id)}
              aria-disabled={phase !== "input" || undefined}
              aria-label={`${pad.label} (${pad.colorName})`}
              data-testid={`simon-pad-${pad.id}`}
              data-lit={lit || undefined}
              className={`flex h-24 flex-col items-center justify-center rounded-[22px] text-[17px] font-medium transition-[background-color,transform] duration-150 aria-disabled:cursor-not-allowed motion-safe:active:scale-95 ${
                lit ? `${(PAD_TONES[pad.id] ?? FALLBACK_TONE).lit} motion-safe:scale-[1.03]` : (PAD_TONES[pad.id] ?? FALLBACK_TONE).rest
              } ${FOCUS_RING}`}
            >
              {pad.label}
              <span aria-hidden="true" className="text-xs font-normal opacity-80">
                {index + 1}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {active ? (
          <button
            type="button"
            onClick={stop}
            data-testid="simon-stop"
            className={`${BUTTON} bg-white text-tb-ink shadow-[inset_0_0_0_2px_var(--tb-cloud-floor)] hover:bg-tb-cloud ${FOCUS_RING}`}
          >
            Stop game
          </button>
        ) : (
          <button
            type="button"
            onClick={start}
            aria-disabled={startBlocked || undefined}
            aria-describedby={startBlocked ? blockedId : undefined}
            data-testid="simon-start"
            className={`${BUTTON} bg-tb-ink text-white hover:bg-tb-ink/90 ${FOCUS_RING}`}
          >
            {phase === "idle" ? "Start game" : "Play again"}
          </button>
        )}
        {startBlocked && (
          <span id={blockedId} className="text-[13px] text-tb-muted">
            {blockedReason}
          </span>
        )}
      </div>

      <p role="status" data-testid="simon-status" className="min-h-5 text-[15px] text-tb-muted">
        {statusText}
      </p>
    </section>
  );
}
