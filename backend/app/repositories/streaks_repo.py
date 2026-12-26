"""SQLite repository implementing daily 60m study streaks, freezes, milestones, and rest days."""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from app.db import db_session, get_db_path, init_db
from app.economy_config import (
    COMEBACK_BONUS_COINS,
    MILESTONE_BY_DAYS,
    REST_DAY_WINDOW_DAYS,
    STREAK_MILESTONES,
    get_coins_per_25m,
    get_daily_goal_minutes,
    get_max_local_date_skew_days,
)
from app.repositories.memory_repo import utc_now_iso
from app.repositories.store_repo import credit_coins_on_conn, ensure_wallet_on_conn
from app.schemas.streaks import (
    NextMilestoneInfo,
    RestDayResponse,
    RewardSummary,
    StreakStatusResponse,
)


class RestDayAlreadyClaimedError(RuntimeError):
    """Raised when a student attempts a second Weekly Rest Day within 7 days."""

    def __init__(self, last_rest_date: str) -> None:
        self.last_rest_date = last_rest_date
        super().__init__(
            f"Weekly Rest Day already claimed on {last_rest_date} "
            f"(limit 1 per {REST_DAY_WINDOW_DAYS} days)."
        )


class LocalDateOutOfRangeError(ValueError):
    """Raised when client local_date exceeds REBOT_MAX_LOCAL_DATE_SKEW_DAYS from server UTC."""

    def __init__(self, local_date: date, utc_today: date, max_skew: int) -> None:
        self.local_date = local_date
        self.utc_today = utc_today
        self.max_skew = max_skew
        super().__init__(
            f"local_date '{local_date.isoformat()}' differs from server UTC date "
            f"'{utc_today.isoformat()}' by more than {max_skew} day(s)."
        )


def resolve_local_date(
    *,
    local_date: str | None = None,
    timezone_offset_min: int | None = None,
    now_utc: datetime | None = None,
) -> date:
    """Resolve the student's calendar date using local_date, timezone offset, or UTC."""
    base_now = now_utc or datetime.now(UTC)
    if local_date is not None:
        resolved = date.fromisoformat(local_date)
        max_skew = get_max_local_date_skew_days()
        if max_skew is not None:
            utc_today = base_now.date()
            if abs((resolved - utc_today).days) > max_skew:
                raise LocalDateOutOfRangeError(resolved, utc_today, max_skew)
        return resolved
    if timezone_offset_min is not None:
        return (base_now + timedelta(minutes=timezone_offset_min)).date()
    return base_now.date()


def _parse_claimed_milestones(raw_json: str | None) -> list[int]:
    if not raw_json:
        return []
    try:
        parsed = json.loads(raw_json)
    except json.JSONDecodeError:
        return []
    if not isinstance(parsed, list):
        return []
    result: list[int] = []
    for item in parsed:
        if isinstance(item, int) and not isinstance(item, bool):
            result.append(item)
    return sorted(set(result))


def _compute_next_milestone(
    current_streak: int,
    claimed_milestones: list[int],
) -> NextMilestoneInfo | None:
    claimed_set = set(claimed_milestones)
    for rule in STREAK_MILESTONES:
        if rule.days > current_streak and rule.days not in claimed_set:
            return NextMilestoneInfo(
                days=rule.days,
                bonus_coins=rule.bonus_coins,
                days_remaining=rule.days - current_streak,
            )
    return None


def _is_rest_day_available(last_rest_date: str | None, target_date: date) -> bool:
    if last_rest_date is None:
        return True
    last_rest = date.fromisoformat(last_rest_date)
    return (target_date - last_rest).days >= REST_DAY_WINDOW_DAYS


def _evaluate_streak_continuity(
    *,
    current_streak: int,
    last_goal_date: str | None,
    target_date: date,
    freezes_available: int,
    last_rest_date: str | None,
) -> tuple[bool, int]:
    """Evaluate gap from last_goal_date and return (streak_broken, freezes_consumed)."""
    if last_goal_date is None or current_streak <= 0:
        return (False, 0)
    last_goal = date.fromisoformat(last_goal_date)
    gap_days = (target_date - last_goal).days
    if gap_days <= 1:
        return (False, 0)

    missed_days = gap_days - 1
    rest_covered = 0
    if last_rest_date is not None:
        rest_d = date.fromisoformat(last_rest_date)
        if last_goal < rest_d < target_date:
            rest_covered = 1
    uncovered_missed = max(0, missed_days - rest_covered)
    if freezes_available >= uncovered_missed:
        return (False, uncovered_missed)
    return (True, 0)


