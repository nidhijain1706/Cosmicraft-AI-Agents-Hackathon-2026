"""Lightweight LLM client supporting Gemini, OpenAI, Anthropic, and offline mock mode."""

from __future__ import annotations

import json
import logging
import os
import re
import threading
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from agents.src.quiz_bank import (
    build_offline_quiz_questions,
    clamp_quiz_count,
    normalize_quiz_difficulty,
    normalize_quiz_topic,
)
from agents.src.schemas import SAFE_FALLBACK_BEHAVIOR

logger = logging.getLogger(__name__)

SUPPORTED_PROVIDERS = {"google", "openai", "anthropic", "mock"}
DEFAULT_MODELS = {
    "google": "gemini-2.5-flash",
    "openai": "gpt-4o-mini",
    "anthropic": "claude-haiku-5-5",
    "mock": "mock-rebot-v1",
}
MODEL_PREFIXES = {
    "google": ("gemini",),
    "openai": ("gpt", "o"),
    "anthropic": ("claude",),
}

MockResponder = Callable[[str, str, str, dict[str, Any]], dict[str, Any]]


DEFAULT_TIMEOUT_SEC = 8.0


@dataclass(frozen=True)
class LLMConfig:
    """Runtime configuration resolved from environment variables."""

    provider: str
    model: str
    api_key: str
    timeout_sec: float = DEFAULT_TIMEOUT_SEC

    @classmethod
    def from_env(
        cls,
        provider: str | None = None,
        model: str | None = None,
        timeout_sec: float | None = None,
    ) -> LLMConfig:
        """Resolve provider, model, and API key from environment with safe mock fallback."""
        if timeout_sec is None:
            raw_timeout = os.getenv("LLM_TIMEOUT_SEC", "").strip()
            try:
                resolved_timeout = float(raw_timeout) if raw_timeout else DEFAULT_TIMEOUT_SEC
            except ValueError:
                resolved_timeout = DEFAULT_TIMEOUT_SEC
            if resolved_timeout <= 0:
                resolved_timeout = DEFAULT_TIMEOUT_SEC
        else:
            resolved_timeout = timeout_sec
        chosen_provider = (provider or os.getenv("LLM_PROVIDER", "mock")).strip().lower()
        if chosen_provider not in SUPPORTED_PROVIDERS:
            logger.warning("Unknown LLM_PROVIDER '%s'; falling back to mock.", chosen_provider)
            chosen_provider = "mock"

        key_map = {
            "google": os.getenv("GOOGLE_API_KEY", "").strip(),
            "openai": os.getenv("OPENAI_API_KEY", "").strip(),
            "anthropic": os.getenv("ANTHROPIC_API_KEY", "").strip(),
            "mock": "mock-key",
        }
        api_key = key_map[chosen_provider]
        if chosen_provider != "mock" and not api_key:
            logger.warning(
                "No API key set for '%s'; switching LLMClient to mock mode.",
                chosen_provider,
            )
            chosen_provider = "mock"
            api_key = "mock-key"

        env_model = os.getenv("LLM_MODEL", "").strip()
        if (
            env_model
            and chosen_provider in MODEL_PREFIXES
            and not env_model.lower().startswith(MODEL_PREFIXES[chosen_provider])
        ):
            logger.warning(
                "LLM_MODEL '%s' does not look like a %s model; using default.",
                env_model,
                chosen_provider,
            )
            env_model = ""

        chosen_model = (model or env_model or DEFAULT_MODELS[chosen_provider]).strip()
        return cls(
            provider=chosen_provider,
            model=chosen_model,
            api_key=api_key,
            timeout_sec=resolved_timeout,
        )


def extract_json_object(raw_text: str) -> dict[str, Any]:
    """Parse a JSON object from raw LLM text, stripping optional markdown fences."""
    cleaned = raw_text.strip()
    fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned)
    if fence_match:
        cleaned = fence_match.group(1).strip()

    try:
        parsed = json.loads(cleaned)
    except json.JSONDecodeError:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start == -1 or end == -1 or end <= start:
            raise
        parsed = json.loads(cleaned[start : end + 1])

    if not isinstance(parsed, dict):
        raise ValueError("LLM output JSON root must be an object.")
    return parsed


_SURPRISE_LOCK = threading.Lock()
_SURPRISE_COUNTER = 0


