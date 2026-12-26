"use client";

/**
 * Store, wallet and wardrobe state for one session (docs/API_CONTRACTS.md §7, §9).
 *
 * `RebotSessionProvider` runs this hook and shares the result through its own
 * context, so the Store tab and the robot pane read the same wallet without
 * re-rendering the chat.
 *
 * - The catalog and the student's wallet load on mount. Offline, `status` is
 *   `"offline"` and REBOT simply wears nothing until `refreshStoreState` works.
 * - Preview is local and free: it never calls the backend and never changes
 *   what is owned or worn. `displayedWearables` is what the Wardrobe's robot
 *   draws: worn items with any previewed ones on top. Every other REBOT on the
 *   site draws `wornWearables`: only what was bought and put on.
 * - The Paint Studio (`customizable`) wears the student's own colour
 *   (`customColorHex`); `previewPaint` tries a colour on for free.
 * - Buy, Wear and Remove run one at a time. Each server response carries the
 *   whole wallet, so it replaces local state, and a slower, older response is
 *   ignored (`seq`) instead of undoing a newer one.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  ApiError,
  buyStoreItem,
  equipStoreItem,
  getStoreCatalog,
  getStoreState,
  paintRebot,
  unequipStoreSlot,
} from "@/lib/api";
import {
  WEARABLE_SLOTS,
  type EquippedItems,
  type StoreBuyResponse,
  type StoreEquipResponse,
  type StoreItem,
  type StorePaintResponse,
  type StoreStateResponse,
  type StoreTheme,
  type StoreUnequipResponse,
  type WearableSlot,
} from "@/types/rebot";

export type StoreStatus = "loading" | "ready" | "offline";

/** Which Store action is in flight, e.g. `{ kind: "buy", target: "helm_star" }`. */
export interface StorePendingAction {
  kind: "buy" | "equip" | "unequip" | "paint";
  /** Item ID for buy/equip, slot for unequip. */
  target: string;
}

export type PreviewItems = Partial<Record<WearableSlot, string>>;
export type DisplayedWearables = Partial<Record<WearableSlot, StoreItem>>;

export interface StoreValue {
  status: StoreStatus;
  catalog: StoreItem[];
  /** Themed sets (Cricket, Space, ...), in the server's order. */
  themes: StoreTheme[];
  coins: number;
  ownedItems: string[];
  equippedItems: EquippedItems;
  /** The Paint Studio colour REBOT wears while `color_custom` is on, if one was saved. */
  customColorHex: string | null;
  /** A Paint Studio colour being tried on (free, local), or `null`. */
  previewPaint: string | null;
  /** Items being tried on, by slot. Local only; never bought or saved. */
  previewItems: PreviewItems;
  /** What the Wardrobe's REBOT shows: worn items, overlaid by previewed ones. */
  displayedWearables: DisplayedWearables;
  /** What every other REBOT shows: only what is bought and worn, never a preview. */
  wornWearables: DisplayedWearables;
  /** At least one item is being previewed. */
  previewing: boolean;
  pending: StorePendingAction | null;
  itemById: (itemId: string) => StoreItem | undefined;
  /** Try an item on for free; calling it again for the same item takes it back off. */
  previewItem: (itemId: string) => void;
  /** Try a Paint Studio colour on for free (`#RRGGBB`). */
  previewPaintColor: (hex: string) => void;
  /** Drop every previewed item, e.g. on Cancel preview or leaving the Store tab. */
  clearPreview: () => void;
  /**
   * Buy and wear an item. Resolves to `null` without a request if another
   * Store action is in flight. Rejects with the server's `ApiError`; on 409
   * (already owned) or 400 (too few coins) the wallet is reloaded first, so
   * nothing is charged twice and the card shows the real state.
   */
  buyItem: (itemId: string) => Promise<StoreBuyResponse | null>;
  /** Wear an owned item for free. `null` if another action is in flight. */
  equipItem: (itemId: string) => Promise<StoreEquipResponse | null>;
  /** Take off what is worn in `slot`; it stays owned. `null` if busy. */
  unequipSlot: (slot: WearableSlot) => Promise<StoreUnequipResponse | null>;
  /** Paint REBOT `hex` with the owned Paint Studio and wear it. `null` if busy. */
  paint: (hex: string) => Promise<StorePaintResponse | null>;
  /**
   * Reload the wallet (and the catalog, if it never loaded). Never rejects.
   * Asked for during a Buy/Wear/Remove, it resolves at once and the reload
   * runs as soon as that action ends, so it cannot undo the action's wallet.
   */
  refreshStoreState: () => Promise<void>;
}

