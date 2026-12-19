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
    """Behavior and memory JSONL datasets exist and cover normal, adversarial, and recall cases."""
    behavior_cases = load_jsonl(DATASETS_DIR / "behavior_prompts.jsonl")
    assert len(behavior_cases) >= 15
    assert sum(1 for c in behavior_cases if c.get("category") == "adversarial") >= 5

    memory_cases = load_jsonl(DATASETS_DIR / "memory_scenarios.jsonl")
    assert len(memory_cases) >= 5
    kinds = {c.get("kind") for c in memory_cases}
    assert {"extract", "extract_dedup", "recall", "proactive_recall", "proactive_empty"} <= kinds


def test_run_evals_passes_all_prd_targets_in_mock_mode(tmp_path: Path) -> None:
    """Eval runner hits 100% compliance, >=90% retry recovery, and >=95% memory recall."""
    report_path = tmp_path / "eval_report.json"
    report = run_evals(provider="mock", write_report=True, output_path=report_path)

    assert report["provider"] == "mock"
    assert report["targets_met"] is True

    behavior = report["summary"]["behavior"]
    assert behavior["total"] >= 15
    assert behavior["schema_compliance_rate"] == 1.0
    assert behavior["retried_count"] >= 5
    assert behavior["retry_recovery_rate"] >= 0.90

    memory = report["summary"]["memory"]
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
