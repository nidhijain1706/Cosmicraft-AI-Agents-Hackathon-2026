/**
 * The app's pages (Toy Box). Each workspace panel from the old tab bar now
 * has its own URL under /app; Today and Games are new. The ids of the old
 * panels stay the old tab ids, so `useOpenWorkspaceTab("chat")` still means
 * "open Study".
 */

export const APP_VIEWS = [
  { id: "today", href: "/app", label: "Today", title: "Today" },
  { id: "chat", href: "/app/study", label: "Study", title: "Study" },
  { id: "focus", href: "/app/focus", label: "Focus", title: "Focus" },
  { id: "games", href: "/app/games", label: "Games", title: "Games" },
  { id: "store", href: "/app/wardrobe", label: "Wardrobe", title: "Wardrobe" },
  { id: "memory", href: "/app/memory", label: "Memory", title: "Memory" },
] as const;

export type AppViewId = (typeof APP_VIEWS)[number]["id"];
/** Every page but Today. */
export type WorkspaceTabId = Exclude<AppViewId, "today">;

export function viewForPath(pathname: string | null | undefined): AppViewId {
  const path = (pathname ?? "/app").replace(/\/+$/, "") || "/app";
  const match = APP_VIEWS.find((view) => view.href === path);
  return match?.id ?? "today";
}

export function hrefForView(id: AppViewId): string {
  return APP_VIEWS.find((view) => view.id === id)?.href ?? "/app";
}
