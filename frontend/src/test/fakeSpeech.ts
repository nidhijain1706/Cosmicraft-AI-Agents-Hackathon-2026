import { vi } from "vitest";

/** Scriptable stand-in for the browser's `SpeechRecognition`. */
export class FakeRecognition {
  static instances: FakeRecognition[] = [];
  static throwOnStart = false;

  lang = "";
  continuous = true;
  interimResults = true;
  maxAlternatives = 0;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = false;
  stopped = false;
  aborted = false;

  constructor() {
    FakeRecognition.instances.push(this);
  }

  start() {
    if (FakeRecognition.throwOnStart) throw new Error("InvalidStateError");
    this.started = true;
  }
  stop() {
    this.stopped = true;
  }
  abort() {
    this.aborted = true;
  }

  // Test controls, in the order a browser fires them.
  hear(text: string) {
    this.onresult?.({ results: [[{ transcript: text }]] });
  }
  fail(code: string) {
    this.onerror?.({ error: code });
  }
  end() {
    this.onend?.();
  }

  static latest(): FakeRecognition {
    const instance = FakeRecognition.instances.at(-1);
    if (!instance) throw new Error("No recognition was started.");
    return instance;
  }
}

export class FakeUtterance {
  lang = "";
  pitch = 1;
  voice: FakeVoice | null = null;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((event?: { error?: string }) => void) | null = null;
  constructor(readonly text: string) {}
}

export interface FakeVoice {
  name: string;
  lang: string;
  localService: boolean;
  default: boolean;
  voiceURI: string;
}

export const voice = (name: string, lang: string, extra: Partial<FakeVoice> = {}): FakeVoice => ({
  name,
  lang,
  localService: true,
  default: false,
  voiceURI: name,
  ...extra,
});

/** A Mac-like voice list: an installed voice for the usual English variants. */
export const DEFAULT_VOICES: FakeVoice[] = [
  voice("Samantha", "en-US", { default: true }),
  voice("Daniel", "en-GB"),
  voice("Rishi", "en-IN"),
];

export function createFakeSynth(voices: FakeVoice[] = DEFAULT_VOICES) {
  const spoken: FakeUtterance[] = [];
  const listeners = new Set<() => void>();
  const synth = {
    spoken,
    voices,
    /** Mirrors `speechSynthesis.speaking`; tests may flip it to simulate Chrome going quiet. */
    speaking: false,
    pending: false,
    paused: false,
    getVoices: vi.fn(() => synth.voices),
    addEventListener: vi.fn((type: string, listener: () => void) => {
      if (type === "voiceschanged") listeners.add(listener);
    }),
    removeEventListener: vi.fn((type: string, listener: () => void) => {
      if (type === "voiceschanged") listeners.delete(listener);
    }),
    /** Chrome filling in its voice list late. */
    loadVoices(next: FakeVoice[]) {
      synth.voices = next;
      listeners.forEach((listener) => listener());
    },
    resume: vi.fn(() => {
      synth.paused = false;
    }),
    speak: vi.fn((utterance: FakeUtterance) => {
      spoken.push(utterance);
      synth.speaking = true;
    }),
    cancel: vi.fn(() => {
      synth.speaking = false;
    }),
  };
  return synth;
}
export type FakeSynth = ReturnType<typeof createFakeSynth>;

/** Install fake Web Speech APIs. Undo with `vi.unstubAllGlobals()`. */
export function installFakeSpeech({
  recognition = true,
  synthesis = true,
  voices = DEFAULT_VOICES,
}: { recognition?: boolean; synthesis?: boolean; voices?: FakeVoice[] } = {}): FakeSynth {
  FakeRecognition.instances = [];
  FakeRecognition.throwOnStart = false;
  if (recognition) vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);
  const synth = createFakeSynth(voices);
  if (synthesis) {
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
    vi.stubGlobal("speechSynthesis", synth);
  }
  return synth;
}

/** Make `navigator.permissions.query({ name: "microphone" })` report `state`. */
export function stubMicPermission(state: PermissionState | "unsupported") {
  const status = { state, onchange: null as null | (() => void) };
  const permissions =
    state === "unsupported"
      ? { query: vi.fn(() => Promise.reject(new TypeError("microphone is not a valid permission"))) }
      : { query: vi.fn(() => Promise.resolve(status)) };
  Object.defineProperty(navigator, "permissions", { configurable: true, value: permissions });
  return {
    status,
    change(next: PermissionState) {
      status.state = next;
      status.onchange?.();
    },
  };
}

/** Undo `stubMicPermission` (the real property lives on the prototype). */
export function restoreMicPermission() {
  delete (navigator as unknown as { permissions?: unknown }).permissions;
}
