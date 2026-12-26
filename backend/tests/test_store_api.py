"""Unit, concurrency, and API tests for REBOT Store catalog, wallet, wardrobe, and equip flows."""

from __future__ import annotations

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.db import db_session
from app.economy_config import StoreCategory, WearableSlot
from app.main import app
from app.repositories.store_repo import StoreRepository, credit_coins_on_conn


@pytest.fixture()
def temp_db_path(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Configure an isolated temporary SQLite database per test."""
    db_file = tmp_path / "rebot_store_test.db"
    monkeypatch.setenv("SQLITE_DB_PATH", str(db_file))
    monkeypatch.setenv("LLM_PROVIDER", "mock")
    return db_file


@pytest.fixture()
def api_client(temp_db_path: Path) -> Iterator[TestClient]:
    """Provide a FastAPI TestClient wired to the temporary SQLite database."""
    with TestClient(app) as client:
        yield client


def _give_coins(db_path: Path, session_id: str, coins: int) -> None:
    with db_session(db_path) as conn:
        credit_coins_on_conn(
            conn,
            session_id=session_id,
            delta=coins,
            reason="test_seed",
            reference_id="seed",
        )


def test_store_catalog_and_initial_state(api_client: TestClient) -> None:
    """Verify catalog covers all categories/slots and new sessions start with empty wardrobe."""
    catalog_resp = api_client.get("/v1/store/catalog")
    assert catalog_resp.status_code == 200
    catalog = catalog_resp.json()
    assert set(catalog["categories"]) == {cat.value for cat in StoreCategory}
    assert set(catalog["slots"]) == {slot.value for slot in WearableSlot}
    item_slots = {item["slot"] for item in catalog["items"]}
    assert item_slots == {slot.value for slot in WearableSlot}
    item_ids = [item["id"] for item in catalog["items"]]
    assert len(item_ids) == len(set(item_ids))
    assert all(item["price"] >= 0 for item in catalog["items"])

    state_resp = api_client.get("/v1/store/state", params={"session_id": "fresh_student"})
    assert state_resp.status_code == 200
    assert state_resp.json() == {
        "session_id": "fresh_student",
        "coins": 0,
        "owned_items": [],
        "equipped_items": {slot.value: None for slot in WearableSlot},
        "custom_color_hex": None,
    }


def test_store_catalog_has_themes_with_items_and_a_paint_studio(api_client: TestClient) -> None:
    """Every theme has items, every item's theme exists, and one colour item is customizable."""
    catalog = api_client.get("/v1/store/catalog").json()
    theme_ids = [theme["id"] for theme in catalog["themes"]]
    assert {"cricket", "football", "basketball", "space", "scholar"} <= set(theme_ids)
    assert len(theme_ids) == len(set(theme_ids))
    for theme in catalog["themes"]:
        assert theme["name"] and theme["description"]
        assert len(theme["accent_hex"]) == 7
        pieces = [item for item in catalog["items"] if item["theme"] == theme["id"]]
        # A theme dresses more than one slot.
        assert len({item["slot"] for item in pieces}) >= 3, theme["id"]
    assert all(item["theme"] in (None, *theme_ids) for item in catalog["items"])
    custom = [item for item in catalog["items"] if item["customizable"]]
    assert [(item["id"], item["slot"]) for item in custom] == [("color_custom", "color")]
    # Plenty to choose from in every category.
    for category in ("helmets", "outfits", "accessories", "colors", "world"):
        assert sum(item["category"] == category for item in catalog["items"]) >= 8, category
    # Items students may already own keep their IDs and prices.
    prices = {item["id"]: item["price"] for item in catalog["items"]}
    assert prices["helm_star"] == 120
    assert prices["face_focus_glasses"] == 40
    assert prices["world_aura_observatory"] == 600


def test_paint_studio_paints_any_colour_once_owned(
    api_client: TestClient,
    temp_db_path: Path,
) -> None:
    """Painting needs the Paint Studio; then any hex is saved, worn and returned in state."""
    sid = "painter"
    locked = api_client.post("/v1/store/paint", json={"session_id": sid, "color_hex": "#123456"})
    assert locked.status_code == 403
    bad = api_client.post("/v1/store/paint", json={"session_id": sid, "color_hex": "red"})
    assert bad.status_code == 422

    _give_coins(temp_db_path, sid, 200)
    bought = api_client.post("/v1/store/buy", json={"session_id": sid, "item_id": "color_coral"})
    assert bought.status_code == 200
    studio = api_client.post("/v1/store/buy", json={"session_id": sid, "item_id": "color_custom"})
    assert studio.status_code == 200
    assert studio.json()["custom_color_hex"] is None

    painted = api_client.post("/v1/store/paint", json={"session_id": sid, "color_hex": "#ff00aa"})
    assert painted.status_code == 200
    body = painted.json()
    assert body["custom_color_hex"] == "#FF00AA"
    assert body["equipped_items"]["color"] == "color_custom"
    assert body["coins"] == 200 - 50 - 120  # painting is free once the studio is owned
    assert body["replaced_item_id"] is None

    # Wear a preset colour, then paint again: the studio replaces it.
    api_client.post("/v1/store/equip", json={"session_id": sid, "item_id": "color_coral"})
    again = api_client.post("/v1/store/paint", json={"session_id": sid, "color_hex": "#00FF00"})
    assert again.json()["replaced_item_id"] == "color_coral"

    state = api_client.get("/v1/store/state", params={"session_id": sid}).json()
    assert state["custom_color_hex"] == "#00FF00"
    assert state["equipped_items"]["color"] == "color_custom"
    # Another student's colour is separate.
    other = api_client.get("/v1/store/state", params={"session_id": "someone_else"}).json()
    assert other["custom_color_hex"] is None


def test_hand_slot_items_equip_independently(api_client: TestClient, temp_db_path: Path) -> None:
    """Held items use the new hand slot alongside a head item."""
    sid = "batter"
    _give_coins(temp_db_path, sid, 300)
    for item_id in ("helm_cricket", "hand_cricket_bat"):
        assert (
            api_client.post("/v1/store/buy", json={"session_id": sid, "item_id": item_id})
        ).status_code == 200
    equipped = api_client.get("/v1/store/state", params={"session_id": sid}).json()[
        "equipped_items"
    ]
    assert equipped["head"] == "helm_cricket"
    assert equipped["hand"] == "hand_cricket_bat"


def test_store_buy_equip_unequip_slot_swap_and_no_double_charge(
    api_client: TestClient,
    temp_db_path: Path,
) -> None:
    """Verify 400/403/404/409 semantics, atomic wallet deduction, slot swapping, and free wear."""
    sid = "aarav_store"
    _give_coins(temp_db_path, sid, 80)

    # Insufficient coins for Star Halo (120) -> 400 with coins_needed=40.
    too_poor = api_client.post("/v1/store/buy", json={"session_id": sid, "item_id": "helm_star"})
    assert too_poor.status_code == 400
    assert too_poor.json() == {
        "detail": "Need 40 more coins to unlock Star Halo.",
        "coins_needed": 40,
        "coins": 80,
        "price": 120,
    }

    # Unknown item -> 404.
    assert (
        api_client.post("/v1/store/buy", json={"session_id": sid, "item_id": "missing"}).status_code
        == 404
    )
    assert (
        api_client.post(
            "/v1/store/equip", json={"session_id": sid, "item_id": "missing"}
        ).status_code
        == 404
    )

    # Unowned equip -> 403.
    unowned = api_client.post("/v1/store/equip", json={"session_id": sid, "item_id": "helm_star"})
    assert unowned.status_code == 403

    # Earn 130 more coins (total 210); buy Scholar Beanie (90) then Star Halo (120).
    _give_coins(temp_db_path, sid, 130)
    buy_beanie = api_client.post(
        "/v1/store/buy", json={"session_id": sid, "item_id": "helm_scholar_beanie"}
    )
    assert buy_beanie.status_code == 200
    assert buy_beanie.json()["coins"] == 120
    assert buy_beanie.json()["equipped_items"]["head"] == "helm_scholar_beanie"
    assert buy_beanie.json()["replaced_item_id"] is None

    # Buying Star Halo replaces Scholar Beanie in the head slot.
    buy_star = api_client.post("/v1/store/buy", json={"session_id": sid, "item_id": "helm_star"})
    assert buy_star.status_code == 200
    star_body = buy_star.json()
    assert star_body["coins"] == 0
    assert star_body["owned_items"] == ["helm_scholar_beanie", "helm_star"]
    assert star_body["equipped_items"]["head"] == "helm_star"
    assert star_body["replaced_item_id"] == "helm_scholar_beanie"

    # Re-buying an owned item returns 409 Conflict (never charged twice).
    _give_coins(temp_db_path, sid, 200)
    dup_buy = api_client.post("/v1/store/buy", json={"session_id": sid, "item_id": "helm_star"})
    assert dup_buy.status_code == 409

    # Equipping owned Scholar Beanie costs 0 coins and swaps head slot cleanly.
    equip_old = api_client.post(
        "/v1/store/equip", json={"session_id": sid, "item_id": "helm_scholar_beanie"}
    )
    assert equip_old.status_code == 200
    assert equip_old.json()["coins"] == 200
    assert equip_old.json()["equipped_items"]["head"] == "helm_scholar_beanie"
    assert equip_old.json()["replaced_item_id"] == "helm_star"

    # Unequipping leaves item in owned_items.
    unequip = api_client.post("/v1/store/unequip", json={"session_id": sid, "slot": "head"})
    assert unequip.status_code == 200
    assert unequip.json()["equipped_items"]["head"] is None
    assert unequip.json()["unequipped_item_id"] == "helm_scholar_beanie"
    assert "helm_scholar_beanie" in unequip.json()["owned_items"]

    # Invalid slot returns 422.
    bad_slot = api_client.post("/v1/store/unequip", json={"session_id": sid, "slot": "wings"})
    assert bad_slot.status_code == 422

    # Persisted across fresh repository instantiation.
    fresh_repo = StoreRepository(db_path=temp_db_path, initialize=False)
    reloaded = fresh_repo.get_state(sid)
    assert reloaded.coins == 200
    assert reloaded.owned_items == ["helm_scholar_beanie", "helm_star"]


def test_concurrent_buys_cannot_overdraw_or_double_charge(
    api_client: TestClient,
    temp_db_path: Path,
) -> None:
    """Verify concurrent buy calls serialize cleanly without negative wallet balances."""
    sid = "race_shopper"
    _give_coins(temp_db_path, sid, 120)

    repo = StoreRepository(db_path=temp_db_path, initialize=False)
    barrier = Barrier(4)

    def _try_buy(item_id: str) -> str:
        barrier.wait(timeout=5.0)
        try:
            repo.buy_item(session_id=sid, item_id=item_id)
            return "bought"
        except Exception as exc:
            return type(exc).__name__

    # Try buying two items costing 120 and 90 concurrently with 120 coins total.
    items = ["helm_star", "helm_scholar_beanie", "helm_star", "helm_scholar_beanie"]
    with ThreadPoolExecutor(max_workers=4) as pool:
        outcomes = list(pool.map(_try_buy, items))

    assert outcomes.count("bought") == 1
    state = repo.get_state(sid)
    assert state.coins in {0, 30}
    assert len(state.owned_items) == 1


def test_store_reset_is_scoped_and_skips_per_request_init_db(
    monkeypatch: pytest.MonkeyPatch,
    temp_db_path: Path,
) -> None:
    """Verify DELETE /v1/memory wipes Store data for one session and routes skip init_db."""
    import app.repositories.store_repo as store_repo_module

    calls = 0
    real_init_db = store_repo_module.init_db

    def _counting_init_db(*args: Any, **kwargs: Any) -> str:
        nonlocal calls
        calls += 1
        return real_init_db(*args, **kwargs)

    monkeypatch.setattr(store_repo_module, "init_db", _counting_init_db)

    with TestClient(app) as client:
        assert calls == 0
        _give_coins(temp_db_path, "session_a", 150)
        _give_coins(temp_db_path, "session_b", 150)
        assert (
            client.post(
                "/v1/store/buy", json={"session_id": "session_a", "item_id": "helm_star"}
            ).status_code
            == 200
        )
        assert (
            client.post(
                "/v1/store/buy", json={"session_id": "session_b", "item_id": "face_star_visor"}
            ).status_code
            == 200
        )

        reset_resp = client.delete("/v1/memory", params={"session_id": "session_a"})
        assert reset_resp.status_code == 200

        state_a = client.get("/v1/store/state", params={"session_id": "session_a"}).json()
        assert state_a["coins"] == 0
        assert state_a["owned_items"] == []
        assert all(v is None for v in state_a["equipped_items"].values())

        state_b = client.get("/v1/store/state", params={"session_id": "session_b"}).json()
        assert state_b["coins"] == 100
        assert state_b["owned_items"] == ["face_star_visor"]
        assert state_b["equipped_items"]["face"] == "face_star_visor"
        assert calls == 0