def _build_status_note(
    *,
    current_streak: int,
    today_minutes: int,
    daily_goal_minutes: int,
    last_rest_date: str | None,
    target_date: date,
    next_milestone: NextMilestoneInfo | None,
    streak_broken: bool = False,
) -> str:
    target_iso = target_date.isoformat()
    if last_rest_date == target_iso:
        return "Weekly rest day active — your streak stays safe today!"
    remaining = max(0, daily_goal_minutes - today_minutes)
    if remaining == 0:
        if next_milestone is not None:
            return (
                f"Day {current_streak}! Next milestone: {next_milestone.days} days "
                f"({next_milestone.days_remaining} to go)."
            )
        return f"Day {current_streak}! Today's {daily_goal_minutes}-minute goal is complete!"
    if streak_broken:
        if today_minutes > 0:
            return (
                f"{remaining} minutes more to restart your streak with a "
                f"+{COMEBACK_BONUS_COINS} comeback bonus!"
            )
        return (
            f"Streak paused — study {daily_goal_minutes} minutes today to restart with a "
            f"+{COMEBACK_BONUS_COINS} comeback bonus!"
        )
    if today_minutes > 0:
        return f"{remaining} minutes more and today counts!"
    return f"Study {daily_goal_minutes} minutes today to keep your streak growing."


def _ensure_streak_row_on_conn(conn: sqlite3.Connection, session_id: str) -> sqlite3.Row:
    now = utc_now_iso()
    conn.execute(
        """
        INSERT OR IGNORE INTO streak_state (
            session_id,
            current_streak,
            longest_streak,
            last_goal_date,
            today_date,
            today_minutes,
            freezes_available,
            last_rest_date,
            claimed_milestones,
            comeback_last_broken_date,
            updated_at
        )
        VALUES (?, 0, 0, NULL, NULL, 0, 0, NULL, '[]', NULL, ?)
        """,
        (session_id, now),
    )
    row = conn.execute(
        "SELECT * FROM streak_state WHERE session_id = ?",
        (session_id,),
    ).fetchone()
    if row is None:
        raise RuntimeError("Streak state row could not be created.")
    return row