def _build_surprise_pool(greeting_prefix: str, topic_label: str) -> list[dict[str, Any]]:
    """Return 8 Tester-safe varied brain-break behaviors for rotating Surprise Me."""
    topic_hint = f" (Bonus link: think of {topic_label}!)" if topic_label else ""
    topic_fact = f" before we jump back into {topic_label}" if topic_label else ""
    return [
        {
            "behavior_id": "beh_mock_surprise_01",
            "name": "playful_riddle_keys",
            "mood_tag": "playful",
            "dialogue": (
                f"{greeting_prefix}Brain-break riddle: What has keys but opens no locks? "
                f"A keyboard!{topic_hint}"
            ),
            "keyframes": [
                {
                    "eyes": "thinking",
                    "tilt_deg": -8,
                    "color": "#A78BFA",
                    "sound": "boop",
                    "duration_ms": 500,
                },
                {
                    "eyes": "wink",
                    "tilt_deg": 10,
                    "color": "#34D399",
                    "sound": "chirp",
                    "duration_ms": 600,
                },
            ],
        },
        {
            "behavior_id": "beh_mock_surprise_02",
            "name": "eye_rest_20_20_20",
            "mood_tag": "calm",
            "dialogue": (
                f"{greeting_prefix}20-second eye-rest break! Look at something 20 feet away "
                f"and roll your shoulders back{topic_fact}."
            ),
            "keyframes": [
                {
                    "eyes": "focused",
                    "tilt_deg": -6,
                    "color": "#38BDF8",
                    "sound": "chime",
                    "duration_ms": 600,
                },
                {
                    "eyes": "happy",
                    "tilt_deg": 6,
                    "color": "#34D399",
                    "sound": "none",
                    "duration_ms": 700,
                },
            ],
        },
        {
            "behavior_id": "beh_mock_surprise_03",
            "name": "science_fun_fact_octopuses",
            "mood_tag": "excited",
            "dialogue": (
                f"{greeting_prefix}Fun science fact: Octopuses have three hearts and blue blood! "
                "Imagine managing three study tabs at once!"
            ),
            "keyframes": [
                {
                    "eyes": "curious",
                    "tilt_deg": 10,
                    "color": "#F59E0B",
                    "sound": "chirp",
                    "duration_ms": 450,
                },
                {
                    "eyes": "excited",
                    "tilt_deg": -8,
                    "color": "#EC4899",
                    "sound": "fanfare",
                    "duration_ms": 650,
                },
            ],
        },
        {
            "behavior_id": "beh_mock_surprise_04",
            "name": "math_riddle_zero",
            "mood_tag": "playful",
            "dialogue": (
                f"{greeting_prefix}Quick math riddle: Why was the zero so calm? "
                f"Because it had nothing to lose!{topic_hint}"
            ),
            "keyframes": [
                {
                    "eyes": "curious",
                    "tilt_deg": -10,
                    "color": "#60A5FA",
                    "sound": "boop",
                    "duration_ms": 450,
                },
                {
                    "eyes": "wink",
                    "tilt_deg": 8,
                    "color": "#A78BFA",
                    "sound": "chirp",
                    "duration_ms": 550,
                },
            ],
        },
        {
            "behavior_id": "beh_mock_surprise_05",
            "name": "desk_stretch_microbreak",
            "mood_tag": "encouraging",
            "dialogue": (
                f"{greeting_prefix}20-second desk stretch! Reach both arms up high, "
                "take one slow breath in, and let your neck relax."
            ),
            "keyframes": [
                {
                    "eyes": "happy",
                    "tilt_deg": -12,
                    "color": "#34D399",
                    "sound": "chime",
                    "duration_ms": 650,
                },
                {
                    "eyes": "neutral",
                    "tilt_deg": 0,
                    "color": "#38BDF8",
                    "sound": "none",
                    "duration_ms": 500,
                },
            ],
        },
        {
            "behavior_id": "beh_mock_surprise_06",
            "name": "history_trivia_ada",
            "mood_tag": "curious",
            "dialogue": (
                f"{greeting_prefix}History spark: Ada Lovelace wrote the first published computer "
                "algorithm in 1843—over a century before modern laptops!"
            ),
            "keyframes": [
                {
                    "eyes": "thinking",
                    "tilt_deg": 8,
                    "color": "#8B5CF6",
                    "sound": "boop",
                    "duration_ms": 500,
                },
                {
                    "eyes": "excited",
                    "tilt_deg": -6,
                    "color": "#38BDF8",
                    "sound": "chime",
                    "duration_ms": 600,
                },
            ],
        },
        {
            "behavior_id": "beh_mock_surprise_07",
            "name": "riddle_echo",
            "mood_tag": "playful",
            "dialogue": (
                f"{greeting_prefix}Mini riddle: I speak without a mouth and hear without ears, "
                "and come alive with wind. What am I? An echo!"
            ),
            "keyframes": [
                {
                    "eyes": "curious",
                    "tilt_deg": -9,
                    "color": "#F472B6",
                    "sound": "chirp",
                    "duration_ms": 500,
                },
                {
                    "eyes": "happy",
                    "tilt_deg": 9,
                    "color": "#F59E0B",
                    "sound": "boop",
                    "duration_ms": 550,
                },
            ],
        },
        {
            "behavior_id": "beh_mock_surprise_08",
            "name": "space_fact_venus",
            "mood_tag": "excited",
            "dialogue": (
                f"{greeting_prefix}Cosmic fact: A single day on Venus is longer than its "
                "entire year! Good news—our study sprints are much shorter!"
            ),
            "keyframes": [
                {
                    "eyes": "excited",
                    "tilt_deg": 12,
                    "color": "#38BDF8",
                    "sound": "fanfare",
                    "duration_ms": 600,
                },
                {
                    "eyes": "wink",
                    "tilt_deg": -4,
                    "color": "#34D399",
                    "sound": "none",
                    "duration_ms": 500,
                },
            ],
        },
    ]


def _pick_rotating_surprise(
    context: dict[str, Any],
    greeting_prefix: str,
    topic_label: str,
) -> dict[str, Any]:
    global _SURPRISE_COUNTER
    pool = _build_surprise_pool(greeting_prefix, topic_label)
    raw_recent = context.get("recent_surprises") or []
    recent_ids = {str(item).strip() for item in raw_recent if str(item).strip()}
    rotation_idx = context.get("rotation_index")

    if isinstance(rotation_idx, int) and not isinstance(rotation_idx, bool):
        start = rotation_idx % len(pool)
    else:
        with _SURPRISE_LOCK:
            start = _SURPRISE_COUNTER % len(pool)
            _SURPRISE_COUNTER += 1

    chosen = pool[start]
    for offset in range(len(pool)):
        candidate = pool[(start + offset) % len(pool)]
        if candidate["behavior_id"] not in recent_ids and candidate["name"] not in recent_ids:
            chosen = candidate
            break

    return {
        "behavior_id": chosen["behavior_id"],
        "name": chosen["name"],
        "version": "1.0",
        "trigger": {"type": "surprise_me", "condition": "surprise_button"},
        "mood_tag": chosen["mood_tag"],
        "dialogue": chosen["dialogue"],
        "keyframes": chosen["keyframes"],
    }


def _as_int(value: Any, default: int = 0) -> int:
    if isinstance(value, bool):
        return default
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value)
    return default


def _kf(
    eyes: str,
    tilt_deg: float,
    color: str,
    sound: str = "none",
    duration_ms: int = 500,
) -> dict[str, Any]:
    return {
        "eyes": eyes,
        "tilt_deg": tilt_deg,
        "color": color,
        "sound": sound,
        "duration_ms": duration_ms,
    }


def _make_mock_behavior(
    *,
    behavior_id: str,
    name: str,
    trigger_type: str,
    condition: str,
    mood_tag: str,
    dialogue: str,
    keyframes: list[dict[str, Any]],
) -> dict[str, Any]:
    return {
        "behavior_id": behavior_id,
        "name": name,
        "version": "1.0",
        "trigger": {"type": trigger_type, "condition": condition},
        "mood_tag": mood_tag,
        "dialogue": dialogue,
        "keyframes": keyframes,
    }


