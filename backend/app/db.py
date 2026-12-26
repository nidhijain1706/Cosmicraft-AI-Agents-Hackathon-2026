"""SQLite connection management and idempotent schema initialization."""

from __future__ import annotations

import os
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

DEFAULT_DB_PATH = "./data/rebot.db"

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS memories (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    category TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    confidence REAL NOT NULL DEFAULT 1.0,
    updated_at TEXT NOT NULL,
    UNIQUE(session_id, key)
);

CREATE INDEX IF NOT EXISTS idx_memories_session_updated
    ON memories (session_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS personality_state (
    session_id TEXT PRIMARY KEY,
    mood TEXT NOT NULL,
    energy INTEGER NOT NULL,
    playfulness INTEGER NOT NULL,
    warmth INTEGER NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS focus_sessions (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    duration_sec INTEGER NOT NULL,
    topic TEXT,
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    completed_at TEXT,
    goal_achieved INTEGER,
    checked_in_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_focus_sessions_session
    ON focus_sessions (session_id, started_at DESC);

CREATE TABLE IF NOT EXISTS game_scores (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    game_type TEXT NOT NULL,
    won INTEGER NOT NULL,
    score INTEGER NOT NULL,
    rounds INTEGER NOT NULL,
    played_at TEXT NOT NULL,
    metadata_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_game_scores_session
    ON game_scores (session_id, played_at DESC);

CREATE TABLE IF NOT EXISTS conversation_turns (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    mood TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_conversation_turns_session
    ON conversation_turns (session_id, created_at DESC);

CREATE TABLE IF NOT EXISTS student_wallet (
    session_id TEXT PRIMARY KEY,
    coins INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS owned_items (
    session_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    purchased_at TEXT NOT NULL,
    PRIMARY KEY (session_id, item_id)
);

CREATE TABLE IF NOT EXISTS custom_paint (
    session_id TEXT PRIMARY KEY,
    color_hex TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS equipped_items (
    session_id TEXT NOT NULL,
    slot TEXT NOT NULL,
    item_id TEXT NOT NULL,
    equipped_at TEXT NOT NULL,
    PRIMARY KEY (session_id, slot)
);

CREATE TABLE IF NOT EXISTS streak_state (
    session_id TEXT PRIMARY KEY,
    current_streak INTEGER NOT NULL DEFAULT 0,
    longest_streak INTEGER NOT NULL DEFAULT 0,
    last_goal_date TEXT,
    today_date TEXT,
    today_minutes INTEGER NOT NULL DEFAULT 0,
    freezes_available INTEGER NOT NULL DEFAULT 0,
    last_rest_date TEXT,
    claimed_milestones TEXT NOT NULL DEFAULT '[]',
    comeback_last_broken_date TEXT,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coin_transactions (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    delta INTEGER NOT NULL,
    reason TEXT NOT NULL,
    reference_id TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_coin_transactions_session
    ON coin_transactions (session_id, created_at DESC);

CREATE TABLE IF NOT EXISTS focus_awareness_settings (
    session_id TEXT PRIMARY KEY,
    focus_cam_enabled INTEGER NOT NULL DEFAULT 0,
    screen_watch_enabled INTEGER NOT NULL DEFAULT 0,
    thresholds_json TEXT NOT NULL,
    allowlist_json TEXT NOT NULL,
    blocklist_json TEXT NOT NULL,
    checkins_today INTEGER NOT NULL DEFAULT 0,
    checkins_date TEXT,
    updated_at TEXT NOT NULL
);
"""


def get_db_path(db_path: str | Path | None = None) -> str:
    """Resolve the SQLite database path from argument or SQLITE_DB_PATH env var."""
    if db_path is not None:
        return str(db_path)
    configured = os.getenv("SQLITE_DB_PATH", DEFAULT_DB_PATH).strip()
    return configured or DEFAULT_DB_PATH


def get_connection(db_path: str | Path | None = None) -> sqlite3.Connection:
    """Create a configured SQLite connection, ensuring parent directories exist."""
    resolved = get_db_path(db_path)
    if resolved != ":memory:":
        Path(resolved).parent.mkdir(parents=True, exist_ok=True)

    conn = sqlite3.connect(resolved, timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    if resolved != ":memory:":
        conn.execute("PRAGMA journal_mode = WAL")
    return conn


@contextmanager
def db_session(db_path: str | Path | None = None) -> Iterator[sqlite3.Connection]:
    """Provide a transactional SQLite connection that commits or rolls back and closes."""
    conn = get_connection(db_path)
    try:
        with conn:
            yield conn
    finally:
        conn.close()


_FOCUS_SESSION_MIGRATIONS: tuple[tuple[str, str], ...] = (
    ("goal_achieved", "INTEGER"),
    ("checked_in_at", "TEXT"),
)

_GAME_SCORE_MIGRATIONS: tuple[tuple[str, str], ...] = (("metadata_json", "TEXT"),)


def _apply_column_migrations(
    conn: sqlite3.Connection,
    table_name: str,
    migrations: tuple[tuple[str, str], ...],
) -> None:
    """Idempotently add missing columns to an existing SQLite table."""
    existing_columns = {
        row["name"] for row in conn.execute(f"PRAGMA table_info({table_name})").fetchall()
    }
    for column_name, column_type in migrations:
        if column_name not in existing_columns:
            conn.execute(f"ALTER TABLE {table_name} ADD COLUMN {column_name} {column_type}")


def init_db(db_path: str | Path | None = None) -> str:
    """Initialize all REBOT SQLite tables, indexes, and idempotent column migrations."""
    resolved = get_db_path(db_path)
    with db_session(resolved) as conn:
        conn.executescript(SCHEMA_SQL)
        _apply_column_migrations(conn, "focus_sessions", _FOCUS_SESSION_MIGRATIONS)
        _apply_column_migrations(conn, "game_scores", _GAME_SCORE_MIGRATIONS)
    return resolved
