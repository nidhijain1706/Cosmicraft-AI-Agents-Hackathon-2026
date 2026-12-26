"""End-to-end integration tests for Issue #60 (PR-32): Focus Awareness & Quiz Generation."""

from __future__ import annotations

import sys
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from agents.src.tester_agent import validate_behavior  # noqa: E402

from app.db import db_session  # noqa: E402
from app.main import app  # noqa: E402
from app.repositories.memory_repo import MemoryRepository  # noqa: E402
from app.repositories.store_repo import credit_coins_on_conn  # noqa: E402
from app.routers.chat import get_rebot_service  # noqa: E402
from app.schemas.chat import BehaviorJSON  # noqa: E402
from app.services.rebot_service import (  # noqa: E402
    RebotService,
    _build_focus_checkin_fallback_dialogue,
)

SHAMING_PHRASES = (
    "wasting time",
    "stop using",
    "you were sleeping",
    "lazy",
    "slacking",
    "get back to work right now",
)


@pytest.fixture()
def e2e_db_path(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Isolate SQLite DB, enable mock LLM, and clear provider API keys."""
    db_file = tmp_path / "rebot_awareness_games_e2e.db"
    monkeypatch.setenv("SQLITE_DB_PATH", str(db_file))
    monkeypatch.setenv("LLM_PROVIDER", "mock")
    monkeypatch.delenv("REBOT_ALLOW_DEMO_FAST_COINS", raising=False)
    monkeypatch.setenv("REBOT_MAX_LOCAL_DATE_SKEW_DAYS", "off")
    for env_key in ("GOOGLE_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"):
        monkeypatch.delenv(env_key, raising=False)
    return db_file


@pytest.fixture()
def client(e2e_db_path: Path) -> Iterator[TestClient]:
    """Provide a FastAPI TestClient wired to the isolated E2E SQLite database."""
    with TestClient(app) as test_client:
        yield test_client


def _assert_safe_checkin_response(body: dict[str, Any], *, expected_status: str) -> None:
    assert body["validation_status"] == expected_status
    dialogue = body["dialogue"]
    assert isinstance(dialogue, str) and dialogue.strip()
    lowered = dialogue.lower()
    for banned in SHAMING_PHRASES:
        assert banned not in lowered, f"Shaming phrase {banned!r} found in {dialogue!r}"
    assert "focus & games" not in lowered
    assert "studio" not in lowered

    behavior = BehaviorJSON.model_validate(body["behavior"])
    assert behavior.dialogue == dialogue
    check = validate_behavior(body["behavior"])
    assert check.passed is True, f"Tester rejected behavior: {check.errors}"


def _assert_valid_quiz_response(
    body: dict[str, Any],
    *,
    expected_source: str,
    expected_count: int,
) -> None:
    assert body["source"] == expected_source
    assert body["topic"]
    questions = body["questions"]
    assert isinstance(questions, list)
    assert len(questions) == expected_count
    seen_ids: set[str] = set()
    for q in questions:
        assert q["id"] not in seen_ids
        seen_ids.add(q["id"])
        assert q["prompt"].strip()
        options = q["options"]
        assert 3 <= len(options) <= 4
        assert len({opt.casefold() for opt in options}) == len(options)
        assert 0 <= q["correct_index"] < len(options)
        assert q["explanation"].strip()


def _seed_wallet_and_active_sprint(
    client: TestClient,
    db_path: Path,
    *,
    session_id: str,
    local_date: str,
    minutes: int = 25,
) -> dict[str, Any]:
    """Give a student an established coin balance and completed sprint minutes."""
    with db_session(db_path) as conn:
        credit_coins_on_conn(
            conn,
            session_id=session_id,
            delta=100,
            reason="seed_test",
            reference_id=f"seed:{session_id}",
        )
    start = client.post(
        "/v1/focus/start",
        json={"session_id": session_id, "duration_sec": minutes * 60, "topic": "Physics"},
    )
    assert start.status_code == 201
    focus_id = start.json()["focus_id"]
    past_start = (
        (datetime.now(UTC) - timedelta(minutes=minutes, seconds=5))
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )
    with db_session(db_path) as conn:
        conn.execute(
            "UPDATE focus_sessions SET started_at = ? WHERE id = ?",
            (past_start, focus_id),
        )
    complete = client.post(
        "/v1/focus/complete",
        json={
            "session_id": session_id,
            "focus_id": focus_id,
            "completed": True,
            "local_date": local_date,
        },
    )
    assert complete.status_code == 200
    status_res = client.get(
        "/v1/streaks",
        params={"session_id": session_id, "local_date": local_date},
    )
    assert status_res.status_code == 200
    return status_res.json()


def test_default_opt_in_off_and_explicit_enable(client: TestClient) -> None:
    """Both Focus Cam and Screen Watch default to False until explicitly enabled via PUT."""
    sid = "optin_student"
    default_res = client.get("/v1/focus/awareness/settings", params={"session_id": sid})
    assert default_res.status_code == 200
    defaults = default_res.json()
    assert defaults["focus_cam_enabled"] is False
    assert defaults["screen_watch_enabled"] is False
    assert defaults["checkins_today"] == 0

    enable_res = client.put(
        "/v1/focus/awareness/settings",
        json={
            "session_id": sid,
            "focus_cam_enabled": True,
            "screen_watch_enabled": True,
        },
    )
    assert enable_res.status_code == 200
    enabled = enable_res.json()
    assert enabled["focus_cam_enabled"] is True
    assert enabled["screen_watch_enabled"] is True


@pytest.mark.parametrize(
    "forbidden_payload",
    [
        {"image": "data:image/png;base64,AAAA"},
        {"frame": "raw_frame_bytes"},
        {"screenshot": "base64_blob"},
        {"blob": "binary"},
        {"url": "https://www.youtube.com/watch?v=private"},
        {"full_url": "https://www.youtube.com/watch?v=private"},
        {"path": "/watch?v=private"},
        {"title": "Private Video Title"},
        {"page_title": "Secret Doc"},
        {"history": ["https://example.com"]},
        {"host": "https://youtube.com/watch?v=123"},
        {"host": "youtube.com/watch"},
        {"host": "youtube.com?v=123"},
        {"host": "youtube.com:443"},
        {"host": "user@youtube.com"},
        {"host": "*.youtube.com"},
        {"host": ""},
        {"tuning_hint": "chrome://settings/privacy"},
        {"tuning_hint": "ftp://example.com/notes"},
        {"tuning_hint": "file:///etc/passwd"},
        {"tuning_hint": "data:text/plain;base64,AAAA"},
        {"tuning_hint": "has BASE64 token inside"},
        {"tuning_hint": "SGVsbG8gV29ybGQhSGVsbG8gV29ybGQhSGVsbG8="},
    ],
)
def test_checkin_strict_privacy_validation_rejects_media_and_urls(
    client: TestClient,
    e2e_db_path: Path,
    forbidden_payload: dict[str, Any],
) -> None:
    """Any image/frame/screenshot/URL/title field or non-hostname host fails 422 without saving."""
    sid = "privacy_strict_student"
    payload = {
        "session_id": sid,
        "signal": "site_check",
        "duration_sec": 190,
        "local_date": "2026-12-22",
        **forbidden_payload,
    }
    res = client.post("/v1/focus/awareness/checkin", json=payload)
    assert res.status_code == 422, f"Expected 422 for {forbidden_payload}, got {res.status_code}"

    with db_session(e2e_db_path) as conn:
        settings_count = conn.execute(
            "SELECT COUNT(*) FROM focus_awareness_settings WHERE session_id = ?",
            (sid,),
        ).fetchone()[0]
        mem_count = conn.execute(
            "SELECT COUNT(*) FROM memories WHERE session_id = ?",
            (sid,),
        ).fetchone()[0]
    assert settings_count == 0
    assert mem_count == 0


def test_checkin_flows_varied_safe_and_zero_penalty(
    client: TestClient,
    e2e_db_path: Path,
) -> None:
    """Check-ins return varied Tester-safe behaviors, persist tuning_hint, never penalize."""
    sid = "checkin_flows_student"
    local_date = "2026-12-22"
    baseline = _seed_wallet_and_active_sprint(
        client,
        e2e_db_path,
        session_id=sid,
        local_date=local_date,
        minutes=25,
    )
    baseline_coins = baseline["coins"]
    baseline_streak = baseline["current_streak"]
    baseline_minutes = baseline["today_minutes"]

    assert (
        client.put(
            "/v1/focus/awareness/settings",
            json={
                "session_id": sid,
                "focus_cam_enabled": True,
                "screen_watch_enabled": True,
                "local_date": local_date,
            },
        ).status_code
        == 200
    )

    # cam_enabled does not increment checkins_today.
    cam_res = client.post(
        "/v1/focus/awareness/checkin",
        json={
            "session_id": sid,
            "signal": "cam_enabled",
            "local_date": local_date,
        },
    )
    assert cam_res.status_code == 200
    cam_body = cam_res.json()
    _assert_safe_checkin_response(cam_body, expected_status="passed")
    assert cam_body["checkins_today"] == 0
    assert cam_body["quick_replies"] == []

    # Primary check-ins increment checkins_today and return quick replies.
    drowsy_dialogues: set[str] = set()
    for expected_count in (1, 2, 3):
        res = client.post(
            "/v1/focus/awareness/checkin",
            json={
                "session_id": sid,
                "signal": "drowsy",
                "duration_sec": 95,
                "local_date": local_date,
            },
        )
        assert res.status_code == 200
        body = res.json()
        _assert_safe_checkin_response(body, expected_status="passed")
        assert body["checkins_today"] == expected_count
        drowsy_dialogues.add(body["dialogue"])
        reply_actions = [r["action"] for r in body["quick_replies"]]
        assert "stretch" in reply_actions
        assert "play_game" in reply_actions
        assert "short_rest" in reply_actions
        assert "im_fine" in reply_actions
        assert "false_alarm" in reply_actions
        short_rest = next(r for r in body["quick_replies"] if r["action"] == "short_rest")
        assert short_rest["duration_minutes"] == 10
    assert len(drowsy_dialogues) == 3

    # Authoritative today_minutes from StreaksRepository is surfaced cleanly.
    assert any("25m" in d for d in drowsy_dialogues)

    # phone, youtube.com site_check, tab_left, drift_escalate, distress_care
    phone_res = client.post(
        "/v1/focus/awareness/checkin",
        json={"session_id": sid, "signal": "phone", "duration_sec": 185, "local_date": local_date},
    )
    assert phone_res.status_code == 200
    phone_body = phone_res.json()
    _assert_safe_checkin_response(phone_body, expected_status="passed")
    assert phone_body["checkins_today"] == 4
    assert [r["action"] for r in phone_body["quick_replies"]] == [
        "studying",
        "just_a_break",
        "not_now",
        "false_alarm",
    ]

    site_res = client.post(
        "/v1/focus/awareness/checkin",
        json={
            "session_id": sid,
            "signal": "site_check",
            "duration_sec": 190,
            "host": "YOUTUBE.COM",
            "local_date": local_date,
        },
    )
    assert site_res.status_code == 200
    site_body = site_res.json()
    _assert_safe_checkin_response(site_body, expected_status="passed")
    assert "youtube" in site_body["dialogue"].lower()
    assert site_body["checkins_today"] == 5
    assert site_body["offer_allowlist"] is False
    studying_reply = next(r for r in site_body["quick_replies"] if r["action"] == "studying")
    assert studying_reply["host"] == "youtube.com"

    # Repeated "studying" replies on an ambiguous host offer allowlisting (no increment).
    allow_offer_res = client.post(
        "/v1/focus/awareness/checkin",
        json={
            "session_id": sid,
            "signal": "site_check",
            "host": "youtube.com",
            "action": "studying",
            "study_confirmations_for_host": 2,
            "local_date": local_date,
        },
    )
    assert allow_offer_res.status_code == 200
    allow_body = allow_offer_res.json()
    _assert_safe_checkin_response(allow_body, expected_status="passed")
    assert allow_body["checkins_today"] == 5
    assert allow_body["offer_allowlist"] is True
    assert [r["action"] for r in allow_body["quick_replies"]] == [
        "allowlist_yes",
        "allowlist_no",
    ]

    # Accepting allowlist_yes persists host into focus_awareness_settings.allowlist (idempotent).
    allow_yes_res = client.post(
        "/v1/focus/awareness/checkin",
        json={
            "session_id": sid,
            "signal": "site_check",
            "host": "YOUTUBE.COM",
            "action": "allowlist_yes",
            "local_date": local_date,
        },
    )
    assert allow_yes_res.status_code == 200
    allow_yes_body = allow_yes_res.json()
    _assert_safe_checkin_response(allow_yes_body, expected_status="passed")
    assert allow_yes_body["checkins_today"] == 5

    # Repeat allowlist_yes should not duplicate the host.
    assert (
        client.post(
            "/v1/focus/awareness/checkin",
            json={
                "session_id": sid,
                "signal": "site_check",
                "host": "youtube.com",
                "action": "allowlist_yes",
                "local_date": local_date,
            },
        ).status_code
        == 200
    )
    settings_after_allow = client.get(
        "/v1/focus/awareness/settings",
        params={"session_id": sid, "local_date": local_date},
    )
    assert settings_after_allow.status_code == 200
    allowlist_after = settings_after_allow.json()["allowlist"]
    assert allowlist_after.count("youtube.com") == 1

    # Non-false-alarm action must NOT persist tuning_hint.
    ignore_hint_res = client.post(
        "/v1/focus/awareness/checkin",
        json={
            "session_id": sid,
            "signal": "drowsy",
            "action": "im_fine",
            "tuning_hint": "should not be saved",
            "local_date": local_date,
        },
    )
    assert ignore_hint_res.status_code == 200
    assert ignore_hint_res.json()["tuning_hint_saved"] is False
    assert ignore_hint_res.json()["checkins_today"] == 5

    # false_alarm persists benign tuning_hint without incrementing checkins_today.
    false_alarm_res = client.post(
        "/v1/focus/awareness/checkin",
        json={
            "session_id": sid,
            "signal": "drowsy",
            "action": "false_alarm",
            "tuning_hint": "often reads with head down",
            "local_date": local_date,
        },
    )
    assert false_alarm_res.status_code == 200
    fa_body = false_alarm_res.json()
    _assert_safe_checkin_response(fa_body, expected_status="passed")
    assert fa_body["checkins_today"] == 5
    assert fa_body["tuning_hint_saved"] is True

    mems_res = client.get("/v1/memory", params={"session_id": sid})
    assert mems_res.status_code == 200
    tuning_mems = [m for m in mems_res.json()["memories"] if m["key"] == "focus_tuning_hint"]
    assert len(tuning_mems) == 1
    assert tuning_mems[0]["value"] == "often reads with head down"

    # distress_care returns empathetic care without penalties.
    distress_res = client.post(
        "/v1/focus/awareness/checkin",
        json={"session_id": sid, "signal": "distress_care", "local_date": local_date},
    )
    assert distress_res.status_code == 200
    distress_body = distress_res.json()
    _assert_safe_checkin_response(distress_body, expected_status="passed")
    assert distress_body["checkins_today"] == 6

    # Zero-penalty invariant: coins, streaks, and today_minutes remain completely untouched.
    after_res = client.get(
        "/v1/streaks",
        params={"session_id": sid, "local_date": local_date},
    )
    assert after_res.status_code == 200
    after = after_res.json()
    assert after["coins"] == baseline_coins
    assert after["current_streak"] == baseline_streak
    assert after["today_minutes"] == baseline_minutes


def test_checkin_fallback_when_api_key_missing_or_orchestrator_fails(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Missing key and provider exceptions both degrade gracefully to Tester-safe fallbacks."""
    sid = "checkin_fallback_student"
    monkeypatch.setenv("LLM_PROVIDER", "google")
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)

    missing_key_res = client.post(
        "/v1/focus/awareness/checkin",
        json={
            "session_id": sid,
            "signal": "site_check",
            "duration_sec": 185,
            "host": "youtube.com",
            "local_date": "2026-12-22",
        },
    )
    assert missing_key_res.status_code == 200
    missing_body = missing_key_res.json()
    _assert_safe_checkin_response(missing_body, expected_status="fallback")
    assert "youtube" in missing_body["dialogue"].lower()

    class _FailingOrchestrator:
        def run_focus_checkin_reaction(self, *_args: Any, **_kwargs: Any) -> Any:
            raise RuntimeError("Simulated provider outage")

    app.dependency_overrides[get_rebot_service] = lambda: RebotService(
        memory_repo=MemoryRepository(initialize=False),
        orchestrator=_FailingOrchestrator(),
    )
    try:
        outage_res = client.post(
            "/v1/focus/awareness/checkin",
            json={
                "session_id": sid,
                "signal": "distress_care",
                "local_date": "2026-12-22",
            },
        )
        assert outage_res.status_code == 200
        _assert_safe_checkin_response(outage_res.json(), expected_status="fallback")
    finally:
        app.dependency_overrides.clear()

    # Check all fallback dialogue variants for tone and current page names.
    for sig in (
        "cam_enabled",
        "drowsy",
        "eyes_closed",
        "yawning",
        "phone",
        "site_check",
        "tab_left",
        "head_turned",
        "away",
        "welcome_back",
        "drift_escalate",
        "false_alarm",
        "distress_care",
    ):
        for idx in range(3):
            line = _build_focus_checkin_fallback_dialogue(
                signal=sig,  # type: ignore[arg-type]
                host="youtube.com" if sig == "site_check" else None,
                action=None,
                minutes_studied_today=20,
                checkins_today=idx,
                drift_count=idx,
                tuning_hint="reads paper notes" if sig == "false_alarm" else None,
                offer_allowlist=False,
            )
            lowered = line.lower()
            for banned in SHAMING_PHRASES:
                assert banned not in lowered
            assert "focus & games" not in lowered
            assert "studio" not in lowered

    # Post-break drift escalates in order (#62): encouragement, a game, then a lighter topic.
    drift_steps = [
        _build_focus_checkin_fallback_dialogue(
            signal="drift_escalate",
            host=None,
            action=None,
            minutes_studied_today=20,
            checkins_today=2,
            drift_count=count,
            tuning_hint=None,
            offer_allowlist=False,
        )
        for count in (1, 2, 3)
    ]
    assert "already done a lot today" in drift_steps[0]
    assert "Games" in drift_steps[1]
    assert "lighter topic" in drift_steps[2]

    # allowlist_yes without host must not fall through to the generic check-in fallback.
    allow_no_host_line = _build_focus_checkin_fallback_dialogue(
        signal="site_check",
        host=None,
        action="allowlist_yes",
        minutes_studied_today=20,
        checkins_today=1,
        drift_count=0,
        tuning_hint=None,
        offer_allowlist=False,
    )
    assert "study site" in allow_no_host_line.lower()
    assert "everything okay?" not in allow_no_host_line.lower()


