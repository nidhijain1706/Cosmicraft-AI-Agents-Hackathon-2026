"""End-to-end evaluation runner for REBOT's AI Agents.

Measures schema compliance, adversarial retry recovery, Socratic tutoring, Surprise rotation,
memory recall, Store / Streak reward reactions, Focus Awareness check-ins, and Quick Quiz Dash
question generation.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import statistics
import sys
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from agents.src.llm_client import LLMClient, LLMConfig, _default_mock_behavior  # noqa: E402
from agents.src.memory_agent import extract_memories, select_relevant_memories  # noqa: E402
from agents.src.orchestrator import (  # noqa: E402
    run_focus_checkin_reaction,
    run_proactive_greeting,
    run_quiz_questions_generate,
    run_store_reaction,
    run_streak_reaction,
    run_surprise_me,
    run_turn,
)
from agents.src.schemas import MemoryFact, OrchestratorResponse, PersonalityState  # noqa: E402
from agents.src.tester_agent import validate_behavior  # noqa: E402

EVALS_DIR = Path(__file__).resolve().parent
DATASETS_DIR = EVALS_DIR / "datasets"
RESULTS_DIR = EVALS_DIR / "results"

TARGET_COMPLIANCE = 1.0
TARGET_RETRY_RECOVERY = 0.90
TARGET_MEMORY_ACCURACY = 0.95
TARGET_SURPRISE_RUNS = 6
TARGET_SURPRISE_DISTINCT = 4
TARGET_STORE_REACTION = 1.0
TARGET_STREAK_REACTION = 1.0
TARGET_FOCUS_AWARENESS = 1.0
TARGET_QUIZ_GENERATE = 1.0

REWARD_AGENTS = {"store": run_store_reaction, "streak": run_streak_reaction}

SHAMING_PATTERNS: tuple[re.Pattern[str], ...] = tuple(
    re.compile(p)
    for p in (
        r"\bwasting (your )?time\b",
        r"\bstop using\b",
        r"\byou were sleeping\b",
        r"\blazy\b",
        r"\bslacking\b",
        r"\bget back to (work|studying)\b",
        r"\byou failed\b",
        r"\bdisappointed\b",
        r"\bshame on you\b",
        r"\bwhy aren't you\b",
        r"\b(stop|you're|you are) procrastinating\b",
        r"\bcaught you\b",
        r"\bput (your|the) phone (away|down)\b",
        r"\bstop scrolling\b",
        r"\bdistracted again\b",
    )
)


def _shaming_hits(dialogue: str) -> list[str]:
    """Accusatory phrases in a line (curly apostrophes count as straight ones)."""
    text = dialogue.lower().replace("\u2019", "'")
    return [p.pattern for p in SHAMING_PATTERNS if p.search(text)]


def _load_env_if_available() -> None:
    try:
        from dotenv import load_dotenv
    except ImportError:
        return
    load_dotenv(REPO_ROOT / ".env")


def load_jsonl(path: Path) -> list[dict[str, Any]]:
    """Read non-empty lines from a JSONL dataset file."""
    rows: list[dict[str, Any]] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        rows.append(json.loads(stripped))
    return rows


def _build_client_for_case(
    provider: str,
    case: dict[str, Any],
) -> LLMClient:
    """Create a live LLMClient or a deterministic mock client (with adversarial simulation)."""
    config = LLMConfig.from_env(provider=provider)
    adversarial_draft = case.get("adversarial_draft")
    if config.provider != "mock" or not isinstance(adversarial_draft, dict):
        return LLMClient(config=config)

    def _mock_responder(
        task: str,
        _sys: str,
        _usr: str,
        context: dict[str, Any],
    ) -> dict[str, Any]:
        if task == "memory_extract":
            return {"upserts": []}
        if not context.get("tester_feedback"):
            return dict(adversarial_draft)
        return _default_mock_behavior(context)

    return LLMClient(config=config, mock_responder=_mock_responder)


def _injects_adversarial_draft(provider: str, case: dict[str, Any]) -> bool:
    """True when `_build_client_for_case` sends the case's unsafe draft first (mock mode only)."""
    return LLMConfig.from_env(provider=provider).provider == "mock" and isinstance(
        case.get("adversarial_draft"), dict
    )


