"""Seed a fresh REVA session so one live 15-second sprint hits a streak milestone on stage.

Demo mode (REVA_ALLOW_DEMO_FAST_COINS=true) credits a sprint's scheduled length, so this
script can log real sprints through the public API instead of writing to the database:

- two earlier local days with the full daily goal (60 minutes), giving a 2-day streak;
- today with one minute short of the goal (59 of 60).

The next "15s Quick demo" sprint then adds 1 minute: today's goal completes, the streak
reaches Day 3 and the one-time 3-day milestone pays its bonus coins with confetti.

Uses only the standard library and runs on Python 3.9+ (the macOS system python3):

    python backend/scripts/seed_demo_streak.py [--api http://localhost:8000]
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from collections.abc import Callable

    # (method, path, JSON body or None) -> (HTTP status, parsed JSON body). Only used in
    # annotations, so the 3.10+ `X | None` syntax never runs on an older system python3.
    Requester = Callable[[str, str, dict[str, Any] | None], tuple[int, Any]]

DEFAULT_API = "http://localhost:8000"
DEFAULT_SESSION_ID = "student_default"
PRIOR_GOAL_DAYS = 2


class SeedError(RuntimeError):
    """Raised when the backend is not in a state the demo seed can safely build on."""


def http_requester(api_base: str) -> Requester:
    """Return a Requester that talks to a running backend over HTTP."""
    base = api_base.rstrip("/")

    def _request(method: str, path: str, body: dict[str, Any] | None) -> tuple[int, Any]:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(
            f"{base}{path}",
            data=data,
            method=method,
            headers={"Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return resp.status, json.loads(resp.read() or b"null")
        except urllib.error.HTTPError as exc:
            raw = exc.read()
            try:
                return exc.code, json.loads(raw or b"null")
            except ValueError:
                return exc.code, raw.decode("utf-8", "replace")

    return _request


def local_today() -> tuple[date, int]:
    """Return this machine's local calendar date and its UTC offset in minutes."""
    now = datetime.now().astimezone()
    offset = now.utcoffset()
    offset_min = int(offset.total_seconds() // 60) if offset is not None else 0
    return now.date(), offset_min


def _expect(status: int, body: Any, expected: int, action: str) -> Any:
    if status != expected:
        hint = ""
        if status == 422 and "local_date" in json.dumps(body):
            hint = (
                "\nThe backend rejected an earlier local date. Set "
                "REVA_MAX_LOCAL_DATE_SKEW_DAYS=off in .env for rehearsal, restart, and retry."
            )
        raise SeedError(f"{action} failed with HTTP {status}: {body}{hint}")
    return body


def _log_sprint(
    request: Requester,
    *,
    session_id: str,
    minutes: int,
    day: date,
    offset_min: int,
) -> dict[str, Any]:
    started = _expect(
        *request(
            "POST",
            "/v1/focus/start",
            {"session_id": session_id, "duration_sec": minutes * 60, "topic": "Demo warm-up"},
        ),
        201,
        "Starting a seed sprint",
    )
    return _expect(
        *request(
            "POST",
            "/v1/focus/complete",
            {
                "session_id": session_id,
                "focus_id": started["focus_id"],
                "completed": True,
                "local_date": day.isoformat(),
                "timezone_offset_min": offset_min,
            },
        ),
        200,
        f"Completing the seed sprint for {day.isoformat()}",
    )


def seed_demo_streak(
    request: Requester,
    *,
    session_id: str = DEFAULT_SESSION_ID,
    today: date | None = None,
    offset_min: int | None = None,
) -> dict[str, Any]:
    """Seed a 2-day streak plus 59 of 60 minutes today, and return the final streak status."""
    if today is None or offset_min is None:
        local_date, local_offset = local_today()
        today = today or local_date
        offset_min = local_offset if offset_min is None else offset_min
    query = "/v1/streaks?" + urllib.parse.urlencode(
        {
            "session_id": session_id,
            "local_date": today.isoformat(),
            "timezone_offset_min": offset_min,
        }
    )
    before = _expect(*request("GET", query, None), 200, "Reading the current streak")
    if before["current_streak"] or before["today_minutes"] or before["last_goal_date"]:
        raise SeedError(
            f"Session '{session_id}' already has streak progress "
            f"(Day {before['current_streak']}, {before['today_minutes']} minutes today). "
            "Click Reset All in the Memory Dashboard (or start from a fresh database) first."
        )

    goal = int(before["daily_goal_minutes"])
    for days_back in range(PRIOR_GOAL_DAYS, 0, -1):
        result = _log_sprint(
            request,
            session_id=session_id,
            minutes=goal,
            day=today - timedelta(days=days_back),
            offset_min=offset_min,
        )
        credited = (result.get("reward_summary") or {}).get("minutes_added", 0)
        if credited != goal:
            raise SeedError(
                f"The backend credited {credited} minutes instead of {goal}. "
                "Set REVA_ALLOW_DEMO_FAST_COINS=true in .env, restart the backend, and retry."
            )
    if goal > 1:  # with a 1-minute goal, "one minute short" is simply nothing logged today
        _log_sprint(
            request,
            session_id=session_id,
            minutes=goal - 1,
            day=today,
            offset_min=offset_min,
        )

    after = _expect(*request("GET", query, None), 200, "Reading the seeded streak")
    if after["current_streak"] != PRIOR_GOAL_DAYS or after["today_minutes"] != goal - 1:
        raise SeedError(f"Unexpected streak after seeding: {after}")
    return after


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--api", default=DEFAULT_API, help=f"Backend URL (default {DEFAULT_API})")
    parser.add_argument(
        "--session-id",
        default=DEFAULT_SESSION_ID,
        help=f"Session to seed (default {DEFAULT_SESSION_ID}, the one the web app uses)",
    )
    args = parser.parse_args(argv)
    try:
        status = seed_demo_streak(http_requester(args.api), session_id=args.session_id)
    except SeedError as exc:
        print(f"Seed failed: {exc}", file=sys.stderr)
        return 1
    except OSError as exc:
        print(f"Seed failed: cannot reach the backend at {args.api} ({exc}).", file=sys.stderr)
        return 1
    print(
        f"Seeded '{args.session_id}': Day {status['current_streak']} streak, "
        f"{status['today_minutes']} of {status['daily_goal_minutes']} minutes today, "
        f"{status['coins']} coins. One 15s Quick demo sprint now reaches the Day "
        f"{status['current_streak'] + 1} milestone."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
