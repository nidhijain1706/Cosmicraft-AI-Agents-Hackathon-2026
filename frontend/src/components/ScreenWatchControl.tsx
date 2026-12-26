"use client";

/**
 * The Screen Watch card on the Focus page (#62), beside Focus Cam: off by
 * default, a plain-language consent dialog before the first use, a visible
 * "Screen watch on" light naming how it sees the screen (the REBOT Screen
 * Watch extension, or only whether this tab is hidden), one-click Pause and
 * Turn off, and the student's own lists of study sites and distractions.
 * How it stays private: docs/FOCUS_AWARENESS_PRIVACY.md and /privacy.
 */

import Link from "next/link";
import { useId, useRef, useState, type FormEvent } from "react";

import { AwarenessConsentDialog } from "@/components/AwarenessConsentDialog";
import type { ScreenWatchMode } from "@/lib/screenWatcher";
import { defaultSiteLists, MAX_SITES_PER_LIST, parseHostnameInput, type SiteLists } from "@/lib/siteLists";
import { useFocusAwareness, type ScreenWatchState } from "@/lib/useFocusAwareness";

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";
const BUTTON = "rounded-full px-5 py-2.5 text-[16.5px] font-medium transition-colors";
const LINK = "font-medium text-tb-ink underline decoration-tb-cloud-floor decoration-2 underline-offset-4";

const MODE_LABEL: Record<ScreenWatchMode, string> = {
  extension: "Extension connected",
  visibility_fallback: "Tab only",
};

export function ScreenWatchControl() {
  const awareness = useFocusAwareness();
  const [consentOpen, setConsentOpen] = useState(false);
  const [listsOpen, setListsOpen] = useState(false);
  const turnOnButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const listsId = useId();
  if (!awareness) return null;
  const { screenState, screenMode, pausedFor, siteThresholdSec } = awareness;

  function handleTurnOn() {
    if (!awareness) return;
    if (awareness.hasScreenConsent()) void awareness.turnOnScreen();
    else setConsentOpen(true);
  }

  function closeConsent(accepted: boolean) {
    setConsentOpen(false);
    if (accepted && awareness) {
      awareness.giveScreenConsent();
      void awareness.turnOnScreen();
      heading.current?.focus();
    } else {
      turnOnButton.current?.focus();
    }
  }

  function toggleLists() {
    if (!listsOpen) void awareness?.loadSiteLists();
    setListsOpen(!listsOpen);
  }

  const isOn = screenState === "on";
  return (
    <section
      aria-labelledby={headingId}
      data-testid="screen-watch-card"
      data-state={screenState}
      data-mode={screenMode ?? undefined}
      className="flex flex-col gap-4 rounded-[24px] bg-tb-mint-tint p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 ref={heading} id={headingId} tabIndex={-1} className="text-[22px] font-semibold tracking-[-0.01em] text-tb-ink outline-none">
          Screen Watch
        </h2>
        {isOn && (
          <span
            data-testid="screen-watch-indicator"
            className="inline-flex items-center gap-2 rounded-full bg-white px-3 py-1 text-[14px] font-semibold text-tb-ink"
          >
            <span aria-hidden="true" className="size-2.5 rounded-full bg-tb-tomato motion-safe:animate-pulse" />
            Screen watch on
            {screenMode && <span className="font-normal text-tb-muted">· {MODE_LABEL[screenMode]}</span>}
          </span>
        )}
      </div>

      {/* Always in the page, so screen readers announce it when Screen Watch turns on, pauses or stops. */}
      <p role="status" className="text-[16.5px] leading-relaxed text-tb-ink" data-testid="screen-watch-status">
        {statusText(screenState, screenMode, pausedFor, siteThresholdSec)}
      </p>

      <div className="flex flex-wrap gap-3">
        {screenState === "off" && (
          <button
            ref={turnOnButton}
            type="button"
            onClick={handleTurnOn}
            data-testid="screen-watch-on"
            className={`${BUTTON} bg-tb-ink text-white hover:bg-tb-ink/85 ${FOCUS_RING}`}
          >
            Turn on Screen Watch
          </button>
        )}
        {isOn && (
          <button
            type="button"
            onClick={awareness.pauseScreen}
            data-testid="screen-watch-pause"
            className={`${BUTTON} bg-white text-tb-ink hover:bg-tb-cloud ${FOCUS_RING}`}
          >
            Pause
          </button>
        )}
        {screenState === "paused" && (
          <button
            type="button"
            onClick={awareness.resumeScreen}
            data-testid="screen-watch-resume"
            className={`${BUTTON} bg-tb-ink text-white hover:bg-tb-ink/85 ${FOCUS_RING}`}
          >
            Resume
          </button>
        )}
        {screenState !== "off" && (
          <button
            type="button"
            onClick={awareness.turnOffScreen}
            data-testid="screen-watch-off"
            className={`${BUTTON} bg-white text-tb-ink hover:bg-tb-cloud ${FOCUS_RING}`}
          >
            Turn off
          </button>
        )}
        <button
          type="button"
          onClick={toggleLists}
          aria-expanded={listsOpen}
          aria-controls={listsId}
          data-testid="site-lists-toggle"
          className={`${BUTTON} bg-white/70 text-tb-ink hover:bg-white ${FOCUS_RING}`}
        >
          {listsOpen ? "Hide site lists" : "Edit site lists"}
        </button>
      </div>

      {listsOpen && (
        <div id={listsId}>
          <SiteListsEditor lists={awareness.siteLists} onSave={awareness.saveSiteLists} />
        </div>
      )}

      <p className="text-[14px] text-tb-muted">
        Only site names like youtube.com, never pages, titles or screenshots.{" "}
        <Link href="/privacy#screen-watch" className={LINK}>
          How Screen Watch works
        </Link>
      </p>

      {consentOpen && <ConsentDialog onClose={closeConsent} />}
    </section>
  );
}