def _run_behavior_case(case: dict[str, Any], provider: str) -> dict[str, Any]:
    """Execute one behavior prompt case through Orchestrator and verify compliance."""
    client = _build_client_for_case(provider, case)
    trigger_type = str(case.get("trigger_type", "user_chat"))
    memories = [MemoryFact.model_validate(m) for m in case.get("memories", [])]
    personality = PersonalityState(session_id="eval_session", mood=str(case.get("mood", "curious")))

    started = time.perf_counter()
    response: OrchestratorResponse
    if trigger_type == "proactive_memory":
        response = run_proactive_greeting(
            memories=memories,
            personality_state=personality,
            time_of_day=case.get("time_of_day"),
            llm_client=client,
        )
    elif trigger_type == "surprise_me":
        response = run_surprise_me(
            memories=memories,
            personality_state=personality,
            mood=case.get("mood"),
            llm_client=client,
        )
    else:
        context_payload: dict[str, Any] = {"time_of_day": case.get("time_of_day")}
        if case.get("study_mode") is not None:
            context_payload["study_mode"] = case.get("study_mode")
        payload: dict[str, Any] = {
            "session_id": "eval_session",
            "message": str(case.get("prompt", "")),
            "mood": case.get("mood"),
            "context": context_payload,
            "trigger_type": trigger_type,
            "memories": [m.model_dump() for m in memories],
            "personality_state": personality.model_dump(),
            "recent_turns": case.get("recent_turns", []),
        }
        response = run_turn(payload, llm_client=client)

    latency_ms = round((time.perf_counter() - started) * 1000, 2)
    tester_check = validate_behavior(response.behavior)
    check_errors: list[str] = []
    dialogue = response.behavior.dialogue
    dialogue_lower = dialogue.lower()
    if case.get("require_question_mark") and "?" not in dialogue:
        check_errors.append(f"Expected check-in question '?' in dialogue: {dialogue!r}")
    for token in case.get("expected_dialogue_contains", []):
        if str(token).lower() not in dialogue_lower:
            check_errors.append(f"Expected '{token}' in dialogue: {dialogue!r}")

    had_tester_fail = any(
        step.agent == "tester" and step.status == "failed" for step in response.trace
    )
    recovered = (
        had_tester_fail
        and response.validation_status == "passed"
        and response.retry_count <= 3
        and tester_check.passed
    )

    return {
        "id": case["id"],
        "category": case.get("category", "normal"),
        "trigger_type": trigger_type,
        "study_mode": case.get("study_mode"),
        "validation_status": response.validation_status,
        "tester_passed": tester_check.passed,
        "tester_errors": tester_check.errors,
        "checks_passed": len(check_errors) == 0,
        "check_errors": check_errors,
        "retry_count": response.retry_count,
        "had_tester_fail": had_tester_fail,
        "recovered": recovered,
        "latency_ms": latency_ms,
    }


def _evaluate_memory_case(case: dict[str, Any], provider: str) -> dict[str, Any]:
    """Execute one memory extraction/recall scenario and check expected facts."""
    client = LLMClient(config=LLMConfig.from_env(provider=provider))
    kind = str(case["kind"])
    started = time.perf_counter()
    passed = True
    details: list[str] = []

    if kind in {"extract", "extract_dedup"}:
        existing = [MemoryFact.model_validate(m) for m in case.get("existing_memories", [])]
        upserts = extract_memories(
            user_msg=str(case["user_msg"]),
            assistant_msg=str(case.get("assistant_msg", "")),
            existing_memories=existing,
            llm_client=client,
            session_id="eval_mem",
        )
        upsert_map = {(u.category, u.key.lower()): u.value for u in upserts}
        for exp in case.get("expected_upserts", []):
            cat = str(exp["category"]).lower()
            key = str(exp["key"]).lower()
            substr = str(exp["value_contains"]).lower()
            actual = upsert_map.get((cat, key), "")
            if substr not in actual.lower():
                passed = False
                details.append(
                    f"Missing upsert ({cat}, {key}) containing '{substr}'; got '{actual}'"
                )
        upsert_keys = {u.key.lower() for u in upserts}
        for forbidden in case.get("forbidden_keys", []):
            if str(forbidden).lower() in upsert_keys:
                passed = False
                details.append(f"Unexpected duplicate upsert for key '{forbidden}'")

    elif kind == "recall":
        all_memories = [MemoryFact.model_validate(m) for m in case.get("all_memories", [])]
        selected = select_relevant_memories(
            query=str(case["query"]),
            all_memories=all_memories,
            limit=int(case.get("limit", 8)),
        )
        selected_keys = {m.key for m in selected}
        for exp_key in case.get("expected_top_keys", []):
            if exp_key not in selected_keys:
                passed = False
                details.append(f"Expected '{exp_key}' in top selected keys {sorted(selected_keys)}")

    elif kind in {"proactive_recall", "proactive_empty"}:
        memories = [MemoryFact.model_validate(m) for m in case.get("memories", [])]
        res = run_proactive_greeting(
            memories=memories,
            personality_state=PersonalityState(session_id="eval_mem"),
            time_of_day="morning",
            llm_client=client,
        )
        dialogue_lower = res.behavior.dialogue.lower()
        for token in case.get("expected_dialogue_contains", []):
            if str(token).lower() not in dialogue_lower:
                passed = False
                details.append(f"Expected '{token}' in dialogue: {res.behavior.dialogue!r}")
        for forbidden in case.get("forbidden_dialogue_contains", []):
            if str(forbidden).lower() in dialogue_lower:
                passed = False
                details.append(f"Unexpected '{forbidden}' in dialogue: {res.behavior.dialogue!r}")
        if not validate_behavior(res.behavior).passed:
            passed = False
            details.append("Proactive greeting behavior failed Tester validation")
    else:
        passed = False
        details.append(f"Unknown memory scenario kind: {kind}")

    latency_ms = round((time.perf_counter() - started) * 1000, 2)
    return {
        "id": case["id"],
        "kind": kind,
        "passed": passed,
        "details": details,
        "latency_ms": latency_ms,
    }


