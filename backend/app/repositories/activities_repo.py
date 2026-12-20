"""SQLite repository for Focus Mode sprints and Simon Says game score logging."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from app.db import db_session, get_db_path, init_db
from app.economy_config import calculate_sprint_rewards
from app.repositories.memory_repo import upsert_memory_on_conn, utc_now_iso
from app.repositories.streaks_repo import record_study_progress_on_conn, resolve_local_date
from app.schemas.activities import (
    FocusCheckinResponse,
    FocusCompleteResponse,
    FocusStartResponse,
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
                reward_summary = record_study_progress_on_conn(
                    conn,
                    session_id=session_id,
                    focus_id=focus_id,
                    minutes_added=minutes_added,
                    coins_earned=coins_earned,
                    target_date=resolved_date,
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
