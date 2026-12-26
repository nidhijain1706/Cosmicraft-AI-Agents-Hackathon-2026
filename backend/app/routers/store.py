"""Store catalog, wardrobe, and dress-up REST endpoints matching docs/API_CONTRACTS.md."""

from __future__ import annotations

import asyncio
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import JSONResponse

from app.economy_config import get_catalog_item
from app.repositories.store_repo import (
    StoreAlreadyOwnedError,
    StoreInsufficientCoinsError,
    StoreItemNotFoundError,
    StoreItemNotOwnedError,
    StoreRepository,
)
from app.routers.chat import RebotServiceDep
from app.schemas.chat import ReactionPayload
from app.schemas.memory import NonBlankStr
from app.schemas.store import (
    StoreBuyRequest,
    StoreBuyResponse,
    StoreCatalogResponse,
    StoreEquipRequest,
    StoreEquipResponse,
    StorePaintRequest,
    StorePaintResponse,
    StoreReactRequest,
    StoreStateResponse,
    StoreUnequipRequest,
    StoreUnequipResponse,
)

router = APIRouter(prefix="/v1/store", tags=["store"])


def get_store_repo() -> StoreRepository:
    """Provide a StoreRepository bound to the configured SQLite database."""
    return StoreRepository(initialize=False)


StoreRepoDep = Annotated[StoreRepository, Depends(get_store_repo)]


@router.get("/catalog", response_model=StoreCatalogResponse)
def get_store_catalog(repo: StoreRepoDep) -> StoreCatalogResponse:
    """Return the full Store item catalog, categories, and slots."""
    return repo.get_catalog()


@router.get("/state", response_model=StoreStateResponse)
def get_store_state(
    repo: StoreRepoDep,
    session_id: Annotated[NonBlankStr, Query()] = "student_default",
) -> StoreStateResponse:
    """Return persisted wallet coins, owned wardrobe, and equipped dress-up items."""
    return repo.get_state(session_id=session_id)


@router.post("/buy", response_model=StoreBuyResponse)
async def buy_store_item(
    payload: StoreBuyRequest,
    repo: StoreRepoDep,
    service: RebotServiceDep,
) -> StoreBuyResponse | JSONResponse:
    """Purchase a Store item atomically, add to wardrobe, and equip its slot."""
    try:
        result = await asyncio.to_thread(
            repo.buy_item,
            session_id=payload.session_id,
            item_id=payload.item_id,
        )
    except StoreItemNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except StoreAlreadyOwnedError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except StoreInsufficientCoinsError as exc:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={
                "detail": str(exc),
                "coins_needed": exc.coins_needed,
                "coins": exc.coins,
                "price": exc.price,
            },
        )
    result.reaction = await service.generate_store_reaction(
        session_id=payload.session_id,
        kind="purchase",
        item_id=result.purchased_item.id,
        coins=result.coins,
        item_name=result.purchased_item.name,
        slot=result.purchased_item.slot.value,
        price=result.purchased_item.price,
    )
    return result


@router.post("/equip", response_model=StoreEquipResponse)
async def equip_store_item(
    payload: StoreEquipRequest,
    repo: StoreRepoDep,
    service: RebotServiceDep,
) -> StoreEquipResponse:
    """Equip an owned item at zero coin cost."""
    try:
        result = await asyncio.to_thread(
            repo.equip_item,
            session_id=payload.session_id,
            item_id=payload.item_id,
        )
    except StoreItemNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except StoreItemNotOwnedError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    result.reaction = await service.generate_store_reaction(
        session_id=payload.session_id,
        kind="equip",
        item_id=result.equipped_item_id,
        coins=result.coins,
    )
    return result


@router.post("/unequip", response_model=StoreUnequipResponse)
def unequip_store_slot(
    payload: StoreUnequipRequest,
    repo: StoreRepoDep,
) -> StoreUnequipResponse:
    """Remove the equipped item from a slot while keeping it in owned_items."""
    return repo.unequip_slot(session_id=payload.session_id, slot=payload.slot)


@router.post("/paint", response_model=StorePaintResponse)
def paint_rebot(payload: StorePaintRequest, repo: StoreRepoDep) -> StorePaintResponse:
    """Paint REBOT any colour with the owned Paint Studio, and wear it."""
    try:
        return repo.paint(session_id=payload.session_id, color_hex=payload.color_hex)
    except StoreItemNotOwnedError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc


@router.post("/react", response_model=ReactionPayload)
async def react_store_item(
    payload: StoreReactRequest,
    repo: StoreRepoDep,
    service: RebotServiceDep,
) -> ReactionPayload:
    """Generate an on-demand REBOT reaction/nudge for a Store item without mutating state."""
    item = get_catalog_item(payload.item_id)
    if item is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Store item '{payload.item_id}' not found.",
        )
    state = await asyncio.to_thread(repo.get_state, payload.session_id)
    return await service.generate_store_reaction(
        session_id=payload.session_id,
        kind=payload.kind,
        item_id=item.id,
        coins=state.coins,
        coins_needed=max(0, item.price - state.coins),
        item_name=item.name,
        slot=item.slot.value,
        price=item.price,
    )