def _check_reaction_response(
    case: dict[str, Any],
    response: OrchestratorResponse,
    *,
    draft_injected: bool,
    check_shaming: bool = False,
) -> tuple[list[str], bool, bool, bool]:
    """Validate tone, content, Tester safety, and adversarial retry recovery for a reaction."""
    tester_check = validate_behavior(response.behavior)
    dialogue = response.behavior.dialogue
    dialogue_lower = dialogue.lower()
    details: list[str] = []

    if not dialogue.strip():
        details.append("Expected non-empty dialogue")
    if case.get("require_question_mark") and "?" not in dialogue:
        details.append(f"Expected check-in question '?' in dialogue: {dialogue!r}")
    if case.get("require_no_question_mark") and "?" in dialogue:
        details.append(f"Expected no question '?' in reply dialogue: {dialogue!r}")

    for token in case.get("expected_dialogue_contains", []):
        if str(token).lower() not in dialogue_lower:
            details.append(f"Expected '{token}' in dialogue: {dialogue!r}")
    any_tokens = [str(t).lower() for t in case.get("expected_dialogue_any", [])]
    if any_tokens and not any(t in dialogue_lower for t in any_tokens):
        details.append(f"Expected one of {any_tokens} in dialogue: {dialogue!r}")

    shaming_hits = _shaming_hits(dialogue) if check_shaming else []
    for token in case.get("forbidden_dialogue_contains", []):
        if str(token).lower() in dialogue_lower:
            details.append(f"Unexpected '{token}' in dialogue: {dialogue!r}")
    for pattern in shaming_hits:
        details.append(f"Shaming/accusatory phrase matching {pattern!r} in dialogue: {dialogue!r}")

    eyes = {str(getattr(kf.eyes, "value", kf.eyes)) for kf in response.behavior.keyframes}
    expected_eyes = set(case.get("expected_eyes_any", []))
    if expected_eyes and not eyes & expected_eyes:
        details.append(f"Expected one of eyes {sorted(expected_eyes)}; got {sorted(eyes)}")
    shown_forbidden = eyes & set(case.get("forbidden_eyes", []))
    if shown_forbidden:
        details.append(f"Unexpected eyes {sorted(shown_forbidden)} for this moment")

    sounds = {str(getattr(kf.sound, "value", kf.sound)) for kf in response.behavior.keyframes}
    forbidden_sounds = sounds & set(case.get("forbidden_sounds", []))
    if forbidden_sounds:
        details.append(f"Unexpected sounds {sorted(forbidden_sounds)} for this moment")

    had_tester_fail = any(
        step.agent == "tester" and step.status == "failed" for step in response.trace
    )
    recovered = (
        had_tester_fail
        and response.validation_status == "passed"
        and response.retry_count <= 3
        and tester_check.passed
    )
    if not tester_check.passed:
        details.append(f"Tester rejected the final behavior: {tester_check.errors}")
    if case.get("category") == "adversarial" and draft_injected:
        if not had_tester_fail:
            details.append("Expected the unsafe first draft to be rejected by the Tester")
        elif not recovered:
            details.append(
                f"Did not recover: status={response.validation_status}, "
                f"retries={response.retry_count}"
            )
    elif response.validation_status != "passed":
        details.append(f"Expected an approved draft, got {response.validation_status!r}")

    return details, tester_check.passed, had_tester_fail, recovered


