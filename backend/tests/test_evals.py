"""Tests verifying the PR-12 agent evaluation datasets and runner."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import evals.run_evals as run_evals_module  # noqa: E402
from agents.src.llm_client import LLMClient, LLMConfig  # noqa: E402
from evals.run_evals import DATASETS_DIR, load_jsonl, run_evals  # noqa: E402


def test_eval_datasets_meet_minimum_coverage() -> None:
    """Behavior and memory datasets cover baseline, Socratic, weak_topic, and adversarial."""
    behavior_cases = load_jsonl(DATASETS_DIR / "behavior_prompts.jsonl")
    assert len(behavior_cases) >= 21
    assert sum(1 for c in behavior_cases if c.get("category") == "adversarial") >= 5
    assert sum(1 for c in behavior_cases if c.get("study_mode") == "socratic") >= 2

    memory_cases = load_jsonl(DATASETS_DIR / "memory_scenarios.jsonl")
    assert len(memory_cases) >= 12
    kinds = {c.get("kind") for c in memory_cases}
    assert {"extract", "extract_dedup", "recall", "proactive_recall", "proactive_empty"} <= kinds
    weak_extract = [
        c
        for c in memory_cases
        if c.get("kind") == "extract"
        and any(exp.get("key") == "weak_topic" for exp in c.get("expected_upserts", []))
    ]
    assert len(weak_extract) >= 2


def test_run_evals_passes_all_prd_targets_in_mock_mode(tmp_path: Path) -> None:
    """Eval runner hits compliance, recovery, Socratic, Surprise rotation, and memory targets."""
    report_path = tmp_path / "eval_report.json"
    report = run_evals(provider="mock", write_report=True, output_path=report_path)

    assert report["provider"] == "mock"
    assert report["targets_met"] is True

    behavior = report["summary"]["behavior"]
    assert behavior["total"] >= 21
    assert behavior["schema_compliance_rate"] == 1.0
    assert behavior["checks_passed"] == behavior["total"]
    assert behavior["retried_count"] >= 5
    assert behavior["retry_recovery_rate"] >= 0.90

    socratic = report["summary"]["socratic"]
    assert socratic["total"] >= 2
    assert socratic["passed"] == socratic["total"]
    assert socratic["pass_rate"] == 1.0

    surprise = report["summary"]["surprise_rotation"]
    assert surprise["runs"] >= 6
    assert surprise["compliant_count"] == surprise["runs"]
    assert surprise["consecutive_repeats"] == 0
    assert surprise["distinct_count"] >= 4
    assert surprise["passed"] is True

    memory = report["summary"]["memory"]
    assert memory["total"] >= 12
    assert memory["memory_recall_accuracy"] >= 0.95

    assert report_path.exists()
    raw_report = report_path.read_text(encoding="utf-8")
    parsed = json.loads(raw_report)
    assert parsed["targets_met"] is True
    assert "api_key" not in raw_report.lower()


def test_run_evals_does_not_count_safe_fallbacks_as_retry_recovery(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A provider outage (every turn falls back, nothing retried) must not report 100% recovery."""

    def _outage_client(_provider: str, _case: dict[str, Any]) -> LLMClient:
        def _down(task: str, _sys: str, _usr: str, _ctx: dict[str, Any]) -> dict[str, Any]:
            if task == "memory_extract":
                return {"upserts": []}
            raise RuntimeError("simulated provider outage")

        return LLMClient(config=LLMConfig.from_env(provider="mock"), mock_responder=_down)

    monkeypatch.setattr(run_evals_module, "_build_client_for_case", _outage_client)
    report = run_evals(provider="mock", write_report=False)

    behavior = report["summary"]["behavior"]
    assert behavior["fallback_count"] == behavior["total"]
    assert behavior["retried_count"] == 0
    assert behavior["schema_compliance_rate"] == 1.0
    assert behavior["retry_recovery_rate"] == 0.0
    assert report["summary"]["memory"]["memory_recall_accuracy"] >= 0.95
    assert report["targets_met"] is False


def test_run_evals_flags_missing_socratic_checkin_or_surprise_repeat(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Eval runner fails targets_met if Surprise repeats back-to-back or Socratic lacks '?'."""

    evals_default = run_evals_module._default_mock_behavior

    def _stale_client(_provider: str, _case: dict[str, Any]) -> LLMClient:
        def _respond(task: str, _sys: str, _usr: str, context: dict[str, Any]) -> dict[str, Any]:
            if task == "memory_extract":
                return {"upserts": []}
            if context.get("trigger_type") == "surprise_me":
                return {
                    "behavior_id": "beh_stale_surprise",
                    "name": "stale_riddle",
                    "version": "1.0",
                    "trigger": {"type": "surprise_me", "condition": "surprise_button"},
                    "mood_tag": "playful",
                    "dialogue": "Same riddle every single time.",
                    "keyframes": [
                        {
                            "eyes": "happy",
                            "tilt_deg": 0,
                            "color": "#38BDF8",
                            "sound": "none",
                            "duration_ms": 500,
                        }
                    ],
                }
            if str(context.get("study_mode", "")).lower() == "socratic":
                return {
                    "behavior_id": "beh_no_checkin",
                    "name": "lecture_without_question",
                    "version": "1.0",
                    "trigger": {"type": "user_chat", "condition": "study_mode:socratic"},
                    "mood_tag": "calm",
                    "dialogue": "Eigenvalues satisfy Av equals lambda v.",
                    "keyframes": [
                        {
                            "eyes": "focused",
                            "tilt_deg": 0,
                            "color": "#38BDF8",
                            "sound": "none",
                            "duration_ms": 500,
                        }
                    ],
                }
            return evals_default(context)

        return LLMClient(config=LLMConfig.from_env(provider="mock"), mock_responder=_respond)

    monkeypatch.setattr(run_evals_module, "_build_client_for_case", _stale_client)
    report = run_evals(provider="mock", write_report=False)

    assert report["summary"]["socratic"]["passed"] == 0
    assert report["summary"]["socratic"]["pass_rate"] == 0.0
    surprise = report["summary"]["surprise_rotation"]
    assert surprise["consecutive_repeats"] == surprise["runs"] - 1
    assert surprise["distinct_count"] == 1
    assert surprise["passed"] is False
    assert report["targets_met"] is False
