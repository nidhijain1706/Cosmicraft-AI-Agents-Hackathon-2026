"use client";

/**
 * Focus Awareness in the app: Focus Cam (#61) and Screen Watch (#62) ->
 * check-in engine -> REBOT.
 *
 * When the engine decides to check in, REBOT asks once, in the same words
 * everywhere: the line comes from `POST /v1/focus/awareness/checkin` (or her
 * offline line within 8 s), goes into the Study chat with its buttons, shows
 * beside REBOT on Focus (and as a small card on other pages), plays her
 * expression and is read aloud when Voice is on.
 *
 * The buttons act at once: "Play a game" opens Games, "Short rest" / "Just a
 * break" / "Stretch break" start the Study card's Break window, and every
 * answer sets the engine's quiet time. Then REBOT replies (again from the
 * backend, or offline), and after a break or a game she welcomes the
 * student back.
 *
 * Breaks and games pause everything: the engine forgets what it saw, and
 * the camera and Screen Watch turn off until they end.
 *
 * Screen Watch: after "Studying" on the same site twice in one visit, REBOT
 * offers to put it on the allowlist. A site check-in soon after a break
 * counts as drifting; from the second time, REBOT escalates gently instead of
 * asking again (encouragement, then a game, then a lighter topic or rest).
 */

import { createContext, useCallback, useContext, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import type { ChatMessage } from "@/components/RebotSession";
import { logAwarenessCheckin, requestAwarenessCheckin, updateAwarenessSettings, getAwarenessSettings } from "@/lib/api";
import {
  AWARENESS_TIMING,
  cacheThresholds,
  DEFAULT_AWARENESS_THRESHOLDS,
  engineConfigFor,
  readCachedThresholds,
  sanitizeThresholds,
  type CheckInFamily,
} from "@/lib/awarenessConfig";
import {
  CheckInEngine,
  checkInSource,
  type AwarenessSignalEvent,
  type CheckIn,
  type CheckInSignal,
  type EngineEvent,
} from "@/lib/checkInEngine";
import { backgroundInterval } from "@/lib/backgroundInterval";
import { createFocusCamDetector, FocusCamError, type FocusCamDetector } from "@/lib/focusCamDetector";
import { createScreenWatcher, type ScreenWatcher, type ScreenWatchMode } from "@/lib/screenWatcher";
import {
  cacheSiteLists,
  categorizeHost,
  readCachedSiteLists,
  sanitizeSiteList,
  withStudySite,
  type SiteLists,
} from "@/lib/siteLists";
import { FOCUS_CHECKIN_BEHAVIOR, SAFE_FALLBACK_BEHAVIOR } from "@/lib/sampleBehaviors";
import { localDay } from "@/lib/useStreaks";
import type {
  AwarenessAction,
  AwarenessQuickReply,
  AwarenessSignal,
  BehaviorJSON,
  ValidationStatus,
} from "@/types/rebot";

// ---------------------------------------------------------------------------
// Words and buttons for when the backend can't be reached (they mirror its
// offline lines in backend/app/services/rebot_service.py).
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

/** Gentle escalation after drifting again after a break (mirrors the backend's three steps). */
export function offlineDriftLine(driftCount: number): string {
  switch ((Math.max(1, driftCount) - 1) % 3) {
    case 0:
      return "You've already done a lot today! Want to ease back in together, or take a short breather?";
    case 1:
      return "Feeling a bit scattered? A quick 2-minute round in Games might help reset!";
    default:
      return "Totally okay to switch gears—want a lighter topic in Study, or should we take a real rest for now?";
  }
}

const DRIFT_REPLIES: AwarenessQuickReply[] = [
  { id: "play_game", label: "Play a game", action: "play_game" },
  { id: "short_rest", label: "Short rest", action: "short_rest", duration_minutes: 10 },
  { id: "im_fine", label: "I'm fine", action: "im_fine" },
];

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

/** Saved (benign, no URLs) after "That's not right", so REBOT's agents can adjust. */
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

export const FOCUS_CAM_CONSENT_KEY = "rebot:focus-cam-consent";
export const SCREEN_WATCH_CONSENT_KEY = "rebot:screen-watch-consent";
const CONSENT_VERSION = "v1";

function hasConsent(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === CONSENT_VERSION;
  } catch {
    return false; // Blocked storage: ask every time.
  }
}

