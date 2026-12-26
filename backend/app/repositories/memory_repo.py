"""SQLite repository for REBOT persistent memories, personality state, and conversation turns."""

from __future__ import annotations

import sqlite3
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from app.db import db_session, get_db_path, init_db
from app.schemas.memory import (
    ConversationTurn,
    MemoryCategory,
    MemoryFact,
    PersonalityState,
)


def utc_now_iso() -> str:
    """Return an ISO-8601 UTC timestamp string with millisecond precision."""
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def upsert_memory_on_conn(
    conn: sqlite3.Connection,
    *,
    session_id: str,
    category: MemoryCategory | str,
    key: str,
    value: str,
    confidence: float = 1.0,
) -> MemoryFact:
    """Upsert a memory fact on an existing SQLite connection/transaction."""
    normalized_category = MemoryCategory(category)
    now = utc_now_iso()
    new_id = f"mem_{uuid4().hex[:12]}"

    conn.execute(
        """
        INSERT INTO memories (id, session_id, category, key, value, confidence, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id, key) DO UPDATE SET
            category = excluded.category,
            value = excluded.value,
            confidence = excluded.confidence,
            updated_at = excluded.updated_at
        """,
        (new_id, session_id, normalized_category.value, key, value, confidence, now),
    )
    row = conn.execute(
        "SELECT id, session_id, category, key, value, confidence, updated_at "
        "FROM memories WHERE session_id = ? AND key = ?",
        (session_id, key),
    ).fetchone()
    if row is None:
        raise RuntimeError("Upserted memory row could not be retrieved.")
    return _row_to_memory(row)


def _row_to_memory(row: sqlite3.Row) -> MemoryFact:
    return MemoryFact(
        id=row["id"],
        session_id=row["session_id"],
        category=MemoryCategory(row["category"]),
        key=row["key"],
        value=row["value"],
        confidence=row["confidence"],
        updated_at=row["updated_at"],
    )


def _row_to_personality(row: sqlite3.Row) -> PersonalityState:
    return PersonalityState(
        session_id=row["session_id"],
        mood=row["mood"],
        energy=row["energy"],
        playfulness=row["playfulness"],
        warmth=row["warmth"],
        updated_at=row["updated_at"],
    )


def _row_to_turn(row: sqlite3.Row) -> ConversationTurn:
    return ConversationTurn(
        id=row["id"],
        session_id=row["session_id"],
        role=row["role"],
        content=row["content"],
        mood=row["mood"],
        created_at=row["created_at"],
    )


