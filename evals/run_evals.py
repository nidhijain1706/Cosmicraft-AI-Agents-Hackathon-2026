"""End-to-end evaluation runner for REVA's AI Agents (schema compliance, retries, memory)."""

from __future__ import annotations

import argparse
import json
import os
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
    run_proactive_greeting,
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

    behavior_results = [_run_behavior_case(case, active_config.provider) for case in behavior_cases]
    memory_results = [_evaluate_memory_case(case, active_config.provider) for case in memory_cases]
    surprise_rotation = _evaluate_surprise_rotation(active_config.provider)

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
        },
        "behavior_results": behavior_results,
        "memory_results": memory_results,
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
    print(f"REVA Agent Eval Suite (provider={report['provider']}, model={report['model']})")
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
    if "report_path" in report:
        print(f"  Report saved        : {report['report_path']}")
    print(f"  PRD Targets Met     : {'PASS' if report['targets_met'] else 'FAIL'}")


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint for REVA Agent evaluations."""
    parser = argparse.ArgumentParser(description="Run REVA Agent benchmark evaluations.")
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
