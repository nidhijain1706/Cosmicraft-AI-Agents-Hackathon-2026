/**
 * Focus Cam end to end inside the real providers: consent, the camera's
 * tracks, auto-pause for breaks and games, and check-ins reaching the Study
 * chat. The camera and the MediaPipe models are fakes behind the real
 * detector; the Focus Awareness API goes through a `fetch` spy (a fake
 * backend), so every byte that leaves the page is inspected.
 */
import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { ActivityLockProvider, useActivityLock } from "@/components/activityLock";
import { ChatPanel } from "@/components/ChatPanel";
import { FocusAwarenessProvider } from "@/components/FocusAwareness";
import { FocusCameraControl } from "@/components/FocusCameraControl";
import { RebotSessionProvider } from "@/components/RebotSession";
import type { AwarenessSignalEvent } from "@/lib/checkInEngine";
import { createFocusCamDetector, type FrameReading, type Point, type VisionModels } from "@/lib/focusCamDetector";
import { CAM_ON_LINE, FOCUS_CAM_CONSENT_KEY, GAME_RETURN_LINE } from "@/lib/useFocusAwareness";
import { installFakeSpeech } from "@/test/fakeSpeech";
import { installMemoryStorage } from "@/test/memoryStorage";
import { render } from "@/test/render";
import type { AwarenessCheckinRequest, ProactiveResponse } from "@/types/rebot";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

// Everything except Focus Awareness is stubbed; Focus Awareness calls go through fetch.
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    getStoreCatalog: vi.fn(() => Promise.resolve({ items: [], categories: [], slots: [] })),
    getStreakStatus: vi.fn(() => import("@/test/streaks").then(({ streakStatus }) => streakStatus())),
    getStoreState: vi.fn(() =>
      Promise.resolve({ session_id: "student_default", coins: 0, owned_items: [], equipped_items: {} }),
    ),
    getProactiveGreeting: vi.fn(() => new Promise<ProactiveResponse>(() => {})),
    getConversationTurns: vi.fn(() => Promise.resolve({ session_id: "student_default", turns: [] })),
    streamChat: vi.fn(),
  };
});

// ---------------------------------------------------------------------------
// A fake REBOT backend for /v1/focus/awareness/*
// ---------------------------------------------------------------------------

const ALLOWED_CHECKIN_KEYS = new Set([
  "session_id",
  "signal",
  "duration_sec",
  "host",
  "action",
  "checkins_today",
  "minutes_studied_today",
  "tuning_hint",
  "drift_count",
  "study_confirmations_for_host",
  "local_date",
  "timezone_offset_min",
]);

const behavior = (dialogue: string) => ({
  behavior_id: "beh_test",
  name: "test",
  version: "1.0",
  trigger: { type: "focus_timer" as const, condition: "awareness" },
  mood_tag: "calm",
  dialogue,
  keyframes: [{ eyes: "happy" as const, tilt_deg: 0, color: "#60A5FA", sound: "none" as const, duration_ms: 400 }],
});

function backendReply(body: AwarenessCheckinRequest) {
  const base = { validation_status: "passed", checkins_today: 1, tuning_hint_saved: !!body.tuning_hint, offer_allowlist: false };
  let dialogue: string;
  let quick_replies: unknown[] = [];
  if (body.action && body.action === followUpAfter) {
    // The server can answer with another question and its own buttons.
    dialogue = "Want me to remember that for next time?";
    quick_replies = [
      { id: "allowlist_yes", label: "Yes, please", action: "allowlist_yes" },
      { id: "allowlist_no", label: "Just this once", action: "allowlist_no" },
    ];
  } else if (body.action) {
    dialogue = `Server reply to ${body.action}.`;
  } else if (body.signal === "cam_enabled") {
    dialogue = CAM_ON_LINE;
  } else if (body.signal === "welcome_back") {
    dialogue = "Welcome back! Ready to jump in?";
  } else if (body.signal === "away" || body.signal === "head_turned") {
    dialogue = "Everything okay? Take your time, I'll be here.";
    quick_replies = [
      { id: "im_fine", label: "I'm fine", action: "im_fine" },
      { id: "short_rest", label: "Short rest", action: "short_rest", duration_minutes: 5 },
      { id: "not_now", label: "Not now", action: "not_now" },
      { id: "false_alarm", label: "That's not right", action: "false_alarm" },
    ];
  } else {
    dialogue = "You look sleepy. Want a stretch, a game, or a short rest?";
    quick_replies = [
      { id: "stretch", label: "Stretch break", action: "stretch" },
      { id: "play_game", label: "Play a game", action: "play_game" },
      { id: "short_rest", label: "Short rest", action: "short_rest", duration_minutes: 10 },
      { id: "im_fine", label: "I'm fine", action: "im_fine" },
      { id: "false_alarm", label: "That's not right", action: "false_alarm" },
    ];
  }
  return { ...base, dialogue, behavior: behavior(dialogue), quick_replies };
}

