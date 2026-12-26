"""End-to-end tests for Issue #43 (PR-24): Store & Streak integration with RebotService."""

from __future__ import annotations

import json
import sys
from collections.abc import AsyncIterator, Iterator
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
from app.repositories.store_repo import StoreRepository, credit_coins_on_conn  # noqa: E402
from app.repositories.streaks_repo import StreaksRepository  # noqa: E402
from app.routers.chat import get_rebot_service  # noqa: E402
from app.schemas.chat import SAFE_FALLBACK_BEHAVIOR, BehaviorJSON  # noqa: E402
from app.services.rebot_service import (  # noqa: E402
    RebotService,
    _InMemoryFallbackRepository,
)


@pytest.fixture()
def e2e_db_path(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Isolate SQLite DB, enable mock LLM, and allow pinned local dates for streak tests."""
    db_file = tmp_path / "rebot_store_streaks_e2e.db"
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


def _assert_valid_reaction(reaction: dict[str, Any] | None, *, expected_status: str) -> None:
    assert reaction is not None, "Expected reaction payload to be present"
    assert reaction["validation_status"] == expected_status
    assert reaction["dialogue"]
    behavior = BehaviorJSON.model_validate(reaction["behavior"])
    assert behavior.dialogue == reaction["dialogue"]
    check = validate_behavior(reaction["behavior"])
    assert check.passed is True, f"Tester rejected reaction behavior: {check.errors}"


def _run_active_sprint(
    client: TestClient,
    db_path: Path,
    *,
    session_id: str,
    minutes: int,
    local_date: str,
    topic: str = "Linear Algebra",
) -> dict[str, Any]:
    duration_sec = minutes * 60
    start_res = client.post(
        "/v1/focus/start",
        json={"session_id": session_id, "duration_sec": duration_sec, "topic": topic},
    )
    assert start_res.status_code == 201
    focus_id = start_res.json()["focus_id"]

    started_dt = datetime.now(UTC) - timedelta(seconds=duration_sec)
    started_iso = started_dt.isoformat(timespec="milliseconds").replace("+00:00", "Z")
    with db_session(db_path) as conn:
        conn.execute(
            "UPDATE focus_sessions SET started_at = ? WHERE id = ?",
            (started_iso, focus_id),
        )

    complete_res = client.post(
        "/v1/focus/complete",
        json={
            "session_id": session_id,
            "focus_id": focus_id,
            "completed": True,
            "local_date": local_date,
        },
    )
    assert complete_res.status_code == 200
    return complete_res.json()


def _parse_sse_events(raw_text: str) -> list[tuple[str, dict[str, Any]]]:
    events: list[tuple[str, dict[str, Any]]] = []
    for block in raw_text.strip().split("\n\n"):
        if not block.strip():
            continue
        event_name = ""
        data_lines: list[str] = []
        for line in block.splitlines():
            if line.startswith("event:"):
                event_name = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data_lines.append(line.split(":", 1)[1].strip())
        assert event_name and data_lines
        events.append((event_name, json.loads("\n".join(data_lines))))
    return events


def _sample_ok_result(dialogue: str, behavior_id: str = "beh_spy_01") -> dict[str, Any]:
    behavior = SAFE_FALLBACK_BEHAVIOR.model_copy(
        update={"behavior_id": behavior_id, "name": behavior_id, "dialogue": dialogue}
    ).model_dump()
    return {
        "dialogue": dialogue,
        "behavior": behavior,
        "validation_status": "passed",
        "retry_count": 0,
        "trace": [],
        "memory_updates": [],
    }


def test_full_student_journey_focus_streaks_milestones_store_and_proactive(
    client: TestClient,
    e2e_db_path: Path,
) -> None:
    """Exercise full Focus -> Streak -> Milestone -> Store -> Proactive -> Chat E2E loop."""
    sid = "aarav_e2e_journey"

    # Seed student name memory so personalized greetings shine.
    mem_res = client.post(
        "/v1/memory",
        json={"session_id": sid, "category": "profile", "key": "name", "value": "Aarav"},
    )
    assert mem_res.status_code == 201

    # Anchor the 7-day sequence on UTC today so GET /v1/proactive (no local_date) sees Day 7 live.
    today = datetime.now(UTC).date()
    d = [(today - timedelta(days=offset)).isoformat() for offset in range(6, -1, -1)]
    rest_day_1 = (today + timedelta(days=1)).isoformat()
    rest_day_2 = (today + timedelta(days=2)).isoformat()
    comeback_day = (today + timedelta(days=7)).isoformat()
    rebuild_day_2 = (today + timedelta(days=8)).isoformat()
    rebuild_day_3 = (today + timedelta(days=9)).isoformat()

    # 1. Focus sprints accumulate across local day: 25m -> 42m -> 60m.
    s1 = _run_active_sprint(client, e2e_db_path, session_id=sid, minutes=25, local_date=d[0])
    r1 = s1["reward_summary"]
    assert r1["coins_earned"] == 20
    assert r1["today_minutes"] == 25
    assert r1["daily_goal_just_completed"] is False
    _assert_valid_reaction(r1["reaction"], expected_status="passed")
    assert "25 of 60" in r1["reaction"]["dialogue"]

    s2 = _run_active_sprint(client, e2e_db_path, session_id=sid, minutes=17, local_date=d[0])
    r2 = s2["reward_summary"]
    assert r2["today_minutes"] == 42
    _assert_valid_reaction(r2["reaction"], expected_status="passed")
    assert "42 of 60" in r2["reaction"]["dialogue"]
    assert "18" in r2["reaction"]["dialogue"]

    s3 = _run_active_sprint(client, e2e_db_path, session_id=sid, minutes=18, local_date=d[0])
    r3 = s3["reward_summary"]
    assert r3["today_minutes"] == 60
    assert r3["daily_goal_just_completed"] is True
    assert r3["streak"] == 1
    _assert_valid_reaction(r3["reaction"], expected_status="passed")
    assert "day 1" in r3["reaction"]["dialogue"].lower()

    # Days 2..3 -> Day 3 milestone (+50 bonus coins).
    _run_active_sprint(client, e2e_db_path, session_id=sid, minutes=60, local_date=d[1])
    day3 = _run_active_sprint(client, e2e_db_path, session_id=sid, minutes=60, local_date=d[2])
    assert day3["reward_summary"]["milestone_reached"] == 3
    assert day3["reward_summary"]["milestone_bonus_coins"] == 50
    _assert_valid_reaction(day3["reward_summary"]["reaction"], expected_status="passed")
    assert "day 3" in day3["reward_summary"]["reaction"]["dialogue"].lower()
    assert "50" in day3["reward_summary"]["reaction"]["dialogue"]

    # Days 4..7 -> Day 7 milestone (+120 bonus coins + 1 freeze).
    for day in d[3:6]:
        _run_active_sprint(client, e2e_db_path, session_id=sid, minutes=60, local_date=day)
    day7 = _run_active_sprint(client, e2e_db_path, session_id=sid, minutes=60, local_date=d[6])
    r7 = day7["reward_summary"]
    assert r7["streak"] == 7
    assert r7["milestone_reached"] == 7
    assert r7["milestone_bonus_coins"] == 120
    assert r7["freeze_earned"] == 1
    assert r7["freezes_available"] == 1
    _assert_valid_reaction(r7["reaction"], expected_status="passed")
    assert "day 7" in r7["reaction"]["dialogue"].lower()
    assert "120" in r7["reaction"]["dialogue"]
    assert "streak freeze" in r7["reaction"]["dialogue"].lower()

    coins_before_store = r7["total_coins"]

    # 2. On-demand nudge for unaffordable item does not mutate wallet/wardrobe.
    nudge_res = client.post(
        "/v1/store/react",
        json={"session_id": sid, "kind": "too_expensive_nudge", "item_id": "body_galaxy_suit"},
    )
    assert nudge_res.status_code == 200
    _assert_valid_reaction(nudge_res.json(), expected_status="passed")
    needed = 600 - coins_before_store
    assert str(needed) in nudge_res.json()["dialogue"]
    assert (
        client.get("/v1/store/state", params={"session_id": sid}).json()["coins"]
        == coins_before_store
    )

    # 3. Purchase Star Halo (120) -> atomic deduction, auto-equip, celebration, 409 on dup.
    buy_res = client.post("/v1/store/buy", json={"session_id": sid, "item_id": "helm_star"})
    assert buy_res.status_code == 200
    buy_data = buy_res.json()
    assert buy_data["coins"] == coins_before_store - 120
    assert "helm_star" in buy_data["owned_items"]
    assert buy_data["equipped_items"]["head"] == "helm_star"
    _assert_valid_reaction(buy_data["reaction"], expected_status="passed")
    assert "ooh, i love" in buy_data["reaction"]["dialogue"].lower()
    assert "thank you" in buy_data["reaction"]["dialogue"].lower()

    # Duplicate buy rejected with 409 (balance untouched).
    dup_res = client.post("/v1/store/buy", json={"session_id": sid, "item_id": "helm_star"})
    assert dup_res.status_code == 409
    assert (
        client.get("/v1/store/state", params={"session_id": sid}).json()["coins"]
        == coins_before_store - 120
    )

    # Buy Scholar Beanie (90) then re-equip Star Halo for free with playful equip reaction.
    beanie_res = client.post(
        "/v1/store/buy", json={"session_id": sid, "item_id": "helm_scholar_beanie"}
    )
    assert beanie_res.status_code == 200
    assert beanie_res.json()["replaced_item_id"] == "helm_star"
    coins_after_two_buys = beanie_res.json()["coins"]

    equip_res = client.post("/v1/store/equip", json={"session_id": sid, "item_id": "helm_star"})
    assert equip_res.status_code == 200
    equip_data = equip_res.json()
    assert equip_data["coins"] == coins_after_two_buys
    assert equip_data["equipped_items"]["head"] == "helm_star"
    _assert_valid_reaction(equip_data["reaction"], expected_status="passed")
    assert "star halo" in equip_data["reaction"]["dialogue"].lower()

    # Persisted across fresh repository instances.
    fresh_store = StoreRepository(db_path=e2e_db_path, initialize=False)
    fresh_streaks = StreaksRepository(db_path=e2e_db_path, initialize=False)
    reloaded_store = fresh_store.get_state(sid)
    assert reloaded_store.coins == coins_after_two_buys
    assert reloaded_store.owned_items == ["helm_star", "helm_scholar_beanie"]
    assert reloaded_store.equipped_items["head"] == "helm_star"
    assert fresh_streaks.get_status(session_id=sid, local_date=d[6]).current_streak == 7

    # 4. Proactive greeting & chat reflect streak and worn outfit.
    proactive_res = client.get("/v1/proactive", params={"session_id": sid})
    assert proactive_res.status_code == 200
    proactive = proactive_res.json()
    assert proactive["is_returning_user"] is True
    assert proactive["validation_status"] == "passed"
    assert "star halo" in proactive["dialogue"].lower()
    assert "day 7 streak" in proactive["dialogue"].lower()
    assert validate_behavior(proactive["behavior"]).passed is True

    chat_res = client.post(
        "/v1/chat",
        json={
            "session_id": sid,
            "message": "Let's do a quick review!",
            "context": {"local_date": d[6]},
        },
    )
    assert chat_res.status_code == 200
    assert "day 7 streak" in chat_res.json()["dialogue"].lower()

    stream_res = client.post(
        "/v1/chat/stream",
        json={
            "session_id": sid,
            "message": "Quiz me!",
            "context": {"local_date": d[6]},
        },
    )
    assert stream_res.status_code == 200
    events = _parse_sse_events(stream_res.text)
    behavior_event = next(payload for name, payload in events if name == "behavior")
    assert "day 7 streak" in behavior_event["dialogue"].lower()

    # 5. Rest day returns supportive reaction; second rest day in 7d returns 409.
    rest_res = client.post(
        "/v1/streaks/rest-day",
        json={"session_id": sid, "local_date": rest_day_1},
    )
    assert rest_res.status_code == 200
    _assert_valid_reaction(rest_res.json()["reaction"], expected_status="passed")
    assert "protected" in rest_res.json()["reaction"]["dialogue"].lower()
    assert (
        client.post(
            "/v1/streaks/rest-day",
            json={"session_id": sid, "local_date": rest_day_2},
        ).status_code
        == 409
    )

    # 6. Uncovered gap -> comeback bonus (+15) & no duplicate milestone 3 farming.
    comeback = _run_active_sprint(
        client, e2e_db_path, session_id=sid, minutes=60, local_date=comeback_day
    )
    assert comeback["reward_summary"]["streak"] == 1
    assert comeback["reward_summary"]["comeback_bonus"] == 15
    _assert_valid_reaction(comeback["reward_summary"]["reaction"], expected_status="passed")
    assert "15" in comeback["reward_summary"]["reaction"]["dialogue"]

    _run_active_sprint(client, e2e_db_path, session_id=sid, minutes=60, local_date=rebuild_day_2)
    repeat_day3 = _run_active_sprint(
        client, e2e_db_path, session_id=sid, minutes=60, local_date=rebuild_day_3
    )
    assert repeat_day3["reward_summary"]["streak"] == 3
    assert repeat_day3["reward_summary"]["milestone_reached"] is None
    assert repeat_day3["reward_summary"]["milestone_bonus_coins"] == 0
    _assert_valid_reaction(repeat_day3["reward_summary"]["reaction"], expected_status="passed")


def test_delete_memory_clears_wallet_items_and_streaks_scoped_to_session(
    client: TestClient,
    e2e_db_path: Path,
) -> None:
    """DELETE /v1/memory?session_id=... clears economy & streaks without affecting others."""
    for sid, item_id in (("sess_clear", "helm_star"), ("sess_keep", "face_star_visor")):
        _run_active_sprint(client, e2e_db_path, session_id=sid, minutes=60, local_date="2026-12-20")
        with db_session(e2e_db_path) as conn:
            credit_coins_on_conn(
                conn, session_id=sid, delta=200, reason="test_seed", reference_id="seed"
            )
        buy = client.post("/v1/store/buy", json={"session_id": sid, "item_id": item_id})
        assert buy.status_code == 200

    del_res = client.delete("/v1/memory", params={"session_id": "sess_clear"})
    assert del_res.status_code == 200

    cleared_store = client.get("/v1/store/state", params={"session_id": "sess_clear"}).json()
    assert cleared_store["coins"] == 0
    assert cleared_store["owned_items"] == []
    assert all(v is None for v in cleared_store["equipped_items"].values())

    cleared_streak = client.get(
        "/v1/streaks", params={"session_id": "sess_clear", "local_date": "2026-12-20"}
    ).json()
    assert cleared_streak["current_streak"] == 0
    assert cleared_streak["today_minutes"] == 0
    assert cleared_streak["coins"] == 0

    kept_store = client.get("/v1/store/state", params={"session_id": "sess_keep"}).json()
    assert kept_store["coins"] == 198  # 48 focus coins + 200 seed - 50 visor
    assert kept_store["owned_items"] == ["face_star_visor"]
    assert kept_store["equipped_items"]["face"] == "face_star_visor"

    kept_streak = client.get(
        "/v1/streaks", params={"session_id": "sess_keep", "local_date": "2026-12-20"}
    ).json()
    assert kept_streak["current_streak"] == 1
    assert kept_streak["today_minutes"] == 60


def test_store_react_validation_and_unknown_item(client: TestClient) -> None:
    assert (
        client.post(
            "/v1/store/react",
            json={"session_id": "s1", "kind": "purchase", "item_id": "does_not_exist"},
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/v1/store/react",
            json={"session_id": "s1", "kind": "invalid_kind", "item_id": "helm_star"},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/v1/store/react",
            json={"session_id": "   ", "kind": "equip", "item_id": "helm_star"},
        ).status_code
        == 422
    )


def test_fresh_zero_session_proactive_keeps_onboarding_greeting(client: TestClient) -> None:
    res = client.get("/v1/proactive", params={"session_id": "brand_new_student"})
    assert res.status_code == 200
    data = res.json()
    assert data["is_returning_user"] is False
    assert data["validation_status"] == "passed"
    assert "what are we tackling today" in data["dialogue"].lower()


def test_offline_no_key_and_orchestrator_error_fallback_safely(
    e2e_db_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Missing LLM API keys and orchestrator exceptions still return valid fallback reactions."""
    monkeypatch.setenv("LLM_PROVIDER", "google")
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    sid = "offline_rewards_user"

    with TestClient(app) as offline_client:
        with db_session(e2e_db_path) as conn:
            credit_coins_on_conn(
                conn, session_id=sid, delta=300, reason="test_seed", reference_id="seed"
            )

        buy_res = offline_client.post(
            "/v1/store/buy", json={"session_id": sid, "item_id": "helm_star"}
        )
        assert buy_res.status_code == 200
        _assert_valid_reaction(buy_res.json()["reaction"], expected_status="fallback")

        equip_res = offline_client.post(
            "/v1/store/equip", json={"session_id": sid, "item_id": "helm_star"}
        )
        assert equip_res.status_code == 200
        _assert_valid_reaction(equip_res.json()["reaction"], expected_status="fallback")

        nudge_res = offline_client.post(
            "/v1/store/react",
            json={"session_id": sid, "kind": "too_expensive_nudge", "item_id": "body_galaxy_suit"},
        )
        assert nudge_res.status_code == 200
        _assert_valid_reaction(nudge_res.json(), expected_status="fallback")
        assert "420" in nudge_res.json()["dialogue"]

        sprint = _run_active_sprint(
            offline_client, e2e_db_path, session_id=sid, minutes=25, local_date="2026-12-20"
        )
        _assert_valid_reaction(sprint["reward_summary"]["reaction"], expected_status="fallback")

        rest = offline_client.post(
            "/v1/streaks/rest-day", json={"session_id": sid, "local_date": "2026-12-20"}
        )
        assert rest.status_code == 200
        _assert_valid_reaction(rest.json()["reaction"], expected_status="fallback")

    # Orchestrator raising RuntimeError also degrades cleanly to SAFE_FALLBACK_BEHAVIOR.
    class BoomOrchestrator:
        def run_store_reaction(self, *_args: Any, **_kwargs: Any) -> Any:
            raise RuntimeError("boom")

        def run_streak_reaction(self, *_args: Any, **_kwargs: Any) -> Any:
            raise RuntimeError("boom")

    app.dependency_overrides[get_rebot_service] = lambda: RebotService(
        memory_repo=MemoryRepository(db_path=e2e_db_path, initialize=False),
        orchestrator=BoomOrchestrator(),
    )
    try:
        with TestClient(app) as boom_client:
            boom_react = boom_client.post(
                "/v1/store/react",
                json={"session_id": sid, "kind": "equip", "item_id": "helm_star"},
            )
            assert boom_react.status_code == 200
            _assert_valid_reaction(boom_react.json(), expected_status="fallback")

            boom_sprint = _run_active_sprint(
                boom_client, e2e_db_path, session_id=sid, minutes=25, local_date="2026-12-20"
            )
            _assert_valid_reaction(
                boom_sprint["reward_summary"]["reaction"], expected_status="fallback"
            )
    finally:
        app.dependency_overrides.clear()


def test_focus_cancel_and_duplicate_complete_omit_reward_summary(
    client: TestClient,
    e2e_db_path: Path,
) -> None:
    sid = "cancel_dup_user"
    start_cancel = client.post(
        "/v1/focus/start", json={"session_id": sid, "duration_sec": 300}
    ).json()
    cancelled = client.post(
        "/v1/focus/complete",
        json={"session_id": sid, "focus_id": start_cancel["focus_id"], "completed": False},
    )
    assert cancelled.status_code == 200
    assert "reward_summary" not in cancelled.json()

    start_done = client.post("/v1/focus/start", json={"session_id": sid, "duration_sec": 60}).json()
    first = client.post(
        "/v1/focus/complete",
        json={
            "session_id": sid,
            "focus_id": start_done["focus_id"],
            "completed": True,
            "local_date": "2026-12-20",
        },
    )
    assert first.status_code == 200
    assert "reward_summary" in first.json()

    duplicate = client.post(
        "/v1/focus/complete",
        json={
            "session_id": sid,
            "focus_id": start_done["focus_id"],
            "completed": True,
            "local_date": "2026-12-20",
        },
    )
    assert duplicate.status_code == 200
    assert "reward_summary" not in duplicate.json()


class SpyContextOrchestrator:
    """Captures store_context and streak_context forwarded by RebotService."""

    def __init__(self) -> None:
        self.turn_kwargs: list[dict[str, Any]] = []
        self.stream_kwargs: list[dict[str, Any]] = []
        self.proactive_kwargs: list[dict[str, Any]] = []

    def run_turn(
        self,
        payload: Any,
        *,
        store_context: dict[str, Any] | None = None,
        streak_context: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        self.turn_kwargs.append(
            {
                "payload_store": payload.store_context,
                "payload_streak": payload.streak_context,
                "store_context": store_context,
                "streak_context": streak_context,
            }
        )
        return _sample_ok_result("ok")

    async def stream_turn(
        self,
        payload: Any,
        *,
        store_context: dict[str, Any] | None = None,
        streak_context: dict[str, Any] | None = None,
    ) -> AsyncIterator[dict[str, Any]]:
        self.stream_kwargs.append(
            {
                "payload_store": payload.store_context,
                "payload_streak": payload.streak_context,
                "store_context": store_context,
                "streak_context": streak_context,
            }
        )
        yield _sample_ok_result("stream ok")

    def run_proactive_greeting(
        self,
        _memories: list[dict[str, Any]],
        _personality_state: dict[str, Any],
        _time_of_day: str | None = None,
        *,
        store_context: dict[str, Any] | None = None,
        streak_context: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        self.proactive_kwargs.append(
            {"store_context": store_context, "streak_context": streak_context}
        )
        return _sample_ok_result("proactive ok")


def test_rebot_service_forwards_economy_context_and_isolates_in_memory_repo(
    e2e_db_path: Path,
) -> None:
    sid = "spy_economy_user"
    today_iso = datetime.now(UTC).date().isoformat()
    with TestClient(app) as seed_client:
        _run_active_sprint(
            seed_client, e2e_db_path, session_id=sid, minutes=60, local_date=today_iso
        )
        with db_session(e2e_db_path) as conn:
            credit_coins_on_conn(
                conn, session_id=sid, delta=160, reason="test_seed", reference_id="seed"
            )
        assert (
            seed_client.post(
                "/v1/store/buy", json={"session_id": sid, "item_id": "helm_star"}
            ).status_code
            == 200
        )

    spy = SpyContextOrchestrator()
    app.dependency_overrides[get_rebot_service] = lambda: RebotService(
        memory_repo=MemoryRepository(db_path=e2e_db_path, initialize=False),
        orchestrator=spy,
    )
    try:
        with TestClient(app) as spy_client:
            assert spy_client.get("/v1/proactive", params={"session_id": sid}).status_code == 200
            assert (
                spy_client.post(
                    "/v1/chat",
                    json={
                        "session_id": sid,
                        "message": "Hi!",
                        "context": {"local_date": today_iso},
                    },
                ).status_code
                == 200
            )
            assert (
                spy_client.post(
                    "/v1/chat/stream",
                    json={
                        "session_id": sid,
                        "message": "Hi!",
                        "context": {"local_date": today_iso},
                    },
                ).status_code
                == 200
            )

            expected_worn = [{"slot": "head", "item_id": "helm_star", "name": "Star Halo"}]
            for captured in (spy.proactive_kwargs[0], spy.turn_kwargs[0], spy.stream_kwargs[0]):
                assert captured["store_context"]["coins"] == 88  # 48 focus + 160 seed - 120 helm
                assert captured["store_context"]["worn_items"] == expected_worn
                assert captured["store_context"]["nearest_item"]["coins_needed"] > 0
                assert captured["streak_context"]["current_streak"] == 1
                assert captured["streak_context"]["longest_streak"] == 1
                assert captured["streak_context"]["daily_goal_minutes"] == 60
                assert captured["streak_context"]["streak_broken"] is False
    finally:
        app.dependency_overrides.clear()

    # In-memory fallback repo must NOT attach to SQLite on disk.
    in_mem_spy = SpyContextOrchestrator()
    app.dependency_overrides[get_rebot_service] = lambda: RebotService(
        memory_repo=_InMemoryFallbackRepository(),
        orchestrator=in_mem_spy,
    )
    try:
        with TestClient(app) as mem_client:
            assert mem_client.get("/v1/proactive", params={"session_id": sid}).status_code == 200
            assert in_mem_spy.proactive_kwargs[0]["store_context"] is None
            assert in_mem_spy.proactive_kwargs[0]["streak_context"] is None
    finally:
        app.dependency_overrides.clear()


def test_reaction_timeout_and_broken_streak_context(e2e_db_path: Path) -> None:
    import asyncio

    # 1. Slow reaction orchestrator falls back using reaction_timeout_sec (not llm_timeout_sec).
    class SlowReactionOrchestrator:
        async def run_store_reaction(
            self,
            _event: dict[str, Any],
            _memories: list[dict[str, Any]],
            _personality_state: dict[str, Any],
        ) -> dict[str, Any]:
            await asyncio.sleep(2.0)
            return _sample_ok_result("too late")

        async def run_streak_reaction(
            self,
            _event: dict[str, Any],
            _memories: list[dict[str, Any]],
            _personality_state: dict[str, Any],
        ) -> dict[str, Any]:
            await asyncio.sleep(2.0)
            return _sample_ok_result("too late")

    service = RebotService(
        memory_repo=MemoryRepository(db_path=e2e_db_path, initialize=True),
        orchestrator=SlowReactionOrchestrator(),
        llm_timeout_sec=30.0,
        reaction_timeout_sec=0.05,
    )
    app.dependency_overrides[get_rebot_service] = lambda: service
    try:
        with TestClient(app) as slow_client:
            react_res = slow_client.post(
                "/v1/store/react",
                json={
                    "session_id": "timeout_user",
                    "kind": "too_expensive_nudge",
                    "item_id": "helm_star",
                },
            )
            assert react_res.status_code == 200
            _assert_valid_reaction(react_res.json(), expected_status="fallback")

            streak_reaction = asyncio.run(
                service.generate_streak_reaction(
                    session_id="timeout_user",
                    reward_summary={
                        "coins_earned": 20,
                        "today_minutes": 25,
                        "daily_goal_minutes": 60,
                        "streak": 0,
                    },
                )
            )
            _assert_valid_reaction(streak_reaction.model_dump(), expected_status="fallback")
    finally:
        app.dependency_overrides.clear()

    # 2. Broken streak exposes streak_broken=True to orchestrator and fallback greeting.
    sid = "broken_streak_user"
    three_days_ago = (datetime.now(UTC).date() - timedelta(days=3)).isoformat()
    with TestClient(app) as seed_client:
        _run_active_sprint(
            seed_client,
            e2e_db_path,
            session_id=sid,
            minutes=60,
            local_date=three_days_ago,
        )

    spy = SpyContextOrchestrator()
    app.dependency_overrides[get_rebot_service] = lambda: RebotService(
        memory_repo=MemoryRepository(db_path=e2e_db_path, initialize=False),
        orchestrator=spy,
    )
    try:
        with TestClient(app) as spy_client:
            assert spy_client.get("/v1/proactive", params={"session_id": sid}).status_code == 200
            assert spy.proactive_kwargs[0]["streak_context"]["streak_broken"] is True
            assert spy.proactive_kwargs[0]["streak_context"]["current_streak"] == 0
    finally:
        app.dependency_overrides.clear()

    app.dependency_overrides[get_rebot_service] = lambda: RebotService(
        memory_repo=MemoryRepository(db_path=e2e_db_path, initialize=False),
        orchestrator=None,
    )
    try:
        with TestClient(app) as fb_client:
            proactive = fb_client.get("/v1/proactive", params={"session_id": sid})
            assert proactive.status_code == 200
            assert "+15 comeback bonus" in proactive.json()["dialogue"]
    finally:
        app.dependency_overrides.clear()


def test_env_example_and_docker_compose_stay_in_sync() -> None:
    env_example = (REPO_ROOT / ".env.example").read_text(encoding="utf-8")
    compose = (REPO_ROOT / "infra" / "docker-compose.yml").read_text(encoding="utf-8")
    active_compose_lines = [
        line.strip() for line in compose.splitlines() if not line.lstrip().startswith("#")
    ]
    assert "path: ../.env" in compose
    for var_name in (
        "REBOT_DAILY_GOAL_MINUTES",
        "REBOT_COINS_PER_25M",
        "REBOT_ALLOW_DEMO_FAST_COINS",
        "REBOT_MAX_LOCAL_DATE_SKEW_DAYS",
    ):
        assert f"{var_name}=" in env_example
        assert var_name in compose
        # Never list economy vars as bare keys in `environment:` (would override env_file with null)
        assert not any(
            line == f"{var_name}:" or line.startswith(f"{var_name}: ")
            for line in active_compose_lines
        ), f"{var_name} must come from ../.env env_file, not an environment: override"


def test_reactions_pass_time_budget_to_agent_pipeline(e2e_db_path: Path) -> None:
    """Reactions hand their time budget to the agents as deadline_sec (stops retries early)."""
    import asyncio

    seen: list[float | None] = []

    class DeadlineSpyOrchestrator:
        def run_store_reaction(
            self,
            _event: dict[str, Any],
            _memories: list[dict[str, Any]],
            _personality_state: dict[str, Any],
            *,
            deadline_sec: float | None = None,
        ) -> dict[str, Any]:
            seen.append(deadline_sec)
            return _sample_ok_result("store ok")

        def run_streak_reaction(
            self,
            _event: dict[str, Any],
            _memories: list[dict[str, Any]],
            _personality_state: dict[str, Any],
            *,
            deadline_sec: float | None = None,
        ) -> dict[str, Any]:
            seen.append(deadline_sec)
            return _sample_ok_result("streak ok")

    service = RebotService(
        memory_repo=MemoryRepository(db_path=e2e_db_path, initialize=True),
        orchestrator=DeadlineSpyOrchestrator(),
        llm_timeout_sec=30.0,
        reaction_timeout_sec=4.0,
    )
    asyncio.run(
        service.generate_store_reaction(session_id="budget", kind="equip", item_id="helm_star")
    )
    asyncio.run(
        service.generate_streak_reaction(
            session_id="budget", reward_summary={"today_minutes": 25, "streak": 0}
        )
    )
    assert seen == [4.0, 4.0]


def test_agent_reaction_pipeline_stops_retrying_after_deadline() -> None:
    """With the deadline used up, the Author<->Tester loop makes one LLM call, not four."""
    from agents.src.llm_client import LLMClient, LLMConfig
    from agents.src.orchestrator import run_store_reaction

    def _run(deadline_sec: float) -> int:
        calls = {"author": 0}

        def _always_invalid(task: str, _sys: str, _usr: str, _ctx: dict[str, Any]) -> Any:
            if task == "memory_extract":
                return {"upserts": []}
            calls["author"] += 1
            return {"behavior_id": "bad", "keyframes": "not-a-list"}  # fails the Tester

        client = LLMClient(
            config=LLMConfig.from_env(provider="mock"), mock_responder=_always_invalid
        )
        run_store_reaction(
            {"kind": "equip", "item_id": "helm_star", "item_name": "Star Helmet"},
            [],
            None,
            llm_client=client,
            deadline_sec=deadline_sec,
        )
        return calls["author"]

    assert _run(deadline_sec=60.0) > 1
    assert _run(deadline_sec=0.0) == 1


def test_comeback_bonus_wording_follows_config(
    e2e_db_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Changing COMEBACK_BONUS_COINS changes REBOT's comeback wording (no hard-coded +15)."""
    from agents.src.llm_client import _format_ambient_reward_hint

    import app.services.rebot_service as rebot_service_module

    monkeypatch.setattr(rebot_service_module, "COMEBACK_BONUS_COINS", 25)
    sid = "configured_bonus_user"
    three_days_ago = (datetime.now(UTC).date() - timedelta(days=3)).isoformat()
    with TestClient(app) as seed_client:
        _run_active_sprint(
            seed_client, e2e_db_path, session_id=sid, minutes=60, local_date=three_days_ago
        )

    app.dependency_overrides[get_rebot_service] = lambda: RebotService(
        memory_repo=MemoryRepository(db_path=e2e_db_path, initialize=False),
        orchestrator=None,
    )
    try:
        with TestClient(app) as fb_client:
            dialogue = fb_client.get("/v1/proactive", params={"session_id": sid}).json()["dialogue"]
    finally:
        app.dependency_overrides.clear()
    assert "+25 comeback bonus" in dialogue
    assert "+15" not in dialogue

    hint = _format_ambient_reward_hint(
        None,
        {
            "current_streak": 0,
            "today_minutes": 0,
            "daily_goal_minutes": 60,
            "streak_broken": True,
            "comeback_bonus": 25,
        },
    )
    assert "+25 comeback bonus" in hint
