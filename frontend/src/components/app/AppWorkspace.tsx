"use client";

/**
 * The app shell (Toy Box, frame d1-today): left nav, a white sheet with the
 * top bar and the current page, and the REVA dock.
 *
 * Every page stays mounted and only the current one is shown, so a running
 * focus timer, a half-typed chat or a Studio result survives navigation (as
 * the old workspace tabs did). The Wardrobe keeps the old Store rules:
 * leaving it takes a free try-on back off, and arriving reloads the wallet.
 * Arriving on Focus reloads the streak, in case a new day started.
 *
 * This component takes the current page and a navigate callback, so it runs
 * the same in tests and under the Next router (`AppShell`).
 */

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
} from "react";

import { ChatPanel } from "@/components/ChatPanel";
import { FocusAndGamesPanel } from "@/components/FocusAndGamesPanel";
import { MemoryDashboard } from "@/components/MemoryDashboard";
import { useRevaSession, useRevaStore, useRevaStreaks } from "@/components/RevaSession";
import { StorePanel } from "@/components/StorePanel";
import { StreakPill, StreakWidget } from "@/components/StreakWidget";
import { StudioPanel } from "@/components/StudioPanel";
import { APP_VIEWS, DOT_CLASS, type AppViewId, type WorkspaceTabId } from "@/components/app/appViews";
import { TodayPage, type TodayActions } from "@/components/app/TodayPage";
import { longDate, memoryMap, type MemoryMap } from "@/components/app/todayData";
import { RobotPane } from "@/components/layout/RobotPane";
import { WorkspaceNavContext } from "@/components/layout/workspaceNav";
import { listMemories } from "@/lib/api";
import type { MemoryFact } from "@/types/reva";

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";

/** Memories for Today and the avatar initial; reloads when a panel changes them. */
function useAppMemories(): { facts: MemoryFact[] | null; map: MemoryMap } {
  const { sessionId, memoryVersion } = useRevaSession();
  const [facts, setFacts] = useState<MemoryFact[] | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    listMemories(sessionId, controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) setFacts(response?.memories ?? []);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [sessionId, memoryVersion]);
  return { facts, map: memoryMap(facts) };
}

let cachedToday: Date | null = null;
const noSubscribe = () => () => {};
/**
 * Today's date, read in the browser only: the prerendered shell has no date
 * (cacheComponents would otherwise freeze the build day into the page).
 */
function useClientToday(): Date | null {
  return useSyncExternalStore(
    noSubscribe,
    () => (cachedToday ??= new Date()),
    () => null,
  );
}

export interface AppWorkspaceProps {
  active: AppViewId;
  onNavigate: (view: AppViewId) => void;
  /** Today's date; tests pin it. */
  today?: Date;
}