const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } });

let fetchSpy: ReturnType<typeof vi.fn<typeof fetch>>;
let backendDown = false;
/** The answer the fake server follows up with a new question, if any. */
let followUpAfter: string | null = null;

function requests(path: string) {
  return fetchSpy.mock.calls
    .filter(([url]) => new URL(String(url)).pathname === path)
    .map(([url, init]) => ({
      method: init?.method ?? "GET",
      body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
      url: String(url),
    }));
}

// ---------------------------------------------------------------------------
// A fake camera and fake models behind the real detector
// ---------------------------------------------------------------------------

/** What the camera "sees" on the next frames. */
let scene: "present" | "away" | "sleepy" = "present";
let tracks: { stop: ReturnType<typeof vi.fn>; end: () => void }[] = [];
let getUserMedia: ReturnType<typeof vi.fn<(c: MediaStreamConstraints) => Promise<MediaStream>>>;
let models: { read: Mock<VisionModels["read"]>; close: Mock<VisionModels["close"]> };
/** The models arrive when this resolves (the first download can take a while). */
let modelsArrive: Promise<void> = Promise.resolve();

function facePoints(sleepy: boolean): Point[] {
  const points: Point[] = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  const set = (i: number, x: number, y: number) => (points[i] = { x, y });
  const lid = sleepy ? 0.002 : 0.01;
  set(33, 0.4, 0.4);
  set(133, 0.46, 0.4);
  set(160, 0.42, 0.4 - lid);
  set(158, 0.44, 0.4 - lid);
  set(144, 0.42, 0.4 + lid);
  set(153, 0.44, 0.4 + lid);
  set(362, 0.54, 0.4);
  set(263, 0.6, 0.4);
  set(385, 0.56, 0.4 - lid);
  set(387, 0.58, 0.4 - lid);
  set(380, 0.56, 0.4 + lid);
  set(373, 0.58, 0.4 + lid);
  set(1, 0.5, 0.5);
  set(234, 0.35, 0.5);
  set(454, 0.65, 0.5);
  set(152, 0.5, 0.65);
  set(78, 0.45, 0.56);
  set(308, 0.55, 0.56);
  set(13, 0.5, 0.555);
  set(14, 0.5, 0.565);
  return points;
}

function reading(): FrameReading {
  if (scene === "away") return { face: null, blendshapes: [], phoneSeen: false };
  return { face: facePoints(scene === "sleepy"), blendshapes: [], phoneSeen: false };
}

const signalsSeen: AwarenessSignalEvent[] = [];