def record_study_progress_on_conn(
    conn: sqlite3.Connection,
    *,
    session_id: str,
    focus_id: str,
    minutes_added: int,
    coins_earned: int,
    target_date: date,
    focus_cam_bonus_coins: int = 0,
) -> RewardSummary:
    """Apply active focus minutes, coins, daily goal completion, and milestones atomically."""
    now = utc_now_iso()
    daily_goal_minutes = get_daily_goal_minutes()
    target_iso = target_date.isoformat()

    row = _ensure_streak_row_on_conn(conn, session_id)
    current_streak = int(row["current_streak"])
    longest_streak = int(row["longest_streak"])
    last_goal_date: str | None = row["last_goal_date"]
    stored_today_date: str | None = row["today_date"]
    stored_today_minutes = int(row["today_minutes"])
    freezes_available = int(row["freezes_available"])
    last_rest_date: str | None = row["last_rest_date"]
    claimed_milestones = _parse_claimed_milestones(row["claimed_milestones"])
    comeback_last_broken_date: str | None = row["comeback_last_broken_date"]

    if stored_today_date is None:
        today_date_to_store = target_iso
        today_minutes = max(0, minutes_added)
    else:
        stored_today_d = date.fromisoformat(stored_today_date)
        if target_date > stored_today_d:
            today_date_to_store = target_iso
            today_minutes = max(0, minutes_added)
        elif target_date == stored_today_d:
            today_date_to_store = target_iso
            today_minutes = stored_today_minutes + max(0, minutes_added)
        else:
            # Never rewind today's date/minutes when a delayed sprint lands with an earlier date.
            today_date_to_store = stored_today_date
            today_minutes = stored_today_minutes

    daily_goal_just_completed = False
    milestone_reached: int | None = None
    milestone_bonus_coins = 0
    freeze_earned = 0
    comeback_bonus = 0

    is_forward_goal_day = last_goal_date is None or target_date > date.fromisoformat(last_goal_date)
    if (
        today_date_to_store == target_iso
        and today_minutes >= daily_goal_minutes
        and is_forward_goal_day
    ):
        daily_goal_just_completed = True
        if last_goal_date is None:
            new_streak = 1
        else:
            broken, freezes_consumed = _evaluate_streak_continuity(
                current_streak=current_streak,
                last_goal_date=last_goal_date,
                target_date=target_date,
                freezes_available=freezes_available,
                last_rest_date=last_rest_date,
            )
            if broken:
                new_streak = 1
                if comeback_last_broken_date != last_goal_date:
                    comeback_bonus = COMEBACK_BONUS_COINS
                    comeback_last_broken_date = last_goal_date
            else:
                freezes_available -= freezes_consumed
                new_streak = current_streak + 1

        current_streak = new_streak
        longest_streak = max(longest_streak, current_streak)
        last_goal_date = target_iso

        rule = MILESTONE_BY_DAYS.get(current_streak)
        if rule is not None and rule.days not in claimed_milestones:
            claimed_milestones = sorted([*claimed_milestones, rule.days])
            milestone_reached = rule.days
            milestone_bonus_coins = rule.bonus_coins
            freeze_earned = rule.freeze_reward
            freezes_available += freeze_earned

    conn.execute(
        """
        UPDATE streak_state
        SET current_streak = ?,
            longest_streak = ?,
            last_goal_date = ?,
            today_date = ?,
            today_minutes = ?,
            freezes_available = ?,
            claimed_milestones = ?,
            comeback_last_broken_date = ?,
            updated_at = ?
        WHERE session_id = ?
        """,
        (
            current_streak,
            longest_streak,
            last_goal_date,
            today_date_to_store,
            today_minutes,
            freezes_available,
            json.dumps(claimed_milestones),
            comeback_last_broken_date,
            now,
            session_id,
        ),
    )

    safe_focus_cam_bonus = max(0, focus_cam_bonus_coins)
    total_coins = ensure_wallet_on_conn(conn, session_id)
    if coins_earned > 0:
        total_coins = credit_coins_on_conn(
            conn,
            session_id=session_id,
            delta=coins_earned,
            reason="focus_sprint",
            reference_id=focus_id,
        )
    if safe_focus_cam_bonus > 0:
        total_coins = credit_coins_on_conn(
            conn,
            session_id=session_id,
            delta=safe_focus_cam_bonus,
            reason="focus_cam_bonus",
            reference_id=focus_id,
        )
    if milestone_bonus_coins > 0 and milestone_reached is not None:
        total_coins = credit_coins_on_conn(
            conn,
            session_id=session_id,
            delta=milestone_bonus_coins,
            reason="streak_milestone",
            reference_id=f"milestone_{milestone_reached}",
        )
    if comeback_bonus > 0:
        total_coins = credit_coins_on_conn(
            conn,
            session_id=session_id,
            delta=comeback_bonus,
            reason="streak_comeback",
            reference_id=target_iso,
        )

    next_milestone = _compute_next_milestone(current_streak, claimed_milestones)

    return RewardSummary(
        coins_earned=coins_earned + safe_focus_cam_bonus,
        total_coins=total_coins,
        minutes_added=minutes_added,
        today_minutes=today_minutes,
        daily_goal_minutes=daily_goal_minutes,
        daily_goal_just_completed=daily_goal_just_completed,
        streak=current_streak,
        longest_streak=longest_streak,
        milestone_reached=milestone_reached,
        milestone_bonus_coins=milestone_bonus_coins,
        freeze_earned=freeze_earned,
        freezes_available=freezes_available,
        comeback_bonus=comeback_bonus,
        next_milestone=next_milestone,
        reaction=None,
    )


