"""Centralized economy, milestone, and Store catalog configuration for REBOT."""

from __future__ import annotations

import os
from dataclasses import dataclass
from enum import StrEnum


class WearableSlot(StrEnum):
    """Supported dress-up and stage slots for REBOT (1 equipped item per slot)."""

    HEAD = "head"
    FACE = "face"
    BACK = "back"
    BODY = "body"
    HAND = "hand"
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
    theme: str | None = None
    # True for the Paint Studio: once owned, REBOT can be painted any colour.
    customizable: bool = False


@dataclass(frozen=True, slots=True)
class StoreThemeDef:
    """A themed set of Store items (e.g. Cricket) that can be tried on together."""

    id: str
    name: str
    description: str
    accent_hex: str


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

# Mini-games & Focus Camera optional rewards (strictly positive-only; never penalize).
GAME_COMPLETION_COINS: int = 5
GAME_DAILY_COIN_CAP: int = 25
FOCUS_CAM_BONUS_COINS: int = 5

# Shared "Notice - Wait - Ask - Act" Check-In Engine timing defaults.
# Focus Cam: 1 minute each for drowsy / eyes closed, phone, head turned and away from the desk.
DROWSY_THRESHOLD_SEC: int = 60
PHONE_THRESHOLD_SEC: int = 60
HEAD_TURNED_THRESHOLD_SEC: int = 60
AWAY_THRESHOLD_SEC: int = 60
# Screen Watch: about 3 minutes on a distracting or unknown site, or away from REBOT's tab.
SITE_THRESHOLD_SEC: int = 180
YAWN_COUNT_THRESHOLD: int = 3
YAWN_WINDOW_SEC: int = 600
WINDOW_PRESENCE_RATIO: float = 0.8
# At least 5 minutes from one check-in to the next (counted from when REBOT asked).
SIGNAL_COOLDOWN_SEC: int = 300
STUDYING_SILENCE_SEC: int = 1500

# Saved settings carry this version. Rows saved before it (no version) stored every threshold,
# chosen or not, so a value there equal to its old default below is read as today's default.
AWARENESS_THRESHOLDS_VERSION: int = 2
LEGACY_AWARENESS_DEFAULTS: dict[str, int] = {
    "drowsy_threshold_sec": 90,
    "phone_threshold_sec": 180,
    "head_turned_threshold_sec": 180,
    "away_threshold_sec": 180,
    "signal_cooldown_sec": 720,
}

# Default Screen Awareness hostname lists (dual-use hosts like youtube.com are ambiguous).
DEFAULT_AWARENESS_ALLOWLIST: tuple[str, ...] = (
    "docs.google.com",
    "en.wikipedia.org",
    "khanacademy.org",
    "scholar.google.com",
    "localhost",
)
DEFAULT_AWARENESS_BLOCKLIST: tuple[str, ...] = (
    "instagram.com",
    "tiktok.com",
    "twitch.tv",
    "reddit.com",
    "netflix.com",
)


def default_awareness_thresholds() -> dict[str, int | float]:
    """Return a fresh dict of default Focus Awareness check-in timing thresholds."""
    return {
        "drowsy_threshold_sec": DROWSY_THRESHOLD_SEC,
        "phone_threshold_sec": PHONE_THRESHOLD_SEC,
        "head_turned_threshold_sec": HEAD_TURNED_THRESHOLD_SEC,
        "away_threshold_sec": AWAY_THRESHOLD_SEC,
        "site_threshold_sec": SITE_THRESHOLD_SEC,
        "yawn_count_threshold": YAWN_COUNT_THRESHOLD,
        "yawn_window_sec": YAWN_WINDOW_SEC,
        "window_presence_ratio": WINDOW_PRESENCE_RATIO,
        "signal_cooldown_sec": SIGNAL_COOLDOWN_SEC,
        "studying_silence_sec": STUDYING_SILENCE_SEC,
    }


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

