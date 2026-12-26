"use client";

/**
 * The app shell (Toy Box, frame d1-today): left nav, a white sheet with the
 * top bar and the current page.
 *
 * Every page stays mounted and only the current one is shown, so a running
 * focus timer, a half-typed chat or a chosen outfit survives navigation (as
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
import { StudyBuddy } from "@/components/app/StudyBuddy";
import { ActivityLockProvider } from "@/components/activityLock";
import { CheckInToast, FocusAwarenessProvider } from "@/components/FocusAwareness";
import { FocusPanel } from "@/components/FocusPanel";
import { GamesPanel, type GameLaunch, type GameReturnTo } from "@/components/GamesPanel";
import { MemoryDashboard } from "@/components/MemoryDashboard";
import { useRebotSession, useRebotStore, useRebotStreaks } from "@/components/RebotSession";
import { StorePanel } from "@/components/StorePanel";
import { StreakPill, StreakWidget } from "@/components/StreakWidget";
import { APP_VIEWS, type AppViewId, type WorkspaceTabId } from "@/components/app/appViews";
import { NavIcon } from "@/components/app/NavIcon";
import { TodayPage, type TodayActions } from "@/components/app/TodayPage";
import { longDate, memoryMap, type MemoryMap } from "@/components/app/todayData";
import { WorkspaceNavContext } from "@/components/layout/workspaceNav";
import { listMemories } from "@/lib/api";
import type { MemoryFact } from "@/types/rebot";

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";

/** Memories for Today and the avatar initial; reloads when a panel changes them. */
function useAppMemories(): { facts: MemoryFact[] | null; map: MemoryMap } {
  const { sessionId, memoryVersion } = useRebotSession();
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
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
/** Re-reads the date when the tab comes back and once a minute, so a tab left open overnight moves on. */
function subscribeToday(onChange: () => void) {
  const check = () => {
    const now = new Date();
    if (cachedToday && !sameDay(cachedToday, now)) {
      cachedToday = now;
      onChange();
    }
  };
  document.addEventListener("visibilitychange", check);
  const timer = window.setInterval(check, 60_000);
  return () => {
    document.removeEventListener("visibilitychange", check);
    window.clearInterval(timer);
  };
}
/**
 * Today's date, read in the browser only: the prerendered shell has no date
 * (cacheComponents would otherwise freeze the build day into the page).
 */
function useClientToday(): Date | null {
  return useSyncExternalStore(
    subscribeToday,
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
  const { clearPreview, refreshStoreState, previewItem, previewItems } = useRebotStore();
  const { refreshStreaks } = useRebotStreaks();
  const { sendMessage, setStudyMode, busy } = useRebotSession();
  const memories = useAppMemories();
  const navRefs = useRef(new Map<AppViewId, Set<HTMLAnchorElement>>());
  const headingRef = useRef<HTMLHeadingElement>(null);
  /** Where focus goes once the page we asked for is showing. */
  const pendingFocus = useRef<{ view: AppViewId; find?: () => HTMLElement | null; scroll?: boolean } | null>(null);
  const [focusPrefill, setFocusPrefill] = useState<{ text: string; nonce: number; start?: boolean } | null>(null);
  const [gameLaunch, setGameLaunch] = useState<GameLaunch | null>(null);
  const clientToday = useClientToday();
  const now = today ?? clientToday;
  const [navCollapsed, setNavCollapsed] = useNavCollapsed();

  // Page changes, from a click or the browser's back button.
  const previous = useRef<AppViewId>(active);
  useEffect(() => {
    const from = previous.current;
    if (from === active) return;
    previous.current = active;
    if (from === "store") clearPreview();
    if (active === "store") void refreshStoreState();
    // Today shows the day's minutes and streak too, so it refreshes them.
    if (active === "focus" || active === "today") void refreshStreaks();
  }, [active, clearPreview, refreshStoreState, refreshStreaks]);

  // A new day: yesterday's minutes and streak no longer apply.
  const dayKey = clientToday?.toDateString() ?? null;
  const seenDay = useRef(dayKey);
  useEffect(() => {
    if (seenDay.current === dayKey) return;
    const first = seenDay.current === null;
    seenDay.current = dayKey;
    if (!first) void refreshStreaks();
  }, [dayKey, refreshStreaks]);

  // The page is visible now (this runs after `hidden` comes off), so focus
  // can land. The URL only changes after navigation commits, which is why
  // this waits for `active` rather than focusing straight after a push.
  useEffect(() => {
    const pending = pendingFocus.current;
    if (!pending || pending.view !== active) return;
    pendingFocus.current = null;
    const target = pending.find?.() ?? visibleNavLink(navRefs.current.get(active)) ?? headingRef.current;
    if (pending.scroll) target?.scrollIntoView?.({ block: "center" });
    target?.focus();
  }, [active]);

  /** Go to `view` and move focus there (a control on this page is about to be hidden). */
  const goAndFocus = useCallback(
    (view: AppViewId, find?: () => HTMLElement | null, scroll?: boolean) => {
      pendingFocus.current = { view, find, scroll };
      if (view === active) {
        pendingFocus.current = null;
        const target = find?.() ?? visibleNavLink(navRefs.current.get(view)) ?? headingRef.current;
        if (scroll) target?.scrollIntoView?.({ block: "center" });
        target?.focus();
        return;
      }
      onNavigate(view);
    },
    [active, onNavigate],
  );

  // For panels: the control that asked is about to be hidden, so focus moves
  // to the page's nav link (or its heading) instead of falling back to <body>.
  const openTab = useCallback((id: WorkspaceTabId) => goAndFocus(id), [goAndFocus]);

  // A page has a rail link and a phone link; unmounted ones are skipped by isConnected.
  const registerNav = useCallback((id: AppViewId, node: HTMLAnchorElement | null) => {
    if (!node) return;
    const set = navRefs.current.get(id) ?? new Set<HTMLAnchorElement>();
    set.add(node);
    navRefs.current.set(id, set);
  }, []);

  /** Open a game REBOT suggested; "Back to studying" then returns to `returnTo`. */
  const launchGame = useCallback(
    (gameId: string, returnTo: GameReturnTo) => {
      setGameLaunch((prev) => ({ gameId, returnTo, nonce: (prev?.nonce ?? 0) + 1 }));
      goAndFocus("games", () => document.querySelector<HTMLButtonElement>('[data-testid="simon-start"]'));
    },
    [goAndFocus],
  );
  const games: GamesWiring = {
    launch: gameLaunch,
    playSimonFromFocus: () => launchGame("simon_says", "focus"),
    // Back on Focus, focus lands on its main button (Start, or Reset during a break).
    returnFromGame: (to) =>
      goAndFocus(
        to,
        to === "focus"
          ? () => document.querySelector<HTMLElement>('[data-testid="focus-start"], [data-testid="focus-reset"]')
          : undefined,
      ),
  };

  const todayActions: TodayActions = {
    startSprint(topic) {
      // Starts the 25-minute sprint on Focus, unless a sprint, break or game is already going.
      setFocusPrefill((prev) => ({ text: topic, nonce: (prev?.nonce ?? 0) + 1, start: true }));
      goAndFocus("focus", () =>
        document.querySelector<HTMLButtonElement>('[data-testid="focus-pause"], [data-testid="focus-start"]'),
      );
    },
    askAbout(topic) {
      setStudyMode(true);
      openTab("chat");
      if (busy === null) void sendMessage(`Can you help me understand ${topic}?`, { studyMode: true });
    },
    playSimon() {
      launchGame("simon_says", "chat");
    },
    tryOn(itemId) {
      onNavigate("store");
      // previewItem toggles; a second tap must not take the item off again.
      if (!Object.values(previewItems).includes(itemId)) previewItem(itemId);
    },
    openStudy() {
      openTab("chat");
    },
  };

  const view = APP_VIEWS.find((v) => v.id === active) ?? APP_VIEWS[0];
  const initial = (memories.map.name ?? "").trim().charAt(0).toUpperCase();

  return (
    <WorkspaceNavContext.Provider value={openTab}>
      {/* A focus sprint and a Simon Says game share the robot: one at a time. */}
      <ActivityLockProvider>
      {/* Focus Cam check-ins run for every page (pages stay mounted). */}
      <FocusAwarenessProvider>
      <div
        data-testid="split-pane"
        data-nav={navCollapsed ? "collapsed" : "expanded"}
        className={`min-h-dvh bg-tb-cloud lg:grid lg:h-dvh lg:gap-4 lg:p-4 lg:pl-5 lg:transition-[grid-template-columns] lg:duration-200 motion-reduce:transition-none ${
          navCollapsed ? "lg:grid-cols-[64px_minmax(0,1fr)]" : "lg:grid-cols-[232px_minmax(0,1fr)]"
        }`}
      >
        <AppNav
          active={active}
          onNavigate={onNavigate}
          registerNav={registerNav}
          collapsed={navCollapsed}
          onToggleCollapsed={() => setNavCollapsed(!navCollapsed)}
        />

        <main className="flex min-h-0 flex-col bg-white px-5 pt-6 pb-6 sm:px-8 lg:rounded-[30px] lg:px-12 lg:pt-10 lg:pb-10">
          <TopBar
            title={view.title}
            headingRef={headingRef}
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
                // Study fills the page and never scrolls on desktop: only its chat log does.
                className={`flex min-h-full flex-col ${v.id === "chat" ? "lg:h-full" : ""}`}
              >
                <ViewContent
                  id={v.id}
                  shown={v.id === active}
                  memories={memories.map}
                  today={now}
                  actions={todayActions}
                  focusPrefill={focusPrefill}
                  games={games}
                />
              </section>
            ))}
          </div>
        </main>
      </div>
      {/* Focus and Study show REBOT's check-in already; elsewhere it pops up in the corner. */}
      <CheckInToast hidden={active === "focus" || active === "chat"} />
      </FocusAwarenessProvider>
      </ActivityLockProvider>
    </WorkspaceNavContext.Provider>
  );
}

