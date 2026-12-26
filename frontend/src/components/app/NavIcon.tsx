/**
 * A small line icon for each page in the nav, in the page's own colour:
 * a sun for Today, a book for Study, a stopwatch for Focus, a game pad for
 * Games, a T-shirt for the Wardrobe and a brain for Memory.
 */

import type { AppViewId } from "@/components/app/appViews";

/** Each page's colour (it used to be the colour of its nav dot). */
const TONE: Record<AppViewId, string> = {
  today: "text-tb-ink",
  chat: "text-tb-cobalt",
  focus: "text-tb-sunflower-floor",
  games: "text-tb-tomato",
  store: "text-tb-mint-floor",
  memory: "text-tb-ink",
};

const PATHS: Record<AppViewId, React.ReactNode> = {
  // A sun: today, this day.
  today: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
    </>
  ),
  // An open book: studying with REBOT.
  chat: (
    <>
      <path d="M12 6.5C10.3 5 7.8 4.5 4 4.5v14c3.8 0 6.3.5 8 2 1.7-1.5 4.2-2 8-2v-14c-3.8 0-6.3.5-8 2Z" />
      <path d="M12 6.5v14" />
    </>
  ),
  // A stopwatch: focus sprints.
  focus: (
    <>
      <circle cx="12" cy="13.5" r="7.5" />
      <path d="M12 13.5V9.5M9.5 2.5h5M12 2.5V6M18.5 6.5l1.5-1.5" />
    </>
  ),
  // A game pad: Simon Says.
  games: (
    <>
      <path d="M7 7.5h10a4.5 4.5 0 0 1 4.4 5.4l-.8 3.9a2.3 2.3 0 0 1-4 1L14.5 15.5h-5l-2.1 2.3a2.3 2.3 0 0 1-4-1l-.8-3.9A4.5 4.5 0 0 1 7 7.5Z" />
      <path d="M8 10.5v3M6.5 12h3" />
      <circle cx="15.5" cy="11" r=".6" fill="currentColor" />
      <circle cx="17" cy="13" r=".6" fill="currentColor" />
    </>
  ),
  // A T-shirt: REBOT's outfits.
  store: <path d="M9 3.5 4 6l-1.5 4.5 3 1.2V20.5h13v-8.8l3-1.2L20 6l-5-2.5c-.4 1.4-1.6 2.3-3 2.3S9.4 4.9 9 3.5Z" />,
  // A brain: what REBOT remembers about you.
  memory: (
    <>
      <path d="M12 5.5a3 3 0 0 0-5.5-1.2A3 3 0 0 0 3.8 8.6a3.3 3.3 0 0 0 .6 5.8A3.2 3.2 0 0 0 8 19.4a3 3 0 0 0 4 .6Z" />
      <path d="M12 5.5a3 3 0 0 1 5.5-1.2 3 3 0 0 1 2.7 4.3 3.3 3.3 0 0 1-.6 5.8 3.2 3.2 0 0 1-3.6 5 3 3 0 0 1-4-.6Z" />
      <path d="M12 5.5V20M8 9.5c1 .2 2 .9 2.3 2M16 9.5c-1 .2-2 .9-2.3 2" />
    </>
  ),
};

export function NavIcon({ view, className = "" }: { view: AppViewId; className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      data-icon={view}
      className={`shrink-0 ${TONE[view]} ${className}`}
    >
      {PATHS[view]}
    </svg>
  );
}
