"""Memory Agent for selecting relevant context and extracting new user facts."""

from __future__ import annotations

import json
import math
import re
from pathlib import Path

from agents.src.llm_client import LLMClient
from agents.src.schemas import MemoryFact

PROMPTS_DIR = Path(__file__).resolve().parents[1] / "prompts"
VALID_CATEGORIES = {
    "profile",
    "subject",
    "preference",
    "game_result",
    "focus_stat",
    "goal",
}
CATEGORY_ALIAS = {
    "name": "profile",
    "exam_date": "goal",
    "study_streak": "focus_stat",
}


def load_memory_prompt() -> str:
    """Load the memory extraction system prompt template."""
    return (PROMPTS_DIR / "memory_extract.md").read_text(encoding="utf-8")


def _tokenize(text: str) -> set[str]:
    return {tok for tok in re.findall(r"[a-z0-9]+", text.lower()) if len(tok) > 1}


def select_relevant_memories(
    query: str,
    all_memories: list[MemoryFact],
    limit: int = 8,
) -> list[MemoryFact]:
    """Rank and return up to `limit` memories most relevant to `query`."""
    if limit <= 0 or not all_memories:
        return []

    query_tokens = _tokenize(query)
    wants_game = bool(query_tokens & {"game", "simon", "score", "rematch", "play", "bored"})
    wants_study = bool(
        query_tokens
        & {
            "study",
            "studying",
            "exam",
            "test",
            "quiz",
            "recall",
            "review",
            "practice",
            "focus",
            "learn",
            "stuck",
            "returning",
            "proactive",
            "greet",
            "remember",
            "memories",
        }
    )

    scored: list[tuple[float, int, MemoryFact]] = []
    for idx, fact in enumerate(all_memories):
        fact_tokens = _tokenize(f"{fact.category} {fact.key} {fact.value}")
        overlap = len(query_tokens & fact_tokens)

        score = float(overlap) * 3.0 + fact.confidence
        if fact.category == "profile" or fact.key == "name":
            score += 2.0
        if wants_game and fact.category == "game_result":
            score += 2.5
        if wants_study and fact.key.lower() == "weak_topic":
            score += 3.5
        if wants_study and fact.category == "goal":
            score += 2.5
        if wants_study and fact.category in {"subject", "focus_stat"}:
            score += 2.0
        if fact.updated_at:
            score += 0.25

        scored.append((score, -idx, fact))

    scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
    return [item[2] for item in scored[:limit]]


def _normalize_category(raw_category: str, key: str) -> str:
    cat = raw_category.strip().lower()
    if cat in VALID_CATEGORIES:
        return cat
    if cat in CATEGORY_ALIAS:
        return CATEGORY_ALIAS[cat]
    if key.lower() in CATEGORY_ALIAS:
        return CATEGORY_ALIAS[key.lower()]
    return "preference"


def extract_memories(
    user_msg: str,
    assistant_msg: str,
    existing_memories: list[MemoryFact],
    llm_client: LLMClient | None = None,
    session_id: str | None = None,
) -> list[MemoryFact]:
    """Extract new or updated MemoryFact upserts from a conversation turn."""
    if not user_msg.strip():
        return []

    client = llm_client or LLMClient()
    system_prompt = load_memory_prompt()
    existing_payload = [
        {"category": m.category, "key": m.key, "value": m.value} for m in existing_memories
    ]
    user_prompt = json.dumps(
        {
            "user_msg": user_msg,
            "assistant_msg": assistant_msg,
            "existing_memories": existing_payload,
        },
        ensure_ascii=False,
    )

    raw = client.generate_json(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        task="memory_extract",
        context={
            "user_msg": user_msg,
            "assistant_msg": assistant_msg,
            "existing_memories": existing_payload,
        },
    )

    raw_upserts = raw.get("upserts", [])
    if not isinstance(raw_upserts, list):
        return []

    existing_by_key = {(m.category, m.key.lower()): m.value.strip() for m in existing_memories}
    upserts: list[MemoryFact] = []
    seen_keys: set[tuple[str, str]] = set()

    for item in raw_upserts:
        if not isinstance(item, dict):
            continue
        raw_key = item.get("key")
        raw_value = item.get("value")
        if not isinstance(raw_key, str) or isinstance(raw_value, bool):
            continue
        if not isinstance(raw_value, str | int | float):
            continue
        key = raw_key.strip()
        value = str(raw_value).strip()
        if not key or not value:
            continue

        category = _normalize_category(str(item.get("category", "")), key)
        dedupe_key = (category, key.lower())
        if dedupe_key in seen_keys:
            continue
        if existing_by_key.get(dedupe_key) == value:
            continue

        try:
            confidence = float(item.get("confidence", 0.9))
        except (TypeError, ValueError):
            confidence = 0.9
        if not math.isfinite(confidence):
            confidence = 0.9
        confidence = max(0.0, min(1.0, confidence))

        upserts.append(
            MemoryFact(
                session_id=session_id,
                category=category,
                key=key,
                value=value,
                confidence=confidence,
            )
        )
        seen_keys.add(dedupe_key)

    return upserts


class MemoryAgent:
    """Stateless Memory Agent wrapper for selecting and extracting user facts."""

    def __init__(self, llm_client: LLMClient | None = None) -> None:
        self.llm_client = llm_client or LLMClient()

    def select_relevant(
        self,
        query: str,
        all_memories: list[MemoryFact],
        limit: int = 8,
    ) -> list[MemoryFact]:
        """Select up to `limit` relevant memories for a query."""
        return select_relevant_memories(query=query, all_memories=all_memories, limit=limit)

    def extract(
        self,
        user_msg: str,
        assistant_msg: str,
        existing_memories: list[MemoryFact],
        session_id: str | None = None,
    ) -> list[MemoryFact]:
        """Extract memory upserts from a conversation turn."""
        return extract_memories(
            user_msg=user_msg,
            assistant_msg=assistant_msg,
            existing_memories=existing_memories,
            llm_client=self.llm_client,
            session_id=session_id,
        )
