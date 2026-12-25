import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { AwarenessSignalEvent } from "@/lib/checkInEngine";
import {
  MEDIAPIPE_VERSION,
  classifyFace,
  createFocusCamDetector,
  frameSignals,
  withQuietMediaPipeLogs,
  type BlendshapeScore,
  type FrameReading,
  type Point,
  type VisionModels,
} from "@/lib/focusCamDetector";

/** A front-facing face with open eyes and a closed mouth (4:3 frame). */
function face(overrides: Record<number, Partial<Point>> = {}): Point[] {
  const points: Point[] = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  const set = (i: number, x: number, y: number) => (points[i] = { x, y });
  // Left eye: corners 33 / 133, lids 160, 158 (top) and 144, 153 (bottom).
  set(33, 0.4, 0.4);
  set(133, 0.46, 0.4);
  set(160, 0.42, 0.39);
  set(158, 0.44, 0.39);
  set(144, 0.42, 0.41);
  set(153, 0.44, 0.41);
  // Right eye: corners 362 / 263, lids 385, 387 (top) and 380, 373 (bottom).
  set(362, 0.54, 0.4);
  set(263, 0.6, 0.4);
  set(385, 0.56, 0.39);
  set(387, 0.58, 0.39);
  set(380, 0.56, 0.41);
  set(373, 0.58, 0.41);
  set(1, 0.5, 0.5); // nose tip
  set(234, 0.35, 0.5); // cheeks
  set(454, 0.65, 0.5);
  set(152, 0.5, 0.65); // chin
  set(78, 0.45, 0.56); // mouth corners and inner lips
  set(308, 0.55, 0.56);
  set(13, 0.5, 0.555);
  set(14, 0.5, 0.565);
  for (const [index, point] of Object.entries(overrides)) points[Number(index)] = { ...points[Number(index)], ...point };
  return points;
}

/** Both eyelids almost shut. */
const CLOSED_EYES = {
  160: { y: 0.398 },
  158: { y: 0.398 },
  144: { y: 0.402 },
  153: { y: 0.402 },
  385: { y: 0.398 },
  387: { y: 0.398 },
  380: { y: 0.402 },
  373: { y: 0.402 },
};
const blink = (score: number): BlendshapeScore[] => [
  { categoryName: "eyeBlinkLeft", score },
  { categoryName: "eyeBlinkRight", score },
];

describe("classifyFace", () => {
  it("reads an alert, front-facing face as nothing to notice", () => {
    expect(classifyFace(face())).toEqual({
      eyesClosed: false,
      mouthWideOpen: false,
      headTurned: false,
      headDown: false,
    });
  });

  it("sees closed eyes only when the eye shape and the blink blendshapes agree", () => {
    expect(classifyFace(face(CLOSED_EYES), blink(0.9))?.eyesClosed).toBe(true);
    // Glare or glasses can flatten the eye shape; the blink scores say open: not closed.
    expect(classifyFace(face(CLOSED_EYES), blink(0.1))?.eyesClosed).toBe(false);
    // Without blendshapes, the eye shape alone decides.
    expect(classifyFace(face(CLOSED_EYES))?.eyesClosed).toBe(true);
    // Blink scores alone (open eye shape) don't either.
    expect(classifyFace(face(), blink(0.9))?.eyesClosed).toBe(false);
  });

  it("sees a yawn-sized mouth from jawOpen, or the mouth shape without blendshapes", () => {
    expect(classifyFace(face(), [{ categoryName: "jawOpen", score: 0.8 }])?.mouthWideOpen).toBe(true);
    expect(classifyFace(face(), [{ categoryName: "jawOpen", score: 0.3 }])?.mouthWideOpen).toBe(false);
    expect(classifyFace(face({ 13: { y: 0.5 }, 14: { y: 0.6 } }))?.mouthWideOpen).toBe(true);
  });

  it("sees a turned head when the nose is well off the face's centre line", () => {
    expect(classifyFace(face({ 1: { x: 0.6 } }))?.headTurned).toBe(true);
    expect(classifyFace(face({ 1: { x: 0.4 } }))?.headTurned).toBe(true);
    expect(classifyFace(face({ 1: { x: 0.53 } }))?.headTurned).toBe(false); // a small turn is fine
  });

  it("sees a head tipped down when the nose sits close to the chin", () => {
    expect(classifyFace(face({ 1: { y: 0.6 } }))?.headDown).toBe(true);
    expect(classifyFace(face())?.headDown).toBe(false);
  });

  it("treats incomplete landmarks as unsure (null), not as a signal", () => {
    expect(classifyFace(face().slice(0, 100))).toBeNull();
  });
});

