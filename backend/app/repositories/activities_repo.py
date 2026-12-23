"""SQLite repository for Focus Mode sprints, mini-games, and Focus Awareness settings."""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

from app.db import db_session, get_db_path, init_db
from app.economy_config import (
    AWARENESS_THRESHOLDS_VERSION,
    DEFAULT_AWARENESS_ALLOWLIST,
    DEFAULT_AWARENESS_BLOCKLIST,
    GAME_DAILY_COIN_CAP,
    LEGACY_AWARENESS_DEFAULTS,
    calculate_sprint_rewards,
    default_awareness_thresholds,
    get_focus_cam_bonus_coins,
    get_game_completion_coins,
)
from app.repositories.memory_repo import upsert_memory_on_conn, utc_now_iso
from app.repositories.store_repo import credit_coins_on_conn, ensure_wallet_on_conn
from app.repositories.streaks_repo import record_study_progress_on_conn, resolve_local_date
from app.schemas.activities import (
    AwarenessThresholds,
    AwarenessThresholdsPatch,
    FocusAwarenessLogResponse,
    FocusAwarenessSettingsResponse,
    FocusCheckinResponse,
    FocusCompleteResponse,
    FocusStartResponse,
    GameHighScoreEntry,
    GameHighScoresResponse,
    GameMetadataScalar,
    GameResultResponse,
    SimonResultResponse,
)
from app.schemas.memory import MemoryCategory, MemoryFact
from app.schemas.streaks import RewardSummary


def _parse_utc_iso(value: str) -> datetime:
    """Parse an ISO-8601 UTC timestamp string into an aware datetime."""
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)


def _elapsed_seconds(started_at: str, completed_at: str) -> float:
    """Compute non-negative elapsed seconds between sprint start and completion."""
    return max(0.0, (_parse_utc_iso(completed_at) - _parse_utc_iso(started_at)).total_seconds())


def _game_memory_keys(game_type: str) -> tuple[str, str]:
    """Return (last_game_key, high_score_key), preserving legacy Simon Says keys."""
    if game_type == "simon_says":
        return ("last_simon_says", "simon_high_score")
    return (f"last_{game_type}", f"{game_type}_high_score")


def _parse_json_object(raw: str | None) -> dict[str, Any]:
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


_THRESHOLDS_VERSION_KEY = "_version"


def _stored_thresholds(raw: str | None) -> dict[str, Any]:
    """Today's defaults overlaid with a row's saved thresholds.

    Rows saved before `AWARENESS_THRESHOLDS_VERSION` stored every threshold, chosen or not;
    in those, a value equal to its old default reads as today's default (e.g. the Focus Cam
    timings that went from 3 minutes to 1, and the 12-minute cooldown that became 5).
    """
    saved = _parse_json_object(raw)
    legacy = saved.pop(_THRESHOLDS_VERSION_KEY, None) != AWARENESS_THRESHOLDS_VERSION
    merged = default_awareness_thresholds()
    for key, value in saved.items():
        if key not in merged:
            continue
        if legacy and LEGACY_AWARENESS_DEFAULTS.get(key) == value:
            continue
        merged[key] = value
    return merged


def _thresholds_json(thresholds: AwarenessThresholds) -> str:
    return json.dumps(
        {**thresholds.model_dump(), _THRESHOLDS_VERSION_KEY: AWARENESS_THRESHOLDS_VERSION}
    )


def _parse_json_str_list(raw: str | None, fallback: tuple[str, ...]) -> list[str]:
    if not raw:
        return list(fallback)
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return list(fallback)
    if not isinstance(parsed, list):
        return list(fallback)
    return [str(item) for item in parsed if isinstance(item, str)]


def _is_real_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _compute_best_metric(rows: list[sqlite3.Row]) -> dict[str, GameMetadataScalar] | None:
    """Summarize best metrics across rows (lowest win moves/time, else highest streak/rounds)."""
    if not rows:
        return None
    best_moves: int | float | None = None
    best_elapsed: int | float | None = None
    best_streak: int | float | None = None
    max_rounds = 0

    for row in rows:
        rounds = int(row["rounds"])
        if rounds > max_rounds:
            max_rounds = rounds
        won = bool(row["won"])
        meta = _parse_json_object(row["metadata_json"])
        if won:
            moves = meta.get("moves")
            if _is_real_number(moves) and (best_moves is None or moves < best_moves):
                best_moves = moves
            elapsed = meta.get("elapsed_sec")
            if _is_real_number(elapsed) and (best_elapsed is None or elapsed < best_elapsed):
                best_elapsed = elapsed
        streak = meta.get("best_streak")
        if _is_real_number(streak) and (best_streak is None or streak > best_streak):
            best_streak = streak

    metric: dict[str, GameMetadataScalar] = {}
    if best_moves is not None:
        metric["moves"] = best_moves
    if best_elapsed is not None:
        metric["elapsed_sec"] = best_elapsed
    if best_streak is not None:
        metric["best_streak"] = best_streak
    if metric:
        return metric
    return {"rounds": max_rounds}


