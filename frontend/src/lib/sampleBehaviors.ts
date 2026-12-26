/**
 * Ready-made, Tester-valid behaviors for demos, previews and tests.
 *
 * Real behaviors come from the backend (`/v1/chat`, `/v1/proactive`, ...).
 */

import type { BehaviorJSON } from "@/types/rebot";

/** The sample behavior from PRD section 7.2 and `docs/API_CONTRACTS.md`. */
export const REMATCH_INVITE_BEHAVIOR: BehaviorJSON = {
  behavior_id: "beh_rematch_01",
  name: "playful_rematch_invite",
  version: "1.0",
  trigger: { type: "proactive_memory", condition: "returning_session" },
  mood_tag: "excited",
  dialogue: "You beat me at Simon Says yesterday, Aarav—ready for a rematch?",
  keyframes: [
    { eyes: "curious", tilt_deg: -10, color: "#38BDF8", sound: "chirp", duration_ms: 450 },
    { eyes: "excited", tilt_deg: 12, color: "#F59E0B", sound: "fanfare", duration_ms: 750 },
    { eyes: "happy", tilt_deg: 0, color: "#34D399", sound: "none", duration_ms: 500 },
  ],
};

/** Mirrors `SAFE_FALLBACK_BEHAVIOR` in `agents/src/schemas.py`. */
export const SAFE_FALLBACK_BEHAVIOR: BehaviorJSON = {
  behavior_id: "beh_safe_fallback_01",
  name: "gentle_safe_nod",
  version: "1.0",
  trigger: { type: "user_chat", condition: "safe_fallback" },
  mood_tag: "calm",
  dialogue: "I'm right here with you—let's keep going!",
  keyframes: [
    { eyes: "happy", tilt_deg: 0, color: "#60A5FA", sound: "none", duration_ms: 450 },
    { eyes: "neutral", tilt_deg: 0, color: "#60A5FA", sound: "none", duration_ms: 450 },
  ],
};

/**
 * A gentle, curious look for a Focus Cam check-in when the backend can't be
 * reached (REBOT's offline line). Never alarmed or stern.
 */
export const FOCUS_CHECKIN_BEHAVIOR: BehaviorJSON = {
  behavior_id: "beh_focus_checkin_offline_01",
  name: "gentle_focus_checkin",
  version: "1.0",
  trigger: { type: "focus_timer", condition: "awareness_checkin" },
  mood_tag: "curious",
  dialogue: "Everything okay? Take your time, I'll be here.",
  keyframes: [
    { eyes: "curious", tilt_deg: -8, color: "#38BDF8", sound: "chirp", duration_ms: 500 },
    { eyes: "happy", tilt_deg: 0, color: "#60A5FA", sound: "none", duration_ms: 500 },
  ],
};

/** Walks through several expressions, tilts, colors and sounds. */
export const EXPRESSION_TOUR_BEHAVIOR: BehaviorJSON = {
  behavior_id: "beh_expression_tour_01",
  name: "expression_tour",
  version: "1.0",
  trigger: { type: "manual_studio", condition: "preview" },
  mood_tag: "playful",
  dialogue: "",
  keyframes: [
    { eyes: "thinking", tilt_deg: -14, color: "#A78BFA", sound: "boop", duration_ms: 900 },
    { eyes: "focused", tilt_deg: 0, color: "#22D3EE", sound: "none", duration_ms: 900 },
    { eyes: "sad", tilt_deg: 8, color: "#60A5FA", sound: "sigh", duration_ms: 1000 },
    { eyes: "dizzy", tilt_deg: -12, color: "#F472B6", sound: "none", duration_ms: 1100 },
    { eyes: "sleepy", tilt_deg: 10, color: "#818CF8", sound: "none", duration_ms: 1000 },
    { eyes: "wink", tilt_deg: -6, color: "#34D399", sound: "chime", duration_ms: 900 },
  ],
};

/** Played when a Focus Mode sprint finishes (PRD FR-11). */
export const FOCUS_COMPLETE_BEHAVIOR: BehaviorJSON = {
  behavior_id: "beh_focus_complete_01",
  name: "focus_sprint_celebration",
  version: "1.0",
  trigger: { type: "focus_timer", condition: "sprint_completed" },
  mood_tag: "excited",
  dialogue: "Sprint complete! Great focus. Take a little breather.",
  keyframes: [
    { eyes: "excited", tilt_deg: -10, color: "#F59E0B", sound: "fanfare", duration_ms: 700 },
    { eyes: "happy", tilt_deg: 12, color: "#34D399", sound: "chime", duration_ms: 700 },
    { eyes: "wink", tilt_deg: 0, color: "#38BDF8", sound: "none", duration_ms: 600 },
  ],
};

/** Played when the student wins a Simon Says game (PRD FR-12). */
export const SIMON_WIN_BEHAVIOR: BehaviorJSON = {
  behavior_id: "beh_simon_win_01",
  name: "simon_says_victory",
  version: "1.0",
  trigger: { type: "user_chat", condition: "simon_says_won" },
  mood_tag: "excited",
  dialogue: "You beat me at Simon Says! Rematch?",
  keyframes: [
    { eyes: "excited", tilt_deg: 10, color: "#F59E0B", sound: "fanfare", duration_ms: 700 },
    { eyes: "happy", tilt_deg: -10, color: "#F472B6", sound: "none", duration_ms: 600 },
    { eyes: "wink", tilt_deg: 0, color: "#34D399", sound: "chirp", duration_ms: 600 },
  ],
};