def _mock_store_reaction(
    event: dict[str, Any],
    *,
    greeting_prefix: str,
    trigger_type: str,
) -> dict[str, Any]:
    kind = str(event.get("kind") or "purchase").strip().lower()
    item_name = str(event.get("item_name") or "new item").strip()

    if kind == "too_expensive_nudge":
        price = _as_int(event.get("price"))
        coins = _as_int(event.get("coins"))
        needed = _as_int(event.get("coins_needed"), max(0, price - coins))
        if needed <= 20 and needed > 0:
            dialogue = (
                f"{greeting_prefix}You're only {needed} coins away from the {item_name}—"
                "study 25 minutes and it's yours!"
            )
        elif needed > 0:
            dialogue = (
                f"{greeting_prefix}You need {needed} more coins for the {item_name}. "
                "Each 25-minute sprint earns +20 coins—you'll get it soon!"
            )
        else:
            dialogue = (
                f"{greeting_prefix}You have enough coins for the {item_name} whenever you want it!"
            )
        return _make_mock_behavior(
            behavior_id="beh_mock_store_nudge_01",
            name="store_coin_nudge",
            trigger_type=trigger_type,
            condition="store_too_expensive_nudge",
            mood_tag="encouraging",
            dialogue=dialogue,
            keyframes=[
                _kf("curious", -8, "#38BDF8", "chirp", 450),
                _kf("happy", 6, "#34D399", "none", 550),
            ],
        )

    if kind == "equip":
        return _make_mock_behavior(
            behavior_id="beh_mock_store_equip_01",
            name="store_equip_reaction",
            trigger_type=trigger_type,
            condition="store_equip",
            mood_tag="playful",
            dialogue=(
                f"{greeting_prefix}Looking cozy in my {item_name}! Ready for our next sprint?"
            ),
            keyframes=[
                _kf("wink", -8, "#A78BFA", "boop", 450),
                _kf("happy", 6, "#34D399", "none", 550),
            ],
        )

    return _make_mock_behavior(
        behavior_id="beh_mock_store_buy_01",
        name="store_purchase_celebration",
        trigger_type=trigger_type,
        condition="store_purchase",
        mood_tag="excited",
        dialogue=f"{greeting_prefix}Ooh, I love the {item_name}! Thank you so much!",
        keyframes=[
            _kf("excited", -10, "#F59E0B", "fanfare", 500),
            _kf("happy", 10, "#34D399", "chime", 600),
        ],
    )


def _mock_streak_reaction(
    event: dict[str, Any],
    *,
    greeting_prefix: str,
    trigger_type: str,
) -> dict[str, Any]:
    kind = str(event.get("kind") or "daily_progress").strip().lower()
    streak = _as_int(event.get("current_streak"))
    today_min = _as_int(event.get("today_minutes"))
    goal_min = _as_int(event.get("daily_goal_minutes"), 60) or 60
    coins_earned = _as_int(event.get("coins_earned"))
    next_days = _as_int(event.get("next_milestone_days"))

    if kind == "milestone_reached":
        m_days = _as_int(event.get("milestone_days"), streak)
        m_bonus = _as_int(event.get("milestone_bonus"))
        freeze = _as_int(event.get("freeze_earned"))
        freeze_part = f" and +{freeze} Streak Freeze" if freeze > 0 else ""
        bonus_part = f" (+{m_bonus} bonus coins{freeze_part}!)" if m_bonus > 0 else ""
        return _make_mock_behavior(
            behavior_id="beh_mock_streak_milestone_01",
            name="streak_milestone_celebration",
            trigger_type=trigger_type,
            condition="streak_milestone",
            mood_tag="excited",
            dialogue=(
                f"{greeting_prefix}Day {m_days}! What a milestone{bonus_part} I'm so proud of you!"
            ),
            keyframes=[
                _kf("excited", -12, "#F59E0B", "fanfare", 550),
                _kf("wink", 8, "#EC4899", "chime", 450),
                _kf("happy", 0, "#34D399", "none", 500),
            ],
        )

    if kind == "goal_completed":
        near_note = (
            f" One more day and we hit {next_days} days!"
            if next_days and streak + 1 == next_days
            else ""
        )
        coin_note = f"+{coins_earned} coins! " if coins_earned > 0 else ""
        day_label = f"Day {streak}" if streak > 0 else "Today's goal"
        return _make_mock_behavior(
            behavior_id="beh_mock_streak_goal_01",
            name="daily_goal_completed",
            trigger_type=trigger_type,
            condition="streak_goal_completed",
            mood_tag="excited",
            dialogue=(
                f"{greeting_prefix}{coin_note}{day_label} complete—all {goal_min} minutes "
                f"locked in!{near_note}"
            ),
            keyframes=[
                _kf("excited", -8, "#34D399", "fanfare", 500),
                _kf("happy", 8, "#38BDF8", "chime", 600),
            ],
        )

    if kind == "streak_comeback":
        comeback = _as_int(event.get("comeback_bonus"), 15)
        return _make_mock_behavior(
            behavior_id="beh_mock_streak_comeback_01",
            name="streak_comeback_support",
            trigger_type=trigger_type,
            condition="streak_comeback",
            mood_tag="encouraging",
            dialogue=(
                f"{greeting_prefix}No worries—everyone misses a day sometimes! "
                f"Let's start again together with a +{comeback} coin comeback bonus."
            ),
            keyframes=[
                _kf("happy", -6, "#60A5FA", "chime", 500),
                _kf("curious", 6, "#34D399", "none", 550),
            ],
        )

    if kind == "rest_day":
        streak_note = f"Day {streak} streak is" if streak > 0 else "streak progress is"
        return _make_mock_behavior(
            behavior_id="beh_mock_streak_rest_01",
            name="streak_rest_day",
            trigger_type=trigger_type,
            condition="streak_rest_day",
            mood_tag="calm",
            dialogue=(
                f"{greeting_prefix}Resting helps learning stick! Your {streak_note} safely "
                "protected today—take a real breather."
            ),
            keyframes=[
                _kf("happy", -4, "#34D399", "chime", 550),
                _kf("neutral", 0, "#60A5FA", "none", 500),
            ],
        )

    remaining = max(0, goal_min - today_min)
    coin_note = f"+{coins_earned} coins! " if coins_earned > 0 else ""
    if remaining > 0:
        progress_msg = (
            f"You're at {today_min} of {goal_min} minutes today—"
            f"just {remaining} minutes more and today counts!"
        )
    else:
        progress_msg = f"You hit all {goal_min} minutes today—awesome focus!"
    return _make_mock_behavior(
        behavior_id="beh_mock_streak_progress_01",
        name="streak_daily_progress",
        trigger_type=trigger_type,
        condition="streak_daily_progress",
        mood_tag="encouraging",
        dialogue=f"{greeting_prefix}{coin_note}{progress_msg}",
        keyframes=[
            _kf("happy", -6, "#38BDF8", "chime", 450),
            _kf("curious", 6, "#34D399", "none", 550),
        ],
    )


