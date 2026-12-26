"""SQLite repository for REBOT coin wallet, owned wardrobe, and equipped wearables."""

from __future__ import annotations

import sqlite3
from pathlib import Path
from uuid import uuid4

from app.db import db_session, get_db_path, init_db
from app.economy_config import (
    PAINT_STUDIO_ITEM_ID,
    STORE_CATALOG,
    STORE_THEMES,
    CatalogItemDef,
    StoreCategory,
    WearableSlot,
    get_catalog_item,
)
from app.repositories.memory_repo import utc_now_iso
from app.schemas.store import (
    StoreBuyResponse,
    StoreCatalogResponse,
    StoreEquipResponse,
    StoreItem,
    StorePaintResponse,
    StoreStateResponse,
    StoreTheme,
    StoreUnequipResponse,
)


class StoreItemNotFoundError(LookupError):
    """Raised when a requested item_id does not exist in STORE_CATALOG."""

    def __init__(self, item_id: str) -> None:
        self.item_id = item_id
        super().__init__(f"Store item '{item_id}' not found.")


class StoreAlreadyOwnedError(RuntimeError):
    """Raised when attempting to buy an item already in owned_items."""

    def __init__(self, item_id: str, session_id: str) -> None:
        self.item_id = item_id
        self.session_id = session_id
        super().__init__(f"Item '{item_id}' is already owned by session '{session_id}'.")


class StoreItemNotOwnedError(PermissionError):
    """Raised when attempting to equip an item that the session does not own."""

    def __init__(self, item_id: str, session_id: str) -> None:
        self.item_id = item_id
        self.session_id = session_id
        super().__init__(f"Item '{item_id}' is not owned by session '{session_id}'.")


class StoreInsufficientCoinsError(ValueError):
    """Raised when wallet coins are lower than an item's price."""

    def __init__(self, *, item_name: str, coins: int, price: int) -> None:
        self.coins = coins
        self.price = price
        self.coins_needed = max(0, price - coins)
        super().__init__(f"Need {self.coins_needed} more coins to unlock {item_name}.")


def ensure_wallet_on_conn(conn: sqlite3.Connection, session_id: str) -> int:
    """Ensure a student_wallet row exists and return current balance."""
    now = utc_now_iso()
    conn.execute(
        """
        INSERT OR IGNORE INTO student_wallet (session_id, coins, updated_at)
        VALUES (?, 0, ?)
        """,
        (session_id, now),
    )
    row = conn.execute(
        "SELECT coins FROM student_wallet WHERE session_id = ?",
        (session_id,),
    ).fetchone()
    return int(row["coins"]) if row is not None else 0


