"""Unit tests for BehaviorJSON schemas, Safe Fallback, and deterministic Tester Agent."""

from __future__ import annotations

import ast
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from agents.src.schemas import (  # noqa: E402
    SAFE_FALLBACK_BEHAVIOR,
    AgentTraceStep,
    BehaviorJSON,
    EyePreset,
    Keyframe,
    OrchestratorResponse,
    PersonalityState,
    SoundPreset,
    TriggerSpec,
    TriggerType,
)
from agents.src.tester_agent import TesterAgent, validate_behavior  # noqa: E402


def _make_behavior(
    keyframes: list[Keyframe],
    behavior_id: str = "beh_test_01",
    name: str = "test_behavior",
) -> BehaviorJSON:
    """Create a valid BehaviorJSON wrapper around custom test keyframes."""
    return BehaviorJSON(
        behavior_id=behavior_id,
        name=name,
        version="1.0",
        trigger=TriggerSpec(type=TriggerType.USER_CHAT, condition="unit_test"),
        mood_tag="curious",
        dialogue="Testing REBOT behavior!",
        keyframes=keyframes,
    )


def test_safe_fallback_behavior_passes() -> None:
    """Pre-validated SAFE_FALLBACK_BEHAVIOR must always pass Tester checks."""
    result = validate_behavior(SAFE_FALLBACK_BEHAVIOR)
    assert result.passed is True
    assert result.errors == []


def test_valid_behavior_and_boundary_values_pass() -> None:
    """Valid multi-keyframe behavior at exact safe boundaries passes validation."""
    behavior = _make_behavior(
        [
            Keyframe(
                eyes=EyePreset.CURIOUS,
                tilt_deg=-15,
                color="#38BDF8",
                sound=SoundPreset.CHIRP,
                duration_ms=450,
            ),
            Keyframe(
                eyes=EyePreset.EXCITED,
                tilt_deg=15,
                color="#F59E0B",
                sound=SoundPreset.FANFARE,
                duration_ms=750,
            ),
            Keyframe(
                eyes=EyePreset.HAPPY,
                tilt_deg=0,
                color="#34D399",
                sound=SoundPreset.CHIME,
                duration_ms=500,
            ),
        ]
    )
    result = TesterAgent().validate(behavior)
    assert result.passed is True
    assert result.errors == []


def test_valid_raw_dict_passes() -> None:
    """Tester accepts raw dict payloads and validates them cleanly."""
    payload = SAFE_FALLBACK_BEHAVIOR.model_dump(mode="json")
    result = validate_behavior(payload)
    assert result.passed is True
    assert result.errors == []


def test_strobe_flicker_rejected() -> None:
    """Rapid color/eye changes under 250ms are rejected by anti-flicker safety."""
    behavior = _make_behavior(
        [
            Keyframe(
                eyes=EyePreset.EXCITED,
                tilt_deg=0,
                color="#FF0000",
                sound=SoundPreset.NONE,
                duration_ms=100,
            ),
            Keyframe(
                eyes=EyePreset.NEUTRAL,
                tilt_deg=0,
                color="#00FF00",
                sound=SoundPreset.NONE,
                duration_ms=400,
            ),
        ]
    )
    result = validate_behavior(behavior)
    assert result.passed is False
    assert any("250ms" in err for err in result.errors)
    assert any("Anti-flicker" in err for err in result.errors)


def test_out_of_bounds_tilt_rejected() -> None:
    """Tilt outside [-25, 25] degrees is rejected with specific rule error."""
    high_tilt = _make_behavior(
        [
            Keyframe(
                eyes=EyePreset.DIZZY,
                tilt_deg=35,
                color="#60A5FA",
                sound=SoundPreset.NONE,
                duration_ms=500,
            )
        ]
    )
    low_tilt = _make_behavior(
        [
            Keyframe(
                eyes=EyePreset.SAD,
                tilt_deg=-26,
                color="#60A5FA",
                sound=SoundPreset.NONE,
                duration_ms=500,
            )
        ]
    )

    res_high = validate_behavior(high_tilt)
    res_low = validate_behavior(low_tilt)
    assert res_high.passed is False
    assert any("tilt_deg=35" in err for err in res_high.errors)
    assert res_low.passed is False
    assert any("tilt_deg=-26" in err for err in res_low.errors)