STORE_THEMES: tuple[StoreThemeDef, ...] = (
    StoreThemeDef("cricket", "Cricket", "Padded up and ready to bat.", "#1E3A8A"),
    StoreThemeDef("football", "Football", "Boots laced, kit on, goal in sight.", "#16A34A"),
    StoreThemeDef("basketball", "Basketball", "Courtside cool with a jump shot.", "#EA580C"),
    StoreThemeDef("space", "Space", "Mission control, REBOT is go for launch.", "#4338CA"),
    StoreThemeDef("scholar", "Scholar", "Top of the class, from glasses to gown.", "#B45309"),
    StoreThemeDef("superhero", "Superhero", "Saving the day, one problem at a time.", "#DC2626"),
    StoreThemeDef("rockstar", "Rock Star", "Shades on, mic up, encore please.", "#7C3AED"),
    StoreThemeDef("chef", "Chef", "Cooking up good grades.", "#F97316"),
    StoreThemeDef("wizard", "Wizard", "Study spells and a little magic.", "#6D28D9"),
    StoreThemeDef("royal", "Royal", "Crowned for an unbroken streak.", "#CA8A04"),
)


def _item(
    item_id: str,
    name: str,
    description: str,
    category: StoreCategory,
    slot: WearableSlot,
    price: int,
    *,
    theme: str | None = None,
    badge: StoreBadge = StoreBadge.STARTER,
    color_hex: str | None = None,
    customizable: bool = False,
) -> CatalogItemDef:
    """Catalog entry whose asset_key is its ID without the slot prefix."""
    return CatalogItemDef(
        id=item_id,
        name=name,
        description=description,
        category=category,
        slot=slot,
        price=price,
        asset_key=item_id.split("_", 1)[1],
        color_hex=color_hex,
        badge=badge,
        theme=theme,
        customizable=customizable,
    )


_H, _O, _A = StoreCategory.HELMETS, StoreCategory.OUTFITS, StoreCategory.ACCESSORIES
_C, _W = StoreCategory.COLORS, StoreCategory.WORLD
_HEAD, _FACE, _BACK = WearableSlot.HEAD, WearableSlot.FACE, WearableSlot.BACK
_BODY, _HAND = WearableSlot.BODY, WearableSlot.HAND
_RARE, _LEGEND = StoreBadge.RARE, StoreBadge.LEGENDARY

