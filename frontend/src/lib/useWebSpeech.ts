"use client";

/**
 * Optional voice input and output through the browser's Web Speech API
 * (PRD FR-16, P2).
 *
 * - Dictation uses `SpeechRecognition` (prefixed `webkitSpeechRecognition` in
 *   Chrome and Safari; Firefox has none). One phrase per press; the text is
 *   handed to the caller, never sent automatically.
 * - Read-aloud uses `SpeechSynthesis`. `speaking` is true while REBOT's voice
 *   plays, so the robot's mouth can follow it. If the voice can't play,
 *   `voiceError` says why instead of staying silent.
 *
 * Read-aloud has to cope with Windows, where far fewer voices are installed:
 * a reply in a language with no installed voice (say en-IN) gets an English
 * voice that is installed, the voice list (which Chrome fills in late) is
 * waited for, and a new line waits a moment after cancelling the old one,
 * because Chrome on Windows can drop a line spoken straight after a cancel.
 *
 * Nothing here is required for typed chat: unsupported browsers and denied
 * microphones only change `micStatus` and `micError` (PRD 11.2).
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

// `SpeechRecognition` is not in TypeScript's DOM lib, so describe what we use.
interface RecognitionAlternativeLike {
  transcript: string;
}
interface RecognitionResultEventLike {
  results: ArrayLike<ArrayLike<RecognitionAlternativeLike>>;
}
interface RecognitionErrorEventLike {
  error: string;
}
export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: RecognitionResultEventLike) => void) | null;
  onerror: ((event: RecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
export type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

/** The browser's speech recognition class, or `null` when there is none. */
export function getSpeechRecognition(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function hasSpeechSynthesis(): boolean {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof window.SpeechSynthesisUtterance === "function"
  );
}

/**
 * - `unsupported`: no `SpeechRecognition` (also the server-render value).
 * - `idle`: ready to dictate.
 * - `listening`: the mic is open.
 * - `denied`: the user or browser blocked the microphone.
 * - `error`: the last attempt failed for another reason; pressing again retries.
 */
export type MicStatus = "unsupported" | "idle" | "listening" | "denied" | "error";

const DENIED_MESSAGE =
  "Microphone access is blocked. Allow it in your browser's site settings to dictate. Typing still works.";

/**
 * Turn a recognition `error` code into a short, friendly hint. Every one of
 * these stays retryable: `not-allowed` also fires when the student just closes
 * the permission prompt, so only the Permissions API may mark the mic blocked.
 */
export function describeRecognitionError(code: string): { status: "error"; message: string } {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return {
        status: "error",
        message: "I need microphone access to listen. Press the mic to try again, or just type.",
      };
    case "no-speech":
      return { status: "error", message: "I didn't catch that. Press the mic and try again." };
    case "audio-capture":
      return { status: "error", message: "No microphone was found. You can still type." };
    case "network":
      return { status: "error", message: "Voice input needs a network connection. You can still type." };
    default:
      return { status: "error", message: "Voice input stopped unexpectedly. You can still type." };
  }
}

/** How often to check that the browser is still speaking. */
export const SPEECH_WATCHDOG_MS = 1000;
/** Wait this long after cancelling a line before speaking the next one (Chrome on Windows). */
export const SPEECH_AFTER_CANCEL_MS = 80;
/** How long to wait for Chrome to list its voices before speaking anyway. */
export const VOICES_WAIT_MS = 1500;
/** A line that hasn't started this long after being sent never will. */
export const SPEECH_START_TIMEOUT_MS = 5000;

export const VOICE_UNAVAILABLE_MESSAGE =
  "REBOT's voice couldn't play. Check that your computer has a speech voice installed (on Windows: Settings > Time & language > Speech) and that the sound is on.";

const languageOf = (lang: string) => lang.toLowerCase().replace("_", "-").split("-")[0];
const sameLang = (a: string, b: string) => a.toLowerCase().replace("_", "-") === b.toLowerCase().replace("_", "-");

/**
 * The voice to read REBOT's (English) replies in, or `null` to let the browser
 * choose. When a voice for `lang` is installed the browser's own choice is
 * kept, as before. Otherwise an English voice that is installed: the default
 * one if it's English, then en-US, then any English, then whatever the default is.
 */
export function pickVoice(voices: readonly SpeechSynthesisVoice[], lang: string): SpeechSynthesisVoice | null {
  if (!voices.length || voices.some((voice) => sameLang(voice.lang, lang))) return null;
  const english = voices.filter((voice) => languageOf(voice.lang) === "en");
  const local = english.filter((voice) => voice.localService);
  return (
    english.find((voice) => voice.default) ??
    local.find((voice) => sameLang(voice.lang, "en-US")) ??
    local[0] ??
    english.find((voice) => sameLang(voice.lang, "en-US")) ??
    english[0] ??
    voices.find((voice) => voice.default) ??
    voices[0]
  );
}