class StreaksRepository:
    """Persistence repository for querying streak status and claiming weekly rest days."""

    def __init__(self, db_path: str | Path | None = None, *, initialize: bool = True) -> None:
        self._db_path = get_db_path(db_path)
        if initialize:
            init_db(self._db_path)

    @property
    def db_path(self) -> str:
        """Return the resolved SQLite path used by this repository instance."""
        return self._db_path

    def get_status(
        self,
        *,
        session_id: str,
        local_date: str | None = None,
        timezone_offset_min: int | None = None,
    ) -> StreakStatusResponse:
        """Return current wallet coins, daily progress, streak, and milestone roadmap."""
        target_date = resolve_local_date(
            local_date=local_date,
            timezone_offset_min=timezone_offset_min,
        )
        with db_session(self._db_path) as conn:
            return self._build_status_on_conn(conn, session_id=session_id, target_date=target_date)

    def claim_rest_day(
        self,
        *,
        session_id: str,
        local_date: str | None = None,
        timezone_offset_min: int | None = None,
    ) -> RestDayResponse:
        """Mark target_date as the student's Weekly Rest Day (at most once per 7 days)."""
        target_date = resolve_local_date(
            local_date=local_date,
            timezone_offset_min=timezone_offset_min,
        )
        target_iso = target_date.isoformat()
        now = utc_now_iso()

        with db_session(self._db_path) as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = _ensure_streak_row_on_conn(conn, session_id)
            last_rest_date: str | None = row["last_rest_date"]
            if last_rest_date is not None:
                days_since = (target_date - date.fromisoformat(last_rest_date)).days
                if days_since < REST_DAY_WINDOW_DAYS:
                    raise RestDayAlreadyClaimedError(last_rest_date)

            conn.execute(
                """
                UPDATE streak_state
                SET last_rest_date = ?, updated_at = ?
                WHERE session_id = ?
                """,
                (target_iso, now, session_id),
            )
            status_obj = self._build_status_on_conn(
                conn,
                session_id=session_id,
                target_date=target_date,
            )

        return RestDayResponse(**status_obj.model_dump(), reaction=None)

    @staticmethod
    def _build_status_on_conn(
        conn: sqlite3.Connection,
        *,
        session_id: str,
        target_date: date,
    ) -> StreakStatusResponse:
        daily_goal_minutes = get_daily_goal_minutes()
        target_iso = target_date.isoformat()

        wallet_row = conn.execute(
            "SELECT coins FROM student_wallet WHERE session_id = ?",
            (session_id,),
        ).fetchone()
        coins = int(wallet_row["coins"]) if wallet_row is not None else 0

        row = conn.execute(
            "SELECT * FROM streak_state WHERE session_id = ?",
            (session_id,),
        ).fetchone()
        if row is None:
            next_ms = _compute_next_milestone(0, [])
            return StreakStatusResponse(
                session_id=session_id,
                coins=coins,
                current_streak=0,
                longest_streak=0,
                last_goal_date=None,
                today_date=target_iso,
                today_minutes=0,
                daily_goal_minutes=daily_goal_minutes,
                coins_per_25_minutes=get_coins_per_25m(),
                freezes_available=0,
                rest_day_available_this_week=True,
                last_rest_date=None,
                claimed_milestones=[],
                next_milestone=next_ms,
                status_note=_build_status_note(
                    current_streak=0,
                    today_minutes=0,
                    daily_goal_minutes=daily_goal_minutes,
                    last_rest_date=None,
                    target_date=target_date,
                    next_milestone=next_ms,
                ),
            )

        current_streak = int(row["current_streak"])
        longest_streak = int(row["longest_streak"])
        last_goal_date: str | None = row["last_goal_date"]
        today_minutes = int(row["today_minutes"]) if row["today_date"] == target_iso else 0
        freezes_available = int(row["freezes_available"])
        last_rest_date: str | None = row["last_rest_date"]
        claimed_milestones = _parse_claimed_milestones(row["claimed_milestones"])
        rest_available = _is_rest_day_available(last_rest_date, target_date)
        streak_broken, _ = _evaluate_streak_continuity(
            current_streak=current_streak,
            last_goal_date=last_goal_date,
            target_date=target_date,
            freezes_available=freezes_available,
            last_rest_date=last_rest_date,
        )
        effective_streak = 0 if streak_broken else current_streak
        next_ms = _compute_next_milestone(effective_streak, claimed_milestones)

        return StreakStatusResponse(
            session_id=session_id,
            coins=coins,
            current_streak=effective_streak,
            longest_streak=longest_streak,
            streak_broken=streak_broken,
            last_goal_date=last_goal_date,
            today_date=target_iso,
            today_minutes=today_minutes,
            daily_goal_minutes=daily_goal_minutes,
            coins_per_25_minutes=get_coins_per_25m(),
            freezes_available=freezes_available,
            rest_day_available_this_week=rest_available,
            last_rest_date=last_rest_date,
            claimed_milestones=claimed_milestones,
            next_milestone=next_ms,
            status_note=_build_status_note(
                current_streak=effective_streak,
                today_minutes=today_minutes,
                daily_goal_minutes=daily_goal_minutes,
                last_rest_date=last_rest_date,
                target_date=target_date,
                next_milestone=next_ms,
                streak_broken=streak_broken,
            ),
        )