def credit_coins_on_conn(
    conn: sqlite3.Connection,
    *,
    session_id: str,
    delta: int,
    reason: str,
    reference_id: str | None = None,
) -> int:
    """Atomically adjust wallet coins, record a ledger transaction, and return new balance."""
    now = utc_now_iso()
    ensure_wallet_on_conn(conn, session_id)
    if delta != 0:
        conn.execute(
            """
            UPDATE student_wallet
            SET coins = MAX(0, coins + ?), updated_at = ?
            WHERE session_id = ?
            """,
            (delta, now, session_id),
        )
        conn.execute(
            """
            INSERT INTO coin_transactions (id, session_id, delta, reason, reference_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (f"tx_{uuid4().hex[:12]}", session_id, delta, reason, reference_id, now),
        )
    row = conn.execute(
        "SELECT coins FROM student_wallet WHERE session_id = ?",
        (session_id,),
    ).fetchone()
    return int(row["coins"]) if row is not None else 0


def _read_store_snapshot_on_conn(
    conn: sqlite3.Connection,
    session_id: str,
) -> tuple[int, list[str], dict[WearableSlot, str | None]]:
    wallet_row = conn.execute(
        "SELECT coins FROM student_wallet WHERE session_id = ?",
        (session_id,),
    ).fetchone()
    coins = int(wallet_row["coins"]) if wallet_row is not None else 0

    owned_rows = conn.execute(
        "SELECT item_id FROM owned_items WHERE session_id = ? ORDER BY purchased_at ASC, rowid ASC",
        (session_id,),
    ).fetchall()
    owned_items = [str(row["item_id"]) for row in owned_rows]

    equipped: dict[WearableSlot, str | None] = {slot: None for slot in WearableSlot}
    equipped_rows = conn.execute(
        "SELECT slot, item_id FROM equipped_items WHERE session_id = ?",
        (session_id,),
    ).fetchall()
    for row in equipped_rows:
        try:
            slot = WearableSlot(str(row["slot"]))
        except ValueError:
            continue
        equipped[slot] = str(row["item_id"])

    return (coins, owned_items, equipped)


def _read_custom_color_on_conn(conn: sqlite3.Connection, session_id: str) -> str | None:
    row = conn.execute(
        "SELECT color_hex FROM custom_paint WHERE session_id = ?",
        (session_id,),
    ).fetchone()
    return str(row["color_hex"]) if row is not None else None


def _require_catalog_item(item_id: str) -> CatalogItemDef:
    item = get_catalog_item(item_id)
    if item is None:
        raise StoreItemNotFoundError(item_id)
    return item


class StoreRepository:
    """Persistence repository for Store catalog, student wallet, and dress-up slots."""

    def __init__(self, db_path: str | Path | None = None, *, initialize: bool = True) -> None:
        self._db_path = get_db_path(db_path)
        if initialize:
            init_db(self._db_path)

    @property
    def db_path(self) -> str:
        """Return the resolved SQLite path used by this repository instance."""
        return self._db_path

    def get_catalog(self) -> StoreCatalogResponse:
        """Return the configured Store item catalog, categories, and slots."""
        return StoreCatalogResponse(
            items=[StoreItem.from_def(item) for item in STORE_CATALOG],
            categories=list(StoreCategory),
            slots=list(WearableSlot),
            themes=[StoreTheme.from_def(theme) for theme in STORE_THEMES],
        )

    def get_state(self, session_id: str) -> StoreStateResponse:
        """Return current coin balance, owned item IDs, and equipped slot map."""
        with db_session(self._db_path) as conn:
            coins, owned_items, equipped = _read_store_snapshot_on_conn(conn, session_id)
            custom = _read_custom_color_on_conn(conn, session_id)
        return StoreStateResponse(
            session_id=session_id,
            coins=coins,
            owned_items=owned_items,
            equipped_items=equipped,
            custom_color_hex=custom,
        )

    def buy_item(self, *, session_id: str, item_id: str) -> StoreBuyResponse:
        """Atomically purchase an item, add to wardrobe, and equip it into its slot."""
        item = _require_catalog_item(item_id)
        now = utc_now_iso()

        with db_session(self._db_path) as conn:
            # Acquire a write lock upfront so parallel buy clicks cannot race on balance.
            conn.execute("BEGIN IMMEDIATE")

            existing_owned = conn.execute(
                "SELECT 1 FROM owned_items WHERE session_id = ? AND item_id = ?",
                (session_id, item.id),
            ).fetchone()
            if existing_owned is not None:
                raise StoreAlreadyOwnedError(item.id, session_id)

            coins = ensure_wallet_on_conn(conn, session_id)
            if coins < item.price:
                raise StoreInsufficientCoinsError(
                    item_name=item.name, coins=coins, price=item.price
                )

            cursor = conn.execute(
                """
                UPDATE student_wallet
                SET coins = coins - ?, updated_at = ?
                WHERE session_id = ? AND coins >= ?
                """,
                (item.price, now, session_id, item.price),
            )
            if cursor.rowcount != 1:
                latest_coins = ensure_wallet_on_conn(conn, session_id)
                raise StoreInsufficientCoinsError(
                    item_name=item.name, coins=latest_coins, price=item.price
                )

            if item.price > 0:
                conn.execute(
                    """
                    INSERT INTO coin_transactions (
                        id, session_id, delta, reason, reference_id, created_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (
                        f"tx_{uuid4().hex[:12]}",
                        session_id,
                        -item.price,
                        "store_purchase",
                        item.id,
                        now,
                    ),
                )

            conn.execute(
                """
                INSERT INTO owned_items (session_id, item_id, purchased_at)
                VALUES (?, ?, ?)
                """,
                (session_id, item.id, now),
            )

            replaced_item_id = self._equip_slot_on_conn(
                conn,
                session_id=session_id,
                slot=item.slot,
                item_id=item.id,
                now=now,
            )
            new_coins, owned_items, equipped = _read_store_snapshot_on_conn(conn, session_id)
            custom = _read_custom_color_on_conn(conn, session_id)

        return StoreBuyResponse(
            session_id=session_id,
            coins=new_coins,
            owned_items=owned_items,
            equipped_items=equipped,
            custom_color_hex=custom,
            purchased_item=StoreItem.from_def(item),
            replaced_item_id=replaced_item_id,
            reaction=None,
        )

    def equip_item(self, *, session_id: str, item_id: str) -> StoreEquipResponse:
        """Equip an already owned item into its slot at zero coin cost."""
        item = _require_catalog_item(item_id)
        now = utc_now_iso()

        with db_session(self._db_path) as conn:
            conn.execute("BEGIN IMMEDIATE")
            owned = conn.execute(
                "SELECT 1 FROM owned_items WHERE session_id = ? AND item_id = ?",
                (session_id, item.id),
            ).fetchone()
            if owned is None:
                raise StoreItemNotOwnedError(item.id, session_id)

            replaced_item_id = self._equip_slot_on_conn(
                conn,
                session_id=session_id,
                slot=item.slot,
                item_id=item.id,
                now=now,
            )
            coins, owned_items, equipped = _read_store_snapshot_on_conn(conn, session_id)
            custom = _read_custom_color_on_conn(conn, session_id)

        return StoreEquipResponse(
            session_id=session_id,
            coins=coins,
            owned_items=owned_items,
            equipped_items=equipped,
            custom_color_hex=custom,
            equipped_item_id=item.id,
            replaced_item_id=replaced_item_id,
            reaction=None,
        )

    def unequip_slot(self, *, session_id: str, slot: WearableSlot) -> StoreUnequipResponse:
        """Clear a dress-up slot while leaving the item in owned_items."""
        with db_session(self._db_path) as conn:
            conn.execute("BEGIN IMMEDIATE")
            prev = conn.execute(
                "SELECT item_id FROM equipped_items WHERE session_id = ? AND slot = ?",
                (session_id, slot.value),
            ).fetchone()
            unequipped_item_id = str(prev["item_id"]) if prev is not None else None
            conn.execute(
                "DELETE FROM equipped_items WHERE session_id = ? AND slot = ?",
                (session_id, slot.value),
            )
            coins, owned_items, equipped = _read_store_snapshot_on_conn(conn, session_id)
            custom = _read_custom_color_on_conn(conn, session_id)

        return StoreUnequipResponse(
            session_id=session_id,
            coins=coins,
            owned_items=owned_items,
            equipped_items=equipped,
            custom_color_hex=custom,
            slot=slot,
            unequipped_item_id=unequipped_item_id,
        )

    def paint(self, *, session_id: str, color_hex: str) -> StorePaintResponse:
        """Save a Paint Studio colour and wear it. Needs the Paint Studio to be owned."""
        item = _require_catalog_item(PAINT_STUDIO_ITEM_ID)
        hex_value = color_hex.upper()
        now = utc_now_iso()
        with db_session(self._db_path) as conn:
            conn.execute("BEGIN IMMEDIATE")
            owned = conn.execute(
                "SELECT 1 FROM owned_items WHERE session_id = ? AND item_id = ?",
                (session_id, item.id),
            ).fetchone()
            if owned is None:
                raise StoreItemNotOwnedError(item.id, session_id)
            conn.execute(
                """
                INSERT INTO custom_paint (session_id, color_hex, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(session_id) DO UPDATE SET
                    color_hex = excluded.color_hex,
                    updated_at = excluded.updated_at
                """,
                (session_id, hex_value, now),
            )
            replaced_item_id = self._equip_slot_on_conn(
                conn,
                session_id=session_id,
                slot=item.slot,
                item_id=item.id,
                now=now,
            )
            coins, owned_items, equipped = _read_store_snapshot_on_conn(conn, session_id)
        return StorePaintResponse(
            session_id=session_id,
            coins=coins,
            owned_items=owned_items,
            equipped_items=equipped,
            custom_color_hex=hex_value,
            replaced_item_id=replaced_item_id,
        )

    @staticmethod
    def _equip_slot_on_conn(
        conn: sqlite3.Connection,
        *,
        session_id: str,
        slot: WearableSlot,
        item_id: str,
        now: str,
    ) -> str | None:
        prev = conn.execute(
            "SELECT item_id FROM equipped_items WHERE session_id = ? AND slot = ?",
            (session_id, slot.value),
        ).fetchone()
        prev_id = str(prev["item_id"]) if prev is not None else None
        replaced_item_id = prev_id if prev_id != item_id else None

        conn.execute(
            """
            INSERT INTO equipped_items (session_id, slot, item_id, equipped_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(session_id, slot) DO UPDATE SET
                item_id = excluded.item_id,
                equipped_at = excluded.equipped_at
            """,
            (session_id, slot.value, item_id, now),
        )
        return replaced_item_id