def test_excessive_tilt_delta_rejected() -> None:
    """Consecutive keyframe tilt delta > 30 degrees is rejected."""
    behavior = _make_behavior(
        [
            Keyframe(
                eyes=EyePreset.CURIOUS,
                tilt_deg=-20,
                color="#38BDF8",
                sound=SoundPreset.NONE,
                duration_ms=400,
            ),
            Keyframe(
                eyes=EyePreset.EXCITED,
                tilt_deg=20,
                color="#38BDF8",
                sound=SoundPreset.NONE,
                duration_ms=400,
            ),
        ]
    )
    result = validate_behavior(behavior)
    assert result.passed is False
    assert any("delta" in err.lower() and "30" in err for err in result.errors)


def test_invalid_hex_color_rejected() -> None:
    """Non-6-digit hex color strings are rejected."""
    for bad_color in ("red", "#FFF", "#12345G", "38BDF8"):
        behavior = _make_behavior(
            [
                Keyframe(
                    eyes=EyePreset.NEUTRAL,
                    tilt_deg=0,
                    color=bad_color,
                    sound=SoundPreset.NONE,
                    duration_ms=500,
                )
            ]
        )
        result = validate_behavior(behavior)
        assert result.passed is False
        assert any("hex color" in err.lower() for err in result.errors)


def test_too_many_sounds_rejected() -> None:
    """More than 3 non-none sound triggers in one behavior is rejected."""
    behavior = _make_behavior(
        [
            Keyframe(
                eyes=EyePreset.HAPPY,
                tilt_deg=0,
                color="#38BDF8",
                sound=SoundPreset.CHIRP,
                duration_ms=300,
            ),
            Keyframe(
                eyes=EyePreset.HAPPY,
                tilt_deg=5,
                color="#38BDF8",
                sound=SoundPreset.BOOP,
                duration_ms=300,
            ),
            Keyframe(
                eyes=EyePreset.HAPPY,
                tilt_deg=-5,
                color="#38BDF8",
                sound=SoundPreset.CHIME,
                duration_ms=300,
            ),
            Keyframe(
                eyes=EyePreset.EXCITED,
                tilt_deg=0,
                color="#38BDF8",
                sound=SoundPreset.FANFARE,
                duration_ms=300,
            ),
        ]
    )
    result = validate_behavior(behavior)
    assert result.passed is False
    assert any("sound" in err.lower() and "3" in err for err in result.errors)


def test_empty_and_overlong_keyframes_rejected() -> None:
    """Empty keyframes, >12 keyframes, and invalid total duration are rejected."""
    empty = _make_behavior([])
    res_empty = validate_behavior(empty)
    assert res_empty.passed is False
    assert any("Keyframe count 0" in err for err in res_empty.errors)

    too_short_total = _make_behavior(
        [
            Keyframe(
                eyes=EyePreset.NEUTRAL,
                tilt_deg=0,
                color="#60A5FA",
                sound=SoundPreset.NONE,
                duration_ms=300,
            )
        ]
    )
    res_short = validate_behavior(too_short_total)
    assert res_short.passed is False
    assert any("Total behavior duration" in err for err in res_short.errors)

    too_many = _make_behavior(
        [
            Keyframe(
                eyes=EyePreset.NEUTRAL,
                tilt_deg=0,
                color="#60A5FA",
                sound=SoundPreset.NONE,
                duration_ms=400,
            )
            for _ in range(13)
        ]
    )
    res_many = validate_behavior(too_many)
    assert res_many.passed is False
    assert any("Keyframe count 13" in err for err in res_many.errors)