# The first 11 items keep their original IDs, asset keys and prices (students
# may own them); names and descriptions now match how they look on 3D REBOT.
STORE_CATALOG: tuple[CatalogItemDef, ...] = (
    CatalogItemDef(
        id="face_focus_glasses",
        name="Study Glasses",
        description="Round white frames for spotting every detail.",
        category=_A,
        slot=_FACE,
        price=40,
        asset_key="focus_glasses",
        theme="scholar",
    ),
    CatalogItemDef(
        id="face_star_visor",
        name="Star Visor",
        description="A golden visor with starry eyes for late-night study.",
        category=_A,
        slot=_FACE,
        price=50,
        asset_key="star_visor",
        theme="space",
    ),
    CatalogItemDef(
        id="color_nebula_violet",
        name="Nebula Violet",
        description="Soft violet headphones, hands and base.",
        category=_C,
        slot=WearableSlot.COLOR,
        price=60,
        asset_key="nebula_violet",
        color_hex="#A78BFA",
    ),
    CatalogItemDef(
        id="color_emerald_glow",
        name="Emerald Glow",
        description="Fresh mint-emerald headphones, hands and base.",
        category=_C,
        slot=WearableSlot.COLOR,
        price=80,
        asset_key="emerald_glow",
        color_hex="#34D399",
    ),
    CatalogItemDef(
        id="helm_scholar_beanie",
        name="Cozy Beanie",
        description="A chunky knit beanie with a pom-pom on top.",
        category=_H,
        slot=_HEAD,
        price=90,
        asset_key="scholar_beanie",
    ),
    CatalogItemDef(
        id="helm_star",
        name="Star Halo",
        description="A golden ring with a spinning star above REBOT's head.",
        category=_H,
        slot=_HEAD,
        price=120,
        asset_key="star_helmet",
        badge=_RARE,
        theme="space",
    ),
    CatalogItemDef(
        id="world_desk_plant",
        name="Cozy Desk Plant",
        description="A potted plant keeping REBOT company.",
        category=_W,
        slot=WearableSlot.WORLD,
        price=150,
        asset_key="desk_plant",
    ),
    CatalogItemDef(
        id="back_study_jetpack",
        name="Rocket Jetpack",
        description="Twin thrusters for blasting through tough problem sets.",
        category=_A,
        slot=_BACK,
        price=200,
        asset_key="study_jetpack",
        badge=_RARE,
        theme="space",
    ),
    CatalogItemDef(
        id="body_scholar_jacket",
        name="Varsity Jacket",
        description="A navy jacket with golden lapels.",
        category=_O,
        slot=_BODY,
        price=240,
        asset_key="scholar_jacket",
        badge=_RARE,
        theme="scholar",
    ),
    CatalogItemDef(
        id="body_galaxy_suit",
        name="Galaxy Suit",
        description="A deep-space suit sprinkled with stars.",
        category=_O,
        slot=_BODY,
        price=600,
        asset_key="galaxy_suit",
        badge=_LEGEND,
        theme="space",
    ),
    CatalogItemDef(
        id="world_aura_observatory",
        name="Star Orbit",
        description="A golden ring and stars orbiting around REBOT.",
        category=_W,
        slot=WearableSlot.WORLD,
        price=600,
        asset_key="aura_observatory",
        badge=_LEGEND,
        theme="space",
    ),
    # --- Body colours -------------------------------------------------------------------------
    _item(
        "color_custom",
        "Paint Studio",
        "Unlock the palette and paint REBOT any colour you like.",
        _C,
        WearableSlot.COLOR,
        120,
        badge=_RARE,
        customizable=True,
    ),
    _item(
        "color_coral",
        "Coral",
        "Warm coral accents.",
        _C,
        WearableSlot.COLOR,
        50,
        color_hex="#FF6B5B",
    ),
    _item(
        "color_sky",
        "Sky Blue",
        "Clear-day sky accents.",
        _C,
        WearableSlot.COLOR,
        50,
        color_hex="#38BDF8",
    ),
    _item(
        "color_sunshine",
        "Sunshine",
        "Bright sunny yellow accents.",
        _C,
        WearableSlot.COLOR,
        50,
        color_hex="#FACC15",
    ),
    _item(
        "color_bubblegum",
        "Bubblegum",
        "Sweet pink accents.",
        _C,
        WearableSlot.COLOR,
        60,
        color_hex="#F472B6",
    ),
    _item(
        "color_midnight",
        "Midnight",
        "Deep navy accents.",
        _C,
        WearableSlot.COLOR,
        70,
        color_hex="#1E293B",
    ),
    _item(
        "color_gold",
        "Gold",
        "Shiny gold accents for champions.",
        _C,
        WearableSlot.COLOR,
        140,
        color_hex="#D4A017",
        badge=_RARE,
    ),
    # --- Cricket -----------------------------------------------------------------------------
    _item(
        "helm_cricket",
        "Cricket Helmet",
        "A navy batting helmet with a steel grille.",
        _H,
        _HEAD,
        110,
        theme="cricket",
    ),
    _item(
        "body_cricket_whites",
        "Cricket Whites",
        "Classic whites with a navy V-neck trim.",
        _O,
        _BODY,
        150,
        theme="cricket",
    ),
    _item(
        "hand_cricket_bat",
        "Cricket Bat",
        "A willow bat with a grippy handle.",
        _A,
        _HAND,
        80,
        theme="cricket",
    ),
    _item(
        "world_cricket_stumps",
        "Stumps & Bails",
        "Three stumps, two bails, one wicket.",
        _W,
        WearableSlot.WORLD,
        100,
        theme="cricket",
    ),
    # --- Football ----------------------------------------------------------------------------
    _item(
        "helm_sweatband",
        "Sports Headband",
        "A stretchy headband for big matches.",
        _H,
        _HEAD,
        50,
        theme="football",
    ),
    _item(
        "body_football_kit",
        "Football Kit",
        "A striped home kit with the number 10.",
        _O,
        _BODY,
        140,
        theme="football",
    ),
    _item(
        "hand_football",
        "Football",
        "A classic black-and-white ball.",
        _A,
        _HAND,
        60,
        theme="football",
    ),
    _item(
        "world_football_goal",
        "Mini Goal",
        "A little goal with a net.",
        _W,
        WearableSlot.WORLD,
        130,
        theme="football",
    ),
    # --- Basketball --------------------------------------------------------------------------
    _item(
        "helm_courtside_cap",
        "Courtside Cap",
        "A cap worn backwards, of course.",
        _H,
        _HEAD,
        70,
        theme="basketball",
    ),
    _item(
        "body_basketball_jersey",
        "Hoops Jersey",
        "A sleeveless jersey with the number 23.",
        _O,
        _BODY,
        140,
        theme="basketball",
    ),
    _item(
        "hand_basketball",
        "Basketball",
        "An orange ball ready for a jump shot.",
        _A,
        _HAND,
        60,
        theme="basketball",
    ),
    _item(
        "world_basketball_hoop",
        "Hoop",
        "A hoop with a net, right next to REBOT.",
        _W,
        WearableSlot.WORLD,
        130,
        theme="basketball",
    ),
    # --- Scholar -----------------------------------------------------------------------------
    _item(
        "helm_grad_cap",
        "Graduation Cap",
        "A mortarboard with a golden tassel.",
        _H,
        _HEAD,
        110,
        theme="scholar",
    ),
    _item(
        "back_backpack",
        "School Backpack",
        "A roomy backpack for every textbook.",
        _A,
        _BACK,
        90,
        theme="scholar",
    ),
    _item(
        "hand_book",
        "Favourite Book",
        "An open book REBOT can't put down.",
        _A,
        _HAND,
        50,
        theme="scholar",
    ),
    _item(
        "world_book_tower",
        "Book Tower",
        "A wobbly stack of finished textbooks.",
        _W,
        WearableSlot.WORLD,
        80,
        theme="scholar",
    ),
    # --- Superhero ---------------------------------------------------------------------------
    _item(
        "face_hero_mask",
        "Hero Mask",
        "A red eye mask to hide a secret identity.",
        _A,
        _FACE,
        60,
        theme="superhero",
    ),
    _item(
        "back_hero_cape",
        "Hero Cape",
        "A flowing red cape.",
        _A,
        _BACK,
        160,
        theme="superhero",
        badge=_RARE,
    ),
    _item(
        "body_hero_suit",
        "Hero Suit",
        "A blue hero suit with a red belt and gold trim.",
        _O,
        _BODY,
        220,
        theme="superhero",
        badge=_RARE,
    ),
    # --- Rock star ---------------------------------------------------------------------------
    _item(
        "face_cool_shades",
        "Cool Shades",
        "Dark shades. Very cool.",
        _A,
        _FACE,
        60,
        theme="rockstar",
    ),
    _item(
        "back_guitar",
        "Electric Guitar",
        "A purple guitar slung over REBOT's back.",
        _A,
        _BACK,
        180,
        theme="rockstar",
        badge=_RARE,
    ),
    _item(
        "hand_microphone",
        "Microphone",
        "A shiny mic for the big solo.",
        _A,
        _HAND,
        70,
        theme="rockstar",
    ),
    _item(
        "world_speaker",
        "Stage Speaker",
        "A big speaker for the encore.",
        _W,
        WearableSlot.WORLD,
        110,
        theme="rockstar",
    ),
    # --- Chef --------------------------------------------------------------------------------
    _item("helm_chef_hat", "Chef's Hat", "A tall white toque.", _H, _HEAD, 80, theme="chef"),
    _item(
        "body_chef_apron",
        "Chef's Apron",
        "A crisp apron with a pocket.",
        _O,
        _BODY,
        100,
        theme="chef",
    ),
    _item("hand_whisk", "Whisk", "For whisking up good ideas.", _A, _HAND, 40, theme="chef"),
    # --- Wizard ------------------------------------------------------------------------------
    _item(
        "helm_wizard_hat",
        "Wizard Hat",
        "A tall starry hat with a floppy tip.",
        _H,
        _HEAD,
        120,
        theme="wizard",
        badge=_RARE,
    ),
    _item(
        "body_wizard_robe",
        "Wizard Robe",
        "A midnight robe with golden stars.",
        _O,
        _BODY,
        200,
        theme="wizard",
        badge=_RARE,
    ),
    _item(
        "hand_magic_wand",
        "Magic Wand",
        "A wand with a glowing star tip.",
        _A,
        _HAND,
        90,
        theme="wizard",
    ),
    # --- Royal -------------------------------------------------------------------------------
    _item(
        "helm_crown",
        "Royal Crown",
        "A golden crown with ruby jewels.",
        _H,
        _HEAD,
        300,
        theme="royal",
        badge=_LEGEND,
    ),
    _item(
        "back_royal_cape",
        "Royal Cape",
        "A velvet cape with a snowy trim.",
        _A,
        _BACK,
        250,
        theme="royal",
        badge=_LEGEND,
    ),
    _item(
        "hand_scepter",
        "Scepter",
        "A golden scepter topped with a gem.",
        _A,
        _HAND,
        150,
        theme="royal",
        badge=_RARE,
    ),
    # --- Just for fun ------------------------------------------------------------------------
    _item("helm_party_hat", "Party Hat", "A striped party cone.", _H, _HEAD, 50),
    _item("helm_flower_crown", "Flower Crown", "A ring of little flowers.", _H, _HEAD, 90),
    _item("face_heart_glasses", "Heart Glasses", "Big pink heart-shaped lenses.", _A, _FACE, 60),
    _item("back_angel_wings", "Angel Wings", "Soft feathery wings.", _A, _BACK, 260, badge=_LEGEND),
    _item("body_cozy_hoodie", "Cozy Hoodie", "A soft hoodie with a front pocket.", _O, _BODY, 120),
    _item("hand_cocoa_mug", "Cocoa Mug", "A warm mug of cocoa for study breaks.", _A, _HAND, 40),
    _item(
        "world_desk_lamp",
        "Desk Lamp",
        "A warm lamp for late-night study.",
        _W,
        WearableSlot.WORLD,
        90,
    ),
)

