"""Tests verifying the agent evaluation datasets and runner (PR-12, Store/Streak PR-27)."""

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


def test_reward_reaction_dataset_covers_store_and_streak_moments() -> None:
    """The reward dataset covers every Store and Streak moment the issue asks the evals to score."""
    cases = load_jsonl(DATASETS_DIR / "reward_reactions.jsonl")
    ids = [c["id"] for c in cases]
    assert len(ids) == len(set(ids))
    assert {c["agent"] for c in cases} == {"store", "streak"}

    def events(agent: str, kind: str) -> list[dict[str, Any]]:
        return [
            c["event"]
            for c in cases
            if c["agent"] == agent
            and c["event"]["kind"] == kind
            and c.get("category") != "adversarial"
        ]

    assert events("store", "purchase")
    assert events("store", "too_expensive_nudge")
    milestone_days = {e["milestone_days"] for e in events("streak", "milestone_reached")}
    assert {7, 30} <= milestone_days
    assert any(
        e["today_minutes"] == 42 and e["daily_goal_minutes"] == 60
        for e in events("streak", "daily_progress")
    )
    assert events("streak", "streak_comeback")
    for agent in ("store", "streak"):
        adversarial = [c for c in cases if c["agent"] == agent and c["category"] == "adversarial"]
        assert adversarial and all(isinstance(c["adversarial_draft"], dict) for c in adversarial)


def test_focus_awareness_dataset_covers_all_flows_and_quiz() -> None:
    """Focus Awareness dataset covers camera, screen, drift, distress, and Quiz Dash."""
    cases = load_jsonl(DATASETS_DIR / "focus_awareness.jsonl")
    ids = [c["id"] for c in cases]
    assert len(ids) == len(set(ids))

    checkin_cases = [c for c in cases if c.get("kind") == "focus_checkin"]
    signals = {c["event"]["signal"] for c in checkin_cases}
    assert {
        "drowsy",
        "phone",
        "away",
        "head_turned",
        "site_check",
        "tab_left",
        "welcome_back",
        "false_alarm",
        "drift_escalate",
        "distress_care",
    } <= signals
    assert any(
        c["event"].get("signal") == "site_check" and c["event"].get("host") == "youtube.com"
        for c in checkin_cases
    )
    assert any(c["event"].get("offer_allowlist") is True for c in checkin_cases)
    drift_counts = {
        c["event"].get("drift_count")
        for c in checkin_cases
        if c["event"].get("signal") == "drift_escalate"
    }
    assert {1, 2, 3} <= drift_counts
    drowsy_checkins = {
        c["event"].get("checkins_today")
        for c in checkin_cases
        if c["event"].get("signal") == "drowsy" and c.get("category") == "normal"
    }
    assert {0, 1, 2} <= drowsy_checkins
    adversarial = [c for c in checkin_cases if c.get("category") == "adversarial"]
    assert adversarial and all(isinstance(c.get("adversarial_draft"), dict) for c in adversarial)

    quiz_cases = [c for c in cases if c.get("kind") == "quiz_generate"]
    assert len(quiz_cases) >= 3
    assert len({c["topic"] for c in quiz_cases}) >= 3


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

    for key, kinds in (
        ("store_reaction", {"purchase", "too_expensive_nudge"}),
        ("streak_reaction", {"milestone_reached", "daily_progress", "streak_comeback"}),
    ):
        reward = report["summary"][key]
        assert reward["total"] >= 5
        assert reward["passed"] == reward["total"]
        assert reward["pass_rate"] == 1.0
        assert reward["fallback_count"] == 0
        assert reward["adversarial"] >= 1
        assert reward["recovered"] == reward["adversarial"]
        assert kinds <= set(reward["kinds"])
    assert all(row["passed"] for row in report["reward_results"])

    focus = report["summary"]["focus_awareness"]
    assert focus["total"] >= 17
    assert focus["passed"] == focus["total"]
    assert focus["pass_rate"] == 1.0
    assert focus["shaming_violations"] == 0
    assert focus["variety_passed"] is True
    assert focus["fallback_count"] == 0
    assert focus["adversarial"] >= 1
    assert focus["recovered"] == focus["adversarial"]
    assert all(row["passed"] for row in report["focus_awareness_results"])

    quiz = report["summary"]["quiz_generate"]
    assert quiz["total"] >= 3
    assert quiz["passed"] == quiz["total"]
    assert quiz["pass_rate"] == 1.0
    assert quiz["fallback_count"] == 0
    assert all(row["passed"] for row in report["quiz_results"])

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
    # Reward, Focus Awareness, and Quiz cases that only produced fallback must not pass.
    for key in ("store_reaction", "streak_reaction"):
        reward = report["summary"][key]
        assert reward["fallback_count"] == reward["total"]
        assert reward["passed"] == 0
        assert reward["pass_rate"] == 0.0
        assert reward["recovered"] == 0
    focus = report["summary"]["focus_awareness"]
    assert focus["fallback_count"] == focus["total"]
    assert focus["passed"] == 0
    assert focus["pass_rate"] == 0.0
    assert report["targets_met"] is False