def test_exact_safety_boundaries_pass() -> None:
    """Values exactly on every FR-08 boundary are accepted (inclusive limits)."""
    # (tilt_deg, sound, duration_ms): tilt hits +25/-25 with 30-degree steps,
    # exactly 3 sounds, 250ms minimum frames, one 5000ms maximum frame, 12 frames.
    frames = [
        (25, "chirp", 250),
        (-5, "boop", 250),
        (25, "chime", 250),
        (-5, "none", 250),
        (25, "none", 250),
        (-5, "none", 250),
        (25, "none", 250),
        (-5, "none", 250),
        (25, "none", 250),
        (-5, "none", 250),
        (-25, "none", 250),
        (5, "none", 5000),
    ]
    payload = {
        **SAFE_FALLBACK_BEHAVIOR.model_dump(mode="json"),
        "keyframes": [
            {
                "eyes": "happy",
                "tilt_deg": tilt,
                "color": "#60a5fa",
                "sound": sound,
                "duration_ms": duration,
            }
            for tilt, sound, duration in frames
        ],
    }
    result = validate_behavior(payload)
    assert result.passed is True, result.errors


def test_keyframe_duration_above_max_rejected() -> None:
    """A single keyframe longer than 5000ms is rejected."""
    behavior = _make_behavior(
        [
            Keyframe(
                eyes=EyePreset.SLEEPY,
                tilt_deg=0,
                color="#60A5FA",
                sound=SoundPreset.NONE,
                duration_ms=5001,
            )
        ]
    )
    result = validate_behavior(behavior)
    assert result.passed is False
    assert any("duration_ms=5001" in err for err in result.errors)


def test_unknown_fields_rejected_for_hardware_portability() -> None:
    """Browser-specific extras (e.g. CSS) in a draft are rejected, not silently dropped."""
    payload = SAFE_FALLBACK_BEHAVIOR.model_dump(mode="json")
    payload["keyframes"][0]["css"] = "animation: spin 0.01s infinite"
    result = validate_behavior(payload)
    assert result.passed is False
    assert any("keyframes.0.css" in err for err in result.errors)


def test_invalid_raw_dict_schema_returns_validation_result() -> None:
    """Invalid enum or missing field in raw dict returns structured failure."""
    bad_payload = {
        "behavior_id": "beh_bad_01",
        "name": "bad_enum",
        "version": "1.0",
        "trigger": {"type": "user_chat", "condition": "test"},
        "mood_tag": "excited",
        "dialogue": "Oops",
        "keyframes": [
            {
                "eyes": "laser_eyes",
                "tilt_deg": 0,
                "color": "#60A5FA",
                "sound": "none",
                "duration_ms": 500,
            }
        ],
    }
    result = validate_behavior(bad_payload)
    assert result.passed is False
    assert any("Schema error" in err for err in result.errors)


def test_agents_package_has_no_http_or_frontend_imports() -> None:
    """Ensure agents/ stays pure Python with zero FastAPI/HTTP/React imports."""
    forbidden = {
        "fastapi",
        "starlette",
        "uvicorn",
        "flask",
        "django",
        "httpx",
        "requests",
        "aiohttp",
    }
    agents_src = REPO_ROOT / "agents" / "src"
    for py_file in agents_src.rglob("*.py"):
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    assert alias.name.split(".")[0] not in forbidden
            elif isinstance(node, ast.ImportFrom) and node.module:
                assert node.module.split(".")[0] not in forbidden


