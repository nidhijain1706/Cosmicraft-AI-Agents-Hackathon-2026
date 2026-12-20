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

from agents.src.schemas import SAFE_FALLBACK_BEHAVIOR

logger = logging.getLogger(__name__)

SUPPORTED_PROVIDERS = {"google", "openai", "anthropic", "mock"}
DEFAULT_MODELS = {
    "google": "gemini-2.5-flash",
    "openai": "gpt-4o-mini",
    "anthropic": "claude-haiku-5-5",
    "mock": "mock-reva-v1",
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


def _default_mock_behavior(context: dict[str, Any]) -> dict[str, Any]:
    """Generate a deterministic, memory- and feedback-aware BehaviorJSON dict."""
    intent = str(context.get("intent", "")).strip()
    trigger_type = str(context.get("trigger_type", "user_chat"))
    study_mode = str(context.get("study_mode", "")).strip().lower()
    personality = context.get("personality", {})
    mood = str(personality.get("mood", "curious")) if isinstance(personality, dict) else "curious"
    memories = context.get("memories", [])
    tester_feedback = context.get("tester_feedback")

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

    if trigger_type == "proactive_memory":
        if student_name or subject or weak_topic or exam_goal or game_note:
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
            dialogue = " ".join(parts)
        else:
            dialogue = "Hi there! I'm REVA, your study buddy—what are we tackling today?"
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

    if study_mode == "socratic" and trigger_type == "user_chat":
        focus_topic = topic_label or "this concept"
        level_note = f" (keeping it {grade_or_level}-friendly)" if grade_or_level else ""
        style_note = f" using {explanation_style}" if explanation_style else ""
        dialogue = (
            f"{greeting_prefix}Let's unpack {focus_topic} step by step{level_note}{style_note}:\n"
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
    if any(word in lowered for word in ("tired", "sleepy", "exhausted", "stressed")):
        eyes = "happy"
        color = "#60A5FA"
        sound = "chime"
        dialogue = (
            f"{greeting_prefix}Take a quick breath—let's break this into one tiny 5-minute step."
        )
    elif any(word in lowered for word in ("bored", "fun", "game", "joke")):
        eyes = "wink"
        color = "#F59E0B"
        sound = "chirp"
        dialogue = (
            f"{greeting_prefix}Sounds like brain-break time—want a quick riddle or challenge?"
        )
    else:
        subject_note = f" on {subject}" if subject else ""
        eyes = "curious"
        color = "#38BDF8"
        sound = "boop"
        dialogue = (
            f"{greeting_prefix}I'm with you{subject_note}! Let's work through this step by step."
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
            return SAFE_FALLBACK_BEHAVIOR.model_dump(mode="json")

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
        payload = {
            "model": self.config.model,
            "max_tokens": 1024,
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
