import { RevaSessionProvider } from "@/components/RevaSession";
import { RobotPane } from "@/components/layout/RobotPane";
import { WorkspaceTabs } from "@/components/layout/WorkspaceTabs";

/**
 * REVA split-pane shell (PRD FR-01).
 *
 * Desktop (lg and up): robot pane on the left (~42%), workspace tabs on the
 * right (~58%), each scrolling on its own inside one screen-height layout.
 * Narrower screens: the panes stack vertically and the page scrolls.
 * `RevaSessionProvider` (a client component) lets both panes share one robot
 * and one conversation; this page stays a server component.
 */
export default function Home() {
  return (
    <div className="flex min-h-dvh flex-col bg-slate-950 text-slate-100 lg:h-dvh">
      <header className="flex shrink-0 items-center justify-between border-b border-slate-800 px-4 py-3 sm:px-6">
        <h1 className="text-lg font-semibold tracking-tight">
          REVA <span className="font-normal text-slate-400">· AI desk buddy</span>
        </h1>
      </header>

      <main
        data-testid="split-pane"
        className="flex flex-1 flex-col lg:grid lg:min-h-0 lg:grid-cols-[minmax(0,42fr)_minmax(0,58fr)]"
      >
        <RevaSessionProvider>
          <RobotPane />
          <div className="flex min-h-0 flex-1 flex-col bg-slate-900/40">
            <WorkspaceTabs />
          </div>
        </RevaSessionProvider>
      </main>
    </div>
  );
}
