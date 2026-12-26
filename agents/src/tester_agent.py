"""Deterministic headless validator (Tester Agent) for REBOT BehaviorJSON."""

from __future__ import annotations

import re
from typing import Any

from agents.src.schemas import BehaviorJSON, Keyframe, SoundPreset, ValidationResult
from pydantic import ValidationError

MIN_KEYFRAMES = 1
MAX_KEYFRAMES = 12
MIN_KEYFRAME_DURATION_MS = 250
MAX_KEYFRAME_DURATION_MS = 5000
MIN_TOTAL_DURATION_MS = 400
MAX_TOTAL_DURATION_MS = 15000
MIN_FLICKER_INTERVAL_MS = 250
MIN_TILT_DEG = -25.0
MAX_TILT_DEG = 25.0
MAX_TILT_DELTA_DEG = 30.0
MAX_SOUND_TRIGGERS = 3
HEX_COLOR_PATTERN = re.compile(r"^#[0-9A-Fa-f]{6}$")


def _format_validation_error(exc: ValidationError) -> list[str]:
    """Convert Pydantic validation errors into actionable feedback strings."""
    errors: list[str] = []
    for err in exc.errors():
        loc = ".".join(str(part) for part in err.get("loc", ())) or "behavior"
        msg = err.get("msg", "Invalid value")
        errors.append(f"Schema error at '{loc}': {msg}.")
    return errors


def _validate_keyframe(index: int, keyframe: Keyframe) -> list[str]:
    """Validate single-keyframe bounds for color, duration, and servo tilt."""
    errors: list[str] = []

    if not HEX_COLOR_PATTERN.match(keyframe.color):
        errors.append(
            f"Keyframe {index}: invalid hex color '{keyframe.color}'. "
            "Expected 6-digit hex '#RRGGBB' (e.g. '#38BDF8')."
        )

    if not (MIN_KEYFRAME_DURATION_MS <= keyframe.duration_ms <= MAX_KEYFRAME_DURATION_MS):
        errors.append(
            f"Keyframe {index}: duration_ms={keyframe.duration_ms} is outside "
            f"[{MIN_KEYFRAME_DURATION_MS}, {MAX_KEYFRAME_DURATION_MS}]ms."
        )

    if not (MIN_TILT_DEG <= keyframe.tilt_deg <= MAX_TILT_DEG):
        errors.append(
            f"Keyframe {index}: tilt_deg={keyframe.tilt_deg} exceeds physical servo "
            f"bounds [{MIN_TILT_DEG}, {MAX_TILT_DEG}] degrees."
        )

    return errors


def _validate_transitions(keyframes: list[Keyframe]) -> list[str]:
    """Validate cross-keyframe transitions for anti-flicker and tilt delta limits."""
    errors: list[str] = []

    for idx in range(1, len(keyframes)):
        prev_kf = keyframes[idx - 1]
        curr_kf = keyframes[idx]

        color_changed = prev_kf.color.upper() != curr_kf.color.upper()
        eyes_changed = prev_kf.eyes != curr_kf.eyes
        if (color_changed or eyes_changed) and prev_kf.duration_ms < MIN_FLICKER_INTERVAL_MS:
            errors.append(
                f"Anti-flicker violation between keyframe {idx - 1} and {idx}: "
                f"color/eye state changes after {prev_kf.duration_ms}ms "
                f"(< {MIN_FLICKER_INTERVAL_MS}ms minimum)."
            )

        tilt_delta = abs(curr_kf.tilt_deg - prev_kf.tilt_deg)
        if tilt_delta > MAX_TILT_DELTA_DEG:
            errors.append(
                f"Servo delta violation between keyframe {idx - 1} ({prev_kf.tilt_deg} deg) "
                f"and {idx} ({curr_kf.tilt_deg} deg): delta {tilt_delta:.1f} deg exceeds "
                f"max step delta of {MAX_TILT_DELTA_DEG} deg."
            )

    return errors


def validate_behavior(behavior: BehaviorJSON | dict[str, Any]) -> ValidationResult:
    """Run deterministic headless safety and schema checks on a candidate behavior."""
    if isinstance(behavior, dict):
        try:
            parsed = BehaviorJSON.model_validate(behavior)
        except ValidationError as exc:
            return ValidationResult(passed=False, errors=_format_validation_error(exc))
    elif isinstance(behavior, BehaviorJSON):
        parsed = behavior
    else:
        return ValidationResult(
            passed=False,
            errors=["Schema error: behavior must be a BehaviorJSON instance or dict."],
        )

    errors: list[str] = []
    keyframes = parsed.keyframes

    if not (MIN_KEYFRAMES <= len(keyframes) <= MAX_KEYFRAMES):
        errors.append(
            f"Keyframe count {len(keyframes)} is outside allowed range "
            f"[{MIN_KEYFRAMES}, {MAX_KEYFRAMES}]."
        )
        return ValidationResult(passed=False, errors=errors)

    for idx, keyframe in enumerate(keyframes):
        errors.extend(_validate_keyframe(idx, keyframe))

    errors.extend(_validate_transitions(keyframes))

    total_duration_ms = sum(kf.duration_ms for kf in keyframes)
    if not (MIN_TOTAL_DURATION_MS <= total_duration_ms <= MAX_TOTAL_DURATION_MS):
        errors.append(
            f"Total behavior duration {total_duration_ms}ms is outside allowed range "
            f"[{MIN_TOTAL_DURATION_MS}, {MAX_TOTAL_DURATION_MS}]ms."
        )

    sound_count = sum(1 for kf in keyframes if kf.sound != SoundPreset.NONE)
    if sound_count > MAX_SOUND_TRIGGERS:
        errors.append(
            f"Behavior has {sound_count} non-none sound triggers, exceeding max of "
            f"{MAX_SOUND_TRIGGERS}."
        )

    return ValidationResult(passed=len(errors) == 0, errors=errors)


class TesterAgent:
    """Stateless headless validator wrapper for orchestrator integration."""

    def validate(self, behavior: BehaviorJSON | dict[str, Any]) -> ValidationResult:
        """Validate a BehaviorJSON payload against all safety and schema rules."""
        return validate_behavior(behavior)
