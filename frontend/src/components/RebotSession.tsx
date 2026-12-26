"use client";

/**
 * One REBOT session shared by both panes.
 *
 * The robot lives in the left pane, while chat lives in a tab on the right, and
 * the mood pills, Surprise Me and the greeting must all reach the same robot
 * and transcript. This provider owns:
 * - the single behavior player (every new behavior plays automatically);
 * - the chat transcript and the turn in flight;
 * - the selected mood, sent with every chat and Surprise Me request;
 * - the proactive greeting on load (PRD FR-15), shown below the stored chat
 *   history (`GET /v1/turns`) so the conversation survives a page reload;
 * - Study Mode, which asks the agents for Socratic tutoring replies;
 * - optional voice I/O (PRD FR-16);
 * - a "resting pose" the robot holds between behaviors (Focus Mode's
 *   `focused` eyes, Simon Says flashes) and a memory-changed signal the
 *   Memory Dashboard listens to;
 * - the Store wallet and wardrobe (`useStore`): coins, owned and worn items,
 *   and the free, temporary preview the robot draws on top;
 * - the daily 60-minute goal and streak (`useStreaks`).
 *
 * Robot pose changes every keyframe and the Store changes on its own, so each
 * has its own context: the chat transcript does not re-render for them.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  ApiError,
  DEFAULT_TURNS_LIMIT,
  getConversationTurns,
  getProactiveGreeting,
  streamChat,
  triggerSurprise,
} from "@/lib/api";
import { useBehaviorPlayer, type RobotPose } from "@/lib/keyframePlayer";
import { soundSynth } from "@/lib/soundSynth";
import { timeOfDayFor } from "@/lib/timeOfDay";
import { useStore, type StoreValue } from "@/lib/useStore";
import { useStreaks, type StreaksValue } from "@/lib/useStreaks";
import { useWebSpeech, type WebSpeech } from "@/lib/useWebSpeech";
import {
  DEFAULT_SESSION_ID,
  type AgentTraceStep,
  type AwarenessQuickReply,
  type BehaviorJSON,
  type ChatContext,
  type ConversationTurn,
  type MemoryFact,
  type ValidationStatus,
} from "@/types/rebot";

/** Mood pills (PRD FR-13). Values are what the backend receives as `mood`. */
export const MOODS = [
  { value: "focused", label: "Focused" },
  { value: "bored", label: "Bored" },
  { value: "tired", label: "Tired" },
  { value: "happy", label: "Happy" },
  { value: "stressed", label: "Stressed" },
] as const;
export type Mood = (typeof MOODS)[number]["value"];

export interface ChatMessage {
  id: string;
  role: "user" | "rebot";
  /**
   * What started this message. `"history"` is a turn from an earlier visit,
   * loaded from `GET /v1/turns`.
   */
  kind: "chat" | "greeting" | "surprise" | "history" | "checkin";
  /** REBOT's reply text; empty while still pending. */
  text: string;
  status: "pending" | "done" | "error";
  /** `"fallback"` means the backend sent its safe fallback behavior. */
  validation?: ValidationStatus;
  /** Agent progress streamed for this turn, in arrival order. */
  steps?: AgentTraceStep[];
  /** A chat reply requested in Socratic Study Mode. */
  socratic?: boolean;
  /** Greeting only: the study topic it refers to (`weak_topic`, else `current_subject`). */
  topic?: string;
  /** A Focus Cam check-in question: its buttons, while it is still open. */
  checkIn?: ChatCheckIn;
}

/** A Focus Cam check-in in the Study chat (see `useFocusAwareness`). */
export interface ChatCheckIn {
  replies: AwarenessQuickReply[];
  /** Buttons show only while `"open"`; an answer, a timeout or a return closes it. */
  status: "open" | "closed";
}

/** Memory keys a greeting's quick-reply chips can name, most useful first. */
const STUDY_TOPIC_KEYS = ["weak_topic", "current_subject"] as const;

/** The study topic a greeting referenced, if any. */
/** Where the Voice replies choice is kept, so it survives a reload. */
export const VOICE_STORAGE_KEY = "rebot:voice-replies";

function readVoicePreference(): boolean {
  try {
    return window.localStorage.getItem(VOICE_STORAGE_KEY) === "1";
  } catch {
    return false; // Some privacy modes throw on access.
  }
}

function writeVoicePreference(on: boolean) {
  try {
    window.localStorage.setItem(VOICE_STORAGE_KEY, on ? "1" : "0");
  } catch {
    // Not saved: Voice still works for this visit.
  }
}