export const EMPTY_EQUIPPED: EquippedItems = {
  world: null,
  back: null,
  body: null,
  hand: null,
  color: null,
  face: null,
  head: null,
};

/** Every slot, filled from a server response that may omit empty ones. */
export function normalizeEquipped(raw: Partial<EquippedItems> | null | undefined): EquippedItems {
  const equipped = { ...EMPTY_EQUIPPED };
  for (const slot of WEARABLE_SLOTS) {
    const value = raw?.[slot];
    equipped[slot] = typeof value === "string" && value ? value : null;
  }
  return equipped;
}

/** The colour a Paint Studio shows before the student picks one. */
export const PAINT_STUDIO_DEFAULT = "#F472B6";
const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

/**
 * Worn items with previewed ones on top; unknown IDs are skipped. A Paint
 * Studio item takes the previewed colour when it is the one being tried on,
 * else the saved one.
 */
export function resolveDisplayedWearables(
  equipped: EquippedItems,
  preview: PreviewItems,
  itemById: (itemId: string) => StoreItem | undefined,
  paint: { saved?: string | null; preview?: string | null } = {},
): DisplayedWearables {
  const shown: DisplayedWearables = {};
  for (const slot of WEARABLE_SLOTS) {
    const previewed = preview[slot];
    const itemId = previewed ?? equipped[slot];
    const item = itemId ? itemById(itemId) : undefined;
    // An item drawn in the wrong slot would be misplaced; trust the catalog.
    if (!item || item.slot !== slot) continue;
    if (item.customizable) {
      const candidates = previewed ? [paint.preview, paint.saved] : [paint.saved];
      const hex = candidates.find((c): c is string => typeof c === "string" && HEX_COLOR.test(c));
      shown[slot] = { ...item, color_hex: hex ?? PAINT_STUDIO_DEFAULT };
    } else {
      shown[slot] = item;
    }
  }
  return shown;
}

interface WalletState {
  coins: number;
  ownedItems: string[];
  equippedItems: EquippedItems;
  customColorHex: string | null;
}

const EMPTY_WALLET: WalletState = {
  coins: 0,
  ownedItems: [],
  equippedItems: EMPTY_EQUIPPED,
  customColorHex: null,
};

function walletFrom(state: StoreStateResponse): WalletState {
  const custom = state.custom_color_hex;
  return {
    coins: Number.isFinite(state.coins) ? Math.max(0, Math.floor(state.coins)) : 0,
    ownedItems: Array.isArray(state.owned_items) ? state.owned_items : [],
    equippedItems: normalizeEquipped(state.equipped_items),
    customColorHex: typeof custom === "string" && HEX_COLOR.test(custom) ? custom : null,
  };
}

