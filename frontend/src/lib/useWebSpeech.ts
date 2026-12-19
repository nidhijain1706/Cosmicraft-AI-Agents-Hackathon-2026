"use client";

/**
 * Optional voice input and output through the browser's Web Speech API
 * (PRD FR-16, P2).
 *
 * - Dictation uses `SpeechRecognition` (prefixed `webkitSpeechRecognition` in
 *   Chrome and Safari; Firefox has none). One phrase per press; the text is
 *   handed to the caller, never sent automatically.
 * - Read-aloud uses `SpeechSynthesis`. `speaking` is true while REVA's voice
 *   plays, so the robot's mouth can follow it.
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
  /** True while REVA's voice is playing. */
  speaking: boolean;
  /** Read `text` aloud, replacing anything REVA is already saying. */
  speak: (text: string) => void;
  cancelSpeech: () => void;
}

export function useWebSpeech(): WebSpeech {
  const supported = useBrowserValue(recognitionSupported, false);
  const synthesisSupported = useBrowserValue(hasSpeechSynthesis, false);

  const [micState, setMicState] = useState<Exclude<MicStatus, "unsupported">>("idle");
  const [micError, setMicError] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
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
    synth.cancel();

    const utterance = new SpeechSynthesisUtterance(line);
    utterance.lang = navigator.language || "en-US";
    utterance.pitch = 1.15;
    const finish = () => {
      if (utteranceRef.current !== utterance) return;
      stopWatchdog();
      utteranceRef.current = null;
      setSpeaking(false);
    };
    utterance.onstart = () => {
      if (utteranceRef.current !== utterance) return;
      setSpeaking(true);
      // Some Chrome builds stop long utterances without firing `end`: don't
      // leave REVA's mouth moving after the voice has gone quiet.
      stopWatchdog();
      watchdogRef.current = setInterval(() => {
        if (!synth.speaking && !synth.pending) finish();
      }, SPEECH_WATCHDOG_MS);
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    // Keeping a reference also stops Chrome from collecting it mid-sentence.
    utteranceRef.current = utterance;
    synth.speak(utterance);
  }, [stopWatchdog]);

  // Release the mic and silence REVA when the UI goes away.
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
      cancelSpeech,
    ],
  );
}
