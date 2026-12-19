import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  SPEECH_WATCHDOG_MS,
  describeRecognitionError,
  useWebSpeech,
  type WebSpeech,
} from "@/lib/useWebSpeech";
import {
  FakeRecognition,
  installFakeSpeech,
  restoreMicPermission,
  stubMicPermission,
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
    render(<Probe />);
    await flush();
    act(() => speech.speak("first"));
    act(() => synth.spoken[0].onstart?.());
    act(() => speech.speak("second"));
    expect(synth.cancel).toHaveBeenCalled();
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
