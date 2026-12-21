"use client";

/**
 * REVA beside the Study chat: a live 3D REVA on a Sunflower disc, with every
 * way to drive it in one card.
 *
 * It shows the same robot state as the dock (`useRevaRobot`), so chat replies,
 * the greeting, Surprise Me and Studio previews all play here too. It waves
 * when a reply lands and nods when the student sends a message.
 *
 * Controls, in three tabs plus a row that is always there:
 * - Faces: each of the 10 expressions, played as a short behavior;
 * - Moves: the ready-made behaviors (`sampleBehaviors`);
 * - Mood: the student's mood, sent with each chat turn;
 * - Surprise me, voice replies, mute, and stop.
 *
 * Its test ids start with `buddy-`, so they never clash with the dock's.
 */

import { useEffect, useId, useRef, useState } from "react";

import { useSoundSettings } from "@/components/MuteToggle";
import { MOODS, useRevaRobot, useRevaSession, useRevaStore } from "@/components/RevaSession";
import { dockStatus } from "@/components/layout/RobotPane";
import { RevaAvatar } from "@/components/reva3d/RevaAvatar";
import {
  EXPRESSION_TOUR_BEHAVIOR,
  FOCUS_COMPLETE_BEHAVIOR,
  REMATCH_INVITE_BEHAVIOR,
  SAFE_FALLBACK_BEHAVIOR,
  SIMON_LOSS_BEHAVIOR,
  SIMON_WIN_BEHAVIOR,
  STORE_PURCHASE_BEHAVIOR,
} from "@/lib/sampleBehaviors";
import { EYE_PRESETS, type BehaviorJSON, type EyePreset } from "@/types/reva";

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";
const CHIP = `rounded-full px-3 py-1.5 text-[13px] font-medium transition-colors ${FOCUS_RING}`;

/** The ready-made behaviors, in the order the Moves tab lists them. */
export const BUDDY_MOVES: ReadonlyArray<{ id: string; label: string; behavior: BehaviorJSON }> = [
  { id: "tour", label: "Expression tour", behavior: EXPRESSION_TOUR_BEHAVIOR },
  { id: "rematch", label: "Rematch invite", behavior: REMATCH_INVITE_BEHAVIOR },
  { id: "focus", label: "Sprint done", behavior: FOCUS_COMPLETE_BEHAVIOR },
  { id: "simon-win", label: "Simon win", behavior: SIMON_WIN_BEHAVIOR },
  { id: "simon-loss", label: "Simon loss", behavior: SIMON_LOSS_BEHAVIOR },
  { id: "purchase", label: "New outfit", behavior: STORE_PURCHASE_BEHAVIOR },
  { id: "calm", label: "Calm nod", behavior: SAFE_FALLBACK_BEHAVIOR },
];

/** A short behavior that shows one expression, then lets REVA settle. */
export function expressionBehavior(eyes: EyePreset, color: string): BehaviorJSON {
  return {
    behavior_id: `beh_buddy_${eyes}`,
    name: `buddy_${eyes}`,
    version: "1.0",
    trigger: { type: "manual_studio", condition: "preview" },
    mood_tag: eyes,
    dialogue: "",
    keyframes: [
      { eyes, tilt_deg: eyes === "curious" || eyes === "thinking" ? -10 : 0, color, sound: "none", duration_ms: 1800 },
    ],
  };
}

type Tab = "faces" | "moves" | "mood";
const TABS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: "faces", label: "Faces" },
  { id: "moves", label: "Moves" },
  { id: "mood", label: "Mood" },
];