export function useStore(sessionId: string): StoreValue {
  const [status, setStatus] = useState<StoreStatus>("loading");
  const [catalog, setCatalog] = useState<StoreItem[]>([]);
  const [themes, setThemes] = useState<StoreTheme[]>([]);
  const [previewPaint, setPreviewPaint] = useState<string | null>(null);
  const [wallet, setWallet] = useState<WalletState>(EMPTY_WALLET);
  const [previewItems, setPreviewItems] = useState<PreviewItems>({});
  const [pending, setPending] = useState<StorePendingAction | null>(null);

  // Every request that returns a wallet takes a number; only the newest applies.
  const seqRef = useRef(0);
  const appliedSeqRef = useRef(0);
  const pendingRef = useRef(false);
  // A refresh asked for during an action waits for it (see refreshStoreState).
  const refreshQueuedRef = useRef(false);
  const catalogLoadedRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const applyWallet = useCallback((seq: number, state: StoreStateResponse) => {
    if (!mountedRef.current || seq < appliedSeqRef.current) return;
    appliedSeqRef.current = seq;
    setWallet(walletFrom(state));
  }, []);

  const byId = useMemo(() => new Map(catalog.map((item) => [item.id, item])), [catalog]);
  const itemById = useCallback((itemId: string) => byId.get(itemId), [byId]);

  type LoadResult = {
    seq: number;
    catalog: StoreItem[] | null;
    themes: StoreTheme[];
    state: StoreStateResponse;
  };

  /** Fetch the wallet, plus the catalog if it never loaded. No state changes here. */
  const fetchStore = useCallback(
    async (signal?: AbortSignal): Promise<LoadResult> => {
      const seq = ++seqRef.current;
      const [catalogResponse, state] = await Promise.all([
        catalogLoadedRef.current ? null : getStoreCatalog(signal),
        getStoreState(sessionId, signal),
      ]);
      const items = catalogResponse && Array.isArray(catalogResponse.items) ? catalogResponse.items : null;
      const themeList = catalogResponse && Array.isArray(catalogResponse.themes) ? catalogResponse.themes : [];
      return { seq, catalog: catalogResponse ? (items ?? []) : null, themes: themeList, state };
    },
    [sessionId],
  );

  const applyLoaded = useCallback(
    (result: LoadResult) => {
      if (!mountedRef.current) return;
      if (result.catalog) {
        catalogLoadedRef.current = true;
        setCatalog(result.catalog);
        setThemes(result.themes);
      }
      applyWallet(result.seq, result.state);
      setStatus("ready");
    },
    [applyWallet],
  );

  const markLoadFailed = useCallback(() => {
    if (!mountedRef.current) return;
    // Keep the last good wallet on screen; only a Store that never loaded goes offline.
    setStatus((current) => (current === "ready" && catalogLoadedRef.current ? "ready" : "offline"));
  }, []);

  // Load on mount (and for a new session). Under StrictMode the first request
  // is aborted and a second one replaces it.
  useEffect(() => {
    const controller = new AbortController();
    fetchStore(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) applyLoaded(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) markLoadFailed();
      });
    return () => controller.abort();
  }, [applyLoaded, fetchStore, markLoadFailed]);

  const refreshStoreState = useCallback(async () => {
    // A read that overlaps a Buy/Wear/Remove may see the wallet from before it,
    // yet carry a newer number and drop the action's result. Run it afterwards.
    if (pendingRef.current) {
      refreshQueuedRef.current = true;
      return;
    }
    try {
      applyLoaded(await fetchStore());
    } catch {
      markLoadFailed();
    }
  }, [applyLoaded, fetchStore, markLoadFailed]);

  /** Run one Store action at a time, applying its returned wallet. */
  const runAction = useCallback(
    async <T extends StoreStateResponse>(
      action: StorePendingAction,
      request: () => Promise<T>,
    ): Promise<T | null> => {
      if (pendingRef.current) return null;
      pendingRef.current = true;
      setPending(action);
      const seq = ++seqRef.current;
      try {
        const response = await request();
        applyWallet(seq, response);
        if (mountedRef.current) setStatus("ready");
        return response;
      } finally {
        pendingRef.current = false;
        if (mountedRef.current) setPending(null);
        if (refreshQueuedRef.current) {
          refreshQueuedRef.current = false;
          void refreshStoreState();
        }
      }
    },
    [applyWallet, refreshStoreState],
  );

  const buyItem = useCallback(
    async (itemId: string) => {
      try {
        const response = await runAction({ kind: "buy", target: itemId }, () =>
          buyStoreItem({ session_id: sessionId, item_id: itemId }),
        );
        if (response && mountedRef.current) {
          // It is real now: stop previewing it.
          setPreviewItems((preview) => {
            const slot = response.purchased_item?.slot;
            if (!slot || preview[slot] !== itemId) return preview;
            const next = { ...preview };
            delete next[slot];
            return next;
          });
        }
        return response;
      } catch (error) {
        // Already owned (409) or too few coins (400): our wallet was stale.
        // Reload it so the card shows the real state (Wear, or "Need X more").
        if (error instanceof ApiError && (error.status === 409 || error.status === 400)) {
          await refreshStoreState();
        }
        throw error;
      }
    },
    [refreshStoreState, runAction, sessionId],
  );

  const equipItem = useCallback(
    (itemId: string) =>
      runAction({ kind: "equip", target: itemId }, () =>
        equipStoreItem({ session_id: sessionId, item_id: itemId }),
      ),
    [runAction, sessionId],
  );

  const unequipSlot = useCallback(
    (slot: WearableSlot) =>
      runAction({ kind: "unequip", target: slot }, () => unequipStoreSlot({ session_id: sessionId, slot })),
    [runAction, sessionId],
  );

  const paint = useCallback(
    (hex: string) =>
      runAction({ kind: "paint", target: "color_custom" }, () => paintRebot({ session_id: sessionId, color_hex: hex })),
    [runAction, sessionId],
  );

  const previewPaintColor = useCallback(
    (hex: string) => {
      const studio = catalog.find((item) => item.customizable);
      if (!studio || !HEX_COLOR.test(hex)) return;
      setPreviewPaint(hex.toUpperCase());
      setPreviewItems((preview) => (preview[studio.slot] === studio.id ? preview : { ...preview, [studio.slot]: studio.id }));
    },
    [catalog],
  );

  const previewItem = useCallback(
    (itemId: string) => {
      const item = byId.get(itemId);
      if (!item) return;
      setPreviewItems((preview) => {
        const next = { ...preview };
        if (next[item.slot] === itemId) delete next[item.slot];
        else next[item.slot] = itemId;
        return next;
      });
    },
    [byId],
  );

  // Stable identity when nothing is previewed, so callers can clear freely.
  const clearPreview = useCallback(() => {
    setPreviewItems((preview) => (Object.keys(preview).length === 0 ? preview : {}));
    setPreviewPaint(null);
  }, []);

  const displayedWearables = useMemo(
    () =>
      resolveDisplayedWearables(wallet.equippedItems, previewItems, itemById, {
        saved: wallet.customColorHex,
        preview: previewPaint,
      }),
    [wallet.equippedItems, wallet.customColorHex, previewItems, previewPaint, itemById],
  );
  const wornWearables = useMemo(
    () => resolveDisplayedWearables(wallet.equippedItems, {}, itemById, { saved: wallet.customColorHex }),
    [wallet.equippedItems, wallet.customColorHex, itemById],
  );

  return useMemo<StoreValue>(
    () => ({
      status,
      catalog,
      themes,
      coins: wallet.coins,
      ownedItems: wallet.ownedItems,
      equippedItems: wallet.equippedItems,
      customColorHex: wallet.customColorHex,
      previewPaint,
      previewItems,
      displayedWearables,
      wornWearables,
      previewing: Object.keys(previewItems).length > 0,
      pending,
      itemById,
      previewItem,
      previewPaintColor,
      clearPreview,
      buyItem,
      equipItem,
      unequipSlot,
      paint,
      refreshStoreState,
    }),
    [
      status,
      catalog,
      themes,
      wallet,
      previewPaint,
      previewItems,
      displayedWearables,
      wornWearables,
      pending,
      itemById,
      previewItem,
      previewPaintColor,
      clearPreview,
      buyItem,
      equipItem,
      unequipSlot,
      paint,
      refreshStoreState,
    ],
  );
}