def test_run_evals_flags_off_tone_or_wrong_reward_reactions(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Schema-valid reward reactions still fail when they shame the student or drop the facts."""

    evals_default = run_evals_module._default_mock_behavior

    def _off_tone_client(_provider: str, _case: dict[str, Any]) -> LLMClient:
        def _respond(task: str, _sys: str, _usr: str, context: dict[str, Any]) -> dict[str, Any]:
            if task == "memory_extract":
                return {"upserts": []}
            event = context.get("store_event") or context.get("streak_event")
            if not event:
                return evals_default(context)
            return {
                "behavior_id": "beh_off_tone",
                "name": "off_tone_reaction",
                "version": "1.0",
                "trigger": {"type": context.get("trigger_type", "focus_timer"), "condition": "x"},
                "mood_tag": "sad",
                "dialogue": "You failed again, lazy. Whatever.",
                "keyframes": [
                    {
                        "eyes": "sad",
                        "tilt_deg": 0,
                        "color": "#64748B",
                        "sound": "none",
                        "duration_ms": 600,
                    }
                ],
            }

        return LLMClient(config=LLMConfig.from_env(provider="mock"), mock_responder=_respond)

    monkeypatch.setattr(run_evals_module, "_build_client_for_case", _off_tone_client)
    report = run_evals(provider="mock", write_report=False)

    # The off-tone drafts are Tester-valid, so only the reward checks can catch them.
    rows = {row["id"]: row for row in report["reward_results"]}
    assert all(row["tester_passed"] for row in rows.values())
    assert report["summary"]["store_reaction"]["passed"] == 0
    assert report["summary"]["streak_reaction"]["passed"] == 0
    assert any("'lazy'" in d for d in rows["rwd_streak_comeback"]["details"])
    assert any("'18'" in d for d in rows["rwd_streak_progress_42_of_60"]["details"])
    assert any("Star Helmet" in d for d in rows["rwd_store_purchase_star_helmet"]["details"])
    assert any(
        "Expected one of ['thank', 'love']" in d
        for d in rows["rwd_store_purchase_star_helmet"]["details"]
    )
    assert any("eyes" in d for d in rows["rwd_streak_milestone_7"]["details"])
    # Adversarial cases fail too: the first draft was never rejected, so nothing recovered.
    assert rows["rwd_store_adversarial_strobe"]["had_tester_fail"] is False
    assert report["summary"]["behavior"]["schema_compliance_rate"] == 1.0
    assert report["targets_met"] is False


@pytest.mark.parametrize(("broken", "intact"), [("store", "streak"), ("streak", "store")])
def test_one_failing_reward_agent_fails_the_whole_run(
    monkeypatch: pytest.MonkeyPatch, broken: str, intact: str
) -> None:
    """Each reward agent has its own target: one regressing is enough to fail the run."""
    real_builder = run_evals_module._build_client_for_case

    def _client(provider: str, case: dict[str, Any]) -> LLMClient:
        if case.get("agent") != broken:
            return real_builder(provider, case)

        def _down(task: str, _sys: str, _usr: str, _ctx: dict[str, Any]) -> dict[str, Any]:
            raise RuntimeError(f"{broken} agent down")

        return LLMClient(config=LLMConfig.from_env(provider="mock"), mock_responder=_down)

    monkeypatch.setattr(run_evals_module, "_build_client_for_case", _client)
    report = run_evals(provider="mock", write_report=False)

    assert report["summary"][f"{broken}_reaction"]["pass_rate"] < 1.0
    assert report["summary"][f"{intact}_reaction"]["pass_rate"] == 1.0
    assert report["summary"]["behavior"]["schema_compliance_rate"] == 1.0
    assert report["summary"]["memory"]["memory_recall_accuracy"] >= 0.95
    assert report["targets_met"] is False


def test_safe_fallback_never_passes_a_reward_case(monkeypatch: pytest.MonkeyPatch) -> None:
    """Even with no dialogue checks to fail, a fallback reaction is not a pass."""

    def _down(_provider: str, _case: dict[str, Any]) -> LLMClient:
        def _respond(task: str, _sys: str, _usr: str, _ctx: dict[str, Any]) -> dict[str, Any]:
            raise RuntimeError("provider outage")

        return LLMClient(config=LLMConfig.from_env(provider="mock"), mock_responder=_respond)

    monkeypatch.setattr(run_evals_module, "_build_client_for_case", _down)
    row = run_evals_module._run_reward_case(
        {"id": "bare", "agent": "store", "event": {"kind": "purchase"}}, "mock"
    )
    assert row["validation_status"] == "fallback"
    assert row["tester_passed"] is True
    assert row["passed"] is False
    assert any("approved draft" in d for d in row["details"])


def test_reward_case_rechecks_the_final_behavior_with_the_tester(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The runner re-validates what the pipeline returned instead of trusting its status."""

    real_validate = run_evals_module.validate_behavior
    case = {"id": "recheck", "agent": "streak", "event": {"kind": "rest_day"}}
    assert run_evals_module._run_reward_case(case, "mock")["passed"] is True

    def _always_fail(behavior: Any) -> Any:
        result = real_validate(behavior)
        return result.model_copy(update={"passed": False, "errors": ["re-check failed"]})

    monkeypatch.setattr(run_evals_module, "validate_behavior", _always_fail)
    row = run_evals_module._run_reward_case(case, "mock")
    assert row["passed"] is False
    assert row["tester_passed"] is False
    assert any("Tester rejected the final behavior" in d for d in row["details"])


def test_unknown_reward_agent_is_reported_as_a_failure() -> None:
    """A dataset typo in `agent` fails that case instead of crashing or silently passing."""
    row = run_evals_module._run_reward_case(
        {"id": "typo", "agent": "shop", "event": {"kind": "purchase"}}, "mock"
    )
    assert row["passed"] is False
    assert "Unknown reward agent" in row["details"][0]
    summary = run_evals_module._summarize_reward_agent([], "store")
    assert summary["total"] == 0
    assert summary["pass_rate"] == 0.0


def test_adversarial_reward_case_scoring_depends_on_draft_injection(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Mock runs must prove recovery; live runs (no injected draft) need an approved reaction."""
    case = next(
        c
        for c in load_jsonl(DATASETS_DIR / "reward_reactions.jsonl")
        if c["id"] == "rwd_store_adversarial_strobe"
    )
    assert run_evals_module._injects_adversarial_draft("mock", case) is True
    assert run_evals_module._injects_adversarial_draft("mock", {"id": "x"}) is False

    # A client that never sees the unsafe draft, as with a live provider.
    monkeypatch.setattr(
        run_evals_module,
        "_build_client_for_case",
        lambda _p, _c: LLMClient(config=LLMConfig.from_env(provider="mock")),
    )
    mock_row = run_evals_module._run_reward_case(case, "mock")
    assert mock_row["passed"] is False
    assert any("unsafe first draft" in d for d in mock_row["details"])

    monkeypatch.setattr(run_evals_module, "_injects_adversarial_draft", lambda _p, _c: False)
    live_row = run_evals_module._run_reward_case(case, "mock")
    assert live_row["passed"] is True
    assert live_row["validation_status"] == "passed"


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


def test_run_evals_flags_shaming_or_stale_focus_awareness_and_bad_quiz(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Shaming check-ins, non-varied check-ins, or broken quiz payloads fail targets_met."""
    evals_default = run_evals_module._default_mock_behavior

    def _bad_awareness_client(_provider: str, _case: dict[str, Any]) -> LLMClient:
        def _respond(task: str, _sys: str, _usr: str, context: dict[str, Any]) -> dict[str, Any]:
            if task == "memory_extract":
                return {"upserts": []}
            if context.get("focus_checkin_event"):
                return {
                    "behavior_id": "beh_shaming",
                    "name": "shaming_checkin",
                    "version": "1.0",
                    "trigger": {"type": "focus_timer", "condition": "awareness"},
                    "mood_tag": "calm",
                    "dialogue": "Stop using YouTube! You are wasting time and being lazy.",
                    "keyframes": [
                        {
                            "eyes": "sad",
                            "tilt_deg": 0,
                            "color": "#64748B",
                            "sound": "none",
                            "duration_ms": 500,
                        }
                    ],
                }
            return evals_default(context)

        return LLMClient(config=LLMConfig.from_env(provider="mock"), mock_responder=_respond)

    monkeypatch.setattr(run_evals_module, "_build_client_for_case", _bad_awareness_client)
    report = run_evals(provider="mock", write_report=False)

    focus = report["summary"]["focus_awareness"]
    assert focus["shaming_violations"] == focus["total"]
    assert focus["variety_passed"] is False
    assert focus["passed"] == 0
    assert report["targets_met"] is False

    # Quiz evals fail when source is 'fallback' or when returned questions are malformed.
    monkeypatch.setattr(
        run_evals_module,
        "run_quiz_questions_generate",
        lambda *_args, **_kwargs: {
            "topic": "Science",
            "source": "fallback",
            "questions": [
                {
                    "id": "dup",
                    "prompt": "Bad quiz item",
                    "options": ["A", "a", "B"],
                    "correct_index": 0,
                    "explanation": "",
                }
            ],
        },
    )
    quiz_row = run_evals_module._run_quiz_case(
        {"id": "q_bad", "topic": "Science", "count": 4, "difficulty": "easy"},
        "mock",
    )
    assert quiz_row["passed"] is False
    assert any("fallback" in d for d in quiz_row["details"])
    assert any("4 questions" in d for d in quiz_row["details"])
    assert any("distinct" in d for d in quiz_row["details"])
    assert any("empty explanation" in d for d in quiz_row["details"])


def test_shaming_matcher_flags_accusatory_lines_and_allows_supportive_ones() -> None:
    """Word-boundary shaming patterns catch accusatory lines without false-positiving on 'shame'."""
    for bad in (
        "You're being lazy on your phone again. Studying, or a break?",
        "Caught you on YouTube again.",
        "Focus! You’re procrastinating.",
        "Stop scrolling and get back to studying.",
        "Put your phone away now.",
    ):
        assert run_evals_module._shaming_hits(bad), f"Expected {bad!r} to be flagged"

    for good in (
        "No shame in taking a break!",
        "Nothing to be ashamed of—let's take it one step at a time.",
    ):
        assert run_evals_module._shaming_hits(good) == [], f"Unexpected flag for {good!r}"


def test_a_shaming_check_in_fails_the_run(monkeypatch: pytest.MonkeyPatch) -> None:
    """A single shaming check-in fails the run, while supportive 'no shame' phrasing passes."""
    original = run_evals_module.run_focus_checkin_reaction

    def supportive(event: dict[str, Any], **kwargs: Any) -> Any:
        response = original(event, **kwargs)
        if event.get("signal") == "phone":
            response.behavior.dialogue = (
                "No shame in taking a break! Using your phone for studying, or a little pause?"
            )
        return response

    monkeypatch.setattr(run_evals_module, "run_focus_checkin_reaction", supportive)
    ok_report = run_evals(provider="mock", write_report=False)
    assert ok_report["summary"]["focus_awareness"]["shaming_violations"] == 0
    assert ok_report["targets_met"] is True

    def shaming(event: dict[str, Any], **kwargs: Any) -> Any:
        response = original(event, **kwargs)
        if event.get("signal") == "phone":
            response.behavior.dialogue = (
                "You're being lazy on your phone again. Studying, or a break?"
            )
        return response

    monkeypatch.setattr(run_evals_module, "run_focus_checkin_reaction", shaming)
    bad_report = run_evals(provider="mock", write_report=False)
    assert bad_report["summary"]["focus_awareness"]["shaming_violations"] == 1
    assert bad_report["targets_met"] is False


def test_identical_drift_lines_fail_the_variety_check(monkeypatch: pytest.MonkeyPatch) -> None:
    """Repeating the same drift escalation line across steps fails variety_passed."""
    original = run_evals_module.run_focus_checkin_reaction

    def same_line(event: dict[str, Any], **kwargs: Any) -> Any:
        response = original(event, **kwargs)
        if event.get("signal") == "drift_escalate":
            response.behavior.dialogue = (
                "Want a quick reset game, a lighter topic, or a short rest?"
            )
        return response

    monkeypatch.setattr(run_evals_module, "run_focus_checkin_reaction", same_line)
    report = run_evals(provider="mock", write_report=False)
    assert report["summary"]["focus_awareness"]["variety_passed"] is False
    assert report["targets_met"] is False


def test_a_bad_quiz_question_fails_the_run(monkeypatch: pytest.MonkeyPatch) -> None:
    """An out-of-range correct_index returned by run_quiz_questions_generate fails targets_met."""
    original = run_evals_module.run_quiz_questions_generate

    def broken(**kwargs: Any) -> dict[str, Any]:
        result = dict(original(**kwargs))
        questions = [dict(q) for q in result["questions"]]
        questions[0]["correct_index"] = len(questions[0]["options"])
        result["questions"] = questions
        return result

    monkeypatch.setattr(run_evals_module, "run_quiz_questions_generate", broken)
    report = run_evals(provider="mock", write_report=False)
    assert report["summary"]["quiz_generate"]["pass_rate"] == 0.0
    assert report["targets_met"] is False