export function AppWorkspace({ active, onNavigate, today }: AppWorkspaceProps) {
  const { clearPreview, refreshStoreState, previewItem } = useRevaStore();
  const { refreshStreaks } = useRevaStreaks();
  const { sendMessage, setStudyMode, busy } = useRevaSession();
  const memories = useAppMemories();
  const navRefs = useRef(new Map<AppViewId, HTMLAnchorElement>());
  const [focusPrefill, setFocusPrefill] = useState<{ text: string; nonce: number } | null>(null);
  const clientToday = useClientToday();
  const now = today ?? clientToday;

  // Page changes, from a click or the browser's back button.
  const previous = useRef<AppViewId>(active);
  useEffect(() => {
    const from = previous.current;
    if (from === active) return;
    previous.current = active;
    if (from === "store") clearPreview();
    if (active === "store") void refreshStoreState();
    if (active === "focus") void refreshStreaks();
  }, [active, clearPreview, refreshStoreState, refreshStreaks]);

  // For panels: the control that asked is about to be hidden, so focus moves
  // to the page's nav link instead of falling back to <body>.
  const openTab = useCallback(
    (id: WorkspaceTabId) => {
      onNavigate(id);
      navRefs.current.get(id)?.focus();
    },
    [onNavigate],
  );

  const registerNav = useCallback((id: AppViewId, node: HTMLAnchorElement | null) => {
    if (node) navRefs.current.set(id, node);
    else navRefs.current.delete(id);
  }, []);

  const todayActions: TodayActions = {
    startSprint(topic) {
      setFocusPrefill((prev) => ({ text: topic, nonce: (prev?.nonce ?? 0) + 1 }));
      onNavigate("focus");
      requestAnimationFrame(() =>
        document.querySelector<HTMLButtonElement>('[data-testid="focus-start"]')?.focus(),
      );
    },
    askAbout(topic) {
      setStudyMode(true);
      openTab("chat");
      if (busy === null) void sendMessage(`Can you help me understand ${topic}?`, { studyMode: true });
    },
    playSimon() {
      onNavigate("focus");
      requestAnimationFrame(() => {
        const start = document.querySelector<HTMLButtonElement>('[data-testid="simon-start"]');
        start?.scrollIntoView?.({ block: "center" });
        start?.focus();
      });
    },
    tryOn(itemId) {
      onNavigate("store");
      previewItem(itemId);
    },
  };

  const view = APP_VIEWS.find((v) => v.id === active) ?? APP_VIEWS[0];
  const initial = (memories.map.name ?? "").trim().charAt(0).toUpperCase();

  return (
    <WorkspaceNavContext.Provider value={openTab}>
      <div
        data-testid="split-pane"
        className="min-h-dvh bg-tb-cloud lg:grid lg:h-dvh lg:grid-cols-[232px_minmax(0,1fr)] lg:gap-4 lg:p-4 lg:pl-5"
      >
        <AppNav active={active} onNavigate={onNavigate} registerNav={registerNav} />
        {/* One dock for every breakpoint: bottom of the rail on desktop, a
            round button above the tab bar on phones. */}
        <RobotPane className="fixed right-4 bottom-[88px] z-30 lg:right-auto lg:bottom-4 lg:left-5 lg:w-[232px]" />

        <main className="flex min-h-0 flex-col bg-white px-5 pt-6 pb-40 sm:px-8 lg:rounded-[30px] lg:px-12 lg:pt-10 lg:pb-10">
          <TopBar
            title={view.title}
            subtitle={active === "today" ? (now ? longDate(now) : undefined) : (subtitleFor(active, memories.map) ?? undefined)}
            initial={initial}
          />
          <div className="relative mt-6 min-h-0 flex-1 overflow-y-auto max-lg:pb-24 lg:mt-8">
            {APP_VIEWS.map((v) => (
              <section
                key={v.id}
                aria-label={v.title}
                hidden={v.id !== active}
                data-view={v.id}
                className="flex min-h-full flex-col"
              >
                <ViewContent
                  id={v.id}
                  memories={memories.map}
                  today={now}
                  actions={todayActions}
                  focusPrefill={focusPrefill}
                />
              </section>
            ))}
          </div>
        </main>
      </div>
    </WorkspaceNavContext.Provider>
  );
}

function subtitleFor(view: AppViewId, memories: MemoryMap): string | null {
  if (view === "chat" || view === "focus") return memories.current_subject ?? null;
  return null;
}

function ViewContent({
  id,
  memories,
  today,
  actions,
  focusPrefill,
}: {
  id: AppViewId;
  memories: MemoryMap;
  today: Date | null;
  actions: TodayActions;
  focusPrefill: { text: string; nonce: number } | null;
}) {
  switch (id) {
    case "today":
      return <TodayPage memories={memories} today={today} actions={actions} />;
    case "chat":
      return <ChatPanel />;
    case "studio":
      return <StudioPanel />;
    case "focus":
      return <FocusAndGamesPanel initialTopic={focusPrefill} />;
    case "memory":
      return <MemoryDashboard />;
    case "store":
      return <StorePanel />;
  }
}

// ---------------------------------------------------------------------------
// Nav
// ---------------------------------------------------------------------------