function detectorFactory(onSignal: (event: AwarenessSignalEvent) => void, onCameraLost: () => void) {
  return createFocusCamDetector({
    onCameraLost,
    onSignal: (event) => {
      signalsSeen.push(event);
      onSignal(event);
    },
    getUserMedia,
    loadModels: async () => {
      await modelsArrive;
      return models;
    },
    createVideo: () =>
      ({
        srcObject: null,
        readyState: 4,
        videoWidth: 640,
        videoHeight: 480,
        play: async () => {},
        pause: () => {},
      }) as unknown as HTMLVideoElement,
  });
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

let lock: ReturnType<typeof useActivityLock>;
function LockProbe() {
  const value = useActivityLock();
  useEffect(() => {
    lock = value;
  });
  return null;
}

function Harness() {
  return (
    <RebotSessionProvider>
      <ActivityLockProvider>
        <FocusAwarenessProvider createDetector={detectorFactory}>
          <FocusCameraControl />
          <ChatPanel />
          <LockProbe />
        </FocusAwarenessProvider>
      </ActivityLockProvider>
    </RebotSessionProvider>
  );
}

const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const click = async (id: string) => {
  const element = byTestId(id);
  if (!element) throw new Error(`No [data-testid="${id}"]`);
  await act(async () => element.click());
};
const flush = () => act(async () => {});
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
/** The chat's messages, without the screen-reader "REBOT: " / "You: " prefix. */
const chatTexts = () =>
  [...document.querySelectorAll('[data-testid="chat-message"] p')].map((p) =>
    (p.textContent ?? "").replace(/^(REBOT|You): /, ""),
  );

let storage: ReturnType<typeof installMemoryStorage>;

beforeEach(() => {
  storage = installMemoryStorage();
  installFakeSpeech(); // undone by unstubAllGlobals
  scene = "present";
  backendDown = false;
  followUpAfter = null;
  signalsSeen.length = 0;
  tracks = [];
  modelsArrive = Promise.resolve();
  getUserMedia = vi.fn(async () => {
    const onEnded: (() => void)[] = [];
    const track = {
      stop: vi.fn(),
      kind: "video",
      addEventListener: (type: string, fn: () => void) => type === "ended" && onEnded.push(fn),
      /** The browser ends the track (camera unplugged). */
      end: () => onEnded.forEach((fn) => fn()),
    };
    tracks.push(track);
    return { getTracks: () => [track] } as unknown as MediaStream;
  });
  models = { read: vi.fn<VisionModels["read"]>(reading), close: vi.fn<VisionModels["close"]>() };
  fetchSpy = vi.fn<typeof fetch>(async (input, init) => {
    if (backendDown) throw new TypeError("Failed to fetch");
    const url = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    switch (url.pathname) {
      case "/v1/focus/awareness/settings":
        return json({
          session_id: "student_default",
          focus_cam_enabled: body?.focus_cam_enabled ?? false,
          screen_watch_enabled: false,
          thresholds: {
            drowsy_threshold_sec: 90,
            phone_threshold_sec: 180,
            head_turned_threshold_sec: 180,
            away_threshold_sec: 180,
            site_threshold_sec: 180,
            yawn_count_threshold: 3,
            yawn_window_sec: 600,
            window_presence_ratio: 0.8,
            signal_cooldown_sec: 720,
            studying_silence_sec: 1500,
          },
          allowlist: [],
          blocklist: [],
          checkins_today: 0,
          checkins_date: "2026-12-21",
          updated_at: "2026-12-21T09:00:00Z",
        });
      case "/v1/focus/awareness/checkin":
        return json(backendReply(body));
      case "/v1/focus/awareness/log":
        return json({ session_id: "student_default", checkins_today: 1, checkins_date: "2026-12-21", tuning_hint_saved: false });
      default:
        return new Response("not found", { status: 404 });
    }
  });
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
  storage.uninstall();
  document.body.innerHTML = "";
});

/** Render, agree to the dialog and wait for the camera. */
async function turnOnWithConsent() {
  const view = render(<Harness />);
  await flush();
  await click("focus-cam-on");
  await click("focus-cam-consent-accept");
  await flush();
  return view;
}

describe("FocusCameraControl: consent and the camera", () => {
  it("is off by default and opens nothing (no camera, no model, no request) until the student agrees", async () => {
    render(<Harness />);
    await flush();
    expect(byTestId("focus-cam-card")?.dataset.state).toBe("off");
    expect(byTestId("focus-cam-indicator")).toBeNull();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(requests("/v1/focus/awareness/settings")).toHaveLength(0);

    await click("focus-cam-on");
    const dialog = byTestId("focus-cam-consent")!;
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.textContent).toContain("Your video never leaves this device");
    expect(dialog.textContent).toMatch(/away from your desk[^]*sleepy eyes[^]*yawning[^]*head turned[^]*phone/);
    expect(byTestId("focus-cam-guardian-note")?.textContent).toMatch(/Under 18.*parent, guardian or teacher/);
    expect(document.activeElement).toBe(byTestId("focus-cam-consent-accept"));
    expect(getUserMedia).not.toHaveBeenCalled();

    await click("focus-cam-consent-cancel");
    expect(byTestId("focus-cam-consent")).toBeNull();
    expect(byTestId("focus-cam-card")?.dataset.state).toBe("off");
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(models.read).not.toHaveBeenCalled();
    expect(storage.store.has(FOCUS_CAM_CONSENT_KEY)).toBe(false);
    expect(document.activeElement).toBe(byTestId("focus-cam-on"));
  });

  it("closes the dialog with Escape as \"Not now\"", async () => {
    render(<Harness />);
    await flush();
    await click("focus-cam-on");
    await act(async () => {
      byTestId("focus-cam-consent")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(byTestId("focus-cam-consent")).toBeNull();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("a click on the dimmed backdrop doesn't take focus out of the dialog", async () => {
    render(<Harness />);
    await flush();
    await click("focus-cam-on");
    const backdrop = byTestId("focus-cam-consent")!.parentElement!;
    const onBackdrop = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    await act(async () => void backdrop.dispatchEvent(onBackdrop));
    expect(onBackdrop.defaultPrevented).toBe(true);
    // A click inside the dialog still works normally.
    const inside = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    await act(async () => void byTestId("focus-cam-guardian-note")!.dispatchEvent(inside));
    expect(inside.defaultPrevented).toBe(false);
  });

  it("after consent: opens video only, shows Camera on, saves the switch and says hello once", async () => {
    await turnOnWithConsent();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getUserMedia.mock.calls[0][0]).toMatchObject({ audio: false });
    expect(byTestId("focus-cam-card")?.dataset.state).toBe("on");
    expect(byTestId("focus-cam-indicator")?.textContent).toContain("Camera on");
    expect(storage.store.get(FOCUS_CAM_CONSENT_KEY)).toBe("v1");
    expect(requests("/v1/focus/awareness/settings").map((r) => r.method)).toEqual(["GET", "PUT"]);
    expect(requests("/v1/focus/awareness/settings")[1].body).toMatchObject({ focus_cam_enabled: true });
    expect(requests("/v1/focus/awareness/checkin").map((r) => r.body?.signal)).toEqual(["cam_enabled"]);
    expect(chatTexts()).toContain(CAM_ON_LINE);
  });

  it("doesn't ask again on this device once the student has agreed", async () => {
    storage.store.set(FOCUS_CAM_CONSENT_KEY, "v1");
    render(<Harness />);
    await flush();
    await click("focus-cam-on");
    await flush();
    expect(byTestId("focus-cam-consent")).toBeNull();
    expect(byTestId("focus-cam-card")?.dataset.state).toBe("on");
  });

  it("Pause stops the camera's tracks at once; Resume opens it again; Turn off stops it and saves off", async () => {
    await turnOnWithConsent();
    await click("focus-cam-pause");
    expect(tracks[0].stop).toHaveBeenCalledTimes(1);
    expect(byTestId("focus-cam-card")?.dataset.state).toBe("paused");
    expect(byTestId("focus-cam-indicator")).toBeNull();

    await click("focus-cam-resume");
    await flush();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(byTestId("focus-cam-card")?.dataset.state).toBe("on");

    await click("focus-cam-off");
    expect(tracks[1].stop).toHaveBeenCalledTimes(1);
    expect(byTestId("focus-cam-card")?.dataset.state).toBe("off");
    const saved = requests("/v1/focus/awareness/settings").filter((r) => r.method === "PUT").map((r) => r.body);
    expect(saved.at(-1)).toMatchObject({ focus_cam_enabled: false });
  });

  it("stops the camera when the app goes away", async () => {
    const view = await turnOnWithConsent();
    view.unmount();
    expect(tracks[0].stop).toHaveBeenCalled();
    expect(models.close).toHaveBeenCalled();
  });

  it("explains a blocked camera in plain words and stays off", async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error("no"), { name: "NotAllowedError" }));
    await turnOnWithConsent();
    expect(byTestId("focus-cam-error")?.textContent).toMatch(/Camera permission is blocked/);
    expect(byTestId("focus-cam-card")?.dataset.state).toBe("off");
    expect(byTestId("focus-cam-on")?.textContent).toBe("Try again");
    expect(requests("/v1/focus/awareness/settings").filter((r) => r.method === "PUT")).toHaveLength(0);
  });
});