function saveConsent(key: string): void {
  try {
    window.localStorage.setItem(key, CONSENT_VERSION);
  } catch {
    // Not remembered: the dialog shows again next time, which is the safe side.
  }
}

export const hasFocusCamConsent = (): boolean => hasConsent(FOCUS_CAM_CONSENT_KEY);
export const hasScreenWatchConsent = (): boolean => hasConsent(SCREEN_WATCH_CONSENT_KEY);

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

/** Screen Watch: like Focus Cam, without a slow start. */
export type ScreenWatchState = "off" | "on" | "paused" | "auto_paused";

/** The question REBOT is asking right now, if any. */
export interface ActiveCheckIn {
  messageId: string;
  text: string;
  replies: AwarenessQuickReply[];
  family: CheckInFamily;
  signal: CheckInSignal;
  /** What the backend was asked about: the engine's signal, or `drift_escalate`. */
  apiSignal: AwarenessSignal;
  host?: string;
  /** A follow-up question (e.g. the allowlist offer): when it was asked, so it can lapse. */
  followUpAt?: number;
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

  screenState: ScreenWatchState;
  /** How Screen Watch sees the screen while on: the extension, or only whether REBOT's tab is hidden. */
  screenMode: ScreenWatchMode | null;
  /** How long a distracting site (or time away from the tab) lasts before a check-in: the saved setting. */
  siteThresholdSec: number;
  hasScreenConsent: () => boolean;
  giveScreenConsent: () => void;
  turnOnScreen: () => Promise<void>;
  pauseScreen: () => void;
  resumeScreen: () => void;
  turnOffScreen: () => void;
  /** The allowlist and blocklist, once loaded (`loadSiteLists`). */
  siteLists: SiteLists | null;
  loadSiteLists: () => Promise<void>;
  /** Save edited lists; resolves to an error to show, or `null` when saved. */
  saveSiteLists: (lists: SiteLists) => Promise<string | null>;
}

export interface FocusAwarenessDeps {
  sessionId: string;
  /** A chat turn is streaming: REBOT doesn't interrupt it. */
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
  /** Tests pass a fake extension / page visibility. */
  createScreenWatcher?: (
    onSignal: (event: AwarenessSignalEvent) => void,
    categorize: (hostname: string) => ReturnType<typeof categorizeHost>,
    onModeChange: (mode: ScreenWatchMode) => void,
  ) => ScreenWatcher;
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
        return "This browser can't share a camera with web pages. Everything else in REBOT still works.";
      case "model":
        return "Focus Cam couldn't load its on-device model (are you offline?). Everything else in REBOT still works.";
      case "camera":
        return "Focus Cam couldn't open the camera. Is another app using it?";
    }
  }
  return "Focus Cam couldn't start. Everything else in REBOT still works.";
}