def _format_ambient_reward_hint(
    store_context: Any,
    streak_context: Any,
    *,
    compact: bool = False,
) -> str:
    """Turn optional store_context / streak_context snapshots into a brief natural clause."""
    hints: list[str] = []
    if isinstance(streak_context, dict) and streak_context:
        days = _as_int(streak_context.get("current_streak"))
        today_m = _as_int(streak_context.get("today_minutes"))
        goal_m = _as_int(streak_context.get("daily_goal_minutes"), 60) or 60
        if days > 0:
            hints.append(f"Day {days} streak ({today_m} of {goal_m}m today)")
        elif streak_context.get("streak_broken") and today_m < goal_m:
            hints.append(
                f"streak paused — finish {goal_m - today_m}m today to restart with a "
                f"+{_as_int(streak_context.get('comeback_bonus'), 15)} comeback bonus"
            )
        elif today_m > 0:
            hints.append(f"{today_m} of {goal_m} minutes today")
    if isinstance(store_context, dict) and store_context:
        worn = store_context.get("worn_items")
        nearest = store_context.get("nearest_item")
        if isinstance(worn, list) and worn and not compact:
            first = worn[0]
            name = first.get("name") if isinstance(first, dict) else str(first)
            if name:
                hints.append(f"loving the {name}")
        if (
            isinstance(nearest, dict)
            and _as_int(nearest.get("coins_needed")) > 0
            and nearest.get("name")
        ):
            needed = _as_int(nearest["coins_needed"])
            hints.append(f"{needed} coins away from {nearest['name']}")
    return "; ".join(hints)


_HOST_LABELS: dict[str, str] = {
    "youtube.com": "YouTube",
    "instagram.com": "Instagram",
    "tiktok.com": "TikTok",
    "twitch.tv": "Twitch",
    "reddit.com": "Reddit",
    "netflix.com": "Netflix",
}


def _pretty_host_label(host: Any) -> str:
    raw = str(host or "").strip().lower()
    if raw.startswith("www."):
        raw = raw[4:]
    if not raw:
        return "another site"
    return _HOST_LABELS.get(raw, raw)


# Mock replies to a check-in button: (name, mood_tag, first eyes, line).
_CHECKIN_ACTION_REPLIES: dict[str, tuple[str, str, str, str]] = {
    "studying": (
        "checkin_reply_studying",
        "encouraging",
        "happy",
        "Awesome, thanks for letting me know! I'll keep things quiet for a while.",
    ),
    "im_fine": (
        "checkin_reply_im_fine",
        "encouraging",
        "happy",
        "Awesome, thanks for letting me know! I'll keep things quiet for a while.",
    ),
    "just_a_break": (
        "checkin_reply_break",
        "calm",
        "happy",
        "Sounds good—enjoy your breather, and I'll be right here when you're back.",
    ),
    "short_rest": (
        "checkin_reply_rest",
        "calm",
        "sleepy",
        "Good call—rest your eyes for a bit. I'll be right here when you're back.",
    ),
    "stretch": (
        "checkin_reply_stretch",
        "calm",
        "happy",
        "Stretch time! Reach up high, roll your shoulders, and I'll be here when you're back.",
    ),
    "play_game": (
        "checkin_reply_play_game",
        "excited",
        "excited",
        "Have fun resetting in Games! I'll pause check-ins while you play.",
    ),
    "not_now": (
        "checkin_reply_not_now",
        "calm",
        "happy",
        "No worries at all—I'll give you space. Carry on whenever you're ready.",
    ),
    "allowlist_yes": ("checkin_reply_allowlist_yes", "neutral", "happy", ""),
    "allowlist_no": (
        "checkin_reply_allowlist_no",
        "neutral",
        "happy",
        "No problem—just for this session, carry on!",
    ),
}