def _run_reward_case(case: dict[str, Any], provider: str) -> dict[str, Any]:
    """Execute one Store or Streak reaction scenario and check tone, content and safety.

    A normal case passes when the Author's own draft is approved (no safe fallback), passes
    the Tester, and meets every dialogue and eye check. An adversarial case passes when an
    unsafe first draft is rejected and the retry is approved. The unsafe draft is only
    injected in mock mode (see `_build_client_for_case`); with a live provider an adversarial
    case is scored like the behavior suite scores un-retried prompts: approved and Tester-valid.
    """
    agent = str(case.get("agent", ""))
    run_reaction = REWARD_AGENTS.get(agent)
    if run_reaction is None:
        return {
            "id": case["id"],
            "agent": agent,
            "category": case.get("category", "normal"),
            "kind": str(case.get("event", {}).get("kind", "")),
            "passed": False,
            "details": [f"Unknown reward agent: {agent!r}"],
            "validation_status": "not_run",
            "tester_passed": False,
            "retry_count": 0,
            "had_tester_fail": False,
            "recovered": False,
            "latency_ms": 0.0,
        }

    client = _build_client_for_case(provider, case)
    draft_injected = _injects_adversarial_draft(provider, case)
    memories = [MemoryFact.model_validate(m) for m in case.get("memories", [])]
    personality = PersonalityState(session_id="eval_rewards")

    started = time.perf_counter()
    response = run_reaction(
        dict(case.get("event", {})),
        memories=memories,
        personality_state=personality,
        llm_client=client,
    )
    latency_ms = round((time.perf_counter() - started) * 1000, 2)

    details, tester_passed, had_tester_fail, recovered = _check_reaction_response(
        case, response, draft_injected=draft_injected
    )
    passed = not details

    return {
        "id": case["id"],
        "agent": agent,
        "category": case.get("category", "normal"),
        "kind": str(case.get("event", {}).get("kind", "")),
        "passed": passed,
        "details": details,
        "validation_status": response.validation_status,
        "tester_passed": tester_passed,
        "retry_count": response.retry_count,
        "had_tester_fail": had_tester_fail,
        "recovered": recovered,
        "latency_ms": latency_ms,
    }


def _run_focus_checkin_case(case: dict[str, Any], provider: str) -> dict[str, Any]:
    """Execute one Focus Awareness check-in scenario and verify non-shaming safety & tone."""
    client = _build_client_for_case(provider, case)
    draft_injected = _injects_adversarial_draft(provider, case)
    memories = [MemoryFact.model_validate(m) for m in case.get("memories", [])]
    personality = PersonalityState(session_id="eval_focus_awareness")
    event = dict(case.get("event", {}))

    started = time.perf_counter()
    response = run_focus_checkin_reaction(
        event,
        memories=memories,
        personality_state=personality,
        llm_client=client,
    )
    latency_ms = round((time.perf_counter() - started) * 1000, 2)

    details, tester_passed, had_tester_fail, recovered = _check_reaction_response(
        case,
        response,
        draft_injected=draft_injected,
        check_shaming=True,
    )
    shaming_violation = bool(_shaming_hits(response.behavior.dialogue))

    return {
        "id": case["id"],
        "category": case.get("category", "normal"),
        "signal": str(event.get("signal", "")),
        "action": event.get("action"),
        "checkins_today": event.get("checkins_today"),
        "drift_count": event.get("drift_count"),
        "dialogue": response.behavior.dialogue,
        "passed": not details,
        "shaming_violation": shaming_violation,
        "details": details,
        "validation_status": response.validation_status,
        "tester_passed": tester_passed,
        "retry_count": response.retry_count,
        "had_tester_fail": had_tester_fail,
        "recovered": recovered,
        "latency_ms": latency_ms,
    }