/** A check-in threshold in words: "1 minute", "2 minutes", "90 seconds". */
export function thresholdWords(seconds: number): string {
  if (seconds % 60 !== 0) return `${seconds} seconds`;
  const minutes = seconds / 60;
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

function statusText(
  state: ScreenWatchState,
  mode: ScreenWatchMode | null,
  pausedFor: "break" | "game" | null,
  thresholdSec: number,
): string {
  const after = thresholdWords(thresholdSec);
  switch (state) {
    case "on":
      return mode === "extension"
        ? `REBOT sees the site you're on (just its name). She'll ask kindly if a distracting or unfamiliar site holds you for ${after}.`
        : `REBOT only knows when you leave this tab, and checks in if you're away from it for ${after}. Add the REBOT Screen Watch extension (Chrome) so she can tell study sites from distractions.`;
    case "paused":
      return "Screen Watch is paused. REBOT isn't looking until you resume.";
    case "auto_paused":
      return pausedFor === "game"
        ? "Paused while you play. It comes back after your game."
        : "Paused for your break: watch anything you like. It comes back when the break ends.";
    default:
      return `Off. Turn it on and REBOT can notice when a distracting site or another tab has held you for ${after}, and check in kindly.`;
  }
}

/** The student's study sites and distractions: add, remove, back to the defaults. Each change saves at once. */
function SiteListsEditor({ lists, onSave }: { lists: SiteLists | null; onSave: (lists: SiteLists) => Promise<string | null> }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!lists) {
    return (
      <p className="text-[15px] text-tb-muted" data-testid="site-lists-loading">
        Loading your site lists…
      </p>
    );
  }

  async function save(next: SiteLists): Promise<boolean> {
    setSaving(true);
    setError(null);
    const problem = await onSave(next);
    setSaving(false);
    setError(problem);
    return problem === null;
  }

  return (
    <div className="flex flex-col gap-4 rounded-[20px] bg-white p-5" data-testid="site-lists">
      <div className="grid gap-5 md:grid-cols-2">
        <SiteList
          kind="allowlist"
          title="Study sites"
          hint="REBOT never asks about these."
          sites={lists.allowlist}
          disabled={saving}
          onChange={(allowlist) =>
            save({ allowlist, blocklist: lists.blocklist.filter((site) => !allowlist.includes(site)) })
          }
        />
        <SiteList
          kind="blocklist"
          title="Distractions"
          hint="Count towards a check-in. Sites on neither list (like youtube.com) count too, and REBOT asks without assuming."
          sites={lists.blocklist}
          disabled={saving}
          onChange={(blocklist) =>
            save({ allowlist: lists.allowlist.filter((site) => !blocklist.includes(site)), blocklist })
          }
        />
      </div>
      {error && (
        <p role="alert" data-testid="site-lists-error" className="text-[15px] text-tb-ink">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={saving}
          onClick={() => void save(defaultSiteLists())}
          data-testid="site-lists-reset"
          className={`${BUTTON} bg-tb-cloud text-tb-ink hover:bg-tb-cloud-floor disabled:opacity-60 ${FOCUS_RING}`}
        >
          Reset to defaults
        </button>
        {saving && (
          <span role="status" className="text-[14px] text-tb-muted">
            Saving…
          </span>
        )}
      </div>
    </div>
  );
}

function SiteList({
  kind,
  title,
  hint,
  sites,
  disabled,
  onChange,
}: {
  kind: "allowlist" | "blocklist";
  title: string;
  hint: string;
  sites: string[];
  disabled: boolean;
  onChange: (sites: string[]) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const inputId = useId();
  const problemId = useId();

  async function add(event: FormEvent) {
    event.preventDefault();
    const parsed = parseHostnameInput(draft);
    if (!parsed.ok) {
      setProblem(parsed.error);
      return;
    }
    if (sites.includes(parsed.host)) {
      setProblem(`${parsed.host} is already on this list.`);
      return;
    }
    if (sites.length >= MAX_SITES_PER_LIST) {
      setProblem(`This list is full (${MAX_SITES_PER_LIST} sites). Remove one first.`);
      return;
    }
    setProblem(null);
    if (await onChange([...sites, parsed.host])) setDraft("");
  }

  return (
    <div className="flex flex-col gap-3" data-testid={`site-list-${kind}`}>
      <div>
        <h3 className="text-[17px] font-semibold text-tb-ink">{title}</h3>
        <p className="text-[14px] text-tb-muted">{hint}</p>
      </div>
      <ul className="flex flex-wrap gap-2" aria-label={title}>
        {sites.length === 0 && <li className="text-[14px] text-tb-muted">None yet.</li>}
        {sites.map((site) => (
          <li key={site} className="inline-flex items-center gap-1 rounded-full bg-tb-cloud py-1 pl-3 pr-1 text-[15px] text-tb-ink">
            {site}
            <button
              type="button"
              disabled={disabled}
              onClick={() => void onChange(sites.filter((entry) => entry !== site))}
              aria-label={`Remove ${site} from ${title}`}
              data-testid={`site-remove-${kind}-${site}`}
              className={`grid size-7 place-items-center rounded-full hover:bg-white disabled:opacity-60 ${FOCUS_RING}`}
            >
              <span aria-hidden="true">×</span>
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={(event) => void add(event)} className="flex flex-wrap gap-2">
        <label htmlFor={inputId} className="sr-only">
          Add a site to {title}
        </label>
        <input
          id={inputId}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setProblem(null);
          }}
          placeholder="youtube.com"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={problem !== null}
          aria-describedby={problem ? problemId : undefined}
          data-testid={`site-input-${kind}`}
          className={`min-w-[9rem] flex-1 rounded-full border border-tb-cloud-floor bg-white px-4 py-2 text-[15px] text-tb-ink ${FOCUS_RING}`}
        />
        <button
          type="submit"
          disabled={disabled}
          data-testid={`site-add-${kind}`}
          className={`rounded-full bg-tb-ink px-4 py-2 text-[15px] font-medium text-white hover:bg-tb-ink/85 disabled:opacity-60 ${FOCUS_RING}`}
        >
          Add
        </button>
      </form>
      {problem && (
        <p id={problemId} role="alert" data-testid={`site-problem-${kind}`} className="text-[14px] text-tb-ink">
          {problem}
        </p>
      )}
    </div>
  );
}

/** Shown before the first time Screen Watch turns on. */
function ConsentDialog({ onClose }: { onClose: (accepted: boolean) => void }) {
  return (
    <AwarenessConsentDialog
      title="Turn on Screen Watch?"
      acceptLabel="Turn on Screen Watch"
      privacyHref="/privacy#screen-watch"
      testIdPrefix="screen-watch"
      onClose={onClose}
      guardianNote={
        <>
          <strong className="font-semibold">Under 18, or on a school or family device?</strong> Please check with a
          parent, guardian or teacher before you turn on Screen Watch or add the extension.
        </>
      }
    >
      <p>
        Screen Watch lets REBOT notice when a distracting site or another tab has held you for about 3 minutes, and ask
        kindly whether it&rsquo;s for studying or a little break. Quick switches don&rsquo;t count.
      </p>
      <ul className="list-disc space-y-1 pl-6">
        <li>
          <strong className="font-semibold">With the REBOT Screen Watch extension</strong> (Chrome), REBOT sees only the
          name of the site you&rsquo;re on, like youtube.com.
        </li>
        <li>
          <strong className="font-semibold">Without it</strong>, REBOT only knows whether you&rsquo;ve left this tab.
        </li>
      </ul>
      <p>
        <strong className="font-semibold">No screenshots, page contents, titles, full links or browsing history</strong>{" "}
        are read or saved. REBOT keeps only your site lists and how many check-ins happened today.
      </p>
      <p>
        You&rsquo;re in charge: a &ldquo;Screen watch on&rdquo; light shows while it&rsquo;s on, and Pause or Turn off
        takes one click. It pauses itself during breaks and games, and it never costs you coins or your streak.
      </p>
    </AwarenessConsentDialog>
  );
}
