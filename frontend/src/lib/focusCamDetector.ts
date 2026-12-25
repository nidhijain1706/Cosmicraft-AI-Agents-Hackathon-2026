/**
 * Focus Cam: on-device signal detection with `@mediapipe/tasks-vision` (#61).
 *
 * Privacy boundary (docs/FOCUS_AWARENESS_PRIVACY.md §1, §2):
 * - The camera opens only from `start()`, which the app calls after the
 *   student has agreed to the consent dialog and pressed the button.
 * - Frames go from a detached `<video>` element straight into the on-device
 *   models. Nothing is drawn, encoded, stored or sent: there is no canvas,
 *   no snapshot and no upload anywhere in this module.
 * - What leaves this module is only text: `{ source: "camera", signal,
 *   active, timestamp }`, and only when a signal changes.
 * - `stop()` stops every camera track at once.
 * - The model code and files download only on the first `start()`. Nobody
 *   who keeps Focus Cam off downloads any of it.
 *
 * It analyses 2.5 frames a second (`AWARENESS_TIMING.cameraFrameIntervalMs`),
 * not 30, to keep laptops cool and quiet.
 *
 * The face rules are deliberately cautious (prefer missing a moment over a
 * wrong guess). They come from face landmarks and blendshapes, never skin
 * colour, and "That's not right" is always one click away.
 */

import { AWARENESS_TIMING } from "@/lib/awarenessConfig";
import type { AwarenessSignalEvent, CameraSignal } from "@/lib/checkInEngine";