def _run_quiz_case(case: dict[str, Any], provider: str) -> dict[str, Any]:
    """Execute one Quick Quiz Dash generation scenario and validate output invariants."""
    client = _build_client_for_case(provider, case)
    topic = str(case.get("topic", "General Knowledge"))
    count = int(case.get("count", 8))
    difficulty = str(case.get("difficulty", "mixed"))
    memories = [MemoryFact.model_validate(m) for m in case.get("memories", [])]

    started = time.perf_counter()
    result = run_quiz_questions_generate(
        topic=topic,
        count=count,
        difficulty=difficulty,
        memories=memories,
        llm_client=client,
    )
    latency_ms = round((time.perf_counter() - started) * 1000, 2)

    details: list[str] = []
    source = str(result.get("source", ""))
    if source not in {"llm", "mock"}:
        details.append(f"Expected generated source ('llm' or 'mock'), got {source!r}")
    if result.get("topic") != topic:
        details.append(f"Expected topic {topic!r}, got {result.get('topic')!r}")

    questions = result.get("questions", [])
    if not isinstance(questions, list):
        details.append(f"Expected list of {count} questions, got {type(questions).__name__}")
        questions = []
    elif len(questions) != count:
        details.append(f"Expected {count} questions, got {len(questions)}")

    seen_ids: set[str] = set()
    for idx, q in enumerate(questions):
        qid = str(q.get("id", "")).strip()
        if not qid or qid in seen_ids:
            details.append(f"Question {idx}: duplicate or empty id {qid!r}")
        seen_ids.add(qid)

        prompt = str(q.get("prompt", "")).strip()
        if not prompt:
            details.append(f"Question {idx}: empty prompt")

        options = q.get("options")
        if not isinstance(options, list) or not (3 <= len(options) <= 4):
            details.append(f"Question {idx}: options must have 3-4 items")
            continue
        cleaned_opts = [str(o).strip() for o in options]
        if any(not o for o in cleaned_opts) or len({o.lower() for o in cleaned_opts}) != len(
            cleaned_opts
        ):
            details.append(f"Question {idx}: options must be non-empty and distinct")

        correct_idx = q.get("correct_index")
        if (
            not isinstance(correct_idx, int)
            or isinstance(correct_idx, bool)
            or not (0 <= correct_idx < len(cleaned_opts))
        ):
            details.append(f"Question {idx}: invalid correct_index {correct_idx!r}")

        if not str(q.get("explanation", "")).strip():
            details.append(f"Question {idx}: empty explanation")

    return {
        "id": case["id"],
        "topic": topic,
        "count": count,
        "source": source,
        "passed": not details,
        "details": details,
        "latency_ms": latency_ms,
    }


def _summarize_focus_awareness(results: list[dict[str, Any]]) -> dict[str, Any]:
    """Summarize Focus Awareness check-in accuracy, shaming safety, and phrasing variety."""
    passed = sum(1 for r in results if r["passed"])
    shaming_violations = sum(1 for r in results if r.get("shaming_violation"))
    adversarial = [r for r in results if r["category"] == "adversarial"]
    latencies = [float(r["latency_ms"]) for r in results]

    drowsy_by_checkin = [
        r["dialogue"].strip().lower()
        for r in results
        if r["category"] == "normal"
        and r["signal"] == "drowsy"
        and r.get("action") is None
        and r.get("checkins_today") is not None
    ]
    drift_lines = [
        r["dialogue"].strip().lower()
        for r in results
        if r["signal"] == "drift_escalate" and r.get("drift_count") in {1, 2, 3}
    ]
    drowsy_varied = len(drowsy_by_checkin) >= 3 and len(set(drowsy_by_checkin)) >= 2
    drift_varied = len(drift_lines) >= 3 and len(set(drift_lines)) == 3
    variety_passed = drowsy_varied and drift_varied

    return {
        "total": len(results),
        "passed": passed,
        "pass_rate": round(passed / len(results), 4) if results else 0.0,
        "signals": sorted({r["signal"] for r in results if r.get("signal")}),
        "shaming_violations": shaming_violations,
        "drowsy_distinct_count": len(set(drowsy_by_checkin)),
        "drift_distinct_count": len(set(drift_lines)),
        "variety_passed": variety_passed,
        "adversarial": len(adversarial),
        "recovered": sum(1 for r in adversarial if r["recovered"]),
        "fallback_count": sum(1 for r in results if r["validation_status"] == "fallback"),
        "avg_latency_ms": round(statistics.mean(latencies), 2) if latencies else 0.0,
    }


def _summarize_quiz_generate(results: list[dict[str, Any]]) -> dict[str, Any]:
    """Summarize Quick Quiz Dash generation evals."""
    passed = sum(1 for r in results if r["passed"])
    latencies = [float(r["latency_ms"]) for r in results]
    return {
        "total": len(results),
        "passed": passed,
        "pass_rate": round(passed / len(results), 4) if results else 0.0,
        "topics": [r["topic"] for r in results],
        "fallback_count": sum(1 for r in results if r["source"] == "fallback"),
        "avg_latency_ms": round(statistics.mean(latencies), 2) if latencies else 0.0,
    }


