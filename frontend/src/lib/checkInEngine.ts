/**
 * The shared "Notice – Wait – Ask – Act" check-in engine (#61).
 *
 * Sources (Focus Cam today, Screen Awareness later) send tiny text signals:
 * `{ source, signal, active, timestamp, hostname? }`. Never images. The
 * engine decides when REBOT should ask, and the app does the asking (see
 * `useFocusAwareness`).
 *
 * - **Notice / Wait:** each kind of check-in has a sliding window (1 minute
 *   for Focus Cam's drowsy, phone, head turned and away; about 3 minutes for
 *   Screen Watch's sites and tab). It triggers only once the signal has been
 *   going for the whole window, is on now, and was on for at least 80% of it.
 *   A blink or a glance away doesn't reset the count; a clear stop (off for
 *   longer than the other 20% of the window) starts it over.
 * - **Ask:** one check-in at a time; if several hold at once, the most
 *   important wins (drowsy > phone > site > head turned > away).
 * - **Act:** at least 5 minutes from one check-in to the next, counted from
 *   when REBOT asked (so if nobody answers and the signal goes on, she asks
 *   again 5 minutes after the last time). The student's answer can make her
 *   quieter for that kind: 25 minutes after "Studying" or "I'm fine", twice
 *   the cooldown after "That's not right", and "Not now" backs off 5 minutes
 *   and tries once more later.
 *
 * Screen Awareness (#62) feeds the same engine: `site` (a blocklisted or
 * unknown site, with its hostname) and `tab_left` (the REBOT tab is hidden,
 * when no extension is connected). "Studying" on a site quiets that site
 * only; a `tab_left` check-in, like `away`, waits for the student to come
 * back and then welcomes them.
 *
 * Head down with the screen still (no distracting site, REBOT's tab in view)
 * and no phone in sight looks like reading or writing on paper, so
 * closed-looking eyes don't count then, for the first 2 minutes: kept up
 * longer, it is more likely a nap over the desk. A face lost while its eyes
 * were closed still counts as eyes-closed for a few seconds, so a dozing
 * student whose face the tracker keeps losing is still noticed. Breaks and games pause the engine and
 * clear what it has seen.
 *
 * Pure and clock-free: callers pass the time, so it runs the same in tests.
 */

import {
  CHECK_IN_PRIORITY,
  engineConfigFor,
  type CheckInEngineConfig,
  type CheckInFamily,
} from "@/lib/awarenessConfig";
import type { AwarenessAction } from "@/types/rebot";

/** What Focus Cam reports. `yawn` is on while one yawn lasts. */
export type CameraSignal = "eyes_closed" | "yawn" | "phone" | "head_turned" | "away" | "head_down";
/** What Screen Awareness reports (#62): a distracting site, or the student left the REBOT tab. */
export type ScreenSignal = "site" | "tab_left";
export type EngineSignal = CameraSignal | ScreenSignal;

const CAMERA_SIGNALS: ReadonlySet<string> = new Set<CameraSignal>([
  "eyes_closed",
  "yawn",
  "phone",
  "head_turned",
  "away",
  "head_down",
]);
const SCREEN_SIGNALS: ReadonlySet<string> = new Set<ScreenSignal>(["site", "tab_left"]);

/** One signal change. Text only: there is nowhere to put an image. */
export interface AwarenessSignalEvent {
  source: "camera" | "screen";
  signal: EngineSignal;
  active: boolean;
  /** Milliseconds (`Date.now()`). */
  timestamp: number;
  /** Screen signals only: a bare hostname such as `youtube.com`. */
  hostname?: string;
}

/** The signal sent to `POST /v1/focus/awareness/checkin`. */
export type CheckInSignal = "drowsy" | "yawning" | "phone" | "site_check" | "tab_left" | "head_turned" | "away";

export interface CheckIn {
  id: number;
  family: CheckInFamily;
  signal: CheckInSignal;
  /** How long the signal was on in its window (seconds). */
  durationSec: number;
  host?: string;
  openedAt: number;
}

/** How a check-in ended: the student's button, no answer in time, or they came back. */
export type CheckInOutcome = AwarenessAction | "expired" | "returned";

export type EngineEvent =
  | { kind: "check_in"; checkIn: CheckIn }
  /** The student is back after an away / head-turned / tab-left check-in. */
  | { kind: "welcome_back"; family: CheckInFamily; checkIn: CheckIn }
  /** Nobody answered in time; REBOT quietly lets it go. */
  | { kind: "expired"; checkIn: CheckIn };

