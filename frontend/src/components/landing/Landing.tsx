/**
 * The landing page (Desk Diorama): a nav, five scenes and an Ink footer, all
 * server-rendered so the copy reads without JavaScript. Each scene shows its
 * flat iso still (`IsoDesk`); on desktop the still fills the scene behind
 * the copy, on phones it sits below the copy (frame `landing-07`).
 *
 * The copy is verbatim from the design's `desk/landing.html`. The desk shows
 * the student's own facts (`DeskDataProvider`), and its objects open their
 * part of the app.
 */

import Link from "next/link";
import type { ReactNode } from "react";

import { DeskDataProvider } from "./DeskData";
import { IsoDesk } from "./IsoDesk";
import { LandingStage } from "./LandingStage";
import { StillFit } from "./StillFit";
import { SCENES, type SceneId } from "./world";

export const REPO_URL = "https://github.com/nidhijain1706/Cosmicraft-AI-Agents-Hackathon-2026";

function Logo() {
  // The REBOT cube: Highlighter top, Graph Blue sides.
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-7">
      <polygon points="12,2 21,7 12,12 3,7" fill="var(--desk-highlighter)" stroke="var(--desk-ink)" strokeWidth="1.6" strokeLinejoin="round" />
      <polygon points="3,7 12,12 12,22 3,17" fill="var(--desk-blue)" stroke="var(--desk-ink)" strokeWidth="1.6" strokeLinejoin="round" />
      <polygon points="21,7 12,12 12,22 21,17" fill="var(--desk-blue-lip)" stroke="var(--desk-ink)" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

const FOCUS_RING = "focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-desk-blue";
const PRIMARY_BUTTON_CLASS = `inline-flex items-center justify-center rounded-[18px] bg-desk-blue pt-4 pb-[13px] text-[19px] font-medium text-white shadow-[0_5px_0_var(--desk-blue-lip)] transition-transform hover:-translate-y-px active:translate-y-[3px] active:shadow-[0_2px_0_var(--desk-blue-lip)] ${FOCUS_RING}`;

/** The primary button: Graph Blue with a solid 5 px desk-edge lip, no shadow. */
export function MeetRebotButton({ className = "" }: { className?: string }) {
  return (
    <Link href="/app" className={`${PRIMARY_BUTTON_CLASS} px-11 ${className}`}>
      Meet REBOT
    </Link>
  );
}

/** CTA below a scene's copy, flush left and clickable above the 3D scene and stills. */
function SceneCtaButton({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className={`${PRIMARY_BUTTON_CLASS} pointer-events-auto mt-2 self-start px-8`}>
      {label}
    </Link>
  );
}

export function StartStudyingLink({ className = "" }: { className?: string }) {
  return (
    <Link
      href="/app/focus"
      className={`rounded text-[19px] font-medium text-desk-blue-text underline decoration-desk-edge decoration-2 underline-offset-[7px] hover:decoration-desk-blue-text ${FOCUS_RING} ${className}`}
    >
      Start studying
    </Link>
  );
}

/** The page's side margins (nav, every scene's copy, the footer): 5vw (40 to 112px), 20px on phones. */
const SIDE_MARGIN = "px-5 md:px-[clamp(40px,5vw,112px)]";

function Nav() {
  return (
    <header className="absolute inset-x-0 top-0 z-20">
      <nav aria-label="Main" className={`flex items-center justify-between pt-6 sm:pt-8 ${SIDE_MARGIN}`}>
        <Link href="/" className={`flex items-center gap-2.5 rounded ${FOCUS_RING}`}>
          <Logo />
          <span className="font-display text-[24px] font-medium tracking-[-0.035em]">REBOT</span>
        </Link>
        <div className="flex items-center gap-9 max-md:hidden">
          <a href="#memory" className={`text-[17px] ${FOCUS_RING} rounded`}>
            How it works
          </a>
          <a href="#focus" className={`text-[17px] ${FOCUS_RING} rounded`}>
            Focus
          </a>
          <a href="#wardrobe" className={`text-[17px] ${FOCUS_RING} rounded`}>
            Wardrobe
          </a>
        </div>
      </nav>
    </header>
  );
}

function Scene({
  id,
  title,
  headingLevel = "h2",
  children,
  actions,
  className = "",
}: {
  id: SceneId;
  title: string;
  headingLevel?: "h1" | "h2";
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  const Heading = headingLevel;
  const copyAtBottom = SCENES.find((scene) => scene.id === id)?.copy === "bottom";
  return (
    <section
      id={id}
      aria-labelledby={`scene-${id}-title`}
      data-scene={id}
      // Each scene is exactly one window tall, so the 3D camera (which frames the window)
      // and the scene line up, and the next heading never peeks in from below.
      className={`relative flex flex-col overflow-hidden md:h-dvh md:min-h-[640px] md:landscape:justify-center ${className}`}
    >
      <div
        data-scene-still
        className="pointer-events-none absolute inset-0 transition-opacity duration-500 group-data-[stage=3d]/landing:opacity-0 has-[a:focus-visible]:!opacity-100 max-md:hidden"
      >
        <StillFit scene={id}>
          {/* overflow-visible: shrunk to fit a narrower window, the drawing beyond the
              picture's own box still shows (the section clips at its edges). */}
          <IsoDesk scene={id} className="size-full overflow-visible" />
        </StillFit>
      </div>
      <div
        data-scene-copy
        // Clicks between the words fall through to the desk behind.
        // Landscape windows: centred in the height, below the nav bar. Portrait (tablets): at the
        // top, with the desk below it. (Or at the bottom, for close-ups high up.)
        className={`pointer-events-none relative z-10 flex w-full flex-col gap-6 *:pointer-events-auto ${SIDE_MARGIN} ${
          copyAtBottom ? "md:mt-auto md:pb-[clamp(64px,10vh,120px)]" : "md:pt-[clamp(96px,14vh,170px)] md:landscape:pt-[clamp(72px,9vh,110px)]"
        }`}
      >
        <Heading
          id={`scene-${id}-title`}
          className={`max-w-[11ch] font-display font-normal leading-[0.98] tracking-[-0.035em] text-balance ${
            headingLevel === "h1" ? "text-[clamp(52px,6.4vw,104px)]" : "text-[clamp(44px,5vw,84px)]"
          }`}
        >
          {title}
        </Heading>
        <div className="max-w-[clamp(400px,30vw,520px)] text-[clamp(17px,1.35vw,21px)] leading-[1.55] text-desk-pencil">{children}</div>
        {actions}
      </div>
      <div data-scene-still className="pointer-events-none relative mt-8 aspect-[39/44] w-full md:hidden">
        <IsoDesk scene={id} variant="mobile" className="size-full" />
      </div>
    </section>
  );
}

function Actions({ className = "" }: { className?: string }) {
  return (
    <div className={`flex flex-wrap items-center gap-x-11 gap-y-5 self-start pt-4 max-md:hidden ${className}`}>
      <MeetRebotButton />
      <StartStudyingLink />
    </div>
  );
}

export function Landing() {
  return (
    <div className="group/landing theme-desk min-h-dvh overflow-x-clip bg-desk-sky font-ui text-desk-ink" data-landing>
      <DeskDataProvider>
      <LandingStage />
      <Nav />
      <main>
        <Scene id="hero" title="A study buddy for your desk" headingLevel="h1" className="max-md:pt-28" actions={<Actions />}>
          <p className="max-md:hidden">
            REBOT remembers your exam, sits with you for 60 minutes a day and plays Simon Says on your breaks.
          </p>
          <p className="md:hidden">Remembers your exam. Sits with you 60 minutes a day.</p>
        </Scene>
        <div className="flex flex-col items-center gap-5 px-5 pb-16 md:hidden">
          <MeetRebotButton className="w-full" />
          <StartStudyingLink />
        </div>

        <Scene id="memory" title="It remembers you" className="max-md:pt-16" actions={<SceneCtaButton href="/app/memory" label="Open Memory →" />}>
          <p>
            Tell REBOT once. Next week it still knows your exam is Friday and that{" "}
            <strong className="font-semibold text-desk-ink">eigenvalues</strong> are the hard part.
          </p>
        </Scene>
        <Scene id="focus" title="Sprint, then play" className="max-md:pt-16" actions={<SceneCtaButton href="/app/focus" label="Start a sprint →" />}>
          <p>25 minutes on one topic, a check-in, then five minutes of Simon Says. 60 minutes a day keeps the streak.</p>
        </Scene>
        <Scene id="wardrobe" title="Dress REBOT up" className="max-md:pt-16" actions={<SceneCtaButton href="/app/wardrobe" label="Open Wardrobe →" />}>
          <p>Every finished sprint pays coins. Spend them on a Cozy Beanie for 90, or save for the Galaxy Suit at 600.</p>
        </Scene>
      </main>

      <footer className="relative z-10 bg-desk-ink text-white">
        <div className={`flex flex-wrap items-center gap-x-14 gap-y-4 py-10 ${SIDE_MARGIN}`}>
          <span className="font-display text-[24px] font-medium tracking-[-0.035em]">REBOT</span>
          <p className="flex-1 text-[16px] text-white/85">
            Built by a 4-person student team for the Cosmicraft Labs AI Agents Hackathon, 26 to 27 Dec 2026.
          </p>
          <nav aria-label="Footer" className="flex gap-10 text-[16px]">
            <Link href="/app/study" className="rounded hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
              Study
            </Link>
            <a href={REPO_URL} className="rounded hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
              GitHub
            </a>
            <Link href="/privacy" className="rounded hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
              Privacy
            </Link>
          </nav>
        </div>
      </footer>
      </DeskDataProvider>
    </div>
  );
}
