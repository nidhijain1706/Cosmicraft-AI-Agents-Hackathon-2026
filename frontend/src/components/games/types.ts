/** What the Games page gives every game in the registry. */
export interface GameComponentProps {
  /** Why a new game can't start right now (a focus sprint is running), or null. */
  blockedReason: string | null;
  /** True while the Games page is hidden: timers stop until it's back. */
  paused: boolean;
  /** Called with `true` while a game is in progress (the focus/game lock). */
  onActiveChange: (active: boolean) => void;
  /** Leave the game for the games grid. */
  onBack: () => void;
  /** What REBOT says in its bubble beside the game. */
  onBubble: (text: string) => void;
  /** A move for the big REBOT beside the game. */
  onMove: (move: RebotGameMove) => void;
  /** The student's subject from REBOT's memories (Quick Quiz Dash starts there). */
  subject?: string | null;
  /** localStorage key for this game's device best. */
  storageKey: string;
  /** Random source in [0, 1); injectable for tests. */
  random?: () => number;
}

export type RebotGameMove = "nod" | "hop" | "wave";