def test_e2e_prd_contract_json_roundtrip() -> None:
    """E2E check: PRD Section 7.2 BehaviorJSON validates and round-trips cleanly."""
    prd_payload = {
        "behavior_id": "beh_rematch_01",
        "name": "playful_rematch_invite",
        "version": "1.0",
        "trigger": {
            "type": "proactive_memory",
            "condition": "returning_session",
        },
        "mood_tag": "excited",
        "dialogue": "You beat me at Simon Says yesterday, Aarav—ready for a rematch?",
        "keyframes": [
            {
                "eyes": "curious",
                "tilt_deg": -10,
                "color": "#38BDF8",
                "sound": "chirp",
                "duration_ms": 450,
            },
            {
                "eyes": "excited",
                "tilt_deg": 12,
                "color": "#F59E0B",
                "sound": "fanfare",
                "duration_ms": 750,
            },
            {
                "eyes": "happy",
                "tilt_deg": 0,
                "color": "#34D399",
                "sound": "none",
                "duration_ms": 500,
            },
        ],
    }

    tester = TesterAgent()
    validation = tester.validate(prd_payload)
    assert validation.passed is True
    assert validation.errors == []

    parsed = BehaviorJSON.model_validate(prd_payload)
    serialized = parsed.model_dump_json()
    reloaded = BehaviorJSON.model_validate_json(serialized)
    assert reloaded == parsed
    assert json.loads(serialized)["trigger"]["type"] == "proactive_memory"


def test_e2e_author_retry_and_fallback_flow() -> None:
    """E2E check: unsafe draft -> Tester feedback -> retry pass & 3-fail fallback."""
    tester = TesterAgent()
    unsafe_draft = {
        "behavior_id": "beh_party_bad",
        "name": "party_strobe",
        "version": "1.0",
        "trigger": {"type": "user_chat", "condition": "throw_party"},
        "mood_tag": "excited",
        "dialogue": "Party time!",
        "keyframes": [
            {
                "eyes": "excited",
                "tilt_deg": -40,
                "color": "#FF0000",
                "sound": "fanfare",
                "duration_ms": 100,
            },
            {
                "eyes": "dizzy",
                "tilt_deg": 40,
                "color": "#00FF00",
                "sound": "chirp",
                "duration_ms": 150,
            },
        ],
    }

    attempt_1 = tester.validate(unsafe_draft)
    assert attempt_1.passed is False
    assert len(attempt_1.errors) >= 4

    revised_draft = {
        **unsafe_draft,
        "behavior_id": "beh_party_fixed",
        "keyframes": [
            {
                "eyes": "excited",
                "tilt_deg": -15,
                "color": "#38BDF8",
                "sound": "fanfare",
                "duration_ms": 450,
            },
            {
                "eyes": "happy",
                "tilt_deg": 15,
                "color": "#34D399",
                "sound": "chirp",
                "duration_ms": 500,
            },
        ],
    }

    attempt_2 = tester.validate(revised_draft)
    assert attempt_2.passed is True
    assert attempt_2.errors == []

    passed_response = OrchestratorResponse(
        behavior=BehaviorJSON.model_validate(revised_draft),
        validation_status="passed",
        retry_count=1,
        personality_state=PersonalityState(mood="excited", energy=90),
        trace=[
            AgentTraceStep(
                step_index=0,
                agent="tester",
                status="failed",
                attempt=1,
                errors=attempt_1.errors,
            ),
            AgentTraceStep(
                step_index=1,
                agent="tester",
                status="passed",
                attempt=2,
                summary="All safety and schema rules passed.",
            ),
        ],
    )
    assert passed_response.validation_status == "passed"
    assert passed_response.retry_count == 1

    fallback_validation = tester.validate(SAFE_FALLBACK_BEHAVIOR)
    assert fallback_validation.passed is True
    fallback_response = OrchestratorResponse(
        behavior=SAFE_FALLBACK_BEHAVIOR,
        validation_status="fallback",
        retry_count=3,
        personality_state=PersonalityState(mood="calm"),
        trace=[
            AgentTraceStep(
                agent="orchestrator",
                status="fallback",
                attempt=3,
                summary="Emitted SAFE_FALLBACK_BEHAVIOR after 3 failed retries.",
            )
        ],
    )
    assert fallback_response.behavior.behavior_id == "beh_safe_fallback_01"
    assert fallback_response.validation_status == "fallback"