describe("frameSignals", () => {
  const calm = { eyesClosed: false, mouthWideOpen: false, headTurned: false, headDown: false };

  it("reports away, and nothing else, when there is no face", () => {
    expect(frameSignals(null, true, false)).toEqual({
      away: true,
      eyes_closed: false,
      yawn: false,
      head_turned: false,
      head_down: false,
      phone: false,
    });
  });

  it("counts a phone only together with the head down (not one lying beside the laptop)", () => {
    expect(frameSignals(calm, true, false).phone).toBe(false);
    expect(frameSignals({ ...calm, headDown: true }, true, false).phone).toBe(true);
    expect(frameSignals({ ...calm, headDown: true }, false, false).phone).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The detector, with a fake camera and fake models
// ---------------------------------------------------------------------------

function fakeCamera() {
  const track = { stop: vi.fn(), kind: "video" };
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  const getUserMedia = vi.fn<(constraints: MediaStreamConstraints) => Promise<MediaStream>>(async () => stream);
  return { track, stream, getUserMedia };
}

function fakeVideo() {
  const video = {
    srcObject: null as MediaStream | null,
    readyState: 4,
    videoWidth: 640,
    videoHeight: 480,
    play: vi.fn(async () => {}),
    pause: vi.fn(),
  };
  return video as unknown as HTMLVideoElement & { play: ReturnType<typeof vi.fn> };
}

function fakeModels(readings: FrameReading[]) {
  let index = 0;
  return {
    read: vi.fn<VisionModels["read"]>(() => readings[Math.min(index++, readings.length - 1)]),
    close: vi.fn<VisionModels["close"]>(),
  };
}

const present: FrameReading = { face: face(), blendshapes: [], phoneSeen: false };
const gone: FrameReading = { face: null, blendshapes: [], phoneSeen: false };
const yawning: FrameReading = { face: face(), blendshapes: [{ categoryName: "jawOpen", score: 0.9 }], phoneSeen: false };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("createFocusCamDetector", () => {
  it("matches the installed @mediapipe/tasks-vision version (the WASM URL uses it)", () => {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, "../../package.json"), "utf8"));
    expect(pkg.dependencies["@mediapipe/tasks-vision"]).toBe(MEDIAPIPE_VERSION);
  });

  it("asks only for video (no audio), at 2.5 frames a second, and sends only changes as text", async () => {
    vi.useFakeTimers();
    const camera = fakeCamera();
    const models = fakeModels([present, present, gone, gone, present]);
    const events: AwarenessSignalEvent[] = [];
    let clock = 0;
    const detector = createFocusCamDetector({
      onSignal: (event) => events.push(event),
      getUserMedia: camera.getUserMedia,
      loadModels: async () => models,
      createVideo: fakeVideo,
      now: () => clock,
    });
    await detector.start();
    expect(camera.getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false }));
    expect(detector.running).toBe(true);
    expect(models.read).toHaveBeenCalledTimes(1);

    clock = 400;
    await vi.advanceTimersByTimeAsync(399);
    expect(models.read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(models.read).toHaveBeenCalledTimes(2); // every 400 ms
    clock = 800;
    await vi.advanceTimersByTimeAsync(400); // gone
    clock = 1200;
    await vi.advanceTimersByTimeAsync(400); // still gone: nothing new
    clock = 1600;
    await vi.advanceTimersByTimeAsync(400); // back

    const away = events.filter((e) => e.signal === "away").map((e) => [e.active, e.timestamp]);
    expect(away).toEqual([
      [false, 0],
      [true, 800],
      [false, 1600],
    ]);
    // Every event is a few text fields: no frame, image, landmark or blendshape data.
    for (const event of events) {
      expect(Object.keys(event).sort()).toEqual(["active", "signal", "source", "timestamp"]);
      expect(event.source).toBe("camera");
    }
    detector.stop();
  });

  it("counts a yawn only once the mouth has stayed wide open for 1.2 s", async () => {
    vi.useFakeTimers();
    const events: AwarenessSignalEvent[] = [];
    let clock = 0;
    const detector = createFocusCamDetector({
      onSignal: (event) => events.push(event),
      getUserMedia: fakeCamera().getUserMedia,
      loadModels: async () => fakeModels([yawning, yawning, yawning, yawning, present]),
      createVideo: fakeVideo,
      now: () => clock,
    });
    await detector.start();
    for (const at of [400, 800, 1200, 1600, 2000, 2400]) {
      clock = at;
      await vi.advanceTimersByTimeAsync(400);
    }
    const yawns = events.filter((e) => e.signal === "yawn").map((e) => [e.active, e.timestamp]);
    // It ends once the mouth has stayed closed for 0.8 s (closed at 1.6 s).
    expect(yawns).toEqual([
      [false, 0],
      [true, 1200],
      [false, 2400],
    ]);
    detector.stop();
  });

  it("counts one long yawn once, even if one frame catches the mouth half-closed", async () => {
    vi.useFakeTimers();
    const events: AwarenessSignalEvent[] = [];
    let clock = 0;
    // Open for 1.6 s, one closed frame, open another 1.6 s, then closed for good.
    const frames = [yawning, yawning, yawning, yawning, present, yawning, yawning, yawning, yawning, present, present, present];
    const detector = createFocusCamDetector({
      onSignal: (event) => events.push(event),
      getUserMedia: fakeCamera().getUserMedia,
      loadModels: async () => fakeModels(frames),
      createVideo: fakeVideo,
      now: () => clock,
    });
    await detector.start();
    for (let at = 400; at <= 5200; at += 400) {
      clock = at;
      await vi.advanceTimersByTimeAsync(400);
    }
    const starts = events.filter((e) => e.signal === "yawn" && e.active);
    expect(starts).toHaveLength(1);
    expect(events.filter((e) => e.signal === "yawn").at(-1)?.active).toBe(false);
    detector.stop();
  });

  it("stops every camera track on stop(), and stops analysing", async () => {
    vi.useFakeTimers();
    const camera = fakeCamera();
    const models = fakeModels([present]);
    const detector = createFocusCamDetector({
      onSignal: () => {},
      getUserMedia: camera.getUserMedia,
      loadModels: async () => models,
      createVideo: fakeVideo,
    });
    await detector.start();
    detector.stop();
    expect(camera.track.stop).toHaveBeenCalledTimes(1);
    expect(detector.running).toBe(false);
    const reads = models.read.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(models.read).toHaveBeenCalledTimes(reads);
    detector.stop(); // twice is fine
    expect(camera.track.stop).toHaveBeenCalledTimes(1);
  });

  it("gives MediaPipe strictly increasing timestamps, even if the clock stalls or steps back", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const clock = [1000, 1000, 900, 1500];
    let call = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock[Math.min(call++, clock.length - 1)]);
    const models = fakeModels([present]);
    const detector = createFocusCamDetector({
      onSignal: () => {},
      getUserMedia: fakeCamera().getUserMedia,
      loadModels: async () => models,
      createVideo: fakeVideo,
    });
    await detector.start();
    await vi.advanceTimersByTimeAsync(400 * 3);
    detector.stop();
    const stamps = models.read.mock.calls.map(([, ts]) => ts);
    expect(stamps.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < stamps.length; i++) expect(stamps[i]).toBeGreaterThan(stamps[i - 1]);
    expect(stamps.at(-1)).toBe(1500); // a clock that moves on is used as is
    vi.restoreAllMocks();
  });

  it("keeps the models across a pause, and frees them on dispose()", async () => {
    const loadModels = vi.fn(async () => fakeModels([present]));
    const detector = createFocusCamDetector({
      onSignal: () => {},
      getUserMedia: fakeCamera().getUserMedia,
      loadModels,
      createVideo: fakeVideo,
    });
    await detector.start();
    detector.stop();
    await detector.start();
    expect(loadModels).toHaveBeenCalledTimes(1);
    const models = await loadModels.mock.results[0].value;
    detector.dispose();
    expect(models.close).toHaveBeenCalled();
  });

  it("stops the camera it just opened if it was turned off while starting", async () => {
    const camera = fakeCamera();
    let release!: () => void;
    const detector = createFocusCamDetector({
      onSignal: () => {},
      getUserMedia: camera.getUserMedia,
      loadModels: () =>
        new Promise((done) => {
          release = () => done(fakeModels([present]));
        }),
      createVideo: fakeVideo,
    });
    const starting = detector.start();
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    detector.stop();
    release();
    await starting;
    expect(camera.track.stop).toHaveBeenCalled();
    expect(detector.running).toBe(false);
  });

  /** A camera that opens a new stream (with its own track) each time it is asked. */
  function cameras() {
    const tracks: { stop: ReturnType<typeof vi.fn>; live: () => boolean }[] = [];
    const getUserMedia = vi.fn(async () => {
      const stop = vi.fn();
      tracks.push({ stop, live: () => stop.mock.calls.length === 0 });
      return { getTracks: () => [{ stop, kind: "video" }] } as unknown as MediaStream;
    });
    return { tracks, getUserMedia, live: () => tracks.filter((t) => t.live()).length };
  }
  /** Models that arrive only when the test says so (the first download takes a while). */
  function slowModels() {
    const loads: { models: ReturnType<typeof fakeModels>; arrive: () => void }[] = [];
    const loadModels = () =>
      new Promise<VisionModels>((done) => {
        const models = fakeModels([present]);
        loads.push({ models, arrive: () => done(models) });
      });
    return { loads, loadModels };
  }

  it("a second start() while the first is still opening shares it: one camera, one model load", async () => {
    const camera = cameras();
    const slow = slowModels();
    const detector = createFocusCamDetector({
      onSignal: () => {},
      getUserMedia: camera.getUserMedia,
      loadModels: slow.loadModels,
      createVideo: fakeVideo,
    });
    const first = detector.start();
    await vi.waitFor(() => expect(slow.loads).toHaveLength(1));
    const second = detector.start();
    slow.loads[0].arrive();
    await Promise.all([first, second]);
    expect(camera.getUserMedia).toHaveBeenCalledTimes(1);
    expect(slow.loads).toHaveLength(1);
    expect(detector.running).toBe(true);
    detector.stop();
    expect(camera.live()).toBe(0);
  });

  it("stop() closes a camera that is still waiting for the models, at once (a break began)", async () => {
    const camera = cameras();
    const slow = slowModels();
    const detector = createFocusCamDetector({
      onSignal: () => {},
      getUserMedia: camera.getUserMedia,
      loadModels: slow.loadModels,
      createVideo: fakeVideo,
    });
    const first = detector.start();
    await vi.waitFor(() => expect(slow.loads).toHaveLength(1));
    expect(camera.live()).toBe(1);
    detector.stop();
    expect(camera.live()).toBe(0); // the light goes off now, not when the download ends

    // The break ends before the download does: start again. Only the new camera stays on.
    const again = detector.start();
    await vi.waitFor(() => expect(camera.getUserMedia).toHaveBeenCalledTimes(2));
    slow.loads[0].arrive();
    await Promise.all([first, again]);
    expect(detector.running).toBe(true);
    expect(slow.loads).toHaveLength(1); // the download in progress was shared, not repeated
    expect(camera.live()).toBe(1);
    expect(camera.tracks[0].live()).toBe(false);

    detector.dispose();
    expect(camera.live()).toBe(0);
    expect(slow.loads[0].models.close).toHaveBeenCalledTimes(1);
  });

  it("closes models that finish downloading after dispose() (the page was left mid-download)", async () => {
    const camera = cameras();
    const slow = slowModels();
    const detector = createFocusCamDetector({
      onSignal: () => {},
      getUserMedia: camera.getUserMedia,
      loadModels: slow.loadModels,
      createVideo: fakeVideo,
    });
    const starting = detector.start();
    await vi.waitFor(() => expect(slow.loads).toHaveLength(1));
    detector.dispose();
    slow.loads[0].arrive();
    await starting;
    expect(slow.loads[0].models.close).toHaveBeenCalledTimes(1);
    expect(camera.live()).toBe(0);
    await detector.start(); // a disposed detector never reopens the camera
    expect(camera.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it("stops and says so when the camera ends by itself (unplugged, permission taken back)", async () => {
    vi.useFakeTimers();
    let ended: (() => void) | undefined;
    const stop = vi.fn();
    const track = { kind: "video", stop, addEventListener: (type: string, fn: () => void) => type === "ended" && (ended = fn) };
    const onCameraLost = vi.fn();
    const models = fakeModels([present]);
    const detector = createFocusCamDetector({
      onSignal: () => {},
      getUserMedia: async () => ({ getTracks: () => [track] }) as unknown as MediaStream,
      loadModels: async () => models,
      createVideo: fakeVideo,
      onCameraLost,
    });
    await detector.start();
    expect(detector.running).toBe(true);
    ended!();
    expect(detector.running).toBe(false);
    expect(onCameraLost).toHaveBeenCalledTimes(1);
    const reads = models.read.mock.calls.length;
    await vi.advanceTimersByTimeAsync(2000);
    expect(models.read.mock.calls.length).toBe(reads); // no more frames
    ended!(); // a late second event changes nothing
    expect(onCameraLost).toHaveBeenCalledTimes(1);
  });

  it("reports a blocked camera as a permission error", async () => {
    const denied = Object.assign(new Error("denied"), { name: "NotAllowedError" });
    const detector = createFocusCamDetector({
      onSignal: () => {},
      getUserMedia: () => Promise.reject(denied),
      loadModels: async () => fakeModels([present]),
      createVideo: fakeVideo,
    });
    await expect(detector.start()).rejects.toMatchObject({ name: "FocusCamError", code: "permission" });
    expect(detector.running).toBe(false);
  });

  it("closes the camera when the models can't load (offline), with a model error", async () => {
    const camera = fakeCamera();
    const detector = createFocusCamDetector({
      onSignal: () => {},
      getUserMedia: camera.getUserMedia,
      loadModels: () => Promise.reject(new Error("offline")),
      createVideo: fakeVideo,
    });
    await expect(detector.start()).rejects.toMatchObject({ code: "model" });
    expect(camera.track.stop).toHaveBeenCalled();
  });

  it("reports a browser without camera support as unsupported", async () => {
    vi.stubGlobal("navigator", {});
    const detector = createFocusCamDetector({ onSignal: () => {}, loadModels: async () => fakeModels([present]) });
    await expect(detector.start()).rejects.toMatchObject({ code: "unsupported" });
  });

  it("never touches the network itself: no fetch while it runs", async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const detector = createFocusCamDetector({
      onSignal: () => {},
      getUserMedia: fakeCamera().getUserMedia,
      loadModels: async () => fakeModels([present, gone, yawning]),
      createVideo: fakeVideo,
    });
    await detector.start();
    await vi.advanceTimersByTimeAsync(4000);
    detector.stop();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("filters benign MediaPipe/TFLite INFO and delegate chatter without hiding real errors", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      withQuietMediaPipeLogs(() => {
        console.error("INFO: Created TensorFlow Lite XNNPACK delegate for CPU.");
        console.warn("W1225 19:12:13.557000 1900640 gl_context.cc:1060] OpenGL error checking is disabled");
        console.error("Real error: WebGL context failed");
        console.warn("Real warning");
      });
      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledWith("Real error: WebGL context failed");
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledWith("Real warning");
    } finally {
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });
});
