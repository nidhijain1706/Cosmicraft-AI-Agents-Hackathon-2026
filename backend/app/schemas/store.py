"""Pydantic v2 schemas for REBOT Store, wardrobe, and dress-up APIs."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from app.economy_config import (
    CatalogItemDef,
    StoreBadge,
    StoreCategory,
    StoreThemeDef,
    WearableSlot,
)
from app.schemas.chat import ReactionPayload
from app.schemas.memory import NonBlankStr

StoreReactionKind = Literal["purchase", "too_expensive_nudge", "equip"]


class StoreItem(BaseModel):
    """Catalog definition for a single wearable or world Store item."""

    id: str
    name: str
    description: str
    category: StoreCategory
    slot: WearableSlot
    price: int = Field(..., ge=0)
    asset_key: str
    color_hex: str | None = None
    badge: StoreBadge = StoreBadge.STARTER
    theme: str | None = None
    customizable: bool = False

    @classmethod
    def from_def(cls, item: CatalogItemDef) -> StoreItem:
        """Convert an internal CatalogItemDef dataclass to an API schema model."""
        return cls(
            id=item.id,
            name=item.name,
            description=item.description,
            category=item.category,
            slot=item.slot,
            price=item.price,
            asset_key=item.asset_key,
            color_hex=item.color_hex,
            badge=item.badge,
            theme=item.theme,
            customizable=item.customizable,
        )


class StoreTheme(BaseModel):
    """A themed set of Store items, e.g. Cricket."""

    id: str
    name: str
    description: str
    accent_hex: str

    @classmethod
    def from_def(cls, theme: StoreThemeDef) -> StoreTheme:
        """Convert an internal StoreThemeDef dataclass to an API schema model."""
        return cls(
            id=theme.id,
            name=theme.name,
            description=theme.description,
            accent_hex=theme.accent_hex,
        )


class StoreCatalogResponse(BaseModel):
    """Response payload for GET /v1/store/catalog."""

    items: list[StoreItem]
    categories: list[StoreCategory]
    slots: list[WearableSlot]
    themes: list[StoreTheme] = Field(default_factory=list)


class StoreStateResponse(BaseModel):
    """Response payload for GET /v1/store/state."""

    session_id: str
    coins: int
    owned_items: list[str] = Field(default_factory=list)
    equipped_items: dict[WearableSlot, str | None]
    # The Paint Studio colour REBOT wears when `color_custom` is equipped.
    custom_color_hex: str | None = None


class StoreBuyRequest(BaseModel):
    """Request payload for POST /v1/store/buy."""

    session_id: NonBlankStr
    item_id: NonBlankStr


class StoreBuyResponse(StoreStateResponse):
    """Response payload for POST /v1/store/buy."""

    purchased_item: StoreItem
    replaced_item_id: str | None = None
    reaction: ReactionPayload | None = None


class StoreEquipRequest(BaseModel):
    """Request payload for POST /v1/store/equip."""

    session_id: NonBlankStr
    item_id: NonBlankStr


class StoreEquipResponse(StoreStateResponse):
    """Response payload for POST /v1/store/equip."""

    equipped_item_id: str
    replaced_item_id: str | None = None
    reaction: ReactionPayload | None = None


class StoreUnequipRequest(BaseModel):
    """Request payload for POST /v1/store/unequip."""

    session_id: NonBlankStr
    slot: WearableSlot


class StoreUnequipResponse(StoreStateResponse):
    """Response payload for POST /v1/store/unequip."""

    slot: WearableSlot
    unequipped_item_id: str | None = None


class StorePaintRequest(BaseModel):
    """Request payload for POST /v1/store/paint."""

    session_id: NonBlankStr
    color_hex: str = Field(..., pattern=r"^#[0-9A-Fa-f]{6}$")


class StorePaintResponse(StoreStateResponse):
    """Response payload for POST /v1/store/paint."""

    replaced_item_id: str | None = None


class StoreReactRequest(BaseModel):
    """Request payload for POST /v1/store/react."""

    session_id: NonBlankStr = "student_default"
    kind: StoreReactionKind
    item_id: NonBlankStr