describe("FocusCameraControl: breaks and games pause it", () => {
  it("turns the camera off during a Study break and back on afterwards", async () => {
    await turnOnWithConsent();
    await act(async () => lock.setStudyBreakActive(true));
    expect(tracks[0].stop).toHaveBeenCalledTimes(1);
    expect(byTestId("focus-cam-card")?.dataset.state).toBe("auto_paused");
    expect(byTestId("focus-cam-status")?.textContent).toMatch(/Paused for your break/);

    await act(async () => lock.setStudyBreakActive(false));
    await flush();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(byTestId("focus-cam-card")?.dataset.state).toBe("on");
  });

  it("does the same during the Focus timer's break and during a game", async () => {
    await turnOnWithConsent();
    await act(async () => lock.setFocusBreakActive(true));
    expect(tracks[0].stop).toHaveBeenCalled();
    await act(async () => lock.setFocusBreakActive(false));
    await flush();
    await act(async () => lock.setGameActive(true));
    expect(tracks[1].stop).toHaveBeenCalled();
    expect(byTestId("focus-cam-status")?.textContent).toMatch(/Paused while you play/);
    await act(async () => lock.setGameActive(false));
    await flush();
    expect(byTestId("focus-cam-card")?.dataset.state).toBe("on");
  });

  it("shows Focus Cam as off, with a word about why, when the camera is unplugged", async () => {
    await turnOnWithConsent();
    expect(byTestId("focus-cam-indicator")).not.toBeNull();
    await act(async () => tracks[0].end());
    await flush();
    expect(byTestId("focus-cam-card")?.dataset.state).toBe("off");
    expect(byTestId("focus-cam-indicator")).toBeNull();
    expect(byTestId("focus-cam-error")?.textContent).toMatch(/camera stopped/i);
    const saved = requests("/v1/focus/awareness/settings").filter((r) => r.method === "PUT").at(-1)?.body;
    expect(saved).toMatchObject({ focus_cam_enabled: false });
  });

  it("a game that starts and ends during the first model download leaves exactly one camera on", async () => {
    let arrive!: () => void;
    modelsArrive = new Promise((done) => (arrive = done));
    render(<Harness />);
    await flush();
    await click("focus-cam-on");
    await click("focus-cam-consent-accept");
    await flush();
    await vi.waitFor(() => expect(tracks).toHaveLength(1));
    await flush();
    expect(byTestId("focus-cam-card")?.dataset.state).toBe("starting");

    await act(async () => lock.setGameActive(true));
    expect(tracks[0].stop).toHaveBeenCalled(); // the light goes off for the game straight away
    await act(async () => lock.setGameActive(false));
    await flush();
    await act(async () => arrive());
    await flush();

    expect(byTestId("focus-cam-card")?.dataset.state).toBe("on");
    expect(tracks.filter((track) => track.stop.mock.calls.length === 0)).toHaveLength(1);
    // REBOT says hello once, not once per attempt.
    const hellos = requests("/v1/focus/awareness/checkin").filter((r) => r.body?.signal === "cam_enabled");
    expect(hellos).toHaveLength(1);

    await click("focus-cam-off");
    expect(tracks.every((track) => track.stop.mock.calls.length > 0)).toBe(true);
  });
});