def _mock_focus_checkin_reaction(
    event: dict[str, Any],
    *,
    greeting_prefix: str,
    trigger_type: str,
    mood: str,
) -> dict[str, Any]:
    """Generate a warm, varied, non-judgmental BehaviorJSON for a Focus Check-In event."""
    signal = str(event.get("signal") or event.get("kind") or "away").strip().lower()
    action = str(event.get("action") or "").strip().lower()
    checkins = _as_int(event.get("checkins_today"))
    minutes = _as_int(event.get("minutes_studied_today"))
    drift_count = _as_int(event.get("drift_count"))
    host_label = _pretty_host_label(event.get("host"))
    tuning_hint = str(event.get("tuning_hint") or "").strip()

    # Keep variations distinct across consecutive checkins_today values.
    variant = checkins % 3
    study_note = f" (you've already put in {minutes}m today)" if minutes >= 10 else ""
    event_mood = str(event.get("mood") or mood).strip().lower()
    mood_note = " Take it super gently." if event_mood in {"tired", "stressed"} else ""

    if action == "false_alarm" or signal == "false_alarm":
        hint_ack = " Got it, I'll tune my check-ins around that!" if tuning_hint else ""
        dialogues = (
            f"{greeting_prefix}Oops, my bad! Thanks for letting me know—carrying on!{hint_ack}",
            (
                f"{greeting_prefix}Aha, totally my mistake! Appreciate the heads-up—"
                f"keep right on going.{hint_ack}"
            ),
            f"{greeting_prefix}Got it, false alarm on my end! Back to quiet study mode.{hint_ack}",
        )
        return _make_mock_behavior(
            behavior_id=f"beh_mock_checkin_false_alarm_{variant:02d}",
            name="checkin_false_alarm_apology",
            trigger_type=trigger_type,
            condition="awareness_false_alarm",
            mood_tag="playful",
            dialogue=dialogues[variant],
            keyframes=[
                _kf("wink", -6, "#34D399", "chirp", 450),
                _kf("happy", 0, "#38BDF8", "none", 500),
            ],
        )

    if event.get("offer_allowlist") is True and event.get("host"):
        return _make_mock_behavior(
            behavior_id="beh_mock_checkin_offer_allowlist_01",
            name="checkin_offer_allowlist",
            trigger_type=trigger_type,
            condition="awareness_offer_allowlist",
            mood_tag="curious",
            dialogue=(
                f"{greeting_prefix}You've used {host_label} for studying a few times now—want me "
                "to add it to your allowlist so I don't interrupt you there?"
            ),
            keyframes=[
                _kf("curious", -6, "#38BDF8", "chirp", 500),
                _kf("happy", 0, "#60A5FA", "none", 500),
            ],
        )

    if action in _CHECKIN_ACTION_REPLIES:
        # The student answered with a button: reply to it, never ask the question again.
        reply_name, reply_mood, reply_eyes, reply_line = _CHECKIN_ACTION_REPLIES[action]
        if action == "allowlist_yes":
            reply_line = (
                f"Got it! I'll treat {host_label} as a study site for you."
                if event.get("host")
                else "Got it! Just let me know which site you'd like me to treat as a study site."
            )
        return _make_mock_behavior(
            behavior_id=f"beh_mock_checkin_reply_{action}_01",
            name=reply_name,
            trigger_type=trigger_type,
            condition=f"awareness_reply_{action}",
            mood_tag=reply_mood,
            dialogue=f"{greeting_prefix}{reply_line}",
            keyframes=[
                _kf(reply_eyes, -4, "#34D399", "chime", 450),
                _kf("happy", 0, "#60A5FA", "none", 500),
            ],
        )

    if signal == "cam_enabled":
        return _make_mock_behavior(
            behavior_id="beh_mock_checkin_cam_enabled_01",
            name="checkin_cam_enabled",
            trigger_type=trigger_type,
            condition="awareness_cam_enabled",
            mood_tag="calm",
            dialogue=(
                f"{greeting_prefix}I'm here with you. I'll only nudge you if you look like you "
                "need a quick breather."
            ),
            keyframes=[
                _kf("happy", -5, "#34D399", "chime", 500),
                _kf("neutral", 0, "#60A5FA", "none", 500),
            ],
        )

    if signal in {"drowsy", "eyes_closed", "yawning"}:
        dialogues = (
            (
                f"{greeting_prefix}You look sleepy{study_note}. Want a quick stretch, "
                f"a 2-minute game in Games, or a short rest?{mood_note}"
            ),
            (
                f"{greeting_prefix}Low-energy moment? Totally normal{study_note}—want to "
                "stand up for a stretch, try Games, or rest your eyes?"
            ),
            (
                f"{greeting_prefix}Energy dipping a bit{study_note}? Happy to pause while "
                "you grab water, play in Games, or take a breather."
            ),
        )
        return _make_mock_behavior(
            behavior_id=f"beh_mock_checkin_drowsy_{variant:02d}",
            name=f"checkin_gentle_{signal}",
            trigger_type=trigger_type,
            condition=f"awareness_{signal}",
            mood_tag="calm",
            dialogue=dialogues[variant],
            keyframes=[
                _kf("sleepy", -6, "#60A5FA", "chime", 550),
                _kf("happy", 0, "#34D399", "none", 500),
            ],
        )

    if signal == "phone":
        dialogues = (
            (
                f"{greeting_prefix}Looks like you're on your phone for a bit. "
                f"Studying, or a little break?{mood_note}"
            ),
            (
                f"{greeting_prefix}Checking notes on your phone, or taking a quick breather"
                f"{study_note}? No rush either way!"
            ),
            (
                f"{greeting_prefix}Quick check-in—are we using the phone for Study, "
                "or taking a 5-minute pause?"
            ),
        )
        return _make_mock_behavior(
            behavior_id=f"beh_mock_checkin_phone_{variant:02d}",
            name="checkin_gentle_phone",
            trigger_type=trigger_type,
            condition="awareness_phone",
            mood_tag="curious",
            dialogue=dialogues[variant],
            keyframes=[
                _kf("curious", -8, "#38BDF8", "chirp", 500),
                _kf("happy", 0, "#60A5FA", "none", 500),
            ],
        )

    if signal == "site_check":
        dialogues = (
            (
                f"{greeting_prefix}I see you're on {host_label}. "
                "Is this for studying, or a little break?"
            ),
            (
                f"{greeting_prefix}Hanging out on {host_label} for a bit{study_note}—"
                "is this a study video, or break time?"
            ),
            (
                f"{greeting_prefix}Quick friendly check from Focus: still studying on "
                f"{host_label}, or taking a short rest?"
            ),
        )
        return _make_mock_behavior(
            behavior_id=f"beh_mock_checkin_site_{variant:02d}",
            name="checkin_gentle_site",
            trigger_type=trigger_type,
            condition="awareness_site_check",
            mood_tag="curious",
            dialogue=dialogues[variant],
            keyframes=[
                _kf("curious", -8, "#38BDF8", "chirp", 500),
                _kf("happy", 0, "#60A5FA", "none", 500),
            ],
        )

    if signal == "tab_left":
        dialogues = (
            f"{greeting_prefix}Looks like you stepped away from this tab, all good?",
            (
                f"{greeting_prefix}Checking in quietly{study_note}—looking something up "
                "in another tab, or taking a mini break?"
            ),
            (
                f"{greeting_prefix}Just waving from your Focus tab—"
                "are we studying elsewhere or resting for a moment?"
            ),
        )
        return _make_mock_behavior(
            behavior_id=f"beh_mock_checkin_tab_left_{variant:02d}",
            name="checkin_gentle_tab_left",
            trigger_type=trigger_type,
            condition="awareness_tab_left",
            mood_tag="curious",
            dialogue=dialogues[variant],
            keyframes=[
                _kf("curious", -6, "#38BDF8", "chime", 500),
                _kf("happy", 0, "#34D399", "none", 500),
            ],
        )

    if signal in {"away", "head_turned"}:
        dialogues = (
            f"{greeting_prefix}Everything okay? Take your time, I'll be here.",
            (
                f"{greeting_prefix}Checking in gently{study_note}—still working nearby, "
                "or stepping away for a bit?"
            ),
            (
                f"{greeting_prefix}No hurry at all—whenever you're ready, we can pick "
                "right back up in Study or Focus."
            ),
        )
        return _make_mock_behavior(
            behavior_id=f"beh_mock_checkin_{signal}_{variant:02d}",
            name=f"checkin_gentle_{signal}",
            trigger_type=trigger_type,
            condition=f"awareness_{signal}",
            mood_tag="calm",
            dialogue=dialogues[variant],
            keyframes=[
                _kf("curious", -5, "#60A5FA", "chime", 500),
                _kf("neutral", 0, "#34D399", "none", 500),
            ],
        )

    if signal == "welcome_back":
        dialogues = (
            f"{greeting_prefix}Welcome back! Ready to jump in?",
            (
                f"{greeting_prefix}Good to see you back{study_note}! Want to pick up in "
                "Focus or review in Study?"
            ),
            f"{greeting_prefix}Welcome back to your desk—ready when you are, no pressure!",
        )
        return _make_mock_behavior(
            behavior_id=f"beh_mock_checkin_welcome_{variant:02d}",
            name="checkin_welcome_back",
            trigger_type=trigger_type,
            condition="awareness_welcome_back",
            mood_tag="encouraging",
            dialogue=dialogues[variant],
            keyframes=[
                _kf("happy", -6, "#34D399", "chirp", 450),
                _kf("curious", 4, "#38BDF8", "none", 500),
            ],
        )

    if signal == "drift_escalate":
        # drift_count 1 is the first escalation: encouragement, then a game,
        # then a lighter topic or rest.
        step = (drift_count - 1) % 3 if drift_count > 0 else variant
        if step == 0:
            dialogue = (
                f"{greeting_prefix}You've already done a lot today{study_note}! "
                "Want to ease back in together, or take a short breather?"
            )
        elif step == 1:
            dialogue = (
                f"{greeting_prefix}Brain feeling a bit scattered? A quick 2-minute round in Games "
                "might help reset!"
            )
        else:
            dialogue = (
                f"{greeting_prefix}Totally okay to switch gears—want a lighter topic in Study, "
                "or should we call it a real rest for now?"
            )
        return _make_mock_behavior(
            behavior_id=f"beh_mock_checkin_drift_{step:02d}",
            name="checkin_drift_escalate",
            trigger_type=trigger_type,
            condition="awareness_drift_escalate",
            mood_tag="encouraging",
            dialogue=dialogue,
            keyframes=[
                _kf("happy", -5, "#34D399", "chime", 550),
                _kf("curious", 4, "#A78BFA", "none", 500),
            ],
        )

    if signal == "distress_care":
        dialogues = (
            (
                f"{greeting_prefix}I'm really sorry things feel heavy right now. "
                "Please take real care—talking with a trusted adult or friend can help."
            ),
            (
                f"{greeting_prefix}Your wellbeing matters way more than any study timer. "
                "Step away, breathe, and consider reaching out to someone you trust."
            ),
            (
                f"{greeting_prefix}I'm right here with you, and it's completely okay to pause "
                "everything and talk with a trusted adult or counselor."
            ),
        )
        return _make_mock_behavior(
            behavior_id=f"beh_mock_checkin_distress_{variant:02d}",
            name="checkin_distress_care",
            trigger_type=trigger_type,
            condition="awareness_distress_care",
            mood_tag="calm",
            dialogue=dialogues[variant],
            keyframes=[
                _kf("happy", -4, "#60A5FA", "chime", 600),
                _kf("neutral", 0, "#34D399", "none", 600),
            ],
        )

    return _make_mock_behavior(
        behavior_id=f"beh_mock_checkin_general_{variant:02d}",
        name="checkin_gentle_general",
        trigger_type=trigger_type,
        condition=f"awareness_{signal}",
        mood_tag="calm",
        dialogue=(
            f"{greeting_prefix}Checking in gently{study_note}—everything feeling okay right now?"
        ),
        keyframes=[
            _kf("curious", -5, "#60A5FA", "chime", 500),
            _kf("happy", 0, "#34D399", "none", 500),
        ],
    )