/** Which source noticed a check-in: sites and leaving the tab are Screen Watch, the rest Focus Cam. */
export function checkInSource(checkIn: Pick<CheckIn, "family">): AwarenessSignalEvent["source"] {
  return checkIn.family === "site" ? "screen" : "camera";
}

/** On/off over time, stored as change points. Time before the first point counts as off. */
class StepSeries {
  private points: { t: number; active: boolean }[] = [];
  /** prune() has dropped older changes. */
  private trimmed = false;

  set(t: number, active: boolean): void {
    const last = this.points.at(-1);
    if ((last?.active ?? false) === active) return;
    // Undone at the same moment (two signals of one camera frame arriving one after the other):
    // the change never lasted, so it leaves no trace.
    const before = this.points.at(-2);
    if (last && t <= last.t && (before?.active ?? false) === active && (before || !this.trimmed)) {
      this.points.pop();
      return;
    }
    // Out-of-order timestamps are clamped so time never runs backwards.
    this.points.push({ t: last ? Math.max(t, last.t) : t, active });
  }

  get active(): boolean {
    return this.points.at(-1)?.active ?? false;
  }

  /** Milliseconds the signal has been off, or 0 while it is on. */
  offFor(now: number): number {
    const last = this.points.at(-1);
    if (!last) return Number.POSITIVE_INFINITY;
    return last.active ? 0 : Math.max(0, now - last.t);
  }

  /**
   * When the current run started: the first "on" after the last gap longer
   * than `gapMs`. `null` while off for longer than that (or never on).
   */
  runStartedAt(now: number, gapMs: number): number | null {
    const points = this.points;
    if (points.length === 0 || this.offFor(now) > gapMs) return null;
    for (let i = points.length - 2; i >= 0; i--) {
      if (!points[i].active && points[i + 1].t - points[i].t > gapMs) return points[i + 1].t;
    }
    // History was cut inside a short gap: the run was already going before the
    // oldest change kept (an "off" follows an "on"), so it started by then.
    if (this.trimmed && !points[0].active) return points[0].t;
    const first = points.find((point) => point.active);
    return first ? first.t : null;
  }

  /** Milliseconds on within `[now - windowMs, now]`. */
  activeMs(now: number, windowMs: number): number {
    const start = now - windowMs;
    let total = 0;
    for (let i = 0; i < this.points.length; i++) {
      const point = this.points[i];
      if (!point.active) continue;
      const from = Math.max(point.t, start);
      const to = Math.min(this.points[i + 1]?.t ?? now, now);
      if (to > from) total += to - from;
    }
    return total;
  }

  /** Forget changes older than `keepMs`, keeping the one that sets the state at the window start. */
  prune(now: number, keepMs: number): void {
    const cutoff = now - keepMs;
    while (this.points.length > 1 && this.points[1].t <= cutoff) {
      this.points.shift();
      this.trimmed = true;
    }
  }

  clear(): void {
    this.points = [];
    this.trimmed = false;
  }
}

type SeriesName = "drowsy_eyes" | "phone" | "site" | "tab_left" | "head_turned" | "away";

export class CheckInEngine {
  private config: CheckInEngineConfig;
  private series: Record<SeriesName, StepSeries> = {
    drowsy_eyes: new StepSeries(),
    phone: new StepSeries(),
    site: new StepSeries(),
    tab_left: new StepSeries(),
    head_turned: new StepSeries(),
    away: new StepSeries(),
  };
  /** Raw states the paper-study rule combines. */
  private raw = {
    eyesClosed: false,
    headDown: false,
    phone: false,
    site: false,
    tabLeft: false,
    yawn: false,
    away: false,
  };
  /** The face was lost while its eyes were closed: when, and whether the head was down (ms). */
  private closedFaceLost: { at: number; headDown: boolean } | null = null;
  /** Since when it has looked like reading on paper without a real break, and when it last did (ms). */
  private paperStudySince: number | null = null;
  private paperStudySeenAt: number | null = null;
  private yawns: number[] = [];
  private siteHost: string | undefined;
  /** Sites the student said they study on: not asked about until then (ms). */
  private hostQuietUntil = new Map<string, number>();
  private open: CheckIn | null = null;
  private nextId = 1;
  private quietUntil = 0;
  private familyQuietUntil: Partial<Record<CheckInFamily, number>> = {};
  private notNowCount: Partial<Record<CheckInFamily, number>> = {};
  /** An away / head-turned / tab-left check-in waiting for the student to come back. */
  private pendingReturn: CheckIn | null = null;
  private pausedFlag = false;