def test_quiz_generate_mock_missing_key_outage_and_validation(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """POST /v1/games/quiz/generate succeeds in mock mode, missing key, and outage fallbacks."""
    # 1. Mock mode
    mock_res = client.post(
        "/v1/games/quiz/generate",
        json={
            "session_id": "quiz_student",
            "topic": "Space & Planets",
            "count": 5,
            "difficulty": "mixed",
        },
    )
    assert mock_res.status_code == 200
    _assert_valid_quiz_response(mock_res.json(), expected_source="mock", expected_count=5)

    # 2. Missing live API key -> deterministic bundled fallback
    monkeypatch.setenv("LLM_PROVIDER", "google")
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    missing_res = client.post(
        "/v1/games/quiz/generate",
        json={"topic": "Algorithms", "count": 4, "difficulty": "easy"},
    )
    assert missing_res.status_code == 200
    _assert_valid_quiz_response(missing_res.json(), expected_source="fallback", expected_count=4)

    # 3. Simulated provider outage
    class _BrokenQuizOrchestrator:
        def run_quiz_questions_generate(self, *_args: Any, **_kwargs: Any) -> Any:
            raise TimeoutError("Simulated LLM timeout")

    app.dependency_overrides[get_rebot_service] = lambda: RebotService(
        memory_repo=MemoryRepository(initialize=False),
        orchestrator=_BrokenQuizOrchestrator(),
    )
    try:
        outage_res = client.post(
            "/v1/games/quiz/generate",
            json={"session_id": "quiz_student", "topic": "Math", "count": 3},
        )
        assert outage_res.status_code == 200
        _assert_valid_quiz_response(outage_res.json(), expected_source="fallback", expected_count=3)
    finally:
        app.dependency_overrides.clear()

    # 4. Malformed LLM payload triggers clean fallback instead of 500
    class _MalformedQuizOrchestrator:
        def run_quiz_questions_generate(self, *_args: Any, **_kwargs: Any) -> Any:
            return {
                "topic": "History",
                "source": "llm",
                "questions": [
                    {
                        "id": "bad_1",
                        "prompt": "Broken question?",
                        "options": ["Only one"],
                        "correct_index": 5,
                        "explanation": "Invalid.",
                    }
                ],
            }

    app.dependency_overrides[get_rebot_service] = lambda: RebotService(
        memory_repo=MemoryRepository(initialize=False),
        orchestrator=_MalformedQuizOrchestrator(),
    )
    try:
        bad_llm_res = client.post(
            "/v1/games/quiz/generate",
            json={"session_id": "quiz_student", "topic": "History", "count": 4},
        )
        assert bad_llm_res.status_code == 200
        _assert_valid_quiz_response(
            bad_llm_res.json(),
            expected_source="fallback",
            expected_count=4,
        )
    finally:
        app.dependency_overrides.clear()

    # 5. Request schema validation (422)
    assert client.post("/v1/games/quiz/generate", json={"topic": "   "}).status_code == 422
    assert client.post("/v1/games/quiz/generate", json={"topic": "x" * 81}).status_code == 422
    assert (
        client.post("/v1/games/quiz/generate", json={"topic": "Math", "count": 0}).status_code
        == 422
    )
    assert (
        client.post("/v1/games/quiz/generate", json={"topic": "Math", "count": 13}).status_code
        == 422
    )
    assert (
        client.post(
            "/v1/games/quiz/generate",
            json={"topic": "Math", "difficulty": "impossible"},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/v1/games/quiz/generate",
            json={"topic": "Math", "screenshot": "nope"},
        ).status_code
        == 422
    )


def test_env_overrides_for_game_and_focus_cam_coins(
    client: TestClient,
    e2e_db_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """GAME_COMPLETION_COINS and FOCUS_CAM_BONUS_COINS env overrides work and stay non-negative."""
    sid = "env_coins_student"
    local_date = "2026-12-22"
    monkeypatch.setenv("GAME_COMPLETION_COINS", "8")
    monkeypatch.setenv("FOCUS_CAM_BONUS_COINS", "7")

    game_res = client.post(
        "/v1/games/result",
        json={
            "session_id": sid,
            "game_type": "star_match",
            "won": True,
            "score": 100,
            "rounds": 10,
            "local_date": local_date,
        },
    )
    assert game_res.status_code == 201
    assert game_res.json()["coins_earned"] == 8

    # Negative env var values are ignored so coins are never deducted (positive-only invariant).
    monkeypatch.setenv("GAME_COMPLETION_COINS", "-10")
    game_res_2 = client.post(
        "/v1/games/result",
        json={
            "session_id": sid,
            "game_type": "quiz_dash",
            "won": True,
            "score": 80,
            "rounds": 8,
            "local_date": local_date,
        },
    )
    assert game_res_2.status_code == 201
    assert game_res_2.json()["coins_earned"] == 5

    # FOCUS_CAM_BONUS_COINS applies on completed sprint with focus_cam_active=True.
    start = client.post(
        "/v1/focus/start",
        json={"session_id": sid, "duration_sec": 25 * 60, "topic": "Chemistry"},
    )
    assert start.status_code == 201
    focus_id = start.json()["focus_id"]
    past_start = (
        (datetime.now(UTC) - timedelta(minutes=25, seconds=5))
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )
    with db_session(e2e_db_path) as conn:
        conn.execute(
            "UPDATE focus_sessions SET started_at = ? WHERE id = ?", (past_start, focus_id)
        )
    complete = client.post(
        "/v1/focus/complete",
        json={
            "session_id": sid,
            "focus_id": focus_id,
            "completed": True,
            "focus_cam_active": True,
            "local_date": local_date,
        },
    )
    assert complete.status_code == 200
    assert complete.json()["reward_summary"]["coins_earned"] == 27


def test_delete_memory_clears_awareness_games_and_hints(client: TestClient) -> None:
    """DELETE /v1/memory?session_id=... wipes settings, check-ins, tuning hints, and scores."""
    sid = "wipe_all_student"
    local_date = "2026-12-22"

    assert (
        client.put(
            "/v1/focus/awareness/settings",
            json={
                "session_id": sid,
                "focus_cam_enabled": True,
                "screen_watch_enabled": True,
                "allowlist": ["khanacademy.org", "youtube.com"],
                "local_date": local_date,
            },
        ).status_code
        == 200
    )

    assert (
        client.post(
            "/v1/focus/awareness/checkin",
            json={
                "session_id": sid,
                "signal": "drowsy",
                "duration_sec": 95,
                "local_date": local_date,
            },
        ).status_code
        == 200
    )

    assert (
        client.post(
            "/v1/focus/awareness/checkin",
            json={
                "session_id": sid,
                "signal": "drowsy",
                "action": "false_alarm",
                "tuning_hint": "reads textbook on desk",
                "local_date": local_date,
            },
        ).status_code
        == 200
    )

    assert (
        client.post(
            "/v1/games/result",
            json={
                "session_id": sid,
                "game_type": "quiz_dash",
                "won": True,
                "score": 90,
                "rounds": 8,
                "local_date": local_date,
            },
        ).status_code
        == 201
    )

    del_res = client.delete("/v1/memory", params={"session_id": sid})
    assert del_res.status_code == 200
    assert del_res.json()["deleted_count"] >= 1

    # Verify full clean reset.
    settings_after = client.get(
        "/v1/focus/awareness/settings",
        params={"session_id": sid, "local_date": local_date},
    ).json()
    assert settings_after["focus_cam_enabled"] is False
    assert settings_after["screen_watch_enabled"] is False
    assert settings_after["checkins_today"] == 0
    assert "youtube.com" not in settings_after["allowlist"]

    scores_after = client.get("/v1/games/high-scores", params={"session_id": sid}).json()
    assert scores_after["scores"] == {}

    mems_after = client.get("/v1/memory", params={"session_id": sid}).json()
    assert mems_after["memories"] == []

    streaks_after = client.get(
        "/v1/streaks",
        params={"session_id": sid, "local_date": local_date},
    ).json()
    assert streaks_after["coins"] == 0
    assert streaks_after["today_minutes"] == 0


def test_allowlisting_a_blocklisted_host_removes_it_from_the_blocklist(client: TestClient) -> None:
    """After "Yes, allowlist it", a default-blocklisted site is a study site only."""
    sid = "e2e_allowlist_blocked_host"
    settings_before = client.get("/v1/focus/awareness/settings", params={"session_id": sid}).json()
    assert "reddit.com" in settings_before["blocklist"]

    res = client.post(
        "/v1/focus/awareness/checkin",
        json={
            "session_id": sid,
            "signal": "site_check",
            "host": "reddit.com",
            "action": "allowlist_yes",
        },
    )
    assert res.status_code == 200
    assert "Reddit" in res.json()["dialogue"]

    settings_after = client.get("/v1/focus/awareness/settings", params={"session_id": sid}).json()
    assert settings_after["allowlist"].count("reddit.com") == 1
    assert "reddit.com" not in settings_after["blocklist"]
    # The rest of the blocklist is untouched.
    assert [h for h in settings_before["blocklist"] if h != "reddit.com"] == settings_after[
        "blocklist"
    ]

    # Accepting again changes nothing.
    client.post(
        "/v1/focus/awareness/checkin",
        json={
            "session_id": sid,
            "signal": "site_check",
            "host": "reddit.com",
            "action": "allowlist_yes",
        },
    )
    again = client.get("/v1/focus/awareness/settings", params={"session_id": sid}).json()
    assert again["allowlist"] == settings_after["allowlist"]
    assert again["blocklist"] == settings_after["blocklist"]


@pytest.mark.parametrize(
    ("field", "limit"),
    [
        ("checkins_today", 1000),
        ("minutes_studied_today", 1440),
        ("drift_count", 1000),
        ("study_confirmations_for_host", 1000),
    ],
)
def test_checkin_counters_are_bounded(client: TestClient, field: str, limit: int) -> None:
    """Counters accept a real day's values and reject absurd ones with 422 (nothing saved)."""
    sid = f"e2e_bounds_{field}"
    base = {"session_id": sid, "signal": "drowsy"}
    assert (
        client.post("/v1/focus/awareness/checkin", json={**base, field: limit}).status_code == 200
    )
    rejected = client.post("/v1/focus/awareness/checkin", json={**base, field: limit + 1})
    assert rejected.status_code == 422
    settings = client.get("/v1/focus/awareness/settings", params={"session_id": sid}).json()
    assert settings["checkins_today"] == 1  # only the accepted call counted


def test_checkin_button_reply_acknowledges_the_answer(client: TestClient) -> None:
    """The reply to "Short rest" / "I'm fine" isn't the check-in question again (#61)."""
    sid = "e2e_checkin_button_reply"
    asked = client.post("/v1/focus/awareness/checkin", json={"session_id": sid, "signal": "away"})
    assert asked.status_code == 200
    question = asked.json()["dialogue"]
    assert [q["id"] for q in asked.json()["quick_replies"]] == [
        "im_fine",
        "short_rest",
        "not_now",
        "false_alarm",
    ]

    rest = client.post(
        "/v1/focus/awareness/checkin",
        json={"session_id": sid, "signal": "away", "action": "short_rest"},
    )
    assert rest.status_code == 200
    body = rest.json()
    assert body["dialogue"] != question
    assert "?" not in body["dialogue"]
    assert "back" in body["dialogue"]
    assert body["quick_replies"] == []

    fine = client.post(
        "/v1/focus/awareness/checkin",
        json={"session_id": sid, "signal": "drowsy", "action": "im_fine"},
    )
    assert "quiet" in fine.json()["dialogue"]
    # Answers don't count as new check-ins.
    assert fine.json()["checkins_today"] == asked.json()["checkins_today"]


def test_allowlist_offer_line_matches_its_buttons(client: TestClient) -> None:
    """When the buttons offer the allowlist, REBOT's line asks about it too."""
    response = client.post(
        "/v1/focus/awareness/checkin",
        json={
            "session_id": "e2e_offer_line",
            "signal": "site_check",
            "host": "youtube.com",
            "action": "studying",
            "study_confirmations_for_host": 2,
        },
    )
    body = response.json()
    assert body["offer_allowlist"] is True
    assert [q["id"] for q in body["quick_replies"]] == ["allowlist_yes", "allowlist_no"]
    assert "allowlist" in body["dialogue"]