def _default_mock_quiz_generate(context: dict[str, Any]) -> dict[str, Any]:
    """Build deterministic offline quiz payload for Quick Quiz Dash."""
    topic = normalize_quiz_topic(context.get("topic"))
    count = clamp_quiz_count(context.get("count", 8))
    difficulty = normalize_quiz_difficulty(context.get("difficulty"))
    return {
        "topic": topic,
        "source": "mock",
        "questions": build_offline_quiz_questions(topic, count, difficulty),
    }


def _default_mock_behavior(context: dict[str, Any]) -> dict[str, Any]:
    """Generate a deterministic, memory- and feedback-aware BehaviorJSON dict."""
    intent = str(context.get("intent", "")).strip()
    trigger_type = str(context.get("trigger_type", "user_chat"))
    study_mode = str(context.get("study_mode", "")).strip().lower()
    personality = context.get("personality", {})
    mood = str(personality.get("mood", "curious")) if isinstance(personality, dict) else "curious"
    memories = context.get("memories", [])
    tester_feedback = context.get("tester_feedback")
    store_event = context.get("store_event")
    streak_event = context.get("streak_event")
    focus_checkin_event = context.get("focus_checkin_event")
    store_context = context.get("store_context")
    streak_context = context.get("streak_context")

    student_name = ""
    subject = ""
    weak_topic = ""
    exam_goal = ""
    grade_or_level = ""
    explanation_style = ""
    game_note = ""
    if isinstance(memories, list):
        for item in memories:
            if not isinstance(item, dict):
                continue
            category = str(item.get("category", "")).lower()
            key = str(item.get("key", "")).lower()
            val = str(item.get("value", "")).strip()
            if not val:
                continue
            if key == "name" and not student_name:
                student_name = val
            elif key in {"grade", "level"} and not grade_or_level:
                grade_or_level = val
            elif key == "explanation_style" and not explanation_style:
                explanation_style = val
            elif key == "weak_topic" and not weak_topic:
                weak_topic = val
            elif category == "subject" and not subject:
                subject = val
            elif category == "goal" and not exam_goal:
                exam_goal = val
            elif category == "game_result" and not game_note:
                game_note = val

    greeting_prefix = f"Hey {student_name}! " if student_name else ""
    topic_label = weak_topic or subject

    if trigger_type == "surprise_me":
        return _pick_rotating_surprise(context, greeting_prefix, topic_label)

    if tester_feedback:
        dialogue = f"{greeting_prefix}Adjusted that animation so it's smooth and eye-safe for you!"
        return {
            "behavior_id": "beh_mock_repaired_01",
            "name": "repaired_safe_reaction",
            "version": "1.0",
            "trigger": {"type": trigger_type, "condition": "tester_retry_repair"},
            "mood_tag": mood,
            "dialogue": dialogue,
            "keyframes": [
                {
                    "eyes": "curious",
                    "tilt_deg": -10,
                    "color": "#38BDF8",
                    "sound": "chime",
                    "duration_ms": 450,
                },
                {
                    "eyes": "happy",
                    "tilt_deg": 10,
                    "color": "#34D399",
                    "sound": "none",
                    "duration_ms": 550,
                },
            ],
        }

    if isinstance(store_event, dict) and store_event:
        return _mock_store_reaction(
            store_event,
            greeting_prefix=greeting_prefix,
            trigger_type=trigger_type,
        )

    if isinstance(streak_event, dict) and streak_event:
        return _mock_streak_reaction(
            streak_event,
            greeting_prefix=greeting_prefix,
            trigger_type=trigger_type,
        )

    if isinstance(focus_checkin_event, dict) and focus_checkin_event:
        return _mock_focus_checkin_reaction(
            focus_checkin_event,
            greeting_prefix=greeting_prefix,
            trigger_type=trigger_type,
            mood=mood,
        )

    ambient_hint = _format_ambient_reward_hint(store_context, streak_context)

    if trigger_type == "proactive_memory":
        if student_name or subject or weak_topic or exam_goal or game_note or ambient_hint:
            parts: list[str] = [f"Welcome back, {student_name or 'friend'}!"]
            if game_note:
                parts.append(f"Last Simon Says: {game_note}—want a rematch?")
            if weak_topic:
                parts.append(f"Want a quick 60-second recall quiz on {weak_topic} to lock it in?")
            if subject and subject.lower() != weak_topic.lower():
                quiz_tail = "" if weak_topic else " Ready for a quick 60-second recall quiz?"
                parts.append(f"Ready to continue {subject}?{quiz_tail}")
            elif exam_goal and not weak_topic and not subject:
                parts.append(f"Your {exam_goal} is coming up—want a 60-second recall quiz?")
            elif exam_goal:
                parts.append(f"(Keeping your {exam_goal} in mind!)")
            if ambient_hint:
                parts.append(f"Plus: {ambient_hint}!")
            dialogue = " ".join(parts)
        else:
            dialogue = "Hi there! I'm REBOT, your study buddy—what are we tackling today?"
        return {
            "behavior_id": "beh_mock_proactive_01",
            "name": "proactive_greeting",
            "version": "1.0",
            "trigger": {"type": "proactive_memory", "condition": "session_start"},
            "mood_tag": mood,
            "dialogue": dialogue,
            "keyframes": [
                {
                    "eyes": "curious",
                    "tilt_deg": -8,
                    "color": "#38BDF8",
                    "sound": "chirp",
                    "duration_ms": 450,
                },
                {
                    "eyes": "happy",
                    "tilt_deg": 6,
                    "color": "#34D399",
                    "sound": "none",
                    "duration_ms": 550,
                },
            ],
        }

    compact_hint = _format_ambient_reward_hint(store_context, streak_context, compact=True)
    hint_suffix = f" ({compact_hint})" if compact_hint else ""

    # "Quiz me" (the Study card's button) gets a quiz question, in Study Mode
    # too (see below); other study messages that mention a quiz stay Socratic.
    asks_for_quiz = "quiz me" in intent.lower()
    if study_mode == "socratic" and trigger_type == "user_chat" and not asks_for_quiz:
        focus_topic = topic_label or "this concept"
        level_note = f" (keeping it {grade_or_level}-friendly)" if grade_or_level else ""
        style_note = f" using {explanation_style}" if explanation_style else ""
        dialogue = (
            f"{greeting_prefix}Let's unpack {focus_topic} step by step"
            f"{level_note}{style_note}{hint_suffix}:\n"
            "1. Start with the core intuition—what is the main input and what changes?\n"
            "2. Trace one tiny concrete example before memorizing any formula.\n"
            "3. Spot the boundary case so nothing catches you off guard.\n"
            "Want to try a 1-line practice check-in before moving on?"
        )
        return {
            "behavior_id": "beh_mock_socratic_01",
            "name": "socratic_study_tutor",
            "version": "1.0",
            "trigger": {"type": trigger_type, "condition": "study_mode:socratic"},
            "mood_tag": "encouraging",
            "dialogue": dialogue,
            "keyframes": [
                {
                    "eyes": "thinking",
                    "tilt_deg": -6,
                    "color": "#38BDF8",
                    "sound": "chime",
                    "duration_ms": 500,
                },
                {
                    "eyes": "curious",
                    "tilt_deg": 6,
                    "color": "#A78BFA",
                    "sound": "none",
                    "duration_ms": 600,
                },
                {
                    "eyes": "happy",
                    "tilt_deg": 0,
                    "color": "#34D399",
                    "sound": "boop",
                    "duration_ms": 500,
                },
            ],
        }

    lowered = intent.lower()
    if any(word in lowered for word in ("hype", "pep talk", "motivat")):
        eyes = "excited"
        color = "#F97316"
        sound = "fanfare"
        topic_note = f" {topic_label} doesn't stand a chance." if topic_label else ""
        dialogue = (
            f"{greeting_prefix}You showed up, and that's the hardest part!{topic_note} "
            f"One focused sprint at a time—let's go!{hint_suffix}"
        )
    elif "quiz" in lowered:
        eyes = "thinking"
        color = "#8B5CF6"
        sound = "boop"
        on_topic = f" on {topic_label}" if topic_label else ""
        dialogue = (
            f"{greeting_prefix}Quiz time{on_topic}! Question 1: explain the key idea "
            f"in one sentence, as if to a friend. Take your time.{hint_suffix}"
        )
    elif any(word in lowered for word in ("tired", "sleepy", "exhausted", "stressed")):
        eyes = "happy"
        color = "#60A5FA"
        sound = "chime"
        dialogue = (
            f"{greeting_prefix}Take a quick breath—let's break this into one tiny "
            f"5-minute step.{hint_suffix}"
        )
    elif any(word in lowered for word in ("bored", "fun", "game", "joke")):
        eyes = "wink"
        color = "#F59E0B"
        sound = "chirp"
        dialogue = (
            f"{greeting_prefix}Sounds like brain-break time—want a quick riddle "
            f"or challenge?{hint_suffix}"
        )
    else:
        subject_note = f" on {subject}" if subject else ""
        eyes = "curious"
        color = "#38BDF8"
        sound = "boop"
        dialogue = (
            f"{greeting_prefix}I'm with you{subject_note}! Let's work through this "
            f"step by step.{hint_suffix}"
        )

    return {
        "behavior_id": "beh_mock_chat_01",
        "name": "supportive_study_reaction",
        "version": "1.0",
        "trigger": {"type": trigger_type, "condition": "user_intent"},
        "mood_tag": mood,
        "dialogue": dialogue,
        "keyframes": [
            {
                "eyes": eyes,
                "tilt_deg": -6,
                "color": color,
                "sound": sound,
                "duration_ms": 450,
            },
            {
                "eyes": "happy",
                "tilt_deg": 4,
                "color": "#34D399",
                "sound": "none",
                "duration_ms": 550,
            },
        ],
    }


