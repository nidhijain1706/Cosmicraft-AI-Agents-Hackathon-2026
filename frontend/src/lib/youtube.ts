/**
 * Loads YouTube's IFrame Player API once, for the Break window's song.
 * The song plays in YouTube's own visible player (as its terms require);
 * we only start, stop and listen to it.
 */

export const YT_PLAYING = 1;
export const YT_ENDED = 0;
export const YT_PAUSED = 2;

export interface YouTubePlayer {
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  destroy(): void;
}

interface YouTubeEvent {
  data: number;
  target: YouTubePlayer;
}

export interface YouTubePlayerOptions {
  videoId: string;
  width: number;
  height: number;
  playerVars?: Record<string, string | number>;
  events?: {
    onReady?: (event: YouTubeEvent) => void;
    onStateChange?: (event: YouTubeEvent) => void;
    onError?: (event: YouTubeEvent) => void;
    onAutoplayBlocked?: (event: YouTubeEvent) => void;
  };
}

export interface YouTubeApi {
  Player: new (element: HTMLElement, options: YouTubePlayerOptions) => YouTubePlayer;
}

declare global {
  interface Window {
    YT?: YouTubeApi;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const API_SRC = "https://www.youtube.com/iframe_api";
let loading: Promise<YouTubeApi> | null = null;

/** Resolve with the YouTube API, adding its script the first time. Rejects after `timeoutMs` (offline, blocked). */
export function loadYouTubeApi(timeoutMs = 10_000): Promise<YouTubeApi> {
  if (typeof window === "undefined") return Promise.reject(new Error("No window"));
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!loading) {
    loading = new Promise<YouTubeApi>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        loading = null;
        reject(new Error("YouTube did not load"));
      }, timeoutMs);
      const previous = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        previous?.();
        window.clearTimeout(timer);
        if (window.YT?.Player) resolve(window.YT);
        else reject(new Error("YouTube did not load"));
      };
      const script = document.createElement("script");
      script.src = API_SRC;
      script.async = true;
      script.onerror = () => {
        window.clearTimeout(timer);
        loading = null;
        script.remove();
        reject(new Error("YouTube did not load"));
      };
      document.head.appendChild(script);
    });
  }
  return loading;
}