CATALOG_BY_ID: dict[str, CatalogItemDef] = {item.id: item for item in STORE_CATALOG}


THEME_BY_ID: dict[str, StoreThemeDef] = {theme.id: theme for theme in STORE_THEMES}

PAINT_STUDIO_ITEM_ID = "color_custom"


def get_catalog_item(item_id: str) -> CatalogItemDef | None:
    """Look up a Store item definition by ID."""
    return CATALOG_BY_ID.get(item_id)


def allow_demo_fast_coins() -> bool:
    """Return True when REBOT_ALLOW_DEMO_FAST_COINS enables instant/short-sprint demo rewards."""
    raw = os.getenv("REBOT_ALLOW_DEMO_FAST_COINS", "").strip().lower()
    return raw in {"1", "true", "yes", "on"}


def get_daily_goal_minutes() -> int:
    """Return configured daily study target in minutes (default 60)."""
    raw = os.getenv("REBOT_DAILY_GOAL_MINUTES", "").strip()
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
    raw = os.getenv("REBOT_COINS_PER_25M", "").strip()
    if raw:
        try:
            parsed = int(raw)
            if parsed >= 0:
                return parsed
        except ValueError:
            pass
    return COINS_PER_25M


def get_game_completion_coins() -> int:
    """Return configured positive-only mini-game completion reward (default 5)."""
    raw = os.getenv("GAME_COMPLETION_COINS", "").strip()
    if raw:
        try:
            parsed = int(raw)
            if parsed >= 0:
                return parsed
        except ValueError:
            pass
    return GAME_COMPLETION_COINS


def get_focus_cam_bonus_coins() -> int:
    """Return configured positive-only Focus Camera sprint bonus (default 5)."""
    raw = os.getenv("FOCUS_CAM_BONUS_COINS", "").strip()
    if raw:
        try:
            parsed = int(raw)
            if parsed >= 0:
                return parsed
        except ValueError:
            pass
    return FOCUS_CAM_BONUS_COINS


def get_max_local_date_skew_days() -> int | None:
    """Return the max allowed |local_date - utc_today| in days, or None when disabled.

    On by default: one far-future local_date would otherwise become the stored "today" and
    freeze the student's streak, because later (real) dates then look like the past.
    Real timezones are within ~14h of UTC, so 2 days never blocks a genuine student.
    Set REBOT_MAX_LOCAL_DATE_SKEW_DAYS=off to disable (e.g. tests pinned to fixed dates).
    """
    raw = os.getenv("REBOT_MAX_LOCAL_DATE_SKEW_DAYS", "").strip().lower()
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