class MemoryRepository:
    """Persistence repository backing Memory CRUD, personality state, and conversation history."""

    _SESSION_TABLES = (
        "conversation_turns",
        "personality_state",
        "game_scores",
        "focus_sessions",
        "student_wallet",
        "owned_items",
        "equipped_items",
        "streak_state",
        "coin_transactions",
        "focus_awareness_settings",
    )

    def __init__(self, db_path: str | Path | None = None, *, initialize: bool = True) -> None:
        self._db_path = get_db_path(db_path)
        if initialize:
            init_db(self._db_path)

    @property
    def db_path(self) -> str:
        """Return the resolved SQLite path used by this repository instance."""
        return self._db_path

    def list_memories(self, session_id: str, limit: int | None = None) -> list[MemoryFact]:
        """Return stored memories for a session ordered newest-first."""
        sql = (
            "SELECT id, session_id, category, key, value, confidence, updated_at "
            "FROM memories WHERE session_id = ? "
            "ORDER BY updated_at DESC, rowid DESC"
        )
        params: list[object] = [session_id]
        if limit is not None:
            if limit <= 0:
                return []
            sql += " LIMIT ?"
            params.append(limit)

        with db_session(self._db_path) as conn:
            rows = conn.execute(sql, params).fetchall()
        return [_row_to_memory(row) for row in rows]

    def get_top_memories(self, session_id: str, limit: int = 10) -> list[MemoryFact]:
        """Return top memories for prompt injection, ranked by confidence then recency."""
        if limit <= 0:
            return []
        with db_session(self._db_path) as conn:
            rows = conn.execute(
                "SELECT id, session_id, category, key, value, confidence, updated_at "
                "FROM memories WHERE session_id = ? "
                "ORDER BY confidence DESC, updated_at DESC, rowid DESC "
                "LIMIT ?",
                (session_id, limit),
            ).fetchall()
        return [_row_to_memory(row) for row in rows]

    def get_memory(self, memory_id: str) -> MemoryFact | None:
        """Fetch a single memory record by its ID."""
        with db_session(self._db_path) as conn:
            row = conn.execute(
                "SELECT id, session_id, category, key, value, confidence, updated_at "
                "FROM memories WHERE id = ?",
                (memory_id,),
            ).fetchone()
        return _row_to_memory(row) if row is not None else None

    def upsert_memory(
        self,
        *,
        session_id: str,
        category: MemoryCategory | str,
        key: str,
        value: str,
        confidence: float = 1.0,
    ) -> MemoryFact:
        """Insert a memory or update an existing record on (session_id, key) conflict."""
        with db_session(self._db_path) as conn:
            return upsert_memory_on_conn(
                conn,
                session_id=session_id,
                category=category,
                key=key,
                value=value,
                confidence=confidence,
            )

    def update_memory(
        self,
        memory_id: str,
        *,
        value: str | None = None,
        category: MemoryCategory | str | None = None,
    ) -> MemoryFact | None:
        """Update an existing memory's value and/or category; return None if missing."""
        updates: list[str] = []
        params: list[object] = []

        if value is not None:
            updates.append("value = ?")
            params.append(value)
        if category is not None:
            updates.append("category = ?")
            params.append(MemoryCategory(category).value)

        if not updates:
            return self.get_memory(memory_id)

        updates.append("updated_at = ?")
        params.append(utc_now_iso())
        params.append(memory_id)

        with db_session(self._db_path) as conn:
            cursor = conn.execute(
                f"UPDATE memories SET {', '.join(updates)} WHERE id = ?",
                params,
            )
            if cursor.rowcount == 0:
                return None
            row = conn.execute(
                "SELECT id, session_id, category, key, value, confidence, updated_at "
                "FROM memories WHERE id = ?",
                (memory_id,),
            ).fetchone()
        return _row_to_memory(row) if row is not None else None

    def delete_memory(self, memory_id: str) -> bool:
        """Delete a single memory record by ID; return True if a row was removed."""
        with db_session(self._db_path) as conn:
            cursor = conn.execute("DELETE FROM memories WHERE id = ?", (memory_id,))
        return cursor.rowcount > 0

    def reset_memories(self, session_id: str) -> int:
        """Delete all stored data for a session; return the number of memory facts deleted."""
        with db_session(self._db_path) as conn:
            cursor = conn.execute("DELETE FROM memories WHERE session_id = ?", (session_id,))
            deleted_count = cursor.rowcount
            for table in self._SESSION_TABLES:
                conn.execute(f"DELETE FROM {table} WHERE session_id = ?", (session_id,))
        return deleted_count

    def get_personality_state(self, session_id: str) -> PersonalityState:
        """Return persisted personality state for a session, or sensible defaults."""
        with db_session(self._db_path) as conn:
            row = conn.execute(
                "SELECT session_id, mood, energy, playfulness, warmth, updated_at "
                "FROM personality_state WHERE session_id = ?",
                (session_id,),
            ).fetchone()
        if row is not None:
            return _row_to_personality(row)
        return PersonalityState(session_id=session_id, updated_at=utc_now_iso())

    def upsert_personality_state(
        self,
        *,
        session_id: str,
        mood: str,
        energy: int,
        playfulness: int,
        warmth: int,
    ) -> PersonalityState:
        """Persist or update REBOT's personality state for a session."""
        validated = PersonalityState(
            session_id=session_id,
            mood=mood,
            energy=energy,
            playfulness=playfulness,
            warmth=warmth,
            updated_at=utc_now_iso(),
        )
        with db_session(self._db_path) as conn:
            conn.execute(
                """
                INSERT INTO personality_state (
                    session_id, mood, energy, playfulness, warmth, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(session_id) DO UPDATE SET
                    mood = excluded.mood,
                    energy = excluded.energy,
                    playfulness = excluded.playfulness,
                    warmth = excluded.warmth,
                    updated_at = excluded.updated_at
                """,
                (
                    validated.session_id,
                    validated.mood,
                    validated.energy,
                    validated.playfulness,
                    validated.warmth,
                    validated.updated_at,
                ),
            )
        return validated

    def add_conversation_turn(
        self,
        *,
        session_id: str,
        role: str,
        content: str,
        mood: str | None = None,
    ) -> ConversationTurn:
        """Append a conversation turn for a session."""
        turn = ConversationTurn(
            id=f"turn_{uuid4().hex[:12]}",
            session_id=session_id,
            role=role,
            content=content,
            mood=mood,
            created_at=utc_now_iso(),
        )
        with db_session(self._db_path) as conn:
            conn.execute(
                """
                INSERT INTO conversation_turns (id, session_id, role, content, mood, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (turn.id, turn.session_id, turn.role, turn.content, turn.mood, turn.created_at),
            )
        return turn

    def get_recent_turns(self, session_id: str, limit: int = 20) -> list[ConversationTurn]:
        """Return the most recent conversation turns in chronological order."""
        if limit <= 0:
            return []
        with db_session(self._db_path) as conn:
            rows = conn.execute(
                "SELECT id, session_id, role, content, mood, created_at "
                "FROM conversation_turns WHERE session_id = ? "
                "ORDER BY created_at DESC, rowid DESC LIMIT ?",
                (session_id, limit),
            ).fetchall()
        turns = [_row_to_turn(row) for row in rows]
        turns.reverse()
        return turns