/** Played when the student misses a step in Simon Says. */
export const SIMON_LOSS_BEHAVIOR: BehaviorJSON = {
  behavior_id: "beh_simon_loss_01",
  name: "simon_says_good_try",
  version: "1.0",
  trigger: { type: "user_chat", condition: "simon_says_lost" },
  mood_tag: "encouraging",
  dialogue: "So close! Want to try again?",
  keyframes: [
    { eyes: "sad", tilt_deg: 6, color: "#60A5FA", sound: "sigh", duration_ms: 800 },
    { eyes: "curious", tilt_deg: -6, color: "#A78BFA", sound: "none", duration_ms: 600 },
    { eyes: "happy", tilt_deg: 0, color: "#34D399", sound: "chirp", duration_ms: 600 },
  ],
};

/** Star Match: a pair found. Short and silent (the game plays its own tone). */
export const STAR_MATCH_PAIR_BEHAVIOR: BehaviorJSON = {
  behavior_id: "beh_star_match_pair_01",
  name: "star_match_nice_match",
  version: "1.0",
  trigger: { type: "user_chat", condition: "star_match_pair" },
  mood_tag: "happy",
  dialogue: "Nice match!",
  keyframes: [
    { eyes: "happy", tilt_deg: 8, color: "#FFC83D", sound: "none", duration_ms: 500 },
    { eyes: "excited", tilt_deg: 0, color: "#2FCB8A", sound: "none", duration_ms: 400 },
  ],
};

/** Star Match: two cards that didn't match. */
export const STAR_MATCH_MISS_BEHAVIOR: BehaviorJSON = {
  behavior_id: "beh_star_match_miss_01",
  name: "star_match_so_close",
  version: "1.0",
  trigger: { type: "user_chat", condition: "star_match_miss" },
  mood_tag: "encouraging",
  dialogue: "Ooh, so close!",
  keyframes: [
    { eyes: "curious", tilt_deg: -8, color: "#A78BFA", sound: "none", duration_ms: 500 },
    { eyes: "happy", tilt_deg: 0, color: "#60A5FA", sound: "none", duration_ms: 400 },
  ],
};

/** Star Match: every pair found. */
export const STAR_MATCH_WIN_BEHAVIOR: BehaviorJSON = {
  behavior_id: "beh_star_match_win_01",
  name: "star_match_great_memory",
  version: "1.0",
  trigger: { type: "user_chat", condition: "star_match_won" },
  mood_tag: "excited",
  dialogue: "You've got a great memory!",
  keyframes: [
    { eyes: "excited", tilt_deg: 10, color: "#FFC83D", sound: "fanfare", duration_ms: 700 },
    { eyes: "happy", tilt_deg: -10, color: "#2350FF", sound: "none", duration_ms: 600 },
    { eyes: "wink", tilt_deg: 0, color: "#2FCB8A", sound: "none", duration_ms: 500 },
  ],
};

/** Quick Quiz Dash: a right answer. Silent (the game plays its own tone). */
export const QUIZ_CORRECT_BEHAVIOR: BehaviorJSON = {
  behavior_id: "beh_quiz_correct_01",
  name: "quiz_dash_correct",
  version: "1.0",
  trigger: { type: "user_chat", condition: "quiz_dash_correct" },
  mood_tag: "happy",
  dialogue: "That's right!",
  keyframes: [
    { eyes: "happy", tilt_deg: 6, color: "#2FCB8A", sound: "none", duration_ms: 500 },
    { eyes: "excited", tilt_deg: 0, color: "#2FCB8A", sound: "none", duration_ms: 400 },
  ],
};

/** Quick Quiz Dash: a wrong answer or time ran out. Kind, never scolding. */
export const QUIZ_WRONG_BEHAVIOR: BehaviorJSON = {
  behavior_id: "beh_quiz_wrong_01",
  name: "quiz_dash_good_try",
  version: "1.0",
  trigger: { type: "user_chat", condition: "quiz_dash_wrong" },
  mood_tag: "encouraging",
  dialogue: "Good try! Here's the answer.",
  keyframes: [
    { eyes: "thinking", tilt_deg: -6, color: "#60A5FA", sound: "none", duration_ms: 600 },
    { eyes: "happy", tilt_deg: 0, color: "#A78BFA", sound: "none", duration_ms: 400 },
  ],
};

/** Quick Quiz Dash: the round is over. */
export const QUIZ_DONE_BEHAVIOR: BehaviorJSON = {
  behavior_id: "beh_quiz_done_01",
  name: "quiz_dash_round_done",
  version: "1.0",
  trigger: { type: "user_chat", condition: "quiz_dash_done" },
  mood_tag: "excited",
  dialogue: "Round done! You're getting sharper.",
  keyframes: [
    { eyes: "excited", tilt_deg: 8, color: "#FFC83D", sound: "chime", duration_ms: 700 },
    { eyes: "happy", tilt_deg: -6, color: "#2350FF", sound: "none", duration_ms: 600 },
  ],
};

/** Played after a Store purchase when the backend sent no reaction (e.g. offline agents). */
export const STORE_PURCHASE_BEHAVIOR: BehaviorJSON = {
  behavior_id: "beh_store_purchase_01",
  name: "store_purchase_celebration",
  version: "1.0",
  trigger: { type: "proactive_memory", condition: "store_purchase" },
  mood_tag: "excited",
  dialogue: "Ooh, I love it! Thank you!",
  keyframes: [
    { eyes: "excited", tilt_deg: -8, color: "#F59E0B", sound: "fanfare", duration_ms: 700 },
    { eyes: "happy", tilt_deg: 8, color: "#38BDF8", sound: "chime", duration_ms: 700 },
  ],
};