/** The first of a page's nav links that is on screen (desktop rail or phone tab bar). */
function visibleNavLink(links: Set<HTMLAnchorElement> | undefined): HTMLAnchorElement | null {
  for (const link of links ?? []) {
    if (!link.isConnected) continue;
    // checkVisibility is false under display:none (the rail on phones, the tab bar on desktop).
    if (typeof link.checkVisibility !== "function" || link.checkVisibility()) return link;
  }
  return null;
}

function subtitleFor(view: AppViewId, memories: MemoryMap): string | null {
  if (view === "chat" || view === "focus") return memories.current_subject ?? null;
  return null;
}

/** How the pages reach the Games page: open a suggested game, and come back from it. */
interface GamesWiring {
  launch: GameLaunch | null;
  playSimonFromFocus: () => void;
  returnFromGame: (to: GameReturnTo) => void;
}

function ViewContent({
  id,
  shown,
  memories,
  today,
  actions,
  focusPrefill,
  games,
}: {
  id: AppViewId;
  shown: boolean;
  memories: MemoryMap;
  today: Date | null;
  actions: TodayActions;
  focusPrefill: { text: string; nonce: number; start?: boolean } | null;
  games: GamesWiring;
}) {
  switch (id) {
    case "today":
      return <TodayPage memories={memories} today={today} actions={actions} onScreen={shown} />;
    case "chat":
      // REBOT on the left (38%), the chat on the right (62%), whether the nav is
      // open or collapsed; stacked on phones. Neither column scrolls the page:
      // the chat log scrolls inside the chat.
      return (
        <div
          data-testid="study-layout"
          className="flex min-h-0 flex-1 flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,38fr)_minmax(0,62fr)] lg:grid-rows-[minmax(0,1fr)] lg:gap-8"
        >
          <StudyBuddy actions={actions} topic={memories.current_subject ?? null} className="lg:h-full" />
          <ChatPanel />
        </div>
      );
    case "focus":
      return <FocusPanel initialTopic={focusPrefill} onPlaySimon={games.playSimonFromFocus} />;
    case "games":
      return (
        <GamesPanel
          shown={shown}
          subject={memories.current_subject ?? null}
          launch={games.launch}
          onReturn={games.returnFromGame}
        />
      );
    case "memory":
      return <MemoryDashboard />;
    case "store":
      return <StorePanel />;
  }
}