def _row_to_awareness_settings(
    row: sqlite3.Row | None,
    *,
    session_id: str,
    target_date_iso: str,
) -> FocusAwarenessSettingsResponse:
    if row is None:
        return FocusAwarenessSettingsResponse(
            session_id=session_id,
            focus_cam_enabled=False,
            screen_watch_enabled=False,
            thresholds=AwarenessThresholds(**default_awareness_thresholds()),
            allowlist=list(DEFAULT_AWARENESS_ALLOWLIST),
            blocklist=list(DEFAULT_AWARENESS_BLOCKLIST),
            checkins_today=0,
            checkins_date=target_date_iso,
            updated_at=utc_now_iso(),
        )

    merged_thresholds = _stored_thresholds(row["thresholds_json"])
    stored_date = row["checkins_date"]
    checkins_today = int(row["checkins_today"]) if stored_date == target_date_iso else 0
    return FocusAwarenessSettingsResponse(
        session_id=session_id,
        focus_cam_enabled=bool(row["focus_cam_enabled"]),
        screen_watch_enabled=bool(row["screen_watch_enabled"]),
        thresholds=AwarenessThresholds(**merged_thresholds),
        allowlist=_parse_json_str_list(row["allowlist_json"], DEFAULT_AWARENESS_ALLOWLIST),
        blocklist=_parse_json_str_list(row["blocklist_json"], DEFAULT_AWARENESS_BLOCKLIST),
        checkins_today=checkins_today,
        checkins_date=target_date_iso,
        updated_at=str(row["updated_at"]),
    )


def _daily_game_coins_earned_on_conn(
    conn: sqlite3.Connection,
    *,
    session_id: str,
    target_date_iso: str,
) -> int:
    row = conn.execute(
        """
        SELECT COALESCE(SUM(delta), 0)
        FROM coin_transactions
        WHERE session_id = ? AND reason = 'game_completion' AND reference_id LIKE ?
        """,
        (session_id, f"{target_date_iso}:%"),
    ).fetchone()
    return max(0, int(row[0])) if row is not None else 0


