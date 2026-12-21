"""Pydantic v2 schemas for REVA Store, wardrobe, and dress-up APIs."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from app.economy_config import CatalogItemDef, StoreBadge, StoreCategory, WearableSlot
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
        )


class StoreCatalogResponse(BaseModel):
    """Response payload for GET /v1/store/catalog."""

    items: list[StoreItem]
    categories: list[StoreCategory]
    slots: list[WearableSlot]


class StoreStateResponse(BaseModel):
    """Response payload for GET /v1/store/state."""

    session_id: str
    coins: int
    owned_items: list[str] = Field(default_factory=list)
    equipped_items: dict[WearableSlot, str | None]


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


class StoreReactRequest(BaseModel):
    """Request payload for POST /v1/store/react."""

    session_id: NonBlankStr = "student_default"
    kind: StoreReactionKind
    item_id: NonBlankStr
