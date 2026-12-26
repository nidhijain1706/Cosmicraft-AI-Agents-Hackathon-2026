/**
 * REBOT's status line, from the session's busy and speaking state and its
 * current expression.
 */

/** REBOT's one-line status: what it is doing right now (shown by the Study buddy). */
export function rebotStatus(options: {
  busy: "chat" | "surprise" | null;
  speaking: boolean;
  /** Whether the reply is being read out loud (voice replies on). */
  aloud?: boolean;
  eyes: string;
}): { title: string; detail: string } {
  if (options.busy === "chat") return { title: "Thinking", detail: "Working on a reply" };
  if (options.busy === "surprise") return { title: "Thinking", detail: "Picking a surprise" };
  if (options.speaking) {
    return { title: "Talking", detail: options.aloud ? "Reading the reply aloud" : "Acting out the reply" };
  }
  return { title: "REBOT", detail: `Looks ${options.eyes}` };
}
