"""Centralized economy, milestone, and Store catalog configuration for REVA."""

from __future__ import annotations

import os
from dataclasses import dataclass
from enum import StrEnum


class WearableSlot(StrEnum):
    """Supported dress-up and stage slots for REVA (1 equipped item per slot)."""

    HEAD = "head"
    FACE = "face"
    BACK = "back"
    BODY = "body"
    COLOR = "color"
    WORLD = "world"


class StoreCategory(StrEnum):
    """Store UI filter categories."""

    HELMETS = "helmets"
    OUTFITS = "outfits"
    ACCESSORIES = "accessories"
    COLORS = "colors"
    WORLD = "world"


class StoreBadge(StrEnum):
    """Rarity / progression tier badge displayed on Store cards."""

    STARTER = "starter"
    RARE = "rare"
    LEGENDARY = "legendary"


@dataclass(frozen=True, slots=True)
class CatalogItemDef:
    """Immutable definition for a purchasable Store item."""

    id: str
    name: str
    description: str
    category: StoreCategory
    slot: WearableSlot
    price: int
    asset_key: str
    color_hex: str | None = None
    badge: StoreBadge = StoreBadge.STARTER


@dataclass(frozen=True, slots=True)
class MilestoneRule:
    """One-time streak milestone coin and freeze reward rule."""

    days: int
    bonus_coins: int
    freeze_reward: int = 0


DAILY_GOAL_MINUTES: int = 60
COINS_PER_25M: int = 20
COMEBACK_BONUS_COINS: int = 15
REST_DAY_WINDOW_DAYS: int = 7
ELAPSED_GRACE_SECONDS: int = 5
DEFAULT_MAX_LOCAL_DATE_SKEW_DAYS: int = 2

STREAK_MILESTONES: tuple[MilestoneRule, ...] = (
    MilestoneRule(days=3, bonus_coins=50),
    MilestoneRule(days=7, bonus_coins=120, freeze_reward=1),
    MilestoneRule(days=12, bonus_coins=200),
    MilestoneRule(days=21, bonus_coins=350),
    MilestoneRule(days=30, bonus_coins=600),
    MilestoneRule(days=50, bonus_coins=1000),
    MilestoneRule(days=100, bonus_coins=2500),
)

MILESTONE_BY_DAYS: dict[int, MilestoneRule] = {rule.days: rule for rule in STREAK_MILESTONES}

STORE_CATALOG: tuple[CatalogItemDef, ...] = (
    CatalogItemDef(
        id="face_focus_glasses",
        name="Cyber Focus Glasses",
        description="Lightweight blue-light study frames with subtle LED rims.",
        category=StoreCategory.ACCESSORIES,
        slot=WearableSlot.FACE,
        price=40,
        asset_key="focus_glasses",
        badge=StoreBadge.STARTER,
    ),
    CatalogItemDef(
        id="face_star_visor",
        name="Star Visor",
        description="Translucent cosmic visor tuned for late-night problem sets.",
        category=StoreCategory.ACCESSORIES,
        slot=WearableSlot.FACE,
        price=50,
        asset_key="star_visor",
        badge=StoreBadge.STARTER,
    ),
    CatalogItemDef(
        id="color_nebula_violet",
        name="Nebula Violet Theme",
        description="Soft violet shell glow and matching headphone accents.",
        category=StoreCategory.COLORS,
        slot=WearableSlot.COLOR,
        price=60,
        asset_key="nebula_violet",
        color_hex="#A78BFA",
        badge=StoreBadge.STARTER,
    ),
    CatalogItemDef(
        id="color_emerald_glow",
        name="Emerald Glow Theme",
        description="Refreshing mint-emerald aura and headband trim.",
        category=StoreCategory.COLORS,
        slot=WearableSlot.COLOR,
        price=80,
        asset_key="emerald_glow",
        color_hex="#34D399",
        badge=StoreBadge.STARTER,
    ),
    CatalogItemDef(
        id="helm_scholar_beanie",
        name="Scholar Beanie",
        description="Cozy ribbed knit beanie with cat-ear cutouts for long sprints.",
        category=StoreCategory.HELMETS,
        slot=WearableSlot.HEAD,
        price=90,
        asset_key="scholar_beanie",
        badge=StoreBadge.STARTER,
    ),
    CatalogItemDef(
        id="helm_star",
        name="Star Helmet",
        description="Sleek space visor helmet with a glowing cosmic crest.",
        category=StoreCategory.HELMETS,
        slot=WearableSlot.HEAD,
        price=120,
        asset_key="star_helmet",
        badge=StoreBadge.RARE,
    ),
    CatalogItemDef(
        id="world_desk_plant",
        name="Cozy Desk Plant",
        description="A potted succulent companion sitting beside REVA on stage.",
        category=StoreCategory.WORLD,
        slot=WearableSlot.WORLD,
        price=150,
        asset_key="desk_plant",
        badge=StoreBadge.STARTER,
    ),
    CatalogItemDef(
        id="back_study_jetpack",
        name="Study Jetpack",
        description="Dual mini-thrusters ready to blast through tough problem sets.",
        category=StoreCategory.ACCESSORIES,
        slot=WearableSlot.BACK,
        price=200,
        asset_key="study_jetpack",
        badge=StoreBadge.RARE,
    ),
    CatalogItemDef(
        id="body_scholar_jacket",
        name="Scholar Jacket",
        description="Crisp varsity study jacket with an embroidered REVA crest.",
        category=StoreCategory.OUTFITS,
        slot=WearableSlot.BODY,
        price=240,
        asset_key="scholar_jacket",
        badge=StoreBadge.RARE,
    ),
    CatalogItemDef(
        id="body_galaxy_suit",
        name="Galaxy Suit",
        description="Iridescent deep-space armor earned through steady study habits.",
        category=StoreCategory.OUTFITS,
        slot=WearableSlot.BODY,
        price=600,
        asset_key="galaxy_suit",
        badge=StoreBadge.LEGENDARY,
    ),
    CatalogItemDef(
        id="world_aura_observatory",
        name="Aura Observatory",
        description="Floating starfield hologram and warm ambient desk lamp backdrop.",
        category=StoreCategory.WORLD,
        slot=WearableSlot.WORLD,
        price=600,
        asset_key="aura_observatory",
        badge=StoreBadge.LEGENDARY,
    ),
)