  constructor(config: CheckInEngineConfig = engineConfigFor()) {
    this.config = config;
  }

  setConfig(config: CheckInEngineConfig): void {
    this.config = config;
  }

  get paused(): boolean {
    return this.pausedFlag;
  }

  get openCheckIn(): CheckIn | null {
    return this.open;
  }

  /** Take one signal change. Unknown signals, and anything while paused, are ignored. */
  ingest(event: AwarenessSignalEvent): void {
    if (this.pausedFlag) return;
    const known = event.source === "camera" ? CAMERA_SIGNALS : SCREEN_SIGNALS;
    if (!known.has(event.signal) || !Number.isFinite(event.timestamp)) return;
    const t = event.timestamp;
    const active = event.active === true;

    switch (event.signal) {
      case "eyes_closed":
        this.raw.eyesClosed = active;
        break;
      case "head_down":
        this.raw.headDown = active;
        break;
      case "yawn":
        // A yawn counts when it starts.
        if (active && !this.raw.yawn) this.yawns.push(t);
        this.raw.yawn = active;
        break;
      case "phone":
        this.raw.phone = active;
        this.series.phone.set(t, active);
        break;
      case "site":
        this.raw.site = active;
        if (active) this.siteHost = event.hostname || undefined;
        this.refreshSite(t);
        break;
      case "tab_left":
        this.raw.tabLeft = active;
        this.series.tab_left.set(t, active);
        break;
      case "head_turned":
        this.series.head_turned.set(t, active);
        break;
      case "away":
        // The detector reports a lost face before it clears that face's signals, so
        // `raw.eyesClosed` still says how the eyes looked just before.
        if (active && !this.raw.away && this.raw.eyesClosed) {
          this.closedFaceLost = { at: t, headDown: this.raw.headDown };
        } else if (!active) {
          this.closedFaceLost = null;
        }
        this.raw.away = active;
        this.series.away.set(t, active);
        break;
    }
    this.refreshDrowsy(t);
  }

  /**
   * Paper study: head down, screen still (no distracting site, REBOT's tab in
   * view), no phone. Eyes that look closed then are most likely reading, so
   * they don't count towards "drowsy".
   */
  private refreshDrowsy(t: number): void {
    const lost = this.closedFaceLost;
    const carried = this.raw.away && lost !== null && t - lost.at <= this.config.faceLossCarrySec * 1000;
    const eyesClosed = this.raw.eyesClosed || carried;
    const headDown = this.raw.headDown || (carried && lost.headDown);
    const screenStill = !this.series.site.active && !this.raw.tabLeft;
    const looksLikePaper = eyesClosed && headDown && !this.raw.phone && screenStill;
    if (looksLikePaper) {
      // Only a real break starts the count again, not a moment between two signals of one frame
      // or a short loss of the face.
      const broke = this.paperStudySeenAt === null || t - this.paperStudySeenAt > this.config.faceLossCarrySec * 1000;
      if (this.paperStudySince === null || broke) this.paperStudySince = t;
      this.paperStudySeenAt = t;
    }
    const paperStudy =
      looksLikePaper &&
      this.paperStudySince !== null &&
      t - this.paperStudySince < this.config.paperStudyGraceSec * 1000;
    this.series.drowsy_eyes.set(t, eyesClosed && !paperStudy);
  }

  /** A site counts while it is on, unless the student said they study there. */
  private refreshSite(t: number): void {
    const host = this.siteHost;
    const quiet = host !== undefined && t < (this.hostQuietUntil.get(host) ?? 0);
    this.series.site.set(t, this.raw.site && !quiet);
  }