def _default_mock_memory_extract(context: dict[str, Any]) -> dict[str, Any]:
    """Extract deterministic memory upserts from a turn during offline mock mode."""
    user_msg = str(context.get("user_msg", ""))
    upserts: list[dict[str, Any]] = []

    name_match = re.search(
        r"\b(?:[Ii]\s+am|[Ii]'m|[Mm]y\s+name\s+is)\s+([A-Z][a-zA-Z]{1,24})\b",
        user_msg,
    )
    if name_match:
        candidate_name = name_match.group(1)
        if candidate_name.lower() not in {
            "studying",
            "feeling",
            "tired",
            "bored",
            "happy",
            "stressed",
            "focused",
        }:
            upserts.append(
                {
                    "category": "profile",
                    "key": "name",
                    "value": candidate_name,
                    "confidence": 0.95,
                }
            )

    subject_match = re.search(
        r"\b(?:studying|learning|working on|revising)\s+([A-Za-z0-9 &+-]{2,40}?)"
        r"(?:\s+(?:tonight|today|now|for)\b|[.,!?]|$)",
        user_msg,
        re.IGNORECASE,
    )
    if subject_match:
        upserts.append(
            {
                "category": "subject",
                "key": "current_subject",
                "value": subject_match.group(1).strip(),
                "confidence": 0.9,
            }
        )

    pref_match = re.search(
        r"\b(?:i like|i love|i prefer)\s+([A-Za-z0-9 ,&-]{2,80}?)(?:[.,!?]|$)",
        user_msg,
        re.IGNORECASE,
    )
    if pref_match:
        upserts.append(
            {
                "category": "preference",
                "key": "user_preference",
                "value": pref_match.group(1).strip(),
                "confidence": 0.85,
            }
        )

    exam_match = re.search(
        r"\bexam\s+(?:is\s+)?(?:(?:on\s+)?(?:[A-Za-z]+\s+\d{1,2}|[A-Za-z]+)|tomorrow|next\s+\w+)\b",
        user_msg,
        re.IGNORECASE,
    )
    if exam_match:
        upserts.append(
            {
                "category": "goal",
                "key": "exam_date",
                "value": exam_match.group(0).strip(),
                "confidence": 0.85,
            }
        )

    _generic_weak = {
        "it",
        "this",
        "that",
        "them",
        "these",
        "those",
        "anything",
        "everything",
        "nothing",
    }
    for weak_match in re.finditer(
        r"\b(?:stuck\s+on|don't\s+get|do\s+not\s+get|confused\s+about|struggling\s+with|"
        r"keep\s+forgetting|trouble\s+with|hard\s+time\s+with)\s+([A-Za-z0-9 &+\-']{2,50}?)"
        r"(?:\s+(?:right\s+now|tonight|today|still|because|but|and\s+(?:i|still|don't|can't))\b|[.,!?]|$)",
        user_msg,
        re.IGNORECASE,
    ):
        weak_val = weak_match.group(1).strip()
        if weak_val.lower() not in _generic_weak:
            upserts.append(
                {
                    "category": "subject",
                    "key": "weak_topic",
                    "value": weak_val,
                    "confidence": 0.92,
                }
            )
            break

    return {"upserts": upserts}