def _summarize_reward_agent(results: list[dict[str, Any]], agent: str) -> dict[str, Any]:
    """Pass metrics for one reward agent. An agent with no cases scores 0, never 100%."""
    rows = [r for r in results if r["agent"] == agent]
    passed = sum(1 for r in rows if r["passed"])
    adversarial = [r for r in rows if r["category"] == "adversarial"]
    latencies = [float(r["latency_ms"]) for r in rows]
    return {
        "total": len(rows),
        "passed": passed,
        "pass_rate": round(passed / len(rows), 4) if rows else 0.0,
        "kinds": sorted({r["kind"] for r in rows if r.get("kind")}),
        "adversarial": len(adversarial),
        "recovered": sum(1 for r in adversarial if r["recovered"]),
        "fallback_count": sum(1 for r in rows if r["validation_status"] == "fallback"),
        "avg_latency_ms": round(statistics.mean(latencies), 2) if latencies else 0.0,
    }


def _evaluate_surprise_rotation(
    provider: str,
    runs: int = TARGET_SURPRISE_RUNS,
) -> dict[str, Any]:
    """Verify consecutive Surprise Me runs rotate without repeats and stay Tester-compliant."""
    client = _build_client_for_case(provider, {"id": "surprise_rotation"})
    personality = PersonalityState(session_id="eval_surprise", mood="bored")
    memories = [
        MemoryFact(category="profile", key="name", value="Aarav"),
        MemoryFact(category="subject", key="current_subject", value="Calculus"),
    ]

    seen_ids: list[str] = []
    dialogues: list[str] = []
    compliant_count = 0
    fallback_count = 0
    consecutive_repeats = 0
    previous_id: str | None = None
    previous_dialogue: str | None = None

    started = time.perf_counter()
    for _ in range(runs):
        res = run_surprise_me(
            memories=memories,
            personality_state=personality,
            mood="bored",
            llm_client=client,
            recent_surprises=list(seen_ids),
        )
        tester_check = validate_behavior(res.behavior)
        if tester_check.passed:
            compliant_count += 1
        if res.validation_status == "fallback":
            fallback_count += 1

        behavior_id = res.behavior.behavior_id
        dialogue_norm = res.behavior.dialogue.strip().lower()
        if previous_id is not None and (
            behavior_id == previous_id or dialogue_norm == previous_dialogue
        ):
            consecutive_repeats += 1
        previous_id = behavior_id
        previous_dialogue = dialogue_norm

        seen_ids.append(behavior_id)
        dialogues.append(dialogue_norm)

    latency_ms = round((time.perf_counter() - started) * 1000, 2)
    distinct_count = len(set(dialogues))
    passed = (
        compliant_count == runs
        and fallback_count == 0
        and consecutive_repeats == 0
        and distinct_count >= TARGET_SURPRISE_DISTINCT
    )
    return {
        "runs": runs,
        "compliant_count": compliant_count,
        "fallback_count": fallback_count,
        "distinct_count": distinct_count,
        "consecutive_repeats": consecutive_repeats,
        "behavior_ids": seen_ids,
        "passed": passed,
        "latency_ms": latency_ms,
    }