  /** Look at the signals now: maybe ask, welcome back, or let an old check-in go. */
  evaluate(now: number): EngineEvent | null {
    if (this.pausedFlag) return null;
    this.prune(now);
    // A site the student studies on counts again once its quiet time ends.
    if (this.raw.site) this.refreshSite(now);
    // "Is the screen still?" can change without a camera event (a site's quiet time ended,
    // Screen Watch stopped), so eyes that look closed are re-judged on every look.
    this.refreshDrowsy(now);

    const open = this.open;
    if (open && now - open.openedAt >= this.config.expirySec * 1000) {
      this.resolve(open, "expired", now);
      return { kind: "expired", checkIn: open };
    }

    const waiting = this.pendingReturn;
    if (waiting) {
      const presentMs = this.config.returnPresenceSec * 1000;
      // A head-turned student who then walks away isn't back: they also have to be at the desk.
      const atDesk = waiting.family !== "head_turned" || this.series.away.offFor(now) >= presentMs;
      if (atDesk && this.seriesFor(waiting).offFor(now) >= presentMs) {
        this.pendingReturn = null;
        if (this.open?.id === waiting.id) this.resolve(waiting, "returned", now);
        return { kind: "welcome_back", family: waiting.family, checkIn: waiting };
      }
    }

    if (this.open || now < this.quietUntil) return null;

    for (const family of CHECK_IN_PRIORITY) {
      if (now < (this.familyQuietUntil[family] ?? 0)) continue;
      const found = this.candidate(family, now);
      if (!found) continue;
      const checkIn: CheckIn = { id: this.nextId++, family, ...found, openedAt: now };
      this.open = checkIn;
      if (found.signal === "yawning") this.yawns = [];
      if (family === "away" || family === "head_turned" || found.signal === "tab_left") this.pendingReturn = checkIn;
      return { kind: "check_in", checkIn };
    }
    return null;
  }

  /** The student picked a button on the open check-in. Returns it, or `null` if none is open. */
  respond(action: AwarenessAction, now: number): CheckIn | null {
    const open = this.open;
    if (!open) return null;
    this.resolve(open, action, now);
    return open;
  }

  /**
   * Drop the open check-in without counting it as asked: no cooldown, no quiet time.
   * For a question REBOT never got to show. Returns whether it was open.
   */
  withdraw(id: number): boolean {
    if (this.open?.id !== id) return false;
    this.open = null;
    if (this.pendingReturn?.id === id) this.pendingReturn = null;
    return true;
  }

  /** Breaks and games: stop noticing and forget what was seen (a fresh start afterwards). */
  pause(): void {
    this.pausedFlag = true;
    this.clearSignals();
  }

  /** Whether REBOT is quiet about this site because the student studies there (for tests and debugging). */
  isHostQuiet(host: string, now: number): boolean {
    return now < (this.hostQuietUntil.get(host) ?? 0);
  }

  resume(): void {
    this.pausedFlag = false;
  }

  /**
   * Forget the signals of one source (it stopped), or of both (a pause).
   * Cooldowns stay. A check-in that source raised is withdrawn (it is about
   * something REBOT no longer watches, so it must neither block the other
   * source nor start a quiet time when it would have expired), and nobody is
   * waited on for a welcome back from it: without its signals, REBOT can't
   * tell whether they returned.
   */
  clearSignals(source?: AwarenessSignalEvent["source"]): void {
    if (this.open && (source === undefined || checkInSource(this.open) === source)) this.withdraw(this.open.id);
    if (source !== "screen") {
      for (const name of ["drowsy_eyes", "phone", "head_turned", "away"] as const) this.series[name].clear();
      this.raw = { ...this.raw, eyesClosed: false, headDown: false, phone: false, yawn: false, away: false };
      this.closedFaceLost = null;
      this.paperStudySince = null;
      this.paperStudySeenAt = null;
      this.yawns = [];
      if (this.pendingReturn && this.pendingReturn.signal !== "tab_left") this.pendingReturn = null;
    }
    if (source !== "camera") {
      this.series.site.clear();
      this.series.tab_left.clear();
      this.raw = { ...this.raw, site: false, tabLeft: false };
      this.siteHost = undefined;
      if (this.pendingReturn?.signal === "tab_left") this.pendingReturn = null;
    }
  }

  /** How long a check-in waits for an answer (seconds). */
  get expirySec(): number {
    return this.config.expirySec;
  }

  /** When REBOT may next ask about `family` (ms), for tests and debugging. */
  quietUntilFor(family: CheckInFamily): number {
    return Math.max(this.quietUntil, this.familyQuietUntil[family] ?? 0);
  }