class ActivitiesRepository:
    """Persistence repository for focus_sessions, game_scores, and linked memory updates."""

    def __init__(self, db_path: str | Path | None = None, *, initialize: bool = True) -> None:
        self._db_path = get_db_path(db_path)
        if initialize:
            init_db(self._db_path)

    @property
    def db_path(self) -> str:
        """Return the resolved SQLite path used by this repository instance."""
        return self._db_path

    def start_focus(
        self,
        *,
        session_id: str,
        duration_sec: int,
        topic: str | None = None,
    ) -> FocusStartResponse:
        """Create and persist a new in-progress focus sprint."""
        focus_id = f"foc_{uuid4().hex[:12]}"
        started_at = utc_now_iso()
        status = "in_progress"

        with db_session(self._db_path) as conn:
            conn.execute(
                """
                INSERT INTO focus_sessions (id, session_id, duration_sec, topic, status, started_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (focus_id, session_id, duration_sec, topic, status, started_at),
            )

        return FocusStartResponse(
            focus_id=focus_id,
            session_id=session_id,
            status=status,
            duration_sec=duration_sec,
            topic=topic,
            started_at=started_at,
        )

    def complete_focus(
        self,
        *,
        session_id: str,
        focus_id: str,
        completed: bool,
        local_date: str | None = None,
        timezone_offset_min: int | None = None,
        focus_cam_active: bool = False,
    ) -> FocusCompleteResponse | None:
        """Finalize a focus sprint atomically and credit active study minutes and coins."""
        target_status = "completed" if completed else "cancelled"
        completed_at = utc_now_iso()
        resolved_date = (
            resolve_local_date(
                local_date=local_date,
                timezone_offset_min=timezone_offset_min,
                now_utc=_parse_utc_iso(completed_at),
            )
            if completed
            else None
        )

        with db_session(self._db_path) as conn:
            # Run the conditional UPDATE first so SQLite takes a write lock upfront
            # and concurrent completes cannot race on a stale SELECT.
            cursor = conn.execute(
                """
                UPDATE focus_sessions
                SET status = ?, completed_at = ?
                WHERE id = ? AND session_id = ? AND status = 'in_progress'
                """,
                (target_status, completed_at, focus_id, session_id),
            )
            transitioned = cursor.rowcount == 1
            row = conn.execute(
                "SELECT status, duration_sec, started_at FROM focus_sessions "
                "WHERE id = ? AND session_id = ?",
                (focus_id, session_id),
            ).fetchone()
            if row is None:
                return None
            final_status = target_status if transitioned else str(row["status"])

            total_row = conn.execute(
                "SELECT COUNT(*) FROM focus_sessions WHERE session_id = ? AND status = 'completed'",
                (session_id,),
            ).fetchone()
            completed_sprints_total = int(total_row[0]) if total_row is not None else 0

            memory_updates: list[MemoryFact] = []
            reward_summary: RewardSummary | None = None
            if transitioned and completed:
                memory_updates.append(
                    upsert_memory_on_conn(
                        conn,
                        session_id=session_id,
                        category=MemoryCategory.FOCUS_STAT,
                        key="completed_focus_sprints",
                        value=str(completed_sprints_total),
                        confidence=1.0,
                    )
                )
                elapsed_sec = _elapsed_seconds(str(row["started_at"]), completed_at)
                minutes_added, coins_earned = calculate_sprint_rewards(
                    duration_sec=int(row["duration_sec"]),
                    elapsed_sec=elapsed_sec,
                )
                if resolved_date is None:  # completed=True always resolves a date above
                    raise RuntimeError("local date was not resolved for a completed sprint")
                focus_cam_bonus_unit = get_focus_cam_bonus_coins()
                focus_cam_bonus = (
                    focus_cam_bonus_unit if focus_cam_active and minutes_added > 0 else 0
                )
                reward_summary = record_study_progress_on_conn(
                    conn,
                    session_id=session_id,
                    focus_id=focus_id,
                    minutes_added=minutes_added,
                    coins_earned=coins_earned,
                    target_date=resolved_date,
                    focus_cam_bonus_coins=focus_cam_bonus,
                )

        return FocusCompleteResponse(
            focus_id=focus_id,
            status=final_status,
            completed_sprints_total=completed_sprints_total,
            memory_updates=memory_updates,
            reward_summary=reward_summary,
        )

    def record_focus_checkin(
        self,
        *,
        session_id: str,
        focus_id: str,
        topic: str | None = None,
        achieved: bool,
    ) -> FocusCheckinResponse | None:
        """Record sprint goal check-in and upsert milestone or weak_topic memory."""
        with db_session(self._db_path) as conn:
            row = conn.execute(
                "SELECT id, topic FROM focus_sessions WHERE id = ? AND session_id = ?",
                (focus_id, session_id),
            ).fetchone()
            if row is None:
                return None

            stored_topic = row["topic"].strip() if isinstance(row["topic"], str) else ""
            resolved_topic = topic if topic is not None else (stored_topic or None)

            conn.execute(
                """
                UPDATE focus_sessions
                SET goal_achieved = ?, checked_in_at = ?
                WHERE id = ? AND session_id = ?
                """,
                (1 if achieved else 0, utc_now_iso(), focus_id, session_id),
            )

            memory_updates: list[MemoryFact] = []
            if achieved:
                memory_updates.append(
                    upsert_memory_on_conn(
                        conn,
                        session_id=session_id,
                        category=MemoryCategory.FOCUS_STAT,
                        key="last_completed_goal",
                        value=resolved_topic or "Completed focus sprint",
                        confidence=1.0,
                    )
                )
            elif resolved_topic is not None:
                memory_updates.append(
                    upsert_memory_on_conn(
                        conn,
                        session_id=session_id,
                        category=MemoryCategory.SUBJECT,
                        key="weak_topic",
                        value=resolved_topic,
                        confidence=0.9,
                    )
                )

        return FocusCheckinResponse(
            focus_id=focus_id,
            achieved=achieved,
            memory_updates=memory_updates,
        )

    def record_simon_result(
        self,
        *,
        session_id: str,
        won: bool,
        score: int,
        rounds: int,
    ) -> SimonResultResponse:
        """Persist a Simon Says result and upsert last-game and high-score memories."""
        game_id = f"gam_{uuid4().hex[:12]}"
        played_at = utc_now_iso()
        outcome = "won" if won else "lost"
        summary = f"Student {outcome} (score {score}, {rounds} rounds)"

        with db_session(self._db_path) as conn:
            conn.execute(
                """
                INSERT INTO game_scores (id, session_id, game_type, won, score, rounds, played_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (game_id, session_id, "simon_says", 1 if won else 0, score, rounds, played_at),
            )
            high_row = conn.execute(
                """
                SELECT COALESCE(MAX(score), 0)
                FROM game_scores
                WHERE session_id = ? AND game_type = 'simon_says'
                """,
                (session_id,),
            ).fetchone()
            high_score = int(high_row[0]) if high_row is not None else score

            high_score_mem = upsert_memory_on_conn(
                conn,
                session_id=session_id,
                category=MemoryCategory.GAME_RESULT,
                key="simon_high_score",
                value=str(high_score),
                confidence=1.0,
            )
            last_game_mem = upsert_memory_on_conn(
                conn,
                session_id=session_id,
                category=MemoryCategory.GAME_RESULT,
                key="last_simon_says",
                value=summary,
                confidence=1.0,
            )

        return SimonResultResponse(
            game_id=game_id,
            session_id=session_id,
            recorded=True,
            high_score=high_score,
            memory_updates=[last_game_mem, high_score_mem],
        )

    def record_game_result(
        self,
        *,
        session_id: str,
        game_type: str,
        won: bool,
        score: int,
        rounds: int,
        metadata: dict[str, GameMetadataScalar] | None = None,
        local_date: str | None = None,
        timezone_offset_min: int | None = None,
    ) -> GameResultResponse:
        """Persist a generic mini-game result, update memories, and award capped game coins."""
        game_id = f"gam_{uuid4().hex[:12]}"
        played_at = utc_now_iso()
        target_date = resolve_local_date(
            local_date=local_date,
            timezone_offset_min=timezone_offset_min,
            now_utc=_parse_utc_iso(played_at),
        )
        target_date_iso = target_date.isoformat()
        outcome = "won" if won else "lost"
        summary = f"Student {outcome} (score {score}, {rounds} rounds)"
        metadata_json = json.dumps(metadata) if metadata is not None else None
        last_key, high_key = _game_memory_keys(game_type)

        with db_session(self._db_path) as conn:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute(
                """
                INSERT INTO game_scores (
                    id, session_id, game_type, won, score, rounds, played_at, metadata_json
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    game_id,
                    session_id,
                    game_type,
                    1 if won else 0,
                    score,
                    rounds,
                    played_at,
                    metadata_json,
                ),
            )
            game_rows = conn.execute(
                """
                SELECT won, score, rounds, metadata_json
                FROM game_scores
                WHERE session_id = ? AND game_type = ?
                """,
                (session_id, game_type),
            ).fetchall()
            high_score = max((int(row["score"]) for row in game_rows), default=score)
            best_metric = _compute_best_metric(game_rows)

            high_score_mem = upsert_memory_on_conn(
                conn,
                session_id=session_id,
                category=MemoryCategory.GAME_RESULT,
                key=high_key,
                value=str(high_score),
                confidence=1.0,
            )
            last_game_mem = upsert_memory_on_conn(
                conn,
                session_id=session_id,
                category=MemoryCategory.GAME_RESULT,
                key=last_key,
                value=summary,
                confidence=1.0,
            )

            coins_earned = 0
            game_completion_coins = get_game_completion_coins()
            if game_completion_coins > 0 and (won or score > 0 or rounds > 0):
                already_today = _daily_game_coins_earned_on_conn(
                    conn,
                    session_id=session_id,
                    target_date_iso=target_date_iso,
                )
                remaining_cap = max(0, GAME_DAILY_COIN_CAP - already_today)
                coins_earned = min(game_completion_coins, remaining_cap)

            if coins_earned > 0:
                total_coins = credit_coins_on_conn(
                    conn,
                    session_id=session_id,
                    delta=coins_earned,
                    reason="game_completion",
                    reference_id=f"{target_date_iso}:{game_id}",
                )
            else:
                total_coins = ensure_wallet_on_conn(conn, session_id)

        return GameResultResponse(
            game_id=game_id,
            session_id=session_id,
            game_type=game_type,
            recorded=True,
            high_score=high_score,
            best_metric=best_metric,
            coins_earned=coins_earned,
            total_coins=total_coins,
            memory_updates=[last_game_mem, high_score_mem],
        )

    def get_game_high_scores(self, session_id: str) -> GameHighScoresResponse:
        """Return per-game best scores, play/win counts, and best metrics for a session."""
        with db_session(self._db_path) as conn:
            rows = conn.execute(
                """
                SELECT game_type, won, score, rounds, played_at, metadata_json
                FROM game_scores
                WHERE session_id = ?
                ORDER BY played_at ASC, rowid ASC
                """,
                (session_id,),
            ).fetchall()

        grouped: dict[str, list[sqlite3.Row]] = {}
        for row in rows:
            grouped.setdefault(str(row["game_type"]), []).append(row)

        scores: dict[str, GameHighScoreEntry] = {}
        for game_type, game_rows in sorted(grouped.items()):
            scores[game_type] = GameHighScoreEntry(
                game_type=game_type,
                high_score=max(int(row["score"]) for row in game_rows),
                plays=len(game_rows),
                wins=sum(1 for row in game_rows if bool(row["won"])),
                best_metric=_compute_best_metric(game_rows),
                last_played_at=max(str(row["played_at"]) for row in game_rows),
            )
        return GameHighScoresResponse(session_id=session_id, scores=scores)

    def get_awareness_settings(
        self,
        *,
        session_id: str,
        local_date: str | None = None,
        timezone_offset_min: int | None = None,
    ) -> FocusAwarenessSettingsResponse:
        """Return opt-in Focus Awareness settings and date-scoped daily check-in count."""
        target_date_iso = resolve_local_date(
            local_date=local_date,
            timezone_offset_min=timezone_offset_min,
        ).isoformat()
        with db_session(self._db_path) as conn:
            row = conn.execute(
                "SELECT * FROM focus_awareness_settings WHERE session_id = ?",
                (session_id,),
            ).fetchone()
        return _row_to_awareness_settings(
            row,
            session_id=session_id,
            target_date_iso=target_date_iso,
        )

    def update_awareness_settings(
        self,
        *,
        session_id: str,
        focus_cam_enabled: bool | None = None,
        screen_watch_enabled: bool | None = None,
        thresholds: AwarenessThresholdsPatch | None = None,
        allowlist: list[str] | None = None,
        blocklist: list[str] | None = None,
        local_date: str | None = None,
        timezone_offset_min: int | None = None,
    ) -> FocusAwarenessSettingsResponse:
        """Partially update and persist opt-in Focus Awareness settings for a session."""
        target_date_iso = resolve_local_date(
            local_date=local_date,
            timezone_offset_min=timezone_offset_min,
        ).isoformat()
        now = utc_now_iso()

        with db_session(self._db_path) as conn:
            conn.execute("BEGIN IMMEDIATE")
            existing = conn.execute(
                "SELECT * FROM focus_awareness_settings WHERE session_id = ?",
                (session_id,),
            ).fetchone()

            if existing is None:
                cur_cam = False
                cur_screen = False
                cur_thresholds = default_awareness_thresholds()
                cur_allowlist = list(DEFAULT_AWARENESS_ALLOWLIST)
                cur_blocklist = list(DEFAULT_AWARENESS_BLOCKLIST)
                cur_checkins = 0
                cur_checkins_date: str | None = None
            else:
                cur_cam = bool(existing["focus_cam_enabled"])
                cur_screen = bool(existing["screen_watch_enabled"])
                cur_thresholds = _stored_thresholds(existing["thresholds_json"])
                cur_allowlist = _parse_json_str_list(
                    existing["allowlist_json"],
                    DEFAULT_AWARENESS_ALLOWLIST,
                )
                cur_blocklist = _parse_json_str_list(
                    existing["blocklist_json"],
                    DEFAULT_AWARENESS_BLOCKLIST,
                )
                cur_checkins = int(existing["checkins_today"])
                cur_checkins_date = existing["checkins_date"]

            new_cam = cur_cam if focus_cam_enabled is None else focus_cam_enabled
            new_screen = cur_screen if screen_watch_enabled is None else screen_watch_enabled
            if thresholds is not None:
                patch_data = thresholds.model_dump(exclude_unset=True)
                for key, val in patch_data.items():
                    if val is not None:
                        cur_thresholds[key] = val
            validated_thresholds = AwarenessThresholds(**cur_thresholds)
            new_allowlist = cur_allowlist if allowlist is None else allowlist
            new_blocklist = cur_blocklist if blocklist is None else blocklist

            conn.execute(
                """
                INSERT INTO focus_awareness_settings (
                    session_id,
                    focus_cam_enabled,
                    screen_watch_enabled,
                    thresholds_json,
                    allowlist_json,
                    blocklist_json,
                    checkins_today,
                    checkins_date,
                    updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(session_id) DO UPDATE SET
                    focus_cam_enabled = excluded.focus_cam_enabled,
                    screen_watch_enabled = excluded.screen_watch_enabled,
                    thresholds_json = excluded.thresholds_json,
                    allowlist_json = excluded.allowlist_json,
                    blocklist_json = excluded.blocklist_json,
                    updated_at = excluded.updated_at
                """,
                (
                    session_id,
                    1 if new_cam else 0,
                    1 if new_screen else 0,
                    _thresholds_json(validated_thresholds),
                    json.dumps(new_allowlist),
                    json.dumps(new_blocklist),
                    cur_checkins,
                    cur_checkins_date,
                    now,
                ),
            )
            saved = conn.execute(
                "SELECT * FROM focus_awareness_settings WHERE session_id = ?",
                (session_id,),
            ).fetchone()

        return _row_to_awareness_settings(
            saved,
            session_id=session_id,
            target_date_iso=target_date_iso,
        )

    def log_awareness_checkin(
        self,
        *,
        session_id: str,
        increment_checkin: bool = True,
        tuning_hint: str | None = None,
        local_date: str | None = None,
        timezone_offset_min: int | None = None,
    ) -> FocusAwarenessLogResponse:
        """Increment date-scoped checkins_today and optionally store a benign tuning_hint."""
        target_date_iso = resolve_local_date(
            local_date=local_date,
            timezone_offset_min=timezone_offset_min,
        ).isoformat()
        now = utc_now_iso()

        with db_session(self._db_path) as conn:
            conn.execute("BEGIN IMMEDIATE")
            existing = conn.execute(
                "SELECT checkins_today, checkins_date FROM focus_awareness_settings "
                "WHERE session_id = ?",
                (session_id,),
            ).fetchone()

            if existing is None:
                next_date = target_date_iso
                next_count = 1 if increment_checkin else 0
                conn.execute(
                    """
                    INSERT INTO focus_awareness_settings (
                        session_id,
                        focus_cam_enabled,
                        screen_watch_enabled,
                        thresholds_json,
                        allowlist_json,
                        blocklist_json,
                        checkins_today,
                        checkins_date,
                        updated_at
                    )
                    VALUES (?, 0, 0, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        session_id,
                        json.dumps(default_awareness_thresholds()),
                        json.dumps(list(DEFAULT_AWARENESS_ALLOWLIST)),
                        json.dumps(list(DEFAULT_AWARENESS_BLOCKLIST)),
                        next_count,
                        next_date,
                        now,
                    ),
                )
            else:
                stored_count = int(existing["checkins_today"])
                stored_date: str | None = existing["checkins_date"]
                if stored_date is None or target_date_iso > stored_date:
                    next_date = target_date_iso
                    next_count = 1 if increment_checkin else 0
                elif target_date_iso == stored_date:
                    next_date = stored_date
                    next_count = stored_count + (1 if increment_checkin else 0)
                else:
                    # Never rewind stored date/count on a delayed request from an earlier day.
                    next_date = stored_date
                    next_count = stored_count

                conn.execute(
                    """
                    UPDATE focus_awareness_settings
                    SET checkins_today = ?, checkins_date = ?, updated_at = ?
                    WHERE session_id = ?
                    """,
                    (next_count, next_date, now, session_id),
                )

            tuning_hint_saved = False
            if tuning_hint is not None:
                upsert_memory_on_conn(
                    conn,
                    session_id=session_id,
                    category=MemoryCategory.PREFERENCE,
                    key="focus_tuning_hint",
                    value=tuning_hint,
                    confidence=1.0,
                )
                tuning_hint_saved = True

        return FocusAwarenessLogResponse(
            session_id=session_id,
            checkins_today=next_count,
            checkins_date=next_date,
            tuning_hint_saved=tuning_hint_saved,
        )