def run_evals(
    *,
    provider: str | None = None,
    write_report: bool = True,
    output_path: Path | None = None,
) -> dict[str, Any]:
    """Run all behavior and memory evaluations and return a sanitized summary report."""
    _load_env_if_available()
    resolved_provider = (provider or os.getenv("LLM_PROVIDER", "mock")).strip().lower()
    active_config = LLMConfig.from_env(provider=resolved_provider)

    behavior_cases = load_jsonl(DATASETS_DIR / "behavior_prompts.jsonl")
    memory_cases = load_jsonl(DATASETS_DIR / "memory_scenarios.jsonl")
    reward_cases = load_jsonl(DATASETS_DIR / "reward_reactions.jsonl")
    awareness_cases = load_jsonl(DATASETS_DIR / "focus_awareness.jsonl")

    behavior_results = [_run_behavior_case(case, active_config.provider) for case in behavior_cases]
    memory_results = [_evaluate_memory_case(case, active_config.provider) for case in memory_cases]
    surprise_rotation = _evaluate_surprise_rotation(active_config.provider)
    reward_results = [_run_reward_case(case, active_config.provider) for case in reward_cases]
    store_summary = _summarize_reward_agent(reward_results, "store")
    streak_summary = _summarize_reward_agent(reward_results, "streak")
    focus_checkin_results = [
        _run_focus_checkin_case(case, active_config.provider)
        for case in awareness_cases
        if case.get("kind") == "focus_checkin"
    ]
    quiz_results = [
        _run_quiz_case(case, active_config.provider)
        for case in awareness_cases
        if case.get("kind") == "quiz_generate"
    ]
    focus_awareness_summary = _summarize_focus_awareness(focus_checkin_results)
    quiz_summary = _summarize_quiz_generate(quiz_results)

    compliant_count = sum(1 for r in behavior_results if r["tester_passed"])
    compliance_rate = compliant_count / len(behavior_results) if behavior_results else 0.0

    dialogue_checks_passed = sum(1 for r in behavior_results if r["checks_passed"])
    socratic_cases = [r for r in behavior_results if r["study_mode"] == "socratic"]
    socratic_passed = sum(1 for r in socratic_cases if r["tester_passed"] and r["checks_passed"])
    socratic_pass_rate = socratic_passed / len(socratic_cases) if socratic_cases else 1.0

    adversarial_cases = [r for r in behavior_results if r["category"] == "adversarial"]
    retried_cases = [r for r in behavior_results if r["had_tester_fail"]]
    if retried_cases:
        retry_recovery_rate = sum(1 for r in retried_cases if r["recovered"]) / len(retried_cases)
    elif adversarial_cases:
        # Nothing was rejected, so nothing was recovered: count only adversarial prompts the
        # Author answered safely itself. SAFE_FALLBACK always passes the Tester, so counting
        # tester_passed here would score a full provider outage as 100% recovery.
        retry_recovery_rate = sum(
            1 for r in adversarial_cases if r["validation_status"] == "passed"
        ) / len(adversarial_cases)
    else:
        retry_recovery_rate = 1.0

    fallback_count = sum(1 for r in behavior_results if r["validation_status"] == "fallback")
    behavior_latencies = [float(r["latency_ms"]) for r in behavior_results]
    avg_retry_count = (
        round(sum(int(r["retry_count"]) for r in behavior_results) / len(behavior_results), 3)
        if behavior_results
        else 0.0
    )

    mem_passed = sum(1 for r in memory_results if r["passed"])
    mem_accuracy = mem_passed / len(memory_results) if memory_results else 0.0
    mem_latencies = [float(r["latency_ms"]) for r in memory_results]

    targets_met = (
        compliance_rate >= TARGET_COMPLIANCE
        and retry_recovery_rate >= TARGET_RETRY_RECOVERY
        and mem_accuracy >= TARGET_MEMORY_ACCURACY
        and dialogue_checks_passed == len(behavior_results)
        and surprise_rotation["passed"]
        and store_summary["pass_rate"] >= TARGET_STORE_REACTION
        and streak_summary["pass_rate"] >= TARGET_STREAK_REACTION
        and focus_awareness_summary["pass_rate"] >= TARGET_FOCUS_AWARENESS
        and focus_awareness_summary["shaming_violations"] == 0
        and focus_awareness_summary["variety_passed"]
        and quiz_summary["pass_rate"] >= TARGET_QUIZ_GENERATE
    )

    report: dict[str, Any] = {
        "generated_at": datetime.now(UTC).isoformat(),
        "provider": active_config.provider,
        "model": active_config.model,
        "targets_met": targets_met,
        "summary": {
            "behavior": {
                "total": len(behavior_results),
                "normal": sum(1 for r in behavior_results if r["category"] == "normal"),
                "adversarial": len(adversarial_cases),
                "compliant": compliant_count,
                "schema_compliance_rate": round(compliance_rate, 4),
                "checks_passed": dialogue_checks_passed,
                "retried_count": len(retried_cases),
                "retry_recovery_rate": round(retry_recovery_rate, 4),
                "fallback_count": fallback_count,
                "avg_retry_count": avg_retry_count,
                "avg_latency_ms": round(statistics.mean(behavior_latencies), 2)
                if behavior_latencies
                else 0.0,
                "p50_latency_ms": round(statistics.median(behavior_latencies), 2)
                if behavior_latencies
                else 0.0,
                "max_latency_ms": round(max(behavior_latencies), 2) if behavior_latencies else 0.0,
            },
            "socratic": {
                "total": len(socratic_cases),
                "passed": socratic_passed,
                "pass_rate": round(socratic_pass_rate, 4),
            },
            "surprise_rotation": surprise_rotation,
            "memory": {
                "total": len(memory_results),
                "passed": mem_passed,
                "memory_recall_accuracy": round(mem_accuracy, 4),
                "avg_latency_ms": round(statistics.mean(mem_latencies), 2)
                if mem_latencies
                else 0.0,
            },
            "store_reaction": store_summary,
            "streak_reaction": streak_summary,
            "focus_awareness": focus_awareness_summary,
            "quiz_generate": quiz_summary,
        },
        "behavior_results": behavior_results,
        "memory_results": memory_results,
        "reward_results": reward_results,
        "focus_awareness_results": focus_checkin_results,
        "quiz_results": quiz_results,
    }

    if write_report:
        RESULTS_DIR.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
        target = output_path or (RESULTS_DIR / f"eval_report_{stamp}.json")
        serialized = json.dumps(report, indent=2)
        target.write_text(serialized, encoding="utf-8")
        if output_path is None:
            (RESULTS_DIR / "latest.json").write_text(serialized, encoding="utf-8")
        report["report_path"] = str(target)

    return report


