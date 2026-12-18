/**
 * Left pane of the split layout (PRD FR-01).
 *
 * Reserves space for the Simulated REVA robot and its Mood/Audio bar.
 * The SVG robot, keyframe player and Web Audio mute toggle land in PR-08
 * (issue #9); mood controls land in PR-10 (issue #11).
 */
export function RobotPane() {
  return (
    <section
      aria-labelledby="robot-pane-title"
      className="flex flex-col gap-4 border-b border-slate-800 bg-slate-950 p-4 sm:p-6 lg:h-full lg:border-r lg:border-b-0"
    >
      <h2 id="robot-pane-title" className="sr-only">
        Simulated REVA robot
      </h2>

      <div
        data-testid="robot-stage"
        className="relative flex min-h-64 flex-1 items-center justify-center overflow-hidden rounded-2xl border border-slate-800 bg-linear-to-b from-slate-900 to-slate-950 sm:min-h-80"
      >
        <div
          aria-hidden="true"
          className="absolute size-48 rounded-full bg-sky-400/10 blur-3xl sm:size-64"
        />
        <div className="relative flex flex-col items-center gap-3 text-center">
          <div
            aria-hidden="true"
            className="flex h-24 w-32 items-center justify-center gap-6 rounded-3xl border border-sky-400/40 bg-slate-900 shadow-[0_0_40px_-10px] shadow-sky-400/60"
          >
            <span className="size-5 rounded-full bg-sky-300" />
            <span className="size-5 rounded-full bg-sky-300" />
          </div>
          <p className="text-sm font-medium text-slate-200">REVA simulator</p>
          <p className="max-w-56 text-xs text-slate-400">
            The animated robot will appear here.
          </p>
        </div>
      </div>

      <div
        data-testid="mood-audio-bar"
        role="group"
        aria-label="Mood and audio controls"
        className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900 px-4 py-3"
      >
        <div className="shrink-0">
          <p className="text-xs uppercase tracking-wide text-slate-500">Mood</p>
          <p className="text-sm text-slate-200">Curious</p>
        </div>
        <p className="min-w-0 text-right text-xs text-slate-500">
          Mood &amp; audio controls coming soon
        </p>
      </div>
    </section>
  );
}
