/**
 * `setInterval` that keeps time while REBOT's tab is hidden.
 *
 * Chrome throttles a hidden page's timers to one wake-up a minute after it
 * has been hidden for about a minute (measured on Chrome 159). Screen Watch
 * works exactly while REBOT's tab is hidden (the student is on another site),
 * so its check-ins would come up to a minute late, and the page's pings that
 * keep the extension's service worker awake would stall. A dedicated
 * worker's timers aren't throttled that way, so the clock runs there and
 * only posts an empty message each beat. Where workers aren't available
 * (tests, very old browsers) it is a plain `setInterval`.
 */
export function backgroundInterval(callback: () => void, ms: number): () => void {
  const fallback = () => {
    const id = setInterval(callback, ms);
    return () => clearInterval(id);
  };
  if (typeof Worker === "undefined" || typeof Blob === "undefined" || typeof URL.createObjectURL !== "function") {
    return fallback();
  }
  let url: string | null = null;
  try {
    url = URL.createObjectURL(
      new Blob([`setInterval(() => postMessage(0), ${Math.max(10, Math.round(ms))});`], { type: "text/javascript" }),
    );
    const worker = new Worker(url);
    worker.onmessage = () => callback();
    const objectUrl = url;
    return () => {
      worker.terminate();
      URL.revokeObjectURL(objectUrl);
    };
  } catch {
    if (url) URL.revokeObjectURL(url);
    return fallback();
  }
}