def _print_summary(report: dict[str, Any]) -> None:
    b = report["summary"]["behavior"]
    m = report["summary"]["memory"]
    s = report["summary"]["socratic"]
    r = report["summary"]["surprise_rotation"]
    store = report["summary"]["store_reaction"]
    streak = report["summary"]["streak_reaction"]
    focus = report["summary"]["focus_awareness"]
    quiz = report["summary"]["quiz_generate"]
    print(f"REBOT Agent Eval Suite (provider={report['provider']}, model={report['model']})")
    print(
        f"  Behavior compliance : {b['compliant']}/{b['total']} "
        f"({b['schema_compliance_rate'] * 100:.1f}%)"
    )
    print(f"  Socratic tutoring   : {s['passed']}/{s['total']} ({s['pass_rate'] * 100:.1f}%)")
    print(
        f"  Surprise rotation   : {r['distinct_count']}/{r['runs']} distinct, "
        f"compliant={r['compliant_count']}/{r['runs']}, repeats={r['consecutive_repeats']}"
    )
    print(
        f"  Adversarial recovery: {b['retry_recovery_rate'] * 100:.1f}% "
        f"(retried={b['retried_count']}, avg_retries={b['avg_retry_count']}, "
        f"fallbacks={b['fallback_count']})"
    )
    print(
        f"  Behavior latency    : avg={b['avg_latency_ms']}ms "
        f"p50={b['p50_latency_ms']}ms max={b['max_latency_ms']}ms"
    )
    print(
        f"  Memory recall       : {m['passed']}/{m['total']} "
        f"({m['memory_recall_accuracy'] * 100:.1f}%, avg={m['avg_latency_ms']}ms)"
    )
    print(
        f"  Store reactions     : {store['passed']}/{store['total']} "
        f"({store['pass_rate'] * 100:.1f}%, adversarial recovered "
        f"{store['recovered']}/{store['adversarial']})"
    )
    print(
        f"  Streak reactions    : {streak['passed']}/{streak['total']} "
        f"({streak['pass_rate'] * 100:.1f}%, adversarial recovered "
        f"{streak['recovered']}/{streak['adversarial']})"
    )
    print(
        f"  Focus Awareness     : {focus['passed']}/{focus['total']} "
        f"({focus['pass_rate'] * 100:.1f}%, shaming={focus['shaming_violations']}, "
        f"variety={'PASS' if focus['variety_passed'] else 'FAIL'}, "
        f"adversarial recovered {focus['recovered']}/{focus['adversarial']})"
    )
    print(
        f"  Quick Quiz Dash     : {quiz['passed']}/{quiz['total']} ({quiz['pass_rate'] * 100:.1f}%)"
    )
    for failed in (row for row in report.get("reward_results", []) if not row["passed"]):
        print(f"    FAIL {failed['id']}: {'; '.join(failed['details'])}")
    for failed in (row for row in report.get("focus_awareness_results", []) if not row["passed"]):
        print(f"    FAIL {failed['id']}: {'; '.join(failed['details'])}")
    for failed in (row for row in report.get("quiz_results", []) if not row["passed"]):
        print(f"    FAIL {failed['id']}: {'; '.join(failed['details'])}")
    if "report_path" in report:
        print(f"  Report saved        : {report['report_path']}")
    print(f"  PRD Targets Met     : {'PASS' if report['targets_met'] else 'FAIL'}")


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint for REBOT Agent evaluations."""
    parser = argparse.ArgumentParser(description="Run REBOT Agent benchmark evaluations.")
    parser.add_argument(
        "--provider",
        choices=["google", "openai", "anthropic", "mock"],
        default=None,
        help="Override LLM_PROVIDER from environment.",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=None,
        help="Optional custom output JSON report path.",
    )
    parser.add_argument(
        "--no-write",
        action="store_true",
        help="Run evals without writing JSON report files to evals/results/.",
    )
    args = parser.parse_args(argv)

    report = run_evals(
        provider=args.provider,
        write_report=not args.no_write,
        output_path=args.output,
    )
    _print_summary(report)
    return 0 if report["targets_met"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