export function greetingTopic(memories: readonly MemoryFact[] | null | undefined): string | undefined {
  for (const key of STUDY_TOPIC_KEYS) {
    const value = memories?.find((memory) => memory.key === key)?.value.trim();
    if (value) return value;
  }
  return undefined;
}

export interface SendMessageOptions {
  /** Override Study Mode for this one message (quick-reply chips use `true`). */
  studyMode?: boolean;
}

/** What is in flight: one chat turn or one Surprise Me at a time. */
export type BusyState = "chat" | "surprise" | null;

export interface RebotSessionValue {
  sessionId: string;
  messages: ChatMessage[];
  busy: BusyState;
  mood: Mood | null;
  setMood: (mood: Mood | null) => void;
  /** Stream one chat turn. Ignored while another turn is in flight. */
  sendMessage: (text: string, options?: SendMessageOptions) => Promise<void>;
  /** Socratic Study Mode: chat turns send `context.study_mode: "socratic"`. */
  studyMode: boolean;
  setStudyMode: (on: boolean) => void;
  /**
   * Empty the transcript (after "Reset All"): drops the greeting, loaded
   * history and any turn in flight.
   */
  clearTranscript: () => void;
  /** Ask the agents for a surprise. Ignored while another turn is in flight. */
  surprise: () => Promise<void>;
  speech: WebSpeech;
  /** Read REBOT's replies aloud (off by default; muting also silences it). */
  voiceReplies: boolean;
  setVoiceReplies: (on: boolean) => void;
  /** Say one line aloud, only if voice replies are on and REBOT isn't muted. */
  sayAloud: (line: string) => void;
  /**
   * Play a behavior on the robot now (Study buddy moves, celebrations). Silent: no speech.
   * Ignored while the robot is held (see `holdRobot`).
   */
  playBehavior: (behavior: BehaviorJSON) => void;
  /** Stop the behavior playing, if any. */
  stopBehavior: () => void;
  /**
   * Pose the robot holds whenever no behavior is playing, or `null` for the
   * normal idle pose. The caller that sets it must clear it when done.
   */
  setRestingPose: (pose: RobotPose | null) => void;
  /**
   * While held, only the resting pose shows: chat, Surprise Me and other
   * behaviors don't play (their text and voice still do). Simon Says holds the
   * robot so nothing hides the sequence. The holder must release it.
   */
  holdRobot: (held: boolean) => void;
  /**
   * Add a message to the transcript that isn't a chat turn (Focus Cam
   * check-ins). Doesn't take the turn slot. Returns its id.
   */
  addMessage: (message: Omit<ChatMessage, "id">) => string;
  /** Change a message in place, by id. */
  editMessage: (id: string, update: (message: ChatMessage) => ChatMessage) => void;
  /** Bumped whenever stored memories may have changed. */
  memoryVersion: number;
  notifyMemoryChanged: () => void;
}

export interface RebotRobotValue {
  pose: RobotPose;
  speaking: boolean;
}

const SessionContext = createContext<RebotSessionValue | null>(null);
const RobotContext = createContext<RebotRobotValue | null>(null);
const StoreContext = createContext<StoreValue | null>(null);
const StreaksContext = createContext<StreaksValue | null>(null);

export const GREETING_MESSAGE_ID = "greeting";

const OFFLINE_REPLY =
  "I can't reach my brain right now. Is the REBOT backend running? Try again in a moment.";
const OFFLINE_GREETING =
  "Hi, I'm REBOT! I can't reach my brain right now, so I can't remember our past chats yet. " +
  "Say hi once the backend is running.";
const SERVER_ERROR_REPLY = "Something went wrong on my side. Please try again.";

/** Turn a stored turn into a transcript message. */
export function historyMessage(turn: ConversationTurn): ChatMessage {
  return {
    id: `history-${turn.id}`,
    role: turn.role === "user" ? "user" : "rebot",
    kind: "history",
    text: turn.content,
    status: "done",
  };
}

/** Friendly text for a failed request. Never throws. */
export function describeRequestError(error: unknown): string {
  if (!(error instanceof ApiError) || error.status === 0) return OFFLINE_REPLY;
  if (error.status >= 400) {
    return `Something went wrong on my side (HTTP ${error.status}). Please try again.`;
  }
  // A 2xx whose stream was cut short or garbled.
  return "My reply got cut off. Please try again.";
}

let messageCounter = 0;
const newMessageId = (prefix: string) => `${prefix}-${++messageCounter}`;

