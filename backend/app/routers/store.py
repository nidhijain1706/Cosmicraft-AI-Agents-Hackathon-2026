"""Store catalog, wardrobe, and dress-up REST endpoints matching docs/API_CONTRACTS.md."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import JSONResponse

from app.repositories.store_repo import (
    StoreAlreadyOwnedError,
    StoreInsufficientCoinsError,
    StoreItemNotFoundError,
    StoreItemNotOwnedError,
    StoreRepository,
)
from app.schemas.memory import NonBlankStr
from app.schemas.store import (
    StoreBuyRequest,
    StoreBuyResponse,
    StoreCatalogResponse,
    StoreEquipRequest,
    StoreEquipResponse,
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
def buy_store_item(
    payload: StoreBuyRequest,
    repo: StoreRepoDep,
) -> StoreBuyResponse | JSONResponse:
    """Purchase a Store item atomically, add to wardrobe, and equip its slot."""
    try:
        return repo.buy_item(session_id=payload.session_id, item_id=payload.item_id)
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


@router.post("/equip", response_model=StoreEquipResponse)
def equip_store_item(
    payload: StoreEquipRequest,
    repo: StoreRepoDep,
) -> StoreEquipResponse:
    """Equip an owned item at zero coin cost."""
    try:
        return repo.equip_item(session_id=payload.session_id, item_id=payload.item_id)
    except StoreItemNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except StoreItemNotOwnedError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc


@router.post("/unequip", response_model=StoreUnequipResponse)
def unequip_store_slot(
    payload: StoreUnequipRequest,
    repo: StoreRepoDep,
) -> StoreUnequipResponse:
    """Remove the equipped item from a slot while keeping it in owned_items."""
    return repo.unequip_slot(session_id=payload.session_id, slot=payload.slot)