/** Abort a request after the check-in timeout, so REBOT never leaves a student waiting. */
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
  /** After a break or game a check-in started, REBOT says something kind when it ends. */
  const awaitingRef = useRef<{ kind: "break" | "game"; started: boolean } | null>(null);
  const pausedRef = useRef(pausedFor);
  const busyRef = useRef(busy);
  const depsRef = useRef(deps);
  const mountedRef = useRef(true);

  // Screen Watch (#62).
  const watcherRef = useRef<ScreenWatcher | null>(null);
  const [screenIntent, setScreenIntent] = useState<"off" | "on" | "paused">("off");
  const screenIntentRef = useRef(screenIntent);
  const [screenRunning, setScreenRunning] = useState(false);
  const [screenMode, setScreenMode] = useState<ScreenWatchMode | null>(null);
  const [siteLists, setSiteListsState] = useState<SiteLists | null>(null);
  const [siteThresholdSec, setSiteThresholdSec] = useState(DEFAULT_AWARENESS_THRESHOLDS.site_threshold_sec);
  // The setting saved on an earlier visit, read after hydration (the server renders the default).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one read of localStorage after mount
    setSiteThresholdSec(readCachedThresholds().site_threshold_sec);
  }, []);
  const siteListsRef = useRef<SiteLists | null>(null);
  /** "Studying" answers per site, this visit only (never saved: it would be browsing history). */
  const studyCountsRef = useRef(new Map<string, number>());
  /** Sites where the student said "Just this once" to the allowlist offer (this visit only). */
  const declinedHostsRef = useRef(new Set<string>());
  /** When the last break ended, until a site check-in after it counts as drifting. */
  const breakEndedAtRef = useRef<number | null>(null);
  const driftsRef = useRef(0);

  useEffect(() => {
    depsRef.current = deps;
    busyRef.current = busy;
  });

  const showCheckIn = useCallback((next: ActiveCheckIn | null) => {
    checkInRef.current = next;
    setCheckIn(next);
    // The extension shows a badge while REBOT asks (she may be in another tab).
    watcherRef.current?.notifyCheckIn(next !== null);
  }, []);

  const changeIntent = useCallback((next: "off" | "on" | "paused") => {
    intentRef.current = next;
    setIntent(next);
  }, []);

  /** Post a REBOT line (with buttons when it asks something) and perform it. */
  const say = useCallback((reply: Reply, open: boolean): string => {
    const { addMessage, playBehavior, sayAloud } = depsRef.current;
    const id = addMessage({
      role: "rebot",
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

  /** Ask the backend for REBOT's line; her offline line if it is slow or down. */
  const fetchLine = useCallback(
    async (
      signal: AwarenessSignal,
      extra: {
        duration_sec?: number;
        host?: string;
        action?: AwarenessAction;
        tuning_hint?: string;
        drift_count?: number;
        study_confirmations_for_host?: number;
      },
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
      // A site check-in soon after a break: drifting. The second time on, REBOT escalates gently.
      let apiSignal: AwarenessSignal = opened.signal;
      let driftCount: number | undefined;
      const breakEndedAt = breakEndedAtRef.current;
      const driftsBefore = driftsRef.current;
      if (opened.family === "site" && breakEndedAt !== null) {
        breakEndedAtRef.current = null;
        if (Date.now() - breakEndedAt <= AWARENESS_TIMING.driftAfterBreakSec * 1000) {
          driftsRef.current += 1;
          if (driftsRef.current >= 2) {
            apiSignal = "drift_escalate";
            driftCount = driftsRef.current - 1;
          }
        }
      }
      const fallbackReplies = driftCount ? DRIFT_REPLIES : REPLIES_FOR[opened.family];
      const reply = await fetchLine(
        apiSignal,
        { duration_sec: opened.durationSec, host: opened.host, drift_count: driftCount },
        () => {
          const text = driftCount ? offlineDriftLine(driftCount) : offlineCheckInLine(opened.signal, opened.host);
          return { text, replies: fallbackReplies, behavior: { ...FOCUS_CHECKIN_BEHAVIOR, dialogue: text } };
        },
      );
      // It may have closed meanwhile (the student came back), or the source that noticed it
      // (Focus Cam, or Screen Watch for sites) was turned off, paused or auto-paused for a
      // break or game: then there's nothing to ask.
      const sourceOn = (opened.family === "site" ? screenIntentRef.current : intentRef.current) === "on";
      const stillAsking =
        mountedRef.current && sourceOn && pausedRef.current === null && engine.openCheckIn?.id === opened.id;
      if (!stillAsking) {
        // Never shown: let the engine forget it (no quiet time for an unasked question), and
        // don't count it as drifting.
        engine.withdraw(opened.id);
        driftsRef.current = driftsBefore;
        if (breakEndedAtRef.current === null) breakEndedAtRef.current = breakEndedAt;
        return;
      }
      if (!reply.ok) {
        // Shown from REBOT's offline lines: still count it today, if the backend is back.
        void logAwarenessCheckin({ session_id: sessionId, increment_checkin: true, ...localDay() })
          .then((logged) => (checkinsTodayRef.current = logged.checkins_today))
          .catch(() => {});
      }
      const replies = reply.replies.length > 0 ? reply.replies : fallbackReplies;
      // A follow-up from an earlier check-in (e.g. the allowlist offer) may still be open:
      // close it so only the newest question has working buttons.
      if (checkInRef.current) closeCheckInMessage();
      const messageId = say({ ...reply, replies }, true);
      engineCheckInIdRef.current = opened.id;
      showCheckIn({
        messageId,
        text: reply.text,
        replies,
        family: opened.family,
        signal: opened.signal,
        apiSignal,
        host: opened.host,
      });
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

      // Act at once; REBOT's reply follows.
      const breakMinutes = breakMinutesFor(reply);
      if (reply.action === "play_game") {
        awaitingRef.current = { kind: "game", started: false };
        openTab?.("games");
      } else if (breakMinutes !== null) {
        awaitingRef.current = { kind: "break", started: false };
        requestBreak(breakMinutes);
        openTab?.("chat");
      }

      const host = reply.host ?? current.host;
      // "Studying" on the same site again: from the second time, the backend offers the allowlist.
      let studyConfirmations: number | undefined;
      // After "Just this once", REBOT doesn't offer the allowlist for that site again this visit.
      if (reply.action === "studying" && current.family === "site" && host && !declinedHostsRef.current.has(host)) {
        studyConfirmations = (studyCountsRef.current.get(host) ?? 0) + 1;
        studyCountsRef.current.set(host, studyConfirmations);
      }
      if (reply.action === "allowlist_no" && host) {
        studyCountsRef.current.delete(host);
        declinedHostsRef.current.add(host);
      }
      if (reply.action === "allowlist_yes" && host) {
        // The backend adds it too; this way the site counts as study right away.
        studyCountsRef.current.delete(host);
        const lists = withStudySite(siteListsRef.current ?? readCachedSiteLists(), host);
        siteListsRef.current = lists;
        setSiteListsState(lists);
        cacheSiteLists(lists);
        watcherRef.current?.recategorize();
      }

      const tuningHint = reply.action === "false_alarm" ? TUNING_HINT[current.family] : undefined;
      void fetchLine(
        current.apiSignal,
        { action: reply.action, host, tuning_hint: tuningHint, study_confirmations_for_host: studyConfirmations },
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
            showCheckIn({ ...current, messageId, text: answer.text, replies: answer.replies, followUpAt: Date.now() });
          }
        })
        .finally(() => {
          respondingRef.current = false;
        });
    },
    [closeCheckInMessage, engine, fetchLine, say, sessionId, showCheckIn],
  );

  const applySiteLists = useCallback((lists: SiteLists) => {
    siteListsRef.current = lists;
    setSiteListsState(lists);
    watcherRef.current?.recategorize();
  }, []);

  /** Load the thresholds and site lists once (backend, else the last saved copy, else defaults). */
  const loadSettings = useCallback(async () => {
    if (settingsLoadedRef.current) return;
    try {
      const settings = await withTimeout((abort) => getAwarenessSettings(sessionId, localDay(), abort));
      const thresholds = sanitizeThresholds(settings.thresholds);
      cacheThresholds(thresholds);
      engine.setConfig(engineConfigFor(thresholds));
      setSiteThresholdSec(thresholds.site_threshold_sec);
      checkinsTodayRef.current = settings.checkins_today ?? 0;
      const lists = { allowlist: sanitizeSiteList(settings.allowlist), blocklist: sanitizeSiteList(settings.blocklist) };
      cacheSiteLists(lists);
      applySiteLists(lists);
      settingsLoadedRef.current = true;
    } catch {
      const cached = readCachedThresholds();
      engine.setConfig(engineConfigFor(cached));
      setSiteThresholdSec(cached.site_threshold_sec);
      applySiteLists(siteListsRef.current ?? readCachedSiteLists());
    }
  }, [applySiteLists, engine, sessionId]);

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
  /** Turn on asked for REBOT's hello; the first start that gets the camera running says it. */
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

  /** A source stopped: its question (or follow-up) on screen is about nothing REBOT watches now. */
  const closeCheckInFrom = useCallback(
    (source?: "camera" | "screen") => {
      const current = checkInRef.current;
      if (current && (source === undefined || checkInSource(current) === source)) closeCheckInMessage();
    },
    [closeCheckInMessage],
  );

  const stopCamera = useCallback(() => {
    detectorRef.current?.stop();
    engine.clearSignals("camera");
    closeCheckInFrom("camera");
    setRunning(false);
  }, [closeCheckInFrom, engine]);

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

  const giveConsent = useCallback(() => saveConsent(FOCUS_CAM_CONSENT_KEY), []);

  // -------------------------------------------------------------------------
  // Screen Watch (#62)
  // -------------------------------------------------------------------------

  const changeScreenIntent = useCallback((next: "off" | "on" | "paused") => {
    screenIntentRef.current = next;
    setScreenIntent(next);
  }, []);

  const watcher = useCallback((): ScreenWatcher => {
    const categorize = (hostname: string) =>
      categorizeHost(hostname, siteListsRef.current ?? readCachedSiteLists(), window.location.hostname);
    const onModeChange = (mode: ScreenWatchMode) => {
      if (mountedRef.current) setScreenMode(mode);
    };
    watcherRef.current ??= (depsRef.current.createScreenWatcher ?? defaultScreenWatcher)(
      (event) => engine.ingest(event),
      categorize,
      onModeChange,
    );
    return watcherRef.current;
  }, [engine]);

  const startScreen = useCallback(() => {
    const w = watcher();
    w.start();
    if (checkInRef.current) w.notifyCheckIn(true);
    setScreenRunning(true);
  }, [watcher]);

  const stopScreen = useCallback(() => {
    watcherRef.current?.stop();
    engine.clearSignals("screen");
    closeCheckInFrom("screen");
    setScreenRunning(false);
    setScreenMode(null);
  }, [closeCheckInFrom, engine]);

  const saveScreenEnabled = useCallback(
    (enabled: boolean) => {
      void updateAwarenessSettings({ session_id: sessionId, screen_watch_enabled: enabled, ...localDay() }).catch(() => {});
    },
    [sessionId],
  );

  const screenTokenRef = useRef(0);
  const turnOnScreen = useCallback(async () => {
    if (screenIntentRef.current === "on" || !hasScreenWatchConsent()) return;
    const token = ++screenTokenRef.current;
    changeScreenIntent("on");
    await loadSettings();
    // Turned off (or on again) while the lists loaded: the newer call carries on.
    const stillOurs = (): boolean => token === screenTokenRef.current && screenIntentRef.current === "on";
    if (!stillOurs() || !mountedRef.current) return;
    saveScreenEnabled(true);
    // During a break or game it stays switched on and starts once that ends.
    if (!pausedRef.current) startScreen();
  }, [changeScreenIntent, loadSettings, saveScreenEnabled, startScreen]);

  const turnOffScreen = useCallback(() => {
    const was = screenIntentRef.current;
    screenTokenRef.current++;
    changeScreenIntent("off");
    stopScreen();
    if (was !== "off") saveScreenEnabled(false);
  }, [changeScreenIntent, saveScreenEnabled, stopScreen]);

  const pauseScreen = useCallback(() => {
    if (screenIntentRef.current !== "on") return;
    changeScreenIntent("paused");
    stopScreen();
  }, [changeScreenIntent, stopScreen]);

  const resumeScreen = useCallback(() => {
    if (screenIntentRef.current !== "paused") return;
    changeScreenIntent("on");
    if (!pausedRef.current) startScreen();
  }, [changeScreenIntent, startScreen]);

  const giveScreenConsent = useCallback(() => saveConsent(SCREEN_WATCH_CONSENT_KEY), []);

  const saveSiteLists = useCallback(
    async (lists: SiteLists): Promise<string | null> => {
      try {
        const saved = await withTimeout((abort) =>
          updateAwarenessSettings(
            { session_id: sessionId, allowlist: lists.allowlist, blocklist: lists.blocklist, ...localDay() },
            abort,
          ),
        );
        const next = { allowlist: sanitizeSiteList(saved.allowlist), blocklist: sanitizeSiteList(saved.blocklist) };
        cacheSiteLists(next);
        if (mountedRef.current) applySiteLists(next);
        return null;
      } catch {
        return "Couldn't save your site lists (is REBOT's server running?). Nothing changed; try again in a moment.";
      }
    },
    [applySiteLists, sessionId],
  );

  // Breaks and games: pause the engine and the camera; afterwards, resume and
  // say something kind if a check-in started it.
  const onPausedChange = useEffectEvent((reason: "break" | "game" | null) => {
    const was = pausedRef.current;
    pausedRef.current = reason;
    const awaiting = awaitingRef.current;
    if (reason) {
      engine.pause();
      closeCheckInFrom();
      // Also cancels a camera that is still opening (the first model download takes a while).
      const wasRunning = detectorRef.current?.running;
      detectorRef.current?.stop();
      if (wasRunning) setRunning(false);
      if (watcherRef.current?.running) {
        watcherRef.current.stop();
        setScreenRunning(false);
        setScreenMode(null);
      }
      if (awaiting && awaiting.kind === reason) awaiting.started = true;
      return;
    }
    engine.resume();
    if (was === "break") breakEndedAtRef.current = Date.now();
    if (intentRef.current === "on" && !detectorRef.current?.running) void startCamera();
    if (screenIntentRef.current === "on" && !watcherRef.current?.running) startScreen();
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

  // Look at the signals once a second while the camera or Screen Watch runs (on a clock that
  // keeps time while REBOT's tab is hidden, which is when Screen Watch matters most).
  const watching = running || screenRunning;
  const tick = useEffectEvent(() => {
    if (busyRef.current) return;
    // A follow-up (the engine doesn't track it) lapses like any unanswered question.
    const followUpAt = checkInRef.current?.followUpAt;
    if (followUpAt !== undefined && Date.now() - followUpAt >= engine.expirySec * 1000) closeCheckInMessage();
    const event = engine.evaluate(Date.now());
    if (event) handleEvent(event);
  });
  useEffect(() => {
    if (!watching) return;
    return backgroundInterval(tick, AWARENESS_TIMING.evaluateEveryMs);
  }, [watching]);

  // Leaving the app: stop every camera track, free the models, let go of the extension.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      detectorRef.current?.dispose();
      detectorRef.current = null;
      watcherRef.current?.stop();
      watcherRef.current = null;
    };
  }, []);

  let camState: FocusCamState;
  if (intent === "off") camState = "off";
  else if (intent === "paused") camState = "paused";
  else if (pausedFor) camState = "auto_paused";
  else camState = running && !starting ? "on" : "starting";

  let screenState: ScreenWatchState;
  if (screenIntent === "off") screenState = "off";
  else if (screenIntent === "paused") screenState = "paused";
  else screenState = pausedFor ? "auto_paused" : "on";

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
      screenState,
      screenMode: screenState === "on" ? screenMode : null,
      siteThresholdSec,
      hasScreenConsent: hasScreenWatchConsent,
      giveScreenConsent,
      turnOnScreen,
      pauseScreen,
      resumeScreen,
      turnOffScreen,
      siteLists,
      loadSiteLists: loadSettings,
      saveSiteLists,
    }),
    [
      camState,
      camError,
      pausedFor,
      giveConsent,
      turnOn,
      pause,
      resume,
      turnOff,
      checkIn,
      respond,
      screenState,
      screenMode,
      siteThresholdSec,
      giveScreenConsent,
      turnOnScreen,
      pauseScreen,
      resumeScreen,
      turnOffScreen,
      siteLists,
      loadSettings,
      saveSiteLists,
    ],
  );
}

function defaultDetector(onSignal: (event: AwarenessSignalEvent) => void, onCameraLost: () => void): FocusCamDetector {
  return createFocusCamDetector({ onSignal, onCameraLost });
}

function defaultScreenWatcher(
  onSignal: (event: AwarenessSignalEvent) => void,
  categorize: (hostname: string) => ReturnType<typeof categorizeHost>,
  onModeChange: (mode: ScreenWatchMode) => void,
): ScreenWatcher {
  return createScreenWatcher({ onSignal, categorize, onModeChange });
}

export const FocusAwarenessContext = createContext<FocusAwarenessValue | null>(null);

/** Focus Awareness, or `null` outside the app shell (panels rendered alone in tests). */
export function useFocusAwareness(): FocusAwarenessValue | null {
  return useContext(FocusAwarenessContext);
}
