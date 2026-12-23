import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  SPEECH_AFTER_CANCEL_MS,
  SPEECH_START_TIMEOUT_MS,
  SPEECH_WATCHDOG_MS,
  VOICES_WAIT_MS,
  VOICE_UNAVAILABLE_MESSAGE,
  describeRecognitionError,
  pickVoice,
  speechLang,
  useWebSpeech,
  type WebSpeech,
} from "@/lib/useWebSpeech";
import {
  FakeRecognition,
  installFakeSpeech,
  restoreMicPermission,
  stubMicPermission,
  voice,
  type FakeSynth,
} from "@/test/fakeSpeech";
import { render } from "@/test/render";

let speech: WebSpeech;
const capture = (value: WebSpeech) => {
  speech = value;
};
/** Hands the hook's latest value to the test after every commit. */
function Probe() {
  const value = useWebSpeech();
  useEffect(() => capture(value));
  return null;
}

/** Let promise callbacks (permission query) settle inside act. */
const flush = () => act(async () => {});

beforeEach(() => {
  stubMicPermission("prompt");
});

afterEach(() => {
  vi.unstubAllGlobals();
  restoreMicPermission();
});

describe("useWebSpeech: browser support", () => {
  it("reports both features as unavailable when the browser has neither", async () => {
    render(<Probe />);
    await flush();
    expect(speech.micStatus).toBe("unsupported");
    expect(speech.micError).toBeNull();
    expect(speech.synthesisSupported).toBe(false);
    // Calling them is harmless.
    act(() => speech.startListening(() => {}));
    act(() => speech.speak("hello"));
    expect(speech.micStatus).toBe("unsupported");
    expect(speech.speaking).toBe(false);
  });

  it("detects the prefixed recognition and speech synthesis", async () => {
    installFakeSpeech();
    render(<Probe />);
    await flush();
    expect(speech.micStatus).toBe("idle");
    expect(speech.synthesisSupported).toBe(true);
  });
});