/** Must match the installed `@mediapipe/tasks-vision` (checked by a test). */
export const MEDIAPIPE_VERSION = "0.10.17";
/** The WebAssembly runtime for the installed version. */
export const MEDIAPIPE_WASM_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`;
/** Google's published Face Landmarker model (face landmarks + blendshapes). */
export const FACE_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
/** Google's published EfficientDet-Lite0 object detector, asked only about phones. */
export const PHONE_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite";

// ---------------------------------------------------------------------------
// Face rules (pure)
// ---------------------------------------------------------------------------

export interface Point {
  x: number;
  y: number;
}

export interface BlendshapeScore {
  categoryName: string;
  score: number;
}

export interface FaceSignals {
  eyesClosed: boolean;
  /** Mouth wide open, as in a yawn (a yawn also has to last, see `YAWN_MIN_MS`). */
  mouthWideOpen: boolean;
  headTurned: boolean;
  headDown: boolean;
}

/** Face Landmarker indices (478-point mesh). */
const LEFT_EYE = [33, 160, 158, 133, 153, 144] as const;
const RIGHT_EYE = [362, 385, 387, 263, 373, 380] as const;
const NOSE_TIP = 1;
const LEFT_CHEEK = 234;
const RIGHT_CHEEK = 454;
const CHIN = 152;
const UPPER_LIP = 13;
const LOWER_LIP = 14;
const MOUTH_LEFT = 78;
const MOUTH_RIGHT = 308;

/** Eye aspect ratio below this looks closed (open eyes sit around 0.25 to 0.3). */
export const EAR_CLOSED = 0.18;
/** Eyes count as closed only if the blink blendshapes agree this strongly too. */
export const BLINK_CLOSED = 0.5;
/** `jawOpen` blendshape (or mouth aspect ratio without blendshapes) for a yawn-sized mouth. */
export const JAW_OPEN_YAWN = 0.6;
/** How long the mouth stays wide open before it counts as a yawn, not talking. */
export const YAWN_MIN_MS = 1200;
/** A yawn ends once the mouth has been closed this long (a one-frame dip doesn't split it in two). */
export const YAWN_END_MS = 800;
/** Nose this far off the face's centre line (share of face width) means the head is turned. */
export const HEAD_TURN_RATIO = 0.25;
/** Nose this far down from the eyes towards the chin means the head is tipped down. */
export const HEAD_DOWN_RATIO = 0.68;

const distance = (a: Point, b: Point, aspect: number) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);

/** Eye aspect ratio: eyelid gap over eye width (Soukupová & Čech). */
function eyeAspectRatio(points: readonly Point[], eye: readonly number[], aspect: number): number {
  const [p1, p2, p3, p4, p5, p6] = eye.map((i) => points[i]);
  const width = distance(p1, p4, aspect);
  return width > 0 ? (distance(p2, p6, aspect) + distance(p3, p5, aspect)) / (2 * width) : 1;
}

/**
 * What one face shows. `aspect` is the frame's width / height: landmarks are
 * normalised to each side separately, so distances need it.
 * Returns `null` when the landmarks are incomplete (an unsure frame counts as nothing).
 */
export function classifyFace(
  points: readonly Point[],
  blendshapes: readonly BlendshapeScore[] = [],
  aspect = 4 / 3,
): FaceSignals | null {
  if (points.length < 468) return null;
  const score = (name: string) => blendshapes.find((b) => b.categoryName === name)?.score;

  const ear = (eyeAspectRatio(points, LEFT_EYE, aspect) + eyeAspectRatio(points, RIGHT_EYE, aspect)) / 2;
  const blinkLeft = score("eyeBlinkLeft");
  const blinkRight = score("eyeBlinkRight");
  const blinkAgrees =
    blinkLeft === undefined || blinkRight === undefined || (blinkLeft + blinkRight) / 2 >= BLINK_CLOSED;
  const eyesClosed = ear < EAR_CLOSED && blinkAgrees;

  const jawOpen = score("jawOpen");
  const mouthWidth = distance(points[MOUTH_LEFT], points[MOUTH_RIGHT], aspect);
  const mouthAspect = mouthWidth > 0 ? distance(points[UPPER_LIP], points[LOWER_LIP], aspect) / mouthWidth : 0;
  const mouthWideOpen = (jawOpen ?? mouthAspect) >= JAW_OPEN_YAWN;

  const nose = points[NOSE_TIP];
  const left = points[LEFT_CHEEK];
  const right = points[RIGHT_CHEEK];
  const faceWidth = Math.abs(right.x - left.x);
  const headTurned = faceWidth > 0 && Math.abs(nose.x - (left.x + right.x) / 2) / faceWidth > HEAD_TURN_RATIO;

  const eyeLine = (points[LEFT_EYE[0]].y + points[RIGHT_EYE[3]].y) / 2;
  const chin = points[CHIN].y;
  const headDown = chin > eyeLine && (nose.y - eyeLine) / (chin - eyeLine) > HEAD_DOWN_RATIO;

  return { eyesClosed, mouthWideOpen, headTurned, headDown };
}

/** The camera signals for one frame. No face means away (and nothing else). */
export function frameSignals(face: FaceSignals | null, phoneSeen: boolean, yawning: boolean): Record<CameraSignal, boolean> {
  if (!face) {
    return { away: true, eyes_closed: false, yawn: false, head_turned: false, head_down: false, phone: false };
  }
  return {
    away: false,
    eyes_closed: face.eyesClosed,
    yawn: yawning,
    head_turned: face.headTurned,
    head_down: face.headDown,
    // A phone lying beside the laptop isn't "using the phone": only with the head down.
    phone: phoneSeen && face.headDown,
  };
}

// ---------------------------------------------------------------------------
// The detector
// ---------------------------------------------------------------------------

/** One frame's model output, in the shape the face rules need. */
export interface FrameReading {
  /** Landmarks of the first face, or `null` when there is no face. */
  face: Point[] | null;
  blendshapes: BlendshapeScore[];
  phoneSeen: boolean;
}

/** The on-device models, behind a small seam so tests can fake them. */
export interface VisionModels {
  read(video: HTMLVideoElement, timestampMs: number): FrameReading;
  close(): void;
}

export type FocusCamErrorCode = "unsupported" | "permission" | "camera" | "model";

export class FocusCamError extends Error {
  constructor(
    readonly code: FocusCamErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "FocusCamError";
  }
}

export interface FocusCamDetectorOptions {
  onSignal: (event: AwarenessSignalEvent) => void;
  intervalMs?: number;
  /** Defaults to `navigator.mediaDevices.getUserMedia`. */
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  /** Defaults to loading MediaPipe on demand. */
  loadModels?: () => Promise<VisionModels>;
  /** Defaults to a detached, muted `<video>` that is never put on the page. */
  createVideo?: () => HTMLVideoElement;
  now?: () => number;
  /**
   * The camera stopped by itself (unplugged, or permission taken away). The
   * detector has already stopped; the app should show the camera as off.
   */
  onCameraLost?: () => void;
}

export interface FocusCamDetector {
  /** Open the camera and start analysing. Rejects with `FocusCamError`. */
  start(): Promise<void>;
  /** Stop analysing and stop every camera track. Safe to call twice. */
  stop(): void;
  /** `stop()`, and free the models too. */
  dispose(): void;
  readonly running: boolean;
}

const CAMERA_SIGNAL_ORDER: readonly CameraSignal[] = ["away", "eyes_closed", "yawn", "head_turned", "head_down", "phone"];

export function createFocusCamDetector(options: FocusCamDetectorOptions): FocusCamDetector {
  const {
    onSignal,
    intervalMs = AWARENESS_TIMING.cameraFrameIntervalMs,
    getUserMedia = defaultGetUserMedia,
    loadModels = loadMediaPipeModels,
    createVideo = defaultVideo,
    now = Date.now,
    onCameraLost,
  } = options;

  let models: VisionModels | null = null;
  let stream: MediaStream | null = null;
  let video: HTMLVideoElement | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** Bumped by stop(): a start() still awaiting the camera or models gives up. */
  let generation = 0;
  let running = false;
  /** The camera a start() has opened but not yet handed over (stop() closes it at once). */
  let pending: { stream: MediaStream; video: HTMLVideoElement } | null = null;
  /** The start() in progress, shared by a second call instead of opening a second camera. */
  let starting: { generation: number; done: Promise<void> } | null = null;
  let disposed = false;
  /** The one model download in progress, shared by every start(). */
  let modelsLoading: Promise<VisionModels | null> | null = null;

  function ensureModels(): Promise<VisionModels | null> {
    if (models) return Promise.resolve(models);
    modelsLoading ??= loadModels().then(
      (loaded) => {
        modelsLoading = null;
        // The detector was disposed (page left) while they downloaded: free them.
        if (disposed) {
          loaded.close();
          return null;
        }
        models = loaded;
        return loaded;
      },
      (error: unknown) => {
        modelsLoading = null; // so "Try again" downloads again
        throw error;
      },
    );
    return modelsLoading;
  }
  let last: Partial<Record<CameraSignal, boolean>> = {};
  /** MediaPipe's detectForVideo throws unless each timestamp is later than the one before. */
  let lastReadTs = Number.NEGATIVE_INFINITY;
  let mouthOpenSince: number | null = null;
  let mouthClosedSince: number | null = null;

  function emit(signals: Record<CameraSignal, boolean>, at: number) {
    for (const signal of CAMERA_SIGNAL_ORDER) {
      const active = signals[signal];
      if (last[signal] === active) continue;
      last[signal] = active;
      onSignal({ source: "camera", signal, active, timestamp: at });
    }
  }

  function analyse() {
    if (!running || !video || !models) return;
    if (video.readyState >= 2 /* HAVE_CURRENT_DATA */) {
      const at = now();
      let reading: FrameReading | null = null;
      try {
        lastReadTs = Math.max(lastReadTs + 1, performance.now());
        reading = models.read(video, lastReadTs);
      } catch {
        reading = null; // One bad frame: skip it.
      }
      if (reading) {
        const aspect = video.videoWidth > 0 && video.videoHeight > 0 ? video.videoWidth / video.videoHeight : 4 / 3;
        const face = reading.face ? classifyFace(reading.face, reading.blendshapes, aspect) : null;
        // An unsure frame (incomplete landmarks) is skipped, not counted as "away".
        if (!reading.face || face) {
          if (face?.mouthWideOpen) {
            mouthOpenSince ??= at;
            mouthClosedSince = null;
          } else if (mouthOpenSince !== null) {
            mouthClosedSince ??= at;
            if (at - mouthClosedSince >= YAWN_END_MS) mouthOpenSince = mouthClosedSince = null;
          }
          // Measured to the moment the mouth last closed, so a dip doesn't count as yawn time.
          const yawning = mouthOpenSince !== null && (mouthClosedSince ?? at) - mouthOpenSince >= YAWN_MIN_MS;
          emit(frameSignals(face, reading.phoneSeen, yawning), at);
        }
      }
    }
    timer = setTimeout(analyse, intervalMs);
  }

  function closeCamera(opened: MediaStream, element: HTMLVideoElement | null) {
    for (const track of opened.getTracks()) track.stop();
    if (element) {
      element.pause();
      element.srcObject = null;
    }
  }

  function release() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (pending) closeCamera(pending.stream, pending.video);
    pending = null;
    if (stream) closeCamera(stream, video);
    stream = null;
    video = null;
  }

  function halt() {
    generation++;
    running = false;
    release();
    last = {};
    mouthOpenSince = null;
    mouthClosedSince = null;
  }

  async function open(mine: number): Promise<void> {
    let opened: MediaStream | null = null;
    let element: HTMLVideoElement | null = null;
    try {
      opened = await getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      if (mine !== generation) {
        closeCamera(opened, null);
        return;
      }
      element = createVideo();
      element.srcObject = opened;
      // From here stop() can reach this camera even while the models download.
      pending = { stream: opened, video: element };
      await element.play();
      let ready: VisionModels | null;
      try {
        ready = await ensureModels();
      } catch (error) {
        throw new FocusCamError("model", "Focus Cam couldn't load its on-device model.", { cause: error });
      }
      // stop() ran meanwhile: it has already closed this camera.
      if (mine !== generation || !ready) return;
      pending = null;
      stream = opened;
      video = element;
      for (const track of opened.getTracks()) {
        track.addEventListener?.("ended", () => {
          if (stream !== opened) return; // already stopped or replaced
          halt();
          onCameraLost?.();
        });
      }
      running = true;
      last = {};
      mouthOpenSince = null;
      mouthClosedSince = null;
      analyse();
    } catch (error) {
      if (mine !== generation) return;
      if (pending?.stream === opened) pending = null;
      if (opened) closeCamera(opened, element);
      throw toFocusCamError(error);
    }
  }

  return {
    get running() {
      return running;
    },

    start() {
      if (running || disposed) return Promise.resolve();
      // Already opening (and not stopped since): wait for that one.
      if (starting && starting.generation === generation) return starting.done;
      const mine = ++generation;
      const done = open(mine);
      starting = { generation: mine, done };
      const clear = () => {
        if (starting?.done === done) starting = null;
      };
      done.then(clear, clear);
      return done;
    },

    stop: halt,

    dispose() {
      disposed = true;
      halt();
      models?.close();
      models = null;
    },
  };
}

function toFocusCamError(error: unknown): FocusCamError {
  if (error instanceof FocusCamError) return error;
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return new FocusCamError("permission", "Camera permission was blocked.", { cause: error });
  }
  return new FocusCamError("camera", "Focus Cam couldn't open the camera.", { cause: error });
}

function defaultGetUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream> {
  const media = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
  if (!media?.getUserMedia) {
    return Promise.reject(new FocusCamError("unsupported", "This browser can't share a camera with web pages."));
  }
  return media.getUserMedia(constraints);
}

function defaultVideo(): HTMLVideoElement {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  return video;
}

const MEDIAPIPE_NOISE =
  /^(?:INFO:\s*(?:Created TensorFlow Lite|XNNPACK)\b|W\d{4}\s+\d{2}:\d{2}:\d{2}\.\d+\s+\d+\s+\S+\.cc:\d+\])/;

let activeMediaPipeFilterCount = 0;
let savedConsoleError: typeof console.error | null = null;
let savedConsoleWarn: typeof console.warn | null = null;

function isMediaPipeNoise(args: unknown[]): boolean {
  return typeof args[0] === "string" && MEDIAPIPE_NOISE.test(args[0].trimStart());
}

function acquireMediaPipeConsoleFilter(): () => void {
  if (activeMediaPipeFilterCount === 0) {
    const origError = console.error;
    const origWarn = console.warn;
    savedConsoleError = origError;
    savedConsoleWarn = origWarn;
    console.error = (...args: unknown[]) => {
      if (!isMediaPipeNoise(args)) origError.apply(console, args);
    };
    console.warn = (...args: unknown[]) => {
      if (!isMediaPipeNoise(args)) origWarn.apply(console, args);
    };
  }
  activeMediaPipeFilterCount += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeMediaPipeFilterCount = Math.max(0, activeMediaPipeFilterCount - 1);
    if (activeMediaPipeFilterCount === 0) {
      if (savedConsoleError) console.error = savedConsoleError;
      if (savedConsoleWarn) console.warn = savedConsoleWarn;
      savedConsoleError = null;
      savedConsoleWarn = null;
    }
  };
}

/**
 * Emscripten routes MediaPipe/TFLite C++ stderr (`INFO:` / `W...` delegate notices)
 * through `console.error`, which triggers Next.js dev error overlays even when Focus Cam
 * succeeds cleanly. Silence only those known benign lines while running MediaPipe calls.
 */
export function withQuietMediaPipeLogs<T>(fn: () => T): T {
  const release = acquireMediaPipeConsoleFilter();
  try {
    return fn();
  } finally {
    release();
  }
}

/** Load MediaPipe and both models, preferring the GPU and falling back to the CPU. */
async function loadMediaPipeModels(): Promise<VisionModels> {
  const release = acquireMediaPipeConsoleFilter();
  try {
    const vision = await import("@mediapipe/tasks-vision");
    const fileset = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
    const withDelegate = async <T>(create: (delegate: "GPU" | "CPU") => Promise<T>): Promise<T> => {
      try {
        return await create("GPU");
      } catch {
        return create("CPU");
      }
    };
    const faces = await withDelegate((delegate) =>
      vision.FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate },
        runningMode: "VIDEO",
        numFaces: 1,
        outputFaceBlendshapes: true,
      }),
    );
    const phones = await withDelegate((delegate) =>
      vision.ObjectDetector.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: PHONE_MODEL_URL, delegate },
        runningMode: "VIDEO",
        categoryAllowlist: ["cell phone"],
        scoreThreshold: 0.5,
        maxResults: 1,
      }),
    ).catch((error: unknown) => {
      faces.close();
      throw error;
    });
    return {
      read(video, timestampMs) {
        return withQuietMediaPipeLogs(() => {
          const face = faces.detectForVideo(video, timestampMs);
          const objects = phones.detectForVideo(video, timestampMs);
          return {
            face: face.faceLandmarks[0] ?? null,
            blendshapes: face.faceBlendshapes[0]?.categories ?? [],
            phoneSeen: objects.detections.some((d) => d.categories.some((c) => c.categoryName === "cell phone")),
          };
        });
      },
      close() {
        faces.close();
        phones.close();
      },
    };
  } finally {
    release();
  }
}