export function RebotSessionProvider({
  children,
  sessionId = DEFAULT_SESSION_ID,
}: {
  children: ReactNode;
  sessionId?: string;
}) {
  // The greeting placeholder is part of the first render, so the request can
  // start in an effect without a synchronous setState there.
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    { id: GREETING_MESSAGE_ID, role: "rebot", kind: "greeting", text: "", status: "pending" },
  ]);
  const [busy, setBusy] = useState<BusyState>(null);
  const [mood, setMood] = useState<Mood | null>(null);
  const [studyMode, setStudyMode] = useState(false);
  const [voiceReplies, setVoiceRepliesState] = useState(false);
  const [latestBehavior, setLatestBehavior] = useState<BehaviorJSON | null>(null);
  const [restingPose, setRestingPose] = useState<RobotPose | null>(null);
  // A ref, read synchronously, so a release followed at once by a play works.
  const robotHeldRef = useRef(false);
  const [memoryVersion, setMemoryVersion] = useState(0);

  const store = useStore(sessionId);
  const streaks = useStreaks(sessionId);
  const player = useBehaviorPlayer(latestBehavior);
  const { play: playOnRobot, stop: stopBehavior } = player;
  const playBehavior = useCallback(
    (behavior: BehaviorJSON) => {
      if (!robotHeldRef.current) playOnRobot(behavior);
    },
    [playOnRobot],
  );
  const holdRobot = useCallback(
    (held: boolean) => {
      robotHeldRef.current = held;
      if (held) stopBehavior();
    },
    [stopBehavior],
  );
  const speech = useWebSpeech();
  const { speak, cancelSpeech } = speech;

  const greetingRef = useRef<AbortController | null>(null);
  const historyRef = useRef<AbortController | null>(null);
  const turnRef = useRef<AbortController | null>(null);
  // Read when a reply lands, so toggling Voice mid-turn applies to that reply.
  const voiceRepliesRef = useRef(false);

  const updateMessage = useCallback((id: string, update: (message: ChatMessage) => ChatMessage) => {
    setMessages((all) => all.map((message) => (message.id === id ? update(message) : message)));
  }, []);

  /** Play a behavior on the robot and, if enabled, read its line aloud. */
  const perform = useCallback(
    (behavior: BehaviorJSON, dialogue: string) => {
      if (!robotHeldRef.current) setLatestBehavior(behavior);
      if (voiceRepliesRef.current && !soundSynth.getSnapshot().muted) speak(dialogue || behavior.dialogue);
    },
    [speak],
  );

  const sayAloud = useCallback(
    (line: string) => {
      if (voiceRepliesRef.current && !soundSynth.getSnapshot().muted) speak(line);
    },
    [speak],
  );

  const notifyMemoryChanged = useCallback(() => setMemoryVersion((version) => version + 1), []);

  const addMessage = useCallback((message: Omit<ChatMessage, "id">) => {
    const id = newMessageId(message.role);
    setMessages((all) => [...all, { ...message, id }]);
    return id;
  }, []);

  const setVoiceReplies = useCallback(
    (on: boolean) => {
      voiceRepliesRef.current = on;
      setVoiceRepliesState(on);
      writeVoicePreference(on);
      if (!on) cancelSpeech();
    },
    [cancelSpeech],
  );

  // Voice stays on across visits once the student turns it on (read after
  // hydration, so the server's first render and the browser's agree).
  useEffect(() => {
    if (!readVoicePreference()) return;
    voiceRepliesRef.current = true;
    setVoiceRepliesState(true);
  }, []);

  // Mute is the "be quiet" switch: it silences REBOT's voice too.
  useEffect(
    () =>
      soundSynth.subscribe(() => {
        if (soundSynth.getSnapshot().muted) cancelSpeech();
      }),
    [cancelSpeech],
  );

  /** Drop a greeting that has not arrived yet: the student already moved on. */
  const cancelGreeting = useCallback(() => {
    const controller = greetingRef.current;
    if (!controller) return;
    greetingRef.current = null;
    controller.abort();
    setMessages((all) =>
      all.filter((message) => !(message.id === GREETING_MESSAGE_ID && message.status === "pending")),
    );
  }, []);

  type GreetingResult =
    | { ok: true; dialogue: string; validation: ValidationStatus; behavior: BehaviorJSON; topic?: string }
    | { ok: false };
  const onGreeting = useEffectEvent(
    (result: GreetingResult) => {
      if (!result.ok) {
        updateMessage(GREETING_MESSAGE_ID, (m) => ({ ...m, status: "error", text: OFFLINE_GREETING }));
        return;
      }
      updateMessage(GREETING_MESSAGE_ID, (m) => ({
        ...m,
        status: "done",
        text: result.dialogue,
        validation: result.validation,
        topic: result.topic,
      }));
      // Shown as the Study chat's opener, never read aloud: on arrival REBOT
      // says only the short Today welcome (TodayPage). The greeting loads again
      // when the student comes back to /app, and with Voice still on it used to
      // read the whole memory recap aloud.
      if (!robotHeldRef.current) setLatestBehavior(result.behavior);
    },
  );

  // Proactive greeting on load (PRD FR-15). Under StrictMode the first request
  // is aborted and a second one replaces it; only one ever reaches the screen.
  useEffect(() => {
    const controller = new AbortController();
    greetingRef.current = controller;
    getProactiveGreeting(sessionId, controller.signal, timeOfDayFor())
      .then((response) => {
        if (controller.signal.aborted) return;
        onGreeting({
          ok: true,
          dialogue: response.dialogue || response.behavior.dialogue,
          validation: response.validation_status,
          behavior: response.behavior,
          topic: greetingTopic(response.referenced_memories),
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) onGreeting({ ok: false });
      })
      .finally(() => {
        if (greetingRef.current === controller) greetingRef.current = null;
      });
    return () => {
      controller.abort();
      if (greetingRef.current === controller) greetingRef.current = null;
    };
  }, [sessionId]);

  const onHistory = useEffectEvent((turns: ConversationTurn[]) => {
    const history = turns.filter((turn) => turn.content.trim()).map(historyMessage);
    if (history.length === 0) return;
    // Older turns go above everything, including anything typed while they loaded.
    setMessages((all) => [...history, ...all.filter((message) => message.kind !== "history")]);
  });

  // Stored history on load. It is optional: offline, the greeting explains.
  useEffect(() => {
    const controller = new AbortController();
    historyRef.current = controller;
    getConversationTurns(sessionId, DEFAULT_TURNS_LIMIT, controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) onHistory(response.turns ?? []);
      })
      .catch(() => undefined)
      .finally(() => {
        if (historyRef.current === controller) historyRef.current = null;
      });
    return () => {
      controller.abort();
      if (historyRef.current === controller) historyRef.current = null;
    };
  }, [sessionId]);

  // Abort the turn in flight when the session goes away.
  useEffect(() => () => turnRef.current?.abort(), []);

  /** Claim the single turn slot, or return `null` if one is already running. */
  const beginTurn = useCallback(
    (kind: Exclude<BusyState, null>) => {
      if (turnRef.current) return null;
      cancelGreeting();
      const controller = new AbortController();
      turnRef.current = controller;
      setBusy(kind);
      return controller;
    },
    [cancelGreeting],
  );

  const endTurn = useCallback((controller: AbortController) => {
    if (turnRef.current !== controller) return;
    turnRef.current = null;
    setBusy(null);
  }, []);

  const sendMessage = useCallback(
    async (text: string, options?: SendMessageOptions) => {
      const message = text.trim();
      if (!message) return;
      const controller = beginTurn("chat");
      if (!controller) return;

      const socratic = options?.studyMode ?? studyMode;
      const replyId = newMessageId("rebot");
      setMessages((all) => [
        ...all,
        { id: newMessageId("user"), role: "user", kind: "chat", text: message, status: "done" },
        { id: replyId, role: "rebot", kind: "chat", text: "", status: "pending", steps: [], socratic },
      ]);

      // Concise mode omits `study_mode`, exactly like clients from before it existed.
      const context: ChatContext = { time_of_day: timeOfDayFor(), active_tab: "chat" };
      if (socratic) context.study_mode = "socratic";

      try {
        const stream = streamChat(
          {
            session_id: sessionId,
            message,
            mood,
            context,
          },
          controller.signal,
        );
        for await (const event of stream) {
          switch (event.event) {
            case "agent_step": {
              const step = event.data;
              updateMessage(replyId, (m) => ({ ...m, steps: [...(m.steps ?? []), step] }));
              break;
            }
            case "behavior": {
              const { dialogue, behavior, validation_status } = event.data;
              const line = dialogue || behavior.dialogue;
              updateMessage(replyId, (m) => ({ ...m, text: line, validation: validation_status }));
              perform(behavior, line);
              break;
            }
            case "done":
              updateMessage(replyId, (m) => ({ ...m, status: "done" }));
              break;
            case "error":
              // The server hit an unexpected error (it is reachable). Keep a
              // reply that already arrived; otherwise explain.
              updateMessage(replyId, (m) => ({ ...m, status: "error", text: m.text || SERVER_ERROR_REPLY }));
              break;
            case "memory_update":
              // The Memory Dashboard refetches `/v1/memory` when this changes.
              notifyMemoryChanged();
              break;
          }
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        updateMessage(replyId, (m) => ({
          ...m,
          status: "error",
          text: m.text || describeRequestError(error),
        }));
      } finally {
        endTurn(controller);
      }
    },
    [beginTurn, endTurn, mood, notifyMemoryChanged, perform, sessionId, studyMode, updateMessage],
  );

  const surprise = useCallback(async () => {
    const controller = beginTurn("surprise");
    if (!controller) return;

    const replyId = newMessageId("rebot");
    setMessages((all) => [
      ...all,
      { id: newMessageId("user"), role: "user", kind: "surprise", text: "Surprise me!", status: "done" },
      { id: replyId, role: "rebot", kind: "surprise", text: "", status: "pending" },
    ]);

    try {
      const response = await triggerSurprise({ session_id: sessionId, mood }, controller.signal);
      const line = response.dialogue || response.behavior.dialogue;
      updateMessage(replyId, (m) => ({
        ...m,
        status: "done",
        text: line,
        validation: response.validation_status,
      }));
      perform(response.behavior, line);
    } catch (error) {
      if (controller.signal.aborted) return;
      updateMessage(replyId, (m) => ({ ...m, status: "error", text: describeRequestError(error) }));
    } finally {
      endTurn(controller);
    }
  }, [beginTurn, endTurn, mood, perform, sessionId, updateMessage]);

  const clearTranscript = useCallback(() => {
    historyRef.current?.abort();
    historyRef.current = null;
    cancelGreeting();
    // Its finally block frees the turn slot.
    turnRef.current?.abort();
    setMessages([]);
  }, [cancelGreeting]);

  const session = useMemo<RebotSessionValue>(
    () => ({
      sessionId,
      messages,
      busy,
      mood,
      setMood,
      sendMessage,
      studyMode,
      setStudyMode,
      clearTranscript,
      surprise,
      speech,
      voiceReplies,
      setVoiceReplies,
      sayAloud,
      playBehavior,
      stopBehavior,
      setRestingPose,
      holdRobot,
      addMessage,
      editMessage: updateMessage,
      memoryVersion,
      notifyMemoryChanged,
    }),
    [
      sessionId,
      messages,
      busy,
      mood,
      sendMessage,
      studyMode,
      clearTranscript,
      surprise,
      speech,
      voiceReplies,
      setVoiceReplies,
      sayAloud,
      playBehavior,
      stopBehavior,
      holdRobot,
      addMessage,
      updateMessage,
      memoryVersion,
      notifyMemoryChanged,
    ],
  );

  // A playing behavior wins; between behaviors the robot rests in the resting
  // pose if one is set (e.g. `focused` eyes during a focus sprint). While the
  // robot is held, no new behavior starts, so the resting pose shows.
  const pose = player.status === "playing" || !restingPose ? player.pose : restingPose;
  // REBOT "talks" while a behavior with dialogue plays and while the voice plays.
  const speaking = player.speaking || speech.speaking;
  const robot = useMemo<RebotRobotValue>(() => ({ pose, speaking }), [pose, speaking]);

  return (
    <SessionContext.Provider value={session}>
      <RobotContext.Provider value={robot}>
        <StoreContext.Provider value={store}>
          <StreaksContext.Provider value={streaks}>{children}</StreaksContext.Provider>
        </StoreContext.Provider>
      </RobotContext.Provider>
    </SessionContext.Provider>
  );
}

export function useRebotSession(): RebotSessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useRebotSession must be used inside <RebotSessionProvider>.");
  return value;
}

/** Store wallet, wardrobe and preview (see `@/lib/useStore`). */
export function useRebotStore(): StoreValue {
  const value = useContext(StoreContext);
  if (!value) throw new Error("useRebotStore must be used inside <RebotSessionProvider>.");
  return value;
}

/** Daily 60-minute goal and streak (see `@/lib/useStreaks`). */
export function useRebotStreaks(): StreaksValue {
  const value = useContext(StreaksContext);
  if (!value) throw new Error("useRebotStreaks must be used inside <RebotSessionProvider>.");
  return value;
}

export function useRebotRobot(): RebotRobotValue {
  const value = useContext(RobotContext);
  if (!value) throw new Error("useRebotRobot must be used inside <RebotSessionProvider>.");
  return value;
}