describe("useWebSpeech: dictation", () => {
  beforeEach(() => {
    installFakeSpeech({ synthesis: false });
  });

  it("listens for one phrase and hands back the final transcript", async () => {
    const onText = vi.fn();
    render(<Probe />);
    await flush();

    act(() => speech.startListening(onText));
    const recognition = FakeRecognition.latest();
    expect(recognition.started).toBe(true);
    expect(recognition.continuous).toBe(false);
    expect(recognition.interimResults).toBe(false);
    expect(speech.micStatus).toBe("listening");

    act(() => {
      recognition.hear("  what is an eigenvalue ");
      recognition.end();
    });
    expect(onText).toHaveBeenCalledExactlyOnceWith("what is an eigenvalue");
    expect(speech.micStatus).toBe("idle");
  });

  it("stopListening asks the browser to finish (it still delivers the text)", async () => {
    render(<Probe />);
    await flush();
    act(() => speech.startListening(() => {}));
    act(() => speech.stopListening());
    expect(FakeRecognition.latest().stopped).toBe(true);
  });

  it("does not call back when nothing was heard", async () => {
    const onText = vi.fn();
    render(<Probe />);
    await flush();
    act(() => speech.startListening(onText));
    act(() => FakeRecognition.latest().end());
    expect(onText).not.toHaveBeenCalled();
    expect(speech.micStatus).toBe("idle");
  });

  it("a not-allowed error (e.g. the prompt was dismissed) stays retryable", async () => {
    render(<Probe />);
    await flush();
    act(() => speech.startListening(() => {}));
    act(() => {
      FakeRecognition.latest().fail("not-allowed");
      FakeRecognition.latest().end();
    });
    // The permission is still "prompt": the mic must not look permanently blocked.
    expect(speech.micStatus).toBe("error");
    expect(speech.micError).toMatch(/try again|just type/i);

    const onText = vi.fn();
    act(() => speech.startListening(onText));
    expect(speech.micStatus).toBe("listening");
    act(() => {
      FakeRecognition.latest().hear("second try");
      FakeRecognition.latest().end();
    });
    expect(onText).toHaveBeenCalledWith("second try");
  });

  it("blocks the mic once the browser reports the permission as denied", async () => {
    const permission = stubMicPermission("prompt");
    render(<Probe />);
    await flush();
    act(() => permission.change("denied"));
    expect(speech.micStatus).toBe("denied");
    expect(speech.micError).toMatch(/blocked/i);
    expect(speech.micError).toMatch(/typing still works/i);
  });

  it("shows blocked up front when the browser already knows, and recovers when allowed", async () => {
    const permission = stubMicPermission("denied");
    render(<Probe />);
    await flush();
    expect(speech.micStatus).toBe("denied");

    act(() => permission.change("granted"));
    expect(speech.micStatus).toBe("idle");
    expect(speech.micError).toBeNull();
  });

  it("still works when the browser cannot query the mic permission (Firefox)", async () => {
    stubMicPermission("unsupported");
    render(<Probe />);
    await flush();
    expect(speech.micStatus).toBe("idle");
  });

  it("reports a failed start instead of throwing", async () => {
    FakeRecognition.throwOnStart = true;
    render(<Probe />);
    await flush();
    act(() => speech.startListening(() => {}));
    expect(speech.micStatus).toBe("error");
    expect(speech.micError).toMatch(/couldn't start/i);
  });

  it("ignores events from a recognition that was replaced", async () => {
    const first = vi.fn();
    const second = vi.fn();
    render(<Probe />);
    await flush();
    act(() => speech.startListening(first));
    const old = FakeRecognition.latest();
    act(() => speech.startListening(second));
    expect(old.aborted).toBe(true);
    act(() => {
      old.hear("stale");
      old.fail("network");
      old.end();
    });
    expect(first).not.toHaveBeenCalled();
    expect(speech.micStatus).toBe("listening");
  });

  it("releases the mic on unmount", async () => {
    const view = render(<Probe />);
    await flush();
    act(() => speech.startListening(() => {}));
    view.unmount();
    expect(FakeRecognition.latest().aborted).toBe(true);
  });
});

describe("describeRecognitionError", () => {
  it.each([
    ["not-allowed", "error"],
    ["service-not-allowed", "error"],
    ["no-speech", "error"],
    ["audio-capture", "error"],
    ["network", "error"],
    ["something-new", "error"],
  ] as const)("maps %s to %s with a friendly message", (code, status) => {
    const result = describeRecognitionError(code);
    expect(result.status).toBe(status);
    expect(result.message.length).toBeGreaterThan(10);
  });
});

describe("useWebSpeech: read-aloud", () => {
  let synth: FakeSynth;
  beforeEach(() => {
    synth = installFakeSpeech({ recognition: false });
  });

  it("is speaking from the voice's start to its end", async () => {
    render(<Probe />);
    await flush();
    act(() => speech.speak("Welcome back!"));
    const utterance = synth.spoken[0];
    expect(utterance.text).toBe("Welcome back!");
    expect(speech.speaking).toBe(false);

    act(() => utterance.onstart?.());
    expect(speech.speaking).toBe(true);
    act(() => utterance.onend?.());
    expect(speech.speaking).toBe(false);
  });

  it("the newest line replaces the one playing; the old one's end is ignored", async () => {
    vi.useFakeTimers();
    render(<Probe />);
    await flush();
    act(() => speech.speak("first"));
    act(() => synth.spoken[0].onstart?.());
    act(() => speech.speak("second"));
    expect(synth.cancel).toHaveBeenCalled();
    // Chrome on Windows can drop a line spoken straight after a cancel: it waits a moment.
    expect(synth.spoken).toHaveLength(1);
    act(() => vi.advanceTimersByTime(SPEECH_AFTER_CANCEL_MS));
    expect(synth.spoken.map((u) => u.text)).toEqual(["first", "second"]);
    act(() => synth.spoken[1].onstart?.());
    act(() => synth.spoken[0].onerror?.());
    expect(speech.speaking).toBe(true);
  });

  it("clears speaking if the browser goes quiet without an end event (Chrome bug)", async () => {
    vi.useFakeTimers();
    render(<Probe />);
    await flush();
    act(() => speech.speak("a very long answer"));
    act(() => synth.spoken[0].onstart?.());
    act(() => vi.advanceTimersByTime(SPEECH_WATCHDOG_MS * 3));
    expect(speech.speaking).toBe(true); // still speaking: left alone

    synth.speaking = false; // stopped, but no `end` event arrives
    act(() => vi.advanceTimersByTime(SPEECH_WATCHDOG_MS));
    expect(speech.speaking).toBe(false);
  });

  it("skips empty lines", async () => {
    render(<Probe />);
    await flush();
    act(() => speech.speak("   "));
    expect(synth.speak).not.toHaveBeenCalled();
  });

  it("cancelSpeech stops the voice and the speaking state", async () => {
    render(<Probe />);
    await flush();
    act(() => speech.speak("hello"));
    act(() => synth.spoken[0].onstart?.());
    act(() => speech.cancelSpeech());
    expect(speech.speaking).toBe(false);
    expect(synth.cancel).toHaveBeenCalled();
  });

  it("goes quiet on unmount", async () => {
    const view = render(<Probe />);
    await flush();
    act(() => speech.speak("hello"));
    synth.cancel.mockClear();
    view.unmount();
    expect(synth.cancel).toHaveBeenCalledTimes(1);
  });
});

// The voices a typical Windows laptop has: two installed US voices and Chrome's
// online Google voices (no Indian English, which Macs have as "Rishi").
const WINDOWS_VOICES = [
  voice("Microsoft David - English (United States)", "en-US", { default: true }),
  voice("Microsoft Zira - English (United States)", "en-US"),
  voice("Google UK English Female", "en-GB", { localService: false }),
  voice("Google हिन्दी", "hi-IN", { localService: false }),
];

describe("pickVoice and speechLang", () => {
  it("keeps the browser's own choice when a voice for the language is installed (Mac, en-IN)", () => {
    expect(pickVoice([voice("Samantha", "en-US", { default: true }), voice("Rishi", "en-IN")] as never, "en-IN")).toBeNull();
  });

  it("falls back to an installed English voice when there's none for the language (Windows, en-IN)", () => {
    expect(pickVoice(WINDOWS_VOICES as never, "en-IN")?.name).toBe("Microsoft David - English (United States)");
    const noDefault = WINDOWS_VOICES.map((v) => ({ ...v, default: false }));
    expect(pickVoice(noDefault as never, "en-IN")?.name).toBe("Microsoft David - English (United States)");
    // Only online voices: still English, not Hindi.
    expect(pickVoice([WINDOWS_VOICES[3], WINDOWS_VOICES[2]] as never, "en-AU")?.name).toBe("Google UK English Female");
  });

  it("lets the browser choose while it hasn't listed any voices", () => {
    expect(pickVoice([], "en-IN")).toBeNull();
  });

  it("speaks English: the student's English variant, else en-US", () => {
    expect(speechLang("en-IN")).toBe("en-IN");
    expect(speechLang("en_GB")).toBe("en_GB");
    expect(speechLang("hi-IN")).toBe("en-US");
    expect(speechLang(undefined)).toBe("en-US");
  });
});

describe("useWebSpeech: read-aloud on Windows", () => {
  const setLanguage = (lang: string) =>
    Object.defineProperty(navigator, "language", { configurable: true, get: () => lang });
  afterEach(() => {
    delete (navigator as unknown as { language?: string }).language;
  });

  it("uses an installed English voice when the browser's language has none", async () => {
    setLanguage("en-IN");
    const synth = installFakeSpeech({ recognition: false, voices: WINDOWS_VOICES });
    render(<Probe />);
    await flush();
    act(() => speech.speak("Welcome back!"));
    expect(synth.spoken[0].voice?.name).toBe("Microsoft David - English (United States)");
    expect(synth.spoken[0].lang).toBe("en-US");
  });

  it("reads English with an English voice even when the browser is set to Hindi", async () => {
    setLanguage("hi-IN");
    const synth = installFakeSpeech({ recognition: false });
    render(<Probe />);
    await flush();
    act(() => speech.speak("Welcome back!"));
    expect(synth.spoken[0].lang).toBe("en-US");
  });

  it("waits for Chrome to list its voices, then speaks", async () => {
    vi.useFakeTimers();
    setLanguage("en-IN");
    const synth = installFakeSpeech({ recognition: false, voices: [] });
    render(<Probe />);
    await flush();
    act(() => speech.speak("Hello"));
    act(() => vi.advanceTimersByTime(300));
    expect(synth.speak).not.toHaveBeenCalled();
    act(() => synth.loadVoices(WINDOWS_VOICES));
    act(() => vi.advanceTimersByTime(150));
    expect(synth.spoken[0].voice?.name).toBe("Microsoft David - English (United States)");
  });

  it("speaks anyway if no voices are ever listed", async () => {
    vi.useFakeTimers();
    const synth = installFakeSpeech({ recognition: false, voices: [] });
    render(<Probe />);
    await flush();
    act(() => speech.speak("Hello"));
    act(() => vi.advanceTimersByTime(VOICES_WAIT_MS + 150));
    expect(synth.spoken).toHaveLength(1);
    expect(synth.spoken[0].voice).toBeNull();
  });

  it("wakes Chrome's speech up if it's stuck paused", async () => {
    const synth = installFakeSpeech({ recognition: false });
    synth.paused = true;
    render(<Probe />);
    await flush();
    act(() => speech.speak("Hello"));
    expect(synth.resume).toHaveBeenCalled();
  });

  it("says why when the voice can't play, and clears it once a line plays", async () => {
    const synth = installFakeSpeech({ recognition: false });
    render(<Probe />);
    await flush();
    act(() => speech.speak("Hello"));
    act(() => synth.spoken[0].onerror?.({ error: "synthesis-failed" }));
    expect(speech.voiceError).toBe(VOICE_UNAVAILABLE_MESSAGE);
    expect(speech.speaking).toBe(false);

    synth.speaking = false;
    act(() => speech.speak("Again"));
    act(() => synth.spoken[1].onstart?.());
    expect(speech.voiceError).toBeNull();
  });

  it("a line cancelled, interrupted or held back before any click is not an error", async () => {
    const synth = installFakeSpeech({ recognition: false });
    render(<Probe />);
    await flush();
    for (const error of ["interrupted", "canceled", "not-allowed"]) {
      synth.speaking = false;
      act(() => speech.speak(error));
      act(() => synth.spoken.at(-1)!.onerror?.({ error }));
      expect(speech.voiceError).toBeNull();
    }
  });

  it("a line that never starts is reported instead of failing silently", async () => {
    vi.useFakeTimers();
    const synth = installFakeSpeech({ recognition: false });
    synth.speak.mockImplementation((utterance) => {
      synth.spoken.push(utterance); // the browser takes it but never plays it
    });
    render(<Probe />);
    await flush();
    act(() => speech.speak("Hello"));
    act(() => vi.advanceTimersByTime(SPEECH_START_TIMEOUT_MS));
    expect(speech.voiceError).toBe(VOICE_UNAVAILABLE_MESSAGE);
  });
});
