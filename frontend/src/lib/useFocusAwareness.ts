"use client";

/**
 * Focus Awareness in the app (#61): Focus Cam -> check-in engine -> REVA.
 *
 * When the engine decides to check in, REVA asks once, in the same words
 * everywhere: the line comes from `POST /v1/focus/awareness/checkin` (or her
 * offline line within 8 s), goes into the Study chat with its buttons, shows
 * beside REVA on Focus (and as a small card on other pages), plays her
 * expression and is read aloud when Voice is on.
 *
 * The buttons act at once: "Play a game" opens Games, "Short rest" / "Just a
 * break" / "Stretch break" start the Study card's Break window, and every
 * answer sets the engine's quiet time. Then REVA replies (again from the
 * backend, or offline), and after a break or a game she welcomes the
 * student back.
 *
 * Breaks and games pause everything: the engine forgets what it saw and the
 * camera turns off until they end.
 */

import { createContext, useCallback, useContext, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import type { ChatMessage } from "@/components/RevaSession";
import { logAwarenessCheckin, requestAwarenessCheckin, updateAwarenessSettings, getAwarenessSettings } from "@/lib/api";
import {
  AWARENESS_TIMING,
  cacheThresholds,
  engineConfigFor,
  readCachedThresholds,
  sanitizeThresholds,
  type CheckInFamily,
} from "@/lib/awarenessConfig";
import { CheckInEngine, type AwarenessSignalEvent, type CheckIn, type CheckInSignal, type EngineEvent } from "@/lib/checkInEngine";
import { createFocusCamDetector, FocusCamError, type FocusCamDetector } from "@/lib/focusCamDetector";
import { FOCUS_CHECKIN_BEHAVIOR, SAFE_FALLBACK_BEHAVIOR } from "@/lib/sampleBehaviors";
import { localDay } from "@/lib/useStreaks";
import type {
  AwarenessAction,
  AwarenessQuickReply,
  AwarenessSignal,
  BehaviorJSON,
  ValidationStatus,
} from "@/types/reva";

// ---------------------------------------------------------------------------
// Words and buttons for when the backend can't be reached (they mirror its
// offline lines in backend/app/services/reva_service.py).
// ---------------------------------------------------------------------------

const NOT_RIGHT: AwarenessQuickReply = { id: "false_alarm", label: "That's not right", action: "false_alarm" };

const REPLIES_FOR: Record<CheckInFamily, AwarenessQuickReply[]> = {
  drowsy: [
    { id: "stretch", label: "Stretch break", action: "stretch" },
    { id: "play_game", label: "Play a game", action: "play_game" },
    { id: "short_rest", label: "Short rest", action: "short_rest", duration_minutes: 10 },
    { id: "im_fine", label: "I'm fine", action: "im_fine" },
    NOT_RIGHT,
  ],
  phone: [
    { id: "studying", label: "Studying", action: "studying" },
    { id: "just_a_break", label: "Just a break", action: "just_a_break", duration_minutes: 5 },
    { id: "not_now", label: "Not now", action: "not_now" },
    NOT_RIGHT,
  ],
  site: [
    { id: "studying", label: "Studying", action: "studying" },
    { id: "just_a_break", label: "Just a break", action: "just_a_break", duration_minutes: 5 },
    { id: "not_now", label: "Not now", action: "not_now" },
    NOT_RIGHT,
  ],
  head_turned: [
    { id: "im_fine", label: "I'm fine", action: "im_fine" },
    { id: "short_rest", label: "Short rest", action: "short_rest", duration_minutes: 5 },
    { id: "not_now", label: "Not now", action: "not_now" },
    NOT_RIGHT,
  ],
  away: [
    { id: "im_fine", label: "I'm fine", action: "im_fine" },
    { id: "short_rest", label: "Short rest", action: "short_rest", duration_minutes: 5 },
    { id: "not_now", label: "Not now", action: "not_now" },
    NOT_RIGHT,
  ],
};

export function offlineCheckInLine(signal: CheckInSignal, host?: string): string {
  switch (signal) {
    case "drowsy":
    case "yawning":
      return "You look a little sleepy. Want a quick stretch, a 2-minute round in Games, or a short rest?";
    case "phone":
      return "Looks like you're on your phone for a bit. Studying, or a little break?";
    case "site_check":
      return `I see you're on ${host || "another site"}. Is this for studying, or a little break?`;
    case "tab_left":
      return "Looks like you stepped away from this tab, all good?";
    case "head_turned":
    case "away":
      return "Everything okay? Take your time, I'll be here.";
  }
}

export function offlineReplyLine(action: AwarenessAction): string {
  switch (action) {
    case "false_alarm":
      return "Oops, my bad! Thanks for letting me know—carrying on!";
    case "studying":
    case "im_fine":
      return "Awesome, thanks for letting me know! I'll keep things quiet for a while.";
    case "just_a_break":
    case "short_rest":
    case "stretch":
      return "Sounds good—enjoy your breather, and I'll be right here when you're back.";
    case "play_game":
      return "Have fun resetting in Games! I'll pause check-ins while you play.";
    case "not_now":
      return "No worries at all—I'll give you space. Carry on whenever you're ready.";
    case "allowlist_yes":
      return "Got it! I'll treat that site as a study site for you.";
    case "allowlist_no":
      return "No problem—just for this session, carry on!";
  }
}

export const CAM_ON_LINE = "I'm here with you. I'll only nudge you if you look like you need it.";
export const WELCOME_BACK_LINE = "Welcome back! Ready to jump in?";
export const GAME_RETURN_LINE = "Fresh brain! Ready to continue?";

/** Saved (benign, no URLs) after "That's not right", so REVA's agents can adjust. */
const TUNING_HINT: Record<CheckInFamily, string> = {
  drowsy: "often reads with head down",
  phone: "often uses phone for study",
  site: "often uses other sites for study",
  head_turned: "often looks away while thinking",
  away: "often steps away briefly",
};

/** Break lengths for break buttons without one ("Stretch break" is the Break window's shortest). */
function breakMinutesFor(reply: AwarenessQuickReply): number | null {
  if (reply.duration_minutes && reply.duration_minutes > 0) return reply.duration_minutes;
  switch (reply.action) {
    case "stretch":
      return 2;
    case "short_rest":
      return 10;
    case "just_a_break":
      return 5;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Consent (remembered on this device only)
// ---------------------------------------------------------------------------

export const FOCUS_CAM_CONSENT_KEY = "reva:focus-cam-consent";
const CONSENT_VERSION = "v1";

export function hasFocusCamConsent(): boolean {
  try {
    return window.localStorage.getItem(FOCUS_CAM_CONSENT_KEY) === CONSENT_VERSION;
  } catch {
    return false; // Blocked storage: ask every time.
  }
}

function saveFocusCamConsent(): void {
  try {
    window.localStorage.setItem(FOCUS_CAM_CONSENT_KEY, CONSENT_VERSION);
  } catch {
    // Not remembered: the dialog shows again next time, which is the safe side.
  }
}

// ---------------------------------------------------------------------------
// The controller
// ---------------------------------------------------------------------------

/**
 * - `off`: the camera is off (the default).
 * - `starting`: opening the camera / loading the model.
 * - `on`: analysing.
 * - `paused`: the student paused it.
 * - `auto_paused`: a break or a game is on; it comes back afterwards.
 */
export type FocusCamState = "off" | "starting" | "on" | "paused" | "auto_paused";

/** The question REVA is asking right now, if any. */
export interface ActiveCheckIn {
  messageId: string;
  text: string;
  replies: AwarenessQuickReply[];
  family: CheckInFamily;
  signal: CheckInSignal;
  host?: string;
}

export interface FocusAwarenessValue {
  camState: FocusCamState;
  /** Why the camera couldn't start, in plain words. */
  camError: string | null;
  /** What paused check-ins, if anything. */
  pausedFor: "break" | "game" | null;
  /** The student has agreed to the Focus Cam explanation on this device. */
  hasConsent: () => boolean;
  giveConsent: () => void;
  /** Turn Focus Cam on (after consent). */
  turnOn: () => Promise<void>;
  pause: () => void;
  resume: () => void;
  turnOff: () => void;
  checkIn: ActiveCheckIn | null;
  /** The student picked one of the check-in's buttons. */
  respond: (reply: AwarenessQuickReply) => void;
}

export interface FocusAwarenessDeps {
  sessionId: string;
  /** A chat turn is streaming: REVA doesn't interrupt it. */
  busy: boolean;
  pausedFor: "break" | "game" | null;
  minutesStudiedToday: number;
  addMessage: (message: Omit<ChatMessage, "id">) => string;
  editMessage: (id: string, update: (message: ChatMessage) => ChatMessage) => void;
  playBehavior: (behavior: BehaviorJSON) => void;
  sayAloud: (line: string) => void;
  openTab: ((tab: "games" | "chat") => void) | null;
  requestBreak: (minutes: number) => void;
  /** Tests pass a fake camera. */
  createDetector?: (onSignal: (event: AwarenessSignalEvent) => void, onCameraLost: () => void) => FocusCamDetector;
}

interface Reply {
  text: string;
  replies: AwarenessQuickReply[];
  behavior: BehaviorJSON;
  validation?: ValidationStatus;
}

const CAMERA_LOST_TEXT = "The camera stopped (was it unplugged or switched off?). Focus Cam is off; turn it on again when you're ready.";

function cameraErrorText(error: unknown): string {
  if (error instanceof FocusCamError) {
    switch (error.code) {
      case "permission":
        return "Camera permission is blocked. Allow the camera for this site in your browser, then try again.";
      case "unsupported":
        return "This browser can't share a camera with web pages. Everything else in REVA still works.";
      case "model":
        return "Focus Cam couldn't load its on-device model (are you offline?). Everything else in REVA still works.";
      case "camera":
        return "Focus Cam couldn't open the camera. Is another app using it?";
    }
  }
  return "Focus Cam couldn't start. Everything else in REVA still works.";
}

/** Abort a request after the check-in timeout, so REVA never leaves a student waiting. */
function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AWARENESS_TIMING.checkInRequestTimeoutMs);
  return run(controller.signal).finally(() => clearTimeout(timer));
}

export function useFocusAwarenessController(deps: FocusAwarenessDeps): FocusAwarenessValue {
  const { sessionId, busy, pausedFor } = deps;
  const engineRef = useRef<CheckInEngine | null>(null);
  engineRef.current ??= new CheckInEngine();
  const engine = engineRef.current;
  const detectorRef = useRef<FocusCamDetector | null>(null);

  const [intent, setIntent] = useState<"off" | "on" | "paused">("off");
  const intentRef = useRef(intent);
  const [running, setRunning] = useState(false);
  const [starting, setStarting] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [checkIn, setCheckIn] = useState<ActiveCheckIn | null>(null);
  const checkInRef = useRef<ActiveCheckIn | null>(null);
  const engineCheckInIdRef = useRef<number | null>(null);
  const respondingRef = useRef(false);
  const settingsLoadedRef = useRef(false);
  const checkinsTodayRef = useRef(0);
  /** After a break or game a check-in started, REVA says something kind when it ends. */
  const awaitingRef = useRef<{ kind: "break" | "game"; started: boolean } | null>(null);
  const pausedRef = useRef(pausedFor);
  const busyRef = useRef(busy);
  const depsRef = useRef(deps);
  const mountedRef = useRef(true);

  useEffect(() => {
    depsRef.current = deps;
    busyRef.current = busy;
  });

  const showCheckIn = useCallback((next: ActiveCheckIn | null) => {
    checkInRef.current = next;
    setCheckIn(next);
  }, []);

  const changeIntent = useCallback((next: "off" | "on" | "paused") => {
    intentRef.current = next;
    setIntent(next);
  }, []);

  /** Post a REVA line (with buttons when it asks something) and perform it. */
  const say = useCallback((reply: Reply, open: boolean): string => {
    const { addMessage, playBehavior, sayAloud } = depsRef.current;
    const id = addMessage({
      role: "reva",
      kind: "checkin",
      text: reply.text,
      status: "done",
      validation: reply.validation,
      checkIn: open ? { replies: reply.replies, status: "open" } : undefined,
    });
    playBehavior(reply.behavior);
    sayAloud(reply.text);
    return id;
  }, []);

  const closeCheckInMessage = useCallback(() => {
    const current = checkInRef.current;
    if (!current) return;
    depsRef.current.editMessage(current.messageId, (m) =>
      m.checkIn ? { ...m, checkIn: { ...m.checkIn, status: "closed" } } : m,
    );
    showCheckIn(null);
    engineCheckInIdRef.current = null;
  }, [showCheckIn]);

  /** Ask the backend for REVA's line; her offline line if it is slow or down. */
  const fetchLine = useCallback(
    async (
      signal: AwarenessSignal,
      extra: { duration_sec?: number; host?: string; action?: AwarenessAction; tuning_hint?: string },
      offline: () => Reply,
    ): Promise<Reply & { ok: boolean }> => {
      try {
        const response = await withTimeout((abort) =>
          requestAwarenessCheckin(
            {
              session_id: sessionId,
              signal,
              ...extra,
              checkins_today: Math.min(checkinsTodayRef.current, 1000),
              minutes_studied_today: Math.min(Math.max(0, Math.round(depsRef.current.minutesStudiedToday)), 1440),
              ...localDay(),
            },
            abort,
          ),
        );
        checkinsTodayRef.current = response.checkins_today;
        return {
          ok: true,
          text: response.dialogue || response.behavior.dialogue,
          replies: response.quick_replies ?? [],
          behavior: response.behavior,
          validation: response.validation_status,
        };
      } catch {
        return { ok: false, ...offline() };
      }
    },
    [sessionId],
  );

  const announce = useCallback(
    async (signal: "cam_enabled" | "welcome_back") => {
      const line = signal === "cam_enabled" ? CAM_ON_LINE : WELCOME_BACK_LINE;
      const reply = await fetchLine(signal, {}, () => ({
        text: line,
        replies: [],
        behavior: { ...SAFE_FALLBACK_BEHAVIOR, dialogue: line },
      }));
      if (mountedRef.current) say(reply, false);
    },
    [fetchLine, say],
  );

  const ask = useCallback(
    async (opened: CheckIn) => {
      const reply = await fetchLine(opened.signal, { duration_sec: opened.durationSec, host: opened.host }, () => {
        const text = offlineCheckInLine(opened.signal, opened.host);
        return { text, replies: REPLIES_FOR[opened.family], behavior: { ...FOCUS_CHECKIN_BEHAVIOR, dialogue: text } };
      });
      // It may have closed meanwhile (the student came back), or Focus Cam was turned off,
      // paused or auto-paused for a break or game: then there's nothing to ask.
      const stillAsking =
        mountedRef.current &&
        intentRef.current === "on" &&
        pausedRef.current === null &&
        engine.openCheckIn?.id === opened.id;
      if (!stillAsking) return;
      if (!reply.ok) {
        // Shown from REVA's offline lines: still count it today, if the backend is back.
        void logAwarenessCheckin({ session_id: sessionId, increment_checkin: true, ...localDay() })
          .then((logged) => (checkinsTodayRef.current = logged.checkins_today))
          .catch(() => {});
      }
      const replies = reply.replies.length > 0 ? reply.replies : REPLIES_FOR[opened.family];
      // A follow-up from an earlier check-in (e.g. the allowlist offer) may still be open:
      // close it so only the newest question has working buttons.
      if (checkInRef.current) closeCheckInMessage();
      const messageId = say({ ...reply, replies }, true);
      engineCheckInIdRef.current = opened.id;
      showCheckIn({ messageId, text: reply.text, replies, family: opened.family, signal: opened.signal, host: opened.host });
    },
    [closeCheckInMessage, engine, fetchLine, say, sessionId, showCheckIn],
  );

  const handleEvent = useCallback(
    (event: EngineEvent) => {
      // A new question replaces any "welcome back after the break/game" still waiting.
      if (event.kind === "check_in") {
        awaitingRef.current = null;
        void ask(event.checkIn);
        return;
      }
      if (engineCheckInIdRef.current === event.checkIn.id) closeCheckInMessage();
      if (event.kind === "welcome_back") void announce("welcome_back");
    },
    [announce, ask, closeCheckInMessage],
  );

  const respond = useCallback(
    (reply: AwarenessQuickReply) => {
      const current = checkInRef.current;
      if (!current || respondingRef.current) return;
      if (!current.replies.some((r) => r.id === reply.id)) return;
      respondingRef.current = true;
      engine.respond(reply.action, Date.now());
      closeCheckInMessage();
      const { addMessage, openTab, requestBreak } = depsRef.current;
      addMessage({ role: "user", kind: "checkin", text: reply.label, status: "done" });

      // Act at once; REVA's reply follows.
      const breakMinutes = breakMinutesFor(reply);
      if (reply.action === "play_game") {
        awaitingRef.current = { kind: "game", started: false };
        openTab?.("games");
      } else if (breakMinutes !== null) {
        awaitingRef.current = { kind: "break", started: false };
        requestBreak(breakMinutes);
        openTab?.("chat");
      }

      const tuningHint = reply.action === "false_alarm" ? TUNING_HINT[current.family] : undefined;
      void fetchLine(
        current.signal,
        { action: reply.action, host: reply.host ?? current.host, tuning_hint: tuningHint },
        () => {
          const text = offlineReplyLine(reply.action);
          return { text, replies: [], behavior: { ...SAFE_FALLBACK_BEHAVIOR, dialogue: text } };
        },
      )
        .then((answer) => {
          if (!answer.ok && tuningHint) {
            void logAwarenessCheckin({
              session_id: sessionId,
              increment_checkin: false,
              tuning_hint: tuningHint,
              ...localDay(),
            }).catch(() => {});
          }
          if (!mountedRef.current) return;
          // A follow-up question (e.g. "Add it to your allowlist?") keeps its own buttons.
          const followUp = answer.replies.length > 0;
          const messageId = say(answer, followUp);
          if (followUp) {
            showCheckIn({ ...current, messageId, text: answer.text, replies: answer.replies });
          }
        })
        .finally(() => {
          respondingRef.current = false;
        });
    },
    [closeCheckInMessage, engine, fetchLine, say, sessionId, showCheckIn],
  );

  /** Load the thresholds once (backend, else the last saved copy, else defaults). */
  const loadSettings = useCallback(async () => {
    if (settingsLoadedRef.current) return;
    try {
      const settings = await withTimeout((abort) => getAwarenessSettings(sessionId, localDay(), abort));
      const thresholds = sanitizeThresholds(settings.thresholds);
      cacheThresholds(thresholds);
      engine.setConfig(engineConfigFor(thresholds));
      checkinsTodayRef.current = settings.checkins_today ?? 0;
      settingsLoadedRef.current = true;
    } catch {
      engine.setConfig(engineConfigFor(readCachedThresholds()));
    }
  }, [engine, sessionId]);

  /** Set below, once turnOff exists. */
  const cameraLostRef = useRef<() => void>(() => {});
  const detector = useCallback((): FocusCamDetector => {
    detectorRef.current ??= (depsRef.current.createDetector ?? defaultDetector)(
      (event) => engine.ingest(event),
      () => cameraLostRef.current(),
    );
    return detectorRef.current;
  }, [engine]);

  /** Only the latest startCamera() call updates the card. */
  const startTokenRef = useRef(0);
  /** Turn on asked for REVA's hello; the first start that gets the camera running says it. */
  const helloDueRef = useRef(false);
  const saveEnabled = useCallback(
    (enabled: boolean) => {
      void updateAwarenessSettings({ session_id: sessionId, focus_cam_enabled: enabled, ...localDay() }).catch(() => {});
    },
    [sessionId],
  );
  const startCamera = useCallback(async (): Promise<boolean> => {
    const token = ++startTokenRef.current;
    const latest = () => mountedRef.current && token === startTokenRef.current;
    setStarting(true);
    setCamError(null);
    try {
      await detector().start();
      if (!latest()) return false;
      // Turned off, or a break began, while the camera was opening.
      if (intentRef.current !== "on" || pausedRef.current || !detector().running) {
        if (intentRef.current !== "on" || pausedRef.current) detector().stop();
        return false;
      }
      setRunning(true);
      if (helloDueRef.current) {
        helloDueRef.current = false;
        saveEnabled(true);
        void announce("cam_enabled");
      }
      return true;
    } catch (error) {
      if (!latest()) return false;
      setCamError(cameraErrorText(error));
      changeIntent("off");
      return false;
    } finally {
      if (latest()) setStarting(false);
    }
  }, [announce, changeIntent, detector, saveEnabled]);

  const stopCamera = useCallback(() => {
    detectorRef.current?.stop();
    engine.clearSignals();
    setRunning(false);
  }, [engine]);

  /** Bumped by every Turn on and Turn off, so only the latest Turn on carries on after an await. */
  const turnOnTokenRef = useRef(0);

  const turnOn = useCallback(async () => {
    if (intentRef.current === "on" || !hasFocusCamConsent()) return;
    const token = ++turnOnTokenRef.current;
    changeIntent("on");
    setCamError(null);
    await loadSettings();
    // Turn off (and maybe Turn on again) may have been pressed while settings loaded:
    // then a newer call owns the switch, and this one stops here. (A function, so the ref
    // is read again after the await instead of TypeScript reusing its earlier narrowing.)
    const stillOurs = (): boolean => token === turnOnTokenRef.current && intentRef.current === "on";
    if (!stillOurs()) return;
    // The first start that gets the camera running saves "on" and says hello.
    helloDueRef.current = true;
    // During a break or game it stays switched on and starts once that ends.
    if (pausedRef.current) {
      saveEnabled(true);
      return;
    }
    await startCamera();
  }, [changeIntent, loadSettings, saveEnabled, startCamera]);

  const turnOff = useCallback(() => {
    const was = intentRef.current;
    turnOnTokenRef.current++;
    changeIntent("off");
    helloDueRef.current = false;
    stopCamera();
    setCamError(null);
    if (was !== "off") saveEnabled(false);
  }, [changeIntent, saveEnabled, stopCamera]);

  // The camera went away by itself (unplugged, permission taken back): the light
  // is off, so Focus Cam shows as off, with a word about why.
  useEffect(() => {
    cameraLostRef.current = () => {
      if (!mountedRef.current) return;
      turnOff();
      setCamError(CAMERA_LOST_TEXT);
    };
  }, [turnOff]);

  const pause = useCallback(() => {
    if (intentRef.current !== "on") return;
    changeIntent("paused");
    stopCamera();
  }, [changeIntent, stopCamera]);

  const resume = useCallback(() => {
    if (intentRef.current !== "paused") return;
    changeIntent("on");
    if (!pausedRef.current) void startCamera();
  }, [changeIntent, startCamera]);

  const giveConsent = useCallback(() => saveFocusCamConsent(), []);

  // Breaks and games: pause the engine and the camera; afterwards, resume and
  // say something kind if a check-in started it.
  const onPausedChange = useEffectEvent((reason: "break" | "game" | null) => {
    pausedRef.current = reason;
    const awaiting = awaitingRef.current;
    if (reason) {
      engine.pause();
      // Also cancels a camera that is still opening (the first model download takes a while).
      const wasRunning = detectorRef.current?.running;
      detectorRef.current?.stop();
      if (wasRunning) setRunning(false);
      if (awaiting && awaiting.kind === reason) awaiting.started = true;
      return;
    }
    engine.resume();
    if (intentRef.current === "on" && !detectorRef.current?.running) void startCamera();
    if (awaiting?.started) {
      awaitingRef.current = null;
      if (awaiting.kind === "break") {
        void announce("welcome_back");
      } else {
        say({ text: GAME_RETURN_LINE, replies: [], behavior: { ...SAFE_FALLBACK_BEHAVIOR, dialogue: GAME_RETURN_LINE } }, false);
      }
    }
  });
  useEffect(() => {
    onPausedChange(pausedFor);
  }, [pausedFor]);

  // Look at the signals once a second while the camera runs.
  const tick = useEffectEvent(() => {
    if (busyRef.current) return;
    const event = engine.evaluate(Date.now());
    if (event) handleEvent(event);
  });
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(tick, AWARENESS_TIMING.evaluateEveryMs);
    return () => clearInterval(timer);
  }, [running]);

  // Leaving the app: stop every camera track and free the models.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      detectorRef.current?.dispose();
      detectorRef.current = null;
    };
  }, []);

  let camState: FocusCamState;
  if (intent === "off") camState = "off";
  else if (intent === "paused") camState = "paused";
  else if (pausedFor) camState = "auto_paused";
  else camState = running && !starting ? "on" : "starting";

  return useMemo(
    () => ({
      camState,
      camError,
      pausedFor,
      hasConsent: hasFocusCamConsent,
      giveConsent,
      turnOn,
      pause,
      resume,
      turnOff,
      checkIn,
      respond,
    }),
    [camState, camError, pausedFor, giveConsent, turnOn, pause, resume, turnOff, checkIn, respond],
  );
}

function defaultDetector(onSignal: (event: AwarenessSignalEvent) => void, onCameraLost: () => void): FocusCamDetector {
  return createFocusCamDetector({ onSignal, onCameraLost });
}

export const FocusAwarenessContext = createContext<FocusAwarenessValue | null>(null);

/** Focus Awareness, or `null` outside the app shell (panels rendered alone in tests). */
export function useFocusAwareness(): FocusAwarenessValue | null {
  return useContext(FocusAwarenessContext);
}