class LLMClient:
    """Provider-agnostic structured JSON LLM client with offline mock & error fallback."""

    def __init__(
        self,
        config: LLMConfig | None = None,
        mock_responder: MockResponder | None = None,
    ) -> None:
        self.config = config or LLMConfig.from_env()
        self.mock_responder = mock_responder
        self.last_error: str | None = None
        self._task_local = threading.local()

    @property
    def is_mock(self) -> bool:
        """Return True when running in offline mock mode."""
        return self.config.provider == "mock"

    def generate_json(
        self,
        system_prompt: str,
        user_prompt: str,
        task: str = "author",
        context: dict[str, Any] | None = None,
        fallback_on_error: bool = True,
    ) -> dict[str, Any]:
        """Generate a JSON dictionary from the configured LLM or deterministic mock."""
        self.last_error = None
        ctx = context or {}

        if self.config.provider == "mock":
            return self._run_mock(task, system_prompt, user_prompt, ctx)

        try:
            self._task_local.task = task
            raw_text = self._call_provider(system_prompt, user_prompt)
            return extract_json_object(raw_text)
        except (
            urllib.error.HTTPError,
            urllib.error.URLError,
            TimeoutError,
            OSError,
            json.JSONDecodeError,
            ValueError,
            KeyError,
            IndexError,
            TypeError,
        ) as exc:
            self.last_error = f"{type(exc).__name__}: {exc}"
            logger.warning(
                "LLM call failed (%s); using safe fallback (%s).",
                self.config.provider,
                self.last_error,
            )
            if not fallback_on_error:
                raise
            if task == "memory_extract":
                return {"upserts": []}
            if task == "quiz_generate":
                return _default_mock_quiz_generate(ctx)
            return SAFE_FALLBACK_BEHAVIOR.model_dump(mode="json")
        finally:
            self._task_local.task = "author"

    def _run_mock(
        self,
        task: str,
        system_prompt: str,
        user_prompt: str,
        context: dict[str, Any],
    ) -> dict[str, Any]:
        if self.mock_responder is not None:
            return self.mock_responder(task, system_prompt, user_prompt, context)
        if task == "memory_extract":
            return _default_mock_memory_extract(context)
        if task == "quiz_generate":
            return _default_mock_quiz_generate(context)
        return _default_mock_behavior(context)

    def _call_provider(self, system_prompt: str, user_prompt: str) -> str:
        provider = self.config.provider
        if provider == "google":
            return self._call_google(system_prompt, user_prompt)
        if provider == "openai":
            return self._call_openai(system_prompt, user_prompt)
        if provider == "anthropic":
            return self._call_anthropic(system_prompt, user_prompt)
        raise ValueError(f"Unsupported provider: {provider}")

    def _post_json(
        self,
        url: str,
        payload: dict[str, Any],
        headers: dict[str, str],
    ) -> dict[str, Any]:
        body = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(url, data=body, headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=self.config.timeout_sec) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def _call_google(self, system_prompt: str, user_prompt: str) -> str:
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"{self.config.model}:generateContent"
        )
        payload = {
            "system_instruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
            "generationConfig": {"responseMimeType": "application/json"},
        }
        headers = {
            "Content-Type": "application/json",
            "x-goog-api-key": self.config.api_key,
        }
        data = self._post_json(url, payload, headers)
        candidates = data.get("candidates", [])
        parts = candidates[0]["content"]["parts"]
        return str(parts[0]["text"])

    def _call_openai(self, system_prompt: str, user_prompt: str) -> str:
        url = "https://api.openai.com/v1/chat/completions"
        payload = {
            "model": self.config.model,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self.config.api_key}",
        }
        data = self._post_json(url, payload, headers)
        return str(data["choices"][0]["message"]["content"])

    def _call_anthropic(self, system_prompt: str, user_prompt: str) -> str:
        url = "https://api.anthropic.com/v1/messages"
        active_task = getattr(self._task_local, "task", "author")
        max_tokens = 2400 if active_task == "quiz_generate" else 1024
        payload = {
            "model": self.config.model,
            "max_tokens": max_tokens,
            "system": system_prompt,
            "messages": [{"role": "user", "content": user_prompt}],
        }
        headers = {
            "Content-Type": "application/json",
            "x-api-key": self.config.api_key,
            "anthropic-version": "2023-06-01",
        }
        data = self._post_json(url, payload, headers)
        return str(data["content"][0]["text"])
