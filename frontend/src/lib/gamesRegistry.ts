/**
 * The games registry: every mini-game on the Games page, in display order.
 *
 * Adding a game = adding an entry here. The Games page draws one card per
 * entry (icon, name, one line, best score, Play) and opens `component` with
 * the shared `GameComponentProps` (focus/game lock, pause, REBOT's bubble and
 * moves). `id` is the backend `game_type` slug (`^[a-z0-9_]{1,40}$`), so the
 * card's best can come from `GET /v1/games/high-scores`; `storageKey` holds
 * the best on this device for when the backend can't be reached.
 */

import type { ComponentType } from "react";

import { QuizIcon, SimonIcon, StarMatchIcon } from "@/components/games/GameIcons";
import { QuizDashGame, QUIZ_DASH_GAME_TYPE } from "@/components/games/QuizDashGame";
import { SimonSaysEntry, SIMON_GAME_TYPE } from "@/components/games/SimonSaysEntry";
import { StarMatchGame, STAR_MATCH_GAME_TYPE } from "@/components/games/StarMatchGame";
import type { GameComponentProps } from "@/components/games/types";
import type { GameBest } from "@/lib/gameResults";

export interface GameDefinition {
  /** Backend `game_type` slug; also the card's test id suffix. */
  id: string;
  name: string;
  /** One line for the card. */
  description: string;
  /** A short how-to, shown under the card's name for screen readers and on hover. */
  howToPlay: string;
  /** Decorative card art. */
  icon: ComponentType<{ className?: string }>;
  /** Toy Box tint behind the icon. */
  tint: string;
  component: ComponentType<GameComponentProps>;
  /** localStorage key for the device best. */
  storageKey: string;
  /** The card's best line, e.g. "Best: 12 moves". */
  formatBest: (best: GameBest) => string;
}

export const GAME_BEST_KEY_PREFIX = "rebot:game-best:";

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

export const GAMES_REGISTRY: readonly GameDefinition[] = [
  {
    id: SIMON_GAME_TYPE,
    name: "Simon Says",
    description: "Watch REBOT's faces and colours, then copy them.",
    howToPlay: "REBOT flashes a sequence. Repeat it with the pads or keys 1 to 4. Each round adds one more.",
    icon: SimonIcon,
    tint: "bg-tb-tomato-tint",
    component: SimonSaysEntry,
    storageKey: `${GAME_BEST_KEY_PREFIX}${SIMON_GAME_TYPE}`,
    formatBest: (best) => `Best: ${plural(best.high_score, "round")}`,
  },
  {
    id: STAR_MATCH_GAME_TYPE,
    name: "Star Match",
    description: "Flip space cards and find every matching pair.",
    howToPlay: "Flip two cards at a time. Pairs stay open; others turn back. Fewer moves is better.",
    icon: StarMatchIcon,
    tint: "bg-tb-cobalt-tint",
    component: StarMatchGame,
    storageKey: `${GAME_BEST_KEY_PREFIX}${STAR_MATCH_GAME_TYPE}`,
    formatBest: (best) => {
      const moves = best.best_metric?.moves;
      return typeof moves === "number" ? `Best: ${plural(moves, "move")}` : `Best: ${plural(best.high_score, "point")}`;
    },
  },
  {
    id: QUIZ_DASH_GAME_TYPE,
    name: "Quick Quiz Dash",
    description: "Ten seconds a question. How many can you get?",
    howToPlay: "Pick a topic, then answer 8 quick questions with a tap or keys 1 to 4. Streaks multiply your points.",
    icon: QuizIcon,
    tint: "bg-tb-sunflower-tint",
    component: QuizDashGame,
    storageKey: `${GAME_BEST_KEY_PREFIX}${QUIZ_DASH_GAME_TYPE}`,
    formatBest: (best) => `Best: ${plural(best.high_score, "point")}`,
  },
];

export function findGame(id: string | null | undefined): GameDefinition | null {
  return GAMES_REGISTRY.find((game) => game.id === id) ?? null;
}