CATALOG_BY_ID: dict[str, CatalogItemDef] = {item.id: item for item in STORE_CATALOG}


def get_catalog_item(item_id: str) -> CatalogItemDef | None:
    """Look up a Store item definition by ID."""
    return CATALOG_BY_ID.get(item_id)


def allow_demo_fast_coins() -> bool:
    """Return True when REVA_ALLOW_DEMO_FAST_COINS enables instant/short-sprint demo rewards."""
    raw = os.getenv("REVA_ALLOW_DEMO_FAST_COINS", "").strip().lower()
    return raw in {"1", "true", "yes", "on"}


def get_daily_goal_minutes() -> int:
    """Return configured daily study target in minutes (default 60)."""
    raw = os.getenv("REVA_DAILY_GOAL_MINUTES", "").strip()
    if raw:
        try:
            parsed = int(raw)
            if parsed >= 1:
                return parsed
        except ValueError:
            pass
    return DAILY_GOAL_MINUTES


def get_coins_per_25m() -> int:
    """Return configured coins earned per 25-minute completed sprint (default 20)."""
    raw = os.getenv("REVA_COINS_PER_25M", "").strip()
    if raw:
        try:
            parsed = int(raw)
            if parsed >= 0:
                return parsed
        except ValueError:
            pass
    return COINS_PER_25M


def get_max_local_date_skew_days() -> int | None:
    """Return the max allowed |local_date - utc_today| in days, or None when disabled.

    On by default: one far-future local_date would otherwise become the stored "today" and
    freeze the student's streak, because later (real) dates then look like the past.
    Real timezones are within ~14h of UTC, so 2 days never blocks a genuine student.
    Set REVA_MAX_LOCAL_DATE_SKEW_DAYS=off to disable (e.g. tests pinned to fixed dates).
    """
    raw = os.getenv("REVA_MAX_LOCAL_DATE_SKEW_DAYS", "").strip().lower()
    if raw in {"off", "none", "disabled"}:
        return None
    if raw:
        try:
            parsed = int(raw)
            if parsed >= 0:
                return parsed
        except ValueError:
            pass
    return DEFAULT_MAX_LOCAL_DATE_SKEW_DAYS


def calculate_sprint_rewards(
    *,
    duration_sec: int,
    elapsed_sec: float,
    demo_fast: bool | None = None,
) -> tuple[int, int]:
    """Return (minutes_added, coins_earned) enforcing active study duration anti-cheat."""
    is_demo = allow_demo_fast_coins() if demo_fast is None else demo_fast
    safe_duration = max(0, duration_sec)
    safe_elapsed = max(0.0, elapsed_sec)

    if is_demo:
        credited_sec = float(safe_duration)
        if safe_duration == 0:
            return (0, 0)
        minutes_added = max(1, round(credited_sec / 60.0))
        coins_per_25m = get_coins_per_25m()
        proportional_coins = round((credited_sec / 1500.0) * coins_per_25m)
        coins_earned = max(5 if coins_per_25m > 0 else 0, proportional_coins)
        return (minutes_added, coins_earned)

    # Anti-cheat: never credit more time than scheduled, allowing small timer rounding grace.
    effective_elapsed = (
        float(safe_duration)
        if safe_elapsed + ELAPSED_GRACE_SECONDS >= safe_duration
        else safe_elapsed
    )
    credited_sec = min(float(safe_duration), effective_elapsed)
    minutes_added = int(credited_sec // 60.0)
    if minutes_added <= 0:
        return (0, 0)

    coins_earned = round((minutes_added / 25.0) * get_coins_per_25m())
    return (minutes_added, max(0, coins_earned))