  private resolve(checkIn: CheckIn, outcome: CheckInOutcome, now: number): void {
    if (this.open?.id === checkIn.id) this.open = null;
    const { family } = checkIn;
    const { cooldownSec, silenceSec, falseAlarmSilenceSec } = this.config;
    // The cooldown runs from when REBOT asked, so two check-ins are always at least this far
    // apart, and an ignored one that expires lets her ask again once the time is up.
    const cooldownEnd = checkIn.openedAt + cooldownSec * 1000;
    this.quietUntil = Math.max(this.quietUntil, cooldownEnd);
    const quietFamily = (sec: number) => {
      this.familyQuietUntil[family] = Math.max(this.familyQuietUntil[family] ?? 0, now + sec * 1000);
    };

    // "Studying" (or "That's not right") on a site quiets that site, not every site.
    const host = family === "site" ? checkIn.host : undefined;
    const quietHost = host !== undefined && (outcome === "studying" || outcome === "im_fine" || outcome === "false_alarm");
    if (quietHost) {
      const sec = outcome === "false_alarm" ? falseAlarmSilenceSec : silenceSec;
      this.hostQuietUntil.set(host, Math.max(this.hostQuietUntil.get(host) ?? 0, now + sec * 1000));
      this.notNowCount[family] = 0;
      this.refreshSite(now);
    } else if (outcome === "not_now") {
      // The first "Not now" backs off and asks once more later; the second means it.
      const repeats = this.notNowCount[family] ?? 0;
      this.notNowCount[family] = repeats >= 1 ? 0 : repeats + 1;
      quietFamily(repeats >= 1 ? silenceSec : cooldownSec);
    } else {
      this.notNowCount[family] = 0;
      if (outcome === "studying" || outcome === "im_fine") quietFamily(silenceSec);
      else if (outcome === "false_alarm") quietFamily(falseAlarmSilenceSec);
      else if (outcome === "expired") {
        this.familyQuietUntil[family] = Math.max(this.familyQuietUntil[family] ?? 0, cooldownEnd);
      }
    }
    // Only an unanswered (or still open) away check-in waits for a welcome back.
    if (outcome !== "expired" && outcome !== "returned" && this.pendingReturn?.id === checkIn.id) {
      this.pendingReturn = null;
    }
  }

  private candidate(family: CheckInFamily, now: number): Omit<CheckIn, "id" | "family" | "openedAt"> | null {
    const windowMs = this.config.windowSec[family] * 1000;
    const gapMs = (1 - this.config.presenceRatio) * windowMs;
    const holds = (series: StepSeries) => {
      if (!series.active) return false;
      const start = series.runStartedAt(now, gapMs);
      return (
        start !== null && now - start >= windowMs && series.activeMs(now, windowMs) >= this.config.presenceRatio * windowMs
      );
    };
    const seconds = (series: StepSeries) => Math.round((now - (series.runStartedAt(now, gapMs) ?? now)) / 1000);

    switch (family) {
      case "drowsy": {
        if (holds(this.series.drowsy_eyes)) {
          return { signal: "drowsy", durationSec: seconds(this.series.drowsy_eyes) };
        }
        const recent = this.yawns.filter((t) => t <= now && now - t <= this.config.yawnWindowSec * 1000);
        if (recent.length >= this.config.yawnCount) {
          return { signal: "yawning", durationSec: Math.round((now - recent[0]) / 1000) };
        }
        return null;
      }
      case "site":
        if (holds(this.series.site)) {
          return { signal: "site_check", durationSec: seconds(this.series.site), host: this.siteHost };
        }
        if (holds(this.series.tab_left)) return { signal: "tab_left", durationSec: seconds(this.series.tab_left) };
        return null;
      case "phone":
      case "head_turned":
      case "away":
        return holds(this.series[family]) ? { signal: family, durationSec: seconds(this.series[family]) } : null;
    }
  }

  private seriesFor(checkIn: CheckIn): StepSeries {
    if (checkIn.signal === "tab_left") return this.series.tab_left;
    return checkIn.family === "head_turned" ? this.series.head_turned : this.series.away;
  }

  private prune(now: number): void {
    const keepMs = Math.max(...Object.values(this.config.windowSec)) * 1000 + 1000;
    for (const series of Object.values(this.series)) series.prune(now, keepMs);
    this.yawns = this.yawns.filter((t) => now - t <= this.config.yawnWindowSec * 1000);
  }
}
