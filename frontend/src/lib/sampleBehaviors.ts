/**
 * Ready-made, Tester-valid behaviors for demos, previews and tests.
 *
 * Real behaviors come from the backend (`/v1/chat`, `/v1/proactive`, ...).
 */

import type { BehaviorJSON } from "@/types/reva";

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
