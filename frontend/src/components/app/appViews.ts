/**
 * The app's pages (Toy Box). Each workspace panel from the old tab bar now
 * has its own URL under /app; Today is new. The ids of the five panels stay
 * the old tab ids, so `useOpenWorkspaceTab("chat")` still means "open Study".
 */

export const APP_VIEWS = [
  { id: "today", href: "/app", label: "Today", dot: "ink-fill", title: "Today" },
  { id: "chat", href: "/app/study", label: "Study", dot: "cobalt", title: "Study" },
  { id: "focus", href: "/app/focus", label: "Focus", dot: "sunflower", title: "Focus" },
  { id: "studio", href: "/app/studio", label: "Studio", dot: "tomato", title: "Studio" },
  { id: "store", href: "/app/wardrobe", label: "Wardrobe", dot: "mint", title: "Wardrobe" },
  { id: "memory", href: "/app/memory", label: "Memory", dot: "ink-ring", title: "Memory" },
] as const;

export type AppViewId = (typeof APP_VIEWS)[number]["id"];
/** The five panels that used to be tabs. */
export type WorkspaceTabId = Exclude<AppViewId, "today">;

export function viewForPath(pathname: string | null | undefined): AppViewId {
  const path = (pathname ?? "/app").replace(/\/+$/, "") || "/app";
  const match = APP_VIEWS.find((view) => view.href === path);
  return match?.id ?? "today";
}

export function hrefForView(id: AppViewId): string {
  return APP_VIEWS.find((view) => view.id === id)?.href ?? "/app";
}

/** Background class for a nav dot (the active one stretches into a pill). */
export const DOT_CLASS: Record<(typeof APP_VIEWS)[number]["dot"], string> = {
  "ink-fill": "bg-tb-ink",
  cobalt: "bg-tb-cobalt",
  sunflower: "bg-tb-sunflower",
  tomato: "bg-tb-tomato",
  mint: "bg-tb-mint",
  "ink-ring": "bg-transparent ring-[2.5px] ring-inset ring-tb-ink",
};