/** REBOT speaks English: the student's own English variant (en-IN, en-GB...) if they use one, else en-US. */
export function speechLang(browserLang: string | undefined): string {
  return browserLang && languageOf(browserLang) === "en" ? browserLang : "en-US";
}

const subscribeNever = () => () => {};

/** Read a browser-only value after hydration, without a setState-in-effect. */
function useBrowserValue<T>(read: () => T, serverValue: T): T {
  return useSyncExternalStore(subscribeNever, read, () => serverValue);
}

const recognitionSupported = () => getSpeechRecognition() !== null;

export interface WebSpeech {
  micStatus: MicStatus;
  /** Why the mic is unavailable or the last attempt failed, if it did. */
  micError: string | null;
  /** Start one dictation; `onText` gets the final transcript, if any. */
  startListening: (onText: (text: string) => void) => void;
  stopListening: () => void;
  synthesisSupported: boolean;
  /** True while REBOT's voice is playing. */
  speaking: boolean;
  /** Read `text` aloud, replacing anything REBOT is already saying. */
  speak: (text: string) => void;
  /** Why the last line couldn't be read aloud, if it couldn't. Cleared when a line plays. */
  voiceError: string | null;
  cancelSpeech: () => void;
}

export function useWebSpeech(): WebSpeech {
  const supported = useBrowserValue(recognitionSupported, false);
  const synthesisSupported = useBrowserValue(hasSpeechSynthesis, false);

  const [micState, setMicState] = useState<Exclude<MicStatus, "unsupported">>("idle");
  const [micError, setMicError] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  /** The line waiting to be spoken (after a cancel, or for the voice list). */
  const queuedRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const watchdogRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Show "blocked" up front when the browser already knows the mic is denied,
  // and recover if the user allows it later without reloading.
  useEffect(() => {
    if (!supported || typeof navigator === "undefined" || !navigator.permissions?.query) return;
    let status: PermissionStatus | null = null;
    let cancelled = false;
    const apply = (state: PermissionState) => {
      if (state === "denied") {
        setMicState("denied");
        setMicError(DENIED_MESSAGE);
      } else {
        setMicState((prev) => (prev === "denied" ? "idle" : prev));
        setMicError((prev) => (prev === DENIED_MESSAGE ? null : prev));
      }
    };
    navigator.permissions
      .query({ name: "microphone" as PermissionName })
      .then((result) => {
        if (cancelled) return;
        status = result;
        apply(result.state);
        result.onchange = () => apply(result.state);
      })
      .catch(() => {
        // Firefox and some WebViews cannot query "microphone": find out on first use instead.
      });
    return () => {
      cancelled = true;
      if (status) status.onchange = null;
    };
  }, [supported]);

  // Chrome lists its voices a moment after the page loads: keep the latest list.
  useEffect(() => {
    if (!synthesisSupported) return;
    const synth = window.speechSynthesis;
    const read = () => {
      voicesRef.current = synth.getVoices?.() ?? [];
    };
    read();
    synth.addEventListener?.("voiceschanged", read);
    return () => synth.removeEventListener?.("voiceschanged", read);
  }, [synthesisSupported]);

  const startListening = useCallback((onText: (text: string) => void) => {
    const Recognition = getSpeechRecognition();
    if (!Recognition) return;
    recognitionRef.current?.abort();

    const recognition = new Recognition();
    recognition.lang = navigator.language || "en-US";
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    let heard = "";
    recognition.onresult = (event) => {
      heard = Array.from(event.results, (result) => result[0]?.transcript ?? "")
        .join(" ")
        .trim();
    };
    recognition.onerror = (event) => {
      if (recognitionRef.current !== recognition || event.error === "aborted") return;
      const { status, message } = describeRecognitionError(event.error);
      setMicState(status);
      setMicError(message);
    };
    recognition.onend = () => {
      if (recognitionRef.current !== recognition) return;
      recognitionRef.current = null;
      setMicState((prev) => (prev === "listening" ? "idle" : prev));
      if (heard) onText(heard);
    };

    recognitionRef.current = recognition;
    setMicError(null);
    setMicState("listening");
    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setMicState("error");
      setMicError("Voice input couldn't start. You can still type.");
    }
  }, []);

  const stopListening = useCallback(() => {
    // `stop()` still delivers what was heard so far through `onend`.
    recognitionRef.current?.stop();
  }, []);

  const stopWatchdog = useCallback(() => {
    if (watchdogRef.current !== null) clearInterval(watchdogRef.current);
    watchdogRef.current = null;
    if (startTimerRef.current !== null) clearTimeout(startTimerRef.current);
    startTimerRef.current = null;
    if (queuedRef.current !== null) clearTimeout(queuedRef.current);
    queuedRef.current = null;
  }, []);

  const cancelSpeech = useCallback(() => {
    stopWatchdog();
    if (!utteranceRef.current) return;
    utteranceRef.current = null;
    setSpeaking(false);
    if (hasSpeechSynthesis()) window.speechSynthesis.cancel();
  }, [stopWatchdog]);

  const speak = useCallback((text: string) => {
    const line = text.trim();
    if (!line || !hasSpeechSynthesis()) return;
    const synth = window.speechSynthesis;
    // Only one voice at a time: the newest reply wins (PRD 11.2, rapid messages).
    stopWatchdog();
    utteranceRef.current = null;
    const busy = synth.speaking || synth.pending;
    if (busy) synth.cancel();

    const utterance = new SpeechSynthesisUtterance(line);
    utterance.lang = speechLang(navigator.language);
    utterance.pitch = 1.15;
    const finish = () => {
      if (utteranceRef.current !== utterance) return;
      stopWatchdog();
      utteranceRef.current = null;
      setSpeaking(false);
    };
    const fail = (message: string) => {
      if (utteranceRef.current !== utterance) return;
      finish();
      setVoiceError(message);
    };
    utterance.onstart = () => {
      if (utteranceRef.current !== utterance) return;
      if (startTimerRef.current !== null) clearTimeout(startTimerRef.current);
      startTimerRef.current = null;
      setSpeaking(true);
      setVoiceError(null);
      // Some Chrome builds stop long utterances without firing `end`: don't
      // leave REBOT's mouth moving after the voice has gone quiet.
      if (watchdogRef.current !== null) clearInterval(watchdogRef.current);
      watchdogRef.current = setInterval(() => {
        if (!synth.speaking && !synth.pending) finish();
      }, SPEECH_WATCHDOG_MS);
    };
    utterance.onend = finish;
    utterance.onerror = (event?: { error?: string }) => {
      const code = event?.error;
      // Cancelled for a newer line or by the student, or blocked because nothing
      // on the page has been clicked yet (the welcome on load): not a broken voice.
      if (!code || code === "interrupted" || code === "canceled" || code === "not-allowed") finish();
      else fail(VOICE_UNAVAILABLE_MESSAGE);
    };
    // Keeping a reference also stops Chrome from collecting it mid-sentence.
    utteranceRef.current = utterance;

    const send = () => {
      queuedRef.current = null;
      if (utteranceRef.current !== utterance) return;
      const voice = pickVoice(voicesRef.current, utterance.lang);
      if (voice) {
        utterance.voice = voice;
        utterance.lang = voice.lang;
      }
      // Chrome can get stuck paused (e.g. after the tab was in the background).
      if (synth.paused) synth.resume();
      synth.speak(utterance);
      // Some browsers drop a line without any event: say so instead of staying silent.
      // (Before any click the browser may hold speech back on purpose: not a failure.)
      startTimerRef.current = setTimeout(() => {
        startTimerRef.current = null;
        if (synth.speaking) return;
        if (navigator.userActivation && !navigator.userActivation.hasBeenActive) finish();
        else fail(VOICE_UNAVAILABLE_MESSAGE);
      }, SPEECH_START_TIMEOUT_MS);
    };

    if (!voicesRef.current.length && synth.getVoices) voicesRef.current = synth.getVoices();
    if (voicesRef.current.length && !busy) {
      send();
      return;
    }
    // Wait for the cancel to settle, or for Chrome's voice list (whichever is needed).
    const started = Date.now();
    const waitThenSend = () => {
      if (utteranceRef.current !== utterance) return;
      if (!voicesRef.current.length && synth.getVoices) voicesRef.current = synth.getVoices();
      if (voicesRef.current.length || Date.now() - started >= VOICES_WAIT_MS) send();
      else queuedRef.current = setTimeout(waitThenSend, 100);
    };
    queuedRef.current = setTimeout(waitThenSend, busy ? SPEECH_AFTER_CANCEL_MS : 0);
  }, [stopWatchdog]);

  // Release the mic and silence REBOT when the UI goes away.
  useEffect(
    () => () => {
      const recognition = recognitionRef.current;
      recognitionRef.current = null;
      recognition?.abort();
      stopWatchdog();
      if (utteranceRef.current && hasSpeechSynthesis()) {
        utteranceRef.current = null;
        window.speechSynthesis.cancel();
      }
    },
    [stopWatchdog],
  );

  return useMemo(
    () => ({
      micStatus: supported ? micState : "unsupported",
      micError: supported ? micError : null,
      startListening,
      stopListening,
      synthesisSupported,
      speaking,
      speak,
      voiceError,
      cancelSpeech,
    }),
    [
      supported,
      micState,
      micError,
      startListening,
      stopListening,
      synthesisSupported,
      speaking,
      speak,
      voiceError,
      cancelSpeech,
    ],
  );
}