// ---------------------------------------------------------------------------
// Nav
// ---------------------------------------------------------------------------

function RebotRing({ className = "" }: { className?: string }) {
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

export const NAV_COLLAPSED_KEY = "rebot:nav-collapsed";

/**
 * Whether the desktop rail is collapsed to its buttons. Remembered in
 * localStorage; read after mount, so the server render and the first client
 * render agree (expanded).
 */
export function useNavCollapsed(): [boolean, (collapsed: boolean) => void] {
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    try {
      // Reading storage has to wait for the browser.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (window.localStorage.getItem(NAV_COLLAPSED_KEY) === "1") setCollapsed(true);
    } catch {
      // Storage blocked: keep the default.
    }
  }, []);
  const update = useCallback((next: boolean) => {
    setCollapsed(next);
    try {
      window.localStorage.setItem(NAV_COLLAPSED_KEY, next ? "1" : "0");
    } catch {
      // Storage blocked: the choice lasts for this visit only.
    }
  }, []);
  return [collapsed, update];
}

function AppNav({
  active,
  onNavigate,
  registerNav,
  collapsed,
  onToggleCollapsed,
}: {
  active: AppViewId;
  onNavigate: (view: AppViewId) => void;
  registerNav: (id: AppViewId, node: HTMLAnchorElement | null) => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
}) {
  const railListId = useId();
  const follow = (id: AppViewId) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    onNavigate(id);
  };

  return (
    <>
      {/* Desktop: left rail. */}
      <nav aria-label="REBOT" className="hidden min-h-0 flex-col lg:flex">
        <div className={`mb-8 flex items-center gap-1 ${collapsed ? "flex-col" : "justify-between"}`}>
          <Link
            href="/"
            className={`flex items-center gap-2.5 rounded-full py-2 text-[22px] font-medium tracking-[-0.02em] ${FOCUS_RING} ${
              collapsed ? "px-2" : "px-3"
            }`}
          >
            <RebotRing className="size-8" />
            <span className={collapsed ? "sr-only" : undefined}>REBOT</span>
          </Link>
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-expanded={!collapsed}
            aria-controls={railListId}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            data-testid="nav-collapse"
            className={`grid size-10 place-items-center rounded-full text-tb-muted hover:bg-white hover:text-tb-ink ${FOCUS_RING}`}
          >
            {/* Just an arrow: ">" opens the sidebar, "<" folds it away. */}
            <svg aria-hidden viewBox="0 0 20 20" fill="none" data-arrow={collapsed ? "right" : "left"} className="size-5">
              <path
                d={collapsed ? "M8 5l5 5-5 5" : "M12 5l-5 5 5 5"}
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
        <ul id={railListId} className="flex flex-col gap-1.5">
          {APP_VIEWS.map((view) => {
            const current = view.id === active;
            return (
              <li key={view.id}>
                <a
                  ref={(node) => registerNav(view.id, node)}
                  href={view.href}
                  aria-current={current ? "page" : undefined}
                  onClick={follow(view.id)}
                  title={collapsed ? view.label : undefined}
                  className={`flex items-center gap-4 rounded-full py-3 text-[17px] transition-colors ${FOCUS_RING} ${
                    current ? "bg-white font-medium" : "hover:bg-white/60"
                  } ${collapsed ? "justify-center px-0" : "px-4"}`}
                >
                  <NavIcon
                    view={view.id}
                    className={`size-6 transition-transform duration-200 ease-[cubic-bezier(.34,1.56,.64,1)] motion-reduce:transition-none ${
                      current ? "scale-110" : ""
                    }`}
                  />
                  <span className={collapsed ? "sr-only" : undefined}>{view.label}</span>
                </a>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Phones: a bottom tab bar with every page. */}
      <nav
        aria-label="REBOT pages"
        className="fixed inset-x-0 bottom-0 z-20 border-t border-tb-cloud-floor bg-white pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        <ul className="grid grid-cols-6">
          {APP_VIEWS.map((view) => {
            const id = view.id;
            const current = id === active;
            return (
              <li key={id}>
                <a
                  ref={(node) => registerNav(id, node)}
                  href={view.href}
                  aria-current={current ? "page" : undefined}
                  onClick={follow(id)}
                  className={`flex flex-col items-center gap-1.5 py-3 text-[13px] ${FOCUS_RING} ${
                    current ? "font-medium text-tb-ink" : "text-tb-muted"
                  }`}
                >
                  <NavIcon view={id} className={`size-6 ${current ? "" : "opacity-70"}`} />
                  {view.label}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}

// ---------------------------------------------------------------------------
// Top bar
// ---------------------------------------------------------------------------

function TopBar({
  title,
  subtitle,
  initial,
  headingRef,
}: {
  title: string;
  subtitle?: string;
  initial: string;
  headingRef?: React.Ref<HTMLHeadingElement>;
}) {
  return (
    <header className="flex flex-wrap items-center gap-x-6 gap-y-3">
      <div className="flex min-w-fit flex-1 items-baseline gap-x-5 gap-y-1 max-sm:flex-col">
        <h1 ref={headingRef} tabIndex={-1} className="font-display outline-none text-[36px] leading-[0.95] font-normal tracking-[-0.045em] [font-variation-settings:'opsz'_96] sm:text-[46px]">
          {title}
        </h1>
        {subtitle && <p className="truncate text-[17px] text-tb-muted">{subtitle}</p>}
      </div>
      <div className="flex items-center gap-5">
        <StreakChip />
        <CoinChip />
        {initial && (
          <span
            aria-label={`Signed in as ${initial}`}
            role="img"
            className="grid size-12 place-items-center rounded-full bg-tb-ink text-[17px] font-medium text-white max-sm:hidden"
          >
            {initial}
          </span>
        )}
      </div>
    </header>
  );
}

function StreakChip() {
  const { streak } = useRebotStreaks();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const days = streak ? (streak.streak_broken ? 0 : streak.current_streak) : null;

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      // The rest-day confirm handles its own Escape first.
      if (event.key === "Escape" && !event.defaultPrevented) {
        setOpen(false);
        buttonRef.current?.focus();
      }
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
        ref={buttonRef}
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
        {/* Mounted only while open: the Focus page has the same widget, and
            two copies would duplicate its test ids and announcements. */}
        {open && (
          <>
            <StreakPill />
            <StreakWidget />
          </>
        )}
      </div>
    </div>
  );
}

function CoinChip() {
  const { coins, status } = useRebotStore();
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

