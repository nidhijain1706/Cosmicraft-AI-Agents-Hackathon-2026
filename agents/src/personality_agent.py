"""Personality Agent maintaining REBOT's mood, [0, 100] trait meters, and directives."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

from agents.src.schemas import PersonalityState

PROMPTS_DIR = Path(__file__).resolve().parents[1] / "prompts"


def load_personality_prompt() -> str:
    """Load REBOT's canonical personality system prompt."""
    return (PROMPTS_DIR / "personality_system.md").read_text(encoding="utf-8")


def _clamp_meter(value: int) -> int:
    return max(0, min(100, int(value)))


def _infer_mood(user_mood: str | None, user_msg: str) -> str:
    if user_mood and user_mood.strip():
        return user_mood.strip().lower()

    text = user_msg.lower()
    if any(w in text for w in ("tired", "exhausted", "sleepy", "drained")):
        return "tired"
    if any(w in text for w in ("stressed", "anxious", "overwhelmed", "stuck", "confused")):
        return "stressed"
    if any(w in text for w in ("bored", "boring", "distracted", "break")):
        return "bored"
    if any(w in text for w in ("focus", "pomodoro", "sprint", "quiet")):
        return "focused"
    if any(w in text for w in ("happy", "excited", "yay", "solved", "won", "awesome")):
        return "happy"
    return "neutral"


def update_personality(
    current_state: PersonalityState | None = None,
    user_mood: str | None = None,
    user_msg: str = "",
    time_of_day: str | None = None,
) -> PersonalityState:
    """Update REBOT's PersonalityState and generate tone directives for the Author Agent."""
    base = current_state or PersonalityState()
    detected_mood = _infer_mood(user_mood, user_msg)

    energy = base.energy
    playfulness = base.playfulness
    warmth = base.warmth
    rebot_mood = base.mood
    directives: list[str] = []

    if detected_mood in {"tired", "sleepy", "sad"}:
        rebot_mood = "encouraging"
        energy = _clamp_meter(energy - 12)
        playfulness = _clamp_meter(playfulness - 8)
        warmth = _clamp_meter(warmth + 8)
        directives.append(
            "Use gentle, reassuring encouragement and suggest small manageable steps."
        )
        directives.append("Prefer soothing cool colors and soft sounds (chime or none).")
    elif detected_mood == "stressed":
        rebot_mood = "calm"
        energy = _clamp_meter(energy - 10)
        playfulness = _clamp_meter(playfulness - 15)
        warmth = _clamp_meter(warmth + 10)
        directives.append("Stay calm, patient, and non-judgmental; avoid loud fanfare.")
        directives.append("Break explanations into clear, bite-sized steps.")
    elif detected_mood == "bored":
        rebot_mood = "playful"
        energy = _clamp_meter(energy + 12)
        playfulness = _clamp_meter(playfulness + 18)
        warmth = _clamp_meter(warmth + 2)
        directives.append("Be lively and spark curiosity with a quick mini-activity or riddle.")
        directives.append("Use expressive eyes (wink, excited) and light chirp/boop cues.")
    elif detected_mood == "focused":
        rebot_mood = "focused"
        energy = _clamp_meter(min(energy, 60))
        playfulness = _clamp_meter(min(playfulness, 45))
        warmth = _clamp_meter(max(warmth, 75))
        directives.append("Keep replies brief and non-distracting to protect study flow.")
        directives.append("Use steady focused/neutral eyes and minimal sound.")
    elif detected_mood in {"happy", "excited"}:
        rebot_mood = "excited"
        energy = _clamp_meter(energy + 15)
        playfulness = _clamp_meter(playfulness + 10)
        warmth = _clamp_meter(warmth + 5)
        directives.append("Match the student's enthusiasm and celebrate progress warmly.")
    else:
        rebot_mood = "curious"
        directives.append("Stay warm, curious, and collaborative like a supportive study buddy.")

    tod = (time_of_day or "").strip().lower()
    if tod in {"night", "late_night"}:
        energy = _clamp_meter(min(energy, 65))
        warmth = _clamp_meter(max(warmth, 85))
        directives.append("Keep animations mellow for late-night studying.")
    elif tod == "morning" and detected_mood not in {"tired", "sleepy", "sad", "stressed"}:
        energy = _clamp_meter(max(energy, 70))
        directives.append("Offer a fresh, upbeat start-of-day tone.")

    return PersonalityState(
        session_id=base.session_id,
        mood=rebot_mood,
        energy=energy,
        playfulness=playfulness,
        warmth=warmth,
        tone_directives=directives,
        updated_at=datetime.now(UTC).isoformat(),
    )


class PersonalityAgent:
    """Stateless Personality Agent wrapper for computing mood and Author directives."""

    def update(
        self,
        current_state: PersonalityState | None = None,
        user_mood: str | None = None,
        user_msg: str = "",
        time_of_day: str | None = None,
    ) -> PersonalityState:
        """Compute updated PersonalityState for the current turn."""
        return update_personality(
            current_state=current_state,
            user_mood=user_mood,
            user_msg=user_msg,
            time_of_day=time_of_day,
        )