export function StudyBuddy({ className = "" }: { className?: string }) {
  const { pose, speaking } = useRevaRobot();
  const {
    messages,
    busy,
    mood,
    setMood,
    surprise,
    speech,
    voiceReplies,
    setVoiceReplies,
    playBehavior,
    stopBehavior,
  } = useRevaSession();
  const { displayedWearables } = useRevaStore();
  const { muted, toggleMuted } = useSoundSettings();
  const [tab, setTab] = useState<Tab>("faces");
  // Phones show the controls on request; desktop always shows them.
  const [controlsOpen, setControlsOpen] = useState(false);
  const [wave, setWave] = useState(0);
  const [nod, setNod] = useState(0);
  const titleId = useId();
  const controlsId = useId();
  const tabsId = useId();
  const status = dockStatus({ busy, speaking, aloud: speech.speaking, eyes: pose.eyes });

  // Wave when a reply finishes, nod when the student sends something. Only
  // messages that arrive after mount count, so opening the page is quiet.
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    const done = messages.filter((m) => m.status === "done" || m.role === "user");
    if (seen.current === null) {
      seen.current = new Set(done.map((m) => m.id));
      return;
    }
    for (const message of done) {
      if (seen.current.has(message.id)) continue;
      seen.current.add(message.id);
      // Reacting to new messages is what this effect is for.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (message.role === "user") setNod((n) => n + 1);
      else if (message.kind !== "history") setWave((n) => n + 1);
    }
  }, [messages]);

  const voiceUnsupported = !speech.synthesisSupported;

  return (
    <aside
      aria-labelledby={titleId}
      data-testid="study-buddy"
      className={`flex flex-col gap-4 rounded-[28px] bg-tb-cloud p-4 max-lg:grid max-lg:grid-cols-[88px_minmax(0,1fr)] max-lg:items-center max-lg:gap-x-4 ${className}`}
    >
      <h2 id={titleId} className="sr-only">
        REVA, your study buddy
      </h2>

      <div
        data-testid="buddy-stage"
        className="relative mx-auto aspect-square w-full max-w-[240px] overflow-hidden rounded-full bg-tb-sunflower max-lg:row-span-2"
      >
        <RevaAvatar
          eyes={pose.eyes}
          tiltDeg={pose.tiltDeg}
          color={pose.color}
          transitionMs={pose.transitionMs}
          speaking={speaking}
          wearables={displayedWearables}
          wave={wave}
          nod={nod}
          framing="full"
          shadow={false}
          testId="study-reva"
          className="absolute inset-[-9%] size-[118%]"
        />
      </div>

      <div className="text-center max-lg:text-left" data-testid="buddy-status">
        <p className="text-[17px] font-medium text-tb-ink">{status.title}</p>
        <p className="text-[13px] text-tb-muted">{status.detail}</p>
        <button
          type="button"
          aria-expanded={controlsOpen}
          aria-controls={controlsId}
          onClick={() => setControlsOpen((open) => !open)}
          data-testid="buddy-controls-toggle"
          className={`mt-2 rounded-full bg-white px-3 py-1.5 text-[13px] font-medium text-tb-ink lg:hidden ${FOCUS_RING}`}
        >
          {controlsOpen ? "Hide controls" : "Play with REVA"}
        </button>
      </div>

      <div
        id={controlsId}
        className={`flex flex-col gap-3 max-lg:col-span-2 ${controlsOpen ? "" : "max-lg:hidden"}`}
      >
        <div role="tablist" aria-label="REVA controls" className="flex gap-1 rounded-full bg-white p-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`${tabsId}-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`${tabsId}-${t.id}-panel`}
              onClick={() => setTab(t.id)}
              data-testid={`buddy-tab-${t.id}`}
              className={`flex-1 rounded-full py-1.5 text-[13px] font-medium ${FOCUS_RING} ${
                tab === t.id ? "bg-tb-ink text-white" : "text-tb-muted hover:text-tb-ink"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div
          role="tabpanel"
          id={`${tabsId}-${tab}-panel`}
          aria-labelledby={`${tabsId}-${tab}`}
          className="flex flex-wrap gap-1.5"
        >
          {tab === "faces" &&
            EYE_PRESETS.map((eyes) => (
              <button
                key={eyes}
                type="button"
                aria-pressed={pose.eyes === eyes}
                onClick={() => playBehavior(expressionBehavior(eyes, pose.color))}
                data-testid={`buddy-face-${eyes}`}
                className={`${CHIP} capitalize ${pose.eyes === eyes ? "bg-tb-cobalt text-white" : "bg-white text-tb-ink hover:bg-tb-cloud-floor"}`}
              >
                {eyes}
              </button>
            ))}
          {tab === "moves" &&
            BUDDY_MOVES.map((move) => (
              <button
                key={move.id}
                type="button"
                onClick={() => playBehavior(move.behavior)}
                data-testid={`buddy-move-${move.id}`}
                className={`${CHIP} bg-white text-tb-ink hover:bg-tb-cloud-floor`}
              >
                {move.label}
              </button>
            ))}
          {tab === "mood" &&
            MOODS.map(({ value, label }) => {
              const selected = mood === value;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setMood(selected ? null : value)}
                  data-testid={`buddy-mood-${value}`}
                  className={`${CHIP} ${selected ? "bg-tb-mint text-tb-ink" : "bg-white text-tb-ink hover:bg-tb-cloud-floor"}`}
                >
                  {label}
                </button>
              );
            })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-t border-tb-cloud-floor pt-3">
          {/* aria-disabled, not disabled: disabling the focused button would drop focus to <body>. */}
          <button
            type="button"
            onClick={() => {
              if (busy === null) void surprise();
            }}
            aria-disabled={busy !== null || undefined}
            aria-busy={busy === "surprise"}
            data-testid="buddy-surprise"
            className={`${CHIP} bg-tb-tomato text-white aria-disabled:opacity-60`}
          >
            {busy === "surprise" ? "Thinking…" : "Surprise me"}
          </button>
          <button
            type="button"
            aria-pressed={voiceReplies}
            aria-disabled={voiceUnsupported || undefined}
            title={voiceUnsupported ? "Voice replies aren't supported in this browser." : undefined}
            onClick={() => {
              if (!voiceUnsupported) setVoiceReplies(!voiceReplies);
            }}
            data-testid="buddy-voice"
            className={`${CHIP} ${voiceReplies ? "bg-tb-cobalt text-white" : "bg-white text-tb-ink"} aria-disabled:opacity-60`}
          >
            Voice {voiceReplies ? "on" : "off"}
          </button>
          <button
            type="button"
            aria-pressed={muted}
            onClick={toggleMuted}
            data-testid="buddy-mute"
            className={`${CHIP} ${muted ? "bg-tb-sunflower text-tb-ink" : "bg-white text-tb-ink"}`}
          >
            {muted ? "Muted" : "Sound on"}
          </button>
          <button
            type="button"
            onClick={stopBehavior}
            data-testid="buddy-stop"
            className={`${CHIP} bg-white text-tb-muted hover:text-tb-ink`}
          >
            Stop
          </button>
        </div>
      </div>
    </aside>
  );
}