describe("Focus Cam check-ins end to end", () => {
  it("asks once someone has been away 3 minutes, in the chat with buttons, then welcomes them back", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 21, 9, 0) });
    await turnOnWithConsent();
    scene = "away";
    await advance(179_000);
    expect(byTestId("checkin-replies")).toBeNull();
    await advance(3_000);
    expect(chatTexts()).toContain("Everything okay? Take your time, I'll be here.");
    expect(byTestId("checkin-replies")).not.toBeNull();
    expect(byTestId("checkin-announcer")?.textContent).toBe("REBOT asks: Everything okay? Take your time, I'll be here.");

    scene = "present";
    await advance(6_000);
    expect(byTestId("checkin-replies")).toBeNull(); // they're back: the question closes
    expect(chatTexts()).toContain("Welcome back! Ready to jump in?");
    expect(requests("/v1/focus/awareness/checkin").map((r) => r.body?.signal)).toEqual(["cam_enabled", "away", "welcome_back"]);
  });

  it("a drowsy check-in's \"That's not right\" apologises, saves a tuning hint and goes quiet", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 21, 9, 0) });
    await turnOnWithConsent();
    scene = "sleepy";
    await advance(92_000);
    expect(byTestId("checkin-chat-reply-false_alarm")).not.toBeNull();
    await click("checkin-chat-reply-false_alarm");
    await flush();
    const last = requests("/v1/focus/awareness/checkin").at(-1)!.body!;
    expect(last).toMatchObject({ signal: "drowsy", action: "false_alarm", tuning_hint: "often reads with head down" });
    expect(chatTexts()).toEqual(expect.arrayContaining(["That's not right", "Server reply to false_alarm."]));
    expect(byTestId("checkin-replies")).toBeNull();

    // Still sleepy-looking, but REBOT stays quiet for the extended cooldown (24 minutes).
    const asked = requests("/v1/focus/awareness/checkin").length;
    await advance(23 * 60_000);
    expect(requests("/v1/focus/awareness/checkin")).toHaveLength(asked);
  });

  it("a new check-in closes a follow-up question left unanswered, so only the newest buttons work", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 21, 9, 0) });
    followUpAfter = "im_fine";
    await turnOnWithConsent();
    scene = "sleepy";
    await advance(92_000);
    await click("checkin-chat-reply-im_fine");
    await flush();
    expect(byTestId("checkin-chat-reply-allowlist_yes")).not.toBeNull(); // the follow-up waits

    scene = "away"; // left unanswered; later REBOT asks something new
    await advance(13 * 60_000);
    expect(chatTexts()).toContain("Everything okay? Take your time, I'll be here.");
    expect(document.querySelectorAll('[data-testid="checkin-replies"]')).toHaveLength(1);
    expect(byTestId("checkin-chat-reply-allowlist_yes")).toBeNull();
    expect(byTestId("checkin-chat-reply-im_fine")).not.toBeNull();
  });

  it("\"Play a game\" pauses check-ins, and REBOT says \"Fresh brain!\" when the game ends", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 21, 9, 0) });
    await turnOnWithConsent();
    scene = "sleepy";
    await advance(92_000);
    await click("checkin-chat-reply-play_game");
    await flush();
    await act(async () => lock.setGameActive(true));
    expect(byTestId("focus-cam-card")?.dataset.state).toBe("auto_paused");
    await act(async () => lock.setGameActive(false));
    await flush();
    expect(chatTexts()).toContain(GAME_RETURN_LINE);
  });

  it.each([
    ["turned off", "focus-cam-off"],
    ["paused", "focus-cam-pause"],
  ])("drops a check-in whose line arrives after Focus Cam was %s", async (_label, button) => {
    vi.useFakeTimers({ now: new Date(2026, 11, 21, 9, 0) });
    // Hold the "away" check-in request until the student has switched Focus Cam off.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const backend = fetchSpy.getMockImplementation()!;
    fetchSpy.mockImplementation(async (input, init) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      if (new URL(String(input)).pathname === "/v1/focus/awareness/checkin" && body?.signal === "away") await gate;
      return backend(input, init);
    });
    await turnOnWithConsent();
    scene = "away";
    await advance(182_000);
    expect(requests("/v1/focus/awareness/checkin").map((r) => r.body?.signal)).toContain("away");

    await click(button);
    await act(async () => release());
    await flush();
    expect(byTestId("checkin-replies")).toBeNull();
    expect(chatTexts()).not.toContain("Everything okay? Take your time, I'll be here.");
  });

  it("says hello once when Focus Cam is switched on, off and on again while its settings load", async () => {
    storage.store.set(FOCUS_CAM_CONSENT_KEY, "v1");
    // Each settings GET waits until the test lets it through.
    const gates: (() => void)[] = [];
    const backend = fetchSpy.getMockImplementation()!;
    fetchSpy.mockImplementation(async (input, init) => {
      const isSettingsGet =
        new URL(String(input)).pathname === "/v1/focus/awareness/settings" && (init?.method ?? "GET") === "GET";
      if (isSettingsGet) await new Promise<void>((resolve) => gates.push(resolve));
      return backend(input, init);
    });
    render(<Harness />);
    await flush();
    await click("focus-cam-on");
    await click("focus-cam-off");
    await click("focus-cam-on");
    expect(gates).toHaveLength(2);

    // The first load finishes (and its camera could start) before the second one does.
    await act(async () => gates[0]());
    await flush();
    await act(async () => gates[1]());
    await flush();
    expect(requests("/v1/focus/awareness/checkin").map((r) => r.body?.signal)).toEqual(["cam_enabled"]);
    expect(chatTexts().filter((text) => text === CAM_ON_LINE)).toHaveLength(1);
    expect(byTestId("focus-cam-card")?.dataset.state).toBe("on");
  });

  it("\"Short rest\" asks the Study card for a 10-minute break, then welcomes them back after it", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 21, 9, 0) });
    await turnOnWithConsent();
    scene = "sleepy";
    await advance(92_000);
    await click("checkin-chat-reply-short_rest");
    await flush();
    expect(lock.breakRequest).toMatchObject({ minutes: 10 });
    await act(async () => lock.setStudyBreakActive(true));
    await act(async () => lock.setStudyBreakActive(false));
    await flush();
    expect(requests("/v1/focus/awareness/checkin").at(-1)?.body).toMatchObject({ signal: "welcome_back" });
    expect(chatTexts()).toContain("Welcome back! Ready to jump in?");
  });

  it("uses REBOT's offline lines (and buttons) when the backend is down", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 21, 9, 0) });
    backendDown = true;
    await turnOnWithConsent();
    expect(byTestId("focus-cam-card")?.dataset.state).toBe("on");
    expect(chatTexts()).toContain(CAM_ON_LINE);
    scene = "sleepy";
    await advance(92_000);
    expect(chatTexts()).toContain(
      "You look a little sleepy. Want a quick stretch, a 2-minute round in Games, or a short rest?",
    );
    expect(byTestId("checkin-chat-reply-im_fine")).not.toBeNull();
    await click("checkin-chat-reply-im_fine");
    await flush();
    expect(chatTexts()).toContain("Awesome, thanks for letting me know! I'll keep things quiet for a while.");
  });

  it("sends only small text to the network: no frames, images or face data, ever", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 21, 9, 0) });
    await turnOnWithConsent();
    scene = "sleepy";
    await advance(92_000);
    await click("checkin-chat-reply-im_fine");
    await flush();
    scene = "away";
    await advance(30 * 60_000);

    expect(models.read.mock.calls.length).toBeGreaterThan(1000); // ~2.5 frames a second analysed locally
    const calls = fetchSpy.mock.calls;
    expect(calls.length).toBeGreaterThan(3);
    for (const [input, init] of calls) {
      const url = new URL(String(input));
      expect(url.pathname.startsWith("/v1/focus/awareness/")).toBe(true);
      const body = init?.body;
      if (body === undefined || body === null) continue;
      expect(typeof body).toBe("string"); // JSON text: never a Blob, FormData or ArrayBuffer
      expect((body as string).length).toBeLessThan(600);
      expect(body).not.toMatch(/data:|base64|image|frame|landmark|blendshape/i);
      if (url.pathname.endsWith("/checkin")) {
        for (const key of Object.keys(JSON.parse(body as string))) expect(ALLOWED_CHECKIN_KEYS).toContain(key);
      }
    }
    // The detector's own events are text-only as well.
    for (const event of signalsSeen) expect(Object.keys(event).sort()).toEqual(["active", "signal", "source", "timestamp"]);
  });
});