function RevaRing({ className = "" }: { className?: string }) {
  // The Simon ring: four pads around an Ink hub.
  return (
    <svg viewBox="0 0 40 40" aria-hidden className={className}>
      <path d="M20 2a18 18 0 0 1 18 18H28a8 8 0 0 0-8-8Z" fill="#2350ff" />
      <path d="M38 20a18 18 0 0 1-18 18V28a8 8 0 0 0 8-8Z" fill="#ffc83d" />
      <path d="M20 38A18 18 0 0 1 2 20h10a8 8 0 0 0 8 8Z" fill="#2fcb8a" />
      <path d="M2 20A18 18 0 0 1 20 2v10a8 8 0 0 0-8 8Z" fill="#ff5b3a" />
      <circle cx="20" cy="20" r="7.5" fill="#121a33" />
      <rect x="13" y="18.6" width="14" height="2.8" rx="1.4" fill="#fff" />
    </svg>
  );
}

function AppNav({
  active,
  onNavigate,
  registerNav,
}: {
  active: AppViewId;
  onNavigate: (view: AppViewId) => void;
  registerNav: (id: AppViewId, node: HTMLAnchorElement | null) => void;
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreId = useId();
  const follow = (id: AppViewId) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    setMoreOpen(false);
    onNavigate(id);
  };
  const mobileMain: AppViewId[] = ["today", "chat", "focus", "store"];
  const moreActive = !mobileMain.includes(active);

  return (
    <>
      {/* Desktop: left rail. */}
      <nav aria-label="REVA" className="hidden min-h-0 flex-col lg:flex">
        <Link
          href="/"
          className={`mb-8 flex items-center gap-2.5 rounded-full px-3 py-2 text-[22px] font-medium tracking-[-0.02em] ${FOCUS_RING}`}
        >
          <RevaRing className="size-8" />
          REVA
        </Link>
        <ul className="flex flex-col gap-1.5">
          {APP_VIEWS.map((view) => {
            const current = view.id === active;
            return (
              <li key={view.id}>
                <a
                  ref={(node) => registerNav(view.id, node)}
                  href={view.href}
                  aria-current={current ? "page" : undefined}
                  onClick={follow(view.id)}
                  className={`flex items-center gap-4 rounded-full px-4 py-3 text-[17px] transition-colors ${FOCUS_RING} ${
                    current ? "bg-white font-medium" : "hover:bg-white/60"
                  }`}
                >
                  <span
                    aria-hidden
                    className={`h-3 rounded-full transition-[width] duration-200 ease-[cubic-bezier(.34,1.56,.64,1)] motion-reduce:transition-none ${
                      current ? "w-6" : "w-3"
                    } ${DOT_CLASS[view.dot]}`}
                  />
                  {view.label}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Phones: bottom tab bar with a More menu for Studio and Memory. */}
      <nav
        aria-label="REVA pages"
        className="fixed inset-x-0 bottom-0 z-20 border-t border-tb-cloud-floor bg-white pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        <ul className="grid grid-cols-5">
          {mobileMain.map((id) => {
            const view = APP_VIEWS.find((v) => v.id === id)!;
            const current = id === active;
            return (
              <li key={id}>
                <a
                  href={view.href}
                  aria-current={current ? "page" : undefined}
                  onClick={follow(id)}
                  className={`flex flex-col items-center gap-1.5 py-3 text-[13px] ${FOCUS_RING} ${
                    current ? "font-medium text-tb-ink" : "text-tb-muted"
                  }`}
                >
                  <span aria-hidden className={`h-2.5 rounded-full ${current ? "w-6" : "w-2.5"} ${DOT_CLASS[view.dot]}`} />
                  {view.label}
                </a>
              </li>
            );
          })}
          <li className="relative">
            <button
              type="button"
              aria-expanded={moreOpen}
              aria-controls={moreId}
              onClick={() => setMoreOpen((v) => !v)}
              className={`flex w-full flex-col items-center gap-1.5 py-3 text-[13px] ${FOCUS_RING} ${
                moreActive ? "font-medium text-tb-ink" : "text-tb-muted"
              }`}
            >
              <span aria-hidden className={`h-2.5 rounded-full ${moreActive ? "w-6 bg-tb-ink" : "w-2.5 " + DOT_CLASS["ink-ring"]}`} />
              More
            </button>
            <ul
              id={moreId}
              hidden={!moreOpen}
              className="absolute right-2 bottom-[calc(100%+8px)] w-44 rounded-[20px] bg-white p-2 shadow-[0_0_0_1px_var(--tb-cloud-floor)]"
            >
              {(["studio", "memory"] as const).map((id) => {
                const view = APP_VIEWS.find((v) => v.id === id)!;
                return (
                  <li key={id}>
                    <a
                      href={view.href}
                      aria-current={id === active ? "page" : undefined}
                      onClick={follow(id)}
                      className={`flex items-center gap-3 rounded-full px-3 py-2.5 text-[16px] ${FOCUS_RING}`}
                    >
                      <span aria-hidden className={`size-2.5 rounded-full ${DOT_CLASS[view.dot]}`} />
                      {view.label}
                    </a>
                  </li>
                );
              })}
            </ul>
          </li>
        </ul>
      </nav>
    </>
  );
}

// ---------------------------------------------------------------------------
// Top bar
// ---------------------------------------------------------------------------

function TopBar({ title, subtitle, initial }: { title: string; subtitle?: string; initial: string }) {
  return (
    <header className="flex flex-wrap items-center gap-x-6 gap-y-3">
      <div className="flex min-w-fit flex-1 items-baseline gap-x-5 gap-y-1 max-sm:flex-col">
        <h1 className="font-display text-[36px] leading-[0.95] font-normal tracking-[-0.045em] [font-variation-settings:'opsz'_96] sm:text-[46px]">
          {title}
        </h1>
        {subtitle && <p className="truncate text-[17px] text-tb-muted">{subtitle}</p>}
      </div>
      <div className="flex items-center gap-5">
        <StreakChip />
        <CoinChip />
        <span
          aria-label={initial ? `Signed in as ${initial}` : "You"}
          role="img"
          className="grid size-12 place-items-center rounded-full bg-tb-ink text-[17px] font-medium text-white max-sm:hidden"
        >
          {initial || "?"}
        </span>
      </div>
    </header>
  );
}

function StreakChip() {
  const { streak } = useRevaStreaks();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const days = streak ? (streak.streak_broken ? 0 : streak.current_streak) : null;

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      // The rest-day confirm handles its own Escape first.
      if (event.key === "Escape" && !event.defaultPrevented) setOpen(false);
    };
    const onPointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-2 rounded-full px-2 py-1.5 text-[17px] font-medium tabular-nums ${FOCUS_RING}`}
      >
        <svg viewBox="0 0 16 20" aria-hidden className="h-5 w-4">
          <path d="M8 1C11 6 14 9 14 13a6 6 0 0 1-12 0C2 9 5 6 8 1Z" fill="#ffc83d" />
        </svg>
        {days === null ? "Streak" : `${days} ${days === 1 ? "day" : "days"}`}
        <span className="sr-only">. Show streak and rest day.</span>
      </button>
      <div
        id={panelId}
        hidden={!open}
        className="absolute top-[calc(100%+10px)] right-0 z-30 flex w-[min(440px,calc(100vw-32px))] flex-col gap-3 rounded-[24px] bg-white p-4 shadow-[0_0_0_1px_var(--tb-cloud-floor)]"
      >
        <StreakPill />
        <StreakWidget />
      </div>
    </div>
  );
}

function CoinChip() {
  const { coins, status } = useRevaStore();
  return (
    <p className="flex items-center gap-2 px-1 text-[17px] font-medium tabular-nums" aria-live="polite">
      <svg viewBox="0 0 20 20" aria-hidden className="size-5">
        <circle cx="10" cy="10" r="8.5" fill="#ffc83d" stroke="#121a33" strokeWidth="1.6" />
        <circle cx="10" cy="10" r="4" fill="none" stroke="#121a33" strokeWidth="1.6" />
      </svg>
      <span data-testid="topbar-coins">{status === "ready" ? coins : "–"}</span>
      <span className="sr-only">coins</span>
    </p>
  );
}

